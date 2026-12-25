/** DOM overlays outside battle: title, dialogue, pause menus, shop, inn, save slots and toasts. */
import type { EquipSlot, GameDb } from '../engine/types';
import type { Game } from './main';
import type { StorageLike } from '../engine/state';
import {
  buyFromShop,
  equipFromBag,
  formatPlayTime,
  listSlots,
  mostRecentSlot,
  restAtInn,
  unequipToBag,
  useFieldItem,
} from '../engine/state';
import {
  computeStats,
  expProgress,
  getClassFor,
  getCurve,
  getKnownAbilities,
  getSetSpiritCounts,
} from '../engine/stats';
import {
  getSpiritDef,
  setSpiritMode,
  setSpiritOwner,
} from '../engine/spirits';
import { formatDialogueTokens, tokenizeRichText } from '../engine/dialogue';
import { findLoreEntry, loreBacklinks } from '../engine/lore';
import { EQUIP_SLOTS } from '../engine/types';
import { iconHtml, propIconHtml } from './icons';

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function elementColor(db: GameDb, elementId: string): string {
  return db.project.elements.find((e) => e.id === elementId)?.color || '#e8d98a';
}

function elementName(db: GameDb, elementId: string): string {
  return db.project.elements.find((e) => e.id === elementId)?.name || elementId;
}

function bar(current: number, max: number, cls: string, label = ''): string {
  const pct = max > 0 ? Math.max(0, Math.min(100, Math.round((current / max) * 100))) : 0;
  return `<div class="meter ${cls}"><div class="meter-fill" style="width:${pct}%"></div><span class="meter-label">${esc(label)}</span></div>`;
}

function effectSummary(effect: Record<string, unknown> | undefined): string {
  if (!effect) return '';
  const parts: string[] = [];
  if (typeof effect.healHp === 'number') parts.push(`Restores ${effect.healHp} HP`);
  if (typeof effect.healPp === 'number') parts.push(`Restores ${effect.healPp} PP`);
  if (typeof effect.revive === 'number') parts.push(`Revives a fallen ally at ${Math.round(effect.revive * 100)}% HP`);
  return parts.join(' · ');
}

export function bonusText(bonus: Record<string, number | undefined> | undefined): string {
  if (!bonus) return '';
  const names: Record<string, string> = { maxHp: 'HP', maxPp: 'PP', atk: 'ATK', def: 'DEF', spd: 'SPD', luck: 'LUCK' };
  return Object.entries(bonus)
    .filter(([, v]) => typeof v === 'number' && v !== 0)
    .map(([k, v]) => `${names[k] || k} ${v! > 0 ? '+' : ''}${v}`)
    .join(' · ');
}

function formatSaveTime(ts?: number): string {
  if (!ts) return '';
  try {
    return new Date(ts).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  } catch {
    return new Date(ts).toISOString().slice(0, 16).replace('T', ' ');
  }
}

type PausePanel = 'party' | 'items' | 'aetherlings' | 'equipment' | 'quests' | 'lore' | 'save';

interface DialogueState {
  opts: {
    speaker: string;
    portraitSrc: string | null;
    pages: string[];
    choices: string[];
  };
  page: number;
  choicesVisible: boolean;
  resolve: (index: number | null) => void;
}

export class UIManager {
  private game: Game;
  private overlayLayer: HTMLElement;
  private titleLayer: HTMLElement;
  private toastLayer: HTMLElement;
  private mapUi: HTMLElement;
  mode: 'none' | 'title' | 'dialogue' | 'choice' | 'modal' = 'none';
  private dialogue: DialogueState | null = null;
  private titleSlotsOpen = false;
  private modalOnEscape: (() => void) | null = null;
  private modalOnKey: ((e: KeyboardEvent) => boolean) | null = null;
  private choiceState: { count: number; pick: (i: number) => void } | null = null;
  private pauseOpen = false;
  private pausePanel: PausePanel = 'party';
  private itemTargetFor: string | null = null;
  private equipChar: string = 'rin';
  private currentShopId: string | null = null;
  private currentInnId: string | null = null;
  private savePointOpen = false;
  private pauseNotice: string | null = null;
  private shopNotice: string | null = null;
  private loreEntryId: string | null = null;
  private loreQuery = '';
  private lorePopupId: string | null = null;
  hudVisible = true;

  constructor(game: Game) {
    this.game = game;
    this.overlayLayer = document.getElementById('overlay-layer') as HTMLElement;
    this.titleLayer = document.getElementById('title-layer') as HTMLElement;
    this.toastLayer = document.getElementById('toast-layer') as HTMLElement;
    this.mapUi = document.getElementById('map-ui') as HTMLElement;
  }

  isBlocking(): boolean {
    return this.mode !== 'none';
  }

  // -------------------------------------------------------------------------
  // Toasts + HUD
  // -------------------------------------------------------------------------
  toast(text: string, ms = 2100): void {
    if (!text) return;
    const el = document.createElement('div');
    el.className = 'toast';
    el.setAttribute('data-testid', 'toast');
    el.textContent = text;
    this.toastLayer.appendChild(el);
    while (this.toastLayer.children.length > 3) this.toastLayer.firstElementChild?.remove();
    window.setTimeout(() => {
      el.classList.add('toast-out');
      window.setTimeout(() => el.remove(), 320);
    }, ms);
  }

  hideToasts(): void {
    this.toastLayer.innerHTML = '';
  }

  setHudVisible(visible: boolean): void {
    this.hudVisible = visible;
    this.mapUi.classList.toggle('hidden', !visible);
  }

  updateHud(): void {
    const game = this.game;
    if (!game.db || !game.state) return;
    if (!this.hudVisible) {
      this.mapUi.innerHTML = '';
      return;
    }
    const { db, state } = game;
    const map = db.maps[state.mapId];
    const quest = db.story.quests.find((q) => state.quests[q.id]?.status === 'active');
    const nextStep = quest?.steps.find((s) => !s.doneFlag || !state.flags[s.doneFlag]);
    const leader = state.party[0];
    const toolKnown = Boolean(state.tools.longbow);

    const partyHtml = state.party
      .map((m, i) => {
        const def = db.characters.find((c) => c.id === m.id);
        return `<div class="hud-hero ${m.hp <= 0 ? 'ko' : ''}">
          <span class="hud-hero-name">${esc(def?.name || m.id)}</span>
          <div class="hud-bars">
            ${bar(m.hp, m.maxHp, 'hp', `HP ${m.hp}/${m.maxHp}`)}
            ${bar(m.pp, m.maxPp, 'pp', `PP ${m.pp}/${m.maxPp}`)}
          </div>
        </div>`;
      })
      .join('');

    this.mapUi.innerHTML = `
      <div class="hud-top">
        <div class="hud-location">
          <span class="hud-kicker">${esc(map?.region || 'Emberfall')}</span>
          <strong data-testid="hud-location">${esc(map?.name || state.mapId)}</strong>
        </div>
        <div class="hud-actions">
          <button class="btn btn-small hud-btn" data-testid="hud-tool" title="Use tool (F)">${toolKnown ? `${iconHtml(this.game, 'items', 'longbow', { sizeEm: 1.2, testid: 'hud-tool-icon' })} Longbow ready · F` : 'No tool yet'}</button>
          <button class="btn btn-small btn-gold" data-testid="hud-menu" title="Menu (X)">Menu · X</button>
        </div>
      </div>
      <div class="hud-objective" data-testid="hud-quest">
        <span class="objective-tag">Quest</span>
        <span>${quest && nextStep ? esc(nextStep.text) : state.flags.boss_down ? 'The bell is silent. Larkspur is at peace.' : 'Explore Larkspur.'}</span>
      </div>
      <div class="hud-party" data-testid="hud-party">${partyHtml}</div>
      <div class="hud-gold" data-testid="hud-gold">${state.gold} G</div>
      <div class="hud-leader-hint">${leader && leader.hp <= 0 ? '' : ''}</div>
    `;
    const menuBtn = this.mapUi.querySelector('[data-testid="hud-menu"]');
    menuBtn?.addEventListener('click', () => this.game.openPauseMenu());
    const toolBtn = this.mapUi.querySelector('[data-testid="hud-tool"]');
    toolBtn?.addEventListener('click', () => this.game.pressTool());
  }

