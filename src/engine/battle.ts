/** Turn-based battle engine. All rule math and action resolution come from the active combat module. */
import type {
  EnemyMoveDef,
  EnemySpeciesDef,
  GameDb,
  GameState,
  PartyMember,
} from './types';
import { addGold, characterName } from './state';
import {
  computeStats,
  getBattleAbilities,
  grantExp,
  syncPartyStats,
  type LevelUpResult,
} from './stats';
import {
  getSpiritDef,
  settleSpiritsAfterBattle,
  tickSpiritRecovery,
} from './spirits';
import { nextRandom } from './rng';
import { getActiveCombat } from './combat';
import type { CombatAction, CombatDefs, CombatModule, CombatState, CombatUnit, TurnOrderUnit } from '../../shared/combat';

export type BattlePhase = 'input' | 'victory' | 'defeat' | 'fled';
export type BuffStat = 'atk' | 'def' | 'spd';

export interface BuffState {
  amount: number;
  turns: number;
}

export interface BattleEnemy {
  uid: string;
  speciesId: string;
  name: string;
  level: number;
  hp: number;
  maxHp: number;
  atk: number;
  def: number;
  spd: number;
  element: string;
  affinities: Record<string, number>;
  alive: boolean;
  boss: boolean;
  ward: boolean;
  wardBreakTurns: number;
  wardRegen: boolean;
  moves: EnemyMoveDef[];
  ai: { pattern: string[]; targeting?: 'random' | 'lowest' | 'first'; wardRegen?: boolean };
  turnCount: number;
  exp: number;
  gold: number;
}

export interface BattleState {
  encounterId: string;
  round: number;
  phase: BattlePhase;
  rngState: number;
  enemies: BattleEnemy[];
  canFlee: boolean;
  isBoss: boolean;
  defending: Record<string, boolean>;
  buffs: Record<string, Partial<Record<BuffStat, BuffState>>>;
  background?: string;
  music?: string;
  intro?: string;
}

export type BattleAction =
  | { type: 'attack'; target?: string }
  | { type: 'ability'; abilityId: string; target?: string }
  | { type: 'item'; itemId: string; target?: string }
  | { type: 'tool'; toolId: string; target?: string }
  | { type: 'defend' }
  | { type: 'flee' }
  | { type: 'spirit'; spiritId: string }
  | { type: 'summon'; summonId: string };

export type BattleActionKind = 'attack' | 'ability' | 'item' | 'tool' | 'defend' | 'flee' | 'spirit' | 'summon' | 'enemy';

export interface BattleEvent {
  text: string;
  type?: 'round' | 'info' | 'damage' | 'heal' | 'buff' | 'spirit' | 'summon' | 'flee' | 'system' | 'defend' | 'item' | 'tool' | 'enemy';
  big?: boolean;
  target?: string;
  amount?: number;
  /** Enemy uid that performed the action, for attack animations. */
  source?: string;
  /** Who performed the action that produced this event (party member id or enemy uid). */
  actorId?: string;
  actorSide?: 'party' | 'enemy';
  /** Action kind, used for battle effects and party action animation. */
  actionKind?: BattleActionKind;
  /** Element/colour key for the action (ember, tide, moss, gale, heal, steel, ...). */
  element?: string;
  /** Shared sequence number for all events produced by one actor's action. */
  actionSeq?: number;
}

/** Element that colours the effects of a party action. */
function partyActionElement(db: GameDb, memberId: string, action: BattleAction): string {
  const member = db.characters.find((c) => c.id === memberId);
  const fallback = member?.element || 'neutral';
  switch (action.type) {
    case 'ability':
      return db.abilities.find((a) => a.id === action.abilityId)?.element || fallback;
    case 'tool':
      return db.tools.find((t) => t.id === action.toolId)?.battle?.element || fallback;
    case 'summon':
      return db.summons.find((s) => s.id === action.summonId)?.element || 'summon';
    case 'spirit':
      return getSpiritDef(db, action.spiritId)?.element || 'spirit';
    case 'item':
      return 'heal';
    case 'defend':
      return 'steel';
    case 'attack':
      return fallback;
    default:
      return fallback;
  }
}

export type TurnActor =
  | { side: 'party'; id: string; spd: number; tie: number }
  | { side: 'enemy'; uid: string; spd: number; tie: number };

