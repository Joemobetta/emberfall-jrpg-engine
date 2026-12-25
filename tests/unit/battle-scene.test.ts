import { describe, expect, it } from 'vitest';
import {
  BATTLE_GROUND_Y,
  BATTLE_HUD_TOP,
  BATTLE_HEIGHT,
  BATTLE_WIDTH,
  PARTY_HURT_SHAKE_MS,
  battleEnemyBounds,
  battleEnemySpots,
  battleEnemySpotsForBattle,
  battlePartySpots,
  partyBattleFrame,
  partyBattleRenderList,
} from '../../src/engine/battle-layout';
import {
  FX_ELEMENT_COLORS,
  effectsForEvent,
  effectsForEvents,
  fxColorFor,
  type BattleFxContext,
  type BattleFxSpec,
} from '../../src/engine/battle-fx';
import { resolveRound, startBattle, type BattleAction, type BattleEvent } from '../../src/engine/battle';
import { collectSpirit, setSpiritMode } from '../../src/engine/spirits';
import { walkColumns } from '../../src/engine/animation';
import type { GameDb } from '../../src/engine/types';
import { freshState, loadDb } from './helpers';

const PARTY_IDS = ['rin', 'mira', 'tobin', 'sable'];

function allDefend(): Record<string, BattleAction> {
  return { rin: { type: 'defend' }, mira: { type: 'defend' }, tobin: { type: 'defend' }, sable: { type: 'defend' } };
}

function fxContext(now = 1000): BattleFxContext {
  let seq = 0;
  return { time: now, partyIds: PARTY_IDS, enemyIds: ['e0', 'e1', 'e2'], nextId: () => `fx-${++seq}` };
}

function fxFor(ev: BattleEvent, ctx = fxContext()): BattleFxSpec[] {
  return effectsForEvent(ev, ctx);
}

