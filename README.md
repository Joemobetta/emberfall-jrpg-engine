# Aurelith Engine — Stage 1

**Emberfall: The Sunken Bell** is the playable Stage 1 demo of the **Aurelith Engine**: a small, data-driven, turn-based JRPG core written in TypeScript with a 480×320 canvas renderer, a plain-JSON content folder, a Node server, and a launcher. All art is original and drawn in code. No game framework is used.

This repository contains **Stage 1 only** (the playable core). The Stage 2 editor is not built yet. Repository: <https://github.com/Joemobetta/emberfall-jrpg-engine>.

![Title screen](docs/screenshots/title.jpg)

| | |
|---|---|
| ![Dialogue with a choice](docs/screenshots/dialogue-choice.jpg) | ![Block and floor-switch puzzle](docs/screenshots/vault-puzzle.jpg) |
| ![Longbow crystal puzzle](docs/screenshots/echo-crystal.jpg) | ![Turn-based battle](docs/screenshots/battle.jpg) |
| ![Victory rewards](docs/screenshots/victory.jpg) | ![Party menu](docs/screenshots/party-menu.jpg) |

## What works

- **Project setup** — TypeScript, Vite dev server, canvas rendering, Node server for game + data API, plain JSON under `data/`. No heavy game framework.
- **Tile maps** — `ground`, `detail` and `overlay` layers, tile/object/entity collision, plate obstacles, map warps, smooth camera follow, 4-direction walk animation, and **one follower** that trails the leader tile by tile.
- **Interaction** — examine signs, open chests, enter doors, use a save point, talk to NPCs; text box with speaker name, pixel portrait, page breaks and yes/no (or multiple) choices.
- **Event scripts** — `say`, `wait`, `move`, `giveItem`, `removeItem`, `addGold`, `setFlag`, `setVar`, `unlockLore`, `setQuest`, `startBattle`, `openShop`, `openInn`, `healParty`, `warp`, `if`, `choice`, `toast`, `end`. The opening cutscene moves Elder Maren, gives items, sets flags and starts the quest.
- **Dungeon basics** — pushable block on a floor switch, crystal switch shot with the **Larkspur Longbow** (tool found in a chest, used on the map with `F`), two torches that open a reliquary cache, a locked belfry door with a key item, and a bridge gate.
- **Turn-based battle** — party of four, HP/PP, Attack, Ability, Item, Tool, Aetherling (Set/Standby), Summon, Defend, Flee; turn order by speed; enemy AI patterns; elemental affinities; EXP, gold, level-ups, ability learning, victory and defeat (retry or return to title).
- **Aetherlings (elemental spirits)** — `Set` gives a passive stat bonus and counts toward class requirements; `Standby` gives up the bonus but makes the spirit usable for battle summons; `Summon` spends Standby spirits, hits hard, then sends them to `Recovery`. Class, stats and abilities update when spirits change mode. All four elements and their classes/summons exist in data; the demo chest holds **Cinderling** (ember).
- **Saves** — two slots in `localStorage` (`aurelith.save.1`, `aurelith.save.2`) storing party, flags, items, spirits, map and position (plus objects, quests, tools, gold, play time). Slot cards appear on the title screen, at the waystone and in the pause menu.
- **Demo content** — Larkspur town with three NPCs (Elder Maren, Tilda, Bram), shop and inn, one Old Aqueduct map with an entrance hall, two puzzle rooms, a vault, a belfry and a boss room; a chest with one spirit; winnable battles including **The Hollow Bellringer** boss; and waystones in town and the dungeon.
- **Launcher** — `npm start` builds when needed, starts the local server and opens the browser URL.
- **Original pixel art in code** — `scripts/generate-assets.mjs` draws every tile, sprite, portrait, prop, enemy and the title backdrop itself, then writes `data/manifest.json`.
- **Tests** — 41 unit tests for engine logic and one headless Chromium end-to-end test.

## Start it

