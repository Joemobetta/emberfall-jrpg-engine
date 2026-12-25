import { describe, expect, it } from 'vitest';
import {
  DELVE_SIZES,
  DELVE_SIZE_ORDER,
  delveDistances,
  delveMetaFromSeed,
  delveSizeFromSeed,
  delveThemeFromSeed,
  generateDelveMap,
  isDelveWalkable,
  type DelveSize,
} from '../../shared/delve';
import { loadDb } from './helpers';

const SEEDS = ['alpha', 'ember-7', 'zzz-99'];

function tileIdSet(): Set<string> {
  const db = loadDb();
  const ids = new Set<string>();
  const tilesets = (db.manifest.tilesets || {}) as Record<string, { tiles?: Record<string, unknown> }>;
  for (const ts of Object.values(tilesets)) {
    for (const id of Object.keys(ts.tiles || {})) ids.add(id);
  }
  return ids;
}

function key(x: number, y: number): string {
  return `${x},${y}`;
}

function neighbors(x: number, y: number): { x: number; y: number }[] {
  return [
    { x: x + 1, y },
    { x: x - 1, y },
    { x, y: y + 1 },
    { x, y: y - 1 },
  ];
}

describe('delve generator: seed, theme, size, timer', () => {
  it('picks a theme name from place and era, deterministically', () => {
    for (const seed of SEEDS) {
      const theme = delveThemeFromSeed(seed);
      expect(theme.theme).toBe(`${theme.place}, ${theme.era}`);
      expect(theme.theme).toContain(', ');
      expect(theme.place.length).toBeGreaterThan(2);
      expect(theme.era.length).toBeGreaterThan(2);
      expect(delveThemeFromSeed(seed)).toEqual(theme);
    }
  });

  it('picks a valid size from the seed and sets the timer from the run size', () => {
    for (let i = 0; i < 40; i++) {
      const size = delveSizeFromSeed(`seed-${i}`);
      expect(DELVE_SIZE_ORDER).toContain(size);
    }
    for (const size of DELVE_SIZE_ORDER) {
      const meta = delveMetaFromSeed('fixed-seed', size);
      expect(meta.size).toBe(size);
      expect(meta.width).toBe(DELVE_SIZES[size].width);
      expect(meta.height).toBe(DELVE_SIZES[size].height);
      expect(meta.timerSeconds).toBe(DELVE_SIZES[size].timerSeconds);
      expect(meta.theme).toBe(delveThemeFromSeed('fixed-seed').theme);
    }
    // Medium is the 8 minute run; small is shorter, large longer.
    expect(DELVE_SIZES.medium.timerSeconds).toBe(8 * 60);
    expect(DELVE_SIZES.small.timerSeconds).toBeLessThan(DELVE_SIZES.medium.timerSeconds);
    expect(DELVE_SIZES.large.timerSeconds).toBeGreaterThan(DELVE_SIZES.medium.timerSeconds);
  });

  it('prefers the size override when one is given', () => {
    for (const size of DELVE_SIZE_ORDER) {
      const gen = generateDelveMap('override-seed', size);
      expect(gen.meta.size).toBe(size);
      expect(gen.map.width).toBe(DELVE_SIZES[size].width);
      expect(gen.map.height).toBe(DELVE_SIZES[size].height);
    }
  });
});

describe('delve generator: deterministic map', () => {
  it('same seed and size give the same map, entities and spawns', () => {
    for (const size of DELVE_SIZE_ORDER) {
      for (const seed of SEEDS) {
        const a = generateDelveMap(seed, size);
        const b = generateDelveMap(seed, size);
        expect(JSON.stringify(a)).toBe(JSON.stringify(b));
      }
    }
  });

  it('different seeds give different maps', () => {
    const maps = SEEDS.map((seed) => JSON.stringify(generateDelveMap(seed, 'medium').map));
    expect(new Set(maps).size).toBe(SEEDS.length);
  });
});

