# Online delve (Colyseus)

This stage adds one online mode to Emberfall: a **delve** — a short run in a generated place out of time, with other players, a server-owned timer, server-rolled chests and one exit portal. It is a first slice, not the full extraction game yet.

- The **single-player game is unchanged**. It runs with no delve server. The portal in Larkspur only shows a toast when the delve server is off.
- The delve server is a **second local process** (Colyseus). It listens on **localhost only**: `127.0.0.1:2567`.
- **One room is one live delve**: the Colyseus room `delve` (class `DelveRoom`). The first player creates it; the next player joins that same room.
- **No art changes**: the generated map uses the existing verdant tileset ids, the existing chest / crystal / rune props and the existing enemy sprites.

![A delve with two characters in it](screenshots/online/delve.jpg)

## Run it on your machine

Needs Node.js 20 or newer. Install the root game and the server package once:

```bash
npm install
npm --prefix server install
```

Then use two terminals.

**Terminal 1 — the delve server** (keep it running while you play online):

```bash
npm run server        # tsx server/src/index.ts, ws://127.0.0.1:2567, health at http://127.0.0.1:2567/health
```

For automatic reload when you edit server code, use `npm run server:dev` (`tsx watch`).

**Terminal 2 — the game** (same as before):

```bash
npm start             # or: npm run dev
```

Open the game, start or load a single-player game, and go to the portal in **Larkspur** at tile `(19, 13)`. Stand on the tile north of it `(19, 12)` facing down and press `Z` (or walk into the portal tile — it is solid, so face it and press `Z`). The portal is the crystal with the violet ring and a small gold chevron above it.

For a **second player**, open the game in a **second browser or a private window**. Two tabs in the same browser share `localStorage`, so they get the same guest id and the server refuses the second one ("This guest is already inside a delve"). Each browser profile gets its own guest id (`emberfall.guestId`) and name (`emberfall.guestName`); the default name is `Wanderer-XXXX`.

### Run it next to the game on Nitro

The game and the delve server are two local processes on your machine:

| Process | Command | Address |
| --- | --- | --- |
| Game + editor (Node / Nitro serve) | `npm start` or `npm run dev` | `http://localhost:4173` (or `:3000` for Vite) |
| Delve server (Colyseus) | `npm run server` | `ws://127.0.0.1:2567` |

The browser page connects to the delve server by itself: `ws://<page host>:2567` (or `wss://` on an `https://` page). Both players must be on the same computer in this stage. The server binds to `127.0.0.1` only. It is not exposed to the internet and there is no account system.

If the game is served from a hosted (Nitro) URL instead of localhost, the page will try `wss://<that host>:2567` and fail unless a reachable WebSocket endpoint exists. Set `VITE_DELVE_URL` at build time to point the client at another endpoint, for example:

```bash
VITE_DELVE_URL=ws://192.168.1.20:2567 npm run build
```

That is outside the localhost scope of this stage.

### Settings

| Variable | Default | Used by |
| --- | --- | --- |
| `DELVE_HOST` | `127.0.0.1` | Delve server bind address |
| `DELVE_PORT` | `2567` | Delve server port |
| `VITE_DELVE_URL` | empty (auto: `ws(s)://<page host>:2567`) | Client build-time override |

## What a run does

### Room setup (the server owns all of it)

On room create, `DelveRoom` picks:

- a **seed** (8 hex characters, or `options.seed` for tests),
- a **theme name**: a random place + time, for example "Flooded Temple, third age" — the lists live in `shared/delve.ts` (`Ashen Belfry`, `Glass Desert`, `Frost Chapel`, `Ember Foundry`, `Flooded Temple`, … + eras such as `the Unwritten Hour`, `the Rain Century`, `the Long Dusk`, `the Age of Salt`, `the Ninth Reign`, `third age`),
- a **size** and its **timer**:

