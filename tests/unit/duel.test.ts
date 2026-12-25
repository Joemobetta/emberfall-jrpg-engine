import { describe, expect, it } from 'vitest';
import {
  duelFleeChance,
  effectiveDuelStat,
  pvpTurnOrder,
  rollDuelFlee,
  settleDuelRound,
  validateDuelAction,
  type DuelFighter,
  type DuelRulesDb,
  type DuelState,
} from '../../src/engine/duel';
import { computeDamage } from '../../src/engine/battle';

const DB = {
  abilities: [
    { id: 'gale_slash', name: 'Gale Slash', description: '', element: 'gale', kind: 'damage', ppCost: 4, power: 145, target: 'enemy' },
    { id: 'ember_dart', name: 'Ember Dart', description: '', element: 'ember', kind: 'damage', ppCost: 4, power: 140, target: 'enemy' },
    { id: 'mend', name: 'Mend', description: '', element: 'tide', kind: 'heal', ppCost: 5, power: 42, target: 'ally' },
    { id: 'rally', name: 'Rally', description: '', element: 'gale', kind: 'buff', ppCost: 4, power: 0, target: 'ally', stat: 'atk', amount: 1, duration: 2 },
    { id: 'sunburst', name: 'Sunburst', description: '', element: 'ember', kind: 'damage', ppCost: 12, power: 150, target: 'all-enemies' },
    { id: 'trail_step', name: 'Trail Step', description: '', element: 'gale', kind: 'field', ppCost: 2, power: 0, target: 'tile' },
  ],
  items: [
    { id: 'herb', name: 'Herb', description: '', kind: 'consumable', price: 10, sell: 5, usableInBattle: true, target: 'ally', effect: { healHp: 35 } },
    { id: 'ether_drop', name: 'Ether Drop', description: '', kind: 'consumable', price: 20, sell: 10, usableInBattle: true, target: 'ally', effect: { healPp: 12 } },
    { id: 'revive_ember', name: 'Revive Ember', description: '', kind: 'consumable', price: 50, sell: 25, usableInBattle: true, target: 'ally', effect: { revive: 0.4 } },
    { id: 'belfry_key', name: 'Belfry Key', description: '', kind: 'key', price: 0, sell: 0, usableInBattle: false, target: 'ally' },
  ],
} as unknown as DuelRulesDb;

function fighter(key: string, overrides: Partial<DuelFighter> = {}): DuelFighter {
  return {
    key,
    guestId: `guest_${key}`,
    playerName: key.toUpperCase(),
    charId: 'rin',
    name: `Hero ${key}`,
    className: 'Wanderer',
    level: 1,
    element: 'gale',
    hp: 60,
    maxHp: 60,
    pp: 20,
    maxPp: 20,
    atk: 20,
    def: 10,
    spd: 12,
    luck: 5,
    gear: 'No gear',
    abilities: ['gale_slash'],
    items: {},
    defending: false,
    buffs: {},
    ...overrides,
  };
}

function duel(a: DuelFighter, b: DuelFighter): DuelState {
  return { round: 0, phase: 'active', fighters: { [a.key]: a, [b.key]: b }, seats: [a.key, b.key] };
}

const mid = () => 0.5; // variance stays at 1.0
const seq = (...values: number[]) => {
  let i = 0;
  return () => values[Math.min(i++, values.length - 1)];
};