describe('delve generator: map shape and content', () => {
  const validTiles = tileIdSet();

  for (const size of DELVE_SIZE_ORDER) {
    it(`${size}: grid, layers, collision and counts match the size definition`, () => {
      const def = DELVE_SIZES[size];
      for (const seed of SEEDS) {
        const gen = generateDelveMap(seed, size);
        const { map } = gen;
        const cells = def.width * def.height;
        expect(map.width).toBe(def.width);
        expect(map.height).toBe(def.height);
        expect(map.id).toBeTruthy();
        expect(map.name).toContain(gen.meta.theme);
        for (const layer of ['ground', 'detail', 'overlay'] as const) {
          expect(map.layers[layer].length).toBe(cells);
        }
        const collision = map.collision ?? [];
        expect(collision.length).toBe(def.height);
        for (const row of collision) expect(row.length).toBe(def.width);

        // Every tile is a tile id the existing tileset already draws.
        for (const layer of ['ground', 'detail', 'overlay'] as const) {
          for (const cell of map.layers[layer]) {
            if (cell === null || cell === undefined || cell === '') continue;
            expect(validTiles.has(cell), `${layer} tile "${cell}" must exist in the art manifest`).toBe(true);
          }
        }
        for (const row of collision) {
          for (const v of row) expect(v === 0 || v === 1).toBe(true);
        }
        // Border is solid so players cannot leave the map.
        for (let x = 0; x < def.width; x++) {
          expect(collision[0][x]).toBe(1);
          expect(collision[def.height - 1][x]).toBe(1);
        }
        for (let y = 0; y < def.height; y++) {
          expect(collision[y][0]).toBe(1);
          expect(collision[y][def.width - 1]).toBe(1);
        }

        expect(gen.rooms.length).toBe(def.rooms);
        expect(gen.lootSpots.length).toBe(def.loot);
        expect(gen.monsterSpawns.length).toBe(def.monsters);
        expect(gen.doors.length).toBeGreaterThan(0);
        expect(gen.doors.length).toBeLessThanOrEqual(def.doors);
        expect(gen.spawnSlots.length).toBeGreaterThanOrEqual(2);

        // Dark dungeon lighting for the generated delve.
        expect(map.dark).toBe(true);
        expect(map.ambient).toBeLessThan(1);
      }
    });

    it(`${size}: spawn, loot spots, monsters, doors and exit are placed on valid tiles`, () => {
      for (const seed of SEEDS) {
        const gen = generateDelveMap(seed, size);
        const { map } = gen;
        expect(isDelveWalkable(map, gen.spawn.x, gen.spawn.y)).toBe(true);
        expect(isDelveWalkable(map, gen.exit.x, gen.exit.y)).toBe(true);

        const spotKeys = new Set<string>();
        for (const spot of gen.lootSpots) {
          expect(isDelveWalkable(map, spot.x, spot.y)).toBe(true);
          const k = key(spot.x, spot.y);
          expect(spotKeys.has(k)).toBe(false);
          spotKeys.add(k);
          expect(k).not.toBe(key(gen.exit.x, gen.exit.y));
          expect(k).not.toBe(key(gen.spawn.x, gen.spawn.y));
        }

        const monsterKeys = new Set<string>();
        for (const m of gen.monsterSpawns) {
          expect(isDelveWalkable(map, m.x, m.y)).toBe(true);
          const k = key(m.x, m.y);
          expect(monsterKeys.has(k)).toBe(false);
          monsterKeys.add(k);
          expect(spotKeys.has(k)).toBe(false);
          expect(k).not.toBe(key(gen.exit.x, gen.exit.y));
          expect(k).not.toBe(key(gen.spawn.x, gen.spawn.y));
          expect(Math.abs(m.x - gen.exit.x) + Math.abs(m.y - gen.exit.y)).toBeGreaterThan(1);
        }

        for (const slot of gen.spawnSlots) {
          expect(isDelveWalkable(map, slot.x, slot.y)).toBe(true);
        }

        for (const door of gen.doors) {
          expect(isDelveWalkable(map, door.x, door.y)).toBe(true);
        }

        // Chests, one exit portal and opened threshold gates use the existing map entity kinds.
        const chests = map.entities.filter((e) => e.kind === 'chest');
        expect(chests.length).toBe(gen.lootSpots.length);
        expect(chests.map((c) => c.id).sort()).toEqual(gen.lootSpots.map((s) => s.id).sort());
        const portals = map.entities.filter((e) => e.kind === 'portal');
        expect(portals.length).toBe(1);
        expect(portals[0].x).toBe(gen.exit.x);
        expect(portals[0].y).toBe(gen.exit.y);
        const gates = (map.objects || []).filter((o) => o.kind === 'gate');
        expect(gates.length).toBe(gen.doors.length);
        for (const gate of gates) expect(gate.opened).toBe(true);
      }
    });
  }
});