/** Incoming elemental attacks: asks the active module for the element multiplier. */
export function incomingAffinity(attackElement: string | undefined, targetElement: string): number {
  const combat = getActiveCombat();
  return combat.affinity({ rules: combat.rules, attackElement, targetElement });
}

/** Outgoing attacks against an enemy: enemy affinities override the module element chart. */
export function outgoingAffinity(enemy: BattleEnemy, element: string | undefined): number {
  const combat = getActiveCombat();
  return combat.affinity({ rules: combat.rules, attackElement: element, targetElement: enemy.element, targetAffinities: enemy.affinities });
}

export interface DamageParams {
  atk: number;
  power: number;
  def: number;
  variance?: number;
  affinity?: number;
  defend?: boolean;
  ward?: boolean;
  crit?: boolean;
}

/** Damage maths: delegates to the active combat module. */
export function computeDamage(p: DamageParams): number {
  const combat = getActiveCombat();
  return combat.damage({
    rules: combat.rules,
    atk: p.atk,
    power: p.power,
    def: p.def,
    variance: p.variance ?? 1,
    affinity: p.affinity ?? 1,
    defend: Boolean(p.defend),
    ward: Boolean(p.ward),
    crit: Boolean(p.crit),
  });
}

function buffMult(battle: BattleState, charId: string, stat: BuffStat): number {
  const b = battle.buffs[charId]?.[stat];
  const pct = getActiveCombat().rules.heal.buffPct;
  return 1 + pct * (b?.amount ?? 0);
}

export function effectiveStat(db: GameDb, state: GameState, battle: BattleState, charId: string, stat: 'atk' | 'def' | 'spd'): number {
  const stats = computeStats(db, state, charId);
  return Math.max(1, Math.floor(stats[stat] * buffMult(battle, charId, stat)));
}

export function getAliveParty(state: GameState): PartyMember[] {
  return state.party.filter((m) => m.hp > 0);
}

export function getAliveEnemies(battle: BattleState): BattleEnemy[] {
  return battle.enemies.filter((e) => e.alive);
}

/** Speed order for the round, asked from the active combat module. */
export function getTurnOrder(db: GameDb, state: GameState, battle: BattleState): TurnActor[] {
  const combat = getActiveCombat();
  const actors: TurnActor[] = [];
  const units: TurnOrderUnit[] = [];
  state.party.forEach((m, i) => {
    if (m.hp > 0) {
      actors.push({ side: 'party', id: m.id, spd: effectiveStat(db, state, battle, m.id, 'spd'), tie: i });
      units.push({
        key: m.id,
        side: 'party' as const,
        spd: effectiveStat(db, state, battle, m.id, 'spd'),
        baseSpd: computeStats(db, state, m.id).spd,
        tie: i,
        alive: true,
      });
    }
  });
  battle.enemies.forEach((e, i) => {
    if (e.alive) {
      actors.push({ side: 'enemy', uid: e.uid, spd: e.spd, tie: 100 + i });
      units.push({ key: e.uid, side: 'enemy' as const, spd: e.spd, baseSpd: e.spd, tie: 100 + i, alive: true });
    }
  });
  const order = combat.turnOrder({ rules: combat.rules, units });
  const byKey = new Map<string, TurnActor>();
  for (const a of actors) byKey.set(a.side === 'party' ? a.id : a.uid, a);
  return order.map((k) => byKey.get(k)).filter((a): a is TurnActor => Boolean(a));
}

function makeEnemyInstance(db: GameDb, species: EnemySpeciesDef, index: number): BattleEnemy {
  return {
    uid: `e${index}`,
    speciesId: species.id,
    name: species.name,
    level: species.level,
    hp: species.stats.maxHp,
    maxHp: species.stats.maxHp,
    atk: species.stats.atk,
    def: species.stats.def,
    spd: species.stats.spd,
    element: species.element,
    affinities: { ...(species.affinities || {}) },
    alive: true,
    boss: Boolean(species.boss),
    ward: Boolean(species.ward),
    wardBreakTurns: 0,
    wardRegen: Boolean(species.ai?.wardRegen),
    moves: (species.moves || []).map((m) => ({ ...m })),
    ai: { pattern: species.ai?.pattern?.length ? [...species.ai.pattern] : ['attack'], targeting: species.ai?.targeting || 'random', wardRegen: species.ai?.wardRegen },
    turnCount: 0,
    exp: species.exp,
    gold: species.gold,
  };
}

