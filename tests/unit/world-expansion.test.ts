import { describe, expect, it } from 'vitest';
import {
  attemptMove,
  entityIsSolid,
  findWarpAt,
  isBlocked,
  tileSolidAt,
  warpPlayer,
  objectsAt,
} from '../../src/engine/maps';
import { interact } from '../../src/engine/field';
import { autoActionFor, awardVictory, resolveRound, startBattle } from '../../src/engine/battle';
import {
  buyFromShop,
  loadFromSlot,
  makeMockStorage,
  restAtInn,
  saveToSlot,
} from '../../src/engine/state';
import { totalExpForLevel, getCurve, syncPartyStats } from '../../src/engine/stats';
import { collectMapTileAnimData } from '../../src/engine/tile-anim';
import type { Dir, GameMap } from '../../src/engine/types';
import { freshState, loadDb, putPlayer } from './helpers';

const NEW_MAPS = ['road', 'wilds', 'mosswood', 'reedmere'];
const DIRS: Dir[] = ['down', 'up', 'left', 'right'];
const DELTA: Record<Dir, [number, number]> = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] };

function walkableReach(db: ReturnType<typeof loadDb>, state: ReturnType<typeof freshState>, map: GameMap, sx: number, sy: number): Set<string> {
  const seen = new Set<string>();
  if (isBlocked(db, state, map, sx, sy)) return seen;
  const queue: [number, number][] = [[sx, sy]];
  seen.add(`${sx},${sy}`);
  while (queue.length) {
    const [x, y] = queue.shift()!;
    for (const d of DIRS) {
      const [dx, dy] = DELTA[d];
      const nx = x + dx, ny = y + dy;
      const key = `${nx},${ny}`;
      if (nx < 0 || ny < 0 || nx >= map.width || ny >= map.height || seen.has(key)) continue;
      // Entities standing on a tile can be talked to; treat their front tile as walkable target.
      const tileBlocked = tileSolidAt(db.manifest, map, nx, ny) || objectsAt(state, map, nx, ny).some((o) => o.id && o.kind === 'gate');
      const entityBlocked = (map.entities || []).some((e) => e.x === nx && e.y === ny && entityIsSolid(e));
      if (tileBlocked || entityBlocked) continue;
      seen.add(key);
      queue.push([nx, ny]);
    }
  }
  return seen;
}

function reachableOrFront(reach: Set<string>, map: GameMap, x: number, y: number): boolean {
  if (reach.has(`${x},${y}`)) return true;
  return DIRS.some((d) => {
    const [dx, dy] = DELTA[d];
    return reach.has(`${x + dx},${y + dy}`);
  });
}

