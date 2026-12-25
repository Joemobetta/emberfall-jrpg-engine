/**
 * Shared online delve definitions, deterministic map generator and movement rules.
 *
 * Imported by BOTH the browser client (`src/game/delve.ts`) and the Colyseus server
 * (`server/src/*`), so the room, the client and the tests cannot drift apart.
 * Pure TypeScript only: no DOM, no Node APIs, no network.
 */
import type { Dir, GameMap, TileCell } from '../src/engine/types.ts';
import { hashSeed, makeRng, pickOne, randInt } from '../src/engine/rng.ts';

// ---------------------------------------------------------------------------
// Room constants
// ---------------------------------------------------------------------------
export const DELVE_ROOM_NAME = 'delve';
export const DELVE_TILE = 32;
export const DELVE_HOST = '127.0.0.1';
export const DELVE_PORT = 2567;
export const DELVE_MAX_PLAYERS = 8;
export const DELVE_RECONNECT_SECONDS = 20;
/** One walk step on the delve map (ms). The client sends at most one move per step. */
export const DELVE_STEP_MS = 170;
export const PLAYER_MAX_HP = 80;
export const MONSTER_BASE_DAMAGE = 8;
export const MONSTER_LEVEL_DAMAGE = 2;
export const LOOT_SPOT_RANGE = 1;
/** Seconds the challenged player has to accept or decline a duel. */
export const DUEL_CHALLENGE_SECONDS = 15;
/** After a successful flee the delver cannot challenge or be challenged for this long. */
export const DUEL_FLEE_IMMUNITY_MS = 2000;
/** Short wait after a mid-fight disconnect before the other player wins by forfeit. */
export const DUEL_DISCONNECT_SECONDS = 5;

export type DelveSize = 'small' | 'medium' | 'large';
export const DELVE_SIZE_ORDER: DelveSize[] = ['small', 'medium', 'large'];

export interface DelveSizeDef {
  /** Map size in 32x32 tiles. */
  width: number;
  height: number;
  rooms: number;
  /** Extra loop corridors between rooms (beyond the spanning chain). */
  loops: number;
  loot: number;
  monsters: number;
  doors: number;
  /** Run timer in seconds. */
  timerSeconds: number;
}

/** Timer is set from the run size: small 6 min, medium 8 min, large 10 min. */
export const DELVE_SIZES: Record<DelveSize, DelveSizeDef> = {
  small: { width: 32, height: 24, rooms: 6, loops: 0, loot: 4, monsters: 3, doors: 2, timerSeconds: 6 * 60 },
  medium: { width: 40, height: 30, rooms: 8, loops: 1, loot: 6, monsters: 5, doors: 3, timerSeconds: 8 * 60 },
  large: { width: 48, height: 36, rooms: 10, loops: 2, loot: 8, monsters: 7, doors: 3, timerSeconds: 10 * 60 },
};

export function isDelveSize(value: unknown): value is DelveSize {
  return value === 'small' || value === 'medium' || value === 'large';
}

export const DELVE_PLACES = [
  'Flooded Temple',
  'Ashen Belfry',
  'Glass Desert',
  'Sunken Market',
  'Ember Foundry',
  'Frost Chapel',
  'Moonlit Archive',
  'Tidal Vault',
  'Cinder Courtyard',
  'Silent Observatory',
  'Hollow Orchard',
  'Brass Cathedral',
];

export const DELVE_ERAS = [
  'third age',
  'last ember of the second age',
  'the Long Dusk',
  'the Year of Quiet Bells',
  'before the first map',
  'the Rain Century',
  'the Age of Salt',
  'the Ninth Reign',
  'the Starfall Summer',
  'the Unwritten Hour',
];

export const PLAYER_SPRITES = ['rin', 'mira', 'tobin', 'sable'];

// ---------------------------------------------------------------------------
// Movement speed rule (server checks it; shared so the client paces itself too)
// ---------------------------------------------------------------------------
export interface MoveRate {
  /** Sliding window for burst checks (ms). */
  windowMs: number;
  /** Maximum accepted steps inside one window. */
  maxSteps: number;
  /** Minimum time between two accepted steps (ms). */
  minIntervalMs: number;
}

