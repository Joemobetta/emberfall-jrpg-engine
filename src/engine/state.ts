/** Game state: new game, flags, inventory, equipment, conditions, field items, shops, and 2-slot saves. */
import type {
  Condition,
  DialogueNode,
  EquipSlot,
  FlagValue,
  GameDb,
  GameMap,
  GameState,
  ItemDef,
  PartyMember,
  ProjectStart,
} from './types';
import { EQUIP_SLOTS, buildDb } from './types';
import { expToNext, getCurve, syncPartyStats, totalExpForLevel } from './stats';
import { hashSeed } from './rng';

export function createNewGame(db: GameDb, seed = 0x51f15e): GameState {
  const start: ProjectStart = db.project.start;
  const curve = getCurve(db);
  const party: PartyMember[] = (start.party || []).map((id) => {
    const char = db.characters.find((c) => c.id === id);
    const level = start.level ?? 1;
    const equipment: Record<EquipSlot, string | null> = { weapon: null, armor: null, accessory: null };
    for (const slot of EQUIP_SLOTS) equipment[slot] = char?.startingEquipment?.[slot] ?? null;
    return {
      id,
      level,
      exp: totalExpForLevel(level, curve),
      hp: 0,
      pp: 0,
      maxHp: 0,
      maxPp: 0,
      equipment,
    };
  });

  const tools: Record<string, boolean> = {};
  for (const t of db.tools) tools[t.id] = false;
  for (const id of start.tools || []) tools[id] = true;

  const flags: Record<string, FlagValue> = { ...(start.flags || {}) };
  const variables: Record<string, number> = {};
  for (const v of db.story.variables || []) {
    if (v.type === 'flag') continue;
    if (!(v.id in variables)) variables[v.id] = typeof v.initial === 'number' ? v.initial : 0;
  }
  const lore: Record<string, boolean> = {};
  for (const l of (db.project.startLore as string[] | undefined) || []) lore[l] = true;

  const state: GameState = {
    version: 1,
    rngState: (seed >>> 0) || hashSeed('aurelith'),
    mapId: start.mapId,
    x: start.x,
    y: start.y,
    direction: start.direction,
    party,
    gold: start.gold ?? 0,
    inventory: { ...(start.inventory || {}) },
    equipmentBag: {},
    keyItems: {},
    tools,
    flags,
    variables,
    lore,
    quests: {},
    spirits: {},
    objects: {},
    entities: {},
    circuits: {},
    visitedMaps: { [start.mapId]: true },
    playSteps: 0,
  };
  syncPartyStats(db, state);
  return state;
}

// ---------------------------------------------------------------------------
// Flags, variables, lore, quests, conditions
// ---------------------------------------------------------------------------
export function getFlag(state: GameState, flag: string): FlagValue {
  return state.flags[flag];
}

export function setFlag(state: GameState, flag: string, value: FlagValue = true): void {
  state.flags[flag] = value;
}

export function getVar(state: GameState, name: string): number {
  return state.variables[name] ?? 0;
}

export function setVar(state: GameState, name: string, value: number): void {
  state.variables[name] = value;
}

export function unlockLore(state: GameState, loreId: string | string[]): void {
  const ids = Array.isArray(loreId) ? loreId : [loreId];
  for (const id of ids) if (id) state.lore[id] = true;
}

export function setQuest(state: GameState, questId: string, status: 'active' | 'complete'): void {
  state.quests[questId] = { status };
}

export interface ConditionContext {
  battleResult?: string;
  timeOfDay?: string;
}

