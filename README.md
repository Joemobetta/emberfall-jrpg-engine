# Aurelith Engine — Stage 2

**Emberfall: The Sunken Bell** is the playable demo of the **Aurelith Engine**: a small, data-driven, turn-based JRPG core written in TypeScript with a 480×320 canvas renderer, a plain-JSON content folder, a Node server, a launcher, and a desktop-style **content editor** at `/editor.html`.

The live art is **Navi's draft 32-bit art pack**: 64px tiles, 64×96 4-frame hero and main-NPC sheets, 128px enemy cells, 960×640 battle/title/UI art and 64px icon cells, rendered on the same 480×320 logical layout with a 960×640 internal canvas and nearest-neighbour scaling (`PIXEL_SCALE = 2`). The whole game — Larkspur, the Wilds, Mosswood, Reedmere, heroes, enemies, battle, title and menus — uses the 32-bit look. The old pixel look is backed up in `art-legacy-32bit/` and can be brought back with `npm run art:restore-legacy-32bit`; the first code-drawn placeholders stay in `art-fallback/` (`npm run art:restore-fallback`). No game framework is used. Repository: <https://github.com/Joemobetta/emberfall-jrpg-engine>.

Stage 2 adds the editor, the in-game world wiki (lore reader), NPC records, the swappable art manifest, **swappable combat modules** and project checks. The Stage 1 demo still runs unchanged, and the same `npm start` launcher starts both the game and the editor.

**Online delve stage:** a separate **Colyseus** server (`server/`, `npm run server`) and a portal in Larkspur open one live **delve** with a second player: a generated place out of time with a server-owned timer, server-rolled chests, one exit portal and **player-versus-player fights**. Delvers can challenge each other to turn-based duels; the loser's run loot drops as a loot bag on their tile. The single-player game still works with the delve server off, and no art changed. See **[docs/ONLINE.md](docs/ONLINE.md)**.

![Title screen](docs/screenshots/32bit-title.png)

## The 32-bit look (live)

![Larkspur in the 32-bit look](docs/screenshots/32bit-larkspur.png)