/**
 * Walking one tile takes 170 ms. The server allows up to 3 steps per 400 ms
 * (a little network jitter) and at least 70 ms between steps. A teleport burst
 * or a speed hack is rejected; the position is never sent by the client.
 */
export const MOVE_RATE: MoveRate = { windowMs: 400, maxSteps: 3, minIntervalMs: 70 };

export type MoveRateReason = 'too-fast' | 'too-many';

/** `recentMoveTimes` holds accepted step timestamps (ms, ascending). Pure + testable. */
export function checkMoveRate(recentMoveTimes: number[], nowMs: number, rate: MoveRate = MOVE_RATE): { ok: boolean; reason?: MoveRateReason } {
  const last = recentMoveTimes.length ? recentMoveTimes[recentMoveTimes.length - 1] : undefined;
  if (last !== undefined && nowMs - last < rate.minIntervalMs) return { ok: false, reason: 'too-fast' };
  let inWindow = 0;
  for (const t of recentMoveTimes) {
    if (nowMs - t < rate.windowMs) inWindow += 1;
  }
  if (inWindow >= rate.maxSteps) return { ok: false, reason: 'too-many' };
  return { ok: true };
}

/** Trim a move-timestamp history to the ones still relevant for the next check. */
export function trimMoveHistory(recentMoveTimes: number[], nowMs: number, rate: MoveRate = MOVE_RATE): number[] {
  return recentMoveTimes.filter((t) => nowMs - t < rate.windowMs);
}

// ---------------------------------------------------------------------------
// Protocol types (shared by room and client)
// ---------------------------------------------------------------------------
export type LootKind = 'item' | 'equipment' | 'tool';

export interface LootEntry {
  id: string;
  kind: LootKind;
  count: number;
  /** Display name, filled in by the server from data/*.json. */
  name?: string;
}

export type DelveOutcome = 'extracted' | 'death' | 'timeout' | 'left';

export interface DelveResult {
  outcome: DelveOutcome;
  kept: LootEntry[];
  lost: LootEntry[];
  /** Guest profile item tally on the server after this result (kept items only). */
  profileItems: Record<string, number>;
  message?: string;
}

export interface GearSummary {
  weapon: string;
  armor: string;
  accessory: string;
  /** Display summary built by the server from equipment names, e.g. "Wanderer's Blade · Cloth Tunic". */
  gear: string;
}

export interface DelveLeaderInput {
  /** Character id of the party leader brought into the delve (rin, mira, tobin, sable). */
  id: string;
  level?: number;
}

export interface DelveJoinOptions {
  guestId: string;
  name: string;
  sprite?: string;
  gear?: Partial<Pick<GearSummary, 'weapon' | 'armor' | 'accessory'>>;
  /** Party leader for player fights and the map hp total. */
  leader?: DelveLeaderInput;
  /** Battle consumables (Herb, Ether Drop) the player brings into duels. */
  items?: Record<string, number>;
}

export interface DelveCreateOptions {
  /** Fixed seed for tests or replays. Default: random 8 hex characters. */
  seed?: string;
  /** Fixed size. Default: chosen from the seed. */
  size?: DelveSize;
  /** Timer override in seconds (tests / debugging only). Default: from the run size. */
  timerSeconds?: number;
  /** Challenge answer window override in seconds (tests only). Default: 15. */
  challengeSeconds?: number;
  /** Mid-fight disconnect wait override in seconds (tests only). Default: 5. */
  duelDisconnectSeconds?: number;
  /** Reconnect hold override in seconds (tests only). Default: 20. */
  reconnectSeconds?: number;
}

// Client -> server messages
export interface DelveMoveMessage {
  dir: Dir;
}
export interface DelveOpenMessage {
  /** Chest spot id (one of spotId / bagId is set). */
  spotId?: string;
  /** Loot bag id dropped by a defeated delver. */
  bagId?: string;
}
export interface DelveChallengeMessage {
  /** Session id of the delver to challenge (must be in the same room). */
  target: string;
}
export interface DelveChallengeRespondMessage {
  duelId: string;
  accept: boolean;
}
export interface DelveDuelActionMessage {
  duelId: string;
  action: unknown;
}

