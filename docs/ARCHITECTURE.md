# Architecture (Stage 2)

The project has four layers:

1. **Pure engine** (`src/engine/*`) — all rules and state transitions. No DOM, no timers, no fetch. Unit-testable under Node.
2. **Browser shell** (`src/game/*`) — canvas rendering, keyboard input, cutscene movement, DOM overlays, battle UI and browser debug hooks.
3. **Desktop editor** (`editor.html`, `src/editor/*`) — a plain TypeScript + DOM single-page app at `/editor.html` with eight pages (including **Enemies**) that edit the same JSON through `/api/data/*`.
4. **Server + content + shared checks** (`server.mjs`, `data/`, `public/assets/`, `scripts/lib/*`) — serves the built game and editor, exposes the JSON content, asset and check APIs, derives the runtime manifest from `data/art-manifest.json`, and validates/round-trips every data file.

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
| `animation.ts` | Pure frame selection from manifest frame counts: walk columns and the steady 320 ms walk cycle, enemy frame cells (row layout or `frames` list), idle loop and attack playback, and renderer source rectangles. |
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

Walk sheets read `columns` from the manifest (2–16 frames per direction, always 4 rows). `walkFrameColumn(def, timeMs, moving)` maps time to a column so one full loop always takes `WALK_CYCLE_MS = 320 ms` whatever the frame count; idle uses the first walk column. Running and walking share the same cycle.

Enemy assets with `frameCount: 1` draw one cell, as before. With `frameCount > 1` (frames across a row) or a `frames` cell list, `enemyFrameAt`/`enemyFrameRect` loop the idle frames at `ENEMY_IDLE_FRAME_MS = 320 ms` per frame. When an attack start time is given, the attack frames (`attackFrames` or all frames) play once at `ENEMY_ATTACK_FRAME_MS = 90 ms` per frame, then the sprite returns to its idle loop. `idleFrames` and `attackFrames` are optional lists of indices into the frame list.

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

## Browser shell

### `main.ts` — game loop and state machine

