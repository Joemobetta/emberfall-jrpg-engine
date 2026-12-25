/** Turn-based battle interface. All combat math lives in src/engine/battle.ts. */
import type { Game } from './main';
import type { PartyMember } from '../engine/types';
import type { BattleAction, BattleState as EngineBattleState } from '../engine/battle';
import {
  awardVictory,
  getAliveEnemies,
  resolveRound,
  startBattle,
  type VictorySummary,
} from '../engine/battle';
import {
  characterName,
  cloneState,
  itemName,
  restoreStateInPlace,
} from '../engine/state';
import {
  computeStats,
  getBattleAbilities,
  getClassFor,
} from '../engine/stats';
import {
  getSpiritDef,
  getSummonAvailability,
  settleSpiritsAfterBattle,
} from '../engine/spirits';
import { esc, bonusText } from './overlays';
import { iconHtml } from './icons';
import { paletteAt, paletteOutline } from '../engine/palette';
import { effectsForEvent, type BattleFxSpec } from '../engine/battle-fx';
import type { PartyBattleAnimState } from '../engine/battle-layout';
import {
  ENEMY_ATTACK_FRAME_MS,
  ENEMY_DEATH_FRAME_MS,
  ENEMY_HURT_FRAME_MS,
  ENEMY_MOVE_LEAD_MS,
  enemyHasPhaseClips,
  type EnemyBattleAnimState,
} from '../engine/animation';

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

interface PickerEntry<T extends string> {
  label: string;
  hint?: string;
  testid: string;
  value: T;
  disabled?: boolean;
  tone?: 'primary' | 'gold' | 'danger';
  /** Icon sheet key (icons.commands / icons.items) and slot name. */
  iconSheet?: string;
  icon?: string;
  iconTestid?: string;
}

const delay = (ms: number) => wait(ms);

export class BattleUI {
  private game: Game;
  private encounterId: string;
  private layer: HTMLElement;
  private root!: HTMLElement;
  private logEl!: HTMLElement;
  private enemyCardsEl!: HTMLElement;
  private commandEl!: HTMLElement;
  private partyEl!: HTMLElement;
  private modalHost!: HTMLElement;
  private battle!: EngineBattleState;
  private snapshot: ReturnType<typeof cloneState>;
  private logs: { text: string; type?: string; big?: boolean }[] = [];
  private actions: Record<string, BattleAction> = {};
  private actionLabels: Record<string, string> = {};
  private activeChar: string | null = null;
  private targetUid: string | null = null;
  private enemyMove: { uid: string; start: number } | null = null;
  private enemyAttack: { uid: string; start: number } | null = null;
  private enemyHurt: Record<string, number> = {};
  private enemyDeath: Record<string, number> = {};
  private partyAct: { id: string; start: number; kind?: string } | null = null;
  private partyHurt: Record<string, number> = {};
  private effects: BattleFxSpec[] = [];
  private fxSeq = 0;
  private lastActionSeq = -1;
  private delayMs = 250;
  private summary: VictorySummary | null = null;

  constructor(game: Game, encounterId: string) {
    this.game = game;
    this.encounterId = encounterId;
    this.layer = document.getElementById('battle-layer') as HTMLElement;
    this.snapshot = cloneState(game.state);
    const db = game.db;
    const state = game.state;
    this.battle = startBattle(db, state, encounterId);
    this.resetIntroLog();
  }

  private resetIntroLog(): void {
    if (this.battle.intro) {
      this.logs = [{ text: this.battle.intro, type: 'system' }];
      return;
    }
    const enc = this.game.db.encounters.find((e) => e.id === this.encounterId);
    this.logs = [{ text: `${enc?.name || 'Enemies'} appear!`, type: 'system' }];
  }

