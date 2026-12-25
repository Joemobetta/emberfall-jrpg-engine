import { describe, expect, it } from 'vitest';
import {
  attemptMove,
  findWarpAt,
  getEffectiveEntities,
  getEffectiveObjects,
  isBlocked,
  objectRuntime,
  objectIsSolid,
  objectsAt,
  entitiesAt,
  entityIsSolid,
  opposite,
  tileSolidAt,
  warpPlayer,
} from '../../src/engine/maps';
import { interact } from '../../src/engine/field';
import { freshState, loadDb, putPlayer } from './helpers';

describe('map data and layers', () => {
  it('loads both maps with 3 tile layers, 1 collision grid and matching sizes', () => {
    const db = loadDb();
    expect(Object.keys(db.maps).sort()).toEqual(['dungeon', 'mosswood', 'reedmere', 'road', 'town', 'wilds']);
    for (const map of Object.values(db.maps)) {
      expect(map.layers.ground).toHaveLength(map.width * map.height);
      expect(map.layers.detail).toHaveLength(map.width * map.height);
      expect(map.layers.overlay).toHaveLength(map.width * map.height);
      expect(map.collision).toHaveLength(map.height);
      for (const row of map.collision!) expect(row).toHaveLength(map.width);
      // Detail and overlay actually carry content.
      expect(map.layers.detail.filter(Boolean).length).toBeGreaterThan(10);
      expect(map.layers.overlay.filter(Boolean).length).toBeGreaterThan(0);
      for (const tile of [...map.layers.ground, ...map.layers.detail, ...map.layers.overlay]) {
        if (tile) expect(db.manifest.tilesets[map.tileset].tiles[tile], `tile ${tile}`).toBeTruthy();
      }
      for (const obj of map.objects) {
        expect(obj.x).toBeGreaterThanOrEqual(0); expect(obj.y).toBeGreaterThanOrEqual(0);
        expect(obj.x).toBeLessThan(map.width); expect(obj.y).toBeLessThan(map.height);
      }
      for (const ent of map.entities) {
        expect(ent.x).toBeGreaterThanOrEqual(0); expect(ent.y).toBeGreaterThanOrEqual(0);
        expect(ent.x).toBeLessThan(map.width); expect(ent.y).toBeLessThan(map.height);
      }
    }
  });

  it('has the required demo cast, town NPCs, puzzles, boss room and save points', () => {
    const db = loadDb();
    const town = db.maps.town;
    const dungeon = db.maps.dungeon;
    const npcs = getEffectiveEntities(freshState(db), town).filter((e) => e.kind === 'npc');
    expect(npcs.map((n) => n.npcId).sort()).toEqual(['bram', 'maren', 'tilda']);
    expect(town.entities.filter((e) => e.kind === 'sign' || e.kind === 'door').length).toBeGreaterThanOrEqual(4);
    expect(dungeon.entities.some((e) => e.kind === 'savepoint')).toBe(true);
    expect(dungeon.entities.some((e) => e.kind === 'chest' && e.spiritId === 'cinderling')).toBe(true);
    expect(dungeon.entities.some((e) => e.kind === 'chest' && e.toolId === 'longbow')).toBe(true);
    expect(dungeon.objects.some((o) => o.kind === 'block')).toBe(true);
    expect(dungeon.objects.some((o) => o.kind === 'floor_switch')).toBe(true);
    expect(dungeon.objects.some((o) => o.kind === 'crystal_switch')).toBe(true);
    expect(dungeon.objects.filter((o) => o.kind === 'torch')).toHaveLength(2);
    expect(dungeon.objects.some((o) => o.kind === 'gate' && o.keyId === 'belfry_key')).toBe(true);
    const trigger = dungeon.entities.find((e) => e.id === 'trigger_bellringer')!;
    expect(trigger.sceneId).toBe('bellringer_fight');
    expect(db.story.scenes.find((s) => s.id === 'bellringer_fight')).toBeTruthy();
    expect(db.encounters.find((e) => e.id === 'bellringer')?.isBoss).toBe(true);
  });

  it('keeps spawn points, warp destinations, chest approach tiles and NPC tiles sensible', () => {
    const db = loadDb();
    const state = freshState(db);
    for (const map of Object.values(db.maps)) {
      expect(isBlocked(db, state, map, map.spawn.x, map.spawn.y), `${map.id} spawn`).toBe(false);
    }
    // Warp origins are walkable and destinations are walkable once the party is there.
    for (const map of Object.values(db.maps)) {
      for (const warp of map.warps) {
        for (let yy = warp.y; yy < warp.y + (warp.h || 1); yy++) {
          for (let xx = warp.x; xx < warp.x + (warp.w || 1); xx++) {
            expect(isBlocked(db, state, map, xx, yy), `${map.id} warp origin ${xx},${yy}`).toBe(false);
          }
        }
        const dest = db.maps[warp.toMap];
        expect(dest, `warp target map ${warp.toMap}`).toBeTruthy();
        putPlayer(state, dest.id, warp.toX, warp.toY, warp.toDir || 'down');
        expect(isBlocked(db, state, dest, warp.toX, warp.toY), `${dest.id} warp destination`).toBe(false);
      }
    }
  });
});