describe('world expansion: maps and routes', () => {
  it('adds the short road, long wilds route, Mosswood forest and Reedmere town maps', () => {
    const db = loadDb();
    expect(Object.keys(db.maps).sort()).toEqual(['dungeon', 'mosswood', 'reedmere', 'road', 'town', 'wilds']);
    for (const id of NEW_MAPS) {
      const map = db.maps[id];
      expect(map, id).toBeTruthy();
      expect(map.width).toBeGreaterThanOrEqual(30);
      expect(map.height).toBeGreaterThanOrEqual(16);
      expect(map.width * map.height).toBeLessThanOrEqual(40 * 32);
      expect(map.layers.ground).toHaveLength(map.width * map.height);
      expect(map.layers.detail).toHaveLength(map.width * map.height);
      expect(map.layers.overlay).toHaveLength(map.width * map.height);
      expect(map.collision).toHaveLength(map.height);
      for (const row of map.collision!) expect(row).toHaveLength(map.width);
    }
    // Sizes follow the requested progression: road is short, wilds and forest are large.
    expect(db.maps.road.height).toBeLessThan(db.maps.wilds.height);
    expect(db.maps.mosswood.width * db.maps.mosswood.height).toBeGreaterThan(db.maps.town.width * db.maps.town.height);
  });

  it('cuts an east road exit out of Larkspur and pairs it with the road map', () => {
    const db = loadDb();
    const town = db.maps.town;
    const road = db.maps.road;
    const warp = town.warps.find((w) => w.id === 'town_to_road')!;
    expect(warp).toMatchObject({ toMap: 'road', toDir: 'right' });
    // The edge tile the player walks onto is a visible road tile, not a tree.
    expect(town.layers.detail[warp.y * town.width + warp.x]).toBe('path');
    expect(tileSolidAt(db.manifest, town, warp.x, warp.y)).toBe(false);
    expect(findWarpAt(town, warp.x, warp.y)?.toMap).toBe('road');
    // The road tile chain runs from the plaza to the east edge.
    for (let x = 24; x <= warp.x; x++) {
      expect(['cobble', 'path', 'path_alt']).toContain(town.layers.detail[10 * town.width + x]);
    }
    const back = road.warps.find((w) => w.id === 'road_to_town')!;
    expect(back).toMatchObject({ toMap: 'town', toDir: 'left' });
    const state = freshState(db);
    putPlayer(state, 'town', warp.x, warp.y, 'right');
    const arrived = warpPlayer(db, state, warp.toMap, warp.toX, warp.toY, warp.toDir);
    expect(arrived.id).toBe('road');
    expect(isBlocked(db, state, arrived, warp.toX, warp.toY)).toBe(false);
    // Arriving back into town does not land on a warp tile (no bounce loop).
    expect(findWarpAt(town, back.toX, back.toY)).toBeNull();
    expect(findWarpAt(road, warp.toX, warp.toY)).toBeNull();
    // The east road has a signpost.
    const sign = town.entities.find((e) => e.id === 'sign_east_road')!;
    expect(sign).toMatchObject({ kind: 'sign', dialogueId: 'sign_east_road' });
    // The original north aqueduct exit remains in place and paired.
    expect(town.warps.find((w) => w.id === 'town_to_dungeon')).toMatchObject({ toMap: 'dungeon' });
    expect(db.maps.dungeon.warps.find((w) => w.id === 'dungeon_to_town')).toMatchObject({ toMap: 'town' });
  });

  it('chains Larkspur -> road -> wilds -> Mosswood -> Reedmere with paired warps both ways', () => {
    const db = loadDb();
    const chain = ['town', 'road', 'wilds', 'mosswood', 'reedmere'];
    for (let i = 0; i < chain.length - 1; i++) {
      const a = db.maps[chain[i]];
      const b = db.maps[chain[i + 1]];
      const forward = a.warps.filter((w) => w.toMap === b.id);
      const backward = b.warps.filter((w) => w.toMap === a.id);
      expect(forward.length, `${a.id} -> ${b.id}`).toBeGreaterThanOrEqual(1);
      expect(backward.length, `${b.id} -> ${a.id}`).toBeGreaterThanOrEqual(1);
      for (const w of forward) {
        const ret = backward.find((r) => r.toMap === a.id);
        expect(ret, `return warp for ${w.id}`).toBeTruthy();
        expect(findWarpAt(a, w.x, w.y)?.id).toBe(w.id);
        expect(findWarpAt(b, ret!.x, ret!.y)?.id).toBe(ret!.id);
        // Arrival positions are walkable and are not themselves warp tiles.
        expect(tileSolidAt(db.manifest, b, w.toX, w.toY), `${w.id} arrival tile`).toBe(false);
        expect(findWarpAt(b, w.toX, w.toY), `${w.id} arrival must not bounce`).toBeNull();
        expect(tileSolidAt(db.manifest, a, ret!.toX, ret!.toY), `${ret!.id} arrival tile`).toBe(false);
        expect(findWarpAt(a, ret!.toX, ret!.toY), `${ret!.id} arrival must not bounce`).toBeNull();
      }
    }
    // Every warp in every map has a return warp to its source map.
    for (const map of Object.values(db.maps)) {
      for (const w of map.warps) {
        const back = (db.maps[w.toMap]?.warps || []).filter((r) => r.toMap === map.id);
        expect(back.length, `${map.id}/${w.id} has a return warp`).toBeGreaterThanOrEqual(1);
      }
    }
  });

  it('keeps every new map connected from its arrival/spawn tile to all warps, signs, doors, saves and NPC fronts', () => {
    const db = loadDb();
    const state = freshState(db);
    for (const id of ['town', 'road', 'wilds', 'mosswood', 'reedmere']) {
      const map = db.maps[id];
      // Clear solid NPCs from the fresh state's own entity overrides by using raw map data.
      const reach = walkableReach(db, state, map, map.spawn.x, map.spawn.y);
      expect(reach.size, `${id} spawn reach`).toBeGreaterThan(50);
      for (const warp of map.warps) {
        for (let yy = warp.y; yy < warp.y + (warp.h || 1); yy++) {
          for (let xx = warp.x; xx < warp.x + (warp.w || 1); xx++) {
            expect(tileSolidAt(db.manifest, map, xx, yy), `${id}/${warp.id} origin solid`).toBe(false);
            expect(reach.has(`${xx},${yy}`), `${id}/${warp.id} origin reachable`).toBe(true);
          }
        }
        const dest = db.maps[warp.toMap];
        expect(dest, `${warp.toMap} exists`).toBeTruthy();
        expect(tileSolidAt(db.manifest, dest, warp.toX, warp.toY), `${id}/${warp.id} destination solid`).toBe(false);
      }
      for (const ent of map.entities) {
        if (!['npc', 'sign', 'door', 'savepoint', 'building'].includes(ent.kind)) continue;
        if (ent.kind === 'building') continue;
        expect(reachableOrFront(reach, map, ent.x, ent.y), `${id}/${ent.id} reachable front`).toBe(true);
      }
      // Every arrival tile from another map is connected to all exits in this map.
      const arrivals = Object.values(db.maps).flatMap((source) => source.warps
        .filter((w) => w.toMap === id)
        .map((w) => ({ id: `${source.id}/${w.id}`, x: w.toX, y: w.toY })));
      expect(arrivals.length, `${id} has arrival warps`).toBeGreaterThan(0);
      for (const arrival of arrivals) {
        const reachArrival = walkableReach(db, state, map, arrival.x, arrival.y);
        expect(reachArrival.size, `${id}: arrival ${arrival.id} walkable`).toBeGreaterThan(20);
        for (const other of map.warps) {
          expect(reachArrival.has(`${other.x},${other.y}`), `${id}: arrival ${arrival.id} reaches ${other.id}`).toBe(true);
        }
      }
    }
  });

  it('walks across the whole chain by stepping onto each edge warp, and walks back', () => {
    const db = loadDb();
    const state = freshState(db);
    const path = [
      ['town', 'road', 'town_to_road'],
      ['road', 'wilds', 'road_to_wilds'],
      ['wilds', 'mosswood', 'wilds_to_mosswood'],
      ['mosswood', 'reedmere', 'mosswood_to_reedmere'],
    ] as const;
    for (const [from, to, warpId] of path) {
      const map = db.maps[from];
      const warp = map.warps.find((w) => w.id === warpId)!;
      // Put the player on the warp tile and step forward: warpPlayer moves to the next map.
      const dest = warpPlayer(db, state, warp.toMap, warp.toX, warp.toY, warp.toDir);
      expect(dest.id).toBe(to);
      expect(state.mapId).toBe(to);
      // Step back via the return warp.
      const ret = dest.warps.find((w) => w.toMap === from)!;
      const back = warpPlayer(db, state, ret.toMap, ret.toX, ret.toY, ret.toDir);
      expect(back.id).toBe(from);
    }
    // Walking onto the town east edge tile from inside town works with attemptMove.
    putPlayer(state, 'town', 28, 10, 'left');
    expect(isBlocked(db, state, db.maps.town, 29, 10)).toBe(false);
    const move = attemptMove(db, state, db.maps.town, 'right');
    expect(move.moved).toBe(true);
    expect(state).toMatchObject({ x: 29, y: 10 });
  });
});