  async run(): Promise<'victory' | 'fled' | 'title'> {
    this.open();
    try {
      while (true) {
        if (this.battle.phase === 'input') {
          await this.playRound();
          continue;
        }
        if (this.battle.phase === 'victory') {
          const summary = awardVictory(this.game.db, this.game.state, this.battle);
          this.summary = summary;
          this.game.refreshAfterStateChange();
          this.updateAll();
          await this.showVictory(summary);
          return 'victory';
        }
        if (this.battle.phase === 'fled') {
          settleSpiritsAfterBattle(this.game.db, this.game.state);
          this.game.refreshAfterStateChange();
          return 'fled';
        }
        if (this.battle.phase === 'defeat') {
          const choice = await this.showDefeat();
          if (choice === 'retry') {
            restoreStateInPlace(this.game.state, this.snapshot);
            this.game.refreshAfterStateChange();
            this.battle = startBattle(this.game.db, this.game.state, this.encounterId);
            this.resetIntroLog();
            this.actions = {};
            this.actionLabels = {};
            this.activeChar = null;
            this.targetUid = null;
            this.updateAll();
            continue;
          }
          return 'title';
        }
      }
    } finally {
      this.close();
    }
  }

  // -------------------------------------------------------------------------
  // Shell + rendering
  // -------------------------------------------------------------------------
  /** Battle UI frame from manifest ui.battle-frame; flat palette border when the file is missing. */
  private frameHtml(): string {
    const m = this.game.db.manifest;
    const src = m.ui?.['battle-frame'];
    if (src && this.game.assetAvailable(src)) {
      return `<div class="battle-frame" data-testid="battle-frame" data-frame-source="sprite" style="background-image:url('${esc(src)}')" aria-hidden="true"></div>`;
    }
    const ink = paletteOutline(m.palette);
    const accent = paletteAt(m.palette, '#9a743f', 5);
    return `<div class="battle-frame battle-frame-fallback" data-testid="battle-frame" data-frame-source="flat" style="border-color:${ink};box-shadow:inset 0 0 0 0.14em ${accent};" aria-hidden="true"></div>`;
  }

  private open(): void {
    this.layer.innerHTML = `
      <div class="battle-root" data-testid="battle-ui" data-phase="input" data-active-char="">
        ${this.frameHtml()}
        <div class="battle-top">
          <div class="battle-log" data-testid="battle-log"></div>
          <div class="enemy-cards" data-testid="enemy-cards"></div>
        </div>
        <div class="battle-bottom">
          <div class="battle-command" data-testid="battle-command"></div>
          <div class="battle-party" data-testid="battle-party"></div>
        </div>
        <div class="battle-modal-host" data-testid="battle-modal-host"></div>
      </div>`;
    const root = this.layer.querySelector('[data-testid="battle-ui"]') as HTMLElement;
    this.root = root;
    this.logEl = root.querySelector('[data-testid="battle-log"]') as HTMLElement;
    this.enemyCardsEl = root.querySelector('[data-testid="enemy-cards"]') as HTMLElement;
    this.commandEl = root.querySelector('[data-testid="battle-command"]') as HTMLElement;
    this.partyEl = root.querySelector('[data-testid="battle-party"]') as HTMLElement;
    this.modalHost = root.querySelector('[data-testid="battle-modal-host"]') as HTMLElement;
    this.updateAll();
  }

  private close(): void {
    this.layer.innerHTML = '';
    this.game.setBattleView(null, null);
  }

  private updateAll(): void {
    this.setBattleView();
    this.renderLog();
    this.renderEnemyCards();
    this.renderPartyCards();
    this.root.dataset.phase = this.battle.phase;
    this.root.dataset.activeChar = this.activeChar || '';
  }

  private enemyAnimState(): EnemyBattleAnimState {
    return { attack: this.enemyAttack, move: this.enemyMove, hurt: this.enemyHurt, death: this.enemyDeath };
  }

  private enemyDef(uid: string) {
    const enemy = this.battle.enemies.find((e) => e.uid === uid);
    if (!enemy) return null;
    const species = this.game.db.enemies.find((s) => s.id === enemy.speciesId);
    return this.game.db.manifest.enemies?.[species?.sprite || enemy.speciesId] || null;
  }

  private setBattleView(): void {
    const partyAnim: PartyBattleAnimState = { active: this.partyAct, hurt: this.partyHurt };
    this.game.setBattleView(this.battle, this.targetUid, this.enemyAnimState(), partyAnim, this.effects);
  }

  private pushLog(text: string, type?: string, big?: boolean): void {
    this.logs.push({ text, type, big });
    if (this.logs.length > 7) this.logs.shift();
    this.renderLog();
  }

