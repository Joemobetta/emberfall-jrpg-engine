import { describe, expect, it } from 'vitest';
import {
  LAMP_FLICKER_CYCLE_MS,
  LAMP_REST_FLICKER,
  WATER_CYCLE_MS,
  WATER_STEPS,
  animatedTileIdSet,
  animationTileIds,
  collectMapTileAnimData,
  defaultLampRadius,
  lampFlicker,
  lampSeed,
  lampSway,
  makeTileAnimFrame,
  waterPhaseAt,
  waterStepAt,
  wrapClock,
} from '../../src/engine/tile-anim';
import { isBlocked } from '../../src/engine/maps';
import type { GameMap, TilesetRuntimeDef } from '../../src/engine/types';
import { freshState, loadDb } from './helpers';

describe('animated tile data: tileset water and fire groups', () => {
  it('lists water and fire tile ids in the verdant tileset data', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    expect(ts.animations?.water).toEqual(['water', 'water_deep']);
    expect(ts.animations?.fire).toEqual(['brazier', 'torch_wall']);
    expect(animationTileIds(ts, 'water').sort()).toEqual(['water', 'water_deep']);
    expect(animationTileIds(ts, 'fire').sort()).toEqual(['brazier', 'torch_wall']);
    // Every listed tile id exists in the tileset tile table.
    for (const id of [...(ts.animations?.water || []), ...(ts.animations?.fire || [])]) {
      expect(ts.tiles[id as string], `tile ${id}`).toBeTruthy();
    }
  });

  it('accepts tile indices in tileset data, so another water tile index can be set there', () => {
    const custom: Pick<TilesetRuntimeDef, 'animations' | 'tiles'> = {
      tiles: {
        grass: { index: 0, solid: false },
        water: { index: 8, solid: true },
        water_deep: { index: 9, solid: true },
        canal: { index: 12, solid: true },
      },
      animations: { water: [12, 'water_deep'], fire: [40] },
    };
    expect(animationTileIds(custom, 'water')).toEqual(['canal', 'water_deep']);
    expect(animationTileIds(custom, 'fire')).toEqual([]);
    expect([...animatedTileIdSet(custom, 'water')]).toEqual(['canal', 'water_deep']);
    // Unknown ids/indices are ignored instead of animated by mistake.
    const bad: Pick<TilesetRuntimeDef, 'animations' | 'tiles'> = {
      tiles: { water: { index: 8, solid: true } },
      animations: { water: ['missing', 99], fire: [] },
    };
    expect(animationTileIds(bad, 'water')).toEqual([]);
  });

  it('finds every water tile on Larkspur and the Old Aqueduct from map data', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    const town = collectMapTileAnimData(db.maps.town, ts);
    expect(town.water).toHaveLength(20);
    expect(town.water.filter((t) => t.tileId === 'water')).toHaveLength(17);
    expect(town.water.filter((t) => t.tileId === 'water_deep')).toHaveLength(3);
    expect(town.water.every((t) => t.layer === 'detail')).toBe(true);
    expect(town.water.every((t) => t.x >= 2 && t.x <= 6 && t.y >= 16 && t.y <= 19)).toBe(true);
    // Confirm against the raw pond coordinates in town.json.
    for (const [x, y] of [[4, 16], [4, 17], [2, 16], [6, 19], [5, 19]]) {
      expect(town.water.some((t) => t.x === x && t.y === y)).toBe(true);
    }

    const dungeon = collectMapTileAnimData(db.maps.dungeon, ts);
    expect(dungeon.water).toHaveLength(9);
    expect(dungeon.water.every((t) => t.tileId === 'water' && t.layer === 'detail')).toBe(true);
    expect(dungeon.water.every((t) => t.x === 29 && t.y >= 11 && t.y <= 20)).toBe(true);
    expect(dungeon.water.some((t) => t.y === 16)).toBe(false); // bridge tile gap
  });

  it('uses a different water tile list without code changes', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    const deepOnly = { ...ts, animations: { ...ts.animations, water: ['water_deep'] } };
    const town = collectMapTileAnimData(db.maps.town, deepOnly);
    expect(town.water).toHaveLength(3);
    expect(town.water.every((t) => t.tileId === 'water_deep')).toBe(true);
    // No water group in the tileset data means no water animation.
    const none = collectMapTileAnimData(db.maps.town, { ...ts, animations: {} });
    expect(none.water).toHaveLength(0);
  });
});

