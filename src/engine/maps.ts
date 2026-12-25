/** Tile maps: layers, collision, pushable blocks, warps, circuit switches and gates. */
import type {
  Dir,
  GameDb,
  GameMap,
  GameState,
  Manifest,
  MapEntity,
  MapObject,
  MapWarp,
  ObjectRuntime,
  TileDef,
} from './types';
import { DIR_VECTORS } from './types';

export type ScriptDir = Dir;

export function runtimeKey(mapId: string, id: string): string {
  return `${mapId}:${id}`;
}

export function objectRuntime(state: GameState, mapId: string, objectId: string): ObjectRuntime {
  return state.objects[runtimeKey(mapId, objectId)] || {};
}

export function ensureObjectRuntime(state: GameState, mapId: string, objectId: string): ObjectRuntime {
  const key = runtimeKey(mapId, objectId);
  if (!state.objects[key]) state.objects[key] = {};
  return state.objects[key];
}

export function entityRuntime(state: GameState, mapId: string, entityId: string): { opened?: boolean; hidden?: boolean; [key: string]: unknown } {
  return state.entities[runtimeKey(mapId, entityId)] || {};
}

export function ensureEntityRuntime(state: GameState, mapId: string, entityId: string): { opened?: boolean; hidden?: boolean; [key: string]: unknown } {
  const key = runtimeKey(mapId, entityId);
  if (!state.entities[key]) state.entities[key] = {};
  return state.entities[key];
}

/** Map objects merged with runtime state (block positions, opened gates, lit torches...). */
export function getEffectiveObjects(state: GameState, map: GameMap): MapObject[] {
  return map.objects.map((obj) => {
    const rt = objectRuntime(state, map.id, obj.id);
    return { ...obj, ...rt };
  });
}

export function getEffectiveEntities(state: GameState, map: GameMap): MapEntity[] {
  return map.entities
    .map((ent) => {
      const rt = entityRuntime(state, map.id, ent.id);
      return { ...ent, ...rt };
    })
    .filter((ent) => !ent.hidden);
}

export function objectsAt(state: GameState, map: GameMap, x: number, y: number): MapObject[] {
  return getEffectiveObjects(state, map).filter((o) => o.x === x && o.y === y);
}

export function entitiesAt(state: GameState, map: GameMap, x: number, y: number): MapEntity[] {
  return getEffectiveEntities(state, map).filter((e) => e.x === x && e.y === y);
}

export function tileDefFor(manifest: Manifest, map: GameMap, tileId: string): TileDef | null {
  const ts = manifest.tilesets[map.tileset];
  if (!ts) return null;
  return ts.tiles[tileId] || null;
}

/** Topmost tile in the overlay/detail/ground stack decides collision. Out of bounds is solid. */
export function tileSolidAt(manifest: Manifest, map: GameMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return true;
  const i = y * map.width + x;
  if (map.collision && map.collision[y] && map.collision[y][x] === 1) return true;
  for (const layerName of ['overlay', 'detail', 'ground'] as const) {
    const tileId = map.layers[layerName][i];
    if (!tileId) continue;
    const def = tileDefFor(manifest, map, tileId);
    if (def?.solid) return true;
    // A non-solid top tile hides lower solid tiles only if it exists; water under an overlay path
    // is intentionally unusual, so stop at the first non-null tile in the stack.
    return false;
  }
  return false;
}

/** Does this map object block walking, given its runtime-merged fields? */
export function objectIsSolid(obj: MapObject): boolean {
  switch (obj.kind) {
    case 'block':
      return true;
    case 'gate':
      return !obj.opened;
    case 'water':
      return !obj.frozen;
    case 'vines':
      return !obj.grown;
    case 'bramble':
      return !obj.removed;
    case 'hidden_path':
      return !obj.revealed;
    case 'cracked_wall':
      return !obj.broken;
    case 'floor_switch':
    case 'pressure_plate':
      return false;
    case 'crystal_switch':
    case 'torch':
      return obj.solid !== false;
    case 'grapple_post':
      return true;
    default:
      return obj.solid !== false;
  }
}

