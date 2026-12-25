/**
 * Player-versus-player duel rules (one leader per side).
 *
 * Rule math and action resolution come from the active combat module
 * (`src/engine/combat.ts`): turn order, damage, healing, affinity, spirit state,
 * target choice, win/lose checks and resolveAction. This file only validates the
 * duel action shape, adapts DuelFighter state to plain combat units and loops the
 * round. It is pure enough for the delve server and the unit tests to share.
 */
import type { AbilityDef, GameDb, ItemDef } from './types';
import { getActiveCombat } from './combat';
import type { CombatDefs, CombatModule, CombatState, CombatUnit } from '../../shared/combat';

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

/** Speed with active buffs (rules.heal.buffPct per stack, same as the normal battles). */
export function duelBuffMult(fighter: DuelFighter, stat: DuelStat): number {
  const pct = getActiveCombat().rules.heal.buffPct;
  return 1 + pct * (fighter.buffs[stat]?.amount ?? 0);
}

export function effectiveDuelStat(fighter: DuelFighter, stat: DuelStat): number {
  return Math.max(1, Math.floor(fighter[stat] * duelBuffMult(fighter, stat)));
}

/**
 * Turn order for one round, asked from the active combat module.
 * Units carry both the effective speed (buffs included) and the raw speed so a
 * module like "plain" can use a fixed raw-speed order.
 */
export function pvpTurnOrder(state: Pick<DuelState, 'fighters' | 'seats'>): string[] {
  const combat = getActiveCombat();
  const units = state.seats.map((key, seat) => {
    const f = state.fighters[key];
    return {
      key,
      side: 'duel' as const,
      spd: f ? effectiveDuelStat(f, 'spd') : 0,
      baseSpd: f ? f.spd : 0,
      tie: seat,
      alive: (f?.hp ?? 0) > 0,
    };
  });
  return combat.turnOrder({ rules: combat.rules, units });
}

/** Base chance to flee a duel. Speed difference moves the chance, clamped by rules.flee. */
export function duelFleeChance(mySpd: number, oppSpd: number): number {
  const f = getActiveCombat().rules.flee;
  return clamp(f.base + (mySpd - oppSpd) * f.speedStep, f.min, f.max);
}

/** Roll one flee attempt with a caller-supplied RNG (rng() must return [0, 1)). */
export function rollDuelFlee(rng: () => number, mySpd: number, oppSpd: number): { chance: number; roll: number; ok: boolean } {
  const chance = duelFleeChance(mySpd, oppSpd);
  const roll = rng();
  return { chance, roll, ok: roll < chance };
}

function cloneBuffs(f: DuelFighter): Record<string, { amount: number; turns: number }> {
  const out: Record<string, { amount: number; turns: number }> = {};
  for (const stat of ['atk', 'def', 'spd'] as DuelStat[]) {
    const b = f.buffs[stat];
    if (b) out[stat] = { amount: b.amount, turns: b.turns };
  }
  return out;
}

function toUnit(f: DuelFighter): CombatUnit {
  return {
    key: f.key,
    name: f.name,
    side: 'duel',
    hp: f.hp,
    maxHp: f.maxHp,
    pp: f.pp,
    maxPp: f.maxPp,
    atk: effectiveDuelStat(f, 'atk'),
    def: effectiveDuelStat(f, 'def'),
    spd: effectiveDuelStat(f, 'spd'),
    baseSpd: f.spd,
    level: f.level,
    element: f.element,
    defending: f.defending,
    alive: f.hp > 0,
    abilities: [...f.abilities],
    items: { ...f.items },
    buffs: cloneBuffs(f),
  };
}

function applyUnit(f: DuelFighter, u: CombatUnit): void {
  f.hp = Math.max(0, Math.floor(u.hp));
  f.pp = Math.max(0, Math.min(f.maxPp, Math.floor(u.pp)));
  f.defending = Boolean(u.defending);
  if (u.items && typeof u.items === 'object') {
    const items: Record<string, number> = {};
    for (const [id, count] of Object.entries(u.items)) {
      if (typeof count === 'number' && Number.isFinite(count) && count > 0) items[id] = Math.floor(count);
    }
    f.items = items;
  }
  const nextBuffs: Partial<Record<DuelStat, DuelBuffState>> = {};
  for (const stat of ['atk', 'def', 'spd'] as DuelStat[]) {
    const b = u.buffs?.[stat];
    if (b && b.turns > 0 && b.amount > 0) nextBuffs[stat] = { amount: b.amount, turns: b.turns };
  }
  f.buffs = nextBuffs;
}

function duelDefs(db: DuelRulesDb): CombatDefs {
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
  return { abilities, items };
}

/**
 * Settle one round of a duel using the active combat module.
 *
 * Both players choose one action for the round (like the normal battle's party input step).
 * Defenders halve damage for the whole round. Actions run in module turn order; the fight
 * ends as soon as one leader falls (module checkOutcome) or a flee succeeds (resolveAction
 * outcome). Mutates `state` and returns the log events.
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

  const combat: CombatModule = getActiveCombat();
  const rules = combat.rules;
  const defs = duelDefs(db);

  state.round += 1;
  events.push({ text: `Round ${state.round}`, type: 'round' });
  for (const key of state.seats) {
    const f = state.fighters[key];
    if (!f) continue;
    f.defending = false;
    const act = actionsByKey[key];
    if (act?.type === 'defend') f.defending = true;
  }

  const makeUnits = (): Record<string, CombatUnit> => {
    const units: Record<string, CombatUnit> = {};
    for (const key of state.seats) {
      const f = state.fighters[key];
      if (f) units[key] = toUnit(f);
    }
    return units;
  };

  const order = pvpTurnOrder(state);
  for (const key of order) {
    if (state.phase !== 'active') break;
    const actor = state.fighters[key];
    const oppKey = key === seatA ? seatB : seatA;
    const target = state.fighters[oppKey];
    if (!actor || !target || actor.hp <= 0 || target.hp <= 0) continue;

    const checked = validateDuelAction(actor, actionsByKey[key], db);
    const action = checked.ok ? checked.action : { type: 'invalid' as const };
    const units = makeUnits();
    const cstate: CombatState = { units, order: [...state.seats], mode: 'duel' };
    const res = combat.resolveAction({
      rules,
      actorKey: key,
      action: action as any,
      state: cstate,
      defs,
      random: rng,
    });
    for (const ev of res.events || []) events.push(ev as DuelEvent);
    for (const k of state.seats) {
      const f = state.fighters[k];
      if (f && units[k]) applyUnit(f, units[k]);
    }
    if (res.outcome) {
      state.phase = 'over';
      state.outcome = res.outcome.status === 'fled' ? 'fled' : 'defeat';
      state.winnerKey = res.outcome.winnerKey ?? res.outcome.winnerKeys?.[0];
      state.loserKey = res.outcome.loserKey ?? res.outcome.loserKeys?.[0];
      if (res.outcome.fledKey) state.fledKey = res.outcome.fledKey;
    } else if (state.phase === 'active') {
      const outcome = combat.checkOutcome({
        rules,
        mode: 'duel',
        units,
        order: [...state.seats],
      });
      if (outcome.status !== 'ongoing') {
        state.phase = 'over';
        state.outcome = 'defeat';
        state.winnerKey = outcome.winnerKeys[0];
        state.loserKey = outcome.loserKeys.includes(key) ? key : outcome.loserKeys[0];
      }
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