describe('animated tile data: lamp positions come from map data', () => {
  it('reads the town lamps from town.json inside map bounds', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    const data = collectMapTileAnimData(db.maps.town, ts);
    expect(data.lamps.map((l) => l.id)).toEqual([
      'lamp_pond_east',
      'lamp_pond_south',
      'lamp_shop_front',
      'lamp_inn_side',
      'lamp_plaza_west',
      'lamp_plaza_east',
    ]);
    expect(data.lamps.every((l) => l.kind === 'lantern' && l.source === 'map')).toBe(true);
    expect(data.lamps.every((l) => l.radius >= 70 && l.radius <= 90)).toBe(true);
    for (const lamp of data.lamps) {
      expect(lamp.x).toBeGreaterThanOrEqual(0);
      expect(lamp.y).toBeGreaterThanOrEqual(0);
      expect(lamp.x).toBeLessThan(db.maps.town.width);
      expect(lamp.y).toBeLessThan(db.maps.town.height);
    }
    // The pond lamp is next to the water for the GIF shot.
    expect(data.lamps.some((l) => l.x === 8 && l.y === 16)).toBe(true);
    // Lamps are visual-only: their tiles stay walkable, so collision is unchanged.
    const state = freshState(db);
    expect(isBlocked(db, state, db.maps.town, 8, 16)).toBe(false);
    expect(isBlocked(db, state, db.maps.town, 10, 12)).toBe(false);
  });

  it('adds dungeon braziers from map data and includes torch objects only when lit', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    const base = collectMapTileAnimData(db.maps.dungeon, ts);
    expect(base.lamps.map((l) => l.id)).toEqual([
      'brazier_hall_west',
      'brazier_hall_east',
      'brazier_belfry_west',
      'brazier_belfry_east',
    ]);
    expect(base.lamps.every((l) => l.kind === 'brazier' && l.source === 'map')).toBe(true);
    expect(base.lamps.every((l) => l.x >= 0 && l.x < db.maps.dungeon.width && l.y >= 0 && l.y < db.maps.dungeon.height)).toBe(true);
    expect(base.lamps.some((l) => l.source === 'object')).toBe(false);

    const withTorches = collectMapTileAnimData(db.maps.dungeon, ts, [
      { id: 'torch_a', kind: 'torch', x: 14, y: 22, lit: true },
      { id: 'torch_b', kind: 'torch', x: 21, y: 22, lit: false },
      { id: 'gate_hall', kind: 'gate', x: 12, y: 23 },
    ]);
    const objectLamps = withTorches.lamps.filter((l) => l.source === 'object');
    expect(objectLamps).toHaveLength(1);
    expect(objectLamps[0]).toMatchObject({ id: 'object:torch_a', kind: 'torch', x: 14, y: 22, source: 'object' });
    expect(withTorches.lamps.some((l) => l.id === 'object:torch_b')).toBe(false);
  });

  it('supports adding new animated fire tiles/lamp kinds by data only', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    const synthetic: Pick<GameMap, 'width' | 'height' | 'layers' | 'lamps' | 'objects'> = {
      width: 3,
      height: 2,
      layers: {
        ground: ['grass', 'grass', 'grass', 'grass', 'grass', 'grass'],
        detail: [null, 'brazier', null, null, null, null],
        overlay: [null, null, null, null, null, 'torch_wall'],
      },
      objects: [],
      lamps: [
        { id: 'future_hearth', kind: 'fireplace', x: 2, y: 1 },
        { id: 'unlit_lamp', kind: 'lantern', x: 0, y: 1, lit: false },
      ],
    };
    const data = collectMapTileAnimData(synthetic, ts);
    const tiles = data.lamps.filter((l) => l.source === 'tile');
    expect(tiles.map((l) => [l.id, l.kind, l.x, l.y, l.tileId])).toEqual([
      ['tile:detail:1:0:brazier', 'brazier', 1, 0, 'brazier'],
      ['tile:overlay:2:1:torch_wall', 'torch', 2, 1, 'torch_wall'],
    ]);
    const hearth = data.lamps.find((l) => l.id === 'future_hearth');
    expect(hearth).toMatchObject({ kind: 'fireplace', source: 'map', radius: defaultLampRadius('fireplace') });
    expect(data.lamps.some((l) => l.id === 'unlit_lamp')).toBe(false);
    // No water group here, so nothing else is animated.
    expect(data.water).toHaveLength(0);
  });
});

