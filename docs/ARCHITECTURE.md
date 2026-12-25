# Architecture (Stage 2 + online delve stage)

The project has five layers:

1. **Pure engine** (`src/engine/*`) — all rules and state transitions. No DOM, no timers, no fetch. Unit-testable under Node.
2. **Browser shell** (`src/game/*`) — canvas rendering, keyboard input, cutscene movement, DOM overlays, battle UI and browser debug hooks.
3. **Desktop editor** (`editor.html`, `src/editor/*`) — a plain TypeScript + DOM single-page app at `/editor.html` with nine pages (including **Enemies** and **Combat**) that edit the same JSON through `/api/data/*`.
4. **Server + content + shared checks** (`server.mjs`, `data/`, `public/assets/`, `scripts/lib/*`) — serves the built game and editor, exposes the JSON content, asset and check APIs, derives the runtime manifest from `data/art-manifest.json`, and validates/round-trips every data file.
5. **Online delve layer** (`shared/delve.ts`, `server/`, `src/game/delve.ts`, `src/engine/duel.ts`, `src/game/duel-ui.ts`) — a separate Colyseus process (one room = one live delve) that owns the seed, generated map, loot rolls, monster spawns, timer, extraction and player-versus-player duels. The browser joins it from the Larkspur portal. The single-player game never needs this process.

## Engine modules

| Module | Responsibility |
| --- | --- |
| `types.ts` | All data/runtime interfaces and `buildDb(bundle)` which turns the `/api/project` payload into `GameDb`. |
| `rng.ts` | Small seeded PRNG (`nextRandom(state)`, `makeRng`, `hashSeed`). Battle RNG state lives in `BattleState`; world seed lives in `GameState.rngState`. |
| `stats.ts` | EXP curve, class resolution, stat computation, stat sync, known/battle abilities, `grantExp`. |
| `spirits.ts` | Collect/bind spirits, Set/Standby switching, Standby counts, summon availability, spending Standby for a summon, recovery ticks, end-of-battle settle. |
| `state.ts` | New game state, flags/variables/quests/lore, conditions, items, tools, equipment, field item use, shop and inn, save slots (2 slots, versioned envelope). |
| `maps.ts` | Layer collision, effective objects/entities, circuit recomputation (switches → gates), `attemptMove` with block pushing, warps. |
| `field.ts` | Facing-tile interaction, chests, gates/keys, torches, signs, save points, doors, NPCs, trigger lookup, Longbow arrow shot. |
| `battle.ts` | Damage formula, affinities, buffs, turn order, party actions, enemy AI, round resolution, victory rewards, defeat, flee, auto-action helper. |
| `events.ts` | Script interpreter (`runScript`, `runScene`) against an `EventContext` supplied by the host. |
| `dialogue.ts` | Placeholder formatting (`{leader}`, `{gold}`), `[[label|lore_id]]` tokenizer and `formatDialogueTokens` (keeps lore tokens clickable). |
| `animation.ts` | Pure frame selection from manifest frame counts: walk columns and the steady 320 ms walk cycle, NPC idle/talk columns, enemy frame cells (row layout or `frames` list), idle/move/attack/hurt/death clips, and renderer source rectangles. |
| `lore.ts` | Lore links, backlinks (from lore and dialogues), broken-link finder, search by text/category and tag collection. |
| `npcs.ts` | NPC lookup, schedule/time-of-day checks and `npcDialogueFor` (conditional dialogue branches on flags, lore, variables and time). |

### Rules worth knowing

**Stat calculation** (`computeStats`)

```
raw[key] = (base[key] + growth[key] * (level - 1)) * classMultiplier[key]
           + classBonus[key] + equipmentBonus[key] + sum(Set spirit bonus[key])
final    = floor(raw) with minimums (HP/ATK/SPD >= 1, others >= 0)
```

Changing a spirit between Set and Standby, changing equipment or changing class calls `syncPartyStats`, which adjusts current HP/PP by the change in maximums (fallen members stay at 0 HP).

**Class resolution** (`resolveClass`)

A class is a candidate when `character` is `"any"` or the hero id, and every element requirement is met by the hero's **Set** spirits. The winner is the candidate with the highest `tier`, then the largest sum of requirements, then data order. When no requirement-based candidate exists, the hero's `defaultClass` (if it resolves to a valid class for that hero) is used; otherwise an implicit `Novice` class is the last fallback. Class abilities replace abilities from lower classes (via the resolution), while innate abilities and level-up learnings are always included.

**Damage** (`computeDamage`)

```
value = max(1, floor(atk * power / 100 - def * 0.4))
value = max(1, floor(value * variance * affinity))
if defend: value = max(1, floor(value * 0.5))
if ward:   value = max(1, floor(value * 0.1))
```

- Normal attack power = 100. Abilities use 130–200, summons use 240–260, the Longbow in battle uses 120.
- Variance is 0.9–1.1 in battle.
- `variance`, `defend` and `ward` are applied in that order and the result is never below 1.
- **Elemental cycle** for incoming attacks: Ember beats Moss, Moss beats Tide, Tide beats Ember, Gale is neutral. An enemy's `affinities` map overrides outgoing multipliers for that species (for example the boss takes 1.25 from Ember and 0.6 from Gale).
- Buffs raise ATK/DEF/SPD by 25% per stack for a number of rounds; they tick down at the end of each round.

**Turn order** (`getTurnOrder`)

All living party members and living enemies are sorted by effective SPD (descending). Ties are broken by party order first, with enemies after the party in their listed order. The Longbow and Defend work without PP; Defend applies for the whole round, even before the defender's turn.

**Aetherling modes**