export function evalCondition(cond: Condition | undefined | null, state: GameState, extra: ConditionContext = {}): boolean {
  if (!cond) return true;
  if (cond.all && !cond.all.every((c) => evalCondition(c, state, extra))) return false;
  if (cond.any && !cond.any.some((c) => evalCondition(c, state, extra))) return false;
  if (cond.flag !== undefined && !state.flags[cond.flag]) return false;
  if (cond.notFlag !== undefined && state.flags[cond.notFlag]) return false;
  if (cond.lore !== undefined && !state.lore[cond.lore]) return false;
  if (cond.battleResult !== undefined && extra.battleResult !== cond.battleResult) return false;
  if (cond.timeOfDay !== undefined && (extra.timeOfDay || 'day') !== cond.timeOfDay) return false;
  if (cond.variable !== undefined) {
    const value = state.variables[cond.variable] ?? 0;
    if (cond.eq !== undefined && value !== cond.eq) return false;
    if (cond.neq !== undefined && value === cond.neq) return false;
    if (cond.gte !== undefined && value < cond.gte) return false;
    if (cond.lte !== undefined && value > cond.lte) return false;
    if (cond.gt !== undefined && value <= cond.gt) return false;
    if (cond.lt !== undefined && value >= cond.lt) return false;
  } else if (cond.eq !== undefined || cond.neq !== undefined) {
    const flagKey = cond.flag;
    if (flagKey && cond.eq !== undefined && state.flags[flagKey] !== cond.eq) return false;
    if (flagKey && cond.neq !== undefined && state.flags[flagKey] === cond.neq) return false;
  }
  return true;
}

/** Choose an NPC dialogue from a string id or a list of conditional branches. */
export function pickDialogue(ref: unknown, state: GameState, extra: ConditionContext = {}): string | null {
  if (!ref) return null;
  if (typeof ref === 'string') return ref;
  if (typeof ref === 'object') {
    const obj = ref as { default?: string; branches?: { condition?: Condition; dialogue: string }[] };
    for (const branch of obj.branches || []) {
      if (evalCondition(branch.condition, state, extra) && branch.dialogue) return branch.dialogue;
    }
    return obj.default || null;
  }
  return null;
}

// ---------------------------------------------------------------------------
// Items, gold, tools, equipment
// ---------------------------------------------------------------------------
export function itemName(db: GameDb, id: string): string {
  return db.items.find((i) => i.id === id)?.name || db.equipment.find((e) => e.id === id)?.name || id;
}

/** Add an item of any kind: tools, key items, equipment, or consumables. Returns a display name. */
export function giveItem(db: GameDb, state: GameState, id: string, count = 1): { ok: boolean; name: string; message: string } {
  const tool = db.tools.find((t) => t.id === id);
  if (tool) {
    state.tools[id] = true;
    return { ok: true, name: tool.name, message: `Obtained ${tool.name}!` };
  }
  const equipment = db.equipment.find((e) => e.id === id);
  if (equipment) {
    state.equipmentBag[id] = (state.equipmentBag[id] || 0) + count;
    return { ok: true, name: equipment.name, message: `Obtained ${equipment.name}!` };
  }
  const item = db.items.find((i) => i.id === id);
  if (!item) return { ok: false, name: id, message: `Unknown item: ${id}` };
  if (item.kind === 'key') {
    state.keyItems[id] = (state.keyItems[id] || 0) + count;
  } else {
    state.inventory[id] = (state.inventory[id] || 0) + count;
  }
  const suffix = count > 1 ? ` x${count}` : '';
  return { ok: true, name: item.name, message: `Obtained ${item.name}${suffix}!` };
}

export function removeItem(db: GameDb, state: GameState, id: string, count = 1): boolean {
  const tool = db.tools.find((t) => t.id === id);
  if (tool) return false;
  const equipment = db.equipment.find((e) => e.id === id);
  if (equipment) {
    if ((state.equipmentBag[id] || 0) < count) return false;
    state.equipmentBag[id] -= count;
    if (state.equipmentBag[id] <= 0) delete state.equipmentBag[id];
    return true;
  }
  const item = db.items.find((i) => i.id === id);
  if (!item) return false;
  const bag = item.kind === 'key' ? state.keyItems : state.inventory;
  if ((bag[id] || 0) < count) return false;
  bag[id] -= count;
  if (bag[id] <= 0) delete bag[id];
  return true;
}

