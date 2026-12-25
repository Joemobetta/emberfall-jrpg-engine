/**
 * Duel UI: the normal battle screen reused for player-versus-player fights.
 *
 * The client never settles a turn. It shows the two leaders facing each other, sends the chosen
 * action to the server (`duelAction`) and plays the events the server broadcasts (`duelStart`,
 * `duelUpdate`). HP/PP/item counts shown after a round come from the server snapshot.
 */
import type { Game } from './main';
import type {
  DelveDuelErrorMessage,
  DelveDuelStartMessage,
  DelveDuelUpdateMessage,
  DuelAction,
  DuelEvent,
  DuelFighterView,
} from '../../shared/delve';
import { duelFleeChance, effectiveDuelStat } from '../engine/duel';
import { esc } from './overlays';
import { iconHtml } from './icons';
import { paletteAt, paletteOutline } from '../engine/palette';

export interface DuelScene {
  myKey: string;
  oppKey: string;
  my: DuelFighterView;
  opp: DuelFighterView;
  targetKey: string | null;
  attack: { key: string; start: number } | null;
  hit: { key: string; start: number } | null;
  round: number;
  phase: 'active' | 'over';
}

export interface DuelCallbacks {
  sendAction: (duelId: string, action: DuelAction) => void;
  onClose: (duelId: string) => void;
}