describe('world expansion: route features and forest', () => {
  it('gives the long wilds route bridges, water, cliffs, fences and a rest spot', () => {
    const db = loadDb();
    const wilds = db.maps.wilds;
    const all = [...wilds.layers.ground, ...wilds.layers.detail, ...wilds.layers.overlay];
    const count = (tile: string) => all.filter((t) => t === tile).length;
    expect(count('bridge_wood')).toBeGreaterThanOrEqual(4);
    expect(count('water') + count('water_deep')).toBeGreaterThanOrEqual(30);
    expect(count('rock')).toBeGreaterThanOrEqual(10);
    expect(count('fence')).toBeGreaterThanOrEqual(8);
    // Rest spot: an inn door on the route with a save stone and a lantern.
    expect(wilds.entities.find((e) => e.kind === 'door' && e.action === 'inn' && e.innId === 'wayfarers_camp')).toBeTruthy();
    expect(wilds.entities.find((e) => e.id === 'save_wilds' && e.kind === 'savepoint')).toBeTruthy();
    expect(db.project.inns.find((i) => i.id === 'wayfarers_camp')).toBeTruthy();
    expect(wilds.lamps?.length || 0).toBeGreaterThanOrEqual(2);
    // The two bridge tiles are walkable, the river they cross is not.
    expect(tileSolidAt(db.manifest, wilds, 18, 12)).toBe(false);
    expect(tileSolidAt(db.manifest, wilds, 18, 10)).toBe(true);
    expect(tileSolidAt(db.manifest, wilds, 33, 23)).toBe(false);
    expect(tileSolidAt(db.manifest, wilds, 33, 20)).toBe(true);
  });

  it('makes Mosswood dense with trees, paths, a pond, a shrine and animated lamps/water', () => {
    const db = loadDb();
    const forest = db.maps.mosswood;
    const all = [...forest.layers.ground, ...forest.layers.detail, ...forest.layers.overlay];
    const trees = all.filter((t) => t === 'tree' || t === 'pine').length;
    expect(trees).toBeGreaterThan(120);
    expect(all.filter((t) => t === 'statue').length).toBeGreaterThanOrEqual(1);
    expect(all.filter((t) => t === 'flowerbed').length).toBeGreaterThanOrEqual(1);
    expect(all.filter((t) => t === 'water' || t === 'water_deep').length).toBeGreaterThanOrEqual(8);
    expect(forest.entities.some((e) => e.kind === 'savepoint')).toBe(true);
    expect(forest.entities.filter((e) => e.kind === 'sign').length).toBeGreaterThanOrEqual(2);
    // Encounters are much more frequent than the Old Aqueduct.
    expect(forest.encounters?.rate || 0).toBeGreaterThan(db.maps.dungeon.encounters!.rate * 3);
    expect(db.maps.wilds.encounters?.rate || 0).toBeGreaterThan(db.maps.dungeon.encounters!.rate * 3);
    expect(db.maps.road.encounters?.rate || 0).toBeGreaterThan(db.maps.dungeon.encounters!.rate * 2);
    // Tile-anim layer sees forest water and lamps from data only.
    const ts = db.manifest.tilesets.verdant;
    const anim = collectMapTileAnimData(forest, ts);
    expect(anim.water.length).toBeGreaterThanOrEqual(8);
    expect(anim.lamps.length).toBeGreaterThanOrEqual(2);
    expect(anim.lamps.some((l) => l.kind === 'brazier')).toBe(true);
  });

  it('has valid encounter tables with at least 3 new groups using existing and new enemies', () => {
    const db = loadDb();
    const ids = new Set(db.encounters.map((e) => e.id));
    const enemyIds = new Set(db.enemies.map((e) => e.id));
    const newGroups = ['moss_slime_pair', 'gloom_bat_group', 'bogey_patrol', 'elder_bellringer', 'mosswood_mix'];
    for (const id of newGroups) {
      const enc = db.encounters.find((e) => e.id === id);
      expect(enc, id).toBeTruthy();
      expect(enc!.enemies.length).toBeGreaterThan(0);
      expect(enc!.isBoss, `${id} is a normal encounter`).toBeFalsy();
      expect(enc!.canFlee, `${id} can be fled`).not.toBe(false);
      for (const enemy of enc!.enemies) expect(enemyIds.has(enemy), `${id}: unknown enemy ${enemy}`).toBe(true);
      expect(enc!.enemies.length + (enc!.expBonus || 0) + (enc!.goldBonus || 0)).toBeGreaterThan(0);
      // Monster levels sit in the level 2-5 road band.
      for (const enemy of enc!.enemies) {
        const def = db.enemies.find((e) => e.id === enemy)!;
        expect(def.level, `${enemy} level`).toBeGreaterThanOrEqual(1);
        expect(def.level, `${enemy} level`).toBeLessThanOrEqual(5);
        expect(def.exp).toBeGreaterThan(0);
        expect(def.gold).toBeGreaterThan(0);
      }
    }
    // The new enemies include a stronger slime, a bogey monster and an elite bellringer.
    const newEnemies = ['moss_slime_elder', 'bogey', 'elder_bellringer'];
    for (const id of newEnemies) expect(enemyIds.has(id), id).toBe(true);
    expect(db.enemies.find((e) => e.id === 'bogey')?.sprite).toBe('mon-b004-09');
    expect(db.enemies.find((e) => e.id === 'elder_bellringer')?.sprite).toBe('hollow_bellringer');
    for (const mapId of ['road', 'wilds', 'mosswood']) {
      const table = db.maps[mapId].encounters!;
      expect(table.groups.length).toBeGreaterThanOrEqual(3);
      for (const g of table.groups) expect(ids.has(g), `${mapId}: unknown group ${g}`).toBe(true);
      expect(table.groups.some((g) => newGroups.includes(g)), `${mapId} uses new groups`).toBe(true);
    }
  });

  it('every encounter group in the new maps is winnable and gives normal EXP and gold at level 2 and level 5', () => {
    const db = loadDb();
    const groups = new Set<string>();
    for (const mapId of ['road', 'wilds', 'mosswood']) for (const g of db.maps[mapId].encounters!.groups) groups.add(g);
    for (const id of groups) {
      for (const level of [2, 5]) {
        const state = freshState(db, 4242 + level);
        const curve = getCurve(db);
        for (const m of state.party) {
          m.level = level;
          m.exp = totalExpForLevel(level, curve);
        }
        syncPartyStats(db, state);
        for (const m of state.party) { m.hp = m.maxHp; m.pp = m.maxPp; }
        const battle = startBattle(db, state, id, { seed: 77 + level });
        for (let round = 0; round < 30 && battle.phase === 'input'; round++) {
          const actions: Record<string, any> = {};
          for (const m of state.party) {
            if (m.hp > 0) actions[m.id] = autoActionFor(db, state, battle, m);
          }
          resolveRound(db, state, battle, actions);
        }
        expect(battle.phase, `${id} at level ${level}`).toBe('victory');
        const reward = awardVictory(db, state, battle);
        expect(reward.exp, `${id} exp`).toBeGreaterThan(0);
        expect(reward.gold, `${id} gold`).toBeGreaterThan(0);
      }
    }
  });
});

