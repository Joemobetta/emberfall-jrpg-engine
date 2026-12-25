/** Map interactions: examining, chests, save points, doors, NPCs, torches, keys, switches and the Longbow. */
import type { Dir, GameDb, GameMap, GameState, MapEntity, MapObject } from './types';
import { DIR_VECTORS } from './types';
import {
  ensureEntityRuntime,
  ensureObjectRuntime,
  entitiesAt,
  getEffectiveObjects,
  isBlocked,
  objectIsSolid,
  objectsAt,
  recomputeCircuits,
  tileSolidAt,
  type CircuitResult,
} from './maps';
import { addGold, evalCondition, giveItem, itemName, pickDialogue, setFlag } from './state';
import { findNpc } from './npcs';
import { collectSpirit, getSpiritDef } from './spirits';
import { getClassFor } from './stats';

export interface InteractResult {
  type: 'none' | 'dialogue' | 'save' | 'shop' | 'inn' | 'scene' | 'messages' | 'portal';
  messages: string[];
  dialogueId?: string;
  sceneId?: string;
  shopId?: string;
  innId?: string;
  opened?: boolean;
  changed?: boolean;
  entityId?: string;
}

export function facingPosition(state: { x: number; y: number; direction: Dir }, dx = 1, dy = 1): { x: number; y: number } {
  const v = DIR_VECTORS[state.direction];
  return { x: state.x + v.dx * dx, y: state.y + v.dy * dy };
}

export function circuitMessages(result: CircuitResult | undefined, map: GameMap): string[] {
  if (!result || !result.changed) return [];
  const out: string[] = [];
  if (result.opened.length) {
    const labels = result.opened.map((id) => map.objects.find((o) => o.id === id)?.label || 'a gate');
    out.push(`A mechanism clicks open: ${labels.join(', ')}.`);
  }
  if (result.closed.length && !result.opened.length) out.push('A mechanism winds down and a gate closes.');
  return out;
}

/** Open a chest and grant all of its contents. Safe to call twice. */
export function openChest(
  db: GameDb,
  state: GameState,
  map: GameMap,
  ent: MapEntity,
): InteractResult {
  const rt = ensureEntityRuntime(state, map.id, ent.id);
  if (rt.opened) return { type: 'messages', messages: ['The chest is empty.'], opened: false, entityId: ent.id };
  rt.opened = true;
  if (ent.setFlag) setFlag(state, ent.setFlag, true);
  const messages: string[] = [];
  if (typeof ent.gold === 'number' && ent.gold > 0) {
    addGold(state, ent.gold);
    messages.push(`Found ${ent.gold} gold!`);
  }
  if (ent.itemId) {
    const res = giveItem(db, state, ent.itemId, ent.count ?? 1);
    messages.push(res.message);
  }
  if (ent.toolId) {
    const tool = db.tools.find((t) => t.id === ent.toolId);
    state.tools[ent.toolId] = true;
    messages.push(tool ? `Found the ${tool.name}!` : `Found a tool: ${ent.toolId}.`);
  }
  if (ent.spiritId) {
    const ownerBefore = state.spirits[ent.spiritId]?.owner;
    const classBefore = ownerBefore ? getClassFor(db, state, ownerBefore).id : null;
    const sp = collectSpirit(db, state, ent.spiritId, ent.spiritOwner);
    const def = getSpiritDef(db, ent.spiritId);
    if (sp && def) {
      const ownerName = db.characters.find((c) => c.id === sp.owner)?.name || sp.owner || 'the party';
      messages.push(`${def.name} awakens and binds to ${ownerName}!`);
      if (sp.owner) {
        const cls = getClassFor(db, state, sp.owner);
        if (cls.id !== classBefore) messages.push(`${ownerName}'s class is now ${cls.name}.`);
      }
    } else {
      messages.push(`A strange spirit stirs, but nothing happens.`);
    }
  }
  if (messages.length === 0) messages.push('The chest is empty.');
  return { type: 'messages', messages, opened: true, changed: true, entityId: ent.id };
}