- `set`: gives its passive bonus and counts toward the owner's class requirements.
- `standby`: gives no bonus and does not count for class requirements. Summons use Standby spirits of the summon's element: `getStandbyCount >= cost`.
- `summon`: `consumeSpiritsForSummon` moves the needed Standby spirits to `recovery` with `recoveryTurns` (3 by default). The summon's damage uses the acting hero and hits every enemy (or the chosen target).
- **Recovery** ticks at the end of a round: a spirit summoned in round 1 goes 3 → 2 at the end of round 1, 2 → 1 at the end of round 2, and returns to `set` at the end of round 3, so it is usable again in round 4. Summoned spirits return to Set when the battle ends (victory or flee). Changing mode to Set restores class and stats immediately.

**EXP** (`expToNext`)

`next = floor(base * level ^ power * multiplier)`; the demo uses `standard: base 16, power 1.35, maxLevel 30`. A hero's `exp` field stores total accumulated EXP. The boss gives 220 EXP, which takes every level-1 hero to level 4.

**Animation** (`animation.ts`)

Walk sheets read `columns` from the manifest (2–16 frames per direction, always 4 rows). `walkFrameColumn(def, timeMs, moving)` maps time to a column so one full loop always takes `WALK_CYCLE_MS = 320 ms` whatever the frame count. All four heroes use 8-frame sheets; idle uses the first walk column. Running and walking share the same cycle. NPC sheets with `idleColumns`/`talkColumns` (all three NPCs: columns 4–5 and 6–9) loop the idle columns while standing and play the talk columns while that NPC's dialogue is open.

Enemy assets with `frameCount: 1` draw one cell, as before. With `frameCount > 1` (frames across a row) or a `frames` cell list, `enemyFrameAt`/`enemyFrameRect` loop the idle frames at `ENEMY_IDLE_FRAME_MS = 320 ms` per frame. When an attack start time is given, the attack frames (`attackFrames` or all frames) play once at `ENEMY_ATTACK_FRAME_MS = 90 ms` per frame, then the sprite returns to its idle loop. `idleFrames` and `attackFrames` are optional lists of indices into the frame list. All 100 current enemies also list `moveFrames`, `hurtFrames` and `deathFrames`: the move clip plays on the enemy's turn, the hurt clip plays with the hit flash, and the death clip plays until the enemy is hidden. Sheets without those fields keep the old idle + attack playback.

## Server (`server.mjs`)

- `--dev`: starts Vite in middleware mode on `PORT` (default 3000) so the game and `/editor.html` are served with HMR. `ALLOWED_HOSTS` adds comma-separated preview hostnames.
- Production: serves `dist/` on `PORT` (default 4173) with SPA fallback to `index.html`. `/assets/*` that is not in the built bundle falls back to `public/assets/`, so images uploaded or replaced in the editor show up without a rebuild.
- `BROWSER_OPEN=0` disables auto-opening in the launcher and the server; `--open` asks the server to open the game URL; `--editor` opens `/editor.html` instead. The launcher passes `--open` unless `BROWSER_OPEN=0` or `--no-open` is set.
- Launcher `scripts/launch.mjs` builds when `dist/index.html` or `dist/editor.html` is missing (or `--build` is passed), then spawns `server.mjs`. `npm run editor` runs it with `--editor`.
- `scripts/lib/art-manifest.mjs` loads, validates, syncs and converts `data/art-manifest.json` into the runtime manifest (including the `backgrounds`, `icons` slot maps and the attached `palette`). `scripts/lib/palette.mjs` loads and validates `data/palette.json`. `scripts/lib/project-checks.mjs` validates every data file (including palette structure and icon slot coverage) and runs the round-trip check. `scripts/lib/style-check.mjs` + `scripts/style-check.mjs` (`npm run style:check`) scan every PNG under `public/assets/` for off-palette colours, gradients, mixed pixel density, soft edges, outline colour and unregistered images, using the dependency-free PNG decoder/encoder in `scripts/lib/png.mjs`. All are shared by the server, the CLI, the editor and the tests.

### HTTP API