  // -------------------------------------------------------------------------
  // Title screen
  // -------------------------------------------------------------------------
  showTitle(): void {
    this.mode = 'title';
    this.titleSlotsOpen = false;
    this.overlayLayer.innerHTML = '';
    this.setHudVisible(false);
    const db = this.game.db;
    const storage = this.game.storage();
    const hasSave = mostRecentSlot(storage) !== null;
    const bg = db.manifest.ui?.title || '/assets/ui/title.png';
    this.titleLayer.innerHTML = `
      <div class="title-screen" data-testid="title-screen" style="background-image:url('${esc(bg)}')">
        <div class="title-scrim"></div>
        <div class="title-content">
          <div class="title-kicker">AURELITH ENGINE <span>·</span> EMBERFALL</div>
          <h1 class="title-logo">${esc(db.project.title)}</h1>
          <div class="title-sub">${esc(db.project.subtitle || '')}</div>
          <p class="title-blurb">${esc(db.project.description || '')}</p>
          <div class="title-actions">
            <button class="btn btn-primary" data-testid="title-new">New Game</button>
            <button class="btn" data-testid="title-continue" ${hasSave ? '' : 'disabled'}>Continue</button>
            <button class="btn" data-testid="title-load" ${hasSave ? '' : 'disabled'}>Load Game</button>
            <a class="btn title-editor-link" href="/editor.html" data-testid="title-editor">Open Editor</a>
          </div>
          <div class="title-meta">Arrow keys / WASD move · Shift runs · Z talks &amp; confirms · X menu (Lore tab) · F uses the Longbow</div>
          <div class="title-meta dim">2 save slots · original art and code · World wiki &amp; NPC records · Stage 2 editor at /editor.html</div>
        </div>
        <div class="title-slots-panel" id="title-slots" hidden></div>
      </div>
    `;
    this.titleLayer.querySelector('[data-testid="title-new"]')?.addEventListener('click', () => {
      this.hideTitle();
      this.game.startNewGame();
    });
    this.titleLayer.querySelector('[data-testid="title-continue"]')?.addEventListener('click', () => {
      const slot = mostRecentSlot(storage);
      if (slot) {
        const ok = this.game.loadSlot(slot);
        if (ok) this.hideTitle();
      }
    });
    this.titleLayer.querySelector('[data-testid="title-load"]')?.addEventListener('click', () => {
      this.titleSlotsOpen = !this.titleSlotsOpen;
      this.renderTitleSlots();
    });
  }

  hideTitle(): void {
    this.titleLayer.innerHTML = '';
    this.titleSlotsOpen = false;
    if (this.mode === 'title') this.mode = 'none';
    this.setHudVisible(true);
    this.updateHud();
  }

  /** Clear any overlay state and show the title screen (used after defeat or "Return to Title"). */
  resetForTitle(): void {
    this.overlayLayer.innerHTML = '';
    this.mode = 'none';
    this.dialogue = null;
    this.choiceState = null;
    this.modalOnEscape = null;
    this.modalOnKey = null;
    this.pauseOpen = false;
    this.lorePopupId = null;
    this.currentShopId = null;
    this.currentInnId = null;
    this.savePointOpen = false;
    this.itemTargetFor = null;
    this.hideToasts();
    this.showTitle();
  }