describe('animated tile clock: shared water phase and wrapping', () => {
  it('wraps positive and negative times into one shared water cycle', () => {
    expect(WATER_CYCLE_MS).toBe(1600);
    expect(wrapClock(0, WATER_CYCLE_MS)).toBe(0);
    expect(wrapClock(1600, WATER_CYCLE_MS)).toBe(0);
    expect(wrapClock(1601, WATER_CYCLE_MS)).toBe(1);
    expect(wrapClock(-1, WATER_CYCLE_MS)).toBe(WATER_CYCLE_MS - 1);
    expect(wrapClock(WATER_CYCLE_MS * 5 + 250, WATER_CYCLE_MS)).toBe(250);
    expect(waterPhaseAt(0)).toBe(0);
    expect(waterPhaseAt(WATER_CYCLE_MS)).toBe(0);
    expect(waterPhaseAt(400)).toBeCloseTo(0.25, 6);
    expect(waterPhaseAt(WATER_CYCLE_MS * 3 + 400)).toBeCloseTo(waterPhaseAt(400), 6);
    expect(waterPhaseAt(-400)).toBeCloseTo(waterPhaseAt(WATER_CYCLE_MS - 400), 6);
    expect(waterStepAt(0)).toBe(0);
    expect(waterStepAt(399)).toBe(0);
    expect(waterStepAt(400)).toBe(1);
    expect(waterStepAt(800)).toBe(2);
    expect(waterStepAt(1200)).toBe(3);
    expect(waterStepAt(1599)).toBe(WATER_STEPS - 1);
    expect(waterStepAt(1600)).toBe(0);
  });

  it('builds one frame clock shared by all water tiles', () => {
    const a = makeTileAnimFrame(520);
    expect(a).toMatchObject({ reducedMotion: false, waterActive: true, cycleMs: WATER_CYCLE_MS });
    expect(a.waterPhase).toBeCloseTo(520 / WATER_CYCLE_MS, 6);
    expect(a.waterStep).toBe(Math.floor((520 / WATER_CYCLE_MS) * WATER_STEPS));
    const b = makeTileAnimFrame(520 + WATER_CYCLE_MS * 2);
    expect(b.waterPhase).toBeCloseTo(a.waterPhase, 6);
    expect(b.waterStep).toBe(a.waterStep);
    expect(a.timeMs).toBe(520);
    // Every water tile uses the same phase/step (no per-tile clocks).
    const data = collectMapTileAnimData(loadDb().maps.town, loadDb().manifest.tilesets.verdant);
    expect(data.water.length).toBeGreaterThan(1);
    expect(new Set(data.water.map(() => makeTileAnimFrame(700).waterStep)).size).toBe(1);
  });

  it('freezes the clock under reduced motion', () => {
    const still = makeTileAnimFrame(700, true);
    expect(still).toMatchObject({ timeMs: 0, reducedMotion: true, waterActive: false, waterPhase: 0, waterStep: 0 });
    expect(waterPhaseAt(700, true)).toBe(0);
    expect(waterStepAt(700, true)).toBe(0);
    expect(makeTileAnimFrame(2000, true)).toMatchObject({ waterPhase: 0, waterStep: 0, timeMs: 0 });
  });
});

describe('lamp flicker: irregular, looping, seeded and still under reduced motion', () => {
  it('loops exactly on its own cycle and in both time directions', () => {
    for (const seed of [0, 7, lampSeed('lamp_pond_east')]) {
      expect(lampFlicker(0, seed)).toBeCloseTo(lampFlicker(LAMP_FLICKER_CYCLE_MS, seed), 10);
      expect(lampFlicker(1234, seed)).toBeCloseTo(lampFlicker(1234 + LAMP_FLICKER_CYCLE_MS, seed), 10);
      expect(lampFlicker(1234 + LAMP_FLICKER_CYCLE_MS * 3, seed)).toBeCloseTo(lampFlicker(1234, seed), 10);
      expect(lampFlicker(-130, seed)).toBeCloseTo(lampFlicker(LAMP_FLICKER_CYCLE_MS - 130, seed), 10);
      const swayA = lampSway(777, seed);
      expect(swayA).toBeGreaterThanOrEqual(-1);
      expect(swayA).toBeLessThanOrEqual(1);
      expect(lampSway(777 + LAMP_FLICKER_CYCLE_MS, seed)).toBeCloseTo(swayA, 10);
    }
  });

  it('is irregular (not a simple steady pulse) and differs between lamps', () => {
    const seed = lampSeed('lamp_plaza_west', 10 * 131 + 12 * 17);
    const samples = Array.from({ length: 48 }, (_, i) => lampFlicker(i * 50, seed));
    expect(Math.min(...samples)).toBeGreaterThanOrEqual(0.6);
    expect(Math.max(...samples)).toBeLessThanOrEqual(1.01);
    // Many distinct brightness levels over one loop.
    expect(new Set(samples.map((v) => v.toFixed(3))).size).toBeGreaterThan(20);
    // The brightness changes between steps, and the step-to-step change is not constant (irregular).
    const deltas = samples.slice(1).map((v, i) => Math.abs(v - samples[i])).filter((d) => d > 0.002);
    expect(deltas.length).toBeGreaterThan(8);
    expect(Math.max(...deltas)).toBeGreaterThan(Math.min(...deltas) * 3);
    // Different lamps get different flicker values at the same time.
    const other = lampSeed('lamp_pond_east');
    expect(samples.some((v, i) => Math.abs(v - lampFlicker(i * 50, other)) > 0.02)).toBe(true);
  });

  it('holds steady at the rest value under reduced motion', () => {
    const seed = lampSeed('brazier_hall_west');
    expect(lampFlicker(0, seed, true)).toBe(LAMP_REST_FLICKER);
    expect(lampFlicker(700, seed, true)).toBe(LAMP_REST_FLICKER);
    expect(lampFlicker(2200, seed, true)).toBe(LAMP_REST_FLICKER);
    expect(lampSway(700, seed, true)).toBe(0);
    const still = makeTileAnimFrame(700, true);
    expect(lampFlicker(still.timeMs, seed, still.reducedMotion)).toBe(LAMP_REST_FLICKER);
  });
});