export function startBattle(db: GameDb, state: GameState, encounterId: string, opts: { seed?: number } = {}): BattleState {
  const encounter = db.encounters.find((e) => e.id === encounterId);
  if (!encounter) throw new Error(`Unknown encounter: ${encounterId}`);
  const enemies: BattleEnemy[] = encounter.enemies.map((speciesId, i) => {
    const species = db.enemies.find((e) => e.id === speciesId);
    if (!species) throw new Error(`Unknown enemy species: ${speciesId}`);
    return makeEnemyInstance(db, species, i);
  });
  const seed = opts.seed !== undefined ? opts.seed >>> 0 : ((state.rngState ^ 0x9e3779b9) >>> 0) || 1;
  state.rngState = (state.rngState + 1013904223) >>> 0;
  return {
    encounterId,
    round: 0,
    phase: 'input',
    rngState: seed || 1,
    enemies,
    canFlee: encounter.canFlee !== false && !encounter.isBoss,
    isBoss: Boolean(encounter.isBoss),
    defending: {},
    buffs: {},
    background: encounter.background,
    music: encounter.music,
    intro: encounter.intro,
  };
}

function event(events: BattleEvent[], text: string, type: BattleEvent['type'] = 'info', extra: Partial<BattleEvent> = {}): void {
  events.push({ text, type, ...extra });
}

function combatDefs(db: GameDb, battle: BattleState): CombatDefs {
  const abilities: NonNullable<CombatDefs['abilities']> = {};
  for (const a of db.abilities) {
    abilities[a.id] = {
      id: a.id,
      name: a.name,
      kind: a.kind,
      element: a.element,
      ppCost: a.ppCost,
      power: a.power,
      target: a.target,
      stat: (a as any).stat,
      amount: (a as any).amount,
      duration: (a as any).duration,
    };
  }
  const items: NonNullable<CombatDefs['items']> = {};
  for (const i of db.items) {
    items[i.id] = { id: i.id, name: i.name, kind: i.kind, usableInBattle: i.usableInBattle, target: i.target, effect: i.effect };
  }
  const tools: NonNullable<CombatDefs['tools']> = {};
  for (const t of db.tools) {
    tools[t.id] = { id: t.id, name: t.name, battle: t.battle ? { kind: t.battle.kind, power: t.battle.power, element: t.battle.element, target: t.battle.target } : null };
  }
  const moves: NonNullable<CombatDefs['moves']> = {};
  for (const e of battle.enemies) {
    for (const m of e.moves) {
      moves[m.id] = { id: m.id, name: m.name, kind: m.kind, element: m.element, power: m.power, target: m.target };
    }
  }
  const spirits: NonNullable<CombatDefs['spirits']> = {};
  for (const s of db.spirits) spirits[s.id] = { id: s.id, name: s.name, element: s.element };
  const summons: NonNullable<CombatDefs['summons']> = {};
  for (const s of db.summons) {
    summons[s.id] = { id: s.id, name: s.name, element: s.element, cost: s.cost, power: s.power, target: s.target, recoveryTurns: s.recoveryTurns };
  }
  return { abilities, items, tools, moves, spirits, summons };
}

function spiritSlots(db: GameDb, state: GameState) {
  return Object.entries(state.spirits).map(([id, sp]) => ({
    id,
    element: getSpiritDef(db, id)?.element || '',
    mode: sp.mode,
    ...(sp.recoveryTurns !== undefined ? { recoveryTurns: sp.recoveryTurns } : {}),
    ...(sp.owner ? { owner: sp.owner } : {}),
    ...((sp as any).charge !== undefined ? { charge: (sp as any).charge } : {}),
  }));
}

function applySpiritSlots(state: GameState, slots: { id: string; mode: string; recoveryTurns?: number; charge?: number }[]): void {
  for (const s of slots) {
    const live = state.spirits[s.id];
    if (!live) continue;
    live.mode = s.mode as any;
    if (s.recoveryTurns !== undefined) live.recoveryTurns = s.recoveryTurns;
    else delete live.recoveryTurns;
    if (s.charge !== undefined) (live as any).charge = s.charge;
    else delete (live as any).charge;
  }
}