  private renderTitleSlots(): void {
    const panel = this.titleLayer.querySelector('#title-slots') as HTMLElement | null;
    if (!panel) return;
    panel.hidden = !this.titleSlotsOpen;
    if (!this.titleSlotsOpen) return;
    const storage = this.game.storage();
    panel.innerHTML = `
      <div class="title-slots-head"><span>Load a save slot</span><button class="btn btn-small" data-testid="title-load-close">Close</button></div>
      <div class="slot-list">${this.slotCardsHtml('title', storage)}</div>
    `;
    panel.querySelector('[data-testid="title-load-close"]')?.addEventListener('click', () => {
      this.titleSlotsOpen = false;
      this.renderTitleSlots();
    });
    panel.querySelectorAll<HTMLButtonElement>('[data-slot-load]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.slotLoad);
        const ok = this.game.loadSlot(slot);
        if (ok) this.hideTitle();
      });
    });
  }

  private slotCardsHtml(mode: 'title' | 'savepoint' | 'pause', storage: StorageLike): string {
    return listSlots(storage)
      .map((info) => {
        const s = info.summary;
        const empty = info.empty || !s;
        const leaderLevels = empty ? '' : s.party.map((p) => `${this.charName(p.id)} Lv${p.level}`).join(' · ');
        let body: string;
        if (empty) {
          body = `<div class="slot-empty">Empty slot</div>`;
        } else {
          body = `
            <div class="slot-main"><strong>${esc(s.mapName || s.mapId)}</strong><span>${esc(s.leaderName || '')} · Lv ${s.leaderLevel ?? 1}</span></div>
            <div class="slot-sub">${esc(leaderLevels)}</div>
            <div class="slot-tags"><span>${s.gold} G</span><span>${formatPlayTime(s.playSteps)}</span>${s.flags?.boss_down ? '<span class="tag-gold">Bell silenced</span>' : s.flags?.quest_accepted ? '<span>Quest active</span>' : ''}</div>
            <div class="slot-time">${formatSaveTime(info.savedAt)}</div>
          `;
        }
        let actions = '';
        if (mode === 'title') {
          actions = `<button class="btn btn-small btn-primary" data-slot-load="${info.slot}" data-testid="title-load-slot-${info.slot}" ${empty ? 'disabled' : ''}>Load</button>`;
        } else {
          actions = `
            <button class="btn btn-small btn-primary" data-slot-save="${info.slot}" data-testid="save-slot-${info.slot}">Save</button>
            <button class="btn btn-small" data-slot-load="${info.slot}" data-testid="load-slot-${info.slot}" ${empty ? 'disabled' : ''}>Load</button>
            <button class="btn btn-small btn-ghost" data-slot-delete="${info.slot}" data-testid="delete-slot-${info.slot}" ${empty ? 'disabled' : ''}>Clear</button>
          `;
        }
        return `<div class="slot-card ${empty ? 'empty' : ''}" data-testid="slot-card-${info.slot}">
          <div class="slot-number">Slot ${info.slot}</div>
          <div class="slot-body">${body}</div>
          <div class="slot-actions">${actions}</div>
        </div>`;
      })
      .join('');
  }

  private charName(id: string): string {
    return this.game.db.characters.find((c) => c.id === id)?.name || id;
  }

  // -------------------------------------------------------------------------
  // Dialogue + choices
  // -------------------------------------------------------------------------
  portraitUrl(portrait: string | null | undefined): string | null {
    if (!portrait) return null;
    return this.game.db.manifest.portraits?.[portrait] || null;
  }

  presentDialogue(opts: { speaker: string; portraitSrc: string | null; pages: string[]; choices: string[] }): Promise<number | null> {
    const pages = opts.pages && opts.pages.length ? opts.pages : ['...'];
    return new Promise((resolve) => {
      this.mode = 'dialogue';
      this.dialogue = { opts: { ...opts, pages }, page: 0, choicesVisible: false, resolve };
      this.overlayLayer.innerHTML = `
        <div class="dialogue-wrap ${opts.portraitSrc ? 'with-portrait' : 'no-portrait'}" data-testid="dialogue-box">
          ${opts.portraitSrc ? `<div class="portrait-frame"><img src="${esc(opts.portraitSrc)}" alt="${esc(opts.speaker)} portrait" data-testid="dialogue-portrait"></div>` : ''}
          <div class="dialogue-panel">
            <div class="speaker-plate" data-testid="dialogue-speaker">${esc(opts.speaker || '')}</div>
            <div class="dialogue-text" data-testid="dialogue-text"></div>
            <div class="dialogue-choices" data-testid="dialogue-choices"></div>
            <div class="dialogue-footer">
              <div class="page-dots" data-testid="dialogue-dots"></div>
              <div class="advance-hint" data-testid="dialogue-hint"></div>
            </div>
          </div>
        </div>
      `;
      const box = this.overlayLayer.querySelector('[data-testid="dialogue-box"]') as HTMLElement;
      box.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        const loreBtn = target.closest('.lore-term') as HTMLElement | null;
        if (loreBtn) {
          e.stopPropagation();
          this.openLorePopup(loreBtn.dataset.lore || '');
          return;
        }
        if (target.closest('button')) return;
        this.advanceDialogue();
      });
      this.renderDialogue();
    });
  }

  private renderDialogueText(text: string): string {
    const tokens = formatDialogueTokens(text, this.game.db, this.game.state);
    return tokens
      .map((tok) =>
        tok.type === 'text'
          ? esc(tok.text).replace(/\n/g, '<br>')
          : `<button class="lore-term" type="button" data-lore="${esc(tok.id)}" title="Open lore: ${esc(tok.label)}">${esc(tok.label)}</button>`,
      )
      .join('');
  }

  // -------------------------------------------------------------------------
  // World wiki (lore reader): dialogue popup + pause-menu Lore tab
  // -------------------------------------------------------------------------
  /** Render rich lore text: newlines, **bold**, and clickable [[label|id]] links. */
  private renderLoreRich(text: string, scope: 'popup' | 'pause'): string {
    const db = this.game.db;
    return tokenizeRichText(text || '')
      .map((tok) => {
        if (tok.type === 'lore') {
          const exists = Boolean(findLoreEntry(db.lore, tok.id));
          if (!exists) return esc(tok.label);
          return `<button class="lore-link" type="button" data-lore-link="${esc(tok.id)}" data-lore-scope="${scope}">${esc(tok.label)}</button>`;
        }
        return esc(tok.text)
          .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
          .replace(/\n/g, '<br>');
      })
      .join('');
  }

  private loreTagsHtml(tags: string[] | undefined): string {
    return (tags || []).map((t) => `<span class="lore-tag">${esc(t)}</span>`).join('');
  }

  private loreEntryHtml(entry: import('../engine/types').LoreEntry, scope: 'popup' | 'pause'): string {
    const db = this.game.db;
    const backlinks = loreBacklinks(db.lore, entry.id);
    const related = (entry.related || []).map((id) => findLoreEntry(db.lore, id)).filter(Boolean) as import('../engine/types').LoreEntry[];
    const linkButtons = (items: import('../engine/types').LoreEntry[], attr: string) =>
      items.length
        ? `<div class="lore-backlinks">${items.map((e) => `<button class="lore-link" type="button" ${attr}="${esc(e.id)}" data-lore-scope="${scope}">${esc(e.title)}</button>`).join('')}</div>`
        : '<span class="dim">None yet.</span>';
    return `
      <div class="lore-kicker">${esc(entry.category || 'Lore')}</div>
      <h2 class="lore-title">${esc(entry.title)}</h2>
      ${entry.summary ? `<p class="lore-summary">${esc(entry.summary)}</p>` : ''}
      ${entry.tags && entry.tags.length ? `<div class="lore-tags">${this.loreTagsHtml(entry.tags)}</div>` : ''}
      <div class="lore-body">${this.renderLoreRich(entry.body || '', scope)}</div>
      ${related.length ? `<div class="lore-related"><h4>Related</h4>${linkButtons(related, 'data-lore-link')}</div>` : ''}
      <div class="lore-related"><h4>Backlinks</h4>${linkButtons(backlinks, 'data-lore-link')}</div>
    `;
  }

  private openLorePopup(id: string): void {
    const db = this.game.db;
    const entry = findLoreEntry(db.lore, id);
    if (!entry) {
      this.toast('That lore entry does not exist yet.');
      return;
    }
    this.lorePopupId = id;
    this.game.state.lore[id] = true;
    this.overlayLayer.querySelector('[data-lore-popup]')?.remove();
    const wrap = document.createElement('div');
    wrap.className = 'lore-popup-backdrop';
    wrap.dataset.lorePopup = '1';
    wrap.innerHTML = `
      <div class="lore-popup" data-testid="lore-popup" role="dialog" aria-label="Lore reader">
        <div class="lore-popup-head">
          <span class="lore-popup-brand">World Wiki</span>
          <button class="btn btn-small" type="button" data-testid="lore-popup-close" data-lore-popup-close>Back · Esc</button>
        </div>
        <div class="lore-popup-scroll">
          <div class="lore-entry">${this.loreEntryHtml(entry, 'popup')}</div>
        </div>
      </div>`;
    wrap.addEventListener('click', (e) => {
      const target = e.target as HTMLElement;
      if (target === wrap || target.closest('[data-lore-popup-close]')) {
        e.stopPropagation();
        this.closeLorePopup();
        return;
      }
      const link = target.closest('[data-lore-link]') as HTMLElement | null;
      if (link) {
        e.stopPropagation();
        this.openLorePopup(link.dataset.loreLink || '');
      }
    });
    this.overlayLayer.appendChild(wrap);
  }

  private closeLorePopup(): void {
    this.lorePopupId = null;
    this.overlayLayer.querySelector('[data-lore-popup]')?.remove();
  }

  private lorePanelHtml(): string {
    const { db, state } = this.game;
    const unlocked = db.lore.filter((e) => state.lore[e.id]);
    if (!unlocked.length) {
      return `
        <div class="panel-head"><div><div class="card-kicker">World Wiki</div><h2>Lore</h2></div><div class="panel-note">Lore terms you meet in dialogue open entries here.</div></div>
        <div class="empty-note tall"><strong>No lore entries unlocked yet.</strong><p>Click a highlighted term during dialogue, or explore the world to uncover its stories.</p></div>`;
    }
    const selected = unlocked.find((e) => e.id === this.loreEntryId) || unlocked[0];
    this.loreEntryId = selected.id;
    const q = this.loreQuery.trim().toLowerCase();
    const sorted = [...unlocked].sort((a, b) => (a.category || '').localeCompare(b.category || '') || a.title.localeCompare(b.title));
    const listHtml = sorted
      .map((e) => {
        const hay = [e.title, e.category, e.summary || '', e.body || '', ...(e.tags || [])].join(' ').toLowerCase();
        const hidden = q && !hay.includes(q);
        return `<button class="lore-list-item ${e.id === selected.id ? 'active' : ''}" type="button" data-lore-select="${esc(e.id)}" data-lore-search-text="${esc(hay)}" ${hidden ? 'hidden' : ''}>
          <span class="lore-item-cat">${esc(e.category || 'Lore')}</span>
          <strong>${esc(e.title)}</strong>
        </button>`;
      })
      .join('');
    return `
      <div class="panel-head"><div><div class="card-kicker">World Wiki</div><h2>Lore</h2></div><div class="panel-note">${unlocked.length} of ${db.lore.length} entries unlocked. Click a linked term to open its entry.</div></div>
      <div class="lore-layout">
        <aside class="lore-side">
          <input class="lore-search" type="search" placeholder="Search unlocked lore..." aria-label="Search lore" data-testid="lore-search" data-lore-search value="${esc(this.loreQuery)}">
          <div class="lore-list" data-testid="lore-list">${listHtml}</div>
          <div class="lore-no-results dim small" data-lore-no-results hidden>No unlocked entries match that search.</div>
        </aside>
        <article class="lore-entry" data-testid="lore-entry" data-lore-entry="${esc(selected.id)}">${this.loreEntryHtml(selected, 'pause')}</article>
      </div>`;
  }

  private bindLorePanel(content: HTMLElement): void {
    const { db, state } = this.game;
    const search = content.querySelector<HTMLInputElement>('[data-lore-search]');
    const applyFilter = () => {
      const q = (this.loreQuery || '').trim().toLowerCase();
      let visible = 0;
      content.querySelectorAll<HTMLButtonElement>('[data-lore-select]').forEach((btn) => {
        const match = !q || (btn.dataset.loreSearchText || '').includes(q);
        btn.hidden = !match;
        if (match) visible += 1;
      });
      const empty = content.querySelector<HTMLElement>('[data-lore-no-results]');
      if (empty) empty.hidden = visible > 0;
    };
    search?.addEventListener('input', () => {
      this.loreQuery = search.value;
      applyFilter();
    });
    content.querySelectorAll<HTMLButtonElement>('[data-lore-select]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.loreEntryId = btn.dataset.loreSelect || null;
        this.renderPausePanel();
      });
    });
    const openEntry = (id: string) => {
      if (!id || !findLoreEntry(db.lore, id)) return;
      state.lore[id] = true;
      this.loreEntryId = id;
      this.renderPausePanel();
    };
    content.querySelectorAll<HTMLButtonElement>('[data-lore-link]').forEach((btn) => {
      btn.addEventListener('click', () => openEntry(btn.dataset.loreLink || ''));
    });
    if (search && document.activeElement === search) {
      const end = search.value.length;
      search.setSelectionRange(end, end);
    }
  }

  private renderDialogue(): void {
    const d = this.dialogue;
    if (!d) return;
    const box = this.overlayLayer.querySelector('[data-testid="dialogue-box"]');
    if (!box) return;
    const textEl = box.querySelector('[data-testid="dialogue-text"]')!;
    textEl.innerHTML = this.renderDialogueText(d.opts.pages[d.page]);
    const dots = box.querySelector('[data-testid="dialogue-dots"]')!;
    dots.innerHTML = d.opts.pages.map((_, i) => `<span class="dot ${i === d.page ? 'active' : ''}"></span>`).join('');
    const hint = box.querySelector('[data-testid="dialogue-hint"]')!;
    const choicesEl = box.querySelector('[data-testid="dialogue-choices"]') as HTMLElement;
    const lastPage = d.page >= d.opts.pages.length - 1;
    if (lastPage && d.opts.choices.length > 0) {
      d.choicesVisible = true;
      hint.textContent = 'Choose an answer';
      choicesEl.innerHTML = d.opts.choices
        .map((text, i) => `<button class="choice-btn" type="button" data-testid="dialogue-choice-${i}" data-choice="${i}"><span class="choice-index">${i + 1}</span><span>${esc(text)}</span></button>`)
        .join('');
      choicesEl.querySelectorAll<HTMLButtonElement>('[data-choice]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.resolveDialogueChoice(Number(btn.dataset.choice));
        });
      });
    } else {
      choicesEl.innerHTML = '';
      hint.textContent = lastPage ? 'Z / Click to close' : 'Z / Click to continue';
    }
  }

  private advanceDialogue(): void {
    const d = this.dialogue;
    if (!d) return;
    if (d.page < d.opts.pages.length - 1) {
      d.page += 1;
      this.renderDialogue();
      return;
    }
    if (d.opts.choices.length > 0) {
      // Choices are already visible; wait for the player to pick one.
      return;
    }
    const resolve = d.resolve;
    this.dialogue = null;
    this.overlayLayer.innerHTML = '';
    this.mode = 'none';
    resolve(null);
  }

  private resolveDialogueChoice(index: number): void {
    const d = this.dialogue;
    if (!d) return;
    const resolve = d.resolve;
    this.dialogue = null;
    this.overlayLayer.innerHTML = '';
    this.mode = 'none';
    resolve(index);
  }

  showChoice(prompt: string, options: { text: string; condition?: unknown }[]): Promise<number> {
    return new Promise((resolve) => {
      this.mode = 'choice';
      const html = `
        <div class="modal-backdrop"><div class="modal-card choice-card" data-testid="event-choice-modal">
          <div class="card-kicker">Decision</div>
          <h3>${esc(prompt)}</h3>
          <div class="choice-list">
            ${options.map((o, i) => `<button class="choice-btn" type="button" data-testid="event-choice-${i}" data-event-choice="${i}"><span class="choice-index">${i + 1}</span><span>${esc(o.text)}</span></button>`).join('')}
          </div>
        </div></div>`;
      this.overlayLayer.innerHTML = html;
      const pick = (i: number) => {
        this.choiceState = null;
        this.overlayLayer.innerHTML = '';
        this.mode = 'none';
        resolve(i);
      };
      this.choiceState = { count: options.length, pick };
      this.overlayLayer.querySelectorAll<HTMLButtonElement>('[data-event-choice]').forEach((btn) => {
        btn.addEventListener('click', () => pick(Number(btn.dataset.eventChoice)));
      });
    });
  }

  // -------------------------------------------------------------------------
  // Pause menu
  // -------------------------------------------------------------------------
  openPause(): void {
    this.mode = 'modal';
    this.pauseOpen = true;
    this.pausePanel = 'party';
    this.pauseNotice = null;
    this.hideToasts();
    this.itemTargetFor = null;
    this.loreEntryId = null;
    this.loreQuery = '';
    this.lorePopupId = null;
    this.equipChar = this.game.state.party[0]?.id || 'rin';
    this.modalOnEscape = () => this.closePause();
    this.modalOnKey = null;
    const tabs: { id: PausePanel; label: string }[] = [
      { id: 'party', label: 'Party' },
      { id: 'items', label: 'Items' },
      { id: 'aetherlings', label: 'Aetherlings' },
      { id: 'equipment', label: 'Equipment' },
      { id: 'quests', label: 'Quests' },
      { id: 'lore', label: 'Lore' },
      { id: 'save', label: 'Save / Load' },
    ];
    this.overlayLayer.innerHTML = `
      <div class="modal-backdrop pause-backdrop">
        <div class="pause-shell" data-testid="pause-menu">
          <aside class="pause-nav">
            <div class="pause-brand">${propIconHtml(this.game, 'save_on', { sizeEm: 2.1, testid: 'pause-brand-icon', className: 'pause-brand-icon' })}<div><strong>${esc(this.game.db.project.title)}</strong><small>Party Menu</small></div></div>
            ${tabs.map((t) => `<button class="pause-tab" data-panel="${t.id}" data-testid="pause-tab-${t.id}">${esc(t.label)}</button>`).join('')}
            <button class="pause-tab pause-close" data-testid="pause-close">Close · Esc</button>
          </aside>
          <section class="pause-content" id="pause-content"></section>
        </div>
      </div>`;
    this.overlayLayer.querySelectorAll<HTMLButtonElement>('[data-panel]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.pausePanel = btn.dataset.panel as PausePanel;
        this.itemTargetFor = null;
        this.pauseNotice = null;
        this.renderPausePanel();
      });
    });
    this.overlayLayer.querySelector('[data-testid="pause-close"]')?.addEventListener('click', () => this.closePause());
    this.renderPausePanel();
  }

  closePause(): void {
    if (!this.pauseOpen) return;
    this.pauseOpen = false;
    this.closeOverlay();
  }

  private closeOverlay(): void {
    this.overlayLayer.innerHTML = '';
    this.mode = 'none';
    this.dialogue = null;
    this.modalOnEscape = null;
    this.modalOnKey = null;
    this.choiceState = null;
    this.currentShopId = null;
    this.currentInnId = null;
    this.savePointOpen = false;
    this.pauseOpen = false;
    this.pauseNotice = null;
    this.shopNotice = null;
    this.game.refreshAfterStateChange();
  }

  private renderPausePanel(): void {
    const content = this.overlayLayer.querySelector('#pause-content') as HTMLElement | null;
    if (!content) return;
    this.overlayLayer.querySelectorAll<HTMLButtonElement>('.pause-tab[data-panel]').forEach((b) => {
      b.classList.toggle('active', b.dataset.panel === this.pausePanel);
    });
    let html = '';
    switch (this.pausePanel) {
      case 'party': html = this.partyPanelHtml(); break;
      case 'items': html = this.itemsPanelHtml(); break;
      case 'aetherlings': html = this.aetherlingsPanelHtml(); break;
      case 'equipment': html = this.equipmentPanelHtml(); break;
      case 'quests': html = this.questsPanelHtml(); break;
      case 'lore': html = this.lorePanelHtml(); break;
      case 'save': html = this.savePanelHtml(); break;
    }
    content.innerHTML = `<div class="pause-notice" data-testid="pause-notice" ${this.pauseNotice ? '' : 'hidden'}>${esc(this.pauseNotice || '')}</div>${html}`;
    if (this.pausePanel === 'items') this.bindItemsPanel(content);
    else if (this.pausePanel === 'aetherlings') this.bindAetherlingsPanel(content);
    else if (this.pausePanel === 'equipment') this.bindEquipmentPanel(content);
    else if (this.pausePanel === 'lore') this.bindLorePanel(content);
    else if (this.pausePanel === 'save') this.bindSlots(content, 'pause');
  }

  private setPauseNotice(text: string): void {
    this.pauseNotice = text;
    const el = this.overlayLayer.querySelector('[data-testid="pause-notice"]') as HTMLElement | null;
    if (el) {
      el.textContent = text;
      el.removeAttribute('hidden');
    }
  }

  private partyPanelHtml(): string {
    const { db, state } = this.game;
    const curve = getCurve(db);
    return `
      <div class="panel-head"><div><div class="card-kicker">Adventurers</div><h2>Party</h2></div><div class="panel-note">Aetherlings that are Set change classes, stats and abilities.</div></div>
      <div class="party-grid">
        ${state.party
          .map((m) => {
            const def = db.characters.find((c) => c.id === m.id);
            const stats = computeStats(db, state, m.id);
            const cls = getClassFor(db, state, m.id);
            const exp = expProgress(m, curve);
            const portrait = this.portraitUrl(def?.portrait);
            const spiritIds = Object.entries(state.spirits).filter(([, s]) => s.owner === m.id);
            const known = getKnownAbilities(db, state, m.id).filter((a) => a.kind !== 'field');
            return `
              <article class="party-card ${m.hp <= 0 ? 'ko' : ''}" data-testid="party-card-${m.id}">
                <div class="party-card-head">
                  ${portrait ? `<img class="party-portrait" src="${esc(portrait)}" alt="${esc(def?.name || m.id)}">` : ''}
                  <div class="party-ident">
                    <div class="party-name">${esc(def?.name || m.id)} <span class="lv">Lv ${m.level}</span></div>
                    <div class="party-title">${esc(def?.title || '')}</div>
                    <div class="badge-row"><span class="badge class-badge" data-testid="class-${m.id}">${esc(cls.name)}</span><span class="badge element-badge" style="--el:${elementColor(db, def?.element || 'gale')}">${esc(elementName(db, def?.element || 'gale'))}</span></div>
                  </div>
                </div>
                <div class="party-bars">
                  ${bar(m.hp, stats.maxHp, 'hp', `HP ${m.hp} / ${stats.maxHp}`)}
                  ${bar(m.pp, stats.maxPp, 'pp', `PP ${m.pp} / ${stats.maxPp}`)}
                  ${bar(exp.current, exp.needed, 'exp', `EXP ${exp.current} / ${exp.needed}`)}
                </div>
                <div class="stat-grid">
                  <div><span>ATK</span><strong>${stats.atk}</strong></div>
                  <div><span>DEF</span><strong>${stats.def}</strong></div>
                  <div><span>SPD</span><strong>${stats.spd}</strong></div>
                  <div><span>LUCK</span><strong>${stats.luck}</strong></div>
                </div>
                <div class="party-detail"><span class="detail-label">Weapon</span> ${esc(db.equipment.find((e) => e.id === m.equipment.weapon)?.name || '—')} <span class="sep">·</span> <span class="detail-label">Armor</span> ${esc(db.equipment.find((e) => e.id === m.equipment.armor)?.name || '—')}</div>
                <div class="party-detail"><span class="detail-label">Aetherlings</span> ${
                  spiritIds.length
                    ? spiritIds.map(([id, s]) => `<span class="mini-spirit el-${esc(getSpiritDef(db, id)?.element || 'gale')}">${esc(getSpiritDef(db, id)?.name || id)} <em>${s.mode}</em></span>`).join(' ')
                    : '<span class="dim">none bound</span>'
                }</div>
                <div class="party-detail abilities"><span class="detail-label">Abilities</span> ${known.map((a) => `<span class="ability-chip">${esc(a.name)} <em>${a.ppCost} PP</em></span>`).join(' ')}</div>
              </article>`;
          })
          .join('')}
      </div>`;
  }

  private itemsPanelHtml(): string {
    const { db, state } = this.game;
    const consumables = db.items.filter((i) => i.kind === 'consumable' && (state.inventory[i.id] || 0) > 0);
    const keys = db.items.filter((i) => i.kind === 'key' && (state.keyItems[i.id] || 0) > 0);
    const bag = Object.entries(state.equipmentBag).filter(([, n]) => n > 0);
    const rows = consumables.length
      ? consumables
          .map((item) => {
            const count = state.inventory[item.id] || 0;
            const canField = Boolean(item.usableInField);
            const effect = bonusText(item.effect as Record<string, number | undefined>);
            const targetOpen = this.itemTargetFor === item.id;
            return `<div class="list-row item-row ${targetOpen ? 'open' : ''}">
              ${iconHtml(this.game, 'items', item.id, { sizeEm: 2.2, testid: `item-row-icon-${item.id}` })}
              <div class="row-main"><strong>${esc(item.name)} <span class="count">x${count}</span></strong><p>${esc(item.description)}</p></div>
              <div class="row-side">
                <button class="btn btn-small" data-item-use="${esc(item.id)}" data-testid="item-use-${esc(item.id)}" ${canField ? '' : 'disabled'}>${canField ? 'Use' : 'Battle only'}</button>
              </div>
              ${targetOpen ? `<div class="target-row" data-testid="item-target-row">
                <span>Use on:</span>
                ${state.party.map((m) => `<button class="btn btn-small btn-ghost" data-item-target="${esc(m.id)}" data-testid="item-target-${esc(item.id)}-${esc(m.id)}">${esc(this.charName(m.id))} <small>${m.hp}/${m.maxHp} HP</small></button>`).join('')}
                <button class="btn btn-small btn-ghost" data-item-cancel>Cancel</button>
              </div>` : ''}
            </div>`;
          })
          .join('')
      : '<div class="empty-note">The pack has no healing herbs or tonics.</div>';
    return `
      <div class="panel-head"><div><div class="card-kicker">Pack</div><h2>Items</h2></div><div class="panel-note">Field items can be used here. Battle-only items wait for a fight.</div></div>
      <div class="list-stack">${rows}</div>
      <div class="two-col">
        <div class="mini-box"><h4>Key Items</h4>${keys.length ? keys.map((k) => `<div class="kv"><span class="kv-name">${iconHtml(this.game, 'items', k.id, { sizeEm: 1.3 })} ${esc(k.name)} x${state.keyItems[k.id] || 0}</span><small>${esc(k.description || '')}</small></div>`).join('') : '<div class="dim">No key items yet.</div>'}</div>
        <div class="mini-box"><h4>Equipment Bag</h4>${bag.length ? bag.map(([id, n]) => `<div class="kv"><span class="kv-name">${iconHtml(this.game, 'items', id, { sizeEm: 1.3 })} ${esc(db.equipment.find((e) => e.id === id)?.name || id)}${n > 1 ? ` x${n}` : ''}</span></div>`).join('') : '<div class="dim">No spare equipment. Equip new gear from the Equipment tab.</div>'}</div>
      </div>`;
  }

  private bindItemsPanel(content: HTMLElement): void {
    content.querySelectorAll<HTMLButtonElement>('[data-item-use]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.itemTargetFor = this.itemTargetFor === btn.dataset.itemUse ? null : (btn.dataset.itemUse || null);
        this.renderPausePanel();
      });
    });
    content.querySelectorAll<HTMLButtonElement>('[data-item-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (!this.itemTargetFor) return;
        const res = useFieldItem(this.game.db, this.game.state, this.itemTargetFor, btn.dataset.itemTarget || '');
        this.pauseNotice = res.message;
        this.itemTargetFor = null;
        this.game.refreshAfterStateChange();
        this.renderPausePanel();
      });
    });
    content.querySelector<HTMLButtonElement>('[data-item-cancel]')?.addEventListener('click', () => {
      this.itemTargetFor = null;
      this.renderPausePanel();
    });
  }

  private aetherlingsPanelHtml(): string {
    const { db, state } = this.game;
    const owned = Object.entries(state.spirits);
    const cards = owned.length
      ? owned
          .map(([id, sp]) => {
            const def = getSpiritDef(db, id);
            if (!def) return '';
            const owner = sp.owner || state.party[0]?.id || 'rin';
            const cls = getClassFor(db, state, owner);
            const counts = getSetSpiritCounts(db, state, owner);
            const countText = Object.entries(counts).filter(([, n]) => n > 0).map(([el, n]) => `${n} ${elementName(db, el)}`).join(', ') || 'none';
            const color = elementColor(db, def.element);
            return `<article class="spirit-card" data-testid="spirit-card-${esc(id)}" style="--el:${color}">
              <div class="spirit-info">
                <div class="spirit-head"><strong>${esc(def.name)}</strong><span class="badge element-badge" style="--el:${color}">${esc(elementName(db, def.element))} Aetherling</span><span class="mode-pill mode-${esc(sp.mode)}" data-testid="spirit-mode-${esc(id)}">${sp.mode === 'recovery' ? `Recovering (${sp.recoveryTurns ?? 0})` : sp.mode === 'set' ? 'Set' : 'Standby'}</span></div>
                <p>${esc(def.description)}</p>
                <div class="spirit-meta"><span class="bonus">When Set: ${esc(bonusText(def.bonus)) || 'no bonus'}</span><span class="dim">Bound to ${esc(this.charName(owner))} → <strong>${esc(cls.name)}</strong> (${esc(countText)} Set)</span></div>
              </div>
              <div class="spirit-controls">
                <label>Owner
                  <select data-spirit-owner="${esc(id)}" data-testid="spirit-owner-${esc(id)}" ${sp.mode === 'recovery' ? 'disabled' : ''}>
                    ${state.party.map((m) => `<option value="${esc(m.id)}" ${m.id === owner ? 'selected' : ''}>${esc(this.charName(m.id))}</option>`).join('')}
                  </select>
                </label>
                <div class="seg-control">
                  <button class="seg-btn ${sp.mode === 'set' ? 'active' : ''}" data-spirit-set="${esc(id)}" data-testid="spirit-set-${esc(id)}" ${sp.mode === 'recovery' ? 'disabled' : ''}>Set</button>
                  <button class="seg-btn ${sp.mode === 'standby' ? 'active' : ''}" data-spirit-standby="${esc(id)}" data-testid="spirit-standby-${esc(id)}" ${sp.mode === 'recovery' ? 'disabled' : ''}>Standby</button>
                </div>
              </div>
            </article>`;
          })
          .join('')
      : `<div class="empty-note tall">
          <strong>No Aetherlings yet.</strong>
          <p>The old vaults beneath Larkspur sometimes shelter elemental spirits. Open the chests you find, then bind them here.</p>
        </div>`;
    return `
      <div class="panel-head"><div><div class="card-kicker">Elemental Spirits</div><h2>Aetherlings</h2></div><div class="panel-note">Set gives a passive bonus and shapes your class. Standby gives up the bonus so a summon can use the spirit in battle.</div></div>
      <div class="spirit-list">${cards}</div>
      <div class="legend-row"><span><i class="dot set"></i>Set</span><span><i class="dot standby"></i>Standby</span><span><i class="dot recovery"></i>Recovery</span></div>`;
  }

  private bindAetherlingsPanel(content: HTMLElement): void {
    content.querySelectorAll<HTMLSelectElement>('[data-spirit-owner]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const id = sel.dataset.spiritOwner || '';
        const owner = sel.value;
        if (setSpiritOwner(this.game.db, this.game.state, id, owner)) {
          const def = getSpiritDef(this.game.db, id);
          const cls = getClassFor(this.game.db, this.game.state, owner);
          this.pauseNotice = `${def?.name || id} now answers ${this.charName(owner)}. Class: ${cls.name}.`;
        }
        this.game.refreshAfterStateChange();
        this.renderPausePanel();
      });
    });
    content.querySelectorAll<HTMLButtonElement>('[data-spirit-set], [data-spirit-standby]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const isSet = btn.dataset.spiritSet !== undefined;
        const id = (btn.dataset.spiritSet || btn.dataset.spiritStandby) as string;
        const res = setSpiritMode(this.game.db, this.game.state, id, isSet ? 'set' : 'standby');
        if (res) {
          const sp = this.game.state.spirits[id];
          const def = getSpiritDef(this.game.db, id);
          const cls = sp?.owner ? getClassFor(this.game.db, this.game.state, sp.owner) : null;
          this.pauseNotice = `${def?.name || id} is now ${isSet ? 'Set' : 'Standby'}${cls ? `. ${this.charName(sp!.owner!)}: ${cls.name}` : ''}.`;
        }
        this.game.refreshAfterStateChange();
        this.renderPausePanel();
      });
    });
  }

  private equipmentPanelHtml(): string {
    const { db, state } = this.game;
    const charId = state.party.some((m) => m.id === this.equipChar) ? this.equipChar : state.party[0]?.id || 'rin';
    const member = state.party.find((m) => m.id === charId);
    if (!member) return '<div class="empty-note">No party.</div>';
    const stats = computeStats(db, state, charId);
    const slots = EQUIP_SLOTS.map((slot) => {
      const equippedId = member.equipment[slot];
      const equipped = db.equipment.find((e) => e.id === equippedId);
      const candidates = db.equipment.filter((e) => e.slot === slot && (state.equipmentBag[e.id] || 0) > 0);
      return `<div class="equip-slot">
        <div class="equip-slot-head"><span class="slot-label">${esc(slot)}</span>${equipped ? iconHtml(this.game, 'items', equipped.id, { sizeEm: 1.6, testid: `equip-icon-${slot}` }) : ''}<strong>${esc(equipped?.name || 'Empty')}</strong>${equipped ? `<span class="dim">${esc(bonusText(equipped.bonus))}</span>` : ''}${equipped ? `<button class="btn btn-small btn-ghost" data-unequip="${esc(slot)}" data-testid="unequip-${esc(slot)}">Remove</button>` : ''}</div>
        <div class="equip-options">
          ${candidates.length
            ? candidates.map((c) => `<button class="equip-option" data-equip="${esc(c.id)}" data-testid="equip-${esc(c.id)}"><span class="equip-option-name">${iconHtml(this.game, 'items', c.id, { sizeEm: 1.35 })}<strong>${esc(c.name)}</strong> <em>${esc(bonusText(c.bonus))}</em></span><small>${esc(c.description)}</small></button>`).join('')
            : `<span class="dim small">No spare ${esc(slot)} in the bag. Visit Tilda's shop.</span>`}
        </div>
      </div>`;
    }).join('');
    return `
      <div class="panel-head"><div><div class="card-kicker">Gear</div><h2>Equipment</h2></div><div class="panel-note">Stats update immediately. Removed gear returns to the bag.</div></div>
      <div class="char-tabs">${state.party.map((m) => `<button class="char-tab ${m.id === charId ? 'active' : ''}" data-equip-char="${esc(m.id)}" data-testid="equip-char-${esc(m.id)}">${esc(this.charName(m.id))}</button>`).join('')}</div>
      <div class="equip-summary">
        <div class="sum-name">${esc(this.charName(charId))} <span class="badge">${esc(getClassFor(db, state, charId).name)}</span></div>
        <div class="sum-stats"><span>HP <strong>${stats.maxHp}</strong></span><span>PP <strong>${stats.maxPp}</strong></span><span>ATK <strong>${stats.atk}</strong></span><span>DEF <strong>${stats.def}</strong></span><span>SPD <strong>${stats.spd}</strong></span><span>LUCK <strong>${stats.luck}</strong></span></div>
      </div>
      <div class="equip-slots">${slots}</div>`;
  }

  private bindEquipmentPanel(content: HTMLElement): void {
    content.querySelectorAll<HTMLButtonElement>('[data-equip-char]').forEach((btn) => {
      btn.addEventListener('click', () => {
        this.equipChar = btn.dataset.equipChar || 'rin';
        this.renderPausePanel();
      });
    });
    content.querySelectorAll<HTMLButtonElement>('[data-equip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = equipFromBag(this.game.db, this.game.state, this.equipChar, btn.dataset.equip || '');
        this.pauseNotice = res.message;
        this.game.refreshAfterStateChange();
        this.renderPausePanel();
      });
    });
    content.querySelectorAll<HTMLButtonElement>('[data-unequip]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = unequipToBag(this.game.db, this.game.state, this.equipChar, btn.dataset.unequip as EquipSlot);
        this.pauseNotice = res.message;
        this.game.refreshAfterStateChange();
        this.renderPausePanel();
      });
    });
  }

  private questsPanelHtml(): string {
    const { db, state } = this.game;
    const quests = db.story.quests || [];
    if (!quests.length) return '<div class="empty-note">No quests are written for this game yet.</div>';
    return `
      <div class="panel-head"><div><div class="card-kicker">Journal</div><h2>Quests</h2></div><div class="panel-note">Quest steps tick when their story flags are set.</div></div>
      <div class="quest-list">
        ${quests
          .map((q) => {
            const status = state.quests[q.id]?.status || 'inactive';
            const done = q.steps.filter((s) => s.doneFlag && state.flags[s.doneFlag]).length;
            return `<article class="quest-card status-${esc(status)}" data-testid="quest-card-${esc(q.id)}">
              <div class="quest-head"><div><strong>${esc(q.title)}</strong><span class="status-pill">${status === 'complete' ? 'Complete' : status === 'active' ? 'Active' : 'Not started'}</span></div><span class="quest-progress">${done}/${q.steps.length}</span></div>
              <p>${esc(q.summary || '')}</p>
              <ul class="quest-steps">
                ${q.steps.map((s) => {
                  const isDone = s.doneFlag ? Boolean(state.flags[s.doneFlag]) : false;
                  return `<li class="${isDone ? 'done' : ''}"><span class="check">${isDone ? '✓' : ''}</span><span>${esc(s.text)}</span></li>`;
                }).join('')}
              </ul>
            </article>`;
          })
          .join('')}
      </div>`;
  }

  private savePanelHtml(): string {
    const storage = this.game.storage();
    return `
      <div class="panel-head"><div><div class="card-kicker">Two Slots</div><h2>Save / Load</h2></div><div class="panel-note">Saves live in this browser's local storage. Loading replaces the current journey.</div></div>
      <div class="slot-list">${this.slotCardsHtml('pause', storage)}</div>`;
  }

  private bindSlots(root: HTMLElement, context: 'pause' | 'savepoint' | 'title'): void {
    root.querySelectorAll<HTMLButtonElement>('[data-slot-save]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.slotSave);
        const ok = this.game.saveSlot(slot);
        if (context === 'pause') {
          if (ok) this.pauseNotice = `Saved to Slot ${slot}.`;
          this.renderPausePanel();
        } else if (context === 'savepoint') {
          if (ok) this.toast(`Saved to Slot ${slot}.`, 2000);
          this.renderSavePoint();
        } else if (context === 'title') {
          if (ok) this.toast(`Saved to Slot ${slot}.`, 2000);
          this.renderTitleSlots();
        }
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-slot-load]').forEach((btn) => {
      if (btn.dataset.testid?.startsWith('title-')) return;
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.slotLoad);
        const ok = this.game.loadSlot(slot);
        if (ok) {
          this.closeOverlay();
          this.toast(`Loaded Slot ${slot}.`, 1800);
        }
      });
    });
    root.querySelectorAll<HTMLButtonElement>('[data-slot-delete]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const slot = Number(btn.dataset.slotDelete);
        this.game.removeSlot(slot);
        if (context === 'pause') {
          this.pauseNotice = `Slot ${slot} cleared.`;
          this.renderPausePanel();
        } else if (context === 'savepoint') {
          this.toast(`Slot ${slot} cleared.`, 1600);
          this.renderSavePoint();
        }
      });
    });
  }

  // -------------------------------------------------------------------------
  // Save point, shop, inn
  // -------------------------------------------------------------------------
  openSavePoint(): void {
    this.mode = 'modal';
    this.savePointOpen = true;
    this.hideToasts();
    this.modalOnEscape = () => this.closeOverlay();
    this.modalOnKey = null;
    this.renderSavePoint();
  }

  private renderSavePoint(): void {
    const storage = this.game.storage();
    this.overlayLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card save-card" data-testid="savepoint-modal">
          <div class="savepoint-head">${propIconHtml(this.game, 'save_on', { sizeEm: 3.2, testid: 'savepoint-icon', className: 'savepoint-prop' })}<div><div class="card-kicker">Waystone</div><h2>Record your journey</h2><p class="panel-note">The crystal remembers where you stand and what you carry. Choose a slot.</p></div></div>
          <div class="slot-list">${this.slotCardsHtml('savepoint', storage)}</div>
          <div class="modal-actions"><button class="btn" data-testid="savepoint-close">Leave Waystone</button></div>
        </div>
      </div>`;
    this.overlayLayer.querySelector('[data-testid="savepoint-close"]')?.addEventListener('click', () => this.closeOverlay());
    this.bindSlots(this.overlayLayer, 'savepoint');
  }

  openShop(shopId: string): void {
    const shop = this.game.db.shops.find((s) => s.id === shopId);
    if (!shop) return;
    this.mode = 'modal';
    this.currentShopId = shopId;
    this.shopNotice = null;
    this.hideToasts();
    this.modalOnEscape = () => this.closeOverlay();
    this.modalOnKey = null;
    this.renderShop();
  }

  private renderShop(): void {
    const shop = this.game.db.shops.find((s) => s.id === this.currentShopId);
    if (!shop) return;
    const { db, state } = this.game;
    const waresHtml = shop.wares
      .map((ware) => {
        const item = ware.type === 'equipment' ? db.equipment.find((e) => e.id === ware.id) : db.items.find((i) => i.id === ware.id);
        if (!item) return '';
        const price = ('price' in item && typeof item.price === 'number') ? item.price : 0;
        const kind = ware.type === 'equipment' ? `Equipment · ${(item as any).slot}` : 'Item';
        const desc = item.description || '';
        const detail = ware.type === 'equipment' ? bonusText((item as any).bonus) : effectSummary((item as any).effect);
        const owned = (state.inventory[ware.id] || 0) + (state.equipmentBag[ware.id] || 0);
        return `<div class="shop-row">
          ${iconHtml(this.game, 'items', item.id, { sizeEm: 2.2, testid: `shop-row-icon-${item.id}` })}
          <div class="row-main"><strong>${esc(item.name)} <span class="shop-kind">${esc(kind)}</span></strong><p>${esc(desc)}</p>${detail ? `<span class="shop-detail">${esc(detail)}</span>` : ''}</div>
          <div class="shop-buy">
            <span class="price">${price} G</span>
            <button class="btn btn-small btn-gold" data-buy="${esc(ware.id)}" data-buy-type="${esc(ware.type)}" data-testid="buy-${esc(ware.id)}" ${state.gold < price ? 'disabled' : ''}>Buy</button>
            ${owned > 0 ? `<small class="owned">owned ${owned}</small>` : ''}
          </div>
        </div>`;
      })
      .join('');
    this.overlayLayer.innerHTML = `
      <div class="modal-backdrop">
        <div class="modal-card shop-card" data-testid="shop-screen">
          <div class="shop-head">
            <div><div class="card-kicker">Shop</div><h2>${esc(shop.name)}</h2><p class="panel-note">${esc(shop.greeting || '')}</p></div>
            <div class="wallet"><strong data-testid="shop-gold">${state.gold} G</strong><small>${esc(shop.keeper || '')}</small></div>
          </div>
          <div class="shop-body">
            <div class="shop-list">${waresHtml}</div>
            <aside class="shop-party">
              <h4>Party</h4>
              ${state.party.map((m) => `<div class="shop-hero"><div><strong>${esc(this.charName(m.id))}</strong><small>Lv ${m.level} · ${esc(getClassFor(db, state, m.id).name)}</small></div><div class="shop-hero-bars">${bar(m.hp, m.maxHp, 'hp', `${m.hp}/${m.maxHp}`)}${bar(m.pp, m.maxPp, 'pp', `${m.pp}/${m.maxPp}`)}</div></div>`).join('')}
              <p class="shop-tip">New equipment goes to your bag. Equip it from the pause menu (X).</p>
            </aside>
          </div>
          <div class="modal-actions"><span class="dim small">Gold: ${state.gold} G${this.shopNotice ? ` · <strong class="shop-notice" data-testid="shop-notice">${esc(this.shopNotice)}</strong>` : ''}</span><button class="btn" data-testid="shop-leave">Leave Shop</button></div>
        </div>
      </div>`;
    this.overlayLayer.querySelector('[data-testid="shop-leave"]')?.addEventListener('click', () => this.closeOverlay());
    this.overlayLayer.querySelectorAll<HTMLButtonElement>('[data-buy]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const res = buyFromShop(this.game.db, this.game.state, { id: btn.dataset.buy || '', type: (btn.dataset.buyType as 'item' | 'equipment') || 'item' });
        this.shopNotice = res.message;
        this.game.refreshAfterStateChange();
        this.renderShop();
      });
    });
  }

  openInn(innId: string): void {
    const inn = this.game.db.project.inns.find((i) => i.id === innId);
    if (!inn) return;
    this.mode = 'modal';
    this.currentInnId = innId;
    this.hideToasts();
    this.modalOnEscape = () => this.closeOverlay();
    this.modalOnKey = null;
    this.renderInn();
  }

  private renderInn(restedText?: string): void {
    const inn = this.game.db.project.inns.find((i) => i.id === this.currentInnId);
    if (!inn) return;
    const { db, state } = this.game;
    if (restedText) {
      this.overlayLayer.innerHTML = `
        <div class="modal-backdrop"><div class="modal-card inn-card" data-testid="inn-screen">
          <div class="card-kicker">The Wayfarer's Rest</div><h2>Morning</h2>
          <p class="inn-text">${esc(restedText)}</p>
          <div class="modal-actions"><button class="btn btn-primary" data-testid="inn-continue">Continue</button></div>
        </div></div>`;
      this.overlayLayer.querySelector('[data-testid="inn-continue"]')?.addEventListener('click', () => this.closeOverlay());
      return;
    }
    const canAfford = state.gold >= inn.price;
    const needsRest = state.party.some((m) => m.hp < m.maxHp || m.pp < m.maxPp || m.hp <= 0);
    this.overlayLayer.innerHTML = `
      <div class="modal-backdrop"><div class="modal-card inn-card" data-testid="inn-screen">
        <div class="card-kicker">Inn</div><h2>${esc(inn.name)}</h2>
        <p class="inn-text">${esc(inn.greeting)}</p>
        <div class="inn-details">
          <div class="inn-price"><span>Room for four</span><strong>${inn.price} G</strong></div>
          <div class="inn-party">${state.party.map((m) => `<div class="inn-hero"><span>${esc(this.charName(m.id))}</span>${bar(m.hp, m.maxHp, 'hp', `${m.hp}/${m.maxHp}`)}${bar(m.pp, m.maxPp, 'pp', `${m.pp}/${m.maxPp}`)}</div>`).join('')}</div>
          <div class="inn-wallet">Your gold: <strong>${state.gold} G</strong>${needsRest ? '' : ' · Everyone is already full of energy.'}</div>
        </div>
        <div class="modal-actions">
          <button class="btn" data-testid="inn-leave">Not now</button>
          <button class="btn btn-primary" data-testid="inn-rest" ${!canAfford ? 'disabled' : ''}>${canAfford ? `Rest for ${inn.price} G` : 'Not enough gold'}</button>
        </div>
      </div></div>`;
    this.overlayLayer.querySelector('[data-testid="inn-leave"]')?.addEventListener('click', () => this.closeOverlay());
    this.overlayLayer.querySelector('[data-testid="inn-rest"]')?.addEventListener('click', () => {
      const res = restAtInn(db, state, this.currentInnId || inn.id);
      this.game.refreshAfterStateChange();
      if (res.ok) this.renderInn(res.message);
      else this.toast(res.message);
    });
  }

  // -------------------------------------------------------------------------
  // Keyboard routing while an overlay is open
  // -------------------------------------------------------------------------
  handleKey(e: KeyboardEvent): boolean {
    if (this.mode === 'title') return true;
    if (this.lorePopupId) {
      const k = e.key.toLowerCase();
      if (k === 'escape' || k === 'x' || k === 'z' || k === 'enter' || k === ' ') {
        e.preventDefault();
        this.closeLorePopup();
      }
      return true;
    }
    if (this.mode === 'dialogue' && this.dialogue) {
      const key = e.key.toLowerCase();
      const d = this.dialogue;
      if (d.choicesVisible) {
        const num = Number(e.key);
        if (Number.isInteger(num) && num >= 1 && num <= d.opts.choices.length) {
          e.preventDefault();
          this.resolveDialogueChoice(num - 1);
          return true;
        }
        return true;
      }
      if (key === 'z' || key === 'enter' || key === ' ') {
        e.preventDefault();
        this.advanceDialogue();
      }
      return true;
    }
    if (this.mode === 'choice' && this.choiceState) {
      const num = Number(e.key);
      if (Number.isInteger(num) && num >= 1 && num <= this.choiceState.count) {
        e.preventDefault();
        this.choiceState.pick(num - 1);
      }
      return true;
    }
    if (this.mode === 'modal') {
      if (this.modalOnKey?.(e)) return true;
      if (e.key === 'Escape' || e.key === 'x' || e.key === 'X') {
        if (this.modalOnEscape) {
          e.preventDefault();
          this.modalOnEscape();
        }
      }
      return true;
    }
    return false;
  }
}

