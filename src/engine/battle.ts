/** Turn-based battle engine. All actions resolve in speed order each round. */
import type {
  AbilityDef,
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
  consumeSpiritsForSummon,
  getStandbyCount,
  getSpiritDef,
  setSpiritMode,
  settleSpiritsAfterBattle,
  tickSpiritRecovery,
} from './spirits';
import { nextRandom } from './rng';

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

export interface BattleEvent {
  text: string;
  type?: 'round' | 'info' | 'damage' | 'heal' | 'buff' | 'spirit' | 'summon' | 'flee' | 'system' | 'defend' | 'item' | 'tool' | 'enemy';
  big?: boolean;
  target?: string;
  amount?: number;
  /** Enemy uid that performed the action, for attack animations. */
  source?: string;
}

export type TurnActor =
  | { side: 'party'; id: string; spd: number; tie: number }
  | { side: 'enemy'; uid: string; spd: number; tie: number };

const ELEMENT_BEATS: Record<string, string> = { ember: 'moss', moss: 'tide', tide: 'ember' };

/** Incoming elemental attacks hit harder against the element they dominate. */
export function incomingAffinity(attackElement: string | undefined, targetElement: string): number {
  if (!attackElement) return 1;
  return ELEMENT_BEATS[attackElement] === targetElement ? 1.25 : 1;
}

export function outgoingAffinity(enemy: BattleEnemy, element: string | undefined): number {
  if (!element) return 1;
  return enemy.affinities?.[element] ?? 1;
}

export interface DamageParams {
  atk: number;
  power: number;
  def: number;
  variance?: number;
  affinity?: number;
  defend?: boolean;
  ward?: boolean;
}

/**
 * Core damage formula (all integer steps, minimum 1):
 *   floor(atk * power / 100 - def * 0.4) * variance * affinity
 * Defending halves it. An active ward reduces it to 10%.
 * Normal attacks use power 100. Abilities use 130-200. Summons use 260.
 */
export function computeDamage(p: DamageParams): number {
  const variance = p.variance ?? 1;
  const affinity = p.affinity ?? 1;
  let value = Math.max(1, Math.floor(p.atk * (p.power / 100) - p.def * 0.4));
  value = Math.max(1, Math.floor(value * variance * affinity));
  if (p.defend) value = Math.max(1, Math.floor(value * 0.5));
  if (p.ward) value = Math.max(1, Math.floor(value * 0.1));
  return Math.max(1, value);
}