Requirements: Node.js 20 or newer and npm.

```bash
npm install
npm start          # launcher: builds if needed, serves http://localhost:4173, opens the browser
```

Other ways to run:

```bash
npm run dev        # Vite dev server + data API at http://localhost:3000
node server.mjs    # production build on http://localhost:4173 (run `npm run build` first)
npm start -- --build   # force a fresh build before launching
BROWSER_OPEN=0 npm start   # do not try to open a desktop browser
```

`http://localhost:4173/api/health` reports the server mode; `/api/project` returns the normalized data bundle used by the game.

### Controls

| Key | Action |
| --- | --- |
| Arrow keys / `W` `A` `S` `D` | Move (hold to keep walking) |
| `Shift` | Run |
| `Z` / `Enter` / `Space` | Talk, confirm, advance dialogue, close message (clicking also advances dialogue and presses buttons) |
| `X` / `Esc` | Pause menu (Party, Items, Aetherlings, Equipment, Quests, Save / Load) |
| `F` | Fire the Longbow in the facing direction (after finding it) |
| `1`–`9` | Pick a visible numbered dialogue choice |

The HUD also has `Menu · X` and a tool button. The game saves only through the waystone or the pause menu.

## Demo walkthrough (light spoilers)

1. **New Game.** The opening scene plays in Larkspur plaza. Walk up two tiles and press `Z` on Elder Maren, then choose **“Yes. We will silence the bell.”**
2. **North road.** Go east along the plaza road to the top-right path and walk north to the town exit. The stairs lead to the Old Aqueduct.
3. **Entrance Hall.** Step off the stairs to advance the quest. You can light both wall torches with `Z` for a hidden cache, and save at the Aqueduct Waystone.
4. **Vault of Stone (west).** Stand above the carved stone block at `(4,16)` facing down and step into it twice to push it onto the floor switch. The vault gate opens. In the vault, open both chests: the **Larkspur Longbow** and **Cinderling** (bound to Rin, class becomes **Flame Adept**).
5. **Hall of Echoes (east).** Stand below the crystal at `(26,14)` facing up and press `F`. The arrow wakes the crystal and opens the bridge gate across the canal. Open the chest on the far side for the **Belfry Key**.
6. **Belfry Door (north of the central hub).** Face the locked gate at `(17,14)` and press `Z` to use the key.
7. **The Hollow Bellringer.** Walk up into the belfry. In battle:
   - Round 1: Rin → **Aetherling** → **Cinderling** (puts it on Standby).
   - Round 2: Rin → **Summon** → **Cinder Burst** (spirits then recover).
   - Sable's Ember Dart and Mira's Tide Bolt / Tobin's Stone Fist each round add steady damage. Ember hurts the boss most.
8. **After the battle.** The quest completes, the party reaches level 4, and the Longbow stays in the bag. Save at the waystone, reload the page and use **Load Game** on the title screen. Two independent slots are available.

If the party falls, the defeat screen offers **Retry Battle** (restores the party to the start of that battle) or **Return to Title**.

## Tests

```bash
npm run typecheck   # tsc --noEmit
npm test            # vitest: 6 files, 41 unit tests
npm run test:e2e    # builds, starts a temporary production server on port 4317, runs headless Chromium
```

Playwright needs a Chromium binary. If it is not installed yet:

```bash
npx playwright install chromium
# Linux machines without desktop libraries may also need:
npx playwright install-deps chromium
```

The E2E test (`tests/e2e/demo.e2e.mjs`) boots the game, starts a new game, walks, talks to Elder Maren, picks the yes choice, enters the dungeon stairs, solves both puzzles, opens the spirit chest and the tool chest, unlocks the belfry door, wins the boss battle with Standby + Summon, saves to slot 1 at the waystone, reloads the page and loads slot 1 back. It checks that all state matches and that the browser reported no errors. Useful environment switches:

