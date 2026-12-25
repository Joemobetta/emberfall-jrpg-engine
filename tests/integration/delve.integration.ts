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
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Client, type Room } from '@colyseus/sdk';
import {
  DELVE_ROOM_NAME,
  DELVE_STEP_MS,
  generateDelveMap,
  isDelveWalkable,
  type DelveChallengePromptMessage,
  type DelveChallengeResolvedMessage,
  type DelveDuelErrorMessage,
  type DelveDuelStartMessage,
  type DelveDuelUpdateMessage,
  type DelveGeneratedMap,
  type DelveLootMessage,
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
  const bag: MessageBag = { welcome: [], loot: [], hurt: [], notice: [], result: [], moveRejected: [], challengePrompt: [], challengeResolved: [], duelStart: [], duelUpdate: [], duelError: [] };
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
function findPath(gen: DelveGeneratedMap, from: Point, to: Point, avoidMonsters = true, extraSolid?: Set<string>): Point[] | null {
  const map = gen.map;
  const solid = new Set<string>();
  for (const s of gen.lootSpots) solid.add(key(s.x, s.y));
  for (const m of gen.monsterSpawns) solid.add(key(m.x, m.y));
  const nearMonster = (x: number, y: number): boolean => DIRS.some((d) => solid.has(key(x + d.dx, y + d.dy)) && !gen.lootSpots.some((s) => s.x === x + d.dx && s.y === y + d.dy));
  const blocked = (x: number, y: number): boolean => {
    if (!isDelveWalkable(map, x, y)) return true;
    if (solid.has(key(x, y))) return true;
    if (extraSolid?.has(key(x, y))) return true;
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
      // Short answer/disconnect windows so the two-client test stays quick (15 s / 5 s by default).
      challengeSeconds: 2,
      duelDisconnectSeconds: 1,
      reconnectSeconds: 4,
      guestId: 'guest_ava',
      name: 'Ava',
      sprite: 'rin',
      gear: { weapon: 'sunsteel_blade', armor: 'cloth_tunic' },
      leader: { id: 'rin', level: 8 },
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
      gear: { armor: 'bulwark_mail' },
      leader: { id: 'mira', level: 5 },
      items: { herb: 2, ether_drop: 1, revive_ember: 3, belfry_key: 1 },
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
    assert(aInB.p.hp === aInB.p.maxHp && aInB.p.maxHp > 0, 'players join with full leader hp from data/*.json');
    assert(bInA.p.hp === bInA.p.maxHp && bInA.p.pp === bInA.p.maxPp, 'B also joins with full leader hp and pp');
    assert(aInB.p.inFight === false && bInA.p.inFight === false, 'players join not in a fight');
    assert(aInB.p.x !== bInA.p.x || aInB.p.y !== bInA.p.y, 'players spawn on different tiles');
    assert(isDelveWalkable(gen.map, aInB.p.x, aInB.p.y), 'A spawns on a walkable tile');
    const keyA = roomA.sessionId;
    const keyB = roomB.sessionId;
    assert(bagA.welcome[0].guestId === 'guest_ava' && bagA.welcome[0].seed === SEED, 'welcome carries guest id and seed');
    assert(bagA.welcome[0].combat && bagA.welcome[0].combat.id === 'sun', `server welcome reports active combat module sun (got ${JSON.stringify(bagA.welcome[0].combat)})`);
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
    assert(standA.hp === standA.maxHp, `path should avoid monsters so A is at full hp (hp ${standA.hp}/${standA.maxHp})`);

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

    // --- 6. Player fights: decline, timeout, exchange, flee, defeat + loot bag, disconnect ---
    const pendingDuelId = (room: Room<any, DelveStateView>): string => {
      let id = '';
      (room.state.duels as any).forEach((d: any, k: string) => {
        if (d.phase === 'pending') id = k;
      });
      return id;
    };
    const latest = <T,>(arr: T[]): T => arr[arr.length - 1];
    const totalCount = (entries: { count: number }[] | undefined): number => (entries || []).reduce((s, e) => s + e.count, 0);

    // 6a. Challenge -> the challenged player declines.
    const aPosLocked = { x: playerOf(roomA, keyA).x, y: playerOf(roomA, keyA).y };
    roomA.send('challenge', { target: keyB });
    await waitFor(
      () => (roomA.state.duels as any).size === 1 && playerOf(roomA, keyA).inFight === true && playerOf(roomB, keyB).inFight === true,
      'pending challenge locks both players',
    );
    const d1 = pendingDuelId(roomA);
    assert(d1.length > 0, 'pending duel has an id');
    const pendingInB = (roomB.state.duels as any).get(d1);
    assert(pendingInB && pendingInB.phase === 'pending' && pendingInB.target === keyB, 'B sees the pending challenge');
    await waitFor(() => bagB.challengePrompt.length >= 1, 'challenge prompt to the challenged player');
    const promptMsg = latest(bagB.challengePrompt) as DelveChallengePromptMessage;
    assert(promptMsg.duelId === d1 && promptMsg.fromName === 'Ava' && promptMsg.fromKey === keyA, 'prompt names the challenger');
    assert(promptMsg.expiresInMs > 0 && promptMsg.expiresInMs <= 2000, `prompt carries the answer window (${promptMsg.expiresInMs} ms)`);
    assert(bagA.notice.some((n: any) => /Waiting for an answer/.test(n.text || '')), 'challenger sees a waiting notice');
    assert(bagA.notice.some((n: any) => /challenged Bram to a duel/.test(n.text || '')), 'room is told about the challenge');

    // Locked while the challenge is pending: movement is refused by the server.
    const rejLocked = bagA.moveRejected.length;
    roomA.send('move', { dir: 'left' });
    await waitFor(() => bagA.moveRejected.length > rejLocked && latest(bagA.moveRejected).reason === 'in-fight', 'move rejected while in a challenge');
    assert(playerOf(roomA, keyA).x === aPosLocked.x && playerOf(roomA, keyA).y === aPosLocked.y, 'locked player did not move');

    const resBeforeDecline = bagA.challengeResolved.length;
    const startsBeforeDecline = bagA.duelStart.length;
    roomB.send('challengeRespond', { duelId: d1, accept: false });
    await waitFor(
      () => (roomA.state.duels as any).size === 0 && playerOf(roomA, keyA).inFight === false && playerOf(roomB, keyB).inFight === false,
      'decline clears the challenge and unlocks both',
    );
    await waitFor(() => bagA.challengeResolved.length > resBeforeDecline, 'decline resolved message');
    assert((latest(bagA.challengeResolved) as DelveChallengeResolvedMessage).reason === 'declined', 'reason is declined');
    assert(bagA.duelStart.length === startsBeforeDecline && bagB.duelStart.length === 0, 'decline starts no fight');
    log('challenge: prompt reached Bram; decline ends it with no fight and unlocks both players');

    // 6b. Challenge -> no answer -> timeout ends it with no fight.
    roomA.send('challenge', { target: keyB });
    await waitFor(() => pendingDuelId(roomA).length > 0, 'pending challenge for the timeout case');
    const dTimeout = pendingDuelId(roomA);
    const timeoutStart = Date.now();
    await waitFor(
      () => (roomA.state.duels as any).size === 0 && playerOf(roomA, keyA).inFight === false && playerOf(roomB, keyB).inFight === false,
      'challenge times out',
      8000,
    );
    const timeoutElapsed = Date.now() - timeoutStart;
    await waitFor(
      () => bagA.challengeResolved.some((r: DelveChallengeResolvedMessage) => r.duelId === dTimeout && r.reason === 'expired'),
      'timeout resolved message',
    );
    assert(timeoutElapsed >= 1500, `timeout must wait for the answer window (waited ${timeoutElapsed} ms)`);
    assert(bagA.duelStart.length === startsBeforeDecline && bagB.duelStart.length === 0, 'timeout starts no fight');
    log(`challenge timeout: no answer in ${(timeoutElapsed / 1000).toFixed(1)}s ends it with no fight`);

    // 6c. Challenge -> accept -> turn exchange settled by the server.
    const startsA = bagA.duelStart.length;
    const startsB = bagB.duelStart.length;
    const updatesA = bagA.duelUpdate.length;
    const updatesB = bagB.duelUpdate.length;
    const aHpBefore = playerOf(roomA, keyA).hp;
    const bHpBefore = playerOf(roomB, keyB).hp;
    roomA.send('challenge', { target: keyB });
    await waitFor(() => pendingDuelId(roomA).length > 0, 'pending challenge for accept');
    const d2 = pendingDuelId(roomA);
    roomB.send('challengeRespond', { duelId: d2, accept: true });
    await waitFor(() => bagA.duelStart.length > startsA && bagB.duelStart.length > startsB, 'duelStart to both players');
    const startMsg = latest(bagA.duelStart) as DelveDuelStartMessage;
    assert(startMsg.duelId === d2 && startMsg.fighters.length === 2, 'duel snapshot lists both leaders');
    const fA = startMsg.fighters.find((f) => f.key === keyA)!;
    const fB = startMsg.fighters.find((f) => f.key === keyB)!;
    assert(fA.charId === 'rin' && fA.name === 'Rin' && fA.level === 8, 'A fights with its own party leader (Rin, Lv 8)');
    assert(fB.charId === 'mira' && fB.name === 'Mira' && fB.level === 5, 'B fights with its own party leader (Mira, Lv 5)');
    assert(fA.hp === aHpBefore && fB.hp === bHpBefore, 'hp carries over from the map into the fight');
    assert(fA.maxHp === aHpBefore && fB.maxHp === bHpBefore, 'map hp total equals the leader max HP');
    assert(fA.abilities.includes('gale_slash') && fB.abilities.includes('tide_bolt'), 'abilities come from data/abilities.json');
    assert(
      fB.items.herb === 2 && fB.items.ether_drop === 1 && !('revive_ember' in fB.items) && !('belfry_key' in fB.items),
      'duel pack keeps only battle healing items',
    );
    assert(fA.spd > fB.spd, 'A is faster, so A acts first this round');
    assert(fA.element === 'gale' && fB.element === 'tide', 'elements come from the character data');
    assert(playerOf(roomA, keyA).inFight === true && playerOf(roomB, keyB).inFight === true, 'both players show in a fight');
    log(`accepted: ${fA.name} (Lv ${fA.level}, HP ${fA.hp}) faces ${fB.name} (Lv ${fB.level}, HP ${fB.hp}); hp carried over from the map`);

    // Locked in the fight: opening a chest is refused.
    const noticeBeforeLocked = bagA.notice.length;
    roomA.send('open', { spotId: chosen.spot.id });
    await waitFor(() => bagA.notice.slice(noticeBeforeLocked).some((n: any) => /locked in a duel/i.test(n.text || '')), 'chest opening refused during a duel');
    assert((roomA.state.spots as any).get(chosen.spot.id).opened === true && bagA.loot.length === 1, 'locked open does not roll loot');

    // The server validates the action: an ability A does not know is refused and the round does not start.
    roomA.send('duelAction', { duelId: d2, action: { type: 'ability', abilityId: 'sunburst' } });
    await waitFor(() => bagA.duelError.length >= 1, 'duelError for an unknown ability');
    const err = latest(bagA.duelError) as DelveDuelErrorMessage;
    assert(/do not know/i.test(err.message), `duelError explains the refusal (${err.message})`);
    assert(bagB.duelUpdate.length === updatesB, 'an invalid action does not settle a round');

    // Full turn exchange: both choose Attack; the server settles in speed order.
    roomA.send('duelAction', { duelId: d2, action: { type: 'attack' } });
    await sleep(80);
    assert(bagB.duelUpdate.length === updatesB, 'the round waits for the second player');
    roomB.send('duelAction', { duelId: d2, action: { type: 'attack' } });
    await waitFor(() => bagA.duelUpdate.length > updatesA && bagB.duelUpdate.length > updatesB, 'settled round sent to both players');
    const round1 = latest(bagA.duelUpdate) as DelveDuelUpdateMessage;
    assert(round1.duelId === d2 && round1.round === 1 && round1.phase === 'active', 'round 1 settled and the fight goes on');
    const round1B = latest(bagB.duelUpdate) as DelveDuelUpdateMessage;
    assert(round1B.round === 1 && round1B.fighters.length === 2, 'B gets the same settled round');
    assert(round1.events[0].type === 'round' && /Round 1/.test(round1.events[0].text), 'round header event');
    const hits = round1.events.filter((e) => e.type === 'damage');
    assert(hits.length === 2, 'both attacks landed');
    assert(hits[0].source === keyA && hits[0].target === keyB && hits[1].source === keyB && hits[1].target === keyA, 'turn order by speed: Ava first, Bram second');
    const fA1 = round1.fighters.find((f) => f.key === keyA)!;
    const fB1 = round1.fighters.find((f) => f.key === keyB)!;
    assert(fA1.hp === aHpBefore - (hits[1].amount || 0), `A hp = carried hp - settled damage (${fA1.hp})`);
    assert(fB1.hp === bHpBefore - (hits[0].amount || 0), `B hp = carried hp - settled damage (${fB1.hp})`);
    assert(fA1.hp > 0 && fB1.hp > 0, 'both leaders survive the exchange');
    await waitFor(() => playerOf(roomA, keyA).hp === fA1.hp && playerOf(roomB, keyB).hp === fB1.hp, 'map hp mirrors the settled fight hp');
    log(`turn exchange: ${fA.name} hit for ${hits[0].amount}, ${fB.name} hit for ${hits[1].amount}; server settled round 1 in speed order and synced hp back to the map`);

    // 6d. Flee: B tries to flee while A defends; a successful flee ends the fight and grants 2 s of no challenges.
    let fledUpdate: DelveDuelUpdateMessage | null = null;
    for (let r = 0; r < 120 && !fledUpdate; r++) {
      const before = bagB.duelUpdate.length;
      roomA.send('duelAction', { duelId: d2, action: { type: 'defend' } });
      roomB.send('duelAction', { duelId: d2, action: { type: 'flee' } });
      await waitFor(() => bagB.duelUpdate.length > before, `flee round ${r + 1}`);
      const upd = latest(bagB.duelUpdate) as DelveDuelUpdateMessage;
      if (upd.phase === 'over') fledUpdate = upd;
    }
    assert(fledUpdate && fledUpdate.outcome === 'fled', 'a successful flee ends the duel');
    assert(fledUpdate.fledKey === keyB && fledUpdate.winnerKey === keyA, 'B escaped, A stays');
    const fBFled = fledUpdate.fighters.find((f) => f.key === keyB)!;
    const fAFled = fledUpdate.fighters.find((f) => f.key === keyA)!;
    await waitFor(() => playerOf(roomB, keyB).inFight === false && playerOf(roomA, keyA).inFight === false, 'flee unlocks both players');
    await waitFor(() => playerOf(roomB, keyB).hp === fBFled.hp && playerOf(roomA, keyA).hp === fAFled.hp, 'flee returns both players to the map with their fight hp');
    assert(playerOf(roomB, keyB).dead === false && playerOf(roomB, keyB).resolved === false, 'the fleeing player is still in the run');
    const immuneNotices = bagA.notice.length;
    roomA.send('challenge', { target: keyB });
    await waitFor(() => bagA.notice.slice(immuneNotices).some((n: any) => /No challenges for/i.test(n.text || '')), 'flee immunity blocks a new challenge');
    await sleep(120);
    assert((roomA.state.duels as any).size === 0, 'an immune challenge creates no duel');
    await sleep(2150);
    log(`flee: B escaped on round ${fledUpdate.round}; both back on the map; challenges blocked for 2 s after the flee`);

    // 6e. B opens a chest so there is run loot to drop in the next fight.
    const bNow = { x: playerOf(roomB, keyB).x, y: playerOf(roomB, keyB).y };
    let chestB: { spot: { id: string; x: number; y: number }; side: Point; path: Point[] } | null = null;
    for (const spot of gen.lootSpots) {
      if (spot.id === chosen.spot.id) continue;
      for (const d of DIRS) {
        const side = { x: spot.x + d.dx, y: spot.y + d.dy };
        if (!isDelveWalkable(gen.map, side.x, side.y)) continue;
        if (gen.lootSpots.some((s) => s.x === side.x && s.y === side.y)) continue;
        if (gen.monsterSpawns.some((m) => m.x === side.x && m.y === side.y)) continue;
        const path = findPath(gen, bNow, side, true);
        if (path && path.length <= 90) {
          chestB = { spot, side, path };
          break;
        }
      }
      if (chestB) break;
    }
    assert(chestB, 'B must be able to reach a side tile of an unopened chest');
    await walkPath(roomB, keyB, chestB.path);
    assert(playerOf(roomB, keyB).hp > 0, 'B survives the walk to the chest');
    const lootBBefore = bagB.loot.length;
    roomB.send('open', { spotId: chestB.spot.id });
    await waitFor(() => bagB.loot.length > lootBBefore, 'B opens a chest');
    const lootBMsg = latest(bagB.loot) as DelveLootMessage;
    const lootBTotal = totalCount(lootBMsg.items);
    assert(lootBTotal >= 1, 'B has run loot to drop');
    log(`B opened a second chest and holds ${lootBTotal} item(s) of run loot`);

    // 6f. Defeat: A wins; B loses the run and a loot bag drops on B's tile; A opens it, keeping the loot for extraction.
    const bDeathPos = { x: playerOf(roomB, keyB).x, y: playerOf(roomB, keyB).y };
    roomA.send('challenge', { target: keyB });
    await waitFor(() => pendingDuelId(roomA).length > 0, 'pending challenge for the defeat case');
    const d3 = pendingDuelId(roomA);
    const startsA3 = bagA.duelStart.length;
    roomB.send('challengeRespond', { duelId: d3, accept: true });
    await waitFor(() => bagA.duelStart.length > startsA3, 'duelStart for the defeat case');
    let lastUpdate: DelveDuelUpdateMessage | null = null;
    for (let r = 0; r < 20 && !(lastUpdate && lastUpdate.phase === 'over'); r++) {
      const before = bagB.duelUpdate.length;
      roomA.send('duelAction', { duelId: d3, action: { type: 'attack' } });
      roomB.send('duelAction', { duelId: d3, action: { type: 'defend' } });
      await waitFor(() => bagB.duelUpdate.length > before, `defeat round ${r + 1}`);
      lastUpdate = latest(bagB.duelUpdate) as DelveDuelUpdateMessage;
    }
    assert(lastUpdate && lastUpdate.phase === 'over' && lastUpdate.outcome === 'defeat', 'the fight ends in a defeat');
    assert(lastUpdate.loserKey === keyB && lastUpdate.winnerKey === keyA, 'B falls, A wins');
    assert(lastUpdate.fighters.find((f) => f.key === keyB)!.hp === 0, 'loser hp is 0');
    assert((lastUpdate.events || []).some((e) => e.type === 'system' && /falls!/.test(e.text)), 'fall event broadcast');
    await waitFor(() => bagB.result.length >= 1, 'result message to the defeated player');
    const bResult = latest(bagB.result) as DelveResultMessage;
    assert(bResult.outcome === 'death', `defeat ends the run like a monster death (got ${bResult.outcome})`);
    assert(bResult.kept.length === 0 && totalCount(bResult.lost) === lootBTotal, 'defeated player drops all run loot');
    const bLostIds = new Map(bResult.lost.map((e) => [e.id, e.count]));
    for (const item of lootBMsg.items) assert(bLostIds.get(item.id) === item.count, `lost list contains ${item.id} x${item.count}`);
    await waitFor(() => {
      const ps = findPlayerByGuest(roomA, 'guest_bram')?.p;
      return !!ps && ps.dead === true && ps.resolved === true && ps.hp === 0 && ps.inFight === false;
    }, 'B shows as fallen and unlocked');
    await waitFor(() => (roomA.state.bags as any).size === 1 && (roomB.state.bags as any).size === 1, 'loot bag appears on both clients');
    let bagId = '';
    let bagState: any = null;
    (roomA.state.bags as any).forEach((b: any, k: string) => {
      bagId = k;
      bagState = b;
    });
    assert(bagState && bagState.x === bDeathPos.x && bagState.y === bDeathPos.y, 'loot bag sits on the tile where B fell');
    assert(bagState.ownerName === 'Bram' && bagState.opened === false && bagState.count === lootBTotal, 'bag owner, count and closed state come from the server');
    assert(playerOf(roomA, keyA).inFight === false, 'winner is unlocked after the fight');
    log(`defeat: Mira fell; Bram lost the run (${lootBTotal} item(s)) and loot bag ${bagId} dropped at (${bagState.x},${bagState.y})`);

    // Contest the bag: opening too far (if A is far) is refused.
    const aAfterDuel = { x: playerOf(roomA, keyA).x, y: playerOf(roomA, keyA).y };
    if (Math.abs(aAfterDuel.x - bagState.x) + Math.abs(aAfterDuel.y - bagState.y) > 1) {
      const farBagNotice = bagA.notice.length;
      roomA.send('open', { bagId });
      await waitFor(() => bagA.notice.slice(farBagNotice).some((n: any) => /Move next to the loot bag/.test(n.text || '')), 'far bag open refusal');
      assert((roomA.state.bags as any).get(bagId).opened === false, 'far open must not open the bag');
    }
    // Walk next to the bag and open it like a chest.
    const bagTile = { x: bagState.x, y: bagState.y };
    const bagExtra = new Set<string>([key(bagTile.x, bagTile.y)]);
    let bagSide: Point | null = null;
    let bagPath: Point[] | null = null;
    for (const d of DIRS) {
      const sx = bagTile.x + d.dx;
      const sy = bagTile.y + d.dy;
      if (gen.lootSpots.some((s) => s.x === sx && s.y === sy)) continue;
      if (gen.monsterSpawns.some((m) => m.x === sx && m.y === sy)) continue;
      const p = findPath(gen, aAfterDuel, { x: sx, y: sy }, true, bagExtra);
      if (p && p.length <= 90) {
        bagSide = { x: sx, y: sy };
        bagPath = p;
        break;
      }
    }
    assert(bagSide && bagPath, 'A must reach a tile next to the loot bag');
    await walkPath(roomA, keyA, bagPath);
    assert(playerOf(roomA, keyA).hp > 0, 'A survives the walk to the bag');
    const lootBeforeBag = bagA.loot.length;
    roomA.send('open', { bagId });
    await waitFor(() => bagA.loot.length > lootBeforeBag, 'bag loot message to the winner');
    const bagLootMsg = latest(bagA.loot) as DelveLootMessage;
    assert(bagLootMsg.bagId === bagId, 'loot message names the bag');
    assert(totalCount(bagLootMsg.items) === lootBTotal, 'bag gives exactly the dropped items from the server');
    const bagIds = new Map(bagLootMsg.items.map((e) => [e.id, e.count]));
    for (const item of lootBMsg.items) assert(bagIds.get(item.id) === item.count, `bag contains ${item.id} x${item.count}`);
    await waitFor(() => (roomA.state.bags as any).get(bagId).opened === true && (roomB.state.bags as any).get(bagId).opened === true, 'both clients see the bag opened');
    assert((roomA.state.bags as any).get(bagId).openedBy === 'Ava', 'openedBy shows the winner');
    for (const item of lootBMsg.items) {
      assert((bResult.profileItems[item.id] || 0) === 0, `defeated player's bank must not get ${item.id}`);
    }
    const secondBagNotice = bagA.notice.length;
    roomA.send('open', { bagId });
    await waitFor(() => bagA.notice.slice(secondBagNotice).some((n: any) => /already empty/.test(n.text || '')), 'bag can open only once');
    assert(bagA.loot.length === lootBeforeBag + 1, 'a second bag open gives no loot');
    log(`winner opened Bram's loot bag: got ${bagLootMsg.items.map((e: any) => `${e.name} x${e.count}`).join(', ')} (kept only if A extracts)`);

    // 6g. Mid-fight disconnect: the other player wins after a short wait; the drop rule applies.
    const roomCmid = await clientC.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
      guestId: 'guest_cara',
      name: 'Cara',
      sprite: 'tobin',
      leader: { id: 'tobin', level: 3 },
    });
    const bagCmid = collect(roomCmid);
    await waitFor(() => (roomA.state.players as any).size === 3 && (roomCmid.state.players as any)?.size === 3, 'Cara joins the active delve');
    const keyC = roomCmid.sessionId;
    const cTile = { x: playerOf(roomCmid, keyC).x, y: playerOf(roomCmid, keyC).y };
    roomCmid.send('challenge', { target: keyA });
    await waitFor(() => pendingDuelId(roomA).length > 0, 'pending challenge from Cara to Ava');
    const d4 = pendingDuelId(roomA);
    const startsA4 = bagA.duelStart.length;
    roomA.send('challengeRespond', { duelId: d4, accept: true });
    await waitFor(() => bagA.duelStart.length > startsA4 && bagCmid.duelStart.length >= 1, 'duel starts for the disconnect case');
    // Drop Cara's socket with auto-reconnect disabled: the server waits 1 s (test override), then forfeits.
    (roomCmid as any).reconnection.minUptime = 999999;
    const cWs = (roomCmid as any).connection?.transport?.ws;
    assert(cWs && typeof cWs.close === 'function', 'Cara transport exposes a WebSocket');
    cWs.close();
    const updatesBeforeForfeit = bagA.duelUpdate.length;
    await waitFor(
      () => bagA.duelUpdate.length > updatesBeforeForfeit && (latest(bagA.duelUpdate) as DelveDuelUpdateMessage).outcome === 'forfeit',
      'forfeit after the disconnect wait',
      6000,
    );
    const forfeit = latest(bagA.duelUpdate) as DelveDuelUpdateMessage;
    assert(forfeit.phase === 'over' && forfeit.winnerKey === keyA && forfeit.loserKey === keyC, 'present player wins after the short wait');
    assert((forfeit.events || []).some((e) => /lost connection/i.test(e.text)), 'forfeit event mentions the disconnect');
    await waitFor(() => (roomA.state.bags as any).size === 2, 'loot bag from the disconnected player');
    let cBag: any = null;
    (roomA.state.bags as any).forEach((b: any, k: string) => {
      if (k !== bagId) cBag = b;
    });
    assert(cBag && cBag.x === cTile.x && cBag.y === cTile.y && cBag.ownerName === 'Cara' && cBag.opened === false, 'drop rule applies: bag on the disconnected player tile');
    await waitFor(() => playerOf(roomA, keyA).inFight === false, 'winner unlocked after the forfeit');
    await waitFor(() => !playerOf(roomA, keyC), 'disconnected player removed after the reconnect window', 9000);
    log(`disconnect mid-fight: Ava won by forfeit after the short wait; Cara's loot bag dropped at (${cBag.x},${cBag.y})`);

    // --- 7. Extract through the exit portal --------------------------------
    // Dax joins as an unresolved delver before A extracts, so the room stays active (A escaped, B fell).
    const clientD = new Client(WS_URL);
    const roomDmid = await clientD.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
      guestId: 'guest_dax',
      name: 'Dax',
      sprite: 'sable',
      leader: { id: 'sable', level: 1 },
    });
    collect(roomDmid);
    await waitFor(() => (roomB.state.players as any).size === 3 && roomDmid.roomId === roomB.roomId, 'Dax joins the active delve');
    const aNow2 = { x: playerOf(roomA, keyA).x, y: playerOf(roomA, keyA).y };
    const bagSolid = new Set<string>();
    (roomA.state.bags as any).forEach((b: any) => bagSolid.add(key(b.x, b.y)));
    let exitPath = findPath(gen, aNow2, gen.exit, true, bagSolid);
    if (!exitPath) exitPath = findPath(gen, aNow2, gen.exit, false, bagSolid);
    assert(exitPath, 'the exit must be reachable from the bag side');
    await walkPath(roomA, keyA, exitPath);
    await waitFor(() => bagA.result.length >= 1, 'result message to the extractor');
    const result = bagA.result[0] as DelveResultMessage;
    assert(result.outcome === 'extracted', `stepping on the exit must extract (got ${result.outcome})`);
    assert(Array.isArray(result.kept) && result.kept.length >= 1, 'extracted player keeps the run loot');
    assert(result.lost.length === 0, 'extracted player loses nothing');
    const keptCount = result.kept.reduce((s, e) => s + e.count, 0);
    const aRunLootTotal = totalCount((latest(bagA.loot) as DelveLootMessage).loot);
    assert(keptCount === aRunLootTotal, `kept loot equals chest loot + bag loot (kept ${keptCount}, run ${aRunLootTotal})`);
    const keptIds = new Map(result.kept.map((e) => [e.id, e.count]));
    for (const item of bagLootMsg.items) {
      assert((keptIds.get(item.id) || 0) >= item.count, `extracted loot keeps the bag item ${item.id} x${item.count}`);
    }
    for (const entry of result.kept) {
      assert(result.profileItems[entry.id] >= entry.count, `profile bank must include ${entry.id}`);
    }
    await waitFor(() => findPlayerByGuest(roomB, 'guest_ava')?.p.extracted === true, 'B sees A as extracted');
    assert(findPlayerByGuest(roomA, 'guest_ava')!.p.extracted === true, 'A sees itself as extracted');
    assert(findPlayerByGuest(roomB, 'guest_ava')!.p.resolved === true, 'B sees A as resolved');
    log(`A extracted through the exit portal and kept ${keptCount} item(s) (chest loot + bag loot); B saw the extraction`);

    // --- 8. Leave, rejoin with the same guest id, empty room disposal ------
    const aKey = keyA;
    await roomA.leave();
    await waitFor(() => (roomB.state.players as any).size === 2 && !playerOf(roomB, aKey), 'B sees A leave');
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
    await waitFor(() => (roomB.state.players as any).size === 3, 'B sees the rejoined player');
    await roomA2.leave();
    await waitFor(() => (roomB.state.players as any).size === 2, 'rejoined player left again');

    // Every player leaves: the room must dispose, so a new join creates a fresh run.
    const oldRoomId = roomB.roomId;
    await roomDmid.leave();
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

    // --- 9. Active combat module: switch data/combat.json to plain, restart, PvP follows it ---
    const combatFile = path.join(ROOT, 'data', 'combat.json');
    const originalCombat = fs.readFileSync(combatFile, 'utf8');
    await stopServer();
    fs.writeFileSync(combatFile, JSON.stringify({ active: 'plain' }, null, 2) + '\n');
    try {
      startServer();
      await waitForServer();
      const cA = new Client(WS_URL);
      const cB = new Client(WS_URL);
      const plainSeed = 'plain-online-seed';
      const rA = await cA.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
        seed: plainSeed, size: 'small', timerSeconds: 300, challengeSeconds: 2,
        guestId: 'guest_pia', name: 'Pia', sprite: 'rin', leader: { id: 'rin', level: 8 },
      });
      const bA = collect(rA);
      await waitFor(() => bA.welcome.length >= 1, 'welcome on the plain-module server');
      const rB = await cB.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, {
        seed: plainSeed, size: 'small', timerSeconds: 300, challengeSeconds: 2,
        guestId: 'guest_quin', name: 'Quin', sprite: 'mira', leader: { id: 'mira', level: 5 },
      });
      const bB = collect(rB);
      await waitFor(() => (rA.state.players as any)?.size === 2 && bB.welcome.length >= 1, 'both plain PvP clients joined');
      assert(bA.welcome[0].combat && bA.welcome[0].combat.id === 'plain', `server welcome reports plain after switching data/combat.json (got ${JSON.stringify(bA.welcome[0].combat)})`);
      assert(bB.welcome[0].combat && bB.welcome[0].combat.id === 'plain', 'second client also sees the plain combat module');

      rA.send('challenge', { target: rB.sessionId });
      await waitFor(() => bB.challengePrompt.length >= 1, 'plain duel challenge prompt');
      const plainDuelId = (bB.challengePrompt[0] as any).duelId as string;
      rB.send('challengeRespond', { duelId: plainDuelId, accept: true });
      await waitFor(() => bA.duelStart.length >= 1 && bB.duelStart.length >= 1, 'plain duel started');
      const pStart = bA.duelStart[0] as DelveDuelStartMessage;
      const pfA = pStart.fighters.find((f) => f.key === rA.sessionId)!;
      const pfB = pStart.fighters.find((f) => f.key === rB.sessionId)!;
      assert(pfA.spd > pfB.spd, 'Rin is still faster than Mira under the plain module');
      rA.send('duelAction', { duelId: plainDuelId, action: { type: 'attack' } });
      rB.send('duelAction', { duelId: plainDuelId, action: { type: 'attack' } });
      await waitFor(() => bA.duelUpdate.length >= 1, 'plain duel round settled');
      const pUpd = bA.duelUpdate[0] as DelveDuelUpdateMessage;
      const pHits = pUpd.events.filter((e) => e.type === 'damage');
      assert(pHits.length === 2, 'both plain attacks landed');
      // plain module damage: floor(ATK * 1 - DEF * 0.4), no variance, no element affinity.
      const expectedAtoB = Math.max(1, Math.floor(pfA.atk - pfB.def * 0.4));
      const expectedBtoA = Math.max(1, Math.floor(pfB.atk - pfA.def * 0.4));
      assert(pHits[0].source === rA.sessionId && pHits[0].amount === expectedAtoB, `plain hit A->B must be ${expectedAtoB} (got ${pHits[0].amount})`);
      assert(pHits[1].source === rB.sessionId && pHits[1].amount === expectedBtoA, `plain hit B->A must be ${expectedBtoA} (got ${pHits[1].amount})`);
      assert(!pHits.some((e) => /elemental weakness/.test(e.text || '')), 'plain hits have no elemental weakness text');
      assert(pUpd.fighters.find((f) => f.key === rB.sessionId)!.hp === pfB.hp - expectedAtoB, 'map hp follows the plain damage');
      log(`plain module on the server: welcome reports plain; PvP hit A->B ${pHits[0].amount} and B->A ${pHits[1].amount} (fixed plain formula, no variance/element)`);
      await rA.leave();
      await rB.leave();
      await sleep(300);
    } finally {
      fs.writeFileSync(combatFile, originalCombat);
      await stopServer();
    }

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