// Re-export the shared duel action / event shapes (engine is pure, server settles with it).
export type { DuelAction, DuelEvent, DuelStat, DuelBuffState } from '../src/engine/duel.ts';
import type { DuelAction, DuelEvent, DuelBuffState } from '../src/engine/duel.ts';

// Server -> client messages
export interface DelveWelcomeMessage {
  guestId: string;
  roomId: string;
  seed: string;
  size: DelveSize;
  theme: string;
  loot: LootEntry[];
  profileItems: Record<string, number>;
  result?: DelveResult;
  /** Active combat module on the server (same id as data/combat.json). */
  combat?: { id: string; name: string; version: string; fallback: boolean; notice?: string | null };
}
export interface DelveLootMessage {
  spotId: string;
  /** Set when a defeated delver's loot bag was opened. */
  bagId?: string;
  items: LootEntry[];
  loot: LootEntry[];
}
export interface DelveHurtMessage {
  damage: number;
  hp: number;
  enemy: string;
  name: string;
}
export interface DelveNoticeMessage {
  text: string;
}
export interface DelveRejectedMessage {
  reason: string;
  x: number;
  y: number;
  dir: Dir;
}
export interface DelveResultMessage extends DelveResult {
  guestId: string;
}
export interface DelveChallengePromptMessage {
  duelId: string;
  fromKey: string;
  fromGuestId: string;
  fromName: string;
  targetKey: string;
  expiresInMs: number;
}
export interface DelveChallengeResolvedMessage {
  duelId: string;
  accepted: boolean;
  reason: 'accepted' | 'declined' | 'expired' | 'cancelled';
  byName?: string;
}
/** One fighter in a player duel, as sent to both clients (the client only displays it). */
export interface DuelFighterView {
  key: string;
  guestId: string;
  playerName: string;
  charId: string;
  name: string;
  className: string;
  level: number;
  element: string;
  hp: number;
  maxHp: number;
  pp: number;
  maxPp: number;
  atk: number;
  def: number;
  spd: number;
  luck: number;
  gear: string;
  abilities: string[];
  items: Record<string, number>;
  defending: boolean;
  buffs: Partial<Record<'atk' | 'def' | 'spd', DuelBuffState>>;
}
export interface DelveDuelStartMessage {
  duelId: string;
  round: number;
  fighters: DuelFighterView[];
  /** Session ids that still have to choose an action for the current round. */
  awaiting: string[];
}
export type DuelUpdateOutcome = 'defeat' | 'fled' | 'forfeit' | 'timeout';
export interface DelveDuelUpdateMessage {
  duelId: string;
  round: number;
  events: DuelEvent[];
  fighters: DuelFighterView[];
  phase: 'active' | 'over';
  awaiting: string[];
  outcome?: DuelUpdateOutcome;
  winnerKey?: string;
  loserKey?: string;
  fledKey?: string;
  reason?: string;
}
export interface DelveDuelErrorMessage {
  duelId: string;
  message: string;
}
export interface DelveDuelView {
  id: string;
  phase: 'pending' | 'active' | string;
  challenger: string;
  target: string;
  challengerName: string;
  targetName: string;
  expiresAt: number;
  round: number;
  /** Session id that still has to choose an action this round ('' when none / pending). */
  awaiting: string;
}
export interface DelveBagView {
  id: string;
  x: number;
  y: number;
  ownerName: string;
  count: number;
  opened: boolean;
  openedBy: string;
}