/** Build plain combat units from the current game state (party first, then enemies). */
function makeCombatState(db: GameDb, state: GameState, battle: BattleState): CombatState {
  const units: Record<string, CombatUnit> = {};
  const order: string[] = [];
  for (const m of state.party) {
    const stats = computeStats(db, state, m.id);
    const char = db.characters.find((c) => c.id === m.id);
    const buffs: Record<string, { amount: number; turns: number }> = {};
    for (const stat of ['atk', 'def', 'spd'] as BuffStat[]) {
      const b = battle.buffs[m.id]?.[stat];
      if (b) buffs[stat] = { amount: b.amount, turns: b.turns };
    }
    units[m.id] = {
      key: m.id,
      name: characterName(db, m.id),
      side: 'party',
      hp: m.hp,
      maxHp: m.maxHp,
      pp: m.pp,
      maxPp: m.maxPp,
      atk: effectiveStat(db, state, battle, m.id, 'atk'),
      def: effectiveStat(db, state, battle, m.id, 'def'),
      spd: effectiveStat(db, state, battle, m.id, 'spd'),
      baseSpd: stats.spd,
      level: m.level,
      element: char?.element || 'none',
      defending: Boolean(battle.defending[m.id]),
      alive: m.hp > 0,
      ward: false,
      abilities: getBattleAbilities(db, state, m.id).map((a) => a.id),
      buffs,
    };
    order.push(m.id);
  }
  for (const e of battle.enemies) {
    units[e.uid] = {
      key: e.uid,
      name: e.name,
      side: 'enemy',
      hp: e.hp,
      maxHp: e.maxHp,
      pp: 0,
      maxPp: 0,
      atk: e.atk,
      def: e.def,
      spd: e.spd,
      baseSpd: e.spd,
      level: e.level,
      element: e.element,
      affinities: { ...e.affinities },
      defending: false,
      alive: e.alive,
      ward: e.ward,
      abilities: [],
      buffs: {},
    };
    order.push(e.uid);
  }
  return {
    units,
    order,
    mode: 'battle',
    round: battle.round,
    inventory: state.inventory,
    tools: state.tools as unknown as Record<string, number>,
    spirits: Object.fromEntries(spiritSlots(db, state).map((s) => [s.id, s])),
    canFlee: battle.canFlee,
  };
}

/** Copy resolved unit changes back into the party, enemies and buff table. */
function syncCombatState(state: GameState, battle: BattleState, cstate: CombatState): void {
  for (const m of state.party) {
    const u = cstate.units[m.id];
    if (!u) continue;
    m.hp = Math.max(0, Math.min(m.maxHp, Math.floor(u.hp)));
    m.pp = Math.max(0, Math.min(m.maxPp, Math.floor(u.pp)));
    const bucket: Partial<Record<BuffStat, BuffState>> = {};
    for (const stat of ['atk', 'def', 'spd'] as BuffStat[]) {
      const b = u.buffs?.[stat];
      if (b && b.amount > 0 && b.turns > 0) bucket[stat] = { amount: b.amount, turns: b.turns };
    }
    battle.buffs[m.id] = bucket;
  }
  for (const e of battle.enemies) {
    const u = cstate.units[e.uid];
    if (!u) continue;
    e.hp = Math.max(0, Math.min(e.maxHp, Math.floor(u.hp)));
    e.alive = u.alive !== false && e.hp > 0;
  }
}

function hitEnemy(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  member: PartyMember,
  enemy: BattleEnemy,
  power: number,
  element: string | undefined,
  events: BattleEvent[],
  verb = 'takes',
): number {
  const combat = getActiveCombat();
  const rules = combat.rules;
  const atk = effectiveStat(db, state, battle, member.id, 'atk');
  const critChance = rules.crit?.chance ?? 0;
  const crit = critChance > 0 && nextRandom(battle) < critChance;
  const span = Number((rules.damage.varianceMax - rules.damage.varianceMin).toFixed(12));
  const variance = rules.damage.varianceMin + nextRandom(battle) * span;
  const affinity = outgoingAffinity(enemy, element);
  const dmg = computeDamage({ atk, power, def: enemy.def, variance, affinity, ward: enemy.ward, crit });
  enemy.hp = Math.max(0, enemy.hp - dmg);
  const wardNote = enemy.ward && rules.damage.wardMultiplier < 1 ? ' The Gloom Ward absorbs most of the blow.' : '';
  event(events, `${enemy.name} ${verb} ${dmg} damage.${wardNote}`, 'damage', { target: enemy.uid, amount: dmg });
  if (enemy.hp <= 0 && enemy.alive) {
    enemy.alive = false;
    event(events, `${enemy.name} falls!`, 'damage', { target: enemy.uid });
  }
  return dmg;
}