describe('battle scene: party is drawn on the left, all four, facing right', () => {
  it('plans four party slots on the left, inside the canvas, on the ground line', () => {
    const spots = battlePartySpots(PARTY_IDS);
    expect(spots.map((s) => s.id)).toEqual(PARTY_IDS);
    expect(spots.every((s) => s.dir === 'right')).toBe(true);
    expect(spots.every((s) => s.x < BATTLE_WIDTH / 2)).toBe(true);
    expect(spots.every((s) => s.footY === BATTLE_GROUND_Y)).toBe(true);
    expect(spots.every((s) => s.x > 8 && s.x < BATTLE_WIDTH - 8)).toBe(true);
    for (let i = 1; i < spots.length; i++) {
      expect(spots[i].x - spots[i - 1].x).toBeGreaterThanOrEqual(34);
      // Labels under each party member fit side by side without covering the next member.
      expect(spots[i].labelWidth).toBeLessThanOrEqual(spots[i].x - spots[i - 1].x);
    }
  });

  it('render list includes Rin, Mira, Tobin and Sable every time, with names, HP and valid 4-frame 32-bit sprites', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    const list = partyBattleRenderList(db, state, 1000);
    expect(list.map((p) => p.id)).toEqual(PARTY_IDS);
    expect(list.map((p) => p.name)).toEqual(['Rin', 'Mira', 'Tobin', 'Sable']);
    for (const p of list) {
      expect(p.hp).toBeGreaterThan(0);
      expect(p.maxHp).toBeGreaterThanOrEqual(p.hp);
      expect(p.hpPct).toBeGreaterThan(0);
      expect(p.dir).toBe('right');
      expect(p.x).toBeLessThan(BATTLE_WIDTH / 2);
      expect(p.footY).toBe(BATTLE_GROUND_Y);
      expect(p.alpha).toBe(1);
      // The sprite key resolved to a real 32-bit sheet with 4 walk columns (~64x96 cells at 0.5 scale) and a right-facing row.
      const sprite = db.manifest.sprites[p.spriteKey];
      expect(sprite, `sprite ${p.spriteKey}`).toBeTruthy();
      expect(walkColumns(sprite).length).toBe(4);
      expect(sprite.columns).toBe(4);
      expect(sprite.rows).toBe(4);
      expect(sprite.frameWidth).toBe(64);
      expect(sprite.frameHeight).toBe(96);
      expect(sprite.scale).toBe(0.5);
      expect(sprite.rowOrder).toContain('right');
      expect(p.frame).toBeGreaterThanOrEqual(0);
      expect(p.frame).toBeLessThan(walkColumns(sprite).length);
    }
    // Labels sit above the bottom menu and inside the canvas.
    expect(BATTLE_GROUND_Y + 2 + 23).toBeLessThan(BATTLE_HUD_TOP);
  });

  it('keeps fallen members on the field (dimmed) and still draws all four', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    state.party[1].hp = 0;
    const list = partyBattleRenderList(db, state, 1000);
    expect(list.map((p) => p.id)).toEqual(PARTY_IDS);
    expect(list[1].fallen).toBe(true);
    expect(list[1].alpha).toBeLessThan(1);
    expect(list[0].fallen).toBe(false);
    expect(list[0].alpha).toBe(1);
  });

  it('animates frames while waiting and when acting, and steps forward with an action marker', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    const rin = db.manifest.sprites.rin;
    expect(partyBattleFrame(rin, 0, 'idle')).not.toBe(partyBattleFrame(rin, 900, 'idle'));
    expect(partyBattleFrame(rin, 0, 'act')).not.toBe(partyBattleFrame(rin, 170, 'act'));

    const idleA = partyBattleRenderList(db, state, 100);
    const idleB = partyBattleRenderList(db, state, 900);
    expect(idleA[0].frame).not.toBe(idleB[0].frame);
    expect(idleA[0].active).toBe(false);

    const actingAtStart = partyBattleRenderList(db, state, 200, { active: { id: 'mira', start: 200, kind: 'ability' } });
    const actingLater = partyBattleRenderList(db, state, 360, { active: { id: 'mira', start: 200, kind: 'ability' } });
    const miraStart = actingAtStart.find((p) => p.id === 'mira')!;
    const miraLater = actingLater.find((p) => p.id === 'mira')!;
    expect(miraStart.active).toBe(true);
    expect(miraStart.frame).not.toBe(miraLater.frame);
    expect(miraLater.advanceX).toBeGreaterThan(miraStart.advanceX);
    expect(miraLater.advanceX).toBeGreaterThan(0);
    // Other heroes wait in place.
    expect(actingAtStart.find((p) => p.id === 'rin')!.advanceX).toBe(0);
  });

  it('shakes a hurt party member briefly and then settles', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    const during = partyBattleRenderList(db, state, 1040, { hurt: { rin: 1000, tobin: 1000 } });
    const after = partyBattleRenderList(db, state, 1000 + PARTY_HURT_SHAKE_MS + 50, { hurt: { rin: 1000 } });
    expect(during.find((p) => p.id === 'rin')!.shakeX).not.toBe(0);
    expect(after.find((p) => p.id === 'rin')!.shakeX).toBe(0);
    expect(during.find((p) => p.id === 'mira')!.shakeX).toBe(0);
  });
});