| Size | Map (32 px tiles) | Rooms | Chests | Monsters | Doors | Timer |
| --- | --- | --- | --- | --- | --- | --- |
| `small` | 32 × 24 | 6 | 4 | 3 | 2 | 6 min |
| `medium` | 40 × 30 | 8 | 6 | 5 | 3 | 8 min |
| `large` | 48 × 36 | 10 | 8 | 7 | 3 | 10 min |

Medium is the 8-minute run from the brief; small is shorter and large is longer. The seed chooses the size (30 / 40 / 30 %). Tests can pass `seed`, `size` and `timerSeconds` in the join options.

The map is generated on the server by `generateDelveMap(seed, size)` in `shared/delve.ts`, deterministic from the seed: rooms on a grid, corridors (a chain plus 0–2 loops), a few threshold doors (drawn as opened gates), chests, monster spawns, one exit portal in the room farthest from the spawn, and spawn slots. Every tile id comes from the existing tileset. The client runs the same shared function on `state.seed` + `state.size` and draws the result in the normal map view, so the two cannot drift.

### State synced to every client

Colyseus schema state (`server/src/state.ts`): seed, size, place, era, theme, width, height, durationMs, remainingMs, endsAt, phase, exitX/exitY, `players` (position x/y, facing, hp, maxHp, sprite, weapon/armor/accessory ids, gear summary, connected, extracted, dead, resolved, lootCount, step), `spots` (x, y, opened, openedBy), `monsters` (enemy key from `data/enemies.json`, name, level, x, y, damage).

### Movement

- The client sends only `move` `{ dir }`. It never sends a position.
- The server computes the next tile (`DIR_VECTORS`), blocks walls, water, map edges, chest tiles, monster tiles and the exit's neighbours as usual, and checks speed: **at least 70 ms between steps, at most 3 steps in any 400 ms window** (`MOVE_RATE` / `checkMoveRate` in `shared/delve.ts`). A refused step gets `moveRejected` and the client snaps back to the server tile.
- The client walks one tile in 170 ms, so normal play passes the check. A speed hack or teleport burst is rejected.
- Facing is synced on every accepted or refused turn.

### Chests and loot

- Stand on a tile next to a chest and press `Z` (or click the `Open chest` hint). The client sends `open` `{ spotId }`.
- The server checks that the spot exists, is not opened yet and that the player is adjacent (Manhattan distance 1). It rolls the chest **once per run**, marks it opened + `openedBy`, and sends `loot` to the opener. Everyone else sees the chest open and gets a notice.
- A roll gives 1–2 entries from `data/items.json`, `data/equipment.json` and `data/tools.json`: items 50 %, equipment 42 %, tools 8 %, weighted toward cheaper items; a second item can stack (35 %). The server owns the loot RNG (`loot:<seed>` stream).
- Run loot stays on the server in the player's run until the run resolves. The client only shows `lootCount` and its own `loot` messages.

### Monsters, hp, death

- Monster spawns hold a monster key from the existing enemy list (`moss_slime`, `gloom_bat`; the boss is not used). Each has damage `8 + level × 2` (Moss Slime 10, Gloom Bat 12).
- Monster tiles are solid. Stepping onto a tile 4-adjacent to a monster hurts the player (`hurt` message) by the strongest adjacent monster.
- Players join with 80 hp. At 0 hp the player **dies**: the run ends for them as `death`, and all run loot is **lost**.

### Timer, extraction, end screen

- The server counts down in state (`remainingMs`, updated four times a second from its own `endsAt`) and ends the run at 0: every unresolved player gets `timeout` and loses their run loot.
- Stepping onto the exit portal tile **extracts** the player (the client also has an `extract` message for standing on the exit, but the step itself resolves it). Extracted loot goes into the **guest profile** on the server (`profileItems`) and is sent back in the `result` message as `kept`; `lost` is empty.
- The end screen shows **Kept** and **Lost** with item icons, the profile bank line, and **Return to camp**. Returning banks kept loot into the single-player state: consumables into `inventory`, equipment into `equipmentBag`, tools into `tools` (through the normal `giveItem` path), then a toast lists what was banked. Loot from death/timeout/leaving is dropped (never added).
- `Esc` `Esc` leaves the delve at once; the run loot is lost. Enter/Z on the end screen returns to camp.

