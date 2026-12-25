# Online delve (Colyseus)

This stage adds one online mode to Emberfall: a **delve** — a short run in a generated place out of time, with other players, a server-owned timer, server-rolled chests, one exit portal and **player-versus-player fights**. It is a first slice, not the full extraction game yet.

- The **single-player game is unchanged**. It runs with no delve server. The portal in Larkspur only shows a toast when the delve server is off.
- The delve server is a **second local process** (Colyseus). It listens on **localhost only**: `127.0.0.1:2567`.
- **One room is one live delve**: the Colyseus room `delve` (class `DelveRoom`). The first player creates it; the next player joins that same room.
- **No art changes**: the generated map uses the existing verdant tileset ids, the existing chest / crystal / rune props and the existing enemy sprites.

![A delve with two characters in it](screenshots/online/delve.jpg)

![A player fight in a delve: Rin (Ava) and Rin (Bram) face each other on the battle screen](screenshots/online/duel.jpg)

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

**Two-player fight check:** with both windows inside the same delve, walk near the other player and press `C` (or click **Duel** on their row in the HUD). The other window shows a prompt with **Accept** and **Decline** and a 15-second countdown. Click **Accept** to open the battle screen. Pick actions on both sides. When a leader falls, the winner walks next to the loot bag and presses `Z`. Extract on the exit portal to bank the bag loot. To test a decline, click **Decline**; to test a timeout, wait 15 seconds. The script `npm run test:online` runs this same flow with two Node clients against a real server.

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

Colyseus schema state (`server/src/state.ts`): seed, size, place, era, theme, width, height, durationMs, remainingMs, endsAt, phase, exitX/exitY, `players` (position x/y, facing, hp, maxHp, pp, maxPp, sprite, weapon/armor/accessory ids, gear summary, connected, extracted, dead, resolved, inFight, lootCount, step), `spots` (x, y, opened, openedBy), `monsters` (enemy key from `data/enemies.json`, name, level, x, y, damage), `duels` (id, phase `pending`/`active`, challenger, target, names, expiresAt, round, awaiting) and `bags` (id, x, y, ownerName, count, opened, openedBy). Bag contents and full fight state stay on the server and travel in messages only.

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
- Each player joins as their **own party leader** (the first member of their single-player party). Join sends the leader character id and level plus the equipped gear ids. The server computes the leader stats itself with `computeStats` from `data/characters.json`, `data/classes.json` and `data/equipment.json` (level growth, class bonuses, gear bonuses). Players join with full leader HP and PP; for example a Lv 1 Rin has 52 HP and 22 PP. At 0 hp the player **dies**: the run ends for them as `death`, and all run loot is **lost**.

### Player fights

A delver can challenge another delver in the same room to a turn-based duel. The fight uses the normal battle rules: the same stats, elements, abilities, items and Defend.

**Challenge**