describe('battle scene: enemies line up on the right, grounded and inside the canvas', () => {
  it.each([1, 2, 3, 4, 5, 6])('places %i enemy/enemies inside the canvas above the HUD with no overlap', (count) => {
    const enemies = Array.from({ length: count }, (_, i) => ({ uid: `e${i}`, scale: 1.5, cell: 64 }));
    const spots = battleEnemySpots(enemies);
    expect(spots).toHaveLength(count);
    expect(spots.every((s) => s.x > BATTLE_WIDTH / 2)).toBe(true);
    expect(spots.every((s) => s.footY === BATTLE_GROUND_Y)).toBe(true);
    for (const s of spots) {
      const b = battleEnemyBounds(s);
      expect(b.left).toBeGreaterThanOrEqual(0);
      expect(b.right).toBeLessThanOrEqual(BATTLE_WIDTH);
      expect(b.top).toBeGreaterThanOrEqual(0);
      expect(b.bottom).toBeLessThanOrEqual(BATTLE_HEIGHT);
      expect(b.labelBottom).toBeLessThan(BATTLE_HUD_TOP);
      // Shrunken: normal enemies were 64 * 1.5 = 96 px before this pass.
      expect(s.drawSize).toBeLessThan(96);
    }
    for (let i = 1; i < spots.length; i++) {
      const prev = battleEnemyBounds(spots[i - 1]);
      const cur = battleEnemyBounds(spots[i]);
      expect(spots[i].x).toBeGreaterThan(spots[i - 1].x);
      expect(cur.left).toBeGreaterThan(prev.right);
      // Labels under neighbouring enemies do not overlap either.
      expect(spots[i].x - spots[i].labelWidth / 2).toBeGreaterThanOrEqual(spots[i - 1].x + spots[i - 1].labelWidth / 2);
    }
  });

  it('shrinks a solo boss from the old 134 px size and keeps it grounded', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    const battle = startBattle(db, state, 'bellringer', { seed: 3 });
    const spots = battleEnemySpotsForBattle(db, battle);
    expect(spots).toHaveLength(1);
    const b = battleEnemyBounds(spots[0]);
    expect(spots[0].footY).toBe(BATTLE_GROUND_Y);
    expect(spots[0].drawSize).toBeLessThan(134);
    expect(b.left).toBeGreaterThan(BATTLE_WIDTH / 2);
    expect(b.right).toBeLessThanOrEqual(BATTLE_WIDTH);
    expect(b.top).toBeGreaterThan(0);
    expect(b.labelBottom).toBeLessThan(BATTLE_HUD_TOP);
  });

  it('keeps one fixed slot per enemy when a neighbour falls (survivors do not jump)', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    const battle = startBattle(db, state, 'bat_slime', { seed: 5 });
    const before = battleEnemySpotsForBattle(db, battle);
    battle.enemies[0].hp = 0;
    battle.enemies[0].alive = false;
    const after = battleEnemySpotsForBattle(db, battle);
    expect(after.map((s) => [s.uid, s.x, s.footY])).toEqual(before.map((s) => [s.uid, s.x, s.footY]));
    // Party and enemy zones never overlap.
    const party = battlePartySpots(PARTY_IDS);
    const partyRight = Math.max(...party.map((p) => p.x + p.labelWidth / 2));
    for (const s of after) expect(battleEnemyBounds(s).left).toBeGreaterThan(partyRight);
  });

  it('uses real encounter sprites for slime_pair and bat_slime inside the canvas', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    for (const enc of ['slime_pair', 'bat_slime']) {
      const battle = startBattle(db, state, enc, { seed: 9 });
      const spots = battleEnemySpotsForBattle(db, battle);
      expect(spots.length).toBeGreaterThanOrEqual(2);
      for (const s of spots) {
        const b = battleEnemyBounds(s);
        expect(s.x).toBeGreaterThan(BATTLE_WIDTH / 2);
        expect(s.footY).toBe(BATTLE_GROUND_Y);
        expect(b.right).toBeLessThanOrEqual(BATTLE_WIDTH);
        expect(b.labelBottom).toBeLessThan(BATTLE_HUD_TOP);
        expect(s.drawSize).toBeLessThan(96);
      }
    }
  });
});

