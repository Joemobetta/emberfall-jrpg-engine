import { describe, expect, it } from 'vitest';
import {
  awardVictory,
  computeDamage,
  getTurnOrder,
  resolveRound,
  startBattle,
  autoActionFor,
  type BattleAction,
  type BattleState,
} from '../../src/engine/battle';
import { computeStats } from '../../src/engine/stats';
import { freshState, loadDb } from './helpers';

function allDefend(): Record<string, BattleAction> {
  return { rin: { type: 'defend' }, mira: { type: 'defend' }, tobin: { type: 'defend' }, sable: { type: 'defend' } };
}

describe('battle damage formula', () => {
  it('uses ATK, power, DEF, variance, affinity, defend and ward in order', () => {
    // floor(20 * 1.0 - 10 * 0.4) = 16
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1 })).toBe(16);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, affinity: 1.5 })).toBe(24);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, affinity: 1.5, defend: true })).toBe(12);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, affinity: 1.5, ward: true })).toBe(2);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1.1 })).toBe(17);
    expect(computeDamage({ atk: 1, power: 50, def: 99, variance: 1 })).toBe(1);
  });
});

describe('turn order', () => {
  it('sorts party and enemies by Speed, highest first', () => {
    const db = loadDb();
    const state = freshState(db);
    const battle = startBattle(db, state, 'slime_pair', { seed: 1 });
    battle.enemies[0].spd = 99;
    const order = getTurnOrder(db, state, battle);
    expect(order.map((a) => (a.side === 'party' ? a.id : a.uid))).toEqual(['e0', 'rin', 'sable', 'mira', 'e1', 'tobin']);
    expect(order.map((a) => a.spd)).toEqual([99, 13, 11, 10, 7, 6]);
  });

  it('breaks speed ties in party order before enemy order', () => {
    const db = loadDb();
    const state = freshState(db);
    const battle = startBattle(db, state, 'slime_pair', { seed: 1 });
    battle.enemies[0].spd = 10;
    battle.enemies[1].spd = 10;
    const order = getTurnOrder(db, state, battle);
    const names = order.map((a) => (a.side === 'party' ? a.id : a.uid));
    expect(names.indexOf('mira')).toBeLessThan(names.indexOf('e0'));
    expect(names.indexOf('e0')).toBeLessThan(names.indexOf('e1'));
  });
});