describe('collision', () => {
  it('blocks trees, walls, water, solid objects and solid entities, but not paths', () => {
    const db = loadDb();
    const state = freshState(db);
    const town = db.maps.town;
    const dungeon = db.maps.dungeon;
    expect(tileSolidAt(db.manifest, town, 0, 0)).toBe(true);
    expect(isBlocked(db, state, town, 0, 0)).toBe(true); // border tree
    expect(isBlocked(db, state, town, -1, 5)).toBe(true); // out of bounds
    expect(isBlocked(db, state, town, 30, 5)).toBe(true);
    expect(isBlocked(db, state, town, 14, 15)).toBe(false); // plaza
    expect(isBlocked(db, state, town, 14, 12)).toBe(true); // Elder Maren
    expect(isBlocked(db, state, town, 17, 12)).toBe(true); // waystone
    expect(isBlocked(db, state, town, 16, 18)).toBe(true); // sign
    expect(isBlocked(db, state, town, 6, 7)).toBe(true); // shop door
    expect(isBlocked(db, state, town, 4, 17)).toBe(true); // pond water
    expect(isBlocked(db, state, dungeon, 0, 0)).toBe(true); // dungeon wall ground tile
    expect(isBlocked(db, state, dungeon, 17, 26)).toBe(false); // entrance floor
    expect(isBlocked(db, state, dungeon, 29, 15)).toBe(true); // canal water
    expect(isBlocked(db, state, dungeon, 26, 12)).toBe(true); // crystal switch object
    expect(isBlocked(db, state, dungeon, 17, 14)).toBe(true); // locked belfry gate
    expect(isBlocked(db, state, dungeon, 4, 16)).toBe(false); // open floor next to block
    expect(isBlocked(db, state, dungeon, 4, 17)).toBe(true); // stone block
  });

  it('respects painted collision overrides', () => {
    const db = loadDb();
    const state = freshState(db);
    const town = structuredClone(db.maps.town);
    expect(isBlocked(db, state, town, 14, 15)).toBe(false);
    town.collision![15][14] = 1;
    expect(isBlocked(db, state, town, 14, 15)).toBe(true);
  });
});

describe('warps', () => {
  it('finds step warps and moves the party between maps', () => {
    const db = loadDb();
    const state = freshState(db);
    const town = db.maps.town;
    const dungeon = db.maps.dungeon;
    expect(findWarpAt(town, 25, 0)).toBeNull();
    expect(findWarpAt(town, 26, 0)).toMatchObject({ toMap: 'dungeon', toX: 17, toY: 26, toDir: 'up' });
    expect(findWarpAt(town, 27, 0)).toMatchObject({ toMap: 'dungeon' });
    const w1 = findWarpAt(town, 27, 0)!;
    warpPlayer(db, state, w1.toMap, w1.toX, w1.toY, w1.toDir);
    expect(state).toMatchObject({ mapId: 'dungeon', x: 17, y: 26, direction: 'up' });
    expect(state.visitedMaps.dungeon).toBe(true);

    expect(findWarpAt(dungeon, 17, 27)).toMatchObject({ toMap: 'town', toX: 26, toY: 1, toDir: 'down' });
    expect(findWarpAt(dungeon, 18, 27)).toMatchObject({ toMap: 'town' });
    expect(findWarpAt(dungeon, 19, 27)).toBeNull();
    const w2 = findWarpAt(dungeon, 18, 27)!;
    warpPlayer(db, state, w2.toMap, w2.toX, w2.toY, w2.toDir);
    expect(state).toMatchObject({ mapId: 'town', x: 26, y: 1, direction: 'down' });
    expect(() => warpPlayer(db, state, 'nowhere', 0, 0)).toThrow();
  });
});