describe('battle effects: every action kind fires a visible effect on its target', () => {
  it('maps every element and effect colour to a palette hex', () => {
    for (const [element, hex] of Object.entries(FX_ELEMENT_COLORS)) {
      expect(fxColorFor(element)).toBe(hex);
    }
    expect(fxColorFor('ember')).toBe('#e08a5a');
    expect(fxColorFor('tide')).toBe('#3fb8af');
    expect(fxColorFor('moss')).toBe('#7fbf4d');
    expect(fxColorFor('gale')).toBe('#8fa3d9');
  });

  it('fires hit effects with floating damage numbers for attacks, abilities and tools', () => {
    const attack = fxFor({
      text: 'Moss Slime takes 12 damage!',
      type: 'damage',
      target: 'e0',
      amount: 12,
      actorId: 'rin',
      actorSide: 'party',
      actionKind: 'attack',
      element: 'gale',
      actionSeq: 1,
    });
    expect(attack).toHaveLength(1);
    expect(attack[0]).toMatchObject({ kind: 'hit', targetId: 'e0', targetSide: 'enemy', element: 'gale', label: '-12', amount: 12 });

    const ability = fxFor({
      text: 'Moss Slime takes 22 damage!',
      type: 'damage',
      target: 'e1',
      amount: 22,
      actorId: 'mira',
      actorSide: 'party',
      actionKind: 'ability',
      element: 'tide',
      actionSeq: 2,
    });
    expect(ability[0]).toMatchObject({ kind: 'hit', targetSide: 'enemy', element: 'tide', label: '-22' });

    const tool = fxFor({
      text: 'Moss Slime takes 9 damage!',
      type: 'damage',
      target: 'e0',
      amount: 9,
      actorId: 'rin',
      actorSide: 'party',
      actionKind: 'tool',
      element: 'gale',
      actionSeq: 3,
    });
    expect(tool[0]).toMatchObject({ kind: 'hit', element: 'gale', label: '-9' });
  });

  it('fires an effect for every enemy on a multi-target ability', () => {
    const ctx = fxContext();
    const events: BattleEvent[] = [
      { text: 'Rin casts Sunburst!', type: 'info', actorId: 'rin', actorSide: 'party', actionKind: 'ability', element: 'ember', actionSeq: 4 },
      { text: 'Moss Slime takes 18 damage!', type: 'damage', target: 'e0', amount: 18, actorId: 'rin', actorSide: 'party', actionKind: 'ability', element: 'ember', actionSeq: 4 },
      { text: 'Gloom Bat takes 21 damage!', type: 'damage', target: 'e1', amount: 21, actorId: 'rin', actorSide: 'party', actionKind: 'ability', element: 'ember', actionSeq: 4 },
    ];
    const fx = effectsForEvents(events, ctx);
    expect(fx).toHaveLength(2);
    expect(fx.map((f) => [f.kind, f.targetId, f.label, f.element])).toEqual([
      ['hit', 'e0', '-18', 'ember'],
      ['hit', 'e1', '-21', 'ember'],
    ]);
  });

  it('fires heal and item effects with HP, PP and revive labels', () => {
    const heal = fxFor({
      text: 'Tobin recovers 42 HP.',
      type: 'heal',
      target: 'tobin',
      actorId: 'mira',
      actorSide: 'party',
      actionKind: 'ability',
      element: 'tide',
      actionSeq: 5,
    });
    expect(heal[0]).toMatchObject({ kind: 'heal', targetId: 'tobin', targetSide: 'party', label: '+42', amount: 42, element: 'tide' });

    const herb = fxFor({
      text: 'Tobin recovers 35 HP.',
      type: 'heal',
      target: 'tobin',
      actorId: 'tobin',
      actorSide: 'party',
      actionKind: 'item',
      element: 'heal',
      actionSeq: 6,
    });
    expect(herb[0]).toMatchObject({ kind: 'item', targetId: 'tobin', label: '+35 HP', amount: 35 });

    const ether = fxFor({
      text: 'Mira recovers 12 PP.',
      type: 'heal',
      target: 'mira',
      actorId: 'mira',
      actorSide: 'party',
      actionKind: 'item',
      element: 'heal',
      actionSeq: 7,
    });
    expect(ether[0]).toMatchObject({ kind: 'item', label: '+12 PP', amount: 12 });

    const revive = fxFor({
      text: 'Rin is revived!',
      type: 'heal',
      target: 'rin',
      actorId: 'sable',
      actorSide: 'party',
      actionKind: 'item',
      element: 'heal',
      actionSeq: 8,
    });
    expect(revive[0]).toMatchObject({ kind: 'item', targetId: 'rin', label: 'Revived' });
  });

  it('fires effects for buffs, spirits, summons, defend, enemy actions and knockouts', () => {
    const buff = fxFor({
      text: "Rin's ATK rises!",
      type: 'buff',
      target: 'rin',
      actorId: 'rin',
      actorSide: 'party',
      actionKind: 'ability',
      element: 'gale',
      actionSeq: 9,
    });
    expect(buff[0]).toMatchObject({ kind: 'buff', targetId: 'rin', label: 'ATK↑', element: 'gale' });

    const spirit = fxFor({
      text: 'Cinderling shifts to Standby for Rin.',
      type: 'spirit',
      actorId: 'rin',
      actorSide: 'party',
      actionKind: 'spirit',
      element: 'ember',
      actionSeq: 10,
    });
    expect(spirit[0]).toMatchObject({ kind: 'spirit', targetId: 'rin', targetSide: 'party', label: 'Standby', element: 'ember' });

    const summonCtx = fxContext();
    const summon = effectsForEvents(
      [
        { text: 'Rin summons Cinder Burst!', type: 'summon', big: true, actorId: 'rin', actorSide: 'party', actionKind: 'summon', element: 'ember', actionSeq: 11 },
        { text: 'Moss Slime takes 30 damage!', type: 'damage', target: 'e0', amount: 30, actorId: 'rin', actorSide: 'party', actionKind: 'summon', element: 'ember', actionSeq: 11 },
        { text: 'Gloom Bat takes 31 damage!', type: 'damage', target: 'e1', amount: 31, actorId: 'rin', actorSide: 'party', actionKind: 'summon', element: 'ember', actionSeq: 11 },
      ],
      summonCtx,
    );
    expect(summon.map((f) => [f.kind, f.targetId, f.label])).toEqual([
      ['summon', 'rin', 'Cinder Burst'],
      ['hit', 'e0', '-30'],
      ['hit', 'e1', '-31'],
    ]);
    expect(summon.every((f) => f.element === 'ember')).toBe(true);

    const defend = fxFor({
      text: 'Sable braces for impact.',
      type: 'defend',
      actorId: 'sable',
      actorSide: 'party',
      actionKind: 'defend',
      element: 'steel',
      actionSeq: 12,
    });
    expect(defend[0]).toMatchObject({ kind: 'defend', targetId: 'sable', targetSide: 'party', label: 'Guard' });

    const enemyHit = fxFor({
      text: 'Rin takes 8 damage!',
      type: 'damage',
      target: 'rin',
      amount: 8,
      actorId: 'e0',
      actorSide: 'enemy',
      actionKind: 'enemy',
      element: 'moss',
      actionSeq: 13,
    });
    expect(enemyHit[0]).toMatchObject({ kind: 'hit', targetId: 'rin', targetSide: 'party', label: '-8', element: 'moss' });

    const enemyHeal = fxFor({
      text: 'Moss Slime recovers 10 HP!',
      type: 'heal',
      target: 'e0',
      actorId: 'e0',
      actorSide: 'enemy',
      actionKind: 'enemy',
      element: 'moss',
      actionSeq: 14,
    });
    expect(enemyHeal[0]).toMatchObject({ kind: 'heal', targetId: 'e0', targetSide: 'enemy', label: '+10' });

    const ko = fxFor({
      text: 'Moss Slime falls!',
      type: 'damage',
      target: 'e0',
      actorId: 'rin',
      actorSide: 'party',
      actionKind: 'attack',
      element: 'gale',
      actionSeq: 15,
    });
    expect(ko[0]).toMatchObject({ kind: 'ko', targetId: 'e0', targetSide: 'enemy' });
  });

  it('tags and fires effects from real resolveRound events for attack, ability, item and defend', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    state.party[2].hp = 20;
    const battle = startBattle(db, state, 'slime_pair', { seed: 777 });
    const [e0, e1] = battle.enemies;
    const events = resolveRound(db, state, battle, {
      rin: { type: 'attack', target: e0.uid },
      mira: { type: 'ability', abilityId: 'tide_bolt', target: e0.uid },
      tobin: { type: 'item', itemId: 'herb', target: 'tobin' },
      sable: { type: 'defend' },
    });
    const actionEvents = events.filter((e) => e.actorId);
    expect(actionEvents.length).toBeGreaterThan(0);
    expect(actionEvents.every((e) => e.actionSeq != null && Boolean(e.actorSide) && Boolean(e.actionKind) && Boolean(e.element))).toBe(true);
    expect(events.find((e) => e.actorId === 'mira' && e.type === 'damage')?.element).toBe('tide');
    expect(events.some((e) => e.actorId === 'sable' && e.actionKind === 'defend')).toBe(true);

    const fx = effectsForEvents(events, { time: 500, partyIds: PARTY_IDS, enemyIds: [e0.uid, e1.uid], nextId: (() => { let n = 0; return () => `r-${++n}`; })() });
    expect(fx.some((f) => f.kind === 'hit' && f.targetSide === 'enemy' && f.element === 'gale')).toBe(true);
    expect(fx.some((f) => f.kind === 'hit' && f.targetSide === 'enemy' && f.element === 'tide' && Number(f.amount) > 0)).toBe(true);
    expect(fx.some((f) => f.kind === 'item' && f.targetId === 'tobin' && f.label === '+35 HP')).toBe(true);
    expect(fx.some((f) => f.kind === 'defend' && f.targetId === 'sable')).toBe(true);
  });

  it('fires a summon effect and per-target hit effects from a real summon round', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    collectSpirit(db, state, 'cinderling');
    setSpiritMode(db, state, 'cinderling', 'standby');
    const battle = startBattle(db, state, 'bellringer', { seed: 11 });
    const events = resolveRound(db, state, battle, { ...allDefend(), rin: { type: 'summon', summonId: 'cinder_burst' } });
    const fx = effectsForEvents(events, {
      time: 900,
      partyIds: PARTY_IDS,
      enemyIds: battle.enemies.map((e) => e.uid),
      nextId: (() => { let n = 0; return () => `s-${++n}`; })(),
    });
    const summon = fx.find((f) => f.kind === 'summon');
    expect(summon).toMatchObject({ targetId: 'rin', targetSide: 'party', label: 'Cinder Burst', element: 'ember' });
    const boss = battle.enemies[0];
    const hit = fx.find((f) => f.kind === 'hit' && f.targetId === boss.uid);
    expect(hit).toBeTruthy();
    expect(hit!.element).toBe('ember');
    expect(hit!.label).toMatch(/^-\d+$/);
  });

  it('fires a spirit effect from a real spirit action round', () => {
    const db = loadDb();
    const state = freshState(db, 10);
    collectSpirit(db, state, 'zephyr');
    const battle = startBattle(db, state, 'slime_pair', { seed: 21 });
    const events = resolveRound(db, state, battle, { ...allDefend(), rin: { type: 'spirit', spiritId: 'zephyr' } });
    const fx = effectsForEvents(events, {
      time: 100,
      partyIds: PARTY_IDS,
      enemyIds: battle.enemies.map((e) => e.uid),
      nextId: (() => { let n = 0; return () => `sp-${++n}`; })(),
    });
    expect(fx.some((f) => f.kind === 'spirit' && f.targetId === 'rin' && f.element === 'gale')).toBe(true);
  });

  it('fires effects for enemy hits on the party in a real round', () => {
    const db = loadDb();
    const state = freshState(db, 1);
    const battle = startBattle(db, state, 'bat_slime', { seed: 4 });
    // Force enemy turns before the party by making the party slow and defending.
    for (const enemy of battle.enemies) enemy.spd = 99;
    const events = resolveRound(db, state, battle, allDefend());
    const partyHits = events.filter((e) => e.type === 'damage' && e.target && PARTY_IDS.includes(e.target) && typeof e.amount === 'number' && e.amount > 0);
    expect(partyHits.length).toBeGreaterThan(0);
    const fx = effectsForEvents(events, {
      time: 200,
      partyIds: PARTY_IDS,
      enemyIds: battle.enemies.map((e) => e.uid),
      nextId: (() => { let n = 0; return () => `e-${++n}`; })(),
    });
    for (const hit of partyHits) {
      expect(fx.some((f) => f.kind === 'hit' && f.targetId === hit.target && f.targetSide === 'party' && f.label === `-${Math.round(hit.amount!)}`)).toBe(true);
    }
  });
});