describe('duel turn order', () => {
  it('puts the faster leader first, whatever the seat order is', () => {
    const a = fighter('a', { spd: 10 });
    const b = fighter('b', { spd: 14 });
    expect(pvpTurnOrder(duel(a, b))).toEqual(['b', 'a']);
    expect(pvpTurnOrder(duel(b, a))).toEqual(['b', 'a']);
  });

  it('breaks equal speed ties in seat order (challenger before target)', () => {
    const a = fighter('a', { spd: 12 });
    const b = fighter('b', { spd: 12 });
    expect(pvpTurnOrder(duel(a, b))).toEqual(['a', 'b']);
    const reversed = duel(a, b);
    reversed.seats = ['b', 'a'];
    expect(pvpTurnOrder(reversed)).toEqual(['b', 'a']);
  });

  it('uses buffed speed and skips fallen leaders', () => {
    const a = fighter('a', { spd: 10 });
    const b = fighter('b', { spd: 11 });
    expect(pvpTurnOrder(duel(a, b))).toEqual(['b', 'a']);
    a.buffs.spd = { amount: 1, turns: 2 };
    expect(effectiveDuelStat(a, 'spd')).toBe(12);
    expect(pvpTurnOrder(duel(a, b))).toEqual(['a', 'b']);
    b.hp = 0;
    expect(pvpTurnOrder(duel(a, b))).toEqual(['a']);
  });
});