function doPartySpirit(db: GameDb, state: GameState, battle: BattleState, member: PartyMember, spiritId: string, events: BattleEvent[]): void {
  void battle;
  const name = characterName(db, member.id);
  const sp = state.spirits[spiritId];
  const def = getSpiritDef(db, spiritId);
  if (!sp || !def) {
    event(events, 'That Aetherling is not bound to the party.', 'info');
    return;
  }
  if (sp.owner !== member.id) {
    event(events, `${name} has no bond with ${def.name}.`, 'info');
    return;
  }
  if (sp.mode === 'recovery') {
    event(events, `${def.name} is still recovering.`, 'info');
    return;
  }
  const combat = getActiveCombat();
  const rules = combat.rules;
  if (!rules.spirit.enabled) {
    event(events, `${name} reaches for ${def.name}, but this combat module has no Aetherlings.`, 'info');
    return;
  }
  const classBefore = computeStats(db, state, member.id).className;
  const res = combat.spirit({ rules, op: 'toggle', slots: spiritSlots(db, state), spiritId });
  if (!res.ok) {
    event(events, `${def.name} cannot change stance.`, 'info');
    return;
  }
  applySpiritSlots(state, res.slots);
  syncPartyStats(db, state);
  const classAfter = computeStats(db, state, member.id).className;
  const classNote = classAfter !== classBefore ? ` ${name}'s class becomes ${classAfter}.` : '';
  const nextMode = state.spirits[spiritId].mode;
  event(
    events,
    nextMode === 'standby' ? `${name} sets ${def.name} to Standby.${classNote}` : `${name} calls ${def.name} back to Set.${classNote}`,
    'spirit',
  );
}

function doPartySummon(db: GameDb, state: GameState, battle: BattleState, member: PartyMember, summonId: string, events: BattleEvent[]): void {
  const name = characterName(db, member.id);
  const summon = db.summons.find((s) => s.id === summonId);
  if (!summon) {
    event(events, 'Nothing answers the call.', 'info');
    return;
  }
  const combat = getActiveCombat();
  const rules = combat.rules;
  if (!rules.spirit.enabled) {
    event(events, `${name} calls for ${summon.name}, but this combat module has no Aetherlings.`, 'info');
    return;
  }
  const res = combat.spirit({
    rules,
    op: 'release',
    slots: spiritSlots(db, state),
    element: summon.element,
    cost: summon.cost,
    recoveryTurns: summon.recoveryTurns ?? rules.spirit.recoveryTurns,
  });
  if (!res.ok) {
    event(events, `${name} calls for ${summon.name}, but there are not enough Standby ${summon.element} Aetherlings.`, 'info');
    return;
  }
  applySpiritSlots(state, res.slots);
  syncPartyStats(db, state);
  const names = res.affected.map((id) => getSpiritDef(db, id)?.name || id).join(', ');
  event(events, `${name} summons ${summon.name}! ${names} slip into recovery.`, 'summon', { big: true });
  for (const enemy of getAliveEnemies(battle)) {
    hitEnemy(db, state, battle, member, enemy, summon.power, summon.element, events);
  }
}

function opponentAliveCandidates(units: Record<string, CombatUnit>, order: string[], side: 'party' | 'enemy') {
  return order
    .map((k) => units[k])
    .filter((u): u is CombatUnit => Boolean(u) && u.side === side && u.hp > 0 && u.alive !== false)
    .sort((a, b) => order.indexOf(a.key) - order.indexOf(b.key))
    .map((u) => ({ key: u.key, hp: u.hp, maxHp: u.maxHp, alive: u.alive !== false }));
}