export function itemCount(db: GameDb, state: GameState, id: string): number {
  if (db.equipment.some((e) => e.id === id)) return state.equipmentBag[id] || 0;
  if (db.items.find((i) => i.id === id)?.kind === 'key') return state.keyItems[id] || 0;
  return state.inventory[id] || 0;
}

export function addGold(state: GameState, amount: number): void {
  state.gold = Math.max(0, state.gold + amount);
}

export function healParty(db: GameDb, state: GameState): void {
  syncPartyStats(db, state);
  for (const m of state.party) {
    m.hp = m.maxHp;
    m.pp = m.maxPp;
  }
}

export function equipFromBag(db: GameDb, state: GameState, charId: string, equipId: string): { ok: boolean; message: string } {
  const member = state.party.find((m) => m.id === charId);
  const def = db.equipment.find((e) => e.id === equipId);
  if (!member || !def) return { ok: false, message: 'Cannot equip that.' };
  if ((state.equipmentBag[equipId] || 0) <= 0) return { ok: false, message: `${def.name} is not in the bag.` };
  const old = member.equipment[def.slot];
  state.equipmentBag[equipId]--;
  if (state.equipmentBag[equipId] <= 0) delete state.equipmentBag[equipId];
  if (old) state.equipmentBag[old] = (state.equipmentBag[old] || 0) + 1;
  member.equipment[def.slot] = equipId;
  syncPartyStats(db, state);
  return { ok: true, message: `${member.id} equipped ${def.name}.` };
}

export function unequipToBag(db: GameDb, state: GameState, charId: string, slot: EquipSlot): { ok: boolean; message: string } {
  const member = state.party.find((m) => m.id === charId);
  if (!member) return { ok: false, message: 'No such character.' };
  const old = member.equipment[slot];
  if (!old) return { ok: false, message: 'Nothing is equipped there.' };
  member.equipment[slot] = null;
  state.equipmentBag[old] = (state.equipmentBag[old] || 0) + 1;
  syncPartyStats(db, state);
  return { ok: true, message: `Unequipped ${itemName(db, old)}.` };
}

export function useFieldItem(db: GameDb, state: GameState, itemId: string, charId: string): { ok: boolean; message: string } {
  const item = db.items.find((i) => i.id === itemId);
  const member = state.party.find((m) => m.id === charId);
  if (!item || !member) return { ok: false, message: 'Nothing happens.' };
  if ((state.inventory[itemId] || 0) <= 0) return { ok: false, message: `No ${item.name} left.` };
  if (!item.usableInField) return { ok: false, message: `${item.name} cannot be used here.` };
  const eff = item.effect || {};
  const name = db.characters.find((c) => c.id === charId)?.name || charId;
  if (eff.healHp) {
    if (member.hp <= 0) return { ok: false, message: `${name} has fallen. Use a revive item in battle.` };
    if (member.hp >= member.maxHp) return { ok: false, message: `${name}'s HP is already full.` };
    member.hp = Math.min(member.maxHp, member.hp + eff.healHp);
  } else if (eff.healPp) {
    if (member.pp >= member.maxPp) return { ok: false, message: `${name}'s PP is already full.` };
    member.pp = Math.min(member.maxPp, member.pp + eff.healPp);
  } else if (eff.revive) {
    if (member.hp > 0) return { ok: false, message: `${name} is not fallen.` };
    member.hp = Math.max(1, Math.floor(member.maxHp * eff.revive));
  } else {
    return { ok: false, message: `${item.name} has no field effect.` };
  }
  state.inventory[itemId]--;
  if (state.inventory[itemId] <= 0) delete state.inventory[itemId];
  return { ok: true, message: `Used ${item.name} on ${name}.` };
}