  private renderLog(): void {
    const lines = this.logs.slice(-6);
    this.logEl.innerHTML = lines
      .map((l) => `<div class="log-line log-${esc(l.type || 'info')} ${l.big ? 'log-big' : ''}">${esc(l.text)}</div>`)
      .join('');
  }

  private renderEnemyCards(): void {
    const cards = this.battle.enemies
      .map((e) => {
        const statuses: string[] = [];
        if (e.ward) statuses.push('<span class="b-tag tag-ward">Gloom Ward</span>');
        if (e.wardBreakTurns > 0) statuses.push(`<span class="b-tag tag-broken">Ward broken · ${e.wardBreakTurns}</span>`);
        if (!e.alive) statuses.push('<span class="b-tag tag-dead">Fallen</span>');
        const pct = Math.max(0, Math.round((e.hp / e.maxHp) * 100));
        return `<div class="enemy-card ${e.alive ? '' : 'dead'}" data-testid="enemy-card-${esc(e.uid)}">
          <div class="enemy-card-top"><strong>${esc(e.name)}</strong><span>Lv ${e.level}</span></div>
          <div class="ebar"><div class="ebar-fill" style="width:${pct}%"></div></div>
          <div class="enemy-card-bottom"><span>HP ${e.hp}/${e.maxHp}</span><span class="b-tags">${statuses.join('')}</span></div>
        </div>`;
      })
      .join('');
    this.enemyCardsEl.innerHTML = cards;
  }

  private renderPartyCards(): void {
    const db = this.game.db;
    const state = this.game.state;
    this.partyEl.innerHTML = state.party
      .map((m) => {
        const def = db.characters.find((c) => c.id === m.id);
        const stats = computeStats(db, state, m.id);
        const cls = getClassFor(db, state, m.id);
        const hpPct = Math.max(0, Math.min(100, Math.round((m.hp / stats.maxHp) * 100)));
        const ppPct = Math.max(0, Math.min(100, Math.round((m.pp / stats.maxPp) * 100)));
        const active = this.activeChar === m.id;
        const label = this.actionLabels[m.id];
        const portrait = this.game.ui.portraitUrl(def?.portrait);
        const fallen = m.hp <= 0;
        return `<div class="bp-card ${active ? 'active' : ''} ${fallen ? 'ko' : ''}" data-testid="battle-party-${esc(m.id)}">
          ${portrait ? `<img class="bp-portrait" src="${esc(portrait)}" alt="">` : ''}
          <div class="bp-main">
            <div class="bp-top"><strong>${esc(def?.name || m.id)}</strong><span class="bp-lv">Lv ${m.level}</span><span class="bp-class">${esc(cls.name)}</span></div>
            <div class="bp-bars">
              <div class="bp-meter hp"><div class="bp-fill" style="width:${hpPct}%"></div><span>HP ${m.hp}/${stats.maxHp}</span></div>
              <div class="bp-meter pp"><div class="bp-fill" style="width:${ppPct}%"></div><span>PP ${m.pp}/${stats.maxPp}</span></div>
            </div>
          </div>
          <div class="bp-status">${fallen ? 'Fallen' : active ? 'Acting…' : label ? esc(label) : ''}</div>
        </div>`;
      })
      .join('');
  }

