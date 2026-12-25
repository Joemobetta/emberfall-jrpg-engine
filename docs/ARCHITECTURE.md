# Architecture (Stage 1)

The project has three layers:

1. **Pure engine** (`src/engine/*`) — all rules and state transitions. No DOM, no timers, no fetch. Unit-testable under Node.
2. **Browser shell** (`src/game/*`) — canvas rendering, keyboard input, cutscene movement, DOM overlays, battle UI and browser debug hooks.
3. **Server + content** (`server.mjs`, `data/`, `public/assets/`) — serves the built game, exposes the JSON content API, and (in Stage 2) will host the editor.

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
| `dialogue.ts` | Placeholder formatting (`{leader}`, `{gold}`) and `[[label|lore_id]]` tokenizer. |

### Rules worth knowing

**Stat calculation** (`computeStats`)

```
raw[key] = (base[key] + growth[key] * (level - 1)) * classMultiplier[key]
           + classBonus[key] + equipmentBonus[key] + sum(Set spirit bonus[key])
final    = floor(raw) with minimums (HP/ATK/SPD >= 1, others >= 0)
```

Changing a spirit between Set and Standby, changing equipment or changing class calls `syncPartyStats`, which adjusts current HP/PP by the change in maximums (fallen members stay at 0 HP).

**Class resolution** (`resolveClass`)

A class is a candidate when `character` is `"any"` or the hero id, and every element requirement is met by the hero's **Set** spirits. The winner is the candidate with the highest `tier`, then the largest sum of requirements, then data order. If none match, an implicit `Novice` class is used. Class abilities replace abilities from lower classes (via the resolution), while innate abilities and level-up learnings are always included.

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

## Server (`server.mjs`)

- `--dev`: starts Vite in middleware mode on `PORT` (default 3000) so the game is served with HMR. `ALLOWED_HOSTS` adds comma-separated preview hostnames.
- Production: serves `dist/` on `PORT` (default 4173) with SPA fallback to `index.html`.
- `BROWSER_OPEN=0` disables auto-opening in the launcher and the server; `--open` asks the server to open the URL. The launcher passes `--open` unless `BROWSER_OPEN=0` or `--no-open` is set.
- Launcher `scripts/launch.mjs` builds when `dist/index.html` is missing or `--build` is passed, then spawns `server.mjs`.

### HTTP API

| Method + path | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok, name, stage, mode }`. |
| `GET /api/project` | Normalized bundle `{ project, manifest, data, maps }`. Top-level collections stored as `{ key: [...] }` are unwrapped; `story` and `dialogues` are returned raw. |
| `GET /api/data/:name` | Raw JSON file for a known name (`characters`, `maps/dungeon`, `dialogues`, …). |
| `PUT` or `POST /api/data/:name` | Validate JSON and atomically write the file (`tmp` + rename). Rejects unknown names and path traversal. |
| `GET /api/assets` | `{ ok: true, files: [...] }` — sorted list of paths under `public/assets`. |

The write endpoint exists in Stage 1 and is unused by the game; it is the persistence path for the Stage 2 editor.

## Browser shell

### `main.ts` — game loop and state machine

`Game` has modes `boot`, `title`, `map`, `battle`. On boot it fetches `/api/project`, builds `GameDb`, preloads every manifest image into the `Renderer`, creates the UI manager, installs input listeners and the debug hook, then shows the title screen.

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
2. Call `resolveRound(...)` once and animate the returned log events with short delays while updating enemy cards and party cards.
3. On `victory`: `awardVictory` adds EXP/gold, levels up, returns recovering spirits to Set, syncs stats, then show rewards and wait for **Continue**.
4. On `fled`: settle recovering spirits and leave.
5. On `defeat`: show **Retry Battle** (restore the pre-battle snapshot and rebuild the battle) or **Return to Title**.

Battle UI never computes damage or turn order; it only renders state and collects choices.

**Save/load**

`saveSlot(slot)` calls `saveToSlot(localStorage, slot, state, db)`; `loadSlot(slot)` reads the envelope, restores state in place, syncs stats, recomputes circuits, resets actors/camera and updates the HUD. The title, waystone modal and pause Save/Load panel all use these two methods. Only two slots exist.

### `overlays.ts` — DOM UI

`UIManager` owns the title screen, dialogue box, numbered choice buttons, pause shell (Party, Items, Aetherlings, Equipment, Quests, Save/Load), waystone modal, shop, inn, event-choice modal, toasts and HUD.

- The whole stage uses a 3:2 aspect ratio and container-query sizing so the 480×320 canvas and DOM UI scale together.
- While an overlay is open, `isBlocking()` is true and keyboard events route to `UIManager.handleKey` (advance/pick choices, close modal with `Esc`/`X`).
- Pause actions and shop purchases show inline notices instead of toasts so messages never cover the active panel. Toasts are used on the map for pickups, map entry, mechanism messages and tool shots.
- The HUD shows location, current quest objective, party HP/PP bars, gold, a Menu button and a Longbow button.

### `renderer.ts`

- Loads every image named in `data/manifest.json` (`tilesets`, `sprites`, `portraits`, `props`, `enemies`, `ui`).
- Draws map layers from flat arrays, props by manifest index, character frames from 4-direction sprite sheets, the arrow trail for the Longbow, and the lighting pass.
- Draws battle scenes procedurally (arches, floor ellipses, motes, ward aura, target bracket) and enemy sprites from the enemy sheet.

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

`scripts/generate-assets.mjs` contains a small PNG encoder (zlib + CRC) and pixel-drawing routines. It produces `public/assets/tilesets/verdant.png` (48 tiles), seven 4-direction character sheets, seven 96×96 portraits, a 16-prop sheet, three enemy sprites, and a 480×320 title painting, then writes `data/manifest.json`. Re-run `npm run assets` after changing art; game code never hard-codes sheet layouts.

`scripts/seed-demo.mjs` writes the Emberfall data files (including both tile maps with hand-placed objects, entities and warps) and leaves `manifest.json` untouched. Stage 2's editor will replace hand edits to these JSON files.

## Stage 2 seams

- Plain JSON under `data/` plus the Node write API and atomic writes are already in place.
- Empty `data/lore.json` (`{ entries: [] }`) and `data/npcs.json` (`{ npcs: [] }`) are reserved for the Lore and NPC editors.
- Dialogue text already has placeholder and lore-markup helpers; a lore reader UI is a Stage 2 addition.
- `server.mjs` SPA fallback is ready for a static `editor.html` entry point.
- Engine rules stay UI-agnostic so the editor can preview changes through the same `buildDb`/engine functions.