- Press `C` to challenge the nearest other delver, or click **Duel** on a delver row in the HUD. The client sends `challenge` `{ target }` (the other player's session id).
- The server checks that both players are in the run, not already in a challenge or fight, and not in the 2-second no-challenge window after a flee. It creates a pending duel in `state.duels` and locks **both** players: they cannot move, open chests, loot bags or extract while it is open. The run timer keeps counting down for everyone, and monsters ignore players in a fight (a player in a fight cannot step next to a monster).
- The challenged player sees a short prompt with **Accept** and **Decline** and a 15-second countdown (`DUEL_CHALLENGE_SECONDS = 15`; tests can pass `challengeSeconds` in the room create options). The server also sends `challengePrompt`. The challenger sees a waiting line in the HUD. Both players show an **In a fight** marker in the HUD, on their name tags on the map, and on the battle cards.
- **Decline**, **timeout** (no answer in 15 s), or a dropped/left player cancels the challenge (`challengeResolved` with `declined`, `expired` or `cancelled`). No fight starts and both players unlock.
- **Accept** starts the fight: `duelStart` goes to both players with a snapshot of the two fighters, and the normal battle screen opens.

**The fight**

- Each side has one fighter: the player's own party leader. Stats come from `computeStats` (base + level growth, class, equipment), the element comes from the character data, abilities come from `getBattleAbilities` (innate + class + learned by level), and the gear ids are the ones validated at join. The single-player game state is not changed.
- **HP and PP carry over from the map.** Each leader joins with full leader HP/PP; monster hits and earlier duels change that pool, and a later fight starts with whatever is left. Both leaders keep their current HP and PP after the duel ends.
- **Items**: join sends the battle consumables from the single-player inventory (`Herb`, `Ether Drop`). The server keeps only consumables that heal HP or PP, with counts 0–20. `Revive Ember` and key items are not used in a one-leader duel. Items used in a duel come out of the delver's duel pack, not out of the single-player inventory.
- **Actions**: Attack, Ability, Item, Defend, Flee. Each round both players pick one action. The server validates each action with `validateDuelAction` (known ability, enough PP, item in the pack and usable) and answers a bad action with `duelError`; the player picks again and the round does not start.
- **Turn order by speed**, the same as normal battles: `pvpTurnOrder` sorts by effective speed (buffs add +25% per stack) and breaks ties in seat order (challenger first). Defend halves damage for the whole round, even when the defender is slower. Damage uses the normal `computeDamage` formula (power 100 for Attack, 130–195 for abilities, variance 0.9–1.1, minimum 1). Elements use `incomingAffinity`: Ember beats Moss, Moss beats Tide, Tide beats Ember, ×1.25. Abilities cost PP; heal abilities heal `power + level × 2` (capped at max HP); buff abilities give +25% for their duration and tick down at the end of each round like normal battles.
- **The server settles every round.** When both actions are in, `settleDuelRound` (in `src/engine/duel.ts`, pure and shared) runs the actions in speed order, applies damage, healing, items, PP costs and buffs, and stops the fight at once when a leader falls or a flee succeeds. The server sends the events and the new fighter snapshot to both clients as `duelUpdate`, and syncs HP/PP back to the players' map state. The client never computes a result: it sends `duelAction` and plays the events the server sends back.
- The battle screen reuses the normal battle UI: the battle frame, log, cards, command buttons, icons and the battle background, with the two leaders drawn facing each other using their existing walk sheets. No new art files. The opponent card shows the other leader and player name, HP, PP and tags; the own card shows the local leader, HP, PP, class and status.

**Flee**

- Flee has a chance to fail: `duelFleeChance(mySpd, oppSpd) = clamp(0.5 + (mySpd − oppSpd) × 0.04, 0.15, 0.95)`. The roll uses the duel RNG on the server.
- A failed flee wastes that leader's action for the round; the other leader still acts.
- A successful flee ends the duel at once. Both players return to the map with their current HP/PP. The fleeing player cannot challenge and cannot be challenged for **2 seconds** (`DUEL_FLEE_IMMUNITY_MS = 2000`). The other player sees a "They fled!" result.

**Defeat, loot bag and extraction**

- At 0 HP the leader falls. That player's run ends the same way as dying to a monster: `result` has `outcome: 'death'`, `kept` is empty, and all run loot is in `lost` (it never goes into the guest profile).
- A **loot bag** drops on the map tile where the defeated player fell (`state.bags`). Its contents are the loser's run loot, held by the server. Both players see the bag; the tile is solid. The bag is drawn on the map as a small palette-only pouch (brown when closed, grey when opened; no new art file). The delve HUD has a **Loot bags** panel that lists owner, item count and state (`Z · Open` when you stand next to it).
- The winner can walk next to the bag and press `Z` (or send `open` `{ bagId }`). The server checks range (distance 1), sends `loot` with `bagId` and the items, and adds them to the winner's run loot. A bag opens once. Its contents come from the server and are **only kept if the winner extracts**: if the winner dies or leaves first, the bag loot is dropped with the rest of their run loot.
- The fight result screen shows **Duel won!**, **You fell in the duel**, **You escaped the duel** or **They fled!** with a Continue button. After a defeat, the normal run end screen follows with **Kept** and **Lost**.

**Disconnects and leaves**

- A drop while a challenge is pending cancels the challenge.
- A drop during an active fight pauses the duel for **5 seconds** (`DUEL_DISCONNECT_SECONDS = 5`; tests can pass `duelDisconnectSeconds`). The other player sees a notice. If the player reconnects inside the wait, the fight resumes and the server sends `duelStart` again. If not, the other player wins by **forfeit**, and the drop rule still applies: the disconnected player's run ends and a loot bag drops on their tile.
- A consented leave during a fight forfeits at once with the same drop rule.
- If the room timer runs out during a challenge or fight, the challenge is cancelled and the fight ends with no winner; both players then get the normal `timeout` result.
- If nobody is left in the room, the room disposes as before.

### Timer, extraction, end screen

- The server counts down in state (`remainingMs`, updated four times a second from its own `endsAt`) and ends the run at 0: every unresolved player gets `timeout` and loses their run loot.
- Stepping onto the exit portal tile **extracts** the player (the client also has an `extract` message for standing on the exit, but the step itself resolves it). Extracted loot goes into the **guest profile** on the server (`profileItems`) and is sent back in the `result` message as `kept`; `lost` is empty.
- The end screen shows **Kept** and **Lost** with item icons, the profile bank line, and **Return to camp**. Returning banks kept loot into the single-player state: consumables into `inventory`, equipment into `equipmentBag`, tools into `tools` (through the normal `giveItem` path), then a toast lists what was banked. Loot from death/timeout/leaving is dropped (never added).
- `Esc` `Esc` leaves the delve at once; the run loot is lost. Enter/Z on the end screen returns to camp.

### Leave, reconnect, empty rooms

- A network drop keeps the player's seat, position and run loot for **20 seconds** (`DELVE_RECONNECT_SECONDS`). The Colyseus SDK reconnects with its token; the server sends `welcome` again with the current run loot and profile, and `result` if the run already resolved. If a fight is on, the reconnect window is the shorter duel wait (5 s) and the fight resumes with `duelStart`. If the player does not come back, it counts as a leave: their run loot is dropped (or, in a fight, the opponent wins by forfeit and the bag drops).
- A consented leave (`room.leave()`) removes the player at once and tells the others.
- When the last player is gone and no reconnect is pending, the room disposes itself (`autoDispose = false`, manual `disconnect()`). The next portal entry creates a fresh room with a new seed.
- The room locks when every player is resolved (extracted / dead / timed out).

### Guest profile

`server/src/profiles.ts` keeps an in-memory tally per guest id of items kept from extracted runs. It lives as long as the delve server process. A restart clears it. The real single-player items are the ones banked in the browser when you return to camp.

## Not in this stage

- No team fights, spectators, rankings or rewards for winning a duel beyond the loser's loot bag. A duel is always one leader against one leader.
- No persistent duel stats or history. Fights live and die with the room.
- No looted-gear visuals on the player sprite yet: the delve draws the leader's sprite, and the gear summary shows the equipped weapon / armor / accessory names.
- No server-side accounts, database or anti-cheat beyond the server-owned rules (movement speed, chest range, loot/timer ownership).
- No art changes.

## Tests and screenshots

```bash
npm test                         # unit tests, including tests/unit/duel.test.ts, delve-map.test.ts and delve-online.test.ts
npm run test:online              # two Colyseus clients in Node against a real server on 127.0.0.1:2599
npm --prefix server run typecheck
```

- `tests/unit/delve-map.test.ts` — generator: same seed gives the same map; theme/size/timer from seed; tiles exist in the art manifest; rooms connected, exit reachable, every chest and monster reachable; counts per size.
- `tests/unit/delve-online.test.ts` — movement rate check and move-history trimming; loot roll determinism, valid kinds/ids, duplicate merging, empty pool, names, non-boss monster list.
- `tests/unit/duel.test.ts` — player fight rules: turn order by speed with tie break, damage settle step (attack, Defend halves the round, speed order, abilities, PP cost, heal cap, buffs and tick down, items, minimum damage), action validation, flee chance formula and flee roll (success and fail).
- `tests/integration/delve.integration.ts` — starts the real server and runs SDK clients through: join the same room, both see each other (name, gear, leader hp/pp, facing, position), both see each other move, speed burst rejected, chest opened for both, once-per-run lock, far open refused, chest tile blocked, **challenge decline, challenge timeout, challenge accept with locked chest, invalid action refused, full round exchange in speed order, flee success + 2 s no-challenge window**, **defeat → loot bag drop → winner opens bag → winner extracts and banks both chest and bag loot**, **disconnect mid-fight → forfeit after a short wait → loot bag**, socket drop + auto reconnect keeps seat and loot, exit extracts, profile bank kept, rejoin returns the profile, consented leave, empty room disposed and the next join gets a fresh run.

Screenshots in [`docs/screenshots/online/`](screenshots/online/):

| File | Shows |
| --- | --- |
| `portal.jpg` | The delve portal in Larkspur (crystal prop + palette ring, no new art) |
| `delve.jpg` | A live delve with two players, name tags, HUD (theme, timer, delvers, hp, gear summary, run loot), an opened chest |
| `delve-end.jpg` | The end screen after extracting: Kept (Ether Drop), Lost (nothing), profile bank, Return to camp |
| `duel.jpg` | A player battle: Rin (Ava) and Rin (Bram) face each other on the normal battle screen with HP/PP cards and the server's round log |
| `duel-prompt.jpg` | Challenge prompt with Accept / Decline on the challenged player's screen; **In a fight** markers in the HUD and map tags |
| `duel-ability.jpg` | Ability picker for an owned ability (Gale Slash, 4 PP) with the opponent target bracket |
| `duel-bag.jpg` | Winner next to the closed loot bag on the map; **Loot bags** panel in the HUD; **Z · Open** hint |
| `duel-bag-opened.jpg` | Opened bag on the map (grey pouch), winner's run loot including the bag items, bag row shows **Opened by** |
| `duel-defeat.jpg` | Loser's run end screen: "You fell in the delve", Kept / Lost lists, loot bag left on the map |

## Files

```
shared/delve.ts              constants, sizes, themes, protocol types, seeded generator, move-rate check (client + server)
server/package.json          own package: colyseus, @colyseus/schema, tsx, typescript
server/tsconfig.json
server/src/index.ts          Colyseus Server, /health, define('delve', DelveRoom), localhost listen
server/src/DelveRoom.ts      the room: create, join, move/open/extract, timer, resolve, drop/reconnect, dispose
server/src/state.ts          Colyseus schema classes (DelveState, PlayerState, LootSpotState, MonsterState, DuelState, LootBagState)
server/src/loot.ts           rollLoot (weights, stacks, 1–2 entries)
server/src/data.ts           loads data/items|equipment|tools|enemies.json for the server
server/src/combat.ts         buildLeader (stats from data/characters/classes/equipment.json), loadDuelDb, sanitizeDuelPack
server/src/profiles.ts       in-memory guest profile tally
src/engine/duel.ts           pure player-fight rules: turn order, action validation, round settle, flee chance/roll, item rules
src/game/duel-ui.ts          player battle screen: cards, log, command/ability/item picker, event playback, result modal
src/game/delve.ts            client: join, map view, prediction/reconcile, HUD, tags, challenge prompt, loot bags, end screen, debug hooks
tests/unit/duel.test.ts      player fight unit tests
tests/unit/delve-map.test.ts
tests/unit/delve-online.test.ts
tests/integration/delve.integration.ts
```