  // -------------------------------------------------------------------------
  // Pickers
  // -------------------------------------------------------------------------
  private pickFrom<T extends string>(title: string, entries: PickerEntry<T>[], back = false, layout: 'grid' | 'list' = 'grid'): Promise<T | '__back'> {
    this.commandEl.innerHTML = `
      <div class="cmd-prompt" data-testid="battle-prompt">${esc(title)}</div>
      <div class="cmd-grid ${layout}">${entries
        .map(
          (e) =>
            `<button class="battle-btn ${e.tone ? `tone-${e.tone}` : ''}" type="button" data-pick="${esc(e.value)}" data-testid="${esc(e.testid)}" ${e.disabled ? 'disabled' : ''} title="${esc(e.hint || '')}"><span class="bb-top">${e.icon ? iconHtml(this.game, e.iconSheet || 'commands', e.icon, { sizeEm: 1.55, testid: e.iconTestid }) : ''}<span class="bb-label">${esc(e.label)}</span></span>${e.hint ? `<span class="bb-hint">${esc(e.hint)}</span>` : ''}</button>`,
        )
        .join('')}</div>
      ${back ? '<div class="cmd-back-row"><button class="battle-btn ghost" type="button" data-back data-testid="cmd-back">← Back</button></div>' : ''}
    `;
    return new Promise((resolve) => {
      this.commandEl.querySelectorAll<HTMLButtonElement>('button[data-pick]').forEach((btn) => {
        btn.addEventListener('click', () => resolve(btn.dataset.pick as T));
      });
      this.commandEl.querySelector<HTMLButtonElement>('button[data-back]')?.addEventListener('click', () => resolve('__back'));
    });
  }

  private async pickEnemyTarget(title: string): Promise<string | null> {
    const enemies = getAliveEnemies(this.battle);
    if (!enemies.length) return null;
    const res = await this.pickFrom(
      title,
      enemies.map((e) => ({
        label: e.name,
        hint: `HP ${e.hp}/${e.maxHp}${e.ward ? ' · Gloom Ward active' : ''}${e.affinities.ember && e.affinities.ember > 1 ? ' · weak to Ember' : ''}`,
        testid: `target-enemy-${e.uid}`,
        value: e.uid,
        tone: 'danger' as const,
      })),
      true,
      'list',
    );
    return res === '__back' ? null : res;
  }

  private async pickAllyTarget(title: string, allowDead = false): Promise<string | null> {
    const party = this.game.state.party.filter((m) => (allowDead ? true : m.hp > 0));
    if (!party.length) return null;
    const res = await this.pickFrom(
      title,
      party.map((m) => ({
        label: characterName(this.game.db, m.id),
        hint: `HP ${m.hp}/${m.maxHp} · PP ${m.pp}/${m.maxPp}${m.hp <= 0 ? ' · fallen' : ''}`,
        testid: `target-ally-${m.id}`,
        value: m.id,
      })),
      true,
      'list',
    );
    return res === '__back' ? null : res;
  }

  // -------------------------------------------------------------------------
  // Player input
  // -------------------------------------------------------------------------
  private async chooseAction(member: PartyMember): Promise<BattleAction> {
    const db = this.game.db;
    const state = this.game.state;
    const name = characterName(db, member.id);
    while (true) {
      const stats = computeStats(db, state, member.id);
      const cls = getClassFor(db, state, member.id);
      const hasTool = db.tools.some((t) => state.tools[t.id] && t.battle?.kind === 'damage');
      const commands: PickerEntry<string>[] = [
        { label: 'Attack', hint: 'Strike one foe', testid: 'cmd-attack', value: 'attack', tone: 'primary' as const },
        { label: 'Ability', hint: 'Spend PP', testid: 'cmd-ability', value: 'ability' },
        { label: 'Item', hint: 'Use the pack', testid: 'cmd-item', value: 'item' },
        { label: 'Tool', hint: hasTool ? 'Longbow' : 'None yet', testid: 'cmd-tool', value: 'tool', disabled: !hasTool },
        { label: 'Aetherling', hint: 'Set / Standby', testid: 'cmd-spirit', value: 'spirit' },
        { label: 'Summon', hint: 'Spend Standby', testid: 'cmd-summon', value: 'summon' },
        { label: 'Defend', hint: 'Halve damage', testid: 'cmd-defend', value: 'defend' },
        { label: 'Flee', hint: this.battle.canFlee ? 'Try to escape' : 'No escape', testid: 'cmd-flee', value: 'flee', tone: 'danger' as const },
      ].map((e) => ({ ...e, iconSheet: 'commands', icon: e.value, iconTestid: `cmd-icon-${e.value}` }));
      const cmd = await this.pickFrom(
        `${name} · ${cls.name} · HP ${member.hp}/${stats.maxHp} · PP ${member.pp}/${stats.maxPp} — choose an action`,
        commands,
        false,
        'grid',
      );
      if (cmd === '__back') continue;
      if (cmd === 'attack') {
        const target = await this.pickEnemyTarget('Attack — choose a target');
        if (!target) continue;
        return { type: 'attack', target };
      }
      if (cmd === 'ability') {
        const res = await this.chooseAbility(member);
        if (res) return res;
        continue;
      }
      if (cmd === 'item') {
        const res = await this.chooseItem(member);
        if (res) return res;
        continue;
      }
      if (cmd === 'tool') {
        const res = await this.chooseTool(member);
        if (res) return res;
        continue;
      }
      if (cmd === 'spirit') {
        const res = await this.chooseSpirit(member);
        if (res) return res;
        continue;
      }
      if (cmd === 'summon') {
        const res = await this.chooseSummon(member);
        if (res) return res;
        continue;
      }
      if (cmd === 'defend') return { type: 'defend' };
      if (cmd === 'flee') return { type: 'flee' };
    }
  }