function interactEntity(db: GameDb, state: GameState, map: GameMap, ent: MapEntity): InteractResult {
  switch (ent.kind) {
    case 'chest':
      return openChest(db, state, map, ent);
    case 'sign': {
      if (ent.dialogueId) return { type: 'dialogue', dialogueId: ent.dialogueId, messages: [], entityId: ent.id };
      return { type: 'messages', messages: [ent.text || 'The writing is worn away.'], entityId: ent.id };
    }
    case 'savepoint':
      return { type: 'save', messages: [], entityId: ent.id };
    case 'portal':
      // Online delve gate (hub camp). The game shell connects to the Colyseus server.
      return { type: 'portal', messages: [], entityId: ent.id };
    case 'door': {
      if (ent.action === 'shop' && ent.shopId) return { type: 'shop', shopId: ent.shopId, messages: [], entityId: ent.id };
      if (ent.action === 'inn' && ent.innId) return { type: 'inn', innId: ent.innId, messages: [], entityId: ent.id };
      if (ent.sceneId) return { type: 'scene', sceneId: ent.sceneId, messages: [], entityId: ent.id };
      if (ent.dialogueId) return { type: 'dialogue', dialogueId: ent.dialogueId, messages: [], entityId: ent.id };
      return { type: 'messages', messages: [ent.lockedMessage || 'The door is firmly shut.'], entityId: ent.id };
    }
    case 'npc': {
      // data/npcs.json is the source of truth for an NPC's dialogue when linked by npcId.
      const npc = findNpc(db, ent.npcId);
      const dialogueId = pickDialogue(npc ? npc.dialogue : ent.dialogue, state, {});
      if (dialogueId) return { type: 'dialogue', dialogueId, messages: [], entityId: ent.id };
      return { type: 'messages', messages: [ent.greeting || `${npc?.name || ent.name || 'Someone'} has nothing to say.`], entityId: ent.id };
    }
    case 'trigger': {
      if (ent.trigger === 'interact' && ent.sceneId) return { type: 'scene', sceneId: ent.sceneId, messages: [], entityId: ent.id };
      return { type: 'none', messages: [] };
    }
    default:
      return { type: 'messages', messages: [ent.label || 'Nothing unusual.'], entityId: ent.id };
  }
}

function interactObject(db: GameDb, state: GameState, map: GameMap, obj: MapObject): InteractResult {
  const rt = ensureObjectRuntime(state, map.id, obj.id);
  switch (obj.kind) {
    case 'gate': {
      if (obj.opened) return { type: 'messages', messages: ['The way is open.'], entityId: obj.id };
      const label = obj.label || 'The gate';
      if (obj.keyId) {
        const keyCount = state.keyItems[obj.keyId] || 0;
        if (keyCount <= 0) {
          return { type: 'messages', messages: [`${label} is locked. You need the ${itemName(db, obj.keyId)}.`], entityId: obj.id };
        }
        if (obj.consumes !== false) {
          state.keyItems[obj.keyId] = keyCount - 1;
          if (state.keyItems[obj.keyId] <= 0) delete state.keyItems[obj.keyId];
        }
        rt.opened = true;
        if (obj.setFlag) setFlag(state, obj.setFlag, true);
        return {
          type: 'messages',
          messages: [`You use the ${itemName(db, obj.keyId)}. ${label} unlocks with a heavy thunk.`],
          opened: true,
          changed: true,
          entityId: obj.id,
        };
      }
      if (!obj.circuit) {
        rt.opened = true;
        return { type: 'messages', messages: [`${label} swings open.`], opened: true, changed: true, entityId: obj.id };
      }
      return { type: 'messages', messages: [`${label} is shut tight. Something must be holding it in place.`], entityId: obj.id };
    }
    case 'torch': {
      if (rt.lit) return { type: 'messages', messages: ['The torch burns steadily.'], entityId: obj.id };
      rt.lit = true;
      const circuit = recomputeCircuits(db, state, map);
      return {
        type: 'messages',
        messages: ['The torch catches fire.', ...circuitMessages(circuit, map)],
        changed: true,
        opened: circuit.opened.length > 0,
        entityId: obj.id,
      };
    }
    case 'crystal_switch':
      return {
        type: 'messages',
        messages: [rt.active ? 'The crystal glows bright and steady.' : 'A crystal switch. It is too far to reach by hand.'],
        entityId: obj.id,
      };
    case 'floor_switch':
      return {
        type: 'messages',
        messages: [rt.active ? 'The floor switch is pressed down.' : 'A floor switch. Something heavy must rest on it.'],
        entityId: obj.id,
      };
    case 'block':
      return { type: 'messages', messages: ['A heavy stone block. Walk into it to push it.'], entityId: obj.id };
    case 'cracked_wall':
      return { type: 'messages', messages: [rt.broken ? 'The wall has crumbled away.' : 'Cracks run through this wall. A blast might break it.'], entityId: obj.id };
    case 'water':
      return { type: 'messages', messages: [rt.frozen ? 'A sheet of solid ice covers the water.' : 'Cold, dark water blocks the way.'], entityId: obj.id };
    case 'vines':
      return { type: 'messages', messages: [rt.grown ? 'Thick vines form a bridge.' : 'Dormant vines cling to the gap.'], entityId: obj.id };
    case 'bramble':
      return { type: 'messages', messages: [rt.removed ? 'Only torn leaves remain.' : 'Thorny brambles block the path.'], entityId: obj.id };
    case 'hidden_path':
      return { type: 'messages', messages: [rt.revealed ? 'A hidden path is open.' : 'The thicket looks passable, but your hands find only thorns.'], entityId: obj.id };
    default:
      return { type: 'messages', messages: [obj.label || 'Nothing unusual.'], entityId: obj.id };
  }
}