### Leave, reconnect, empty rooms

- A network drop keeps the player's seat, position and run loot for **20 seconds** (`DELVE_RECONNECT_SECONDS`). The Colyseus SDK reconnects with its token; the server sends `welcome` again with the current run loot and profile, and `result` if the run already resolved. If the player does not come back, it counts as a leave: their run loot is dropped.
- A consented leave (`room.leave()`) removes the player at once and tells the others.
- When the last player is gone and no reconnect is pending, the room disposes itself (`autoDispose = false`, manual `disconnect()`). The next portal entry creates a fresh room with a new seed.
- The room locks when every player is resolved (extracted / dead / timed out).

### Guest profile

`server/src/profiles.ts` keeps an in-memory tally per guest id of items kept from extracted runs. It lives as long as the delve server process. A restart clears it. The real single-player items are the ones banked in the browser when you return to camp.

## Not in this stage

- No player-versus-player attacks yet. Players see each other walk; monsters are the only damage source. (The risk/reward loop is timer + monster tiles + losing run loot on death or timeout.)
- No looted-gear visuals on the player sprite yet: the delve draws the leader's sprite, and the gear summary shows the equipped weapon / armor / accessory names.
- No server-side accounts, database or anti-cheat beyond the server-owned rules (movement speed, chest range, loot/timer ownership).
- No art changes.

## Tests and screenshots

```bash
npm test                         # unit tests, including tests/unit/delve-map.test.ts and delve-online.test.ts
npm run test:online              # two Colyseus clients in Node against a real server on 127.0.0.1:2599
npm --prefix server run typecheck
```

- `tests/unit/delve-map.test.ts` — generator: same seed gives the same map; theme/size/timer from seed; tiles exist in the art manifest; rooms connected, exit reachable, every chest and monster reachable; counts per size.
- `tests/unit/delve-online.test.ts` — movement rate check and move-history trimming; loot roll determinism, valid kinds/ids, duplicate merging, empty pool, names, non-boss monster list.
- `tests/integration/delve.integration.ts` — starts the real server and runs two SDK clients through: join the same room, both see each other (name, gear, hp, facing, position), both see each other move, speed burst rejected, chest opened for both, once-per-run lock, far open refused, chest tile blocked, socket drop + auto reconnect keeps seat and loot, exit extracts, profile bank kept, rejoin returns the profile, consented leave, empty room disposed and the next join gets a fresh run.

Screenshots in [`docs/screenshots/online/`](screenshots/online/):

| File | Shows |
| --- | --- |
| `portal.jpg` | The delve portal in Larkspur (crystal prop + palette ring, no new art) |
| `delve.jpg` | A live delve with two players, name tags, HUD (theme, timer, delvers, hp, gear summary, run loot), an opened chest |
| `delve-end.jpg` | The end screen after extracting: Kept (Ether Drop), Lost (nothing), profile bank, Return to camp |

## Files

```
shared/delve.ts              constants, sizes, themes, protocol types, seeded generator, move-rate check (client + server)
server/package.json          own package: colyseus, @colyseus/schema, tsx, typescript
server/tsconfig.json
server/src/index.ts          Colyseus Server, /health, define('delve', DelveRoom), localhost listen
server/src/DelveRoom.ts      the room: create, join, move/open/extract, timer, resolve, drop/reconnect, dispose
server/src/state.ts          Colyseus schema classes (DelveState, PlayerState, LootSpotState, MonsterState)
server/src/loot.ts           rollLoot (weights, stacks, 1–2 entries)
server/src/data.ts           loads data/items|equipment|tools|enemies.json for the server
server/src/profiles.ts       in-memory guest profile tally
src/game/delve.ts            client: join, map view, prediction/reconcile, HUD, tags, end screen, debug hooks
tests/unit/delve-map.test.ts
tests/unit/delve-online.test.ts
tests/integration/delve.integration.ts
```