  private async chooseAbility(member: PartyMember): Promise<BattleAction | null> {
    const db = this.game.db;
    const state = this.game.state;
    const name = characterName(db, member.id);
    while (true) {
      const abilities = getBattleAbilities(db, state, member.id);
      const entries: PickerEntry<string>[] = abilities.map((a) => ({
        label: a.name,
        hint: `${a.ppCost} PP · ${a.element} · ${a.description}`,
        testid: `ability-${a.id}`,
        value: a.id,
        disabled: member.pp < a.ppCost,
      }));
      if (!entries.length) entries.push({ label: 'No battle abilities learned', hint: 'Level up or change class with Aetherlings.', testid: 'ability-none', value: '__none', disabled: true });
      const pick = await this.pickFrom(`${name} · Ability · ${member.pp} PP available`, entries, true, 'list');
      if (pick === '__back') return null;
      const def = abilities.find((a) => a.id === pick);
      if (!def) continue;
      let target: string | undefined;
      if (def.target === 'enemy') {
        const t = await this.pickEnemyTarget(`${def.name} — choose an enemy`);
        if (!t) continue;
        target = t;
      } else if (def.target === 'ally') {
        const t = await this.pickAllyTarget(`${def.name} — choose an ally`);
        if (!t) continue;
        target = t;
      } else if (def.target === 'self') {
        target = member.id;
      }
      return { type: 'ability', abilityId: def.id, target };
    }
  }

  private async chooseItem(member: PartyMember): Promise<BattleAction | null> {
    const db = this.game.db;
    const state = this.game.state;
    const name = characterName(db, member.id);
    while (true) {
      const items = db.items.filter((i) => i.kind === 'consumable' && i.usableInBattle && (state.inventory[i.id] || 0) > 0);
      const entries: PickerEntry<string>[] = items.map((i) => {
        const eff = bonusText(i.effect as Record<string, number | undefined>).replace('HP 35', 'Heal 35 HP').replace('PP 12', 'Heal 12 PP');
        return { label: `${i.name} x${state.inventory[i.id] || 0}`, hint: i.description || eff, testid: `item-${i.id}`, value: i.id, iconSheet: 'items', icon: i.id, iconTestid: `item-icon-${i.id}` };
      });
      if (!entries.length) entries.push({ label: 'No usable items', hint: 'Visit Tilda or open more chests.', testid: 'item-none', value: '__none', disabled: true });
      const pick = await this.pickFrom(`${name} · Items`, entries, true, 'list');
      if (pick === '__back') return null;
      const def = items.find((i) => i.id === pick);
      if (!def) continue;
      const revive = Boolean(def.effect?.revive);
      const target = await this.pickAllyTarget(`${def.name} — choose an ally${revive ? ' (may be fallen)' : ''}`, revive);
      if (!target) continue;
      return { type: 'item', itemId: def.id, target };
    }
  }