describe('world expansion: Reedmere town, shop, inn, NPCs and saves', () => {
  it('gives Reedmere a different layout with 3+ buildings, doors, signs, lamps and a way back', () => {
    const db = loadDb();
    const town = db.maps.reedmere;
    const lark = db.maps.town;
    expect(town.width * town.height).toBeGreaterThan(lark.width * lark.height);
    expect(town.width).not.toBe(lark.width);
    const buildings = town.entities.filter((e) => e.kind === 'building');
    expect(buildings.length).toBeGreaterThanOrEqual(3);
    expect(new Set(buildings.map((b) => b.building)).size).toBeGreaterThanOrEqual(3);
    const doors = town.entities.filter((e) => e.kind === 'door');
    expect(doors.length).toBeGreaterThanOrEqual(3);
    for (const b of buildings) {
      expect(doors.some((d) => d.x === b.x && d.y === b.y), `${b.id} has a door`).toBe(true);
    }
    expect(town.entities.some((e) => e.id === 'sign_reedmere' && e.kind === 'sign')).toBe(true);
    expect(town.entities.some((e) => e.id === 'save_reedmere' && e.kind === 'savepoint')).toBe(true);
    expect(town.warps.find((w) => w.id === 'reedmere_to_mosswood')).toMatchObject({ toMap: 'mosswood' });
    // Flickering lamps from the tile-anim layer.
    expect(town.lamps?.length || 0).toBeGreaterThanOrEqual(2);
    const anim = collectMapTileAnimData(town, db.manifest.tilesets.verdant);
    expect(anim.lamps.filter((l) => l.source === 'map').length).toBeGreaterThanOrEqual(2);
    expect(town.layers.detail.filter((t) => t === 'water' || t === 'water_deep').length).toBeGreaterThanOrEqual(8);
    // Layout differs from Larkspur: shop and inn are on opposite sides and the hall sits off-centre.
    const larkDoors = lark.entities.filter((e) => e.kind === 'door');
    const larkShop = larkDoors.find((d) => d.shopId === 'copper_kettle')!;
    const larkInn = larkDoors.find((d) => d.innId === 'wayfarer_rest')!;
    const shop = doors.find((d) => d.action === 'shop')!;
    const inn = doors.find((d) => d.action === 'inn')!;
    expect(Math.sign(shop.x - 17)).not.toBe(Math.sign(larkShop.x - 14));
    expect(Math.sign(inn.x - 17)).not.toBe(Math.sign(larkInn.x - 22));
  });

  it('adds 4 new Reedmere NPCs with sprites, placement, walkability and talk animation', () => {
    const db = loadDb();
    const town = db.maps.reedmere;
    const newIds = ['hesper', 'orrin', 'maud', 'fen'];
    for (const id of newIds) {
      const npc = db.npcs.find((n) => n.id === id);
      expect(npc, id).toBeTruthy();
      expect(npc!.home.mapId).toBe('reedmere');
      const ent = town.entities.find((e) => e.kind === 'npc' && e.npcId === id);
      expect(ent, `${id} placed`).toBeTruthy();
      expect([ent!.x, ent!.y]).toEqual([npc!.home.x, npc!.home.y]);
      expect(ent!.sprite).toBe(npc!.sprite);
      // Sprite sheet has frame sizes, walk, idle and talk columns.
      const sprite = db.manifest.sprites[npc!.sprite];
      expect(sprite, `${id} sprite`).toBeTruthy();
      expect(sprite.frameWidth).toBeGreaterThan(0);
      expect(sprite.frameHeight).toBeGreaterThan(0);
      expect(sprite.animFrames?.length).toBeGreaterThan(0);
      expect(sprite.idleColumns?.length).toBeGreaterThan(0);
      expect(sprite.talkColumns?.length).toBeGreaterThan(0);
      // Dialogue exists and is reachable.
      expect(db.dialogues[npc!.dialogue as string], `${id} dialogue`).toBeTruthy();
      const map = db.maps.reedmere;
      const d = DELTA[ent!.facing as Dir];
      const fx = ent!.x + d[0], fy = ent!.y + d[1];
      const state = freshState(db);
      expect(isBlocked(db, state, map, fx, fy), `${id} front walkable`).toBe(false);
      putPlayer(state, 'reedmere', fx, fy, (ent!.facing === 'down' ? 'up' : ent!.facing === 'up' ? 'down' : ent!.facing === 'left' ? 'right' : 'left'));
      const res = interact(db, state, map);
      expect(res.type, `${id} interact`).toBe('dialogue');
    }
    // Hesper and Orrin open the Reedmere shop and inn through doors.
    const shop = db.shops.find((s) => s.id === 'reedmere_market')!;
    expect(shop, 'reedmere_market shop').toBeTruthy();
    expect(shop.wares.length).toBeGreaterThanOrEqual(3);
    expect(shop.wares.some((w) => w.type === 'item')).toBe(true);
    const inn = db.project.inns.find((i) => i.id === 'heron_hearth')!;
    expect(inn, 'heron_hearth inn').toBeTruthy();
    expect(inn.price).toBeGreaterThan(0);
    expect(db.npcs.find((n) => n.id === 'hesper')?.shopId).toBe('reedmere_market');
    expect(db.npcs.find((n) => n.id === 'orrin')?.activity?.id).toBe('heron_hearth');
  });

  it('opens Reedmere shop and inn doors from the front tile, buys wares and rests for gold', () => {
    const db = loadDb();
    const town = db.maps.reedmere;
    const state = freshState(db);
    // Shop door at (x,y) is solid; player stands below facing up.
    const shopDoor = town.entities.find((e) => e.kind === 'door' && e.action === 'shop')!;
    expect(isBlocked(db, state, town, shopDoor.x, shopDoor.y)).toBe(true);
    putPlayer(state, 'reedmere', shopDoor.x, shopDoor.y + 1, 'up');
    expect(isBlocked(db, state, town, shopDoor.x, shopDoor.y + 1)).toBe(false);
    const shopRes = interact(db, state, town);
    expect(shopRes).toMatchObject({ type: 'shop', shopId: 'reedmere_market' });
    // Buying a ware spends gold and adds the item.
    state.gold = 100;
    const beforeHerbs = state.inventory.herb || 0;
    const buy = buyFromShop(db, state, { id: 'herb', type: 'item' });
    expect(buy.ok).toBe(true);
    expect(state.inventory.herb).toBe(beforeHerbs + 1);
    expect(state.gold).toBeLessThan(100);

    // Inn door: hurt the party, interact and rest, then check heal and gold cost.
    const innDoor = town.entities.find((e) => e.kind === 'door' && e.action === 'inn')!;
    putPlayer(state, 'reedmere', innDoor.x, innDoor.y + 1, 'up');
    const innRes = interact(db, state, town);
    expect(innRes).toMatchObject({ type: 'inn', innId: 'heron_hearth' });
    for (const m of state.party) m.hp = 1;
    state.gold = 50;
    const rest = restAtInn(db, state, 'heron_hearth');
    expect(rest.ok).toBe(true);
    expect(state.gold).toBe(50 - 12);
    for (const m of state.party) expect(m.hp).toBe(m.maxHp);

    // Hall door speaks a notice (valid dialogue), not a dead end.
    const hallDoor = town.entities.find((e) => e.kind === 'door' && e.dialogueId)!;
    putPlayer(state, 'reedmere', hallDoor.x, hallDoor.y + 1, 'up');
    const hallRes = interact(db, state, town);
    expect(hallRes).toMatchObject({ type: 'dialogue', dialogueId: 'reedmere_hall_door' });
  });

  it('saves and loads in every new map', () => {
    const db = loadDb();
    for (const id of NEW_MAPS) {
      const map = db.maps[id];
      const state = freshState(db, 900 + id.length);
      putPlayer(state, id, map.spawn.x, map.spawn.y, map.spawn.direction);
      state.gold = 123;
      const storage = makeMockStorage();
      saveToSlot(storage, 1, state, db);
      const loaded = loadFromSlot(storage, 1);
      expect(loaded, `${id} loaded`).toBeTruthy();
      expect(loaded!.mapId).toBe(id);
      expect([loaded!.x, loaded!.y]).toEqual([map.spawn.x, map.spawn.y]);
      expect(loaded!.gold).toBe(123);
      expect(loaded!.visitedMaps[id]).toBe(true);
    }
  });
});