function buffMult(battle: BattleState, charId: string, stat: BuffStat): number {
  const b = battle.buffs[charId]?.[stat];
  return 1 + 0.25 * (b?.amount ?? 0);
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

/** Speed order for the round. Ties break in party order, then enemy order. */
export function getTurnOrder(db: GameDb, state: GameState, battle: BattleState): TurnActor[] {
  const actors: TurnActor[] = [];
  state.party.forEach((m, i) => {
    if (m.hp > 0) actors.push({ side: 'party', id: m.id, spd: effectiveStat(db, state, battle, m.id, 'spd'), tie: i });
  });
  battle.enemies.forEach((e, i) => {
    if (e.alive) actors.push({ side: 'enemy', uid: e.uid, spd: e.spd, tie: 100 + i });
  });
  actors.sort((a, b) => (b.spd !== a.spd ? b.spd - a.spd : a.tie - b.tie));
  return actors;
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

function findEnemyTarget(battle: BattleState, uid: string | undefined): BattleEnemy | null {
  if (uid) {
    const found = battle.enemies.find((e) => e.uid === uid && e.alive);
    if (found) return found;
  }
  return battle.enemies.find((e) => e.alive) || null;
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
  const atk = effectiveStat(db, state, battle, member.id, 'atk');
  const variance = 0.9 + nextRandom(battle) * 0.2;
  const affinity = outgoingAffinity(enemy, element);
  const dmg = computeDamage({ atk, power, def: enemy.def, variance, affinity, ward: enemy.ward });
  enemy.hp = Math.max(0, enemy.hp - dmg);
  const wardNote = enemy.ward ? ' The Gloom Ward absorbs most of the blow.' : '';
  event(events, `${enemy.name} ${verb} ${dmg} damage.${wardNote}`, 'damage', { target: enemy.uid, amount: dmg });
  if (enemy.hp <= 0 && enemy.alive) {
    enemy.alive = false;
    event(events, `${enemy.name} falls!`, 'damage', { target: enemy.uid });
  }
  return dmg;
}

function basicAttack(db: GameDb, state: GameState, battle: BattleState, member: PartyMember, targetUid: string | undefined, events: BattleEvent[]): void {
  const enemy = findEnemyTarget(battle, targetUid);
  const name = characterName(db, member.id);
  if (!enemy) return;
  event(events, `${name} attacks ${enemy.name}!`, 'info');
  hitEnemy(db, state, battle, member, enemy, 100, undefined, events);
}

function healMember(member: PartyMember, amount: number): number {
  const before = member.hp;
  member.hp = Math.min(member.maxHp, member.hp + Math.max(0, amount));
  return member.hp - before;
}

function doPartyAbility(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  member: PartyMember,
  def: AbilityDef,
  action: { target?: string },
  events: BattleEvent[],
): void {
  const name = characterName(db, member.id);
  if (member.pp < def.ppCost) {
    event(events, `${name} does not have enough PP for ${def.name}!`, 'info');
    basicAttack(db, state, battle, member, action.target, events);
    return;
  }
  member.pp = Math.max(0, member.pp - def.ppCost);
  event(events, `${name} casts ${def.name}!`, 'info');

  if (def.kind === 'damage') {
    if (def.target === 'all-enemies') {
      for (const enemy of getAliveEnemies(battle)) {
        hitEnemy(db, state, battle, member, enemy, def.power, def.element, events);
      }
    } else {
      const enemy = findEnemyTarget(battle, action.target);
      if (enemy) hitEnemy(db, state, battle, member, enemy, def.power, def.element, events);
    }
    return;
  }

  if (def.kind === 'heal') {
    const healAmount = Math.max(1, Math.floor(def.power + member.level * 2));
    if (def.target === 'all-allies') {
      for (const ally of getAliveParty(state)) {
        const healed = healMember(ally, healAmount);
        event(events, `${characterName(db, ally.id)} recovers ${healed} HP.`, 'heal', { target: ally.id, amount: healed });
      }
    } else {
      let target = state.party.find((m) => m.id === action.target && m.hp > 0);
      if (!target) target = member;
      const healed = healMember(target, healAmount);
      event(events, `${characterName(db, target.id)} recovers ${healed} HP.`, 'heal', { target: target.id, amount: healed });
    }
    return;
  }

  if (def.kind === 'buff') {
    const stat = def.stat || 'atk';
    const targets: PartyMember[] = [];
    if (def.target === 'all-allies') targets.push(...getAliveParty(state));
    else if (def.target === 'self') targets.push(member);
    else {
      const target = state.party.find((m) => m.id === action.target && m.hp > 0);
      targets.push(target || member);
    }
    for (const target of targets) {
      const bucket = (battle.buffs[target.id] ||= {});
      const cur = bucket[stat];
      bucket[stat] = { amount: Math.min(2, (cur?.amount ?? 0) + (def.amount ?? 1)), turns: def.duration ?? 3 };
      event(events, `${characterName(db, target.id)}'s ${stat.toUpperCase()} rises!`, 'buff', { target: target.id });
    }
    return;
  }

  event(events, `Nothing happens.`, 'info');
}

function doPartyItem(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  member: PartyMember,
  itemId: string,
  targetId: string | undefined,
  events: BattleEvent[],
): void {
  const name = characterName(db, member.id);
  const item = db.items.find((i) => i.id === itemId);
  if (!item || (state.inventory[itemId] || 0) <= 0) {
    event(events, `${name} reaches for ${item?.name || 'an item'}, but there is none left.`, 'info');
    return;
  }
  if (!item.usableInBattle) {
    event(events, `${item.name} cannot be used in battle.`, 'info');
    return;
  }
  let target = state.party.find((m) => m.id === targetId);
  if (!target) target = member;
  const eff = item.effect || {};
  const targetName = characterName(db, target.id);
  let used = false;
  const parts: string[] = [];
  if (eff.revive) {
    if (target.hp <= 0) {
      target.hp = Math.max(1, Math.floor(target.maxHp * eff.revive));
      used = true;
      parts.push(`${targetName} is revived!`);
    } else {
      parts.push(`${targetName} is not fallen.`);
    }
  } else if (target.hp <= 0) {
    parts.push(`${targetName} has fallen.`);
  } else {
    if (eff.healHp) {
      const healed = healMember(target, eff.healHp);
      if (healed > 0) {
        used = true;
        parts.push(`${targetName} recovers ${healed} HP.`);
      }
    }
    if (eff.healPp) {
      const before = target.pp;
      target.pp = Math.min(target.maxPp, target.pp + eff.healPp);
      const gained = target.pp - before;
      if (gained > 0) {
        used = true;
        parts.push(`${targetName} recovers ${gained} PP.`);
      }
    }
    if (!eff.healHp && !eff.healPp) parts.push('Nothing happens.');
  }
  if (!used) {
    event(events, `${name} considers the ${item.name}, but ${parts.join(' ').toLowerCase() || 'nothing happens.'}`, 'info');
    return;
  }
  state.inventory[itemId]--;
  if (state.inventory[itemId] <= 0) delete state.inventory[itemId];
  event(events, `${name} uses ${item.name}. ${parts.join(' ')}`, 'heal', { target: target.id });
}

function doPartyTool(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  member: PartyMember,
  toolId: string,
  targetUid: string | undefined,
  events: BattleEvent[],
): void {
  const name = characterName(db, member.id);
  const def = db.tools.find((t) => t.id === toolId);
  if (!def || !state.tools[toolId]) {
    event(events, `${name} does not have that tool.`, 'info');
    return;
  }
  const profile = def.battle;
  if (!profile || profile.kind !== 'damage') {
    event(events, `${def.name} has no use in battle.`, 'info');
    return;
  }
  event(events, `${name} uses the ${def.name}!`, 'tool');
  const targets = profile.target === 'all-enemies' ? getAliveEnemies(battle) : [findEnemyTarget(battle, targetUid)].filter((e): e is BattleEnemy => Boolean(e));
  for (const enemy of targets) {
    hitEnemy(db, state, battle, member, enemy, profile.power ?? 100, profile.element, events);
  }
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
  const classBefore = computeStats(db, state, member.id).className;
  const nextMode = sp.mode === 'set' ? 'standby' : 'set';
  setSpiritMode(db, state, spiritId, nextMode);
  const classAfter = computeStats(db, state, member.id).className;
  const classNote = classAfter !== classBefore ? ` ${name}'s class becomes ${classAfter}.` : '';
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
  if (getStandbyCount(db, state, summon.element) < summon.cost) {
    event(events, `${name} calls for ${summon.name}, but there are not enough Standby ${summon.element} Aetherlings.`, 'info');
    return;
  }
  const consumed = consumeSpiritsForSummon(db, state, summon);
  if (!consumed) return;
  const names = consumed.map((id) => getSpiritDef(db, id)?.name || id).join(', ');
  event(events, `${name} summons ${summon.name}! ${names} slip into recovery.`, 'summon', { big: true });
  for (const enemy of getAliveEnemies(battle)) {
    hitEnemy(db, state, battle, member, enemy, summon.power, summon.element, events);
  }
}

function attemptFlee(db: GameDb, state: GameState, battle: BattleState, member: PartyMember, events: BattleEvent[]): void {
  const name = characterName(db, member.id);
  if (!battle.canFlee) {
    event(events, `${name} tries to flee, but there is no escape from this foe!`, 'flee');
    return;
  }
  const partySpd = getAliveParty(state).reduce((s, m) => s + effectiveStat(db, state, battle, m.id, 'spd'), 0) / Math.max(1, getAliveParty(state).length);
  const enemies = getAliveEnemies(battle);
  const enemySpd = enemies.reduce((s, e) => s + e.spd, 0) / Math.max(1, enemies.length);
  const chance = Math.max(0.15, Math.min(0.95, 0.5 + (partySpd - enemySpd) * 0.04));
  if (nextRandom(battle) < chance) {
    battle.phase = 'fled';
    event(events, `${name} leads the party away!`, 'flee');
  } else {
    event(events, `${name} tries to flee, but the enemy cuts off the path!`, 'flee');
  }
}

function doPartyAction(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  member: PartyMember,
  action: BattleAction,
  events: BattleEvent[],
): void {
  const name = characterName(db, member.id);
  switch (action.type) {
    case 'attack':
      basicAttack(db, state, battle, member, action.target, events);
      break;
    case 'ability': {
      const def = db.abilities.find((a) => a.id === action.abilityId);
      const known = getBattleAbilities(db, state, member.id).some((a) => a.id === action.abilityId);
      if (!def || !known) {
        event(events, `${name} does not know that ability.`, 'info');
        basicAttack(db, state, battle, member, action.target, events);
        break;
      }
      doPartyAbility(db, state, battle, member, def, action, events);
      break;
    }
    case 'item':
      doPartyItem(db, state, battle, member, action.itemId, action.target, events);
      break;
    case 'tool':
      doPartyTool(db, state, battle, member, action.toolId, action.target, events);
      break;
    case 'defend':
      event(events, `${name} braces for impact.`, 'defend');
      break;
    case 'flee':
      attemptFlee(db, state, battle, member, events);
      break;
    case 'spirit':
      doPartySpirit(db, state, battle, member, action.spiritId, events);
      break;
    case 'summon':
      doPartySummon(db, state, battle, member, action.summonId, events);
      break;
    default:
      event(events, `${name} hesitates.`, 'info');
  }
}

function pickPartyTarget(db: GameDb, state: GameState, battle: BattleState, enemy: BattleEnemy, targeting: string | undefined): PartyMember | null {
  const alive = getAliveParty(state);
  if (!alive.length) return null;
  if (targeting === 'lowest') {
    return [...alive].sort((a, b) => a.hp / a.maxHp - b.hp / b.maxHp)[0];
  }
  if (targeting === 'first') return alive[0];
  const idx = Math.floor(nextRandom(battle) * alive.length) % alive.length;
  return alive[idx];
}

function enemyDamageParty(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  enemy: BattleEnemy,
  target: PartyMember,
  power: number,
  element: string | undefined,
  events: BattleEvent[],
  attackLabel?: string,
): void {
  const stats = computeStats(db, state, target.id);
  const def = Math.max(1, Math.floor(stats.def * buffMult(battle, target.id, 'def')));
  const targetElement = db.characters.find((c) => c.id === target.id)?.element || 'none';
  const variance = 0.9 + nextRandom(battle) * 0.2;
  const dmg = computeDamage({
    atk: enemy.atk,
    power,
    def,
    variance,
    affinity: incomingAffinity(element, targetElement),
    defend: Boolean(battle.defending[target.id]),
  });
  target.hp = Math.max(0, target.hp - dmg);
  const targetName = characterName(db, target.id);
  const note = battle.defending[target.id] ? ' (defending)' : '';
  if (attackLabel) event(events, `${attackLabel} ${targetName} takes ${dmg} damage.${note}`, 'damage', { target: target.id, amount: dmg });
  else event(events, `${targetName} takes ${dmg} damage.${note}`, 'damage', { target: target.id, amount: dmg });
  if (target.hp <= 0) event(events, `${targetName} falls!`, 'damage', { target: target.id });
}

function doEnemyAction(db: GameDb, state: GameState, battle: BattleState, enemy: BattleEnemy, events: BattleEvent[]): void {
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

  if (choice === 'defend') {
    event(events, `${enemy.name} guards its weak point.`, 'defend');
    return;
  }

  const move = choice === 'attack' ? null : enemy.moves.find((m) => m.id === choice);
  if (move) {
    if (move.kind === 'heal') {
      const before = enemy.hp;
      enemy.hp = Math.min(enemy.maxHp, enemy.hp + Math.max(1, Math.floor(move.power + enemy.level * 2)));
      event(events, `${enemy.name} uses ${move.name} and recovers ${enemy.hp - before} HP.`, 'heal', { target: enemy.uid });
      return;
    }
    if (move.target === 'all') {
      event(events, `${enemy.name} uses ${move.name}!`, 'enemy', { source: enemy.uid });
      for (const target of [...getAliveParty(state)]) {
        enemyDamageParty(db, state, battle, enemy, target, move.power, move.element, events);
      }
    } else {
      const target = pickPartyTarget(db, state, battle, enemy, enemy.ai.targeting);
      if (!target) return;
      event(events, `${enemy.name} uses ${move.name} on ${characterName(db, target.id)}!`, 'enemy', { source: enemy.uid });
      enemyDamageParty(db, state, battle, enemy, target, move.power, move.element, events);
    }
    return;
  }

  const target = pickPartyTarget(db, state, battle, enemy, enemy.ai.targeting);
  if (!target) return;
  event(events, `${enemy.name} attacks ${characterName(db, target.id)}!`, 'enemy', { source: enemy.uid });
  enemyDamageParty(db, state, battle, enemy, target, 100, undefined, events);
}

/**
 * Resolve one full round. Every living party member acts (missing actions become Defend),
 * enemies act by their AI pattern, and all actors act in speed order.
 */
export function resolveRound(
  db: GameDb,
  state: GameState,
  battle: BattleState,
  actionsByChar: Record<string, BattleAction> = {},
): BattleEvent[] {
  const events: BattleEvent[] = [];
  if (battle.phase !== 'input') return events;
  battle.round += 1;
  battle.defending = {};
  event(events, `Round ${battle.round}`, 'round');

  // Defending applies for the whole round, even before the defender's turn.
  for (const m of state.party) {
    const action = actionsByChar[m.id];
    if (m.hp > 0 && action?.type === 'defend') battle.defending[m.id] = true;
  }

  const order = getTurnOrder(db, state, battle);
  for (const actor of order) {
    if (battle.phase !== 'input') break;
    if (actor.side === 'party') {
      const member = state.party.find((m) => m.id === actor.id);
      if (!member || member.hp <= 0) continue;
      const action = actionsByChar[member.id] || { type: 'defend' };
      doPartyAction(db, state, battle, member, action, events);
      if ((battle.phase as BattlePhase) === 'fled') break;
      if (getAliveEnemies(battle).length === 0) {
        battle.phase = 'victory';
        event(events, 'Victory!', 'system', { big: true });
        break;
      }
    } else {
      const enemy = battle.enemies.find((e) => e.uid === actor.uid);
      if (!enemy || !enemy.alive) continue;
      doEnemyAction(db, state, battle, enemy, events);
      if (getAliveParty(state).length === 0) {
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
  if (preferSummon) {
    for (const s of db.summons) {
      if (getStandbyCount(db, state, s.element) >= s.cost) return { type: 'summon', summonId: s.id };
    }
  }
  const abilities = getBattleAbilities(db, state, member.id)
    .filter((a) => a.kind === 'damage' && a.ppCost <= member.pp)
    .sort((a, b) => b.power - a.power);
  if (abilities.length) return { type: 'ability', abilityId: abilities[0].id, target };
  return { type: 'attack', target };
}