/**
 * Resolve one full round. Every living party member acts (missing actions become Defend),
 * enemies act by their AI pattern, and all actors act in speed order from the active
 * combat module. Each action is resolved by module.resolveAction into events.
 */
export function resolveRound(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  actionsByChar: Record<string, BattleAction> = {},
): BattleEvent[] {
  const events: BattleEvent[] = [];
  if (battle.phase !== 'input') return events;
  const combat: CombatModule = getActiveCombat();
  const rules = combat.rules;
  const defs = combatDefs(db, battle);
  battle.round += 1;
  battle.defending = {};
  event(events, `Round ${battle.round}`, 'round');

  // Defending applies for the whole round, even before the defender's turn.
  for (const m of state.party) {
    const action = actionsByChar[m.id];
    if (m.hp > 0 && action?.type === 'defend') battle.defending[m.id] = true;
  }

  const random = (): number => nextRandom(battle);
  const order = getTurnOrder(db, state, battle);
  let actionSeq = 0;
  const tagEvents = (from: number, info: { actorId: string; actorSide: 'party' | 'enemy'; actionKind: BattleActionKind; element?: string }) => {
    const seq = ++actionSeq;
    for (let i = from; i < events.length; i++) {
      const ev = events[i];
      if (!ev || ev.type === 'round') continue;
      if (ev.actorId == null) ev.actorId = info.actorId;
      if (ev.actorSide == null) ev.actorSide = info.actorSide;
      if (ev.actionKind == null) ev.actionKind = info.actionKind;
      if (!ev.element && info.element) ev.element = info.element;
      if (ev.actionSeq == null) ev.actionSeq = seq;
    }
  };
  for (const actor of order) {
    if (battle.phase !== 'input') break;
    if (actor.side === 'party') {
      const member = state.party.find((m) => m.id === actor.id);
      if (!member || member.hp <= 0) continue;
      const action = actionsByChar[member.id] || { type: 'defend' as const };
      const tag = {
        actorId: member.id,
        actorSide: 'party' as const,
        actionKind: action.type as BattleActionKind,
        element: partyActionElement(db, member.id, action),
      };
      if (action.type === 'spirit' || action.type === 'summon') {
        const from = events.length;
        if (action.type === 'spirit') doPartySpirit(db, state, battle, member, action.spiritId, events);
        else doPartySummon(db, state, battle, member, action.summonId, events);
        tagEvents(from, tag);
      } else {
        const cstate = makeCombatState(db, state, battle);
        const from = events.length;
        const res = combat.resolveAction({
          rules,
          actorKey: member.id,
          action: action as CombatAction,
          state: cstate,
          defs,
          random,
        });
        for (const ev of res.events || []) events.push(ev as BattleEvent);
        tagEvents(from, tag);
        syncCombatState(state, battle, cstate);
        if (res.outcome?.status === 'fled') {
          battle.phase = 'fled';
          break;
        }
        const outcome = combat.checkOutcome({
          rules,
          mode: 'battle',
          units: cstate.units,
          order: cstate.order,
        });
        if (outcome.status === 'victory') {
          battle.phase = 'victory';
          event(events, 'Victory!', 'system', { big: true });
          break;
        }
      }
      if (getAliveEnemies(battle).length === 0) {
        battle.phase = 'victory';
        event(events, 'Victory!', 'system', { big: true });
        break;
      }
    } else {
      const enemy = battle.enemies.find((e) => e.uid === actor.uid);
      if (!enemy || !enemy.alive) continue;

      // Ward timers tick at the start of the enemy's own turn.
      if (enemy.wardBreakTurns > 0) {
        enemy.wardBreakTurns -= 1;
        if (enemy.wardBreakTurns <= 0 && enemy.wardRegen) {
          enemy.wardBreakTurns = 0;
          if (!enemy.ward) {
            enemy.ward = true;
            event(events, `The Gloom Ward knits itself back together around ${enemy.name}!`, 'system');
          }
        }
      }

      const pattern = enemy.ai.pattern?.length ? enemy.ai.pattern : ['attack'];
      const choice = pattern[enemy.turnCount % pattern.length];
      enemy.turnCount += 1;

      const cstate = makeCombatState(db, state, battle);
      const partyCandidates = opponentAliveCandidates(cstate.units, cstate.order, 'party');
      const pickTarget = (): string | undefined =>
        combat.chooseTarget({
          rules,
          actorKey: enemy.uid,
          candidates: partyCandidates,
          targeting: enemy.ai.targeting,
          random,
        }) || undefined;

      let action: CombatAction;
      if (choice === 'defend') {
        action = { type: 'move', moveId: 'defend' };
      } else {
        const move = choice === 'attack' ? null : enemy.moves.find((m) => m.id === choice);
        if (move) {
          if (move.kind === 'heal') action = { type: 'move', moveId: move.id };
          else if (move.target === 'all') action = { type: 'move', moveId: move.id };
          else action = { type: 'move', moveId: move.id, target: pickTarget() };
        } else {
          action = { type: 'attack', target: pickTarget() };
        }
      }

      const from = events.length;
      const res = combat.resolveAction({
        rules,
        actorKey: enemy.uid,
        action,
        state: cstate,
        defs,
        random,
      });
      for (const ev of res.events || []) events.push(ev as BattleEvent);
      tagEvents(from, { actorId: enemy.uid, actorSide: 'enemy', actionKind: 'enemy', element: enemy.element || 'neutral' });
      syncCombatState(state, battle, cstate);
      const outcome = combat.checkOutcome({
        rules,
        mode: 'battle',
        units: cstate.units,
        order: cstate.order,
      });
      if (outcome.status === 'defeat') {
        battle.phase = 'defeat';
        event(events, 'The party falls...', 'system', { big: true });
        break;
      }
    }
  }

  if (battle.phase === 'input') {
    // Recovery ticks at the end of each round. A spirit summoned in round 1 is usable again in round 4.
    for (const rec of tickSpiritRecovery(db, state)) {
      event(events, `${rec.name} returns to Set.`, 'spirit');
    }
    // Buff timers tick down.
    for (const [charId, bucket] of Object.entries(battle.buffs)) {
      for (const stat of ['atk', 'def', 'spd'] as BuffStat[]) {
        const b = bucket[stat];
        if (!b) continue;
        b.turns -= 1;
        if (b.turns <= 0) {
          delete bucket[stat];
          event(events, `${characterName(db, charId)}'s ${stat.toUpperCase()} boost fades.`, 'info');
        }
      }
    }
  }
  return events;
}