interface PickerEntry {
  label: string;
  hint?: string;
  testid: string;
  value: string;
  disabled?: boolean;
  tone?: 'primary' | 'gold' | 'danger';
  icon?: string;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export class DuelUI {
  private game: Game;
  private callbacks: DuelCallbacks;
  private layer: HTMLElement;
  private delveLayer: HTMLElement | null;
  private root!: HTMLElement;
  private logEl!: HTMLElement;
  private enemyCardsEl!: HTMLElement;
  private commandEl!: HTMLElement;
  private partyEl!: HTMLElement;
  private modalHost!: HTMLElement;

  duelId = '';
  private myKey = '';
  private fighters: DuelFighterView[] = [];
  private display: Record<string, { hp: number; pp: number; items: Record<string, number> }> = {};
  private round = 0;
  private phase: 'active' | 'over' = 'active';
  private awaiting: string[] = [];
  private logs: { text: string; type?: string; big?: boolean }[] = [];
  private busy = false;
  private submitted = false;
  private chosenLabel = '';
  private picker: 'none' | 'ability' | 'item' = 'none';
  private queue: Promise<void> = Promise.resolve();
  private closed = false;
  private targetKey: string | null = null;
  private attack: { key: string; start: number } | null = null;
  private hit: { key: string; start: number } | null = null;
  private finalUpdate: DelveDuelUpdateMessage | null = null;
  private delaying = 320;

  constructor(game: Game, callbacks: DuelCallbacks) {
    this.game = game;
    this.callbacks = callbacks;
    this.layer = document.getElementById('battle-layer') as HTMLElement;
    this.delveLayer = document.getElementById('delve-layer');
  }

  isOpen(): boolean {
    return !this.closed && !!this.root;
  }

  // -------------------------------------------------------------------------
  // Shell
  // -------------------------------------------------------------------------
  private frameHtml(): string {
    const m = this.game.db.manifest;
    const src = m.ui?.['battle-frame'];
    if (src && this.game.assetAvailable(src)) {
      return `<div class="battle-frame" data-testid="duel-frame" data-frame-source="sprite" style="background-image:url('${esc(src)}')" aria-hidden="true"></div>`;
    }
    const ink = paletteOutline(m.palette);
    const accent = paletteAt(m.palette, '#9a743f', 5);
    return `<div class="battle-frame battle-frame-fallback" data-testid="duel-frame" data-frame-source="flat" style="border-color:${ink};box-shadow:inset 0 0 0 0.14em ${accent};" aria-hidden="true"></div>`;
  }

  private openShell(): void {
    this.layer.innerHTML = `
      <div class="battle-root" data-testid="duel-ui" data-phase="input" data-round="0">
        ${this.frameHtml()}
        <div class="battle-top">
          <div class="battle-log" data-testid="duel-log"></div>
          <div class="enemy-cards" data-testid="duel-cards"></div>
        </div>
        <div class="battle-bottom">
          <div class="battle-command" data-testid="duel-command"></div>
          <div class="battle-party" data-testid="duel-party"></div>
        </div>
        <div class="battle-modal-host" data-testid="duel-modal-host"></div>
      </div>`;
    const root = this.layer.querySelector('[data-testid="duel-ui"]') as HTMLElement;
    this.root = root;
    this.logEl = root.querySelector('[data-testid="duel-log"]') as HTMLElement;
    this.enemyCardsEl = root.querySelector('[data-testid="duel-cards"]') as HTMLElement;
    this.commandEl = root.querySelector('[data-testid="duel-command"]') as HTMLElement;
    this.partyEl = root.querySelector('[data-testid="duel-party"]') as HTMLElement;
    this.modalHost = root.querySelector('[data-testid="duel-modal-host"]') as HTMLElement;
    this.delveLayer?.classList.add('duel-hidden');
  }

  private close(): void {
    if (this.closed) return;
    this.closed = true;
    this.layer.innerHTML = '';
    this.delveLayer?.classList.remove('duel-hidden');
    this.callbacks.onClose(this.duelId);
  }

  // -------------------------------------------------------------------------
  // Data helpers
  // -------------------------------------------------------------------------
  private me(): DuelFighterView | null {
    return this.fighters.find((f) => f.key === this.myKey) || null;
  }

  private opp(): DuelFighterView | null {
    return this.fighters.find((f) => f.key !== this.myKey) || null;
  }

  private oppKey(): string {
    return this.opp()?.key || '';
  }

  private shown(key: string): { hp: number; pp: number; items: Record<string, number> } {
    return this.display[key] || { hp: 0, pp: 0, items: {} };
  }

  private syncDisplay(): void {
    for (const f of this.fighters) {
      this.display[f.key] = { hp: f.hp, pp: f.pp, items: { ...f.items } };
    }
  }

  private withDisplay(f: DuelFighterView): DuelFighterView {
    const d = this.shown(f.key);
    return { ...f, hp: d.hp, pp: d.pp, items: { ...d.items } };
  }

  scene(): DuelScene | null {
    const my = this.me();
    const opp = this.opp();
    if (!my || !opp) return null;
    return {
      myKey: this.myKey,
      oppKey: opp.key,
      my: this.withDisplay(my),
      opp: this.withDisplay(opp),
      targetKey: this.targetKey,
      attack: this.attack,
      hit: this.hit,
      round: this.round,
      phase: this.phase,
    };
  }

  // -------------------------------------------------------------------------
  // Public: start, update, error
  // -------------------------------------------------------------------------
  open(start: DelveDuelStartMessage, myKey: string): void {
    if (this.isOpen()) {
      if (this.duelId === start.duelId) return;
      this.layer.innerHTML = '';
      this.delveLayer?.classList.remove('duel-hidden');
    }
    this.duelId = start.duelId;
    this.myKey = myKey;
    this.fighters = start.fighters.map((f) => ({ ...f, abilities: [...f.abilities], items: { ...f.items }, buffs: JSON.parse(JSON.stringify(f.buffs || {})) }));
    this.round = start.round || 0;
    this.phase = 'active';
    this.awaiting = [...(start.awaiting || [])];
    this.logs = [];
    this.busy = false;
    this.submitted = !this.awaiting.includes(myKey);
    this.chosenLabel = '';
    this.picker = 'none';
    this.closed = false;
    this.finalUpdate = null;
    this.syncDisplay();
    this.openShell();
    const my = this.me();
    const opp = this.opp();
    if (my && opp) {
      this.pushLog(`Duel: ${my.playerName} (${my.name}) vs ${opp.playerName} (${opp.name}).`, 'system');
      this.pushLog(this.submitted ? `Waiting for ${opp.name} (${opp.playerName})…` : `Round ${this.round + 1} — choose your action.`, 'info');
    }
    this.targetKey = this.submitted ? null : this.oppKey();
    this.renderAll();
  }

  applyUpdate(msg: DelveDuelUpdateMessage): void {
    if (!this.isOpen() || msg.duelId !== this.duelId) return;
    this.finalUpdate = msg;
    this.queue = this.queue.then(() => this.playUpdate(msg)).catch(() => undefined);
  }

  showError(msg: DelveDuelErrorMessage): void {
    if (!this.isOpen() || msg.duelId !== this.duelId) return;
    this.pushLog(msg.message, 'system');
    this.busy = false;
    this.submitted = false;
    this.chosenLabel = '';
    this.picker = 'none';
    this.targetKey = this.oppKey();
    this.renderAll();
  }

  private async playUpdate(msg: DelveDuelUpdateMessage): Promise<void> {
    if (this.closed) return;
    this.busy = true;
    this.picker = 'none';
    this.submitted = false;
    this.chosenLabel = '';
    this.renderAll();

    for (const ev of msg.events || []) {
      if (ev.type === 'round') this.pushLog(ev.text, 'round');
      else this.pushLog(ev.text, ev.type, ev.big);
      if (ev.source && ev.type !== 'round' && ev.type !== 'system') this.attack = { key: ev.source, start: performance.now() };
      if (ev.type === 'damage' && ev.target && typeof ev.amount === 'number') {
        this.hit = { key: ev.target, start: performance.now() };
        const d = this.display[ev.target];
        if (d) d.hp = Math.max(0, d.hp - ev.amount);
      }
      if (ev.type === 'heal' && ev.target && typeof ev.amount === 'number') {
        const d = this.display[ev.target];
        const f = this.fighters.find((x) => x.key === ev.target);
        if (d && f) d.hp = Math.min(f.maxHp, d.hp + ev.amount);
      }
      this.renderAll();
      const ms = ev.type === 'round' ? 130 : ev.big ? 430 : this.delaying;
      await delay(ms);
    }

    this.attack = null;
    this.hit = null;
    this.targetKey = null;
    this.fighters = msg.fighters.map((f) => ({ ...f, abilities: [...f.abilities], items: { ...f.items }, buffs: JSON.parse(JSON.stringify(f.buffs || {})) }));
    this.round = msg.round;
    this.phase = msg.phase;
    this.awaiting = [...(msg.awaiting || [])];
    this.syncDisplay();
    this.busy = false;
    this.submitted = false;
    this.chosenLabel = '';
    this.renderAll();

    if (msg.phase === 'active') {
      this.targetKey = this.oppKey();
      this.pushLog(`Round ${this.round + 1} — choose your action.`, 'info');
      this.renderAll();
      return;
    }
    this.showOutcome(msg);
  }

  // -------------------------------------------------------------------------
  // Rendering
  // -------------------------------------------------------------------------
  private renderAll(): void {
    if (!this.root) return;
    this.renderLog();
    this.renderCards();
    this.renderCommand();
    this.root.dataset.phase = this.busy ? 'resolving' : this.phase === 'over' ? 'over' : this.submitted ? 'waiting' : 'input';
    this.root.dataset.round = String(this.round);
  }

  private pushLog(text: string, type?: string, big?: boolean): void {
    this.logs.push({ text, type, big });
    if (this.logs.length > 7) this.logs.shift();
    this.renderLog();
  }

  private renderLog(): void {
    if (!this.logEl) return;
    this.logEl.innerHTML = this.logs
      .slice(-6)
      .map((l) => `<div class="log-line log-${esc(l.type || 'info')} ${l.big ? 'log-big' : ''}">${esc(l.text)}</div>`)
      .join('');
  }

  private tagsFor(f: DuelFighterView, hp: number): string {
    const tags: string[] = ['<span class="b-tag tag-duel">In a fight</span>'];
    if (f.defending) tags.push('<span class="b-tag tag-ward">Defending</span>');
    for (const stat of ['atk', 'def', 'spd'] as const) {
      const b = f.buffs?.[stat];
      if (b) tags.push(`<span class="b-tag tag-broken">${stat.toUpperCase()} +${Math.round(b.amount * 25)}% · ${b.turns}</span>`);
    }
    if (hp <= 0) tags.push('<span class="b-tag tag-dead">Fallen</span>');
    return tags.join('');
  }

  private renderCards(): void {
    const my = this.me();
    const opp = this.opp();
    if (!my || !opp || !this.enemyCardsEl || !this.partyEl) return;

    const oppHp = this.shown(opp.key).hp;
    const oppPp = this.shown(opp.key).pp;
    const oppPct = Math.max(0, Math.min(100, Math.round((oppHp / Math.max(1, opp.maxHp)) * 100)));
    this.enemyCardsEl.innerHTML = `
      <div class="enemy-card ${oppHp <= 0 ? 'dead' : ''}" data-testid="duel-opponent-card">
        <div class="enemy-card-top"><strong>${esc(opp.name)}</strong><span>${esc(opp.playerName)} · Lv ${opp.level}</span></div>
        <div class="ebar"><div class="ebar-fill" style="width:${oppPct}%"></div></div>
        <div class="enemy-card-bottom"><span>HP ${oppHp}/${opp.maxHp} · PP ${oppPp}/${opp.maxPp}</span><span>${esc(opp.className)} · ${esc(opp.element)}</span></div>
        <div class="b-tags duel-tags" data-testid="duel-opponent-tags">${this.tagsFor(opp, oppHp)}</div>
      </div>`;

    const myHp = this.shown(my.key).hp;
    const myPp = this.shown(my.key).pp;
    const hpPct = Math.max(0, Math.min(100, Math.round((myHp / Math.max(1, my.maxHp)) * 100)));
    const ppPct = Math.max(0, Math.min(100, Math.round((myPp / Math.max(1, my.maxPp)) * 100)));
    const def = this.game.db.characters.find((c) => c.id === my.charId);
    const portrait = this.game.ui.portraitUrl(def?.portrait);
    const choosing = this.phase === 'active' && !this.busy && !this.submitted;
    let status = '';
    if (myHp <= 0) status = 'Fallen';
    else if (this.phase === 'over') status = this.finalUpdate?.winnerKey === my.key ? 'Winner' : 'Duel over';
    else if (this.busy) status = 'Resolving…';
    else if (this.submitted) status = this.chosenLabel ? `${this.chosenLabel} · Waiting…` : 'Waiting…';
    else if (choosing) status = 'Acting…';
    this.partyEl.innerHTML = `
      <div class="bp-card ${choosing ? 'active' : ''} ${myHp <= 0 ? 'ko' : ''}" data-testid="duel-self-card">
        ${portrait ? `<img class="bp-portrait" src="${esc(portrait)}" alt="">` : ''}
        <div class="bp-main">
          <div class="bp-top"><strong>${esc(my.name)}</strong><span class="bp-lv">Lv ${my.level}</span><span class="bp-class">${esc(my.className)} · ${esc(my.playerName)}</span></div>
          <div class="bp-bars">
            <div class="bp-meter hp"><div class="bp-fill" style="width:${hpPct}%"></div><span>HP ${myHp}/${my.maxHp}</span></div>
            <div class="bp-meter pp"><div class="bp-fill" style="width:${ppPct}%"></div><span>PP ${myPp}/${my.maxPp}</span></div>
          </div>
        </div>
        <div class="bp-status">${esc(status)}</div>
      </div>`;
  }

  private entryHtml(e: PickerEntry): string {
    return `<button class="battle-btn ${e.tone ? `tone-${e.tone}` : ''}" type="button" data-pick="${esc(e.value)}" data-testid="${esc(e.testid)}" ${e.disabled ? 'disabled' : ''} title="${esc(e.hint || '')}"><span class="bb-top">${e.icon ? iconHtml(this.game, 'commands', e.icon, { sizeEm: 1.55 }) : ''}<span class="bb-label">${esc(e.label)}</span></span>${e.hint ? `<span class="bb-hint">${esc(e.hint)}</span>` : ''}</button>`;
  }

  private renderCommand(): void {
    if (!this.commandEl) return;
    const my = this.me();
    const opp = this.opp();
    if (!my || !opp) return;
    const me = this.withDisplay(my);
    const them = this.withDisplay(opp);
    if (this.phase === 'over') {
      this.commandEl.innerHTML = '';
      return;
    }
    if (this.busy) {
      this.commandEl.innerHTML = `<div class="cmd-prompt resolving" data-testid="duel-prompt"><span class="spinner"></span>Resolving round…</div>`;
      return;
    }
    if (this.submitted) {
      this.commandEl.innerHTML = `<div class="cmd-prompt resolving" data-testid="duel-prompt"><span class="spinner"></span>Waiting for ${esc(opp.name)} (${esc(opp.playerName)})…</div>`;
      return;
    }

    if (this.picker === 'ability') {
      const entries: PickerEntry[] = [];
      for (const id of me.abilities) {
        const def = this.game.db.abilities.find((a) => a.id === id);
        if (!def) continue;
        entries.push({
          label: def.name,
          hint: `${def.ppCost} PP · ${def.element} · ${def.description || def.kind}`,
          testid: `duel-ability-${def.id}`,
          value: def.id,
          disabled: me.pp < def.ppCost,
          icon: 'ability',
        });
      }
      if (!entries.length) entries.push({ label: 'No battle abilities', hint: 'This leader has no abilities yet.', testid: 'duel-ability-none', value: '__none', disabled: true });
      this.commandEl.innerHTML = `
        <div class="cmd-prompt" data-testid="duel-prompt">${esc(me.name)} · Ability · ${me.pp} PP available</div>
        <div class="cmd-grid list">${entries.map((e) => this.entryHtml(e)).join('')}</div>
        <div class="cmd-back-row"><button class="battle-btn ghost" type="button" data-back data-testid="duel-back">← Back</button></div>`;
      this.commandEl.querySelectorAll<HTMLButtonElement>('button[data-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.pick || '';
          const def = this.game.db.abilities.find((a) => a.id === id);
          if (!def || me.pp < def.ppCost) return;
          this.submit({ type: 'ability', abilityId: def.id }, def.name);
        });
      });
      this.commandEl.querySelector<HTMLButtonElement>('button[data-back]')?.addEventListener('click', () => {
        this.picker = 'none';
        this.renderAll();
      });
      return;
    }

    if (this.picker === 'item') {
      const entries: PickerEntry[] = [];
      for (const [id, count] of Object.entries(me.items)) {
        if (count <= 0) continue;
        const def = this.game.db.items.find((i) => i.id === id);
        if (!def || def.kind !== 'consumable' || !def.usableInBattle) continue;
        const healHp = def.effect?.healHp ?? 0;
        const healPp = def.effect?.healPp ?? 0;
        if (healHp <= 0 && healPp <= 0) continue;
        const hint = [healHp > 0 ? `Heal ${healHp} HP` : '', healPp > 0 ? `Heal ${healPp} PP` : ''].filter(Boolean).join(' · ');
        entries.push({ label: `${def.name} x${count}`, hint, testid: `duel-item-${def.id}`, value: def.id, icon: 'item' });
      }
      if (!entries.length) entries.push({ label: 'No usable items', hint: 'Herbs and Ether Drops from your pack appear here.', testid: 'duel-item-none', value: '__none', disabled: true });
      this.commandEl.innerHTML = `
        <div class="cmd-prompt" data-testid="duel-prompt">${esc(me.name)} · Items in your delve pack</div>
        <div class="cmd-grid list">${entries.map((e) => this.entryHtml(e)).join('')}</div>
        <div class="cmd-back-row"><button class="battle-btn ghost" type="button" data-back data-testid="duel-back">← Back</button></div>`;
      this.commandEl.querySelectorAll<HTMLButtonElement>('button[data-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.pick || '';
          const def = this.game.db.items.find((i) => i.id === id);
          if (!def || (me.items[id] || 0) <= 0) return;
          this.submit({ type: 'item', itemId: def.id }, def.name);
        });
      });
      this.commandEl.querySelector<HTMLButtonElement>('button[data-back]')?.addEventListener('click', () => {
        this.picker = 'none';
        this.renderAll();
      });
      return;
    }

    const mySpd = effectiveDuelStat(me, 'spd');
    const oppSpd = effectiveDuelStat(them, 'spd');
    const fleeChance = Math.round(duelFleeChance(mySpd, oppSpd) * 100);
    const hasAbility = me.abilities.length > 0;
    const hasItem = Object.entries(me.items).some(([id, count]) => {
      if (count <= 0) return false;
      const def = this.game.db.items.find((i) => i.id === id);
      return !!def && def.kind === 'consumable' && def.usableInBattle && ((def.effect?.healHp ?? 0) > 0 || (def.effect?.healPp ?? 0) > 0);
    });
    const entries: PickerEntry[] = [
      { label: 'Attack', hint: 'Strike the other leader', testid: 'cmd-attack', value: 'attack', tone: 'primary', icon: 'attack' },
      { label: 'Ability', hint: 'Spend PP', testid: 'cmd-ability', value: 'ability', disabled: !hasAbility, icon: 'ability' },
      { label: 'Item', hint: 'Use the pack', testid: 'cmd-item', value: 'item', disabled: !hasItem, icon: 'item' },
      { label: 'Defend', hint: 'Halve damage this round', testid: 'cmd-defend', value: 'defend', icon: 'defend' },
      { label: 'Flee', hint: `${fleeChance}% chance`, testid: 'cmd-flee', value: 'flee', tone: 'danger', icon: 'flee' },
    ];
    this.commandEl.innerHTML = `
      <div class="cmd-prompt" data-testid="duel-prompt">Round ${this.round + 1} · ${esc(me.name)} · HP ${me.hp}/${me.maxHp} · PP ${me.pp}/${me.maxPp} — choose an action</div>
      <div class="cmd-grid grid">${entries.map((e) => this.entryHtml(e)).join('')}</div>`;
    this.commandEl.querySelectorAll<HTMLButtonElement>('button[data-pick]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pick = btn.dataset.pick || '';
        if (pick === 'attack') this.submit({ type: 'attack' }, 'Attack');
        else if (pick === 'defend') this.submit({ type: 'defend' }, 'Defend');
        else if (pick === 'flee') this.submit({ type: 'flee' }, 'Flee');
        else if (pick === 'ability') {
          this.picker = 'ability';
          this.renderAll();
        } else if (pick === 'item') {
          this.picker = 'item';
          this.renderAll();
        }
      });
    });
  }

  private submit(action: DuelAction, label: string): void {
    if (this.phase !== 'active' || this.busy || this.submitted) return;
    this.submitted = true;
    this.chosenLabel = label;
    this.picker = 'none';
    this.targetKey = null;
    this.renderAll();
    this.callbacks.sendAction(this.duelId, action);
  }

  private showOutcome(msg: DelveDuelUpdateMessage): void {
    const my = this.me();
    const opp = this.opp();
    if (!my || !opp || !this.modalHost) return;
    const outcome = msg.outcome || '';
    let kind: 'win' | 'loss' | 'fled' | 'timeout' = 'timeout';
    let kicker = 'Player fight';
    let title = 'Duel over';
    let text = '';
    if (outcome === 'timeout') {
      kind = 'timeout';
      kicker = 'Out of time';
      title = 'The delve collapses';
      text = 'The timer ran out. The duel is over.';
    } else if (outcome === 'defeat' || outcome === 'forfeit') {
      if (msg.winnerKey === this.myKey) {
        kind = 'win';
        kicker = 'Player fight';
        title = 'Duel won!';
        text =
          outcome === 'forfeit'
            ? `${opp.playerName} (${opp.name}) forfeited the duel. Their loot bag is on the map — open it before you extract.`
            : `${opp.playerName} (${opp.name}) falls. A loot bag dropped where they stood — open it before you extract.`;
      } else {
        kind = 'loss';
        kicker = 'Defeat';
        title = outcome === 'forfeit' ? 'Duel forfeited' : 'You fell in the duel';
        text = `${opp.playerName} (${opp.name}) wins the duel. Your run loot dropped in a loot bag.`;
      }
    } else if (outcome === 'fled') {
      if (msg.fledKey === this.myKey) {
        kind = 'fled';
        kicker = 'Escaped';
        title = 'You escaped the duel';
        text = 'You are back on the map. No challenges for 2 seconds.';
      } else {
        kind = 'win';
        kicker = 'Player fight';
        title = 'They fled!';
        text = `${opp.playerName} (${opp.name}) escaped the duel. You hold the room.`;
      }
    }
    this.modalHost.innerHTML = `
      <div class="battle-result-backdrop">
        <div class="battle-result ${kind === 'loss' ? 'defeat' : ''}" data-testid="duel-result" data-outcome="${esc(kind)}" data-fight-outcome="${esc(outcome)}" data-winner="${esc(msg.winnerKey || '')}">
          <div class="card-kicker">${esc(kicker)}</div>
          <h2>${esc(title)}</h2>
          <p class="panel-note">${esc(text)}</p>
          <div class="modal-actions"><button class="btn btn-primary" type="button" data-testid="duel-continue">Continue</button></div>
        </div>
      </div>`;
    this.modalHost.querySelector<HTMLButtonElement>('[data-testid="duel-continue"]')?.addEventListener('click', () => {
      this.close();
    });
  }
}