describe('duel damage settle step', () => {
  it('uses the normal battle damage formula for a basic attack', () => {
    const a = fighter('a');
    const b = fighter('b');
    const state = duel(a, b);
    const events = settleDuelRound(state, { a: { type: 'attack' }, b: { type: 'defend' } }, DB, mid);
    // b defends, so the whole round is halved: floor(floor(20 * 1 - 10 * 0.4) * 1 * 0.5) = 8
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, defend: true })).toBe(8);
    expect(b.hp).toBe(60 - 8);
    const dmg = events.find((e) => e.type === 'damage');
    expect(dmg?.amount).toBe(8);
    expect(dmg?.target).toBe('b');
    expect(dmg?.source).toBe('a');
    expect(events[0].type).toBe('round');
    expect(events[0].text).toBe('Round 1');
    expect(state.round).toBe(1);
    expect(state.phase).toBe('active');
  });

  it('halves damage from Defend even when the defender is slower', () => {
    const a = fighter('a', { spd: 20 });
    const b = fighter('b', { spd: 5 });
    const state = duel(a, b);
    settleDuelRound(state, { a: { type: 'attack' }, b: { type: 'defend' } }, DB, mid);
    expect(b.hp).toBe(60 - 8);
    // Defending only lasts the round.
    expect(b.defending).toBe(false);
  });

  it('settles in speed order and lets a fast leader fall before a slow leader acts', () => {
    const fast = fighter('fast', { spd: 20, atk: 30 });
    const slow = fighter('slow', { spd: 5, hp: 5, atk: 30 });
    const state = duel(slow, fast); // slow is challenger/seat 0, fast still acts first
    const events = settleDuelRound(state, { slow: { type: 'attack' }, fast: { type: 'attack' } }, DB, mid);
    expect(state.phase).toBe('over');
    expect(state.outcome).toBe('defeat');
    expect(state.winnerKey).toBe('fast');
    expect(state.loserKey).toBe('slow');
    expect(slow.hp).toBe(0);
    expect(fast.hp).toBe(60);
    const damageEvents = events.filter((e) => e.type === 'damage');
    expect(damageEvents).toHaveLength(1);
    expect(damageEvents[0].source).toBe('fast');
    expect(events.some((e) => e.big && /falls!/.test(e.text))).toBe(true);
  });

  it('spends PP for abilities and applies the element weakness (x1.25)', () => {
    const caster = fighter('a', { abilities: ['ember_dart', 'sunburst'], pp: 20, atk: 20, element: 'ember' });
    const moss = fighter('b', { element: 'moss', hp: 200, maxHp: 200, def: 10, spd: 5 });
    const state = duel(caster, moss);
    settleDuelRound(state, { a: { type: 'ability', abilityId: 'ember_dart' }, b: { type: 'defend' } }, DB, mid);
    const fire = computeDamage({ atk: 20, power: 140, def: 10, variance: 1, affinity: 1.25, defend: true });
    expect(caster.pp).toBe(16);
    // b defended the whole round, so the weakness hit is halved like any other hit.
    expect(moss.hp).toBe(200 - fire);
    expect(fire).toBeGreaterThan(computeDamage({ atk: 20, power: 140, def: 10, variance: 1, defend: true }));
  });

  it('heals with Mend up to max HP and applies Rally as an attack buff', () => {
    const healer = fighter('a', { abilities: ['mend', 'rally'], hp: 30, maxHp: 60, pp: 20, level: 2 });
    const other = fighter('b', { spd: 1 });
    const state = duel(healer, other);
    const events = settleDuelRound(state, { a: { type: 'ability', abilityId: 'mend' }, b: { type: 'defend' } }, DB, mid);
    // Heal amount = power 42 + level 2 * 2 = 46, capped by missing HP (30).
    expect(healer.hp).toBe(60);
    expect(healer.pp).toBe(15);
    expect(events.some((e) => e.type === 'heal' && e.amount === 30)).toBe(true);

    healer.pp = 20;
    settleDuelRound(state, { a: { type: 'ability', abilityId: 'rally' }, b: { type: 'defend' } }, DB, mid);
    expect(healer.pp).toBe(16);
    expect(effectiveDuelStat(healer, 'atk')).toBe(Math.floor(20 * 1.25));
    // Like normal battles, active buffs lose one turn at the end of every round (also the cast round): 2 - 1 = 1.
    expect(healer.buffs.atk).toEqual({ amount: 1, turns: 1 });
  });

  it('uses items from the pack, heals HP/PP, and consumes the count', () => {
    const a = fighter('a', { hp: 20, maxHp: 60, pp: 5, maxPp: 20, items: { herb: 1, ether_drop: 2 } });
    const b = fighter('b', { spd: 1 });
    const state = duel(a, b);
    settleDuelRound(state, { a: { type: 'item', itemId: 'herb' }, b: { type: 'defend' } }, DB, mid);
    expect(a.hp).toBe(55);
    expect(a.items.herb).toBeUndefined();
    settleDuelRound(state, { a: { type: 'item', itemId: 'ether_drop' }, b: { type: 'defend' } }, DB, mid);
    expect(a.pp).toBe(17);
    expect(a.items.ether_drop).toBe(1);
    expect(state.phase).toBe('active');
  });

  it('keeps every hit at 1 damage minimum', () => {
    const weak = fighter('a', { atk: 1 });
    const tank = fighter('b', { def: 999, spd: 1 });
    const state = duel(weak, tank);
    const events = settleDuelRound(state, { a: { type: 'attack' }, b: { type: 'defend' } }, DB, mid);
    expect(events.find((e) => e.type === 'damage')?.amount).toBe(1);
    expect(tank.hp).toBe(59);
  });

  it('validates actions: known abilities, PP cost, and duel items only', () => {
    const f = fighter('a', { abilities: ['gale_slash'], pp: 3, items: { herb: 1, revive_ember: 2, belfry_key: 5 } });
    expect(validateDuelAction(f, { type: 'attack' }, DB).ok).toBe(true);
    expect(validateDuelAction(f, { type: 'defend' }, DB).ok).toBe(true);
    expect(validateDuelAction(f, { type: 'flee' }, DB).ok).toBe(true);
    expect(validateDuelAction(f, { type: 'dance' }, DB).ok).toBe(false);
    expect(validateDuelAction(f, { type: 'ability', abilityId: 'gale_slash' }, DB).ok).toBe(false); // 3 PP < 4
    expect(validateDuelAction(f, { type: 'ability', abilityId: 'ember_dart' }, DB).ok).toBe(false); // not learned
    f.abilities.push('trail_step');
    expect(validateDuelAction(f, { type: 'ability', abilityId: 'trail_step' }, DB).ok).toBe(false); // field ability
    f.pp = 10;
    expect(validateDuelAction(f, { type: 'ability', abilityId: 'gale_slash' }, DB).ok).toBe(true);
    expect(validateDuelAction(f, { type: 'item', itemId: 'herb' }, DB).ok).toBe(true);
    expect(validateDuelAction(f, { type: 'item', itemId: 'revive_ember' }, DB).ok).toBe(false); // no use in a 1v1 duel
    expect(validateDuelAction(f, { type: 'item', itemId: 'belfry_key' }, DB).ok).toBe(false);
    f.items.herb = 0;
    expect(validateDuelAction(f, { type: 'item', itemId: 'herb' }, DB).ok).toBe(false);
  });

  it('server-side validate rejects an illegal action without changing HP', () => {
    const a = fighter('a', { pp: 0 });
    const b = fighter('b');
    const state = duel(a, b);
    const events = settleDuelRound(state, { a: { type: 'ability', abilityId: 'gale_slash' }, b: { type: 'defend' } }, DB, mid);
    expect(a.hp).toBe(60);
    expect(b.hp).toBe(60);
    expect(a.pp).toBe(0);
    expect(events.some((e) => /loses the turn/.test(e.text))).toBe(true);
  });
});