/** Structural view of the decoded Colyseus room state used by the client. */
export interface DelvePlayerView {
  guestId: string;
  name: string;
  sprite: string;
  x: number;
  y: number;
  dir: string;
  step: number;
  hp: number;
  maxHp: number;
  weapon: string;
  armor: string;
  accessory: string;
  gear: string;
  connected: boolean;
  extracted: boolean;
  dead: boolean;
  resolved: boolean;
  lootCount: number;
  pp: number;
  maxPp: number;
  /** True while a challenge is pending or a duel is active. */
  inFight: boolean;
}
export interface DelveSpotView {
  id: string;
  x: number;
  y: number;
  opened: boolean;
  openedBy: string;
}
export interface DelveMonsterView {
  id: string;
  enemy: string;
  name: string;
  level: number;
  x: number;
  y: number;
  damage: number;
}
export interface DelveStateView {
  seed: string;
  size: string;
  place: string;
  era: string;
  theme: string;
  width: number;
  height: number;
  durationMs: number;
  remainingMs: number;
  endsAt: number;
  phase: 'active' | 'ended' | string;
  exitX: number;
  exitY: number;
  players: { forEach(cb: (p: DelvePlayerView, key: string) => void): void; get(key: string): DelvePlayerView | undefined; size: number };
  spots: { forEach(cb: (s: DelveSpotView, key: string) => void): void; get(key: string): DelveSpotView | undefined; size: number };
  monsters: { forEach(cb: (m: DelveMonsterView, key: string) => void): void; get(key: string): DelveMonsterView | undefined; size: number };
  duels: { forEach(cb: (d: DelveDuelView, key: string) => void): void; get(key: string): DelveDuelView | undefined; size: number };
  bags: { forEach(cb: (b: DelveBagView, key: string) => void): void; get(key: string): DelveBagView | undefined; size: number };
}

// ---------------------------------------------------------------------------
// Generated map shapes
// ---------------------------------------------------------------------------
export interface DelveRoomRect {
  x: number;
  y: number;
  w: number;
  h: number;
  cx: number;
  cy: number;
  floor: string;
}

export interface DelveLootSpot {
  id: string;
  x: number;
  y: number;
}

export interface DelveMonsterSpawn {
  id: string;
  x: number;
  y: number;
}

export interface DelveDoor {
  id: string;
  x: number;
  y: number;
}

export interface DelveMapMeta {
  seed: string;
  size: DelveSize;
  width: number;
  height: number;
  place: string;
  era: string;
  /** Full display name, e.g. "Flooded Temple, third age". */
  theme: string;
  timerSeconds: number;
}

export interface DelveGeneratedMap {
  meta: DelveMapMeta;
  /** Standard GameMap (32x32 tiles, tileset "verdant", existing tile ids). */
  map: GameMap;
  spawn: { x: number; y: number };
  /** Walkable tiles near spawn for joining players (in join order). */
  spawnSlots: { x: number; y: number }[];
  exit: { x: number; y: number };
  lootSpots: DelveLootSpot[];
  monsterSpawns: DelveMonsterSpawn[];
  doors: DelveDoor[];
  rooms: DelveRoomRect[];
}

// ---------------------------------------------------------------------------
// Seed -> theme, size, timer
// ---------------------------------------------------------------------------
/** One RNG stream per concern, so overriding the size never changes the theme. */
export function delveThemeFromSeed(seed: string): { place: string; era: string; theme: string } {
  const rng = makeRng(hashSeed(`theme:${seed}`));
  const place = pickOne(rng, DELVE_PLACES);
  const era = pickOne(rng, DELVE_ERAS);
  return { place, era, theme: `${place}, ${era}` };
}

export function delveSizeFromSeed(seed: string): DelveSize {
  const rng = makeRng(hashSeed(`size:${seed}`));
  const v = rng();
  return v < 0.3 ? 'small' : v < 0.7 ? 'medium' : 'large';
}

export function delveMetaFromSeed(seed: string, sizeOverride?: DelveSize): DelveMapMeta {
  const size = isDelveSize(sizeOverride) ? sizeOverride : delveSizeFromSeed(seed);
  const def = DELVE_SIZES[size];
  const theme = delveThemeFromSeed(seed);
  return {
    seed,
    size,
    width: def.width,
    height: def.height,
    place: theme.place,
    era: theme.era,
    theme: theme.theme,
    timerSeconds: def.timerSeconds,
  };
}

// ---------------------------------------------------------------------------
// Deterministic map generator
// ---------------------------------------------------------------------------
const ROOM_FLOORS = ['dungeon_floor', 'floor_stone', 'moss_floor', 'floor_cracked', 'vine_floor'];
const WALL_DECOR = ['torch_wall', 'window_stained', 'pillar', 'brazier', 'statue', 'bell_pillar'];
const DIRS_4: [number, number][] = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
];

function floorVariant(rng: () => number, base: string): string {
  if (base === 'dungeon_floor') return rng() < 0.18 ? 'dungeon_floor_alt' : base;
  if (base === 'floor_stone') return rng() < 0.25 ? 'floor_cracked' : base;
  if (base === 'moss_floor') return rng() < 0.3 ? 'vine_floor' : base;
  return base;
}