export function buyFromShop(db: GameDb, state: GameState, ware: { id: string; type: 'item' | 'equipment' }): { ok: boolean; message: string; price: number } {
  if (ware.type === 'equipment') {
    const def = db.equipment.find((e) => e.id === ware.id);
    if (!def) return { ok: false, message: 'Unknown ware.', price: 0 };
    if (state.gold < def.price) return { ok: false, message: 'Not enough gold.', price: def.price };
    state.gold -= def.price;
    state.equipmentBag[def.id] = (state.equipmentBag[def.id] || 0) + 1;
    return { ok: true, message: `Bought ${def.name}.`, price: def.price };
  }
  const def = db.items.find((i) => i.id === ware.id);
  if (!def || def.kind !== 'consumable') return { ok: false, message: 'Unknown ware.', price: 0 };
  const price = def.price ?? 0;
  if (state.gold < price) return { ok: false, message: 'Not enough gold.', price };
  state.gold -= price;
  state.inventory[def.id] = (state.inventory[def.id] || 0) + 1;
  return { ok: true, message: `Bought ${def.name}.`, price };
}

export function restAtInn(db: GameDb, state: GameState, innId: string): { ok: boolean; message: string } {
  const inn = db.project.inns.find((i) => i.id === innId);
  if (!inn) return { ok: false, message: 'The inn is closed.' };
  if (state.gold < inn.price) return { ok: false, message: 'Not enough gold for a room.' };
  state.gold -= inn.price;
  healParty(db, state);
  return { ok: true, message: inn.restText };
}

// ---------------------------------------------------------------------------
// Party / maps helpers
// ---------------------------------------------------------------------------
export function currentMap(db: GameDb, state: GameState): GameMap {
  const map = db.maps[state.mapId];
  if (!map) throw new Error(`Unknown map: ${state.mapId}`);
  return map;
}

export function leaderOf(db: GameDb, state: GameState) {
  const m = state.party[0];
  const c = m ? db.characters.find((x) => x.id === m.id) : undefined;
  return { member: m, character: c };
}

export function characterName(db: GameDb, charId: string): string {
  return db.characters.find((c) => c.id === charId)?.name || charId;
}

export function questStepDone(state: GameState, doneFlag?: string): boolean {
  return doneFlag ? Boolean(state.flags[doneFlag]) : false;
}

export function formatPlayTime(steps: number): string {
  const seconds = Math.floor(steps * 0.18);
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  return `${h}:${String(m).padStart(2, '0')}`;
}

// ---------------------------------------------------------------------------
// Saves: 2 slots in local storage (or any Storage-compatible object)
// ---------------------------------------------------------------------------
export const SAVE_SLOT_COUNT = 2;
export const SAVE_PREFIX = 'aurelith.save.';

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export interface SaveSummary {
  mapId: string;
  mapName?: string;
  leaderName?: string;
  leaderLevel?: number;
  party: { id: string; level: number }[];
  gold: number;
  playSteps: number;
  flags: Record<string, FlagValue>;
}

export interface SaveEnvelope {
  version: 1;
  savedAt: number;
  summary: SaveSummary;
  state: GameState;
}

export interface SlotInfo {
  slot: number;
  empty: boolean;
  savedAt?: number;
  summary?: SaveSummary;
}

export function cloneState(state: GameState): GameState {
  return JSON.parse(JSON.stringify(state)) as GameState;
}

export function restoreStateInPlace(target: GameState, source: GameState): void {
  const copy = cloneState(source);
  for (const key of Object.keys(target)) delete (target as unknown as Record<string, unknown>)[key];
  Object.assign(target, copy);
}

export function summarizeState(db: GameDb | null, state: GameState): SaveSummary {
  const map = db?.maps[state.mapId];
  const leader = state.party[0];
  const leaderChar = leader ? db?.characters.find((c) => c.id === leader.id) : undefined;
  return {
    mapId: state.mapId,
    mapName: map?.name || state.mapId,
    leaderName: leaderChar?.name || leader?.id,
    leaderLevel: leader?.level,
    party: state.party.map((m) => ({ id: m.id, level: m.level })),
    gold: state.gold,
    playSteps: state.playSteps,
    flags: { ...state.flags },
  };
}