- `E2E_URL=http://localhost:3000` — run against an already-running server (skips build/start).
- `E2E_PORT=4317` — port for the temporary server.
- `E2E_SCREENSHOTS=docs/screenshots` — save PNG screenshots during the run.
- `E2E_HEADED=1` — show the browser window.

Unit coverage: battle damage and turn order, spirit Set/Standby/Summon and class changes, flags/items/shop/save round trip, collision/warps/block pushing/gates, puzzle responses (block switch, torches, crystal shot, key gate), and event-script flow.

## Project layout

```
data/                 plain JSON content: project, characters, classes, abilities, items,
                      equipment, tools, enemies, encounters, shops, spirits, summons,
                      dialogues, story, lore (empty), npcs (empty), manifest, maps/
public/assets/        code-generated PNGs (tilesets, sprites, portraits, props, enemies, UI)
scripts/
  generate-assets.mjs   draws all pixel art and writes data/manifest.json (npm run assets)
  seed-demo.mjs         writes the Emberfall demo JSON files (npm run seed)
  launch.mjs            launcher used by npm start
server.mjs            Node server: data API, dev Vite middleware, production static server
src/engine/           pure TypeScript game logic (no DOM): types, rng, stats, spirits, state,
                      maps, field, battle, events, dialogue
src/game/             browser shell: main.ts, renderer.ts, overlays.ts, battle-ui.ts
src/style.css         UI styling
index.html            page shell and layers
tests/unit/           Vitest tests
tests/e2e/            Playwright headless walkthrough
docs/                 architecture, data formats, screenshots
```

See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for how the pieces fit and [docs/DATA_FORMATS.md](docs/DATA_FORMATS.md) for every JSON file.

## Saves

The browser stores two slots as `aurelith.save.<slot>` with:

```json
{
  "version": 1,
  "savedAt": 1766…,
  "summary": { "mapId": "dungeon", "mapName": "Old Aqueduct", "leaderName": "Rin", "leaderLevel": 4, "party": [], "gold": 205, "playSteps": 0, "flags": {} },
  "state": { "version": 1, "mapId": "dungeon", "x": 20, "y": 25, "party": [], "flags": {}, "inventory": {}, "spirits": {}, "…": "…" }
}
```

`aurelith.save.1` and `aurelith.save.2` are the only save keys. `state` carries party, flags, variables, inventory, equipment bag, key items, tools, spirits, quests, map objects/entities/circuits, map id, position, facing and play step count.

![Waystone save point](docs/screenshots/savepoint.jpg)

## What is left for Stage 2 (the editor)

Stage 2 is the content editor. It is **not** part of this repository state yet. Planned scope:

- **Editor shell** — an `/editor.html` app served by the same Node server, using the existing read/write data API (`GET/PUT /api/data/:name`) plus validation, preview and save feedback.
- **Characters** — create and edit heroes and classes: name, title, element, stats, growth, portrait/sprite binding, starting equipment, innate abilities, level learnset, field abilities; class tiers, element requirements, multipliers, bonuses and granted abilities.
- **Story** — chapters, scenes and a visual event-script builder for the script operations the engine already runs; quests with flag-driven steps and rewards; test-play a scene from the editor.
- **Lore** — entries with title, category, summary, body and tags; wire lore unlocks, `[[label|lore_id]]` links in dialogue, and an in-game journal/reader (the data file `data/lore.json` exists but is empty in Stage 1).
- **NPCs** — NPC records (`data/npcs.json` is an empty placeholder), dialogue trees with conditional branches, portraits and sprites, shop/inn keeper links, and placing NPCs on maps; the editor will need its own NPC authoring screen beyond today's hand-written map entities.
- **Supporting editor tools** — asset browser/upload for new portraits and sprites, project health checks, and round-trip tests.

The engine already keeps its content in plain JSON and separates `src/engine` from the browser shell, so the editor can write those files without changing combat, map or save logic.

## License / credits

Original demo content, code and art created for this project. No third-party game assets, characters, names, music or maps are used.