export function isDelveWalkable(map: GameMap, x: number, y: number): boolean {
  if (x < 0 || y < 0 || x >= map.width || y >= map.height) return false;
  return map.collision?.[y]?.[x] === 0;
}

/** BFS distances over walkable tiles. Extra `blocked` keys ("x,y") act as walls. */
export function delveDistances(map: GameMap, start: { x: number; y: number }, blocked?: Set<string>): Map<string, number> {
  const dist = new Map<string, number>();
  const key = (x: number, y: number) => `${x},${y}`;
  if (!isDelveWalkable(map, start.x, start.y) || blocked?.has(key(start.x, start.y))) return dist;
  const queue: { x: number; y: number }[] = [{ x: start.x, y: start.y }];
  dist.set(key(start.x, start.y), 0);
  while (queue.length) {
    const cur = queue.shift() as { x: number; y: number };
    const d = dist.get(key(cur.x, cur.y)) as number;
    for (const [dx, dy] of DIRS_4) {
      const nx = cur.x + dx;
      const ny = cur.y + dy;
      const k = key(nx, ny);
      if (dist.has(k) || blocked?.has(k)) continue;
      if (!isDelveWalkable(map, nx, ny)) continue;
      dist.set(k, d + 1);
      queue.push({ x: nx, y: ny });
    }
  }
  return dist;
}