export function saveToSlot(storage: StorageLike, slot: number, state: GameState, db: GameDb | null = null): SaveEnvelope {
  if (!Number.isInteger(slot) || slot < 1 || slot > SAVE_SLOT_COUNT) throw new Error(`Invalid save slot: ${slot}`);
  const envelope: SaveEnvelope = {
    version: 1,
    savedAt: Date.now(),
    summary: summarizeState(db, state),
    state: cloneState(state),
  };
  storage.setItem(`${SAVE_PREFIX}${slot}`, JSON.stringify(envelope));
  return envelope;
}

export function readSlot(storage: StorageLike, slot: number): SaveEnvelope | null {
  if (!Number.isInteger(slot) || slot < 1 || slot > SAVE_SLOT_COUNT) return null;
  const raw = storage.getItem(`${SAVE_PREFIX}${slot}`);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as SaveEnvelope;
    if (!data || data.version !== 1 || !data.state || typeof data.state !== 'object') return null;
    if (!Array.isArray(data.state.party) || typeof data.state.mapId !== 'string') return null;
    return data;
  } catch {
    return null;
  }
}

export function loadFromSlot(storage: StorageLike, slot: number): GameState | null {
  const env = readSlot(storage, slot);
  return env ? cloneState(env.state) : null;
}

export function getSlotInfo(storage: StorageLike, slot: number): SlotInfo {
  const env = readSlot(storage, slot);
  if (!env) return { slot, empty: true };
  return { slot, empty: false, savedAt: env.savedAt, summary: env.summary };
}

export function listSlots(storage: StorageLike): SlotInfo[] {
  return Array.from({ length: SAVE_SLOT_COUNT }, (_, i) => getSlotInfo(storage, i + 1));
}

export function deleteSlot(storage: StorageLike, slot: number): void {
  storage.removeItem(`${SAVE_PREFIX}${slot}`);
}

export function mostRecentSlot(storage: StorageLike): number | null {
  const slots = listSlots(storage).filter((s) => !s.empty);
  if (!slots.length) return null;
  slots.sort((a, b) => (b.savedAt || 0) - (a.savedAt || 0));
  return slots[0].slot;
}

export function serializeSave(db: GameDb | null, state: GameState): string {
  return JSON.stringify({ version: 1, savedAt: Date.now(), summary: summarizeState(db, state), state: cloneState(state) } satisfies SaveEnvelope, null, 2);
}

export function encodeSlot(slot: number, state: GameState, db: GameDb | null = null): string {
  return JSON.stringify({ version: 1, savedAt: Date.now(), summary: summarizeState(db, state), state: cloneState(state) } satisfies SaveEnvelope);
}

/** Helper used by tests and tools that start from a raw project bundle. */
export function attachMaps(bundle: { project: any; manifest: any; data: any; maps: any }): GameDb {
  return buildDb(bundle);
}

export function makeMockStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key) => (map.has(key) ? (map.get(key) as string) : null),
    setItem: (key, value) => { map.set(key, String(value)); },
    removeItem: (key) => { map.delete(key); },
  };
}

export function describeItemForShop(db: GameDb, itemId: string): ItemDef | undefined {
  return db.items.find((i) => i.id === itemId);
}

export function equipmentSlotOf(db: GameDb, equipId: string): EquipSlot | null {
  return db.equipment.find((e) => e.id === equipId)?.slot ?? null;
}

export function expText(member: PartyMember, db: GameDb): string {
  const curve = getCurve(db);
  const floor = totalExpForLevel(member.level, curve);
  const next = floor + expToNext(member.level, curve);
  return `${member.exp - floor}/${next - floor}`;
}

export function dialogueHasChoices(node: DialogueNode | undefined): boolean {
  return Boolean(node && node.choices && node.choices.length > 0);
}