export function entityIsSolid(ent: MapEntity): boolean {
  if (ent.hidden) return false;
  if (ent.solid !== undefined) return Boolean(ent.solid);
  return ['npc', 'chest', 'sign', 'savepoint', 'door', 'item', 'portal', 'bag', 'building'].includes(ent.kind);
}

/** True when a tile cannot be entered: bounds, solid tile, blocking object, or solid entity. */
export function isBlocked(db: GameDb, state: GameState, map: GameMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return true;
  if (tileSolidAt(db.manifest, map, x, y)) return true;
  if (objectsAt(state, map, x, y).some(objectIsSolid)) return true;
  if (entitiesAt(state, map, x, y).some(entityIsSolid)) return true;
  return false;
}

export function solidAtRuntime(db: GameDb, state: GameState, map: GameMap, x: number, y: number): boolean {
  return isBlocked(db, state, map, x, y);
}

export function findWarpAt(map: GameMap, x: number, y: number): MapWarp | null {
  for (const warp of map.warps || []) {
    const w = warp.w || 1;
    const h = warp.h || 1;
    if (x >= warp.x && x < warp.x + w && y >= warp.y && y < warp.y + h) return warp;
  }
  return null;
}

/** Move the party to a new map and tile. Returns the destination map. */
export function warpPlayer(db: GameDb, state: GameState, mapId: string, x: number, y: number, direction?: Dir): GameMap {
  const target = db.maps[mapId];
  if (!target) throw new Error(`Unknown warp destination: ${mapId}`);
  state.mapId = mapId;
  state.x = x;
  state.y = y;
  if (direction) state.direction = direction;
  state.visitedMaps[mapId] = true;
  return target;
}

// ---------------------------------------------------------------------------
// Switches and gates
// ---------------------------------------------------------------------------
export interface CircuitResult {
  changed: boolean;
  opened: string[];
  closed: string[];
  activated: string[];
}

const CONTROLLER_KINDS = ['floor_switch', 'pressure_plate', 'crystal_switch', 'torch'];

function exitDirectionForDoor(dx: number, dy: number): Dir {
  if (dy > 0) return 'down';
  if (dy < 0) return 'up';
  if (dx > 0) return 'right';
  return 'left';
}
void exitDirectionForDoor;

/**
 * Recompute every switch/gate circuit on the map.
 * - Torches in a circuit must all be lit.
 * - Other controllers in a circuit use "any active" (floor switch with a block, plate with a
 *   block/player, or a crystal switch hit by an arrow).
 * - A circuit with `latch` gates stays activated once opened.
 * Runtime gate.opened / switch.active flags are updated on `state.objects`.
 */
export function recomputeCircuits(db: GameDb, state: GameState, map: GameMap, opts: { silent?: boolean } = {}): CircuitResult {
  const objects = getEffectiveObjects(state, map);
  const blocks = objects.filter((o) => o.kind === 'block');
  const circuits = new Set<string>();
  for (const o of map.objects) if (typeof o.circuit === 'string' && o.circuit) circuits.add(o.circuit);
  const result: CircuitResult = { changed: false, opened: [], closed: [], activated: [] };

  for (const circuit of circuits) {
    const all = objects.filter((o) => o.circuit === circuit);
    const controllers = all.filter((o) => CONTROLLER_KINDS.includes(o.kind));
    const gates = all.filter((o) => o.kind === 'gate');
    const key = runtimeKey(map.id, circuit);
    const external = Boolean(state.circuits[key]);

    let active = controllers.length > 0;
    const torches = controllers.filter((c) => c.kind === 'torch');
    const others = controllers.filter((c) => c.kind !== 'torch');
    if (torches.length > 0) {
      active = active && torches.every((t) => Boolean(t.lit));
    }
    if (others.length > 0) {
      active =
        active &&
        others.some((c) => {
          const onIt = blocks.some((b) => b.x === c.x && b.y === c.y);
          if (c.kind === 'crystal_switch') return Boolean(c.active);
          if (c.kind === 'floor_switch') return onIt || Boolean(c.active && c.lockedActive);
          if (c.kind === 'pressure_plate') return onIt || (state.x === c.x && state.y === c.y) || Boolean(c.active && c.lockedActive);
          return false;
        });
    }
    // Update controller display flags for floor switches and plates.
    for (const c of controllers) {
      if (c.kind === 'floor_switch' || c.kind === 'pressure_plate') {
        const onIt = blocks.some((b) => b.x === c.x && b.y === c.y);
        const pressed = c.kind === 'pressure_plate' ? onIt || (state.x === c.x && state.y === c.y) : onIt;
        const rt = ensureObjectRuntime(state, map.id, c.id);
        if (Boolean(rt.active) !== pressed) {
          rt.active = pressed;
          result.changed = true;
        }
      }
    }

    const latched = external || (active && gates.some((g) => g.latch) && Boolean(state.circuits[key]));
    if (active && gates.some((g) => g.latch)) {
      if (!state.circuits[key]) {
        state.circuits[key] = true;
        result.changed = true;
        result.activated.push(circuit);
      }
    }
    const finalActive = active || Boolean(state.circuits[key]);
    for (const gate of gates) {
      const was = Boolean(gate.opened);
      if (was !== finalActive) {
        const rt = ensureObjectRuntime(state, map.id, gate.id);
        rt.opened = finalActive;
        result.changed = true;
        if (finalActive) result.opened.push(gate.id);
        else result.closed.push(gate.id);
      }
    }
    if (finalActive && !latched && !external) {
      // non-latching circuits are tracked only through gate.opened (state.circuits stays false)
    }
  }
  void opts;
  return result;
}