/** Interact with the tile in front of the player (or an explicit tile). */
export function interact(db: GameDb, state: GameState, map: GameMap, target?: { x: number; y: number }): InteractResult {
  const pos = target || facingPosition(state);
  const ents = entitiesAt(state, map, pos.x, pos.y).filter((ent) => ent.kind !== 'building');
  if (ents.length) return interactEntity(db, state, map, ents[0]);
  const objs = objectsAt(state, map, pos.x, pos.y);
  if (objs.length) return interactObject(db, state, map, objs[0]);
  return { type: 'none', messages: [] };
}

/** Interact directly with an entity by id (useful for cutscene follow-ups and tests). */
export function interactWithEntity(db: GameDb, state: GameState, map: GameMap, entityId: string): InteractResult {
  const ent = map.entities.find((e) => e.id === entityId);
  if (!ent) return { type: 'none', messages: [] };
  const merged = { ...ent, ...(state.entities[`${map.id}:${entityId}`] || {}) };
  return interactEntity(db, state, map, merged);
}

export interface ToolResult {
  ok: boolean;
  messages: string[];
  hitCrystal?: string;
  circuit?: CircuitResult;
  end?: { x: number; y: number };
}

const ARROW_RANGE = 7;

/**
 * Fire the Longbow in a straight line. The arrow stops at walls, closed gates, blocks and solid
 * entities, but hits a crystal switch before applying that stop (so a crystal may be mounted).
 */
export function useLongbow(db: GameDb, state: GameState, map: GameMap, dir: Dir, origin = { x: state.x, y: state.y }): ToolResult {
  if (!state.tools.longbow) return { ok: false, messages: ['You do not have the Longbow yet.'] };
  const v = DIR_VECTORS[dir];
  let last = { x: origin.x, y: origin.y };
  for (let d = 1; d <= ARROW_RANGE; d++) {
    const cx = origin.x + v.dx * d;
    const cy = origin.y + v.dy * d;
    if (cx < 0 || cy < 0 || cx >= map.width || cy >= map.height) break;
    last = { x: cx, y: cy };
    const objs = objectsAt(state, map, cx, cy);
    const crystal = objs.find((o) => o.kind === 'crystal_switch');
    if (crystal) {
      const rt = ensureObjectRuntime(state, map.id, crystal.id);
      if (rt.active) {
        return { ok: true, messages: ['The crystal already hums with light.'], hitCrystal: crystal.id, end: last };
      }
      rt.active = true;
      const circuit = recomputeCircuits(db, state, map);
      return {
        ok: true,
        messages: ['Your arrow strikes the crystal!', ...circuitMessages(circuit, map)],
        hitCrystal: crystal.id,
        circuit,
        end: last,
      };
    }
    const blockingObject = objs.find((o) => o.kind !== 'floor_switch' && objectIsSolid(o));
    const blockingEntity = entitiesAt(state, map, cx, cy).some((e) => e.kind !== 'trigger');
    if (blockingObject || blockingEntity || tileSolidAt(db.manifest, map, cx, cy)) {
      return { ok: true, messages: ['The arrow clatters against something solid.'], end: last };
    }
  }
  return { ok: true, messages: ['The arrow skims into the dark.'], end: last };
}

/** Use a map tool by id. Stage 1 ships the Longbow. */
export function useTool(db: GameDb, state: GameState, map: GameMap, toolId: string, dir: Dir, origin = { x: state.x, y: state.y }): ToolResult {
  if (!state.tools[toolId]) {
    const def = db.tools.find((t) => t.id === toolId);
    return { ok: false, messages: [def ? `You do not have the ${def.name} yet.` : 'You have no tool yet.'] };
  }
  if (toolId === 'longbow') return useLongbow(db, state, map, dir, origin);
  return { ok: false, messages: ['Nothing happens.'] };
}

/** Check a trigger entity region at the player's tile. */
export function triggerAt(db: GameDb, state: GameState, map: GameMap, x = state.x, y = state.y): MapEntity | null {
  for (const ent of map.entities) {
    if (ent.kind !== 'trigger') continue;
    const rt = state.entities[`${map.id}:${ent.id}`] || {};
    if (rt.hidden) continue;
    const w = ent.w || 1;
    const h = ent.h || 1;
    if (x < ent.x || x >= ent.x + w || y < ent.y || y >= ent.y + h) continue;
    if (ent.triggerFlag && state.flags[ent.triggerFlag]) continue;
    if (ent.sceneId && !evalCondition(ent.condition, state)) continue;
    if (ent.sceneId) return { ...ent, ...rt };
  }
  return null;
}

/** True if a walkable tile exists at x/y for tests and spawn checks. */
export function isWalkable(db: GameDb, state: GameState, map: GameMap, x: number, y: number): boolean {
  return !isBlocked(db, state, map, x, y);
}

export function objectsOnMapByKind(state: GameState, map: GameMap, kind: string): MapObject[] {
  return getEffectiveObjects(state, map).filter((o) => o.kind === kind);
}