describe('grid movement and pushing', () => {
  it('walks on open tiles, turns toward walls without moving, and pushes one block per step', () => {
    const db = loadDb();
    const state = freshState(db);
    const town = db.maps.town;
    const dungeon = db.maps.dungeon;

    // Normal move
    expect(attemptMove(db, state, town, 'left')).toMatchObject({ moved: true, turned: true });
    expect(state).toMatchObject({ x: 13, y: 15, direction: 'left' });
    expect(attemptMove(db, state, town, 'right').moved).toBe(true);
    expect(state).toMatchObject({ x: 14, y: 15 });

    // Wall bump
    putPlayer(state, 'town', 13, 6, 'up');
    const bump = attemptMove(db, state, town, 'up');
    expect(bump.moved).toBe(false);
    expect(state).toMatchObject({ x: 13, y: 6, direction: 'up' });

    // Push a block down one tile.
    putPlayer(state, 'dungeon', 4, 16, 'down');
    const push = attemptMove(db, state, dungeon, 'down');
    expect(push.moved).toBe(true);
    expect(push.pushedBlockId).toBe('block_vault');
    expect(state).toMatchObject({ x: 4, y: 17 });
    expect(objectRuntime(state, 'dungeon', 'block_vault')).toMatchObject({ x: 4, y: 18 });
    expect(objectRuntime(state, 'dungeon', 'gate_vault').opened).toBeFalsy();
    const effective = getEffectiveObjects(state, dungeon).find((o) => o.id === 'block_vault')!;
    expect(effective).toMatchObject({ x: 4, y: 18 });

    // A closed gate directly below the block blocks the push (the block cannot slide into a solid object).
    const sealed = freshState(db);
    putPlayer(sealed, 'dungeon', 4, 16, 'down');
    const gateMap = structuredClone(dungeon);
    const gateObj = gateMap.objects.find((o) => o.id === 'gate_vault')!;
    gateObj.x = 4; gateObj.y = 18;
    sealed.objects['dungeon:gate_vault'] = { opened: false };
    const sealedResult = attemptMove(db, sealed, gateMap, 'down');
    expect(sealedResult.moved).toBe(false);
    expect(objectRuntime(sealed, 'dungeon', 'block_vault')).toEqual({});
    expect(sealed).toMatchObject({ x: 4, y: 16 });

    // A real wall bump in the Vault of Stone.
    const tight = freshState(db);
    putPlayer(tight, 'dungeon', 2, 14, 'left');
    expect(attemptMove(db, tight, dungeon, 'left').moved).toBe(false);
    expect(tight).toMatchObject({ x: 2, y: 14, direction: 'left' });
  });
});