// ---------------------------------------------------------------------------
// Player movement + block pushing
// ---------------------------------------------------------------------------
export interface MoveResult {
  moved: boolean;
  turned: boolean;
  pushedBlockId?: string;
  circuit?: CircuitResult;
}

function inBounds(map: GameMap, x: number, y: number): boolean {
  return x >= 0 && y >= 0 && x < map.width && y < map.height;
}

/**
 * Attempt one grid step. Walking into a single pushable block pushes it one tile when the tile
 * behind it is free. Pushing a block onto a floor switch recomputes circuits immediately.
 */
export function attemptMove(db: GameDb, state: GameState, map: GameMap, dir: Dir): MoveResult {
  const { dx, dy } = DIR_VECTORS[dir];
  const nx = state.x + dx;
  const ny = state.y + dy;
  state.direction = dir;
  if (!inBounds(map, nx, ny)) return { moved: false, turned: true };

  const block = objectsAt(state, map, nx, ny).find((o) => o.kind === 'block');
  if (block) {
    const bx = nx + dx;
    const by = ny + dy;
    if (!inBounds(map, bx, by) || isBlocked(db, state, map, bx, by)) {
      return { moved: false, turned: true };
    }
    const rt = ensureObjectRuntime(state, map.id, block.id);
    rt.x = bx;
    rt.y = by;
    state.x = nx;
    state.y = ny;
    const circuit = recomputeCircuits(db, state, map);
    return { moved: true, turned: true, pushedBlockId: block.id, circuit };
  }

  if (isBlocked(db, state, map, nx, ny)) return { moved: false, turned: true };
  state.x = nx;
  state.y = ny;
  const circuit = recomputeCircuits(db, state, map);
  return { moved: true, turned: true, circuit };
}

export function facingTile(state: { x: number; y: number; direction: Dir }, dx = 1, dy = 1): { x: number; y: number } {
  const v = DIR_VECTORS[state.direction];
  return { x: state.x + v.dx * dx, y: state.y + v.dy * dy };
}

export function directionFromDelta(dx: number, dy: number, fallback: Dir = 'down'): Dir {
  if (dx > 0) return 'right';
  if (dx < 0) return 'left';
  if (dy > 0) return 'down';
  if (dy < 0) return 'up';
  return fallback;
}

export function opposite(dir: Dir): Dir {
  return dir === 'up' ? 'down' : dir === 'down' ? 'up' : dir === 'left' ? 'right' : 'left';
}

export function tileAt(map: GameMap, layer: 'ground' | 'detail' | 'overlay', x: number, y: number): string | null {
  if (!inBounds(map, x, y)) return null;
  return map.layers[layer][y * map.width + x] ?? null;
}