export interface VictorySummary {
  exp: number;
  gold: number;
  levelUps: LevelUpResult[];
}

/** Grant EXP/gold, apply level-ups and learning, and return recovering spirits to Set. */
export function awardVictory(db: GameDb, state: GameState, battle: BattleState): VictorySummary {
  const encounter = db.encounters.find((e) => e.id === battle.encounterId);
  const exp = battle.enemies.reduce((s, e) => s + e.exp, 0) + (encounter?.expBonus ?? 0);
  const gold = battle.enemies.reduce((s, e) => s + e.gold, 0) + (encounter?.goldBonus ?? 0);
  addGold(state, gold);
  const levelUps: LevelUpResult[] = [];
  for (const m of state.party) {
    const res = grantExp(db, state, m.id, exp);
    if (res.levelsGained > 0) levelUps.push(res);
  }
  settleSpiritsAfterBattle(db, state);
  syncPartyStats(db, state);
  return { exp, gold, levelUps };
}

/** Build a simple auto-action for tests: strongest affordable single-target damage ability, else attack. */
export function autoActionFor(db: GameDb, state: GameState, battle: BattleState, member: PartyMember, preferSummon = false): BattleAction {
  const target = getAliveEnemies(battle)[0]?.uid;
  const combat = getActiveCombat();
  if (preferSummon && combat.rules.spirit.enabled) {
    for (const s of db.summons) {
      const standby = Object.entries(state.spirits).filter(([id, sp]) => sp.mode === 'standby' && getSpiritDef(db, id)?.element === s.element).length;
      if (standby >= s.cost) return { type: 'summon', summonId: s.id };
    }
  }
  const abilities = getBattleAbilities(db, state, member.id)
    .filter((a) => a.kind === 'damage' && a.ppCost <= member.pp)
    .sort((a, b) => b.power - a.power);
  if (abilities.length) return { type: 'ability', abilityId: abilities[0].id, target };
  return { type: 'attack', target };
}
