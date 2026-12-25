/**
 * Player-versus-player duel rules (one leader per side).
 *
 * These functions are pure so the delve server can settle every turn and the unit tests can
 * check the same code. They reuse the normal battle formulas from ./battle.ts:
 *  - damage: computeDamage (atk, power, def, variance 0.9..1.1, defend halves, min 1)
 *  - elements: incomingAffinity (ember > moss > tide > ember, x1.25)
 *  - abilities, items and buffs come from data/*.json (the same defs the normal battles use)
 */
import type { AbilityDef, GameDb, ItemDef } from './types';
import { computeDamage, incomingAffinity } from './battle';

export type DuelStat = 'atk' | 'def' | 'spd';
export type DuelOutcome = 'defeat' | 'fled';

export interface DuelBuffState {
  amount: number;
  turns: number;
}

export interface DuelFighter {
  /** Session id of the player who owns this fighter (also the map key for events). */
  key: string;
  guestId: string;
  /** Display name of the player (e.g. "Ava"). */
  playerName: string;
  /** Character id (rin, mira, tobin, sable) for the leader sprite and portrait. */
  charId: string;
  /** Leader name (e.g. "Rin"). */
  name: string;
  className: string;
  level: number;
  element: string;
  hp: number;
  maxHp: number;
  pp: number;
  maxPp: number;
  atk: number;
  def: number;
  spd: number;
  luck: number;
  /** Gear summary line shown on the battle card. */
  gear: string;
  /** Battle ability ids this leader can use. */
  abilities: string[];
  /** Battle consumables in this delver's pack (id -> count). */
  items: Record<string, number>;
  defending: boolean;
  buffs: Partial<Record<DuelStat, DuelBuffState>>;
}

export type DuelAction =
  | { type: 'attack' }
  | { type: 'ability'; abilityId: string }
  | { type: 'item'; itemId: string }
  | { type: 'defend' }
  | { type: 'flee' };

export interface DuelEvent {
  text: string;
  type?: 'round' | 'info' | 'damage' | 'heal' | 'buff' | 'flee' | 'system' | 'defend' | 'item';
  big?: boolean;
  /** Fighter (session key) the event is about. */
  target?: string;
  amount?: number;
  /** Fighter (session key) that performed the action. */
  source?: string;
}

export interface DuelState {
  round: number;
  phase: 'active' | 'over';
  fighters: Record<string, DuelFighter>;
  /** Seat order [challenger, target]; ties in speed break in this order. */
  seats: [string, string];
  outcome?: DuelOutcome;
  winnerKey?: string;
  loserKey?: string;
  fledKey?: string;
}

export type DuelRulesDb = Pick<GameDb, 'abilities' | 'items'>;

export const DUEL_BUFF_PCT = 0.25;
export const DUEL_FLEE_BASE = 0.5;
export const DUEL_FLEE_SPD_STEP = 0.04;
export const DUEL_FLEE_MIN = 0.15;
export const DUEL_FLEE_MAX = 0.95;

const STAT_LABEL: Record<DuelStat, string> = { atk: 'Attack', def: 'Defense', spd: 'Speed' };

function clamp(value: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, value));
}

function cleanAction(raw: unknown): DuelAction | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  switch (r.type) {
    case 'attack':
      return { type: 'attack' };
    case 'defend':
      return { type: 'defend' };
    case 'flee':
      return { type: 'flee' };
    case 'ability':
      return typeof r.abilityId === 'string' && r.abilityId ? { type: 'ability', abilityId: r.abilityId } : null;
    case 'item':
      return typeof r.itemId === 'string' && r.itemId ? { type: 'item', itemId: r.itemId } : null;
    default:
      return null;
  }
}

/** An item is legal in a duel when it is a battle consumable that heals HP or PP. */
export function isDuelItem(def: ItemDef | undefined): def is ItemDef {
  if (!def || def.kind !== 'consumable' || !def.usableInBattle) return false;
  const eff = def.effect;
  return Boolean(eff && ((typeof eff.healHp === 'number' && eff.healHp > 0) || (typeof eff.healPp === 'number' && eff.healPp > 0)));
}