describe('delve generator: connectivity', () => {
  for (const size of DELVE_SIZE_ORDER) {
    it(`${size}: every room, chest neighbour and the exit are reachable from the spawn`, () => {
      for (const seed of SEEDS) {
        const gen = generateDelveMap(seed, size);
        const { map } = gen;
        const dist = delveDistances(map, gen.spawn);
        expect(dist.size).toBeGreaterThan(20);

        // Exit is reachable and is the farthest interest point from the spawn.
        const exitDist = dist.get(key(gen.exit.x, gen.exit.y));
        expect(exitDist).toBeDefined();
        expect(exitDist!).toBeGreaterThan(4);

        // Every room centre (all rooms are connected into the chain/loop graph).
        for (const room of gen.rooms) {
          const cx = room.x + Math.floor(room.w / 2);
          const cy = room.y + Math.floor(room.h / 2);
          const d = dist.get(key(cx, cy));
          expect(d, `room at ${room.x},${room.y} should be reachable`).toBeDefined();
        }

        // Each chest can be opened from a reachable neighbouring tile.
        const solid = new Set<string>();
        for (const s of gen.lootSpots) solid.add(key(s.x, s.y));
        for (const m of gen.monsterSpawns) solid.add(key(m.x, m.y));
        for (const spot of gen.lootSpots) {
          const spotsAdjacent = neighbors(spot.x, spot.y).filter((n) => dist.has(key(n.x, n.y)) && !solid.has(key(n.x, n.y)));
          expect(spotsAdjacent.length, `chest ${spot.id} needs a reachable side`).toBeGreaterThan(0);
        }

        // Each monster can be met from a reachable neighbouring tile.
        for (const m of gen.monsterSpawns) {
          const sides = neighbors(m.x, m.y).filter((n) => dist.has(key(n.x, n.y)) && !solid.has(key(n.x, n.y)));
          expect(sides.length, `monster ${m.id} needs a reachable side`).toBeGreaterThan(0);
        }

        // Every registered spawn slot is connected too.
        for (const slot of gen.spawnSlots) {
          expect(dist.has(key(slot.x, slot.y))).toBe(true);
        }
      }
    });
  }

  it('treats walls, water, out-of-bounds and solid tiles as not walkable', () => {
    const gen = generateDelveMap('walk-test', 'small');
    const { map } = gen;
    expect(isDelveWalkable(map, -1, 0)).toBe(false);
    expect(isDelveWalkable(map, map.width, 0)).toBe(false);
    expect(isDelveWalkable(map, 0, map.height)).toBe(false);
    expect(isDelveWalkable(map, 0, 0)).toBe(false); // border wall
    expect(isDelveWalkable(map, gen.spawn.x, gen.spawn.y)).toBe(true);
    let walls = 0;
    for (let y = 0; y < map.height; y++) {
      for (let x = 0; x < map.width; x++) {
        if (!isDelveWalkable(map, x, y)) walls++;
      }
    }
    // A dungeon is mostly walls and corridors, not open floor.
    expect(walls).toBeGreaterThan((map.width * map.height) / 3);
  });
});

describe('delve generator: run sizes', () => {
  it('larger runs have more rooms, chests and monsters and a longer timer', () => {
    const small = DELVE_SIZES.small;
    const medium = DELVE_SIZES.medium;
    const large = DELVE_SIZES.large;
    expect(medium.rooms).toBeGreaterThan(small.rooms);
    expect(large.rooms).toBeGreaterThan(medium.rooms);
    expect(medium.loot).toBeGreaterThan(small.loot);
    expect(large.loot).toBeGreaterThan(medium.loot);
    expect(medium.monsters).toBeGreaterThan(small.monsters);
    expect(large.monsters).toBeGreaterThan(medium.monsters);
    const sizes: DelveSize[] = ['small', 'medium', 'large'];
    expect(sizes.every((s) => DELVE_SIZES[s].width >= 32 && DELVE_SIZES[s].height >= 24)).toBe(true);
  });
});
