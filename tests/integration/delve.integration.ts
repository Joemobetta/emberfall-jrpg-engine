/**
 * Integration test: two Colyseus clients in Node share one DelveRoom.
 *
 *   npm run test:online
 *
 * Starts the real delve server (server/src/index.ts) on 127.0.0.1:2599, then:
 *  1. both clients join the same room (fixed seed + small size for a known map)
 *  2. both see the other player's position, facing, hp and gear summary
 *  3. both see the other move; the server rejects a speed burst
 *  4. one opens a chest, both see it opened, the chest rolls once per run
 *  5. the opener drops the socket and reconnects with the same run and loot
 *  6. the opener reaches the exit and extracts; kept loot goes into the profile
 *  7. leaving removes the player; the empty room is disposed and a new run is fresh
 */
import { spawn, type ChildProcess } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client, type Room } from '@colyseus/sdk';
import {
  DELVE_ROOM_NAME,
  DELVE_STEP_MS,
  generateDelveMap,
  isDelveWalkable,
  type DelveGeneratedMap,
  type DelveResultMessage,
  type DelveStateView,
} from '../../shared/delve';
import type { Dir } from '../../src/engine/types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.DELVE_TEST_PORT || 2599);
const HTTP_URL = `http://127.0.0.1:${PORT}`;
const WS_URL = `ws://127.0.0.1:${PORT}`;
const SEED = 'integration-seed';

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

function assert(cond: unknown, message: string): asserts cond {
  if (!cond) throw new Error(`ASSERT FAILED: ${message}`);
}

async function waitFor(cond: () => boolean, what: string, timeoutMs = 6000): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (cond()) return;
    await sleep(20);
  }
  throw new Error(`Timed out waiting for: ${what}`);
}

function log(message: string): void {
  console.log(`  ok  ${message}`);
}

// ---------------------------------------------------------------------------
// Server process
// ---------------------------------------------------------------------------
let serverProc: ChildProcess | null = null;
let serverLog = '';

function startServer(): void {
  const tsxCli = path.join(ROOT, 'server', 'node_modules', 'tsx', 'dist', 'cli.mjs');
  serverProc = spawn(process.execPath, [tsxCli, 'server/src/index.ts'], {
    cwd: ROOT,
    env: { ...process.env, DELVE_PORT: String(PORT), DELVE_HOST: '127.0.0.1' },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  serverProc.stdout?.on('data', (d) => {
    serverLog += d.toString();
  });
  serverProc.stderr?.on('data', (d) => {
    serverLog += d.toString();
  });
}

async function stopServer(): Promise<void> {
  const proc = serverProc;
  serverProc = null;
  if (!proc || proc.exitCode !== null) return;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        /* ignore */
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      clearTimeout(timer);
      resolve();
    }
  });
}