describe('round resolution', () => {
  it('resolves attack, ability, item and defend in speed order and spends resources', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    state.party[2].hp = 20; // Tobin is hurt so the Herb has an effect
    const mira = state.party.find((m) => m.id === 'mira')!;
    const miraStartPp = mira.pp;
    const herbStart = state.inventory.herb;
    const battle = startBattle(db, state, 'slime_pair', { seed: 777 });
    const [e0, e1] = battle.enemies;

    const events = resolveRound(db, state, battle, {
      rin: { type: 'attack', target: e0.uid },
      mira: { type: 'ability', abilityId: 'tide_bolt', target: e0.uid },
      tobin: { type: 'item', itemId: 'herb', target: 'tobin' },
      sable: { type: 'defend' },
    });

    expect(events[0].text).toBe('Round 1');
    expect(events.some((e) => e.text.includes('Rin attacks Moss Slime'))).toBe(true);
    expect(events.some((e) => e.text.includes('Mira casts Tide Bolt'))).toBe(true);
    expect(events.some((e) => e.text.includes('Tobin uses Herb'))).toBe(true);
    expect(events.some((e) => e.text.includes('Sable braces for impact'))).toBe(true);
    expect(e0.hp).toBeLessThan(e0.maxHp);
    expect(e1.hp).toBe(e1.maxHp);
    expect(events.some((e) => e.text.includes('Moss Slime takes') && e.amount && e.amount > 0)).toBe(true);
    expect(mira.pp).toBe(miraStartPp - 4);
    expect(state.inventory.herb).toBe((herbStart || 0) - 1);
    expect(state.party[2].hp).toBeGreaterThan(20);
    expect(battle.defending.sable).toBe(true);
    expect(battle.round).toBe(1);
  });

  it('defending halves incoming damage for the whole round', () => {
    const db = loadDb();
    const setup = () => {
      const state = freshState(db, 42);
      // Only Tobin stays standing so both slimes must target him.
      for (const m of state.party) if (m.id !== 'tobin') m.hp = 0;
      const battle = startBattle(db, state, 'slime_pair', { seed: 222 });
      for (const e of battle.enemies) {
        e.spd = 99;
        e.atk = 24;
        e.hp = 500;
        e.maxHp = 500;
        e.ai.pattern = ['attack'];
      }
      return { state, battle };
    };
    const a = setup();
    resolveRound(db, a.state, a.battle, { tobin: { type: 'attack', target: a.battle.enemies[0].uid } });
    const b = setup();
    const events = resolveRound(db, b.state, b.battle, { tobin: { type: 'defend' } });
    const tobinA = a.state.party.find((m) => m.id === 'tobin')!;
    const tobinB = b.state.party.find((m) => m.id === 'tobin')!;
    expect(tobinA.hp).toBeLessThan(60);
    expect(tobinB.hp).toBeGreaterThan(tobinA.hp);
    expect(events.some((e) => e.text.includes('(defending)'))).toBe(true);
    expect(b.battle.defending.tobin).toBe(true);
  });

  it('blocks fleeing from a boss battle', () => {
    const db = loadDb();
    const state = freshState(db);
    const battle = startBattle(db, state, 'bellringer', { seed: 3 });
    expect(battle.canFlee).toBe(false);
    const events = resolveRound(db, state, battle, { ...allDefend(), rin: { type: 'flee' } });
    expect(battle.phase).toBe('input');
    expect(events.some((e) => e.text.includes('no escape'))).toBe(true);
  });

  it('ends in defeat when the whole party falls', () => {
    const db = loadDb();
    const state = freshState(db);
    for (const m of state.party) if (m.id !== 'tobin') m.hp = 0;
    state.party[2].hp = 1;
    const battle = startBattle(db, state, 'bellringer', { seed: 9 });
    battle.enemies[0].spd = 99;
    battle.enemies[0].atk = 999;
    battle.enemies[0].ai.pattern = ['attack'];
    const events = resolveRound(db, state, battle, allDefend());
    expect(battle.phase).toBe('defeat');
    expect(state.party.every((m) => m.hp === 0)).toBe(true);
    expect(events.some((e) => e.text.includes('The party falls'))).toBe(true);
  });

  it('declares victory, grants EXP and gold, and teaches level-up abilities', () => {
    const db = loadDb();
    const state = freshState(db, 55);
    const startGold = state.gold;
    const battle = startBattle(db, state, 'slime_pair', { seed: 5 });
    for (const e of battle.enemies) e.hp = 1;
    const [e0, e1] = battle.enemies;
    const events = resolveRound(db, state, battle, {
      rin: { type: 'attack', target: e0.uid },
      sable: { type: 'attack', target: e1.uid },
      mira: { type: 'defend' },
      tobin: { type: 'defend' },
    });
    expect(battle.phase).toBe('victory');
    expect(events.some((e) => e.text === 'Victory!')).toBe(true);

    const summary = awardVictory(db, state, battle);
    expect(summary.exp).toBe(30); // 14 + 14 + 2 encounter bonus
    expect(summary.gold).toBe(16); // 7 + 7 + 2 encounter bonus
    expect(state.gold).toBe(startGold + 16);
    expect(summary.levelUps).toHaveLength(4);
    expect(summary.levelUps.every((l) => l.levelsGained === 1 && l.newLevel === 2)).toBe(true);
    const rinUp = summary.levelUps.find((l) => l.charId === 'rin')!;
    expect(rinUp.learned.map((a) => a.id)).toContain('rally');
    const miraUp = summary.levelUps.find((l) => l.charId === 'mira')!;
    expect(miraUp.learned.map((a) => a.id)).toContain('mend');
    for (const m of state.party) {
      expect(m.level).toBe(2);
      expect(m.exp).toBe(30);
      expect(m.maxHp).toBeGreaterThan(0);
    }
    // Stats grow with level.
    expect(computeStats(db, state, 'rin').maxHp).toBeGreaterThan(52);
  });

  it('lets a level 1 party defeat the Hollow Bellringer with abilities', () => {
    const db = loadDb();
    const state = freshState(db, 77);
    const battle: BattleState = startBattle(db, state, 'bellringer', { seed: 7 });
    let rounds = 0;
    while (battle.phase === 'input' && rounds < 20) {
      const actions: Record<string, BattleAction> = {};
      for (const m of state.party) {
        if (m.hp > 0) actions[m.id] = autoActionFor(db, state, battle, m);
      }
      resolveRound(db, state, battle, actions);
      rounds++;
    }
    expect(battle.phase).toBe('victory');
    expect(rounds).toBeLessThan(10);
    expect(battle.enemies[0].hp).toBe(0);
    const summary = awardVictory(db, state, battle);
    expect(summary.exp).toBe(220);
    expect(summary.gold).toBe(150);
  });
});