describe('duel flee roll', () => {
  it('computes the chance from the speed difference and clamps it', () => {
    expect(duelFleeChance(12, 12)).toBeCloseTo(0.5, 5);
    expect(duelFleeChance(14, 12)).toBeCloseTo(0.58, 5);
    expect(duelFleeChance(2, 40)).toBeCloseTo(0.15, 5);
    expect(duelFleeChance(40, 2)).toBeCloseTo(0.95, 5);
  });

  it('rolls with the caller RNG: roll below chance succeeds, equal or above fails', () => {
    expect(rollDuelFlee(() => 0.49, 12, 12)).toEqual({ chance: 0.5, roll: 0.49, ok: true });
    expect(rollDuelFlee(() => 0.5, 12, 12)).toMatchObject({ ok: false });
    expect(rollDuelFlee(() => 0.99, 12, 12)).toMatchObject({ ok: false });
  });

  it('a successful flee ends the duel at once and the faster fleer escapes before a hit lands', () => {
    const chaser = fighter('a', { spd: 10, hp: 60 });
    const runner = fighter('b', { spd: 20, hp: 40 });
    const state = duel(chaser, runner); // runner is seat 1 but acts first
    const events = settleDuelRound(state, { a: { type: 'attack' }, b: { type: 'flee' } }, DB, seq(0.1));
    expect(state.phase).toBe('over');
    expect(state.outcome).toBe('fled');
    expect(state.fledKey).toBe('b');
    expect(state.winnerKey).toBe('a');
    expect(runner.hp).toBe(40);
    expect(chaser.hp).toBe(60);
    expect(events.some((e) => e.type === 'flee' && /escapes the duel/.test(e.text))).toBe(true);
    expect(events.some((e) => e.type === 'damage')).toBe(false);
  });

  it('a failed flee wastes the turn and the fight goes on', () => {
    const runner = fighter('a', { spd: 20, hp: 40 });
    const chaser = fighter('b', { spd: 10, atk: 20, def: 10 });
    const state = duel(runner, chaser);
    // First roll 0.99 fails the flee (chance <= 0.95); next value 0.5 is the attack variance.
    const events = settleDuelRound(state, { a: { type: 'flee' }, b: { type: 'attack' } }, DB, seq(0.99, 0.5));
    expect(state.phase).toBe('active');
    expect(state.outcome).toBeUndefined();
    expect(runner.hp).toBe(40 - 16);
    expect(events.some((e) => e.type === 'flee' && /blocks the way/.test(e.text))).toBe(true);
    expect(events.some((e) => e.type === 'damage' && e.target === 'a')).toBe(true);
  });

  it('works when the flee action is validated first', () => {
    const f = fighter('a');
    const checked = validateDuelAction(f, { type: 'flee' }, DB);
    expect(checked).toEqual({ ok: true, action: { type: 'flee' } });
  });
});