async function waitForServer(): Promise<void> {
  const start = Date.now();
  while (Date.now() - start < 25000) {
    if (serverProc?.exitCode !== null && serverProc?.exitCode !== undefined) {
      throw new Error(`Delve server exited early (code ${serverProc.exitCode}).\n${serverLog}`);
    }
    try {
      const res = await fetch(`${HTTP_URL}/health`);
      if (res.ok) {
        const body = (await res.json()) as { ok?: boolean; room?: string };
        if (body.ok && body.room === DELVE_ROOM_NAME) return;
      }
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error(`Delve server did not become healthy on ${HTTP_URL}.\n${serverLog}`);
}

// ---------------------------------------------------------------------------
// Message recorder
// ---------------------------------------------------------------------------
type MessageBag = Record<string, any[]>;

function collect(room: Room<any, DelveStateView>): MessageBag {
  const bag: MessageBag = { welcome: [], loot: [], hurt: [], notice: [], result: [], moveRejected: [] };
  for (const type of Object.keys(bag)) {
    room.onMessage(type, (payload: any) => {
      bag[type].push(payload);
    });
  }
  return bag;
}

// ---------------------------------------------------------------------------
// Path helpers (same shared generator as the server)
// ---------------------------------------------------------------------------
interface Point {
  x: number;
  y: number;
}

const key = (x: number, y: number): string => `${x},${y}`;
const DIRS: { dir: Dir; dx: number; dy: number }[] = [
  { dir: 'right', dx: 1, dy: 0 },
  { dir: 'left', dx: -1, dy: 0 },
  { dir: 'down', dx: 0, dy: 1 },
  { dir: 'up', dx: 0, dy: -1 },
];

function dirBetween(from: Point, to: Point): Dir | null {
  for (const d of DIRS) if (from.x + d.dx === to.x && from.y + d.dy === to.y) return d.dir;
  return null;
}

/** BFS path for the integration client: avoids walls, chests, monster tiles and (if possible) monster sides. */
function findPath(gen: DelveGeneratedMap, from: Point, to: Point, avoidMonsters = true): Point[] | null {
  const map = gen.map;
  const solid = new Set<string>();
  for (const s of gen.lootSpots) solid.add(key(s.x, s.y));
  for (const m of gen.monsterSpawns) solid.add(key(m.x, m.y));
  const nearMonster = (x: number, y: number): boolean => DIRS.some((d) => solid.has(key(x + d.dx, y + d.dy)) && !gen.lootSpots.some((s) => s.x === x + d.dx && s.y === y + d.dy));
  const blocked = (x: number, y: number): boolean => {
    if (!isDelveWalkable(map, x, y)) return true;
    if (solid.has(key(x, y))) return true;
    return false;
  };
  const run = (avoid: boolean): Point[] | null => {
    const prev = new Map<string, string | null>();
    const start = key(from.x, from.y);
    prev.set(start, null);
    const queue: Point[] = [{ ...from }];
    let head = 0;
    while (head < queue.length) {
      const cur = queue[head++];
      if (cur.x === to.x && cur.y === to.y) {
        const out: Point[] = [];
        let k: string | null = key(to.x, to.y);
        while (k) {
          const [px, py] = k.split(',').map(Number);
          out.push({ x: px, y: py });
          const parent = prev.get(k);
          k = parent === undefined ? null : parent;
        }
        out.reverse();
        return out.slice(1);
      }
      for (const d of DIRS) {
        const nx = cur.x + d.dx;
        const ny = cur.y + d.dy;
        const nk = key(nx, ny);
        if (prev.has(nk)) continue;
        if (blocked(nx, ny)) continue;
        if (avoid && nearMonster(nx, ny) && !(nx === to.x && ny === to.y)) continue;
        prev.set(nk, key(cur.x, cur.y));
        queue.push({ x: nx, y: ny });
      }
    }
    return null;
  };
  return run(avoidMonsters) ?? (avoidMonsters ? run(false) : null);
}

function playerOf(room: Room<any, DelveStateView>, keyId: string): any {
  return (room.state.players as any).get(keyId);
}

function findPlayerByGuest(room: Room<any, DelveStateView>, guestId: string): { key: string; p: any } | null {
  let found: { key: string; p: any } | null = null;
  (room.state.players as any).forEach((p: any, k: string) => {
    if (p.guestId === guestId) found = { key: k, p };
  });
  return found;
}

/** Walk a client along a tile path with normal `move` messages, waiting for the server state to confirm each step. */
async function walkPath(room: Room<any, DelveStateView>, sessionId: string, tiles: Point[]): Promise<void> {
  for (const step of tiles) {
    const me = playerOf(room, sessionId);
    assert(me, 'client player must exist while walking');
    const dir = dirBetween({ x: me.x, y: me.y }, step);
    assert(dir, `tiles must be adjacent: ${me.x},${me.y} -> ${step.x},${step.y}`);
    room.send('move', { dir });
    await waitFor(() => {
      const p = playerOf(room, sessionId);
      return !!p && p.x === step.x && p.y === step.y;
    }, `server confirms move to ${step.x},${step.y}`);
    // Client walk speed is 170 ms per tile; the server allows 3 steps per 400 ms window.
    await sleep(Math.max(135, DELVE_STEP_MS - 35));
  }
}

async function main(): Promise<void> {
  startServer();
  try {
    await waitForServer();
    console.log('Delve server is up on', HTTP_URL);

    // The generated map is deterministic from the seed + size sent in the create options.
    const gen = generateDelveMap(SEED, 'small');
    const meta = gen.meta;

    const clientA = new Client(WS_URL);
    const clientB = new Client(WS_URL);
    const clientC = new Client(WS_URL);

    // --- 1. Two clients join the same room ---------------------------------
    const roomA = await clientA.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
      seed: SEED,
      size: 'small',
      timerSeconds: 300,
      guestId: 'guest_ava',
      name: 'Ava',
      sprite: 'rin',
      gear: { weapon: 'wanderers_blade', armor: 'cloth_tunic' },
    });
    const bagA = collect(roomA);
    await waitFor(() => !!roomA.state && roomA.state.seed === SEED && (roomA.state.players as any)?.size === 1, 'first room state on A');
    const stateA = roomA.state;
    assert(stateA.seed === SEED, `room seed must be the requested seed (got ${stateA.seed})`);
    assert(stateA.size === 'small', `room size must be small (got ${stateA.size})`);
    assert(stateA.theme === meta.theme, `theme must match shared meta ${meta.theme} (got ${stateA.theme})`);
    assert(stateA.durationMs === 300000, `timer override must be used (got ${stateA.durationMs})`);
    assert(stateA.remainingMs > 290000 && stateA.remainingMs <= 300000, 'server must own the countdown');
    assert(stateA.phase === 'active', 'new room must be active');
    assert(stateA.exitX === gen.exit.x && stateA.exitY === gen.exit.y, 'exit must match generated map');
    assert((stateA.spots as any).size === gen.lootSpots.length, 'state must list every generated chest');
    assert((stateA.monsters as any).size === gen.monsterSpawns.length, 'state must list every monster spawn');
    // Monster spawns hold a monster key from the existing enemy list, with damage from its level.
    (stateA.monsters as any).forEach((m: any) => {
      assert(['moss_slime', 'gloom_bat', 'hollow_bellringer'].includes(m.enemy), `monster key ${m.enemy} must come from data/enemies.json`);
      assert(m.damage === 8 + m.level * 2, 'monster damage must derive from level');
      assert(m.enemy !== 'hollow_bellringer', 'delve spawns should not use the boss');
    });
    log('room created on the server with seed, theme, size, timer, chests, monsters and exit');

    const roomB = await clientB.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
      guestId: 'guest_bram',
      name: 'Bram',
      sprite: 'mira',
      gear: { weapon: 'wanderers_blade' },
    });
    const bagB = collect(roomB);
    assert(roomB.roomId === roomA.roomId, `second client must join the same room (${roomA.roomId} vs ${roomB.roomId})`);
    await waitFor(() => (roomA.state.players as any)?.size === 2 && (roomB.state?.players as any)?.size === 2, 'both clients see two players');
    await waitFor(() => bagA.welcome.length >= 1 && bagB.welcome.length >= 1, 'welcome messages');

    const aInB = findPlayerByGuest(roomB, 'guest_ava');
    const bInA = findPlayerByGuest(roomA, 'guest_bram');
    assert(aInB && aInB.p.name === 'Ava', 'B must see A by display name');
    assert(bInA && bInA.p.name === 'Bram', 'A must see B by display name');
    assert(String(aInB.p.gear).includes('Blade') && String(aInB.p.gear).includes('Tunic'), `A gear summary must be synced (got "${aInB.p.gear}")`);
    assert(aInB.p.hp === 80 && aInB.p.maxHp === 80, 'players join with full hp');
    assert(aInB.p.x !== bInA.p.x || aInB.p.y !== bInA.p.y, 'players spawn on different tiles');
    assert(isDelveWalkable(gen.map, aInB.p.x, aInB.p.y), 'A spawns on a walkable tile');
    const keyA = roomA.sessionId;
    const keyB = roomB.sessionId;
    assert(bagA.welcome[0].guestId === 'guest_ava' && bagA.welcome[0].seed === SEED, 'welcome carries guest id and seed');
    await waitFor(() => bagA.notice.some((n) => /Bram entered the delve/.test(n.text || '')), 'join notice to the other player');
    log('both clients are in one room, see each other (position, facing, hp, gear summary) and get join notices');

    // --- 2. Both see the other move ----------------------------------------
    const aStart = { x: playerOf(roomA, keyA).x, y: playerOf(roomA, keyA).y };
    let stepA: { to: Point; dir: Dir } | null = null;
    for (const d of DIRS) {
      const nx = aStart.x + d.dx;
      const ny = aStart.y + d.dy;
      const isChest = gen.lootSpots.some((s) => s.x === nx && s.y === ny);
      const isMonster = gen.monsterSpawns.some((m) => m.x === nx && m.y === ny);
      if (isDelveWalkable(gen.map, nx, ny) && !isChest && !isMonster) {
        stepA = { to: { x: nx, y: ny }, dir: d.dir };
        break;
      }
    }
    assert(stepA, 'A must have at least one free adjacent tile at spawn');
    roomA.send('move', { dir: stepA.dir });
    await waitFor(() => {
      const p = findPlayerByGuest(roomB, 'guest_ava');
      return !!p && p.p.x === stepA!.to.x && p.p.y === stepA!.to.y && p.p.dir === stepA!.dir;
    }, 'B sees A step on its tile with facing');
    assert(playerOf(roomA, keyA).x === stepA.to.x && playerOf(roomA, keyA).y === stepA.to.y, 'A sees its own step');
    const facingInB = findPlayerByGuest(roomB, 'guest_ava')!.p.dir;
    assert(facingInB === stepA.dir, 'facing is synced');
    log('A moved one tile and B saw the new tile + facing');

    await sleep(450);
    const bBefore = { x: playerOf(roomB, keyB).x, y: playerOf(roomB, keyB).y };
    let stepB: { to: Point; dir: Dir } | null = null;
    for (const d of DIRS) {
      const nx = bBefore.x + d.dx;
      const ny = bBefore.y + d.dy;
      const isChest = gen.lootSpots.some((s) => s.x === nx && s.y === ny);
      const isMonster = gen.monsterSpawns.some((m) => m.x === nx && m.y === ny);
      const isA = stepA.to.x === nx && stepA.to.y === ny;
      if (isDelveWalkable(gen.map, nx, ny) && !isChest && !isMonster && !isA) {
        stepB = { to: { x: nx, y: ny }, dir: d.dir };
        break;
      }
    }
    assert(stepB, 'B must have a free adjacent tile at spawn');
    roomB.send('move', { dir: stepB.dir });
    await waitFor(() => {
      const p = findPlayerByGuest(roomA, 'guest_bram');
      return !!p && p.p.x === stepB!.to.x && p.p.y === stepB!.to.y;
    }, 'A sees B step');
    log('B moved one tile and A saw it');

    // --- 3. Server rejects a speed burst (no teleporting) ------------------
    await sleep(450);
    const aNow = { x: playerOf(roomA, keyA).x, y: playerOf(roomA, keyA).y };
    let freeDir: Dir = 'down';
    for (const d of DIRS) {
      const nx = aNow.x + d.dx;
      const ny = aNow.y + d.dy;
      const solid = gen.lootSpots.some((s) => s.x === nx && s.y === ny) || gen.monsterSpawns.some((m) => m.x === nx && m.y === ny);
      const blockedByB = stepB.to.x === nx && stepB.to.y === ny;
      if (isDelveWalkable(gen.map, nx, ny) && !solid && !blockedByB) {
        freeDir = d.dir;
        break;
      }
    }
    const rejectionsBefore = bagA.moveRejected.length;
    for (let i = 0; i < 5; i++) roomA.send('move', { dir: freeDir });
    await waitFor(() => bagA.moveRejected.length > rejectionsBefore, 'moveRejected for a speed burst');
    assert(bagA.moveRejected.some((r) => String(r.reason).startsWith('rate-')), 'burst must be rejected by the rate check');
    await sleep(250);
    const afterBurst = playerOf(roomA, keyA);
    const advances = Math.abs(afterBurst.x - aNow.x) + Math.abs(afterBurst.y - aNow.y);
    assert(advances <= 1, `a 5-message burst may move at most one tile (moved ${advances})`);
    log('speed burst rejected by the server (rate check), position stayed one tile at most');

    // --- 4. Chest: roll once on the server, both see it opened ------------
    const aPos = { x: playerOf(roomA, keyA).x, y: playerOf(roomA, keyA).y };
    let chosen: { spot: { id: string; x: number; y: number }; side: Point; path: Point[] } | null = null;
    for (const spot of gen.lootSpots) {
      for (const d of DIRS) {
        const side = { x: spot.x + d.dx, y: spot.y + d.dy };
        if (!isDelveWalkable(gen.map, side.x, side.y)) continue;
        if (gen.lootSpots.some((s) => s.x === side.x && s.y === side.y)) continue;
        if (gen.monsterSpawns.some((m) => m.x === side.x && m.y === side.y)) continue;
        if (side.x === stepB.to.x && side.y === stepB.to.y) continue; // B is standing there, keep paths clear
        const path = findPath(gen, aPos, side, true);
        if (path && path.length <= 70) {
          chosen = { spot, side, path };
          break;
        }
      }
      if (chosen) break;
    }
    assert(chosen, 'A must be able to reach a side tile of some chest');
    await walkPath(roomA, keyA, chosen.path);
    const standA = playerOf(roomA, keyA);
    assert(standA.x === chosen.side.x && standA.y === chosen.side.y, 'A stands next to the chosen chest');
    assert(standA.hp === 80, `path should avoid monsters so A is at full hp (hp ${standA.hp})`);

    // Opening from too far is refused: B (still at spawn, far away) tries the same chest.
    if (Math.abs(playerOf(roomB, keyB).x - chosen.spot.x) + Math.abs(playerOf(roomB, keyB).y - chosen.spot.y) > 1) {
      roomB.send('open', { spotId: chosen.spot.id });
      await waitFor(() => bagB.notice.some((n) => /Move next to the chest/.test(n.text || '')), 'far open refusal');
      assert(!(roomB.state.spots as any).get(chosen.spot.id).opened, 'far open must not open the chest');
      log('opening a chest from far away is refused');
    }

    roomA.send('open', { spotId: chosen.spot.id });
    await waitFor(() => bagA.loot.length >= 1, 'loot message to the opener');
    const lootMsg = bagA.loot[0];
    assert(lootMsg.spotId === chosen.spot.id, 'loot message names the spot');
    assert(Array.isArray(lootMsg.items) && lootMsg.items.length >= 1 && lootMsg.items.length <= 2, 'chest rolls 1-2 loot entries');
    for (const item of lootMsg.items) {
      assert(['item', 'equipment', 'tool'].includes(item.kind), 'loot entry kind must be valid');
      assert(typeof item.id === 'string' && item.id.length > 0, 'loot entry id');
      assert(typeof item.name === 'string' && item.name.length > 0, 'loot entry display name');
      assert(item.count >= 1, 'loot entry count');
    }
    await waitFor(() => {
      const a = (roomA.state.spots as any).get(chosen!.spot.id);
      const b = (roomB.state.spots as any).get(chosen!.spot.id);
      return a?.opened === true && b?.opened === true;
    }, 'both clients see the chest opened');
    assert((roomB.state.spots as any).get(chosen.spot.id).openedBy === 'Ava', 'openedBy shows who opened it');
    const openedInB = findPlayerByGuest(roomB, 'guest_ava')!.p;
    assert(openedInB.lootCount === lootMsg.loot.reduce((s: number, e: any) => s + e.count, 0) && openedInB.lootCount >= 1, 'B sees the opener loot count');
    log(`both clients see the chest opened by Ava (loot: ${lootMsg.items.map((e: any) => `${e.name} x${e.count}`).join(', ')})`);

    // The roll happens once per run: opening the same spot again gives no new loot.
    roomA.send('open', { spotId: chosen.spot.id });
    await waitFor(() => bagA.notice.some((n) => /already empty/.test(n.text || '')), 'already-empty notice');
    await sleep(150);
    assert(bagA.loot.length === 1, 'a second open must not roll again');
    const lootCountAfter = findPlayerByGuest(roomB, 'guest_ava')!.p.lootCount;
    assert(lootCountAfter === openedInB.lootCount, 'loot count must not change on a second open');
    log('re-opening the same chest rolls nothing (once per run)');

    // A chest tile is solid: stepping into it is refused by the server.
    const intoChest = dirBetween({ x: standA.x, y: standA.y }, { x: chosen.spot.x, y: chosen.spot.y });
    assert(intoChest, 'A is beside the chest');
    const rejectedBefore = bagA.moveRejected.length;
    roomA.send('move', { dir: intoChest });
    await waitFor(() => bagA.moveRejected.slice(rejectedBefore).some((r) => r.reason === 'blocked'), 'blocked move into chest');
    const stillA = playerOf(roomA, keyA);
    assert(stillA.x === standA.x && stillA.y === standA.y, 'blocked move must not change the tile');
    log('walking into a chest tile is refused by the server');

    // --- 5. Drop and reconnect keeps the run and the loot ------------------
    const welcomeCountBefore = bagA.welcome.length;
    const transport = (roomA as any).connection?.transport;
    const ws = transport?.ws;
    assert(ws && typeof ws.close === 'function', 'client transport exposes a WebSocket to simulate a network drop');
    // The SDK only auto-reconnects rooms that have been up for 5 s; the feature is the same, skip the wait.
    (roomA as any).reconnection.minUptime = 0;
    let dropped = false;
    let reconnected = false;
    (roomA as any).onDrop(() => {
      dropped = true;
    });
    (roomA as any).onReconnect(() => {
      reconnected = true;
    });
    ws.close();
    await waitFor(() => dropped, 'client notices the dropped connection');
    await waitFor(() => reconnected, 'client auto-reconnects inside the grace period', 10000);
    await waitFor(() => bagA.welcome.length > welcomeCountBefore, 'welcome resent after reconnect');
    const welcomeAfter = bagA.welcome[bagA.welcome.length - 1];
    assert(welcomeAfter.loot.reduce((s: number, e: any) => s + e.count, 0) === openedInB.lootCount, 'reconnect keeps run loot');
    const reconnectedA = playerOf(roomA, keyA);
    assert(!!reconnectedA, 'reconnected client still owns its player');
    assert(reconnectedA.x === standA.x && reconnectedA.y === standA.y, 'reconnect keeps position');
    assert((roomB.state.spots as any).get(chosen.spot.id).opened === true, 'opened chest stays opened after reconnect');
    log('dropped socket reconnected: seat, position and run loot survived');

    // --- 6. Extract through the exit portal --------------------------------
    const aNow2 = { x: reconnectedA.x, y: reconnectedA.y };
    let exitPath = findPath(gen, aNow2, gen.exit, true);
    if (!exitPath) exitPath = findPath(gen, aNow2, gen.exit, false);
    assert(exitPath, 'the exit must be reachable from the chest side');
    await walkPath(roomA, keyA, exitPath);
    await waitFor(() => bagA.result.length >= 1, 'result message to the extractor');
    const result = bagA.result[0] as DelveResultMessage;
    assert(result.outcome === 'extracted', `stepping on the exit must extract (got ${result.outcome})`);
    assert(Array.isArray(result.kept) && result.kept.length >= 1, 'extracted player keeps the run loot');
    assert(result.lost.length === 0, 'extracted player loses nothing');
    const keptCount = result.kept.reduce((s, e) => s + e.count, 0);
    assert(keptCount === openedInB.lootCount, 'kept loot equals the items collected this run');
    for (const entry of result.kept) {
      assert(result.profileItems[entry.id] >= entry.count, `profile bank must include ${entry.id}`);
    }
    await waitFor(() => findPlayerByGuest(roomB, 'guest_ava')?.p.extracted === true, 'B sees A as extracted');
    assert(findPlayerByGuest(roomA, 'guest_ava')!.p.extracted === true, 'A sees itself as extracted');
    assert(findPlayerByGuest(roomB, 'guest_ava')!.p.resolved === true, 'B sees A as resolved');
    log(`A extracted through the exit portal and kept ${keptCount} item(s); B saw the extraction`);

    // --- 7. Leave, rejoin with the same guest id, empty room disposal ------
    const aKey = keyA;
    await roomA.leave();
    await waitFor(() => (roomB.state.players as any).size === 1 && !playerOf(roomB, aKey), 'B sees A leave');
    log('consented leave removes the player from the room for the other client');

    const clientA2 = new Client(WS_URL);
    const roomA2 = await clientA2.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, { guestId: 'guest_ava', name: 'Ava', sprite: 'rin' });
    const bagA2 = collect(roomA2);
    await waitFor(() => bagA2.welcome.length >= 1, 'welcome on rejoin');
    assert(roomA2.roomId === roomB.roomId, 'rejoin with the same guest id enters the still-active delve');
    const rejoinedBank = bagA2.welcome[0].profileItems || {};
    for (const entry of result.kept) {
      assert((rejoinedBank[entry.id] || 0) >= entry.count, `rejoin welcome returns profile bank for ${entry.id}`);
    }
    await waitFor(() => (roomB.state.players as any).size === 2, 'B sees the rejoined player');
    await roomA2.leave();
    await waitFor(() => (roomB.state.players as any).size === 1, 'rejoined player left again');

    // Last player leaves: the room must dispose, so a new join creates a fresh run.
    const oldRoomId = roomB.roomId;
    await roomB.leave();
    await sleep(900);
    const roomC = await clientC.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
      seed: SEED,
      size: 'small',
      timerSeconds: 300,
      guestId: 'guest_cara',
      name: 'Cara',
      sprite: 'tobin',
    });
    assert(roomC.roomId !== oldRoomId, `empty room must be disposed; new join must create a new room (${roomC.roomId} vs ${oldRoomId})`);
    await waitFor(() => !!roomC.state && (roomC.state.players as any)?.size === 1, 'fresh room has only the new player');
    assert(roomC.state.phase === 'active', 'fresh room is active');
    let anyOpened = false;
    (roomC.state.spots as any).forEach((s: any) => {
      if (s.opened) anyOpened = true;
    });
    assert(!anyOpened, 'fresh room must have all chests unopened');
    assert(roomC.state.exitX === gen.exit.x && roomC.state.exitY === gen.exit.y, 'same seed rebuilds the same generated map');
    await roomC.leave();
    log('profile bank returned on rejoin; empty room disposed and the next join got a fresh run');

    // Stop the server cleanly at the end.
    await sleep(200);
    console.log('\nDelve integration test passed.');
  } catch (err) {
    console.error('\nDelve integration test FAILED:', err);
    if (serverLog) console.error('--- server log ---\n' + serverLog.slice(-4000));
    process.exitCode = 1;
  } finally {
    await stopServer();
  }
}

process.on('SIGINT', () => {
  void stopServer().then(() => process.exit(130));
});

await main();
process.exit(process.exitCode ?? 0);