| Method + path | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok, name, stage: 2, mode, editor: "/editor.html" }`. |
| `GET /api/project` | Normalized bundle `{ project, manifest, artManifest, data, maps }`. `manifest` is derived from `art-manifest.json` (legacy `manifest.json` fallback); top-level collections are unwrapped. |
| `GET /api/data/:name` | Raw stored JSON for a known name (`characters`, `maps/dungeon`, `dialogues`, `art-manifest`, …). |
| `PUT` or `POST /api/data/:name` | Parse JSON, atomically write the file (`tmp` + rename) and return `{ ok, saved, validation }` for that file. Rejects unknown names and path traversal. |
| `GET /api/assets` | `{ ok, files, images }` — sorted list of images under `public/assets` with pixel size and byte count. |
| `POST /api/assets/upload?path=<rel>` | Binary image body; validates the image header, writes `public/assets/<rel>` and returns `{ ok, rel, path, bytes, size }`. |
| `PUT`/`POST /api/assets/:rel` | Same as upload using an asset-relative path. |
| `POST /api/assets/sync` | Register untracked images in `data/art-manifest.json` and return `{ ok, added, manifest, check }`. |
| `GET /api/checks` | `validateProject` report plus `artCheck` from `checkArtManifest`. |
| `POST /api/checks/roundtrip` | Load → save → reload → compare every JSON file under `data/`. |
| `GET /api/meta` | Supported art kinds, image extensions, image list and `artManifestLoaded`. |

Saving through the data API is the persistence path for the editor. The game itself only reads `/api/project`.

## Online delve (Colyseus)

The online mode is separate from the single-player engine. It reuses the existing tileset ids, map renderer, props, enemy sprites, item/equipment/tool data and the `giveItem` path, but it does not read or change `GameState` while a run is live.

### Server package (`server/`)

- Own `package.json` (`start`: `tsx src/index.ts`, `dev`: `tsx watch src/index.ts`, `typecheck`: `tsc --noEmit -p tsconfig.json`) with `colyseus` 0.18 and `@colyseus/schema` 5. Root scripts: `npm run server`, `npm run server:dev`, `npm run test:online`.
- `server/src/index.ts` creates a Colyseus `Server` with a small `express` app exposing `GET /health` (`{ ok, room: 'delve', host, port }`), defines the room `delve` (`DelveRoom`), and listens on `DELVE_HOST` / `DELVE_PORT` (default `127.0.0.1:2567`, localhost only). SIGINT/SIGTERM call `gracefullyShutdown`.
- `server/src/state.ts` declares the Colyseus schema (builder API, no decorators): `DelveState` (`seed`, `size`, `place`, `era`, `theme`, `width`, `height`, `durationMs`, `remainingMs`, `endsAt`, `phase`, `exitX`, `exitY`, maps `players`, `spots`, `monsters`, `duels`, `bags`), `PlayerState` (adds `pp`, `maxPp`, `inFight`), `LootSpotState`, `MonsterState`, `DuelState` (id, phase `pending`/`active`, challenger, target, names, expiresAt, round, awaiting), `LootBagState` (id, x, y, ownerName, count, opened, openedBy). Bag contents and full duel state live in room memory only. The room sets `this.state = new DelveState()` in `onCreate`.
- `server/src/loot.ts` — `rollLoot(rng, pool, opts)`: 1–2 entries, kind weights item 50 / equipment 42 / tool 8 limited to the kinds present in the pool, price-weighted picks, 35 % chance of a second item stack, duplicate picks merged, `lootCount(entries)` for totals.
- `server/src/data.ts` reads `data/items.json`, `data/equipment.json`, `data/tools.json` and `data/enemies.json` relative to the repo root; `lootPool`, `names`, `gearBySlot` (for gear validation), `withLootNames`, `delveSpawnEnemies` (non-boss enemies only).
- `server/src/combat-runtime.ts` resolves `data/combat.json` through `scripts/lib/combat-modules.mjs` at start, installs the module into `src/engine/combat.ts`, falls back to `sun` with a notice, and `DelveRoom` puts `{ id, name, version, fallback, notice }` in every `welcome`. The duel settle step in `src/engine/duel.ts` then uses the same active module as the browser game (turn order, damage, healing, affinity, flee, resolveAction, checkOutcome).
- `server/src/combat.ts` builds the server-side duel data: `loadDuelDb()` builds the engine `GameDb` from `data/*.json`; `buildLeader({ id, level }, gear)` computes one leader's stats with `computeStats`/`getClassFor`/`getBattleAbilities`; `sanitizeDuelPack(items)` keeps only battle consumables that heal HP/PP with counts 0–20.
- `server/src/profiles.ts` keeps the in-memory guest profile: `addProfileLoot(guestId, kept)` on extraction, `getProfileItems(guestId)` for welcome/result messages. It is process memory only.

### `DelveRoom` (one room = one live delve)

- `onCreate(options)`: picks the seed (`options.seed` or 8 random hex chars), meta from `delveMetaFromSeed(seed, options.size)` (theme = place + era, size, timer from the size; `options.timerSeconds` allowed for tests), generates the map with `generateDelveMap(seed, meta.size)`, seeds the loot RNG (`loot:<seed>` stream), fills `state.spots` from the generated chests, assigns each generated monster spawn a monster key from the shuffled non-boss enemy list (`monsters:<seed>` stream) with `damage = 8 + level * 2`, sets `maxClients = 8`, `autoDispose = false`, registers `move` / `open` / `extract` handlers, and starts a 250 ms clock that recomputes `remainingMs` from `endsAt` and calls `endRun('timeout')` at 0.
- `onJoin(client, options)`: rejects when the room is ended/locked, validates `guestId` (`^[a-zA-Z0-9_-]{3,40}$`), display name (trimmed, 20 chars, default `Wanderer-XXXX`), rejects a guest already in the room (`ALREADY_IN_DELVE`), picks `sprite` from `PLAYER_SPRITES`, validates `gear` ids against `gearBySlot` to build the gear summary, builds the player's leader from `options.leader { id, level }` (default Rin Lv 1) with `buildLeader` and stores its `hp/maxHp/pp/maxPp`, sanitizes `options.items` into the duel item pack, chooses a free spawn slot, creates the `PlayerState`, sends `welcome`, and broadcasts a join notice to the others.
- `move` `{ dir }`: the only movement input. Rejects bad directions; refuses moves while the player is in a pending challenge or duel (`inFight`, notice `in-fight`); checks `checkMoveRate(recentMoves, now)` (70 ms minimum interval, 3 steps per 400 ms window); turns the player (`dir` is synced even when the step is refused); computes the next tile from `DIR_VECTORS`; refuses walls/water/edges/chest tiles/monster tiles/loot bag tiles (`canStandOn`); records the accepted timestamp; updates `x`, `y`, `step`; entering the exit tile resolves the player as `extracted`; a step onto a tile 4-adjacent to a monster deals the strongest adjacent monster's damage (`hurt`) unless the player is in a fight (monsters ignore fighters); hp 0 resolves the player as `death` (loot dropped and, in a duel, a loot bag is created). Refusals send `moveRejected { reason, x, y, dir }`.
- `challenge` `{ target }` / `challengeRespond` `{ duelId, accept }`: one pending duel per pair (`state.duels`, 15 s expiry checked by the clock); locks both players (`inFight`) and starts the fight on accept. `duelAction` `{ duelId, action }`: validated with `validateDuelAction`; once both actions are in, `resolveDuelRound` calls the shared `settleDuelRound` and sends `duelUpdate` events + snapshot to both. `startDuel`, `finishDuel`, `dropLootBag`, `forfeitDuel`, `abortDuel`, `clearPendingDuel`, `tickDuels` manage the rest. Detailed rules: [ONLINE.md](ONLINE.md#player-fights).
- `open` `{ spotId }` or `{ bagId }`: refuses while locked in a fight. For a chest (`spotId`), requires an existing, unopened spot at Manhattan distance 1, rolls `rollLoot` once, locks the spot (`opened`, `openedBy`), merges the roll into the player's run loot, sends `loot { spotId, items, loot }` to the opener and a notice to everyone. For a loot bag (`bagId`), requires an unopened bag at Manhattan distance 1, marks it opened + `openedBy`, moves its server-held contents into the opener's run loot and sends `loot { bagId, items, loot, bag }`. Re-opening returns a notice and never rolls again.
- `extract`: accepted only while standing on the exit tile (normally the resolving step already happened on arrival).
- `resolvePlayer(player, outcome, detail?)`: idempotent. `kept` = run loot for `extracted`, otherwise `lost = run loot` and `kept = []`; extracted loot goes through `addProfileLoot`; sends `result { outcome, kept, lost, profileItems, message?, guestId }` to the player and broadcasts a notice when asked. `checkAllResolved()` ends and locks the room when every player is resolved.
- `endRun(reason)`: marks `phase = 'ended'`; on `timeout` resolves every unresolved player as `timeout` (loot lost) and broadcasts the collapse notice; then `lock()`.
- Disconnect handling: `onDrop` sets `connected = false`, cancels a pending challenge, holds the seat with `allowReconnection(client, 20)` (inside an active duel the duel wait is `DUEL_DISCONNECT_SECONDS`, default 5 s, then `forfeitDuel` awards the win and drops the bag); on success it marks the player connected again (run loot, position and opened chests stay) and resumes a paused duel with `duelStart`. `onReconnect` re-sends `welcome` (with run loot, items and profile), `duelStart` if in a fight, and `result` if resolved. `onLeave` handles consented leaves idempotently, forfeits an active duel and drops the leaving player's unresolved run loot. When `players.size === 0` and no reconnect is pending, `maybeDispose()` calls `disconnect()`; `onDispose` clears the maps.
- Rejecting a join with `throw new Error('CODE')` surfaces as the error message in the client SDK (`DELVE_ENDED`, `ALREADY_IN_DELVE`, `GUEST_ID_REQUIRED`).

### Shared module (`shared/delve.ts`)

Imported by both sides, so the game and the server cannot drift:

- Constants: `DELVE_ROOM_NAME = 'delve'`, `DELVE_HOST`, `DELVE_PORT`, `DELVE_MAX_PLAYERS = 8`, `DELVE_RECONNECT_SECONDS = 20`, `DELVE_STEP_MS = 170`, `LOOT_SPOT_RANGE = 1`, `DUEL_CHALLENGE_SECONDS = 15`, `DUEL_FLEE_IMMUNITY_MS = 2000`, `DUEL_DISCONNECT_SECONDS = 5`, `MOVE_RATE`, `PLAYER_SPRITES`.
- Sizes: `DELVE_SIZES` — small 32×24 / 6 rooms / 4 chests / 3 monsters / 2 doors / 360 s; medium 40×30 / 8 / 6 / 5 / 3 / 480 s; large 48×36 / 10 / 8 / 7 / 3 / 600 s (medium is the 8 minute run).
- Themes: `DELVE_PLACES` + `DELVE_ERAS`, `delveThemeFromSeed`, `delveSizeFromSeed` (30/40/30), `delveMetaFromSeed`.
- Protocol types: `DelveJoinOptions` (adds `leader { id, level }` and `items` pack), `DelveCreateOptions` (adds test overrides `challengeSeconds`, `duelDisconnectSeconds`, `reconnectSeconds`), `DelveMoveMessage`, `DelveOpenMessage` (adds `bagId`), `DelveWelcomeMessage` (adds `items`), `DelveLootMessage` (adds `bagId`), `DelveHurtMessage`, `DelveNoticeMessage`, `DelveRejectedMessage`, `DelveResult` (adds outcomes `forfeit` and `timeout`), `DelveResultMessage`, `DuelAction`/`DuelEvent`/`DuelStat`/`DuelBuffState` (re-exported from `src/engine/duel.ts`), `DelveDuelView`, `DuelFighterView`, `DelveBagView`, and the structural `DelveStateView` used by the client to read the decoded schema state (`players` with `pp/maxPp/inFight`, `duels`, `bags`).
- Movement: `checkMoveRate(recent, now, rate?)` returns `{ ok, reason?: 'too-fast' | 'too-many' }`; `trimMoveHistory` keeps the timestamps still inside the window.
- Generator: `generateDelveMap(seed, sizeOverride?)` returns `{ meta, map, spawn, spawnSlots, exit, lootSpots, monsterSpawns, doors, rooms }`. Deterministic from the seed via the shared PRNG (`hashSeed`/`makeRng` in `src/engine/rng.ts`) with separate streams (`size:`, `theme:`, `map:`): non-overlapping rooms on a grid, a nearest-neighbour room chain plus 0–2 loop corridors, sealed doors (threshold gate objects, `opened: true`), floor variants and optional pools, best-effort wall decoration, BFS spawn slots, the exit portal in the room farthest from the spawn, chests in inner-ring tiles of non-spawn rooms away from the exit, monster spawns away from chests/exit/each other, `dark: true`, `ambient: 0.42`. All tile ids are existing tileset ids; map entities are `chest` spots plus one `portal` exit; `isDelveWalkable` and `delveDistances` (BFS) are exported for the client pathfinder and tests.

### Client (`src/game/delve.ts` + engine hooks)

- `Game.mode` gains `'delve'`. The hub camp has a new town entity `portal_delve` (`kind: 'portal'`, `(19,13)`, solid) in `data/maps/town.json` and `scripts/seed-demo.mjs`; `entityIsSolid` treats `portal` as solid, `interactEntity` returns `{ type: 'portal', entityId }`, and `Game.handleInteract` calls `await this.delve.enter()`. `scripts/lib/project-checks.mjs` accepts the new kind. `Renderer.addEntity` draws a `portal` as the existing `crystal_on` prop with a palette ring and a small chevron; dark maps punch a cool glow for it (no new art files).
- `DelveClient.enter(options?)`: resolves the guest identity (`localStorage` `emberfall.guestId` / `emberfall.guestName`), shows the connecting card, and calls `new Client(url).joinOrCreate('delve', { guestId, name, sprite, gear })` with a 5 s timeout. The default URL is `ws(s)://<page host>:2567`, overridable with `VITE_DELVE_URL`. `joinOrCreate` resolves before the first state patch, so the client waits for `state.seed` and the first player before switching to mode `delve`. On failure (server off, timeout, refused join) it tears down the layer, shows a toast ("The portal is dark. Start the delve server with: npm run server") and stays in camp; single-player is untouched.
- The client never builds the map from anything but `state.seed` + `state.size`: it calls the same `generateDelveMap`, then draws with the existing `renderer.renderMap` using a view map = generated map + monster spawns as `trigger` entities whose `marker` is the enemy key (the renderer's existing rune + enemy idle loop) and a runtime state clone with `entities[mapId:lootId] = { opened }` so opened chests draw open. The single-player `GameState` is not mutated.
- Local player: sends `{ dir }` immediately for every step, predicts the tile when the local map says the target is free, animates over `DELVE_STEP_MS` with `walkFrameColumn`, and tracks the predicted tiles in order. State patches confirm predictions; `moveRejected` for `blocked` keeps the turn, rate/bad rejections snap to the server tile and facing; unexpected position changes snap too. Remote players are interpolated from their drawn position to the new server tile over `DELVE_STEP_MS`.
- HUD (DOM layer `#delve-layer`, z-index 9): theme, size, opened chests, timer (`mm:ss`, turns red under 30 s), delver list (name, gear summary, status: HP / Escaped / Lost / Offline, loot count), own hp bar, gear summary and run loot, notices, hint bar, and name + mini HP tags above every visible character. `Esc` arms a "press again to leave" hint; the second `Esc` abandons (run loot dropped). Z / Enter / Space opens an adjacent unopened chest through the server. Stepping on the exit requests extraction.
- `result` message → end screen (`[data-testid="delve-end"]`): outcome title, kept and lost lists with `icons.items` icons, profile bank line, **Return to camp** (also Enter/Z/Space/Esc). Return leaves the room, banks kept loot through `giveItem` (items → inventory, equipment → equipmentBag, tools → tools), toasts the banked list, restores the single-player HUD, actors and camera.
- Network drop: the SDK reconnects automatically inside the 20 s grace; `onDrop`/`onReconnect` show a notice and a toast, and the resent `welcome` restores run loot/profile. Unexpected room close with a visible result keeps the end screen usable; without a result it returns to camp with a toast.
- Player fights on the client: `challenge` targets come from `C` (nearest delver) or the HUD **Duel** button; `challengePrompt` opens the accept/decline prompt with a countdown; `challengeResolved` closes it; `duelStart` opens `DuelUI` (`src/game/duel-ui.ts`) and hides the delve HUD layer; `duelUpdate` events are replayed in order (HP/PP bars animate, log lines append, attacks lunge) and then replaced by the server snapshot; `duelError` shows a message in the log. `DuelUI` sends only `duelAction`; it reuses the battle frame, log, cards, command buttons, icons and CSS, and draws both leaders with `Renderer.renderDuel` (existing walk sheets, no new art). After a loss the `result` end screen waits until the duel result modal closes. Loot bags draw as a palette-only pouch (`kind: 'bag'`) and open with `Z`/click before chests. The client debug snapshot adds `bags`, `duels`, `prompt` and `duel`.
- Debug hooks (`window.__ember`): `enterDelve(options?)`, `leaveDelve()`, `delve()` (snapshot: phase, roomId, theme, seed, size, remainingMs, exit, players, spots, monsters, loot, profileItems, result, connectionLost, bags, duels, prompt, duel), `delveStep(dir)`, `delveWalkTo(x, y)` (BFS path over free tiles, prefers avoiding monster-adjacent tiles, uses the normal client step path), `delveOpen()` (opens an adjacent unopened loot bag first, else an unopened chest), `delveChallenge(guestId?)` (challenge another delver in the room, or the nearest one).

### Tests for the online layer

- `tests/unit/delve-map.test.ts`: determinism (same seed + size → identical output), different seeds → different maps, theme/size/timer, grid/layer/collision shape, every tile id exists in the art manifest tilesets, border walls, counts per size, exit/chests/monsters/doors/spawn slots on valid distinct tiles, rooms connected and exit reachable from spawn, every chest and monster has a reachable neighbour, solid tiles not walkable, larger runs have more content and longer timers.
- `tests/unit/delve-online.test.ts`: movement rate check (accepts client cadence, rejects too-fast, rejects a fourth step in the window, trims history) and the server loot roll (deterministic, valid ids/kinds, stacks merged, empty pool, names, non-boss monster list).
- `tests/unit/duel.test.ts`: turn order by speed with tie break, damage settle step (attack, Defend halves the whole round, speed order, abilities and PP cost, heal capped at max HP, buffs and tick down, items, minimum damage), action validation, flee chance formula and flee roll (success and fail).
- `tests/integration/delve.integration.ts` (`npm run test:online`, run with `tsx`): spawns the real server on `127.0.0.1:2599` and uses `@colyseus/sdk` clients in the same room (fixed seed + small size + timer overrides): synced state and presence, movement visibility, rate-limited burst, chests, challenge decline, challenge timeout, challenge accept with locked chest and leader HP/PP, invalid action refused, full round exchange in speed order, flee + 2 s no-challenge window, defeat → loot bag → winner opens → extract and bank bag + chest loot, disconnect mid-fight → forfeit → loot bag, socket drop + auto reconnect keeping seat/position/loot, extraction + profile bank, consented leave, rejoin profile, empty room disposal. Chatty SDK reconnect info lines are expected output.
- Browser check (Playwright, run while building the screenshots): offline portal toast, both pages enter through the real portal, HUD and movement, challenge prompt with countdown, **In a fight** markers and locked movement, battle screen on both clients, round settle, ability picker with PP cost, flee, second duel to defeat and the loser end screen, winner sees the bag on map + HUD and opens it with `Z`, no console errors.

## Browser shell

### `main.ts` — game loop and state machine

`Game` has modes `boot`, `title`, `map`, `battle`, `delve`. On boot it fetches `/api/project`, builds `GameDb`, preloads every manifest image into the `Renderer`, creates the UI manager, installs input listeners and the debug hook, then shows the title screen. `/index.html?testplay=<sceneId>` (used by the editor's **Test play** button) starts a new game and runs that scene first instead of `opening`.

**Map loop**

- The canvas is 480×320 (16×10 tiles of 32 px). The renderer draws flat ground layers first, then sorts tall 3/4 object tiles (`TALL_TILE_IDS`: trees, bushes, rocks, walls, roofs, doors, pillars, statues, braziers, gates, ...), props, entities, NPCs, the leader and the follower by their tile Y so closer objects overlap farther ones. Ground tiles stay flat and tall tiles use `sortY = y * 32 + 30`, so a tree canopy overlaps the tile below and a delver north of a tree or wall is drawn behind it. `dark` maps add a lighting mask with punched holes for the party, lit torches, active crystals, waystones and the boss rune, plus additive colored glows.
- Building entities (`kind: 'building'`) draw the building sheet cropped to the manifest `art` rectangle (this removes the baked caption line), anchored at the source door point on the bottom centre of the door tile, at `scale: 1` (doors are taller than a 42–46 px character), with `sortY = ey * 32 + 30`. Walls block walking through the map `collision` rows in `data/maps/town.json`; the roof tiles north of the wall stay walkable and draw behind the roof. `entityIsSolid` treats buildings as solid, `interact()` skips building entities so the `door` entity on the same tile still opens the shop/inn/hall dialogue.
- The camera follows the leader's fractional pixel position centered on screen, clamped to map bounds, with smoothing (snapped after warps, loads, battles and debug teleports).
- Input is frame-rate independent of key repeat: held direction keys keep stepping, and each fresh key press also queues one tap so short/test key presses complete a full tile. Running halves the step time (170 ms walk, 108 ms run).
- Each step calls `attemptMove`, which turns, pushes a single block when the tile behind is free, updates `state.x/y`, and recomputes circuits. A pushed block on a floor switch opens its circuit's gate and shows a toast.
- When a step animation finishes, `onStepFinished` runs in this order: increment `playSteps`; check for a **warp** (map change, circuit recompute, actor reset, toast with map name); check for a **step trigger** (runs a scene under a busy lock); otherwise roll a **random encounter** (map encounter table, after at least 3 steps since the last battle, unless suppressed by debug).
- The follower (second party member) consumes a queue of the leader's vacated tiles, one tile per leader step, so it always trails directly behind the leader's path. After warps, loads and battles the actors snap: the follower stands on the walkable tile opposite the leader's facing.

**Interaction**

`handleInteract` (Z/Enter/Space/click) uses `interact()` on the tile in front of the leader and routes the result: dialogue graph, save-point modal, shop modal, inn modal, scene, portal (connects to the delve server through `DelveClient.enter`), or toast messages. Busy is held for the whole async flow so input cannot overlap. Chests mark runtime `opened`, set their `setFlag`, and grant gold/items/tools/spirits; tools and key items are stored separately from consumables.

**Dialogue runner**

`runDialogue(id)` follows `next` chains. A node's conditional choices are filtered, shown with the node's speaker/portrait/pages, and the picked choice either jumps to `next` or runs a `scene`. A node without choices can use `next` or `scene`. Scenes use `runScript`; `say` is recursive into this runner. `move` animates an NPC tile by tile through renderer overrides, then writes the final tile to entity runtime state so collision and extra interactions see the new position.

**Battles**

`runBattle(encounterId)` snapshots the party (for defeat retry), hides HUD/toasts, resets actors, sets mode `battle`, and hands control to `BattleUI`. `BattleUI` stores the engine `BattleState` on the game so the canvas keeps drawing the battle background and enemies behind DOM panels. It loops:

1. For each living party member in party order, prompt for one action (nested pickers for abilities, items, tools, Aetherlings, summons and targets).
2. Call `resolveRound(...)` once and animate the returned log events with short delays while updating enemy cards and party cards. Enemy attack log events carry `source` (the enemy uid); `BattleUI` sets `enemyAttack = { uid, start }` and passes it through `game.setBattleView(battle, targetUid, enemyAttack)` to `renderer.renderBattle(...)`, so that enemy plays its attack frames. The state is cleared at the end of the round.
3. On `victory`: `awardVictory` adds EXP/gold, levels up, returns recovering spirits to Set, syncs stats, then show rewards and wait for **Continue**.
4. On `fled`: settle recovering spirits and leave.
5. On `defeat`: show **Retry Battle** (restore the pre-battle snapshot and rebuild the battle) or **Return to Title**.

Battle UI never computes damage or turn order; it only renders state and collects choices.

**Save/load**

`saveSlot(slot)` calls `saveToSlot(localStorage, slot, state, db)`; `loadSlot(slot)` reads the envelope, restores state in place, syncs stats, recomputes circuits, resets actors/camera and updates the HUD. The title, waystone modal and pause Save/Load panel all use these two methods. Only two slots exist.

### `overlays.ts` — DOM UI

`UIManager` owns the title screen, dialogue box, numbered choice buttons, pause shell (Party, Items, Aetherlings, Equipment, Quests, Lore, Save/Load), the lore popup, waystone modal, shop, inn, event-choice modal, toasts and HUD.

- Dialogue pages are rendered with `formatDialogueTokens`: `{leader}`/`{gold}` placeholders fill in, and `[[label|lore_id]]` becomes a gold `.lore-term` button. Clicking a term opens `openLorePopup`, which shows the entry, links and backlinks; **Back · Esc** closes it without closing the dialogue.
- The pause **Lore** tab lists unlocked entries (`state.lore`), filters them live by search (title, category, tags, summary, body), and shows the selected entry with clickable links and backlinks.
- Tests use stable `data-testid` attributes on key controls (`dialogue-box`, `dialogue-speaker`, `lore-popup`, `pause-tab-lore`, `lore-entry`, `party-card-<id>`, `hud-party`, …).

- The whole stage uses a 3:2 aspect ratio and container-query sizing so the 480×320 canvas and DOM UI scale together.
- While an overlay is open, `isBlocking()` is true and keyboard events route to `UIManager.handleKey` (advance/pick choices, close modal with `Esc`/`X`).
- Pause actions and shop purchases show inline notices instead of toasts so messages never cover the active panel. Toasts are used on the map for pickups, map entry, mechanism messages and tool shots.
- The HUD shows location, current quest objective, party HP/PP bars, gold, a Menu button and a Longbow button.

### `renderer.ts`

- Loads every image in the runtime manifest derived from `data/art-manifest.json` (`tilesets`, `sprites`, `portraits`, `props.tiles`, `enemies`, `ui`). No image paths or frame sizes are hard-coded.
- Draws map layers from flat arrays, props from their own frame `src`/`col`/`row`/`anchor`, character frames from 4-direction sheets using the manifest `columns`/`rows`, `rowOrder`, `anchor` and `animation.ts` (`walkFrameColumn` + `characterFrame`), the arrow trail for the Longbow, and the lighting pass. NPC entities with an `npcId` draw the NPC record's sprite.
- Draws battle scenes procedurally (arches, floor ellipses, motes, ward aura, target bracket) and enemy sprites from their sheet frames using `enemyFrameRect` (single cell, idle loop, or attack playback when `enemyAttack` matches the enemy uid), `scale` and `anchor`. Map trigger markers with a `marker` enemy key draw the same enemy and its idle loop on the map. Entity kind `portal` (hub camp and delve exit) draws the `crystal_on` prop with a palette ring and a chevron; the lighting pass adds a cool glow for it.

### Debug hook

`window.__ember` is installed for tests and debugging:

| Member | Effect |
| --- | --- |
| `ready` | `true` after boot completes. |
| `getState()` | Deep copy of `GameState`. |
| `getMode()` | `boot`, `title`, `map`, `battle` or `delve`. |
| `isBlocked()` | True when busy, when a UI overlay is open, or mode is not `map`. |
| `teleport(mapId, x, y, dir?)` | Moves the party without a warp; returns boolean. |
| `startBattle(encounterId)` | Runs a battle through the UI and resolves with `victory`, `fled` or `title`. |
| `suppressEncounters(bool)` | Disables random encounters for deterministic tests. |
| `interact()` | Runs the normal facing-tile interaction. |
| `pressTool()` | Fires the Longbow if owned. |
| `save(slot)`, `load(slot)` | Save/load helpers for tests. |
| `enterDelve(options?)` | Join the Colyseus delve server from code (same path as the portal); resolves `true` on success. |
| `leaveDelve()` | Abandon the current delve (run loot dropped) and return to camp. |
| `delve()` | Snapshot of the live delve: phase, room, theme, seed, size, timer, exit, players, spots, monsters, run loot, profile, result. |
| `delveStep(dir)` | One predicted client step (same path as a key press). |
| `delveWalkTo(x, y)` | Walk the local delver to a tile with normal client steps (BFS path); used by browser checks and screenshots. |
| `delveOpen()` | Send `open` for an adjacent unopened loot bag first, else an unopened chest; returns its id or `null`. |
| `delveChallenge(guestId?)` | Challenge another delver in the same delve (default: the nearest one); returns the target session id or `null`. |

## Assets

`public/assets/` holds **147 PNG files**, all on the 32-colour palette from `data/palette.json`: 40 untouched Navi originals (tileset, original walk sheets, seven 96×96 portraits, prop sheet, `sprites/enemies.png`, original demo enemy sheets, 12 Bogey sheets, three Larkspur buildings, title painting, battle background, icon sheets, battle UI frame) plus 107 Sprite Animator sheets — 4 hero 8-frame sheets, 3 NPC 10-column walk/idle/talk sheets, Moss Slime actions + alternate battle sheets, Gloom Bat and Hollow Bellringer action sheets, and 96 animated Bogey sheets in `public/assets/sprites/enemies-bogey-anim/`. All 107 animator sheets outline with `#0f1031`. `npm run style:check` reports 0 errors and 0 warnings: every PNG is 100% on-palette with hard alpha edges. `npm run art:check` reports 163 assets and 147 images.

The old code-generated placeholder set is kept in `art-fallback/` (18 PNGs + `README.md`), outside the served path. `scripts/generate-assets.mjs` contains a small PNG encoder (zlib + CRC) and pixel-drawing routines that produce those 18 PNGs and the legacy `data/manifest.json`; `npm run art:restore-fallback` copies `art-fallback/` back into `public/assets/` and runs `art:check`, and `npm run assets` redraws the placeholders in `public/assets/`. The animated sheets and their manifest entries stay in place either way.

`data/art-manifest.json` (v2) is the canonical art manifest: **163 assets** across those 147 image files (1 tileset, 1 `bg`, 7 sprites, 7 portraits, 16 props, 3 buildings, 2 `icons` sheets, 100 enemies, 2 UI images and 24 `image.*` reference entries), with kind, key, path, frame grid, anchor and kind-specific cells. `icons` sheets list `slots` (names in grid order; the runtime maps each name to `{ index, col, row }`), and `bg` assets are single full images. Sprites accept 2–16 columns × 4 rows, with optional `animFrames`, `idleColumns` and `talkColumns`; enemy assets may be single-frame (`frameCount: 1`) or animated (`frameCount > 1` across a row, or a `frames` list, with optional `idleFrames`, `moveFrames`, `attackFrames`, `hurtFrames`, `deathFrames` and `tier`). `data/palette.json` holds the 32-colour master palette and outline colour; the server attaches it to the runtime manifest (`manifest.palette`) and to `/api/checks`. `scripts/art-manifest.mjs` (`npm run art:check`, `npm run art:sync`, `--init`), `scripts/style-check.mjs` (`npm run style:check`), `scripts/normalize-outline.mjs` and the editor's **Assets** page maintain and check it. See [ART_SPEC.md](ART_SPEC.md) and [STYLE_GUIDE.md](STYLE_GUIDE.md).

Rendering and art-slot wiring: `renderer.renderBattle` draws `manifest.backgrounds.battle` behind the enemies and drops the old procedural arches/floor/motes/vignette; a missing background falls back to flat palette bands. `BattleUI` draws `manifest.ui['battle-frame']` above the canvas and behind the HUD panels (flat ink/amber border when missing), command buttons use `icons.commands`, and the item/tool pickers use `icons.items`. `src/game/icons.ts` builds manifest-driven icon and prop markup (`iconHtml`, `propIconHtml`) with flat palette fallbacks when a sheet, slot or file is missing; `Game.assetAvailable()` reads the renderer's loaded-image set. `overlays.ts` uses `icons.items` for the pause item list, key items, equipment bag/equipment rows, shop rows and the HUD Longbow button, and the `save_on` prop sprite for the waystone and pause brand. `src/engine/palette.ts` resolves every code-drawn colour (shadows, glows, arrow trail, ward aura, target bracket, fallbacks) through the palette. The old CSS letter tiles, spirit orbs, save/pause crystals, coin dots, loading crystal and the procedural battle art are removed. The only text-initial placeholders left are editor list avatars (classes, quests, lore, NPCs without a portrait) and the editor's “No portrait / No sprite” empty states.

`scripts/seed-demo.mjs` writes the Emberfall data files: project, characters, classes, abilities, items, equipment, tools, enemies, encounters, shops, spirits, summons, dialogues, story, 13 lore entries, 3 NPC records and both tile maps. It leaves `art-manifest.json`, `palette.json` and `manifest.json` untouched.

## Stage 2 editor

- `editor.html` loads `/src/editor/main.ts`; Vite builds it as a second HTML entry (`dist/editor.html`).
- `src/editor/store.ts` loads `/api/data/*` and `/api/project` once, tracks dirty files, saves one file or all dirty files, and refreshes dependent state. `src/editor/api.ts` wraps the data, asset and check endpoints. `src/editor/ui.ts` holds shared helpers (`esc`, `field`, stat labels, lore categories, save notices).
- Eight pages in `src/editor/pages/`: `characters.ts`, `classes.ts`, `story.ts`, `lore.ts`, `npcs.ts`, `enemies.ts`, `assets.ts`, `checks.ts`. Each page renders into its own root element and saves through the same store. The **Enemies** page edits `data/enemies.json` and builds its enemy sprite picker from every `enemy.<key>` asset in the manifest (99 with the demo and Bogey art), with cell previews, search and tier filter. The **Assets** page adds the master palette strip (`palette.json`) and per-image style badges from `styleCheck` (`/api/checks`); the **Checks** page shows the style summary card.
- The editor mirrors the game formulas (character stat preview, NPC dialogue tree, lore links/backlinks) and uses engine helpers (`npcDialogueFor`, `searchLore`, `loreBacklinks`, `dialogueLoreBacklinks`); edits are checked with `validateProject` on the server.
- Playwright coverage: `tests/e2e/editor.e2e.mjs` exercises all nine pages (including the Enemies picker, a new enemy with Bogey art, and the Combat module list/switch/import), the test-play flow and the game load confirmation, then restores `data/`.

Engine rules stay UI-agnostic; the editor and the game share types, checks and formulas.


## Combat modules

Battle rules live in `public/combat/<id>/` (`manifest.json`, `rules.json`, `module.js`). The contract is `shared/combat.ts`; the active id is `data/combat.json`. The browser boot loader is `src/engine/combat.ts` (dynamic import of `/combat/<id>/module.js`, validation, fallback to `sun`), the online loader is `server/src/combat-runtime.ts`, and the shared catalog/importer is `scripts/lib/combat-modules.mjs`. The editor **Combat** page lists modules, sets the active one and imports folders/zips after validation. See [docs/COMBAT_MODULES.md](COMBAT_MODULES.md).