  private async chooseTool(member: PartyMember): Promise<BattleAction | null> {
    const db = this.game.db;
    const state = this.game.state;
    const name = characterName(db, member.id);
    while (true) {
      const tools = db.tools.filter((t) => state.tools[t.id] && t.battle?.kind === 'damage');
      const entries: PickerEntry<string>[] = tools.map((t) => ({
        label: t.name,
        hint: `${t.battle?.power || 100} power · ${t.battle?.element || 'neutral'} · ${t.battle?.description || ''}`,
        testid: `tool-${t.id}`,
        value: t.id,
        iconSheet: 'items', icon: t.id, iconTestid: `tool-icon-${t.id}`,
      }));
      if (!entries.length) entries.push({ label: 'No battle tools', hint: 'The Longbow is in the Vault of Stone.', testid: 'tool-none', value: '__none', disabled: true });
      const pick = await this.pickFrom(`${name} · Tools (no PP cost)`, entries, true, 'list');
      if (pick === '__back') return null;
      const def = tools.find((t) => t.id === pick);
      if (!def) continue;
      let target: string | undefined;
      if (def.battle?.target !== 'all-enemies') {
        const t = await this.pickEnemyTarget(`${def.name} — choose an enemy`);
        if (!t) continue;
        target = t;
      }
      return { type: 'tool', toolId: def.id, target };
    }
  }

  private async chooseSpirit(member: PartyMember): Promise<BattleAction | null> {
    const db = this.game.db;
    const state = this.game.state;
    const name = characterName(db, member.id);
    const owned = Object.entries(state.spirits).filter(([, sp]) => sp.owner === member.id);
    const entries: PickerEntry<string>[] = owned.map(([id, sp]) => {
      const def = getSpiritDef(db, id);
      const modeText = sp.mode === 'recovery' ? `Recovering (${sp.recoveryTurns ?? 0})` : sp.mode === 'set' ? 'Set → put on Standby' : 'Standby → call back to Set';
      const classHint = sp.mode === 'set' ? 'Losing the Set bonus may change class and abilities.' : 'Set restores its bonus and class counts.';
      return {
        label: `${def?.name || id} · ${modeText}`,
        hint: `${def ? bonusText(def.bonus) : ''} · ${classHint}`,
        testid: `spirit-${id}`,
        value: id,
        disabled: sp.mode === 'recovery',
      };
    });
    if (!entries.length) {
      entries.push({ label: `No Aetherlings bound to ${name}`, hint: 'Open the spirit chest in the Vault of Stone, then bind it in the menu.', testid: 'spirit-none', value: '__none', disabled: true });
    }
    const pick = await this.pickFrom(`${name} · Aetherlings (Set ↔ Standby)`, entries, true, 'list');
    if (pick === '__back') return null;
    if (!owned.some(([id]) => id === pick)) return null;
    return { type: 'spirit', spiritId: pick };
  }

  private async chooseSummon(member: PartyMember): Promise<BattleAction | null> {
    const db = this.game.db;
    const state = this.game.state;
    const name = characterName(db, member.id);
    const entries: PickerEntry<string>[] = getSummonAvailability(db, state).map((s) => ({
      label: s.name,
      hint: `${s.standby}/${s.cost} ${s.element} Standby · ${s.power} power · ${s.description}`,
      testid: `summon-${s.id}`,
      value: s.id,
      disabled: !s.available,
      tone: s.available ? ('gold' as const) : undefined,
    }));
    const pick = await this.pickFrom(`${name} · Summons — put an Aetherling on Standby first`, entries, true, 'list');
    if (pick === '__back') return null;
    const summon = db.summons.find((s) => s.id === pick);
    if (!summon) return null;
    return { type: 'summon', summonId: summon.id };
  }

  private actionLabel(db: Game['db'], state: Game['state'], member: PartyMember, action: BattleAction): string {
    switch (action.type) {
      case 'attack': return 'Attack';
      case 'ability': return db.abilities.find((a) => a.id === action.abilityId)?.name || 'Ability';
      case 'item': return `${itemName(db, action.itemId)}`;
      case 'tool': return db.tools.find((t) => t.id === action.toolId)?.name || 'Tool';
      case 'defend': return 'Defend';
      case 'flee': return 'Flee';
      case 'spirit': return `${getSpiritDef(db, action.spiritId)?.name || 'Spirit'} ↔`;
      case 'summon': return db.summons.find((s) => s.id === action.summonId)?.name || 'Summon';
      default: return '';
    }
  }

