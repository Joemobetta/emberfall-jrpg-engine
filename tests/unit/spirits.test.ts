import { describe, expect, it } from 'vitest';
import {
  collectSpirit,
  getStandbyCount,
  getSummonAvailability,
  setSpiritMode,
  setSpiritOwner,
  settleSpiritsAfterBattle,
  tickSpiritRecovery,
} from '../../src/engine/spirits';
import { computeStats, getKnownAbilities, syncPartyStats, expToNext, totalExpForLevel, levelForExp, getCurve } from '../../src/engine/stats';
import { getClassFor } from '../../src/engine/stats';
import { startBattle, resolveRound, type BattleAction } from '../../src/engine/battle';
import { freshState, loadDb } from './helpers';

function allDefend(): Record<string, BattleAction> {
  return { rin: { type: 'defend' }, mira: { type: 'defend' }, tobin: { type: 'defend' }, sable: { type: 'defend' } };
}

describe('Aetherlings: Set, Standby, Summon, Recovery and classes', () => {
  it('changes class and stats when a spirit is Set, and reverts it on Standby', () => {
    const db = loadDb();
    const state = freshState(db);
    const rin = state.party[0];

    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');
    const before = computeStats(db, state, 'rin');
    expect(before.atk).toBe(18);
    expect(before.maxHp).toBe(52);
    expect(getKnownAbilities(db, state, 'rin').map((a) => a.id)).not.toContain('flare');

    // Collecting defaults to the first party member (Rin) in Set mode.
    const sp = collectSpirit(db, state, 'cinderling');
    expect(sp).toMatchObject({ owner: 'rin', mode: 'set' });
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    const setStats = computeStats(db, state, 'rin');
    expect(setStats.atk).toBe(21); // floor(14 * 1.08) + 4 weapon + 2 spirit bonus
    expect(setStats.maxHp).toBe(60); // floor(52 * 1.04) + 6 spirit bonus
    expect(rin.maxHp).toBe(60);
    expect(rin.hp).toBe(60); // current HP shifts up with the max
    expect(getKnownAbilities(db, state, 'rin').map((a) => a.id)).toContain('flare');

    // Standby drops the passive and class counts, so the class returns to Wanderer.
    expect(setSpiritMode(db, state, 'cinderling', 'standby')).toBe(true);
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');
    const standbyStats = computeStats(db, state, 'rin');
    expect(standbyStats.atk).toBe(18);
    expect(standbyStats.maxHp).toBe(52);
    expect(rin.maxHp).toBe(52);
    expect(rin.hp).toBe(52);
    expect(getKnownAbilities(db, state, 'rin').map((a) => a.id)).not.toContain('flare');
    expect(getStandbyCount(db, state, 'ember')).toBe(1);
    const avail = getSummonAvailability(db, state).find((s) => s.id === 'cinder_burst')!;
    expect(avail.available).toBe(true);
    expect(avail.standby).toBe(1);

    // Setting it again restores the class instantly.
    expect(setSpiritMode(db, state, 'cinderling', 'set')).toBe(true);
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    expect(getStandbyCount(db, state, 'ember')).toBe(0);
    expect(getSummonAvailability(db, state).find((s) => s.id === 'cinder_burst')!.available).toBe(false);
  });

  it('moves passive bonuses and class counts when the owner changes', () => {
    const db = loadDb();
    const state = freshState(db);
    collectSpirit(db, state, 'cinderling', 'rin');
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    expect(getClassFor(db, state, 'mira').id).toBe('tidecaller');
    const miraBefore = computeStats(db, state, 'mira');

    expect(setSpiritOwner(db, state, 'cinderling', 'mira')).toBe(true);
    expect(state.spirits.cinderling.owner).toBe('mira');
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');
    expect(getClassFor(db, state, 'mira').id).toBe('flame_adept');
    const miraAfter = computeStats(db, state, 'mira');
    expect(miraAfter.atk).toBeGreaterThan(miraBefore.atk);
    expect(miraAfter.maxHp).toBeGreaterThan(miraBefore.maxHp);
  });

  it('changes class tiers as different elements are Set or put on Standby', () => {
    const db = loadDb();
    const state = freshState(db);
    for (const id of ['cinderling', 'tidewisp', 'mosscap', 'zephyr']) collectSpirit(db, state, id, 'rin');
    expect(getClassFor(db, state, 'rin').id).toBe('aetherlord');
    // A class grants its own ability list (plus innate and level-up learnings), not every lower class.
    const lordAbilities = getKnownAbilities(db, state, 'rin').map((a) => a.id);
    expect(lordAbilities).toContain('aether_nova');
    expect(lordAbilities).not.toContain('flare');

    setSpiritMode(db, state, 'zephyr', 'standby'); // ember + tide + moss set
    expect(getClassFor(db, state, 'rin').id).toBe('tidebloom');
    expect(getKnownAbilities(db, state, 'rin').map((a) => a.id)).toContain('life_bloom');

    setSpiritMode(db, state, 'tidewisp', 'standby'); // ember + moss set -> first tier-1 match
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    expect(getKnownAbilities(db, state, 'rin').map((a) => a.id)).toContain('flare');

    for (const id of ['cinderling', 'mosscap']) setSpiritMode(db, state, id, 'standby');
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');
    expect(getClassFor(db, state, 'rin').tier).toBe(0);
    expect(getKnownAbilities(db, state, 'rin').map((a) => a.id)).not.toContain('flare');
  });

  it('summons with Standby spirits, puts them on Recovery, and returns them to Set', () => {
    const db = loadDb();
    const state = freshState(db, 21);
    collectSpirit(db, state, 'cinderling');
    setSpiritMode(db, state, 'cinderling', 'standby');
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');

    const battle = startBattle(db, state, 'bellringer', { seed: 11 });
    const boss = battle.enemies[0];
    const hpBefore = boss.hp;

    const round1 = resolveRound(db, state, battle, {
      ...allDefend(),
      rin: { type: 'summon', summonId: 'cinder_burst' },
    });
    expect(round1.some((e) => e.text.includes('Rin summons Cinder Burst!'))).toBe(true);
    expect(round1.some((e) => e.text.includes('Cinderling slip into recovery'))).toBe(true);
    expect(boss.hp).toBeLessThan(hpBefore);
    expect(boss.hp).toBe(hpBefore - (round1.find((e) => e.type === 'damage' && e.target === boss.uid)?.amount || 0));

    // Recovery starts at 3 turns; the summon round is the first end-of-round tick.
    const sp = state.spirits.cinderling;
    expect(sp.mode).toBe('recovery');
    expect(sp.recoveryTurns).toBe(2);
    expect(getStandbyCount(db, state, 'ember')).toBe(0);
    expect(getSummonAvailability(db, state).find((s) => s.id === 'cinder_burst')!.available).toBe(false);
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');

    // A summon with no Standby spirits is refused.
    const refused = resolveRound(db, state, battle, {
      ...allDefend(),
      rin: { type: 'summon', summonId: 'cinder_burst' },
    });
    expect(refused.some((e) => e.text.includes('not enough Standby'))).toBe(true);
    expect(battle.round).toBe(2);
    expect(state.spirits.cinderling.recoveryTurns).toBe(1);

    const round3 = resolveRound(db, state, battle, allDefend());
    expect(battle.round).toBe(3);
    expect(round3.some((e) => e.text.includes('Cinderling returns to Set.'))).toBe(true);
    expect(state.spirits.cinderling.mode).toBe('set');
    expect(state.spirits.cinderling.recoveryTurns).toBeUndefined();
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    // Boss is still alive (the test only checks recovery timing).
    expect(battle.phase).toBe('input');
    expect(boss.hp).toBeGreaterThan(0);
  });

  it('cannot manually change a recovering spirit and settles recovery after battle', () => {
    const db = loadDb();
    const state = freshState(db);
    collectSpirit(db, state, 'cinderling');
    expect(setSpiritMode(db, state, 'cinderling', 'standby')).toBe(true);
    state.spirits.cinderling.mode = 'recovery';
    state.spirits.cinderling.recoveryTurns = 3;
    expect(setSpiritMode(db, state, 'cinderling', 'set')).toBe(false);
    expect(setSpiritMode(db, state, 'cinderling', 'standby')).toBe(false);
    settleSpiritsAfterBattle(db, state);
    expect(state.spirits.cinderling).toMatchObject({ mode: 'set' });
    expect(state.spirits.cinderling.recoveryTurns).toBeUndefined();
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    // tickSpiritRecovery on a Set spirit does nothing.
    expect(tickSpiritRecovery(db, state)).toEqual([]);
  });

  it('uses the configured EXP curve for level thresholds', () => {
    const db = loadDb();
    const curve = getCurve(db);
    expect(expToNext(1, curve)).toBe(16);
    expect(expToNext(2, curve)).toBe(40);
    expect(totalExpForLevel(1, curve)).toBe(0);
    expect(totalExpForLevel(2, curve)).toBe(16);
    expect(totalExpForLevel(3, curve)).toBe(56);
    expect(levelForExp(15, curve)).toBe(1);
    expect(levelForExp(16, curve)).toBe(2);
    expect(levelForExp(55, curve)).toBe(2);
    expect(levelForExp(56, curve)).toBe(3);
    // sync is idempotent when no class or equipment changes.
    const state = freshState(db);
    const before = { ...state.party[0] };
    syncPartyStats(db, state);
    expect(state.party[0]).toEqual(before);
  });
});