function shuffle<T>(rng: () => number, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function weightedPick<T>(rng: () => number, items: T[], weight: (item: T) => number): T {
  let total = 0;
  for (const it of items) total += Math.max(0.0001, weight(it));
  let roll = rng() * total;
  for (const it of items) {
    roll -= Math.max(0.0001, weight(it));
    if (roll <= 0) return it;
  }
  return items[items.length - 1];
}

/**
 * Generate one delve map, fully deterministic from (seed, size).
 * Layout: non-overlapping rectangular rooms on a 32x32 grid, a corridor chain that
 * connects every room (nearest-neighbour order from room 0), extra loop corridors,
 * open gate doors at room thresholds, loot chests, monster spawn tiles and one exit portal
 * in the room farthest from the spawn (BFS distance).
 * Every tile id is an existing "verdant" tileset tile, so the client draws it with art it has.
 */
export function generateDelveMap(seed: string, sizeOverride?: DelveSize): DelveGeneratedMap {
  const meta = delveMetaFromSeed(seed, sizeOverride);
  const def = DELVE_SIZES[meta.size];
  const W = def.width;
  const H = def.height;
  const rng = makeRng(hashSeed(`map:${seed}:${meta.size}`));
  const ground: TileCell[] = new Array(W * H).fill('dungeon_wall');
  const detail: TileCell[] = new Array(W * H).fill(null);
  const overlay: TileCell[] = new Array(W * H).fill(null);
  const collision: number[][] = Array.from({ length: H }, () => new Array<number>(W).fill(1));
  const key = (x: number, y: number) => `${x},${y}`;
  const inb = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H;
  const setFloor = (x: number, y: number, tile: string) => {
    if (!inb(x, y)) return;
    ground[y * W + x] = tile;
    collision[y][x] = 0;
  };

  // 1. Rooms (non-overlapping, at least 1 wall tile between rooms).
  const rooms: DelveRoomRect[] = [];
  const overlaps = (x: number, y: number, w: number, h: number) =>
    rooms.some((o) => x <= o.x + o.w && x + w >= o.x && y <= o.y + o.h && y + h >= o.y);
  for (let attempt = 0; attempt < 900 && rooms.length < def.rooms; attempt++) {
    const shrink = attempt > 420;
    const w = shrink ? 5 + randInt(rng, 0, 2) : 5 + randInt(rng, 0, 4);
    const h = shrink ? 4 + randInt(rng, 0, 1) : 4 + randInt(rng, 0, 3);
    const x = randInt(rng, 2, W - w - 3);
    const y = randInt(rng, 2, H - h - 3);
    if (overlaps(x, y, w, h)) continue;
    rooms.push({ x, y, w, h, cx: x + Math.floor(w / 2), cy: y + Math.floor(h / 2), floor: pickOne(rng, ROOM_FLOORS) });
  }
  if (rooms.length < 2) throw new Error(`Delve generator could not place rooms for seed "${seed}" (${meta.size}).`);

  for (const r of rooms) {
    for (let yy = r.y; yy < r.y + r.h; yy++) {
      for (let xx = r.x; xx < r.x + r.w; xx++) setFloor(xx, yy, floorVariant(rng, r.floor));
    }
  }

  const inRoom = (x: number, y: number) => rooms.some((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);

  // 2. One small water pool in a room corner (never on a room centre, never blocking a door).
  const poolRooms = rooms.map((_, i) => i).filter((i) => rooms[i].w >= 7 && rooms[i].h >= 5);
  if (poolRooms.length) {
    const poolRoom = rooms[pickOne(rng, poolRooms)];
    const px = poolRoom.x + 1;
    const py = poolRoom.y + 1;
    for (let dy = 0; dy < 2; dy++) {
      for (let dx = 0; dx < 2; dx++) {
        const tx = px + dx;
        const ty = py + dy;
        if (tx === poolRoom.cx || ty === poolRoom.cy) continue;
        ground[ty * W + tx] = dx === 0 && dy === 0 ? 'water_deep' : 'water';
        collision[ty][tx] = 1;
      }
    }
  }

  // 3. Corridors.
  type CorridorLink = { a: number; b: number; tiles: { x: number; y: number }[] };
  const carveCorridor = (a: DelveRoomRect, b: DelveRoomRect): { x: number; y: number }[] => {
    const tiles: { x: number; y: number }[] = [];
    let x = a.cx;
    let y = a.cy;
    const visit = () => {
      if (inRoom(x, y)) return;
      tiles.push({ x, y });
      if (collision[y][x] === 1) setFloor(x, y, rng() < 0.35 ? 'floor_cracked' : 'floor_stone');
    };
    const stepX = () => {
      while (x !== b.cx) {
        x += Math.sign(b.cx - x);
        visit();
      }
    };
    const stepY = () => {
      while (y !== b.cy) {
        y += Math.sign(b.cy - y);
        visit();
      }
    };
    if (rng() < 0.5) {
      stepX();
      stepY();
    } else {
      stepY();
      stepX();
    }
    return tiles;
  };

  // Nearest-neighbour chain from room 0 guarantees a connected spanning tree.
  const order = [0];
  const remaining = new Set(rooms.map((_, i) => i).slice(1));
  while (remaining.size) {
    const last = rooms[order[order.length - 1]];
    let best = -1;
    let bestD = Infinity;
    for (const i of remaining) {
      const d = Math.abs(rooms[i].cx - last.cx) + Math.abs(rooms[i].cy - last.cy);
      if (d < bestD) {
        bestD = d;
        best = i;
      }
    }
    order.push(best);
    remaining.delete(best);
  }
  const links: CorridorLink[] = [];
  for (let i = 1; i < order.length; i++) {
    const a = order[i - 1];
    const b = order[i];
    links.push({ a, b, tiles: carveCorridor(rooms[a], rooms[b]) });
  }
  // Extra loops make the map less linear (medium / large).
  const linkPairs = new Set(links.map((l) => `${Math.min(l.a, l.b)}-${Math.max(l.a, l.b)}`));
  let loopsAdded = 0;
  for (let attempt = 0; attempt < 40 && loopsAdded < def.loops; attempt++) {
    const a = randInt(rng, 0, rooms.length - 1);
    const b = randInt(rng, 0, rooms.length - 1);
    if (a === b) continue;
    const pair = `${Math.min(a, b)}-${Math.max(a, b)}`;
    if (linkPairs.has(pair)) continue;
    if (Math.abs(rooms[a].cx - rooms[b].cx) + Math.abs(rooms[a].cy - rooms[b].cy) < 4) continue;
    linkPairs.add(pair);
    carveCorridor(rooms[a], rooms[b]);
    loopsAdded += 1;
  }

  // 4. Open doors (gate props) on the corridor tile just outside a room threshold.
  const doors: DelveDoor[] = [];
  const doorTiles = new Set<string>();
  for (const link of links) {
    if (doors.length >= def.doors) break;
    const target = rooms[link.b];
    let found: { x: number; y: number } | null = null;
    for (let i = link.tiles.length - 1; i >= 0; i--) {
      const t = link.tiles[i];
      if (doorTiles.has(key(t.x, t.y))) continue;
      const adjacentToRoom = DIRS_4.some(([dx, dy]) => {
        const nx = t.x + dx;
        const ny = t.y + dy;
        return nx >= target.x && nx < target.x + target.w && ny >= target.y && ny < target.y + target.h;
      });
      if (adjacentToRoom) {
        found = t;
        break;
      }
    }
    if (!found) continue;
    doorTiles.add(key(found.x, found.y));
    doors.push({ id: `door_${doors.length + 1}`, x: found.x, y: found.y });
  }

  // 5. Wall decoration (solid wall tiles only, never walkable tiles).
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      if (collision[y][x] !== 1 || ground[y * W + x] !== 'dungeon_wall') continue;
      const touchesRoom = DIRS_4.some(([dx, dy]) => {
        const nx = x + dx;
        const ny = y + dy;
        return nx >= 0 && ny >= 0 && nx < W && ny < H && collision[ny][nx] === 0 && inRoom(nx, ny);
      });
      if (touchesRoom && rng() < 0.14) overlay[y * W + x] = pickOne(rng, WALL_DECOR);
    }
  }

  // 6. Spawn + spawn slots (first walkable tiles discovered from the spawn, in BFS order).
  const spawn = { x: rooms[0].cx, y: rooms[0].cy };
  const spawnSlots: { x: number; y: number }[] = [];
  {
    const seen = new Set<string>([key(spawn.x, spawn.y)]);
    const queue = [{ x: spawn.x, y: spawn.y }];
    while (queue.length && spawnSlots.length < DELVE_MAX_PLAYERS) {
      const cur = queue.shift() as { x: number; y: number };
      spawnSlots.push(cur);
      for (const [dx, dy] of DIRS_4) {
        const nx = cur.x + dx;
        const ny = cur.y + dy;
        const k = key(nx, ny);
        if (seen.has(k) || collision[ny]?.[nx] !== 0) continue;
        seen.add(k);
        queue.push({ x: nx, y: ny });
      }
    }
  }

  // 7. Exit portal: centre of the room farthest from spawn (walkable BFS distance).
  const probeMap: GameMap = {
    id: `delve-${seed}`,
    name: meta.theme,
    tileset: 'verdant',
    width: W,
    height: H,
    layers: { ground, detail, overlay },
    collision,
    spawn: { x: spawn.x, y: spawn.y, direction: 'down' },
    objects: [],
    entities: [],
    warps: [],
  };
  const dist = delveDistances(probeMap, spawn);
  let exitRoomIndex = 0;
  let bestDist = -1;
  for (let i = 0; i < rooms.length; i++) {
    if (i === 0) continue;
    const d = dist.get(key(rooms[i].cx, rooms[i].cy));
    if (d !== undefined && d > bestDist) {
      bestDist = d;
      exitRoomIndex = i;
    }
  }
  if (exitRoomIndex === 0) exitRoomIndex = rooms.length - 1;
  const exitRoom = rooms[exitRoomIndex];
  const exit = { x: exitRoom.cx, y: exitRoom.cy };
  detail[exit.y * W + exit.x] = 'rug_gold';

  // 8. Loot spots (chests) in the inner ring of non-spawn rooms.
  const lootSpots: DelveLootSpot[] = [];
  const lootTiles = new Set<string>();
  {
    const nearExit = new Set<string>();
    nearExit.add(key(exit.x, exit.y));
    for (const [dx, dy] of DIRS_4) nearExit.add(key(exit.x + dx, exit.y + dy));

    const roomOrder = shuffle(rng, rooms.map((_, i) => i).filter((i) => i !== 0));
    const candidates = new Map<number, { x: number; y: number }[]>();
    for (const i of roomOrder) {
      const r = rooms[i];
      const arr: { x: number; y: number }[] = [];
      for (let yy = r.y + 1; yy < r.y + r.h - 1; yy++) {
        for (let xx = r.x + 1; xx < r.x + r.w - 1; xx++) {
          if (collision[yy][xx] !== 0) continue;
          if (doorTiles.has(key(xx, yy)) || nearExit.has(key(xx, yy))) continue;
          arr.push({ x: xx, y: yy });
        }
      }
      candidates.set(i, shuffle(rng, arr));
    }
    let guard = 0;
    while (lootSpots.length < def.loot && guard < 64) {
      guard += 1;
      let placed = false;
      for (const i of roomOrder) {
        if (lootSpots.length >= def.loot) break;
        const arr = candidates.get(i) as { x: number; y: number }[];
        while (arr.length) {
          const p = arr.pop() as { x: number; y: number };
          const k = key(p.x, p.y);
          if (lootTiles.has(k) || nearExit.has(k)) continue;
          lootTiles.add(k);
          lootSpots.push({ id: `loot_${lootSpots.length + 1}`, x: p.x, y: p.y });
          placed = true;
          break;
        }
      }
      if (!placed) break;
    }
  }

  // 9. Monster spawns: walkable room tiles away from loot spots (chests) and the exit.
  const monsterSpawns: DelveMonsterSpawn[] = [];
  {
    const forbidden = new Set<string>();
    for (const spot of lootSpots) {
      forbidden.add(key(spot.x, spot.y));
      for (const [dx, dy] of DIRS_4) forbidden.add(key(spot.x + dx, spot.y + dy));
    }
    forbidden.add(key(exit.x, exit.y));
    for (const [dx, dy] of DIRS_4) forbidden.add(key(exit.x + dx, exit.y + dy));

    const roomOrder = shuffle(rng, rooms.map((_, i) => i).filter((i) => i !== 0));
    const candidates = new Map<number, { x: number; y: number }[]>();
    for (const i of roomOrder) {
      const r = rooms[i];
      const arr: { x: number; y: number }[] = [];
      for (let yy = r.y + 1; yy < r.y + r.h - 1; yy++) {
        for (let xx = r.x + 1; xx < r.x + r.w - 1; xx++) {
          if (collision[yy][xx] !== 0) continue;
          if (forbidden.has(key(xx, yy)) || lootTiles.has(key(xx, yy)) || doorTiles.has(key(xx, yy))) continue;
          arr.push({ x: xx, y: yy });
        }
      }
      candidates.set(i, shuffle(rng, arr));
    }
    const monsterTiles = new Set<string>();
    let guard = 0;
    while (monsterSpawns.length < def.monsters && guard < 64) {
      guard += 1;
      let placed = false;
      for (const i of roomOrder) {
        if (monsterSpawns.length >= def.monsters) break;
        const arr = candidates.get(i) as { x: number; y: number }[];
        while (arr.length) {
          const p = arr.pop() as { x: number; y: number };
          const k = key(p.x, p.y);
          if (monsterTiles.has(k)) continue;
          // Keep spawns apart by at least one tile (Manhattan distance > 1).
          const tooClose = DIRS_4.some(([dx, dy]) => monsterTiles.has(key(p.x + dx, p.y + dy)));
          if (tooClose) continue;
          monsterTiles.add(k);
          monsterSpawns.push({ id: `mon_${monsterSpawns.length + 1}`, x: p.x, y: p.y });
          placed = true;
          break;
        }
      }
      if (!placed) break;
    }
  }

  const entities = [
    ...lootSpots.map((s) => ({ id: s.id, kind: 'chest', x: s.x, y: s.y })),
    { id: 'exit_portal', kind: 'portal', x: exit.x, y: exit.y, label: 'Exit Portal' },
  ];
  const objects = doors.map((d) => ({ id: d.id, kind: 'gate', x: d.x, y: d.y, opened: true, label: 'Threshold Door' }));

  const map: GameMap = {
    id: `delve-${seed}`,
    name: meta.theme,
    region: 'The Unwritten',
    tileset: 'verdant',
    width: W,
    height: H,
    layers: { ground, detail, overlay },
    collision,
    dark: true,
    ambient: 0.42,
    spawn: { x: spawn.x, y: spawn.y, direction: 'down' },
    objects,
    entities,
    warps: [],
  };

  return { meta, map, spawn, spawnSlots, exit, lootSpots, monsterSpawns, doors, rooms };
}