/** Check that an action is allowed for this fighter right now. Returns the cleaned action. */
export function validateDuelAction(
  fighter: DuelFighter,
  raw: unknown,
  db: DuelRulesDb,
): { ok: true; action: DuelAction } | { ok: false; reason: string } {
  if (fighter.hp <= 0) return { ok: false, reason: 'You have fallen.' };
  const action = cleanAction(raw);
  if (!action) return { ok: false, reason: 'That action is not allowed.' };
  if (action.type === 'ability') {
    const def: AbilityDef | undefined = db.abilities.find((a) => a.id === action.abilityId);
    if (!def || def.kind === 'field' || !fighter.abilities.includes(def.id)) {
      return { ok: false, reason: 'You do not know that ability.' };
    }
    if (fighter.pp < def.ppCost) return { ok: false, reason: `Not enough PP for ${def.name}.` };
    return { ok: true, action };
  }
  if (action.type === 'item') {
    const def = db.items.find((i) => i.id === action.itemId);
    if (!isDuelItem(def)) return { ok: false, reason: 'That item cannot be used in a duel.' };
    if ((fighter.items[def.id] || 0) <= 0) return { ok: false, reason: `No ${def.name} left in your pack.` };
    return { ok: true, action };
  }
  return { ok: true, action };
}

/** Speed with active buffs (same +25% per stack as the normal battles). */
export function duelBuffMult(fighter: DuelFighter, stat: DuelStat): number {
  return 1 + DUEL_BUFF_PCT * (fighter.buffs[stat]?.amount ?? 0);
}

export function effectiveDuelStat(fighter: DuelFighter, stat: DuelStat): number {
  return Math.max(1, Math.floor(fighter[stat] * duelBuffMult(fighter, stat)));
}

/**
 * Turn order for one round: highest effective speed first.
 * Equal speeds break in seat order (challenger before target), like party order in normal battles.
 */
export function pvpTurnOrder(state: Pick<DuelState, 'fighters' | 'seats'>): string[] {
  const order = state.seats
    .map((key, seat) => ({ key, seat, spd: state.fighters[key] ? effectiveDuelStat(state.fighters[key], 'spd') : 0, alive: (state.fighters[key]?.hp ?? 0) > 0 }))
    .filter((e) => e.alive)
    .sort((a, b) => (b.spd !== a.spd ? b.spd - a.spd : a.seat - b.seat));
  return order.map((e) => e.key);
}

/** Base chance to flee a duel. Speed difference moves the chance, clamped to 15%..95%. */
export function duelFleeChance(mySpd: number, oppSpd: number): number {
  return clamp(DUEL_FLEE_BASE + (mySpd - oppSpd) * DUEL_FLEE_SPD_STEP, DUEL_FLEE_MIN, DUEL_FLEE_MAX);
}

/** Roll one flee attempt with a caller-supplied RNG (rng() must return [0, 1)). */
export function rollDuelFlee(rng: () => number, mySpd: number, oppSpd: number): { chance: number; roll: number; ok: boolean } {
  const chance = duelFleeChance(mySpd, oppSpd);
  const roll = rng();
  return { chance, roll, ok: roll < chance };
}

function strike(
  state: DuelState,
  events: DuelEvent[],
  actor: DuelFighter,
  target: DuelFighter,
  power: number,
  element: string | undefined,
  rng: () => number,
): void {
  const atk = effectiveDuelStat(actor, 'atk');
  const def = effectiveDuelStat(target, 'def');
  const variance = 0.9 + rng() * 0.2;
  const affinity = incomingAffinity(element, target.element);
  const dmg = computeDamage({ atk, power, def, variance, affinity, defend: target.defending });
  target.hp = Math.max(0, target.hp - dmg);
  let text = `${target.name} takes ${dmg} damage`;
  if (affinity > 1) text += ' — elemental weakness!';
  if (target.defending) text += ' (Defending halved the hit)';
  text += '.';
  events.push({ text, type: 'damage', target: target.key, source: actor.key, amount: dmg });
  if (target.hp <= 0) {
    state.phase = 'over';
    state.outcome = 'defeat';
    state.winnerKey = actor.key;
    state.loserKey = target.key;
    events.push({ text: `${target.name} falls!`, type: 'system', big: true, target: target.key, source: actor.key });
  }
}

/**
 * Settle one round of a duel on the server.
 *
 * Both players choose one action for the round (like the normal battle's party input step).
 * Defenders halve damage for the whole round. Actions run in speed order; the fight ends as
 * soon as one leader falls or a flee succeeds. Mutates `state` and returns the log events.
 */