  // -------------------------------------------------------------------------
  // Round resolution
  // -------------------------------------------------------------------------
  private async playRound(): Promise<void> {
    this.actions = {};
    this.actionLabels = {};
    this.targetUid = null;
    this.enemyMove = null;
    this.enemyAttack = null;
    this.enemyHurt = {};
    this.partyAct = null;
    this.partyHurt = {};
    this.effects = [];
    this.lastActionSeq = -1;
    for (const member of this.game.state.party) {
      if (member.hp <= 0) continue;
      this.activeChar = member.id;
      this.updateAll();
      const action = await this.chooseAction(member);
      this.actions[member.id] = action;
      this.actionLabels[member.id] = this.actionLabel(this.game.db, this.game.state, member, action);
      this.activeChar = null;
      this.targetUid = action.type === 'attack' ? action.target || null : null;
      this.updateAll();
    }
    this.activeChar = null;
    this.commandEl.innerHTML = `<div class="cmd-prompt resolving"><span class="spinner"></span>Resolving round…</div>`;
    this.updateAll();

    const events = resolveRound(this.game.db, this.game.state, this.battle, this.actions);
    this.actions = {};
    this.actionLabels = {};
    this.updateAll();
    const partyIds = this.game.state.party.map((m) => m.id);
    const enemyIds = this.battle.enemies.map((e) => e.uid);
    for (const ev of events) {
      const now = performance.now();
      this.pushLog(ev.text, ev.type, ev.big);
      this.renderEnemyCards();
      this.renderPartyCards();
      // Party action animation: a new action sequence from a party member makes them step
      // forward and play the 8-frame sheet; an enemy action hands the focus back.
      if (ev.actionSeq != null && ev.actionSeq !== this.lastActionSeq) {
        this.lastActionSeq = ev.actionSeq;
        this.partyAct = ev.actorSide === 'party' && ev.actorId ? { id: ev.actorId, start: now, kind: ev.actionKind } : null;
      }
      // Party hurt reaction (shake + hurt flash) when damage lands on a party member.
      if (ev.type === 'damage' && ev.target && partyIds.includes(ev.target)) this.partyHurt[ev.target] = now;
      // Code-drawn effect on the target for every resolving action event.
      const fx = effectsForEvent(ev, {
        time: now,
        partyIds,
        enemyIds,
        nextId: () => `fx-${++this.fxSeq}`,
      });
      if (fx.length) {
        this.effects = this.effects.filter((e) => now - e.start < 1500);
        this.effects.push(...fx);
        if (this.effects.length > 60) this.effects.splice(0, this.effects.length - 60);
      }
      this.targetUid = ev.type === 'damage' && ev.target && this.battle.enemies.some((e) => e.uid === ev.target) ? ev.target : null;
      const enemySource = ev.source && this.battle.enemies.some((e) => e.uid === ev.source) ? ev.source : null;
      const enemyTarget = ev.target && this.battle.enemies.some((e) => e.uid === ev.target) ? ev.target : null;
      let extraMs = 0;
      if (enemySource && ev.type === 'enemy') {
        // Enemy turn: loop its move clip while it hops in, then play the attack clip once.
        const def = this.enemyDef(enemySource);
        const hasMove = Boolean(def && Array.isArray(def.moveFrames) && def.moveFrames.length);
        const hasNewPhases = enemyHasPhaseClips(def);
        const attackCount = def && Array.isArray(def.attackFrames) && def.attackFrames.length ? def.attackFrames.length : 1;
        const lead = hasMove ? ENEMY_MOVE_LEAD_MS : 0;
        this.enemyMove = hasMove ? { uid: enemySource, start: now } : null;
        this.enemyAttack = { uid: enemySource, start: now + lead };
        // Old sheets keep the exact old pacing; sheets with new clips wait for the whole clip.
        if (hasNewPhases) extraMs = Math.max(extraMs, lead + attackCount * ENEMY_ATTACK_FRAME_MS + 60);
      }
      if (ev.type === 'damage' && enemyTarget && typeof ev.amount === 'number' && ev.amount > 0) {
        const def = this.enemyDef(enemyTarget);
        if (def && Array.isArray(def.hurtFrames) && def.hurtFrames.length) {
          this.enemyHurt[enemyTarget] = now;
          extraMs = Math.max(extraMs, def.hurtFrames.length * ENEMY_HURT_FRAME_MS + 60);
        }
      }
      // The battle module marks a fallen enemy with a damage-type event that has a target but no amount.
      if (enemyTarget && ev.amount === undefined) {
        const target = this.battle.enemies.find((e) => e.uid === enemyTarget);
        const def = this.enemyDef(enemyTarget);
        if (target && !target.alive && def && Array.isArray(def.deathFrames) && def.deathFrames.length && this.enemyDeath[enemyTarget] == null) {
          this.enemyDeath[enemyTarget] = now;
          if (this.enemyMove?.uid === enemyTarget) this.enemyMove = null;
          extraMs = Math.max(extraMs, def.deathFrames.length * ENEMY_DEATH_FRAME_MS + 180);
        }
      }
      this.setBattleView();
      const fxMs =
        ev.type === 'damage' || ev.type === 'heal' || ev.type === 'item' || ev.type === 'buff' || ev.type === 'spirit' || ev.type === 'defend'
          ? 380
          : ev.type === 'enemy' || ev.actorSide === 'party'
            ? 280
            : this.delayMs;
      const ms = ev.type === 'round' ? 160 : ev.type === 'summon' ? 600 : ev.big ? 520 : fxMs;
      await delay(Math.max(ms, extraMs));
    }
    this.targetUid = null;
    this.enemyMove = null;
    this.enemyAttack = null;
    this.enemyHurt = {};
    this.partyAct = null;
    this.setBattleView();
    this.updateAll();
  }