| | |
| --- | --- |
| ![Battle in the 32-bit look](docs/screenshots/32bit-battle.png) | ![Whispering Wilds](docs/screenshots/32bit-wilds.png) |
| ![Mosswood](docs/screenshots/32bit-mosswood.png) | ![Reedmere](docs/screenshots/32bit-reedmere.png) |
| ![Pause menu](docs/screenshots/32bit-menu.png) | ![Navi's 32-bit style sheet](docs/screenshots/32bit-style-sheet.png) |

- **Tiles:** `tilesets/verdant-64.png` (512×384, 8×6 of 64×64) with `tileSize: 64` in `data/art-manifest.json`. The draft sheet's 48 cells were in a different order from the old `verdant` sheet, so all tile ids were remapped to the new art while the maps stay 1:1. Water (`water`, `water_deep`) and fire (`brazier`, `torch_wall`) tile ids, solid flags, collision and building anchors were re-checked for 64px.
- **Canvas:** logical 480×320 layout, 960×640 backing store (`index.html` canvas and `PIXEL_SCALE = 2` in `src/game/renderer.ts`), drawn with `image-rendering: pixelated` / `imageSmoothingEnabled = false`. 64px tiles and 64×96 sprites draw at 64×96 device pixels (64×96 source at `scale: 0.5` = 32×48 logical), so the view area stays the same as before.
- **Characters:** heroes and Elder Maren / Tilda / Bram use 256×384 sheets (4×4 of 64×96, `animFrames: [0,1,2,3]`, `scale: 0.5`) and play a 4-frame walk in the same 320 ms cycle. The four Reedmere NPCs (Hesper, Orrin, Maud, Fen) have no 32-bit sheet yet; their 32×48 sheets stay at `scale: 1` and still idle/talk. Their 10-column sheets and the old hero/NPC sheets stay on disk as `image.*-original` references.
- **Enemies:** `sprites/enemies-32.png` holds Moss Slime, Gloom Bat and the Hollow Bellringer in 128px cells (4×2, static). The 12-sheet Bogey pack is under `sprites/enemies-bogey-32/enemies-bogey-01..12.png` (512×256, 4×2 of 128px, static); all 96 `mon-b*` keys keep their draft names, cells, tiers and scales.
- **New enemies:** three 32-bit Bogey enemies joined the tables: `mossback_calf` (`mon-b002-03`, Lv 2, road/wilds/mosswood), `canopy_squirrel` (`mon-b003-06`, Lv 2, road/wilds/mosswood) and `meadow_golem` (`mon-b005-11`, Lv 3, wilds/mosswood), in groups `foragers` and `meadow_golem_patrol`; all are winnable at the normal party level.
- **Menus, battle and title:** `bg/battle.png`, `ui/title.png` and `ui/battle-frame.png` are the new 960×640 art; `icons/items.png` (8×4) and `icons/commands.png` (8×1) use 64px cells, and portraits are 192×192. The battle party, enemy slots, labels, HUD and icons are laid out on the same logical 480×320 grid.
- **Buildings:** `buildings/inn_bram.png`, `elder_hall.png` and `shop_tilda.png` are the new 2× art at `scale: 0.5` with the existing anchors, used in Larkspur and reused in Reedmere.
- **Draft pack cleanup (no art redrawn):** `art-pack-32bit/` keeps the untouched draft exports. `npm run art:clean-32bit` (`scripts/clean-32bit-pack.mjs`) strips the opaque navy matte around the draft tile cells, resamples the 60×46 ground patches to fill 64×64, and clears the baked building caption rows below the three building sprites. The runtime copies in `public/assets/` are the cleaned versions.
- **Old look:** `art-legacy-32bit/` holds the previous `public/assets/` (155 PNGs), `data/art-manifest.json` and `data/palette.json`. Run `npm run art:restore-legacy-32bit` to restore that look, then `npm run build`; `git checkout -- public/assets data/art-manifest.json data/palette.json` returns to 32-bit. The previous pixel-look screenshots stay in [`docs/screenshots/navi/`](docs/screenshots/navi/).

## The editor

The editor writes plain JSON to `data/` through the local server. It has nine pages: **Characters**, **Classes**, **Story**, **Lore**, **NPCs**, **Enemies**, **Assets**, **Combat** and **Project checks**.

| | |
| --- | --- |
| ![Characters editor](docs/screenshots/editor-characters.jpg) | ![Classes editor](docs/screenshots/editor-classes.jpg) |
| ![Story editor](docs/screenshots/editor-story.jpg) | ![Flow graph](docs/screenshots/editor-story-flow.jpg) |
| ![Lore editor](docs/screenshots/editor-lore.jpg) | ![NPCs editor](docs/screenshots/editor-npcs.jpg) |
| ![Enemies editor](docs/screenshots/editor-enemies.jpg) | ![Assets browser](docs/screenshots/editor-assets.jpg) |
| ![Combat modules editor](docs/screenshots/editor-combat.jpg) | ![Project checks](docs/screenshots/editor-checks.jpg) |
| ![In-game lore reader](docs/screenshots/editor-game-lore.jpg) | |

## Character and enemy playback

The live sheets are the 32-bit ones described above: heroes and Larkspur NPCs walk with 4 frames, Reedmere NPCs keep their old 32×48 sheets with idle/talk columns, and all 100 enemies use static 128px cells from `sprites/enemies-32.png` or the 12-sheet Bogey pack. The earlier Sprite Animator GIFs (`anim-heroes-walk.gif`, `anim-npc-idle-talk.gif`, `anim-gloom-bat-clips.gif`, `anim-bogey-cloudmite-clips.gif`, `anim-hollow-bellringer-clips.gif`) and other captures in `docs/screenshots/` are kept as history of the previous look; they do not show the live 32-bit sheets. Frame selection and play speed still come from the manifest (`columns`, `rows`, `animFrames`, and the optional clip fields), so a future animated sheet works by manifest change.

### Battle scene

The live battle screen shows all four heroes on the left (facing right, name and HP under each, waiting and acting animations), lines enemies up on the right on the `bg/battle.png` floor line with contact shadows, and draws a code-made effect on every resolving action (element colour, hit spark, floating damage or heal number, target shake or hurt flash) for attacks, abilities, spirits, summons and items, single and multi-target. Proof: [before](docs/screenshots/battle-before.png) and [after](docs/screenshots/battle-after.png) stills, [heal and hit effects](docs/screenshots/battle-after-effects.png), and the [short battle GIF](docs/screenshots/battle.gif).

### Animated map tiles

Water tiles ripple and glint on every map, and lamps, braziers and lit torches burn with irregular flickering flames and a flat palette glow. The layer lives in `src/engine/tile-anim.ts` and is driven by data only: tileset `animations` lists the water and fire tile ids/indices, and map `lamps` lists lamp positions. Under reduced motion the tile animation layer holds still. Proof: [Larkspur water and lanterns GIF](docs/screenshots/tile-anim-water-lamps.gif), [Larkspur still](docs/screenshots/tile-anim-town.png) and [Old Aqueduct braziers](docs/screenshots/tile-anim-dungeon.png).

### World expansion: east road, Whispering Wilds, Mosswood and Reedmere

Larkspur now has a second exit cut into its **east edge** (dirt path at row 10, with a new signpost at `(25,11)`). Stepping onto the road tile warps to **Larkspur Road** (34×18), then **Whispering Wilds** (40×30, winding route with river and creek bridges, cliffs, fences, a pond and the Emberside Camp rest spot with a waystone, inn door and lamp), then **Mosswood** (40×32, dense forest with a pond clearing, lantern, carved paths and a shrine clearing with statue, brazier, savepoint and sign), then **Reedmere** (34×26, new town with a cobbled plaza, pond, three buildings with doors — The Heron & Hearth inn, the Elder's Hall and Tilda's Market — six flickering lamps, a waystone and four new NPCs).

- **Encounters:** route grass fires at 12% per step, Whispering Wilds at 15% and Mosswood at 19% (the Old Aqueduct stays at 3.5%). Groups: `moss_slime_pair` (two elder moss slimes), `gloom_bat_group`, `bogey_patrol`, `elder_bellringer`, `mosswood_mix`, plus the 32-bit `foragers` (Mossback Tortoise Calf + Amber Canopy Squirrel) on the road, Wilds and Mosswood, and `meadow_golem_patrol` (Marigold Meadow Golem + Mossback Tortoise Calf) in the Wilds and Mosswood. New enemies: `moss_slime_elder`, `bogey` (Cloudmite Pup), `elder_bellringer`, `mossback_calf`, `canopy_squirrel` and `meadow_golem`. All are winnable at party level 2–5 with normal EXP and gold.
- **Reedmere services:** shop `reedmere_market` (herb, ether drop, revive ember, travel cloak, gale fan), inn `heron_hearth` (12 gold, full heal), and four NPCs with dialogue and talk animation: shopkeeper **Hesper**, innkeeper **Orrin**, elder **Maud** and **Fen** (forest hint). Every warp, door and sign connects both ways; saves work on every map.
- **32-bit style is live:** `data/art-manifest.json` sets `styleMode: "32bit"` and `tileSize: 64`; the renderer reads `frameWidth`, `frameHeight`, `columns`, `rows`, `scale` and `tileSize` from the manifest. `npm run style:check` auto-selects 32bit mode from the manifest (or pass `-- --mode 32bit`) and still enforces manifest/size/grid/palette structure while allowing the draft pack's textured shading. See [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md) and [docs/ART_SPEC.md](docs/ART_SPEC.md).

| | |
| --- | --- |
| ![Larkspur east road exit](docs/screenshots/world-larkspur-east.png) | ![Larkspur Road](docs/screenshots/world-road.png) |
| ![Whispering Wilds bridge](docs/screenshots/world-wilds-bridge.png) | ![Emberside Camp](docs/screenshots/world-wilds-camp.png) |
| ![Mosswood pond clearing](docs/screenshots/world-mosswood-pond.png) | ![Mosswood shrine](docs/screenshots/world-mosswood-shrine.png) |
| ![Reedmere plaza](docs/screenshots/world-reedmere.png) | ![Reedmere west gate](docs/screenshots/world-reedmere-west.png) |

## Earlier pixel-look screenshots (fallback art)

These screenshots show the previous unified pixel look kept in `art-legacy-32bit/` (full set in [`docs/screenshots/navi/`](docs/screenshots/navi/)). The live 32-bit screenshots are at the top of this README.

| | |
| --- | --- |
| ![Title screen](docs/screenshots/navi/title.jpg) | ![Larkspur town map](docs/screenshots/navi/town.jpg) |
| ![Dialogue with Elder Maren](docs/screenshots/navi/dialogue.jpg) | ![Party menu](docs/screenshots/navi/menu.jpg) |
| ![Item list with item icons from icons.items](docs/screenshots/navi/items.jpg) | ![Waystone save screen](docs/screenshots/navi/save.jpg) |
| ![Battle: Gloom Bat and Moss Slime](docs/screenshots/navi/battle.jpg) | ![Battle item picker with item icons](docs/screenshots/navi/battle-items.jpg) |
| ![Boss battle: The Hollow Bellringer](docs/screenshots/navi/boss.jpg) | ![Old Aqueduct: Hall of Echoes](docs/screenshots/navi/aqueduct.jpg) |
| ![Old Aqueduct: Entrance Hall](docs/screenshots/navi/entrance-hall.jpg) | |

### Open the editor

```bash
npm install
npm run editor       # builds if needed, starts the server and opens http://localhost:4173/editor.html
```

Other ways:

```bash
npm start            # game + editor: http://localhost:4173 (editor at /editor.html)
npm run dev          # Vite dev server with hot reload: http://localhost:3000/editor.html
node server.mjs      # production server on http://localhost:4173 (run `npm run build` first)
npm run editor -- --build   # force a fresh build first
```

The server prints both URLs at startup:

```
  Game:    http://localhost:4173
  Editor:  http://localhost:4173/editor.html
```

The game's title screen has an **Open Editor** link. The editor has an **Open the game** link in its sidebar. If you use a headless session, set `BROWSER_OPEN=0` so the launcher does not try to open a desktop browser.

See [docs/WORLD_BUILDING.md](docs/WORLD_BUILDING.md) for a guided tour of every editor page.

## What works

### Stage 1 core (still working)

- **Project setup** — TypeScript, Vite, canvas rendering, Node server for game + data API + editor, plain JSON under `data/`. No heavy game framework.
- **Tile maps** — `ground`, `detail` and `overlay` layers, tile/object/entity collision, plate obstacles, map warps, smooth camera follow, 4-direction walk animation, and one follower that trails the leader tile by tile.
- **Interaction** — examine signs, open chests, enter doors, use a save point, talk to NPCs; text box with speaker name, pixel portrait, page breaks and yes/no (or multiple) choices.
- **Event scripts** — `say`, `wait`, `move`, `giveItem`, `removeItem`, `addGold`, `setFlag`, `setVar`, `unlockLore`, `setQuest`, `startBattle`, `openShop`, `openInn`, `healParty`, `warp`, `if`, `choice`, `toast`, `end`.
- **Dungeon basics** — pushable block on a floor switch, crystal switch shot with the **Larkspur Longbow** (tool found in a chest, used on the map with `F`), two torches that open a reliquary cache, a locked belfry door with a key item, and a bridge gate.
- **Turn-based battle** — party of four, HP/PP, Attack, Ability, Item, Tool, Aetherling (Set/Standby), Summon, Defend, Flee; turn order by speed; enemy AI patterns; elemental affinities; EXP, gold, level-ups, ability learning, victory and defeat.
- **Aetherlings (elemental spirits)** — `Set` gives a passive stat bonus and counts toward class requirements; `Standby` gives up the bonus but makes the spirit usable for battle summons; `Summon` spends Standby spirits, hits hard, then sends them to `Recovery`. Class, stats and abilities update when spirits change mode.
- **Saves** — two slots in `localStorage` (`aurelith.save.1`, `aurelith.save.2`) storing party, flags, items, spirits, map and position (plus objects, quests, tools, gold, play time).
- **Demo content** — Larkspur town with three NPCs (Elder Maren, Tilda, Bram), shop and inn; the east route chain Larkspur Road → Whispering Wilds → Mosswood → Reedmere with four new NPCs (Hesper, Orrin, Maud, Fen), shop and inn; one Old Aqueduct map with an entrance hall, two puzzle rooms, a vault, a belfry and a boss room; a chest with one spirit; winnable battles including **The Hollow Bellringer** boss; and waystones in town, the dungeon, the Wilds camp, Mosswood and Reedmere.
- **Pixel art** — the live art is Navi's draft 32-bit pack: **69 PNG files** under `public/assets/` for **171 manifest assets** (1 tileset, 1 battle bg, 11 character/NPC sheets, 11 portraits, 16 props, 3 buildings, 2 icon sheets, 100 enemies, 2 UI images, 24 preserved `image.*` references). No art was redrawn; the draft tileset matte/ground patches and building caption rows were cleaned in code (`npm run art:clean-32bit`). The untouched draft exports are in `art-pack-32bit/`, the previous look in `art-legacy-32bit/` (`npm run art:restore-legacy-32bit`), and the original placeholders in `art-fallback/` (`npm run art:restore-fallback`).
- **Unified style slots** — `bg.battle` (960×640 battle scene), `icons.items` (8×4 grid of 64×64 cells, 16 mapped items and 16 spare cells), `icons.commands` (8×1 grid of 64×64 cells), `ui.battle-frame` (960×640 overlay with a transparent centre) and `ui.title` (960×640 title painting). Battle draws `bg.battle` behind enemies and party, commands use `icons.commands`, item/equipment/tool lists use `icons.items`, the battle UI draws `ui.battle-frame`; any missing file falls back to a flat palette-only shape. `data/palette.json` holds the 32-colour master palette, `npm run style:check` scans every PNG (32bit mode), and the editor **Assets** page shows the palette strip and per-image off-palette counts. See [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md).

### Stage 2 additions

- **Editor shell** — `/editor.html` served by the same Node server, built by the same Vite build. Hash routes, top-bar Save changes, per-page save notices with validation errors by file and field, unsaved-change guard, toasts, and live previews.
- **Characters** — name, title, bio, element affinity, **default class**, portrait/sprite keys, base stats, growth per level, starting equipment, field and innate abilities, learned abilities by level, and a **live stat preview** at any level (1–30). Add and save heroes to `data/characters.json`.
- **Classes** — spirit → class mapping summary, tier, hero, spirit requirements, stat multipliers, flat bonuses, granted abilities and description. Edit and save `data/classes.json`. The engine uses a hero's `defaultClass` when no spirit requirement is active, and still upgrades (for example Cinderling Set on Rin → Flame Adept).
- **Story** — chapters, scenes, quests and a flow graph. The **event-script builder** edits `say`, `move`, `wait`, `giveItem`, `setFlag`, `startBattle`, `openShop` and the other engine commands with typed fields. Quests have steps with done flags, rewards and status. The **Flow graph** draws every scene node and its "Leads to" links; click a node to edit that scene. **Test play** saves and opens `/index.html?testplay=<sceneId>`, which starts a fresh party and runs that scene first.
- **Lore (world wiki)** — entries in six categories (**Places**, **Factions**, **Elements & Gods**, **History**, **Items**, **Magic**) with summary, tags, rich body text (`**bold**`, `[[label|lore_id]]` links), an in-game reader preview with clickable links, lore backlinks and dialogue backlinks, search and category/tag filters. `data/lore.json` now holds 13 linked demo entries. In the game, gold **lore terms** in dialogue open a lore popup with links and backlinks; the pause menu has a **Lore** tab with search and backlinks; `project.startLore` gives the party `larkspur`, `sunken_bell` and `aetherlings` at the start.
- **NPCs** — full NPC records in `data/npcs.json` for Elder Maren, Tilda and Bram: appearance text, sprite/portrait, **home map placement picker**, home facing and label, **schedule by time of day**, dialogue with **conditional branches** on flags, lore and time of day, relationships to NPCs and factions, shop/inn/quest/side activity, likes and dislikes, personal lore entry. Saving an NPC syncs its map entity (`npc_<id>`) on the home map and removes it from other maps. In the game, the NPC record wins for map sprite and dialogue.
- **Enemies** — the roster of `data/enemies.json` has 9 enemies: the 3 demo enemies, 3 route/forest enemies (`moss_slime_elder`, `bogey`, `elder_bellringer`) and 3 new 32-bit Bogey enemies (`mossback_calf`, `canopy_squirrel`, `meadow_golem`). The live **enemy sprite picker** lists every registered enemy in `data/art-manifest.json` (100: 4 demo enemy entries on `enemies-32.png` and 96 Bogey pack monsters on the 12 `enemies-bogey-32` sheets) with a cell preview, key and tier badge, plus search and a tier filter. **+ New enemy** creates a valid draft, **Save enemy** writes `data/enemies.json`. The rest of the 96 Bogey monsters are not added to the demo story.
- **Navi's art pack** — the verdant tileset, portraits, props, the demo enemy sheet, the title painting and the 12 Bogey originals are untouched. Her old 4-frame character sheets (`rin`, `mira`, `tobin`, `sable`, `elder`, `shopkeep`, `innkeep`) and the old 256×256 demo enemy sheets stay on disk and in the manifest as `image.*-original` references, next to the new animated sheets. The old placeholders are in `art-fallback/` (outside the served path) with `npm run art:restore-fallback`.
- **Bogey monster pack** — 12 new 32-bit sheets in `public/assets/sprites/enemies-bogey-32/enemies-bogey-01..12.png` (512×256, 4×2 of 128px, static cells) hold the 96 `enemy.mon-b*` entries (`mon-b001-01` … `mon-b108-18`) with their draft labels, cells, scales and tiers. The 12 old sheets stay in `public/assets/sprites/enemies-bogey/` as `image.enemies-bogey-01..12` references. Pick them in the editor **Enemies** page.
- **Manifest-driven animation** — walk sheets read `columns`/`animFrames` from the manifest (4 rows) and loop in a steady 320 ms cycle whatever the frame count. The 32-bit heroes and Larkspur NPCs use 4-frame 256×384 sheets (`sprites/<key>-32.png`, 64×96 cells, `scale: 0.5`); Reedmere's four 32×48 10-column sheets keep walk 0–3, `idleColumns: [4, 5]`, `talkColumns: [6, 7, 8, 9]` at `scale: 1`. All 100 enemies currently use static 128px cells (`frameCount: 1`, no clip fields); the optional animator clip fields (`frames`, `idleFrames`, `moveFrames`, `attackFrames`, `hurtFrames`, `deathFrames`) still work by manifest change. Pure frame selection lives in `src/engine/animation.ts`.
- **Assets** — lists every image under `public/assets/` (69 images, 171 manifest assets: 100 enemies, 11 character/NPC sheets, 11 portraits, 16 props, 3 buildings, 2 icon sheets, 1 tileset, 24 `image.*` references, 1 battle bg and 2 UI images) with preview, size, files, manifest ids and **where it is used**, plus style badges from `npm run style:check` (off-palette share, outline colour, gradient / mixed density / soft-edge flags). A **master palette strip** shows all 32 colours (hex, name and role tooltips) with the style check summary. Upload new images, **replace** existing files, search/filter, **sync manifest** and see manifest status. Uploading or replacing art needs no code change and no rebuild of the game bundle on the production server.
- **Combat** — battle rules are swappable modules under `public/combat/<id>/` (`manifest.json`, `module.js`, `rules.json`), loaded at runtime by the game and the online server from `data/combat.json`. The page lists installed modules with id, name, version, validity and the active badge, sets the active module, and imports a module from a folder or `.zip` after validation (missing fields, bad version, forbidden APIs and probe throws are refused with the reason). The installed modules are `sun` (the original rules, active by default) and `plain` (fixed raw-speed order, plain damage, no spirits/summons). See **[docs/COMBAT_MODULES.md](docs/COMBAT_MODULES.md)**.
- **Project checks** — validates all 26 JSON files (including `data/palette.json` and `data/combat.json`) with errors grouped by file and field, now including **NPC placement**: every NPC record must be on its home map at its home tile, and home/schedule tiles must be free with a valid facing (a blocked tile in front is a warning). It shows the **art manifest** check (assets checked, images on disk, errors, warnings), the **style check** card (palette, off-palette share, gradients, mixed density, soft edges, outlines), and runs the **round trip**: load → save → reload → compare for every JSON file (26 of 26 pass).
- **Swappable art** — `data/art-manifest.json` (v2) is the single source of truth for paths, frame sizes, grids, anchors, tile/prop/enemy cells and animation fields. The server derives the runtime manifest from it (`buildRuntimeManifest`); game code has no hard-coded art paths or frame sizes. The legacy `data/manifest.json` stays as a fallback. See **[docs/ART_SPEC.md](docs/ART_SPEC.md)** for the walk/enemy layouts, the Bogey pack and `art-fallback/`.

### New server and launcher helpers

- `GET /api/health` reports `stage: 2` and the editor URL.
- `GET/PUT /api/data/art-manifest` reads and writes the art manifest; every `PUT /api/data/:name` returns `{ ok, saved, validation }`.
- `GET /api/assets`, `POST /api/assets/upload?path=<rel>`, `PUT /api/assets/<rel>`, `POST /api/assets/sync`.
- `GET /api/checks`, `POST /api/checks/roundtrip`, `GET /api/meta`.
- `POST /api/data/:name` also accepts writes. The production server serves `/assets/*` from `public/assets/` when the file is not in the built bundle, so uploaded art appears immediately.
- `scripts/lib/art-manifest.mjs` and `scripts/lib/project-checks.mjs` are shared by the server, the CLI tools, the editor and the tests.

## Online delve (Colyseus)

![A delve with two characters in it](docs/screenshots/online/delve.jpg)

The portal in Larkspur (the crystal with the violet ring at `(19,13)`) joins a Colyseus room: **one room is one live delve**. The server owns the seed, theme ("Frost Chapel, the Long Dusk"), size, 6–10 minute timer, generated map, chest rolls, monster spawns and who extracted. Players walk with the normal map view, see each other walk, open chests next to them with `Z`, and step on the exit portal to extract. Kept loot goes into the single-player items when you click **Return to camp**; death, timeout or leaving drops the run loot. Inside the delve, press `C` (or click **Duel** on a delver row) to challenge another delver: the target accepts or declines within 15 s, both players lock in, and the normal battle screen opens with the two party leaders. Turns are settled by the server. A defeated delver's run loot drops as a loot bag on their tile, and the winner opens it with `Z` and keeps it only by extracting.

![A player fight in a delve](docs/screenshots/online/duel.jpg)

| ![Delve portal in Larkspur](docs/screenshots/online/portal.jpg) | ![Delve end screen](docs/screenshots/online/delve-end.jpg) |
| --- | --- |

```bash
npm install
npm --prefix server install   # Colyseus server package (once)
npm run server                # terminal 1: delve server on ws://127.0.0.1:2567 (localhost only)
npm start                     # terminal 2: game at http://localhost:4173
```

Open the game in a second browser (or a private window) for the second player: each browser profile gets its own guest id and name. `npm run server:dev` reloads the server on code changes. With the server off, the portal shows a short toast and single-player works as before. Full rules, settings, protocol, reconnect behaviour and tests: **[docs/ONLINE.md](docs/ONLINE.md)**.

## Commands

| Command | What it does |
| --- | --- |
| `npm run editor` | Build if needed, start the server, open the editor |
| `npm start` | Build if needed, start the server, open the game (editor at `/editor.html`) |
| `npm run dev` | Vite dev server + data API on port 3000 |
| `npm run build` | Production build of the game and the editor (`dist/`) |
| `npm run typecheck` | `tsc --noEmit` |
| `npm test` | Vitest unit tests (engine, editor checks, delve generator, movement rate, loot roll, player fight rules) |
| `npm run test:e2e` | Build, start a temporary server on port 4317, run the game walkthrough in headless Chromium |
| `npm run test:editor` | Build, start a temporary server on port 4318, run the editor + game confirmation test in headless Chromium |
| `npm run server` | Start the Colyseus delve server on `ws://127.0.0.1:2567` (localhost only; run `npm --prefix server install` once) |
| `npm run server:dev` | Same as `server`, with reload on server code changes (`tsx watch`) |
| `npm run test:online` | Start the delve server on `127.0.0.1:2599` and run the two-client Node integration test |
| `npm --prefix server run typecheck` | Typecheck the server package |
| `npm run art:check` | Validate `data/art-manifest.json` against `public/assets/` |
| `npm run art:sync` | Add untracked images under `public/assets/` to the art manifest, then check |
| `npm run art:slots` | Redraw the flat palette-only placeholders for the four new slots (`bg.battle`, `icons.items`, `icons.commands`, `ui.battle-frame`) |
| `npm run style:check` | Scan every PNG under `public/assets/` against `data/palette.json`: off-palette colours, gradients, mixed density, soft edges, outline colour, unregistered images (errors on real problems, warnings on off-palette). Add `-- --mode 32bit` for Navi's 32-bit set |
| `npm run art:clean-32bit` | Rebuild the cleaned runtime `verdant-64.png` and 3 building PNGs from the untouched draft exports in `art-pack-32bit/` |
| `npm run art:restore-legacy-32bit` | Restore the previous pixel look from `art-legacy-32bit/` (`public/assets/`, `art-manifest.json`, `palette.json`) and run art:check |
| `npm run art:restore-fallback` | Copy the old placeholder PNGs from `art-fallback/` over `public/assets/`, then check |
| `npm run seed` | Regenerate the Emberfall demo JSON files (does not touch art or `art-manifest.json`) |
| `npm run assets` | Regenerate the original pixel art PNGs and legacy `data/manifest.json` |

The launcher (`scripts/launch.mjs`) also accepts `--build` (force a fresh build), `--editor` (open the editor), `--no-open` (do not open a browser) and `--` pass-through to the server. `node server.mjs --open` and `node server.mjs --editor` work directly.

## Start it

Requirements: Node.js 20 or newer and npm.

```bash
npm install
npm start          # game at http://localhost:4173, editor at http://localhost:4173/editor.html
```

For the online delve, also install and start the separate Colyseus server: `npm --prefix server install` once, then `npm run server` in a second terminal (see [Online delve](#online-delve-colyseus)).

`http://localhost:4173/api/health` reports the server mode; `/api/project` returns the normalized data bundle used by the game.

### Controls

| Key | Action |
| --- | --- |
| Arrow keys / `W` `A` `S` `D` | Move (hold to keep walking) |
| `Shift` | Run |
| `Z` / `Enter` / `Space` | Talk, confirm, advance dialogue, close message (clicking also advances dialogue and presses buttons) |
| `X` / `Esc` | Pause menu (Party, Items, Aetherlings, Equipment, Quests, Lore, Save / Load) |
| `F` | Fire the Longbow in the facing direction (after finding it) |
| `1`–`9` | Pick a visible numbered dialogue choice |

The HUD also has `Menu · X` and a tool button. Clicking a gold lore term in dialogue opens the world wiki popup; **Back · Esc** closes it. The game saves only through the waystone or the pause menu.

## Demo walkthrough (light spoilers)

1. **New Game.** The opening scene plays in Larkspur plaza. Walk up two tiles and press `Z` on Elder Maren, then choose **“Yes. We will silence the bell.”**
2. **North road.** Go east along the plaza road to the top-right path and walk north to the town exit. The stairs lead to the Old Aqueduct.

### East road and Reedmere (optional side route)

Leave Larkspur by the **east edge** road tile at row 10 (signposted). Cross Larkspur Road into Whispering Wilds, cross the river bridge and stop at Emberside Camp (inn door and waystone) if you need to rest, then continue east across the creek bridge into Mosswood. Follow the carved path east past the pond and shrine to the Reedmere gate. In Reedmere, visit Tilda's Market (Hesper), rest at The Heron & Hearth (Orrin), talk to Elder Maud at the hall and Fen by the west gate, then walk back the same way.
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
npm test            # vitest: 19 files, 241 unit tests (incl. world expansion, art readiness, animation clips, NPC placement, combat modules, player fight rules, delve generator, movement rate, loot roll)
npm run test:online # two Colyseus clients in Node against a real delve server on 127.0.0.1:2599
npm --prefix server run typecheck  # server package typecheck
npm run test:e2e    # game walkthrough (headless Chromium, temporary server on port 4317)
npm run test:editor # editor edits + game confirmation (headless Chromium, temporary server on port 4318)
npm run art:check   # art manifest check
npm run style:check # palette + pixel style check (0 errors = pass)
```

Current results: **241 unit tests pass** (19 files), the **online integration test passes** (two clients: join, see each other move, open a chest for both, challenge decline/timeout/accept, full duel round, flee, defeat → loot bag → open → extract and bank, disconnect forfeit, reconnect, extract, profile bank, leave, empty room disposal), the **game E2E test passes**, the **editor E2E test passes**, `npm run art:check` reports **171 assets checked, 69 images on disk, 0 errors, 0 warnings**, and `npm run style:check` runs in **32bit** mode (auto-selected from the manifest) with **0 errors and 0 warnings** on 69 images. `npm run style:check -- --mode 32bit` reports the same.

Playwright needs a Chromium binary. If it is not installed yet:

```bash
npx playwright install chromium
# Linux machines without desktop libraries may also need:
npx playwright install-deps chromium
```

The game E2E test (`tests/e2e/demo.e2e.mjs`) boots the game, starts a new game, walks, talks to Elder Maren, picks the yes choice, enters the dungeon stairs, solves both puzzles, opens the spirit chest and the tool chest, unlocks the belfry door, wins the boss battle with Standby + Summon, saves to slot 1 at the waystone, reloads the page and loads slot 1 back. It checks the wired art slots (`ui.battle-frame`, `icons.commands` on the 8 command buttons, `icons.items` in the battle item picker, the pause item list and the HUD Longbow button, and the `save_on` prop sprite on the waystone and pause menu), that all state matches, and that the browser reported no errors.

The editor E2E test (`tests/e2e/editor.e2e.mjs`) backs up `data/`, opens `/editor.html` and then:

1. Edits Rin's name and base ATK (30), checks the live preview (ATK 30 at level 1, 38 at level 5), saves, and confirms `data/characters.json` on disk.
2. Checks the Classes page spirit → class mapping (Cinderling → Flame Adept), multipliers and requirements.
3. Checks the Story page scenes, event-script steps, quests, chapters, flow graph and **Test play** (opens the game, runs `enter_depths`, confirms the `entered_dungeon` flag).
4. Searches lore, follows a `[[label|id]]` preview link, checks lore and dialogue backlinks, creates a linked entry and confirms `data/lore.json`.
5. Edits Tilda (name, sprite, default dialogue `maren_opening`), adds and removes a dialogue branch, picks home tile `(9, 8)` in the map picker, saves, and confirms both `data/npcs.json` and the synced town entity in `data/maps/town.json`.
6. Checks the Enemies page: the roster shows the 3 demo enemies, the sprite picker lists all 100 registered enemies with previews (including the Moss Slime actions sheet, the animated Bogey sheets and their tiers), picks Bogey `mon-b001-01`, adds **E2E Cloudmite**, saves `data/enemies.json`, and confirms the three demo enemies are unchanged.
7. Checks the asset list and usage (69 images, 171 manifest assets: including the 3 buildings, 7 32-bit hero/NPC sheets, the 4 Reedmere NPC sheets, `enemies-32.png`, the 12 new `enemies-bogey-32` sheets and the 12 old Bogey originals), the 32-colour palette strip, the 0%-off-palette and outline badges and the building/slot usage lines; searches `enemies-bogey-32` for the 12 new Bogey cards and checks their `enemy.mon-b*` usage and tier badge; uploads a new portrait (`portrait.e2e_upload` is registered and valid), replaces it, and confirms the manifest stays valid with 172 assets.
8. Checks the **Combat** page: lists `sun` and `plain` with validity, switches the active module to `plain` and back to `sun` (confirming `data/combat.json`), imports the commented template from a `.zip` as `e2e-imported`, and confirms a bad version is refused with the reason and writes no folder.
9. Runs Project checks (PASS, 0 errors, style check card present) and the round trip (26 of 26 files).
10. Opens the game with `?testplay=enter_depths`, confirms the HUD and pause menu show **Rin E2E** with ATK 34 (30 base + 4 from the Wanderer's Blade), DEF 11, class Wanderer; opens the Lore tab and filters with search; teleports to `(9, 9)` facing Tilda's new tile, confirms the NPC record's dialogue (`maren_opening`, speaker **Elder Maren**) plays, and clicks the gold **The Sunken Bell** lore term to open the in-game wiki popup.
11. Confirms there were no browser errors or failed requests, then removes the imported combat test folder and uploaded test image and restores `data/` so the committed demo data stays unchanged.

Useful environment switches (the editor test supports `E2E_URL`, `E2E_PORT` and `E2E_HEADED`; the game test also supports `E2E_SCREENSHOTS`):

- `E2E_URL=http://localhost:3000` — run against an already-running server (skips build/start; the editor test still backs up and restores `data/`).
- `E2E_PORT=4317` / `E2E_PORT=4318` — port for the temporary server.
- `E2E_HEADED=1` — show the browser window.
- `E2E_SCREENSHOTS=docs/screenshots` — save PNG screenshots during the game E2E run.

Unit coverage (`tests/unit/`): battle damage and turn order, spirit Set/Standby/Summon and class changes (including `defaultClass`), flags/items/shop/save round trip, collision/warps/block pushing/gates, puzzle responses, event-script flow, editor data round trip, art-manifest checks and runtime derivation, animation frame selection (8-frame hero walk cycle, NPC idle/talk columns, all 100 enemies' 6×4 five-clip sheets and live manifest checks, legacy sheets without clip fields), validation errors by file/field (including NPC map placement and solid tiles), lore links/backlinks/search, NPC schedule/dialogue branches, NPC placement/map collision/dialogue tests, and in-game lore/NPC engine helpers.

## Documentation

| Document | Contents |
| --- | --- |
| [docs/WORLD_BUILDING.md](docs/WORLD_BUILDING.md) | How to use the editor: open it, then characters, classes, story and test play, lore and links, NPCs and map placement, enemies and the enemy picker, assets, checks, common tasks |
| [docs/ART_SPEC.md](docs/ART_SPEC.md) | Artist-facing art specification: every file, size, grid, anchor, tile/prop/enemy layout, `art-manifest.json` schema, how to swap/upload art, validation rules and fallbacks |
| [docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md) | The one art style: 32-colour master palette (`data/palette.json`), outline rule, light and shading, pixel scale, proportions, slot table for Navi (new slots), fallback rule and how to run `style:check` |
| [docs/DATA_FORMATS.md](docs/DATA_FORMATS.md) | Every JSON file: project, characters (`defaultClass`), classes, items, dialogues (`[[label|id]]` lore terms), story and scripts, `lore.json`, `npcs.json`, maps, `art-manifest.json`, validation/round trip and server API |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Engine modules, server, browser shell, renderer and debug hook |

## Project layout

```
data/                 plain JSON content: project, art-manifest (v2), palette (v1 master palette),
                      manifest (legacy fallback), characters, classes, abilities, items, equipment,
                      tools, enemies, encounters, shops, spirits, summons, dialogues, story,
                      lore (16 entries), npcs (7 records), maps/town.json, maps/dungeon.json,
                      maps/road.json, maps/wilds.json, maps/mosswood.json, maps/reedmere.json, combat.json (active module)
public/assets/        Navi's draft 32-bit art pack, runtime-ready: 69 PNGs (tilesets/verdant-64.png,
                      7 32-bit hero/NPC sheets <key>-32.png, 4 Reedmere NPC sheets, enemies-32.png, 12
                      enemies-bogey-32 sheets, props.png, 7 new portraits, 3 new buildings, 960x640
                      bg/battle.png + ui/title.png + ui/battle-frame.png, 64px icons, plus 24 old image.*
                      originals kept as references)
art-pack-32bit/       untouched draft exports used by `npm run art:clean-32bit` (original tileset + 3 buildings)
art-legacy-32bit/     backup of the previous pixel look: public/assets (155 PNGs) + art-manifest.json + palette.json
                      (`npm run art:restore-legacy-32bit`)
art-fallback/         old code-generated placeholder PNGs (outside public/assets/, not served) + README
scripts/
  clean-32bit-pack.mjs  cleans the draft tileset matte/ground patches and building captions (npm run art:clean-32bit)
  restore-art-legacy-32bit.mjs  restores the previous pixel look from art-legacy-32bit/ (npm run art:restore-legacy-32bit)
  generate-assets.mjs   draws the 18 placeholder PNGs and writes data/manifest.json (npm run assets)
  generate-slot-placeholders.mjs  draws the 4 flat palette-only slot placeholders (npm run art:slots)
  restore-art-fallback.mjs  copies art-fallback/ over public/assets/, then runs art:check
  normalize-outline.mjs rewrites dark silhouette edges of Sprite Animator PNGs to #0f1031
  seed-demo.mjs         writes the Emberfall demo JSON files incl. lore/npcs (npm run seed)
  art-manifest.mjs      art manifest CLI: --check, --write (sync), --init
  style-check.mjs       style check CLI (npm run style:check, --json)
  lib/art-manifest.mjs  art manifest load/check/sync/runtime derivation
  lib/style-check.mjs   palette/style analysis: off-palette, gradients, density, edges, outline
  lib/palette.mjs       palette load/validate helpers
  lib/png.mjs           dependency-free PNG decoder and encoder (tests and style check)
  lib/project-checks.mjs validation (incl. palette, icon slots, combat.json) and round-trip checks shared by server, editor and tests
  lib/combat-modules.mjs combat module catalog/loader/import (public/combat/<id>/, data/combat.json); lib/zip.mjs minimal zip reader
  launch.mjs            launcher used by npm start and npm run editor
server.mjs            Node server: data API, assets upload, checks, dev Vite middleware, production static server
shared/combat.ts      combat module contract, rules validation and probe checks (shared by game, server and editor)
shared/delve.ts       shared client + server delve code: constants, sizes, themes, protocol types, seeded map generator, move-rate check
server/               Colyseus delve server, own package.json (colyseus, @colyseus/schema, tsx, typescript):
  src/index.ts          Server entry: /health, define('delve', DelveRoom), listens on 127.0.0.1:2567
  src/DelveRoom.ts      one room = one delve: seed/map/timer, join, move/open/extract, monsters, duels, loot bags, reconnect, dispose
  src/state.ts          Colyseus schema state (players, loot spots, monsters, duels, loot bags)
  src/loot.ts           server-side chest roll (weights, stacks, 1-2 entries)
  src/data.ts           loads items/equipment/tools/enemies JSON for the server
  src/combat.ts         buildLeader: leader stats from data/characters/classes/equipment; validates the duel item pack
  src/combat-runtime.ts loads the active combat module from public/combat/ for PvP duels and reports it in welcome
  src/profiles.ts       in-memory guest profile tally (kept loot)
editor.html           editor entry page (/editor.html)
src/engine/           pure TypeScript game logic (no DOM): types, rng, stats, spirits, state,
                      maps, field, battle, duel, combat (active module loader), events, dialogue, lore, npcs, animation, palette, icons
src/game/             browser shell: main.ts, renderer.ts, overlays.ts, battle-ui.ts, duel-ui.ts, icons.ts, delve.ts (online delve client)
src/editor/           editor shell: main.ts, api.ts, store.ts, ui.ts, pages/* (9 pages incl. combat.ts), editor.css
public/combat/        combat modules: sun/, plain/, _template/ (manifest.json, module.js, rules.json)
src/style.css         UI styling for the game and editor previews
index.html            game page shell and layers
tests/unit/           Vitest tests (19 files, 241 tests), incl. animation.test.ts, art-readiness.test.ts, style-check.test.ts, combat-modules.test.ts, duel.test.ts, delve-map.test.ts and delve-online.test.ts
tests/integration/    delve.integration.ts: two Colyseus clients against a real server (npm run test:online)
tests/e2e/            demo.e2e.mjs (game walkthrough), editor.e2e.mjs (editor + game confirmation)
docs/                 STYLE_GUIDE.md, WORLD_BUILDING.md, ART_SPEC.md, DATA_FORMATS.md, ARCHITECTURE.md, ONLINE.md, COMBAT_MODULES.md,
                      screenshots/ (navi/ = title, map, dialogue, menu, item list, save, battle, boss, aqueduct;
                      online/ = portal, delve with two players, delve end screen, player fights / prompt / duel bag / duel defeat)
```

## Art workflow (short version)

- `data/art-manifest.json` lists every asset with its file path, frame grid, anchor and kind (plus animation fields and the Bogey `tier`). The runtime manifest is derived from it.
- The live art is Navi's draft 32-bit art pack (**69 PNGs, 171 assets**, `styleMode: "32bit"`, `tileSize: 64`): 64px tileset, 7 32-bit hero/NPC sheets (`<key>-32.png`, 64×96 cells, `scale: 0.5`), 4 kept Reedmere NPC sheets (32×48, 10 columns, `scale: 1`), `sprites/enemies-32.png`, 12 `sprites/enemies-bogey-32/` sheets (128px static cells) for all 96 `mon-b*` entries, 11 portraits, 16 props, 3 buildings, 2 icon sheets (64px cells), 960×640 battle bg/title/battle frame, and 24 `image.*` references to the old art. Pick Bogey monsters in the editor **Enemies** page.
- Limits of the draft 32-bit pack: heroes and Larkspur NPCs have 4-frame walk sheets only (no idle/talk columns yet — the renderer holds column 0), Reedmere's four NPCs still use the old 32×48 sheets until Navi draws 32-bit ones, enemies are static 128px cells, buildings stay one static image, and the item icon sheet follows the draft order so game items map to the closest icon cell (`herb` → potion, `longbow` → arrow). Map-tile water ripples and lamp fire still animate on top of the new 64px tiles. Navi's source GIFs in `animations/npc/` are not played directly.
- Open **Assets** in the editor to see every image under `public/assets/` with its usage, palette strip and style badges (off-palette share, outline colour, gradient / density / soft-edge flags); upload new images, replace existing files and sync the manifest.
- The old code-generated placeholder art is kept in `art-fallback/`; `npm run art:restore-fallback` copies it back and checks the manifest.
- From the command line: `npm run art:check` validates the manifest against the files; `npm run style:check` reports off-palette colours, gradients, mixed density, soft edges, outline colours and unregistered images against `data/palette.json`; `npm run art:sync` registers untracked images.
- To swap art, keep the same pixel size and grid and overwrite the file (or use **Replace**). The asset key and all references stay the same.
- Full spec, including every tile/prop/enemy cell and all manifest fields: **[docs/ART_SPEC.md](docs/ART_SPEC.md)**. The style rules, palette and slot table for Navi's unified pack: **[docs/STYLE_GUIDE.md](docs/STYLE_GUIDE.md)**.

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

`aurelith.save.1` and `aurelith.save.2` are the only save keys. `state` carries party, flags, variables, inventory, equipment bag, key items, tools, spirits, quests, known lore, map objects/entities/circuits, map id, position, facing and play step count.

![Waystone save point](docs/screenshots/savepoint.jpg)

## License / credits

Original demo content, code and art created for this project. No third-party game assets, characters, names, music or maps are used.