export function settleDuelRound(
  state: DuelState,
  actionsByKey: Record<string, DuelAction | undefined>,
  db: DuelRulesDb,
  rng: () => number,
): DuelEvent[] {
  const events: DuelEvent[] = [];
  if (state.phase !== 'active') return events;
  const [seatA, seatB] = state.seats;
  const a = state.fighters[seatA];
  const b = state.fighters[seatB];
  if (!a || !b || a.hp <= 0 || b.hp <= 0) return events;

  state.round += 1;
  events.push({ text: `Round ${state.round}`, type: 'round' });
  for (const key of state.seats) {
    const f = state.fighters[key];
    if (!f) continue;
    f.defending = false;
    const act = actionsByKey[key];
    if (act?.type === 'defend') f.defending = true;
  }

  const order = pvpTurnOrder(state);
  for (const key of order) {
    if (state.phase !== 'active') break;
    const actor = state.fighters[key];
    const oppKey = key === seatA ? seatB : seatA;
    const target = state.fighters[oppKey];
    if (!actor || !target || actor.hp <= 0 || target.hp <= 0) continue;

    const checked = validateDuelAction(actor, actionsByKey[key], db);
    if (!checked.ok) {
      events.push({ text: `${actor.name} hesitates and loses the turn.`, type: 'info', target: key });
      continue;
    }
    const action = checked.action;

    if (action.type === 'attack') {
      events.push({ text: `${actor.name} attacks ${target.name}!`, type: 'info', source: key, target: oppKey });
      strike(state, events, actor, target, 100, undefined, rng);
      continue;
    }

    if (action.type === 'ability') {
      const def = db.abilities.find((x) => x.id === action.abilityId);
      if (!def) continue;
      actor.pp = Math.max(0, actor.pp - def.ppCost);
      events.push({ text: `${actor.name} uses ${def.name}!`, type: 'info', source: key, target: oppKey });
      if (def.kind === 'damage') {
        strike(state, events, actor, target, def.power ?? 100, def.element, rng);
      } else if (def.kind === 'heal') {
        const amount = Math.max(1, Math.floor((def.power ?? 0) + actor.level * 2));
        const healed = Math.min(actor.maxHp - actor.hp, amount);
        actor.hp += healed;
        events.push({ text: `${actor.name} recovers ${healed} HP.`, type: 'heal', target: key, amount: healed });
      } else if (def.kind === 'buff') {
        const stat: DuelStat = def.stat === 'def' || def.stat === 'spd' ? def.stat : 'atk';
        const cur = actor.buffs[stat];
        const amount = Math.min(2, (cur?.amount ?? 0) + (def.amount ?? 1));
        const turns = def.duration ?? 3;
        actor.buffs[stat] = { amount, turns };
        events.push({ text: `${actor.name}'s ${STAT_LABEL[stat]} rises!`, type: 'buff', target: key });
      } else {
        events.push({ text: `${def.name} does nothing in a duel.`, type: 'info', target: key });
      }
      continue;
    }

    if (action.type === 'item') {
      const def = db.items.find((i) => i.id === action.itemId);
      if (!isDuelItem(def)) continue;
      const count = actor.items[def.id] || 0;
      if (count <= 0) {
        events.push({ text: `${actor.name} has no ${def.name} left.`, type: 'info', target: key });
        continue;
      }
      if (count <= 1) delete actor.items[def.id];
      else actor.items[def.id] = count - 1;
      const parts: string[] = [];
      let healedAmount = 0;
      const eff = def.effect || {};
      if (typeof eff.healHp === 'number' && eff.healHp > 0) {
        const healed = Math.min(actor.maxHp - actor.hp, eff.healHp);
        actor.hp += healed;
        healedAmount += healed;
        parts.push(`${healed} HP`);
      }
      if (typeof eff.healPp === 'number' && eff.healPp > 0) {
        const healed = Math.min(actor.maxPp - actor.pp, eff.healPp);
        actor.pp += healed;
        parts.push(`${healed} PP`);
      }
      events.push({ text: `${actor.name} uses ${def.name} and recovers ${parts.join(' and ')}.`, type: 'item', target: key, amount: healedAmount });
      continue;
    }

    if (action.type === 'defend') {
      events.push({ text: `${actor.name} braces for impact.`, type: 'defend', target: key });
      continue;
    }

    if (action.type === 'flee') {
      const res = rollDuelFlee(rng, effectiveDuelStat(actor, 'spd'), effectiveDuelStat(target, 'spd'));
      if (res.ok) {
        state.phase = 'over';
        state.outcome = 'fled';
        state.fledKey = key;
        state.winnerKey = oppKey;
        events.push({ text: `${actor.name} escapes the duel!`, type: 'flee', big: true, source: key });
      } else {
        events.push({ text: `${actor.name} tries to flee, but ${target.name} blocks the way!`, type: 'flee', source: key });
      }
      continue;
    }
  }

  // End of round: defending only lasts this round; active buffs lose one turn.
  for (const key of state.seats) {
    const f = state.fighters[key];
    if (!f) continue;
    f.defending = false;
    for (const stat of ['atk', 'def', 'spd'] as DuelStat[]) {
      const buff = f.buffs[stat];
      if (!buff) continue;
      buff.turns -= 1;
      if (buff.turns <= 0) {
        delete f.buffs[stat];
        if (state.phase === 'active') events.push({ text: `${f.name}'s ${STAT_LABEL[stat]} boost fades.`, type: 'buff', target: key });
      }
    }
  }

  return events;
}