`Game` has modes `boot`, `title`, `map`, `battle`. On boot it fetches `/api/project`, builds `GameDb`, preloads every manifest image into the `Renderer`, creates the UI manager, installs input listeners and the debug hook, then shows the title screen. `/index.html?testplay=<sceneId>` (used by the editor's **Test play** button) starts a new game and runs that scene first instead of `opening`.

**Map loop**

- The canvas is 480×320 (16×10 tiles of 32 px). The renderer draws baked layers, then sorts props, entities, NPCs, the leader and the follower by their tile Y so closer objects overlap farther ones. `dark` maps add a lighting mask with punched holes for the party, lit torches, active crystals, waystones and the boss rune, plus additive colored glows.
- The camera follows the leader's fractional pixel position centered on screen, clamped to map bounds, with smoothing (snapped after warps, loads, battles and debug teleports).
- Input is frame-rate independent of key repeat: held direction keys keep stepping, and each fresh key press also queues one tap so short/test key presses complete a full tile. Running halves the step time (170 ms walk, 108 ms run).
- Each step calls `attemptMove`, which turns, pushes a single block when the tile behind is free, updates `state.x/y`, and recomputes circuits. A pushed block on a floor switch opens its circuit's gate and shows a toast.
- When a step animation finishes, `onStepFinished` runs in this order: increment `playSteps`; check for a **warp** (map change, circuit recompute, actor reset, toast with map name); check for a **step trigger** (runs a scene under a busy lock); otherwise roll a **random encounter** (map encounter table, after at least 3 steps since the last battle, unless suppressed by debug).
- The follower (second party member) consumes a queue of the leader's vacated tiles, one tile per leader step, so it always trails directly behind the leader's path. After warps, loads and battles the actors snap: the follower stands on the walkable tile opposite the leader's facing.

**Interaction**

`handleInteract` (Z/Enter/Space/click) uses `interact()` on the tile in front of the leader and routes the result: dialogue graph, save-point modal, shop modal, inn modal, scene, or toast messages. Busy is held for the whole async flow so input cannot overlap. Chests mark runtime `opened`, set their `setFlag`, and grant gold/items/tools/spirits; tools and key items are stored separately from consumables.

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
- Draws battle scenes procedurally (arches, floor ellipses, motes, ward aura, target bracket) and enemy sprites from their sheet frames using `enemyFrameRect` (single cell, idle loop, or attack playback when `enemyAttack` matches the enemy uid), `scale` and `anchor`. Map trigger markers with a `marker` enemy key draw the same enemy and its idle loop on the map.

### Debug hook

`window.__ember` is installed for tests and debugging:

| Member | Effect |
| --- | --- |
| `ready` | `true` after boot completes. |
| `getState()` | Deep copy of `GameState`. |
| `getMode()` | `boot`, `title`, `map` or `battle`. |
| `isBlocked()` | True when busy, when a UI overlay is open, or mode is not `map`. |
| `teleport(mapId, x, y, dir?)` | Moves the party without a warp; returns boolean. |
| `startBattle(encounterId)` | Runs a battle through the UI and resolves with `victory`, `fled` or `title`. |
| `suppressEncounters(bool)` | Disables random encounters for deterministic tests. |
| `interact()` | Runs the normal facing-tile interaction. |
| `pressTool()` | Fires the Longbow if owned. |
| `save(slot)`, `load(slot)` | Save/load helpers for tests. |

## Assets

`public/assets/` holds **Navi's art pack**: 34 image files — tileset, seven character walk sheets, seven 96×96 portraits, prop sheet, demo enemy sheet, title painting, the 12 Bogey monster sheets under `public/assets/sprites/enemies-bogey/` (96 monsters), and four flat palette-only placeholders for the new slots: `bg/battle.png` (480×320), `icons/items.png` (256×128, 8×4 cells of 32×32), `icons/commands.png` (256×32, 8×1 cells of 32×32) and `ui/battle-frame.png` (480×320 overlay, transparent centre). `npm run art:slots` (`scripts/generate-slot-placeholders.mjs`) redraws those four placeholders from the palette. The old placeholders are in `art-fallback/`, outside the served path (see below), and no longer fall back automatically.

The old code-generated placeholder set is kept in `art-fallback/` (18 PNGs + `README.md`), outside the served path. `scripts/generate-assets.mjs` contains a small PNG encoder (zlib + CRC) and pixel-drawing routines that produce those 18 PNGs and the legacy `data/manifest.json`; `npm run art:restore-fallback` copies `art-fallback/` back into `public/assets/` and runs `art:check`, and `npm run assets` redraws the placeholders in `public/assets/`. The 12 Bogey sheets and their manifest entries stay in place either way.

`data/art-manifest.json` (v2) is the canonical art manifest: **135 assets** across those 34 image files (1 tileset, 1 `bg`, 7 sprites, 7 portraits, 16 props, 2 `icons` sheets, 99 enemies, 2 UI images), with kind, key, path, frame grid, anchor and kind-specific cells. `icons` sheets list `slots` (names in grid order; the runtime maps each name to `{ index, col, row }`), and `bg` assets are single full images. Sprites accept 2–16 columns × 4 rows; enemy assets may be single-frame (`frameCount: 1`) or animated (`frameCount > 1` across a row, or a `frames` list, with optional `idleFrames`/`attackFrames` and `tier`). `data/palette.json` holds the 32-colour master palette and outline colour; the server attaches it to the runtime manifest (`manifest.palette`) and to `/api/checks`. `scripts/art-manifest.mjs` (`npm run art:check`, `npm run art:sync`, `--init`), `scripts/style-check.mjs` (`npm run style:check`) and the editor's **Assets** page maintain and check it. See [ART_SPEC.md](ART_SPEC.md) and [STYLE_GUIDE.md](STYLE_GUIDE.md).

Rendering and art-slot wiring: `renderer.renderBattle` draws `manifest.backgrounds.battle` behind the enemies and drops the old procedural arches/floor/motes/vignette; a missing background falls back to flat palette bands. `BattleUI` draws `manifest.ui['battle-frame']` above the canvas and behind the HUD panels (flat ink/amber border when missing), command buttons use `icons.commands`, and the item/tool pickers use `icons.items`. `src/game/icons.ts` builds manifest-driven icon and prop markup (`iconHtml`, `propIconHtml`) with flat palette fallbacks when a sheet, slot or file is missing; `Game.assetAvailable()` reads the renderer's loaded-image set. `overlays.ts` uses `icons.items` for the pause item list, key items, equipment bag/equipment rows, shop rows and the HUD Longbow button, and the `save_on` prop sprite for the waystone and pause brand. `src/engine/palette.ts` resolves every code-drawn colour (shadows, glows, arrow trail, ward aura, target bracket, fallbacks) through the palette. The old CSS letter tiles, spirit orbs, save/pause crystals, coin dots, loading crystal and the procedural battle art are removed. The only text-initial placeholders left are editor list avatars (classes, quests, lore, NPCs without a portrait) and the editor's “No portrait / No sprite” empty states.

`scripts/seed-demo.mjs` writes the Emberfall data files: project, characters, classes, abilities, items, equipment, tools, enemies, encounters, shops, spirits, summons, dialogues, story, 13 lore entries, 3 NPC records and both tile maps. It leaves `art-manifest.json`, `palette.json` and `manifest.json` untouched.

## Stage 2 editor

- `editor.html` loads `/src/editor/main.ts`; Vite builds it as a second HTML entry (`dist/editor.html`).
- `src/editor/store.ts` loads `/api/data/*` and `/api/project` once, tracks dirty files, saves one file or all dirty files, and refreshes dependent state. `src/editor/api.ts` wraps the data, asset and check endpoints. `src/editor/ui.ts` holds shared helpers (`esc`, `field`, stat labels, lore categories, save notices).
- Eight pages in `src/editor/pages/`: `characters.ts`, `classes.ts`, `story.ts`, `lore.ts`, `npcs.ts`, `enemies.ts`, `assets.ts`, `checks.ts`. Each page renders into its own root element and saves through the same store. The **Enemies** page edits `data/enemies.json` and builds its enemy sprite picker from every `enemy.<key>` asset in the manifest (99 with the demo and Bogey art), with cell previews, search and tier filter. The **Assets** page adds the master palette strip (`palette.json`) and per-image style badges from `styleCheck` (`/api/checks`); the **Checks** page shows the style summary card.
- The editor mirrors the game formulas (character stat preview, NPC dialogue tree, lore links/backlinks) and uses engine helpers (`npcDialogueFor`, `searchLore`, `loreBacklinks`, `dialogueLoreBacklinks`); edits are checked with `validateProject` on the server.
- Playwright coverage: `tests/e2e/editor.e2e.mjs` exercises all eight pages (including the Enemies picker and a new enemy with Bogey art), the test-play flow and the game load confirmation, then restores `data/`.

Engine rules stay UI-agnostic; the editor and the game share types, checks and formulas.