  // -------------------------------------------------------------------------
  // Result modals
  // -------------------------------------------------------------------------
  private showVictory(summary: VictorySummary): Promise<void> {
    this.commandEl.innerHTML = '';
    return new Promise((resolve) => {
      const ups = summary.levelUps
        .map((l) => {
          const learned = l.learned.length ? ` Learned ${l.learned.map((a) => a.name).join(', ')}!` : '';
          return `<li><strong>${esc(l.name)}</strong> reached <strong>Lv ${l.newLevel}</strong>!${esc(learned)}</li>`;
        })
        .join('');
      this.modalHost.innerHTML = `
        <div class="battle-result-backdrop">
          <div class="battle-result" data-testid="battle-victory">
            <div class="card-kicker">Battle Won</div>
            <h2>Victory!</h2>
            <div class="reward-grid">
              <div><span>EXP</span><strong data-testid="reward-exp">+${summary.exp}</strong></div>
              <div><span>Gold</span><strong data-testid="reward-gold">+${summary.gold} G</strong></div>
            </div>
            ${ups ? `<ul class="levelup-list" data-testid="levelup-list">${ups}</ul>` : '<p class="panel-note">The party grows a little stronger.</p>'}
            <div class="modal-actions"><button class="btn btn-primary" data-testid="battle-continue">Continue</button></div>
          </div>
        </div>`;
      this.modalHost.querySelector('[data-testid="battle-continue"]')?.addEventListener('click', () => {
        this.modalHost.innerHTML = '';
        resolve();
      });
    });
  }

  private showDefeat(): Promise<'retry' | 'title'> {
    this.commandEl.innerHTML = '';
    return new Promise((resolve) => {
      this.modalHost.innerHTML = `
        <div class="battle-result-backdrop">
          <div class="battle-result defeat" data-testid="battle-defeat">
            <div class="card-kicker">Darkness</div>
            <h2>The party falls…</h2>
            <p class="panel-note">The bell keeps tolling, but a thread of memory remains. You can try this battle again from its start.</p>
            <div class="modal-actions">
              <button class="btn btn-primary" data-testid="battle-retry">Retry Battle</button>
              <button class="btn" data-testid="battle-title">Return to Title</button>
            </div>
          </div>
        </div>`;
      this.modalHost.querySelector('[data-testid="battle-retry"]')?.addEventListener('click', () => {
        this.modalHost.innerHTML = '';
        resolve('retry');
      });
      this.modalHost.querySelector('[data-testid="battle-title"]')?.addEventListener('click', () => {
        this.modalHost.innerHTML = '';
        resolve('title');
      });
    });
  }
}