describe('NPC placement on the maps', () => {
  const delta: Record<string, { dx: number; dy: number }> = {
    down: { dx: 0, dy: 1 }, up: { dx: 0, dy: -1 }, left: { dx: -1, dy: 0 }, right: { dx: 1, dy: 0 },
  };

  it('places every NPC record on its home map, on a free tile with a walkable front tile, and talking works', () => {
    const db = loadDb();
    const state = freshState(db);
    const placed = new Set<string>();
    for (const map of Object.values(db.maps)) {
      for (const ent of map.entities.filter((e) => e.kind === 'npc')) {
        expect(ent.npcId, `${map.id}/${ent.id}`).toBeTruthy();
        placed.add(ent.npcId!);
      }
    }
    for (const npc of db.npcs) {
      expect(placed.has(npc.id), `${npc.id} is on a map`).toBe(true);
      const map = db.maps[npc.home.mapId];
      expect(map, `${npc.id} home map`).toBeTruthy();
      const ent = map.entities.find((e) => e.kind === 'npc' && e.npcId === npc.id)!;
      expect(ent, `${npc.id} map entity`).toBeTruthy();
      expect([ent.x, ent.y], `${npc.id} position`).toEqual([npc.home.x, npc.home.y]);
      expect(ent.facing, `${npc.id} facing`).toBe(npc.home.facing);
      expect(ent.sprite, `${npc.id} sprite`).toBe(npc.sprite);
      // The NPC tile is free ground with no solid prop; the NPC itself blocks walking through.
      expect(tileSolidAt(db.manifest, map, ent.x, ent.y), `${npc.id} tile solid`).toBe(false);
      expect(entitiesAt(state, map, ent.x, ent.y).some(entityIsSolid), `${npc.id} entity solid`).toBe(true);
      expect(objectsAt(state, map, ent.x, ent.y).some(objectIsSolid), `${npc.id} solid object`).toBe(false);
      // The facing tile in front is free for the player, and walking up + interacting opens the NPC's dialogue.
      const d = delta[ent.facing as keyof typeof delta];
      expect(d, `${npc.id} facing direction`).toBeTruthy();
      const fx = ent.x + d.dx;
      const fy = ent.y + d.dy;
      expect(fx, `${npc.id} front x`).toBeGreaterThanOrEqual(0);
      expect(fy, `${npc.id} front y`).toBeGreaterThanOrEqual(0);
      expect(fx, `${npc.id} front x`).toBeLessThan(map.width);
      expect(fy, `${npc.id} front y`).toBeLessThan(map.height);
      expect(isBlocked(db, state, map, fx, fy), `${npc.id} front tile blocked`).toBe(false);
      putPlayer(state, map.id, fx, fy, opposite(ent.facing as any));
      const res = interact(db, state, map);
      expect(res.type, `${npc.id} interact`).toBe('dialogue');
      expect(res.entityId, `${npc.id} dialogue entity`).toBe(ent.id);
      expect(res.dialogueId, `${npc.id} dialogue id`).toBeTruthy();
      // Every NPC sprite has a 4+ frame walk row; Reedmere's kept 32x48 sheets also have idle/talk columns.
      const def = db.manifest.sprites[npc.sprite];
      expect(def, `${npc.id} sprite def`).toBeTruthy();
      expect(def.columns, `${npc.id} columns`).toBeGreaterThanOrEqual(4);
      expect(def.rows, `${npc.id} rows`).toBe(4);
      if (['hesper', 'orrin', 'maud', 'fen'].includes(npc.id)) {
        expect(def.columns, `${npc.id} columns`).toBe(10);
        expect(def.idleColumns?.length, `${npc.id} idle columns`).toBeGreaterThan(0);
        expect(def.talkColumns?.length, `${npc.id} talk columns`).toBeGreaterThan(0);
      }
    }
  });

  it('keeps every schedule tile in bounds, free of solid tiles and with a free tile in front', () => {
    const db = loadDb();
    const state = freshState(db);
    for (const npc of db.npcs) {
      for (const row of npc.schedule || []) {
        const map = db.maps[row.mapId];
        expect(map, `${npc.id} schedule map ${row.mapId}`).toBeTruthy();
        expect(row.x).toBeGreaterThanOrEqual(0); expect(row.x).toBeLessThan(map.width);
        expect(row.y).toBeGreaterThanOrEqual(0); expect(row.y).toBeLessThan(map.height);
        expect(tileSolidAt(db.manifest, map, row.x, row.y), `${npc.id} schedule tile`).toBe(false);
        const d = delta[row.facing || 'down'];
        const fx = row.x + d.dx, fy = row.y + d.dy;
        expect(fx).toBeGreaterThanOrEqual(0); expect(fy).toBeGreaterThanOrEqual(0);
        expect(fx).toBeLessThan(map.width); expect(fy).toBeLessThan(map.height);
        expect(tileSolidAt(db.manifest, map, fx, fy), `${npc.id} schedule front tile`).toBe(false);
      }
    }
  });
});
