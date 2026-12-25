# Art Specification — Aurelith Engine / Emberfall

This document tells an artist how to replace, add or check art for **Emberfall: The Sunken Bell**.
All art is plain image files under `public/assets/` and is registered in one file: `data/art-manifest.json`.
Game code never contains an image path or a frame size. Change the manifest and the files, and the game,
the editor and the project checks all use the new art.

The checked-in PNGs under `public/assets/` are **Navi's draft 32-bit art pack** (runtime-ready):
**69 PNG files** and **171 manifest assets**, `styleMode: "32bit"`, `tileSize: 64`, on the same
32-colour master palette. It holds the 64px tileset `tilesets/verdant-64.png` (512×384, 8×6 of
64×64, tile ids remapped to the draft cell order), 7 32-bit hero/main-NPC walk sheets
`sprites/<key>-32.png` (256×384, 4×4 of 64×96, `scale: 0.5`), the 4 kept Reedmere NPC sheets
`sprites/hesper_npc.png`, `orrin_npc.png`, `maud_npc.png`, `fen_npc.png` (320×192, 10×4 of 32×48,
`scale: 1`, walk/idle/talk), `sprites/enemies-32.png` (512×256, 4×2 of 128px, static) for Moss
Slime, Moss Slime battle alias, Gloom Bat and Hollow Bellringer, 12 `sprites/enemies-bogey-32/`
sheets (512×256, 4×2 of 128px, static) for the 96 `enemy.mon-b*` entries, portraits 192×192,
props 512×128 (8×2 of 64×64, `scale: 0.5`), buildings 640×512/768×576 at `scale: 0.5`,
`icons/items.png` 512×256 and `icons/commands.png` 512×64 (64px cells), `bg/battle.png`,
`ui/title.png` and `ui/battle-frame.png` at 960×640. Twenty-four `image.*` entries keep the old
pixel-look sheets as references. The old code-generated placeholder set stays outside the served
path in `art-fallback/`; the previous pixel look is backed up in `art-legacy-32bit/`
(`npm run art:restore-legacy-32bit`).

The draft tileset and building PNGs are cleaned for runtime by `npm run art:clean-32bit`
(`scripts/clean-32bit-pack.mjs`) from the untouched exports in `art-pack-32bit/`. The style rules,
the 32-colour master palette and the slot table are in **[STYLE_GUIDE.md](STYLE_GUIDE.md)**.

Live 32-bit screenshots are in `docs/screenshots/32bit-*.png` (Larkspur, battle, Wilds, Mosswood,
Reedmere, menu, title, style sheet); `docs/screenshots/navi/` keeps the previous pixel-look shots.
The tables below remain the reference for the earlier pixel layout and manifest fields where they
do not conflict with the live 32-bit values above.

![Asset browser](screenshots/editor-assets.jpg)

## 1. Where art lives

| Location | Purpose |
| --- | --- |
| `public/assets/tilesets/` | Map tile sheets |
| `public/assets/sprites/` | Hero 8-frame walk sheets (`<key>8.png`), NPC 10-column walk/idle/talk sheets (`<key>_npc.png`), Navi's original 4-frame walk sheets (`<key>.png`, reference), prop sheet, static `enemies.png` reference |
| `public/assets/sprites/enemies-anim/` | Demo enemy action sheets (`moss_slime6-actions.png`, `gloom_bat6-actions.png`, `hollow_bellringer6-actions.png`), alternate `moss_slime6-battle.png`, and Navi's original 4×4 sheets (`moss_slime.png`, `gloom_bat.png`, `hollow_bellringer.png`) |
| `public/assets/buildings/` | Y-sorted map buildings (`shop_tilda.png`, `inn_bram.png`, `elder_hall.png`) |
| `public/assets/portraits/` | 96×96 dialogue and menu portraits |
| `public/assets/bg/` | Full-stage battle background (`bg.battle`, 480×320) |
| `public/assets/icons/` | Icon grid sheets (`icons.items`, `icons.commands`: 32×32 cells) |
| `public/assets/ui/` | Full-screen UI art (title backdrop, battle UI frame overlay) |
| `data/art-manifest.json` | Canonical list of every asset: id, kind, key, path, frame grid, anchor, icon slots |
| `data/palette.json` | Master palette: 32 hex colours with name, family and role notes, plus the outline colour |
| `data/manifest.json` | Legacy Stage 1 runtime manifest. Kept only as a fallback if `art-manifest.json` is missing |
| `public/assets/sprites/enemies-bogey-32/` | 12 32-bit Bogey sheets (`enemies-bogey-01..12.png`, 512×256, 4×2 of 128px, static); the 96 `enemy.mon-b*` entries map onto these cells |
| `public/assets/sprites/enemies-bogey/` | Old Bogey monster originals (`enemies-bogey-01..12.png`, 64px cells), kept as `image.enemies-bogey-01..12` references |
| `public/assets/sprites/enemies-bogey-anim/` | Old animator Bogey sheets from the previous pixel look (backup/reference; no live enemy points here) |
| `animations/` (art pack source, outside `public/assets/`) | Navi's animation builder and source GIFs/sheets: NPC walk and idle GIFs, 4×4 monster sheets, `build_animations.py` and `README.md`. Source/reference art: the engine plays the PNG sheets (hero 8-frame walks, NPC idle/talk columns, enemy action clips) and does not play GIFs |
| `art-fallback/` | The old generated placeholder PNGs (18 files), outside `public/assets/` so the server never serves them. Restore with `npm run art:restore-fallback` |
| `src/engine/animation.ts` | Pure frame selection for walk cycles, NPC idle/talk columns and enemy idle/move/attack/hurt/death playback |
| `scripts/lib/art-manifest.mjs` | Shared library: load, validate, sync, and build the runtime view |
| `scripts/art-manifest.mjs` | Command line tool: `--check`, `--write`, `--init` |
| `scripts/style-check.mjs` + `scripts/lib/style-check.mjs` | `npm run style:check`: scans every PNG against the palette (off-palette, gradients, mixed density, soft edges, outline, unregistered images) |
| `scripts/normalize-outline.mjs` | Rewrites dark silhouette-edge pixels of Sprite Animator sheets to `#0f1031` (used on all 107 animator sheets) |
| `scripts/lib/palette.mjs`, `scripts/lib/png.mjs` | Palette load/validate helpers and a dependency-free PNG decoder/encoder |
| `scripts/generate-slot-placeholders.mjs` | `npm run art:slots`: legacy command that redraws the old flat palette-only slot placeholders (not used for the unified pack) |
| `scripts/restore-art-fallback.mjs` | `npm run art:restore-fallback`: copies `art-fallback/` over `public/assets/`, then checks the manifest |

Supported file types: PNG (recommended), GIF, JPEG, WebP and SVG. PNG with an alpha channel is expected
for all sprites, portraits, props, tiles and enemies.

## 2. File summary

**Live 32-bit summary (current):** 69 PNG files, 171 manifest assets: 1 tileset (`verdant-64.png`,
64px cells), 1 battle background (`bg/battle.png`, 960×640), 11 character/NPC sheets (7 at 64×96
`scale: 0.5` + 4 Reedmere at 32×48 `scale: 1`), 11 portraits (192×192), 16 props (64px cells,
`scale: 0.5`), 3 buildings (2× art, `scale: 0.5`), 2 icon sheets (64px cells), 100 enemies
(`enemies-32.png` + 12 `enemies-bogey-32` sheets, 128px static cells), 2 UI images (`ui/title.png`,
`ui/battle-frame.png`, 960×640) and 24 `image.*` references. `data/art-manifest.json` is the source
of truth for exact paths, sizes, grids and cells.

The earlier pixel-look file table (kept for reference) listed 147 files and 163 assets:

| File | Pixel size | Layout | Manifest assets | Used for |
| --- | --- | --- | --- | --- |
| `tilesets/verdant.png` | 256×192 | 8 cols × 6 rows, 32×32 frames | `tileset.verdant` (48 tiles) | Both maps: Larkspur town and Old Aqueduct |
| `sprites/rin8.png`, `mira8.png`, `tobin8.png`, `sable8.png` | 256×192 each | 8 cols × 4 rows, 32×48 frames | `sprite.rin`, `sprite.mira`, `sprite.tobin`, `sprite.sable` (32 frames each) | The four heroes on the map, as follower and in duels: 8-frame walk per direction from the Sprite Animator |
| `sprites/rin.png`, `mira.png`, `tobin.png`, `sable.png` | 128×192 each | 4 cols × 4 rows, 32×48 frames | `image.rin-original`, `image.mira-original`, `image.tobin-original`, `image.sable-original` | Navi's original 4-frame hero sheets, kept on disk and in the manifest |
| `sprites/elder_npc.png`, `shopkeep_npc.png`, `innkeep_npc.png` | 320×192 each | 10 cols × 4 rows, 32×48 frames | `sprite.elder`, `sprite.shopkeep`, `sprite.innkeep` (40 frames each) | Elder Maren, Tilda, Bram: walk cols 0–3, idle cols 4–5, talk cols 6–9 |
| `sprites/elder.png`, `shopkeep.png`, `innkeep.png` | 128×192 each | 4 cols × 4 rows, 32×48 frames | `image.elder-original`, `image.shopkeep-original`, `image.innkeep-original` | Navi's original 4-frame NPC sheets, kept on disk and in the manifest |
| `sprites/props.png` | 256×64 | 8 cols × 2 rows, 32×32 frames | 16 `prop.*` assets | Chests, doors, gates, torches, switches, crystals, etc. |
| `sprites/enemies.png` | 256×128 | 4 cols × 2 rows, 64×64 frames | `image.enemies-demo` | Static reference sheet of Moss Slime, Gloom Bat and Hollow Bellringer (not used as an enemy sprite) |
| `sprites/enemies-anim/moss_slime6-actions.png` | 384×256 | 6 cols × 4 rows, 64×64 frames | `enemy.moss_slime`, `enemy.moss_slime6_battle` (24 frames each) | Moss Slime from the Sprite Animator: idle, move, attack, hurt and death |
| `sprites/enemies-anim/moss_slime6-battle.png` | 384×128 | 6 cols × 2 rows, 64×64 frames | `image.moss-slime6-battle` (12 frames) | Alternate Moss Slime battle sheet: idle + attack; reference image |
| `sprites/enemies-anim/gloom_bat6-actions.png`, `hollow_bellringer6-actions.png` | 384×256 each | 6 cols × 4 rows, 64×64 frames | `enemy.gloom_bat`, `enemy.hollow_bellringer` (24 frames each) | Gloom Bat and Hollow Bellringer: idle, move, attack, hurt and death; boss keeps scale 2.1 |
| `sprites/enemies-anim/moss_slime.png`, `gloom_bat.png`, `hollow_bellringer.png` | 256×256 each | 4 cols × 4 rows, 64×64 frames | `image.moss-slime-original`, `image.gloom-bat-original`, `image.hollow-bellringer-original` | Navi's original 4×4 monster sheets, kept as reference |
| `buildings/shop_tilda.png` | 320×256 | Single frame | `building.shop_tilda` | Copper Kettle shop, drawn 1:1, art crop 250×193 |
| `buildings/inn_bram.png` | 320×256 | Single frame | `building.inn_bram` | Wayfarer's Rest inn, drawn 1:1, art crop 233×201 |
| `buildings/elder_hall.png` | 384×288 | Single frame | `building.elder_hall` | Council Hall, drawn 1:1, art crop 277×229 |
| `sprites/enemies-bogey/enemies-bogey-01.png` … `-12.png` | 256×128 each | 4 cols × 2 rows, 64×64 frames | `image.enemies-bogey-01` … `image.enemies-bogey-12` | Bogey monster originals, kept as reference |
| `sprites/enemies-bogey-anim/<key>.png` (96 files) | 384×256 each | 6 cols × 4 rows, 64×64 frames | 96 `enemy.mon-b*` assets (24 frames each) | Animated Bogey monsters: idle, move, attack, hurt and death |
| `portraits/rin.png` | 96×96 | Single frame | `portrait.rin` | Rin in dialogue and party menus |
| `portraits/mira.png` | 96×96 | Single frame | `portrait.mira` | Mira |
| `portraits/tobin.png` | 96×96 | Single frame | `portrait.tobin` | Tobin |
| `portraits/sable.png` | 96×96 | Single frame | `portrait.sable` | Sable |
| `portraits/elder.png` | 96×96 | Single frame | `portrait.elder` | Elder Maren |
| `portraits/shopkeep.png` | 96×96 | Single frame | `portrait.shopkeep` | Tilda |
| `portraits/innkeep.png` | 96×96 | Single frame | `portrait.innkeep` | Bram |
| `ui/title.png` | 480×320 | Single frame | `ui.title` | Title screen backdrop (drawn behind the menu) |
| `bg/battle.png` | 480×320 | Single frame | `bg.battle` | Battle scene behind enemies and party |
| `icons/items.png` | 256×128 | 8 cols × 4 rows, 32×32 frames | `icons.items` (16 slots mapped, 16 spare cells) | Item, equipment and tool icons in Navi's draft icon order |
| `icons/commands.png` | 256×32 | 8 cols × 1 row, 32×32 frames | `icons.commands` (8 slots) | Battle command icons |
| `ui/battle-frame.png` | 480×320 | Single frame (overlay) | `ui.battle-frame` | Battle UI frame with a transparent centre |

All four hero sheets use the 8 × 4 layout and all three NPC sheets use the 10 × 4 layout, while the
engine reads the frame count and animation fields from the manifest, so a sheet with more columns or
clip fields also works without code changes (section 5).

## 3. Style and drawing rules

- **Look:** quiet twilight fantasy. Deep ink outlines, slate and violet shadows, moss green and river
  teal, warm lantern and ember gold accents. Readable silhouettes matter more than fine detail.
- **Master palette:** use only the 32 colours in `data/palette.json` and the outline `#0f1031`.
  Flat stepped shading, light from the top-left, hard edges, no gradients. The full rules (outline,
  light, shading depth, proportions and the slot table) are in [STYLE_GUIDE.md](STYLE_GUIDE.md).
- **Scale:** the game canvas is 480×320 and tiles are 32×32. Draw at native size (1:1 pixels); the
  canvas scales the whole scene with nearest-neighbour filtering.
- **Backgrounds:** tiles, sprites, portraits, props, enemies and the title backdrop are opaque inside
  their subject. Sprite sheets use a transparent background (`alpha = 0`) around each figure. Props and
  enemies use transparent backgrounds. Portrait backgrounds are allowed to be filled (the demo portraits
  use a soft square backdrop).
- **No baked shadows for characters.** The renderer draws an elliptical ground shadow at the character's
  anchor point. Do not paint a second shadow into the walk frames.
- **Anchors:** every asset has `anchor: { x, y }` in the range 0..1. The anchor is the pixel point of the
  frame that is placed on the map foot point (bottom centre of a tile). `{ "x": 0.5, "y": 1 }` means
  bottom centre; `{ "x": 0.5, "y": 0.5 }` means centre.
- **Consistency:** keep face, hair and clothing colours the same in a character's sprite and portrait.
- **Do not edit game code to add art.** Use the manifest, `npm run art:sync` and the editor.

## 4. Tileset — `tilesets/verdant.png`

- Size: **256×192** px. Grid: **8 columns × 6 rows** of **32×32** frames = 48 frames.
- Anchor: `{ "x": 0, "y": 0 }` (tiles are drawn cell to cell).
- Frame index = `row * 8 + col`. A map layer stores the tile **name**, and the manifest `tiles` map
  gives each name its frame index and whether it blocks walking (`solid`).
- Tiles marked `*` are solid. Keep the same walkable/solid meaning when you replace a tile, or update
  `solid` in `data/art-manifest.json` to match the new picture.

| Row | Col 0 | Col 1 | Col 2 | Col 3 | Col 4 | Col 5 | Col 6 | Col 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | `grass` | `grass_alt` | `grass_flowers` | `grass_tuft` | `path` | `path_alt` | `cobble` | `cobble_alt` |
| 1 | `water`* | `water_deep`* | `void`* | `dirt` | `bridge_wood` | `wall_stone`* | `wall_window`* | `roof_red`* |
| 2 | `roof_slate`* | `door_wood`* | `tree`* | `pine`* | `bush`* | `rock`* | `fence`* | `sign_post`* |
| 3 | `floor_wood` | `floor_stone` | `dungeon_wall`* | `dungeon_floor` | `dungeon_floor_alt` | `pillar`* | `stairs_up` | `ice` |
| 4 | `torch_wall`* | `vine_floor` | `moss_floor` | `bell_pillar`* | `rug_red` | `rug_gold` | `window_stained`* | `floor_cracked` |
| 5 | `brazier`* | `statue`* | `flowerbed` | `stump`* | `gate_iron`* | `stair_down` | `flower_pink` | `flower_blue` |

Notes:

- Ground tiles (`grass`, `path`, `cobble`, floors, water, ice) should tile seamlessly on all four sides.
- Solid objects (`tree`, `wall_stone`, `roof_red`, `pillar`, `statue`, `brazier`, etc.) may be drawn as a
  full tile that reads as a wall or object on top of the surrounding ground.
- **3/4 top-down drawing and Y-sort:** the unified tileset draws trees, pines, bushes, rocks, fences,
  signposts, doors, stone walls, roofs, pillars, bell pillars, braziers, statues, stumps, gates,
  windows, torch walls and dungeon walls as 3/4 objects (their canopy or top overlaps the tile
  below). The renderer draws ground tiles flat (ground layer, plus non-tall detail/overlay tiles)
  and puts the tall ids from `TALL_TILE_IDS` in the Y-sorted pass with `sortY = y * 32 + 30`:
  a delver north of a tree or wall is covered by its canopy/wall, a delver south of it draws in
  front, and a tree canopy overlaps the tile below. Walkability follows the visible art through the
  manifest `solid` flags: every tall object tile is solid, ground tiles are not. No tile slot or
  solid flag changed in the unified pack, so no map tile draws wrong.
- Maps refer to tiles by name only. If you add a 6th row or an extra sheet, update `rows`,
  `frameCount` and `tiles` for that tileset in the manifest and run `npm run art:check`.

## 5. Character walk sheets — `sprites/<key>.png`

Seven animated character sheets exist. All **4 heroes** use 8-frame sheets (`sprites/rin8.png`,
`mira8.png`, `tobin8.png`, `sable8.png`) at **256×192**, 8 columns × 4 rows. All **3 NPCs** use
10-column sheets (`sprites/elder_npc.png`, `shopkeep_npc.png`, `innkeep_npc.png`) at **320×192**,
10 columns × 4 rows: walk columns 0–3, idle columns 4–5, talk columns 6–9. Navi's original 4-frame
sheets (`sprites/rin.png`, `mira.png`, `tobin.png`, `sable.png`, `elder.png`, `shopkeep.png`,
`innkeep.png`, 128×192) are untouched and kept as `image.<key>-original` references. The engine
reads the column count from the manifest instead of assuming 4, so a sheet can have **2 to 16
frames per direction**.

- Frame size: **32×48** px. Grid: **`columns` columns × 4 rows**, where `columns` is the sheet's
  column count (2–16). Sheet size = `columns × 32` wide by `4 × 48 = 192` tall:
  - 4 frames per direction → **128×192** (Navi's original sheets, reference only)
  - 8 frames per direction → **256×192** (all four heroes: `animFrames` 0–7)
  - 10 columns → **320×192** (all three NPCs: walk 0–3, idle 4–5, talk 6–9)
  - 16 frames per direction → **512×192**
- Anchor: `{ "x": 0.5, "y": 1 }` (bottom centre of the 32×48 frame sits on the character's foot point).
- Rows follow `rowOrder: ["down", "left", "right", "up"]`. Rows are always 4; only the number of
  columns changes:

| Row | Facing | Frame columns |
| --- | --- | --- |
| 0 | `down` (toward the viewer) | `0 … columns-1` |
| 1 | `left` | `0 … columns-1` |
| 2 | `right` | `0 … columns-1` |
| 3 | `up` (away from the viewer) | `0 … columns-1` |

- `animFrames` is optional. It lists the walk-cycle columns in loop order; when it is absent or
  empty, every column `0 … columns-1` is used. Hero sheets list `[0..7]`; NPC sheets list the four
  walk columns `[0, 1, 2, 3]`. Idle uses the first walk column (column 0) unless the NPC sheet
  lists `idleColumns`; keep column 0 a neutral standing frame.
- **NPC idle and talk columns:** an NPC sheet has `idleColumns: [4, 5]` (looped while the NPC
  stands between steps) and `talkColumns: [6, 7, 8, 9]` (played while that NPC's dialogue is open,
  driven by `talkingEntityId` in the renderer). Without these fields, an NPC keeps the old static
  walk-column behaviour.
- Walk speed: one full walk cycle takes **320 ms** (`WALK_CYCLE_MS`) whatever the frame count, so a
  2-, 4-, 8- and 16-frame sheet all play a smooth loop at the same pace. Each frame is shown for
  `320 / frameCount` ms (80 ms at 4 frames, 40 ms at 8 frames, 20 ms at 16 frames). Frame selection
  lives in `walkColumns()` and `walkFrameColumn()` in `src/engine/animation.ts`; the renderer's
  `characterFrame()` picks the row for the facing direction.
- The figure is 32 px wide and up to 48 px tall, so a head or hat may rise above the 32×32 tile while the
  feet sit at the bottom centre. Leave the bottom 2 px of each frame transparent so the feet do not
  clip the shadow.
- Characters are drawn in draw order by their foot row, so all four directions must show the whole body.
- Who uses each sheet in the demo: `rin8.png`, `mira8.png`, `tobin8.png`, `sable8.png` for Rin, Mira,
  Tobin and Sable (party heroes and followers); `elder_npc.png` for Elder Maren; `shopkeep_npc.png`
  for Tilda (and the fallback for any NPC without a valid sprite); `innkeep_npc.png` for Bram.

## 6. Portraits — `portraits/<key>.png`

Seven portraits exist with the same keys as the character sheets: `rin`, `mira`, `tobin`, `sable`,
`elder`, `shopkeep`, `innkeep`.

- Size: **96×96** px, single frame (`columns: 1`, `rows: 1`).
- Anchor: `{ "x": 0.5, "y": 0.5 }`.
- Shown in the dialogue box (left of the text), in the pause menu party cards, and in the editor's
  character, class and NPC previews.
- Keep the face large and centred; details are small at 96 px. A plate behind the bust is fine
  (the generated art uses a dark teal or plum tile), but the face must stay readable.
- A character can use an existing sprite with a different portrait, or a new portrait key after you add
  it to the manifest. Null portrait hides the portrait frame in dialogue.

## 7. Prop sheet — `sprites/props.png`

- Size: **256×64** px. Grid: **8 columns × 2 rows** of **32×32** frames.
- Anchor: `{ "x": 0.5, "y": 1 }` (bottom centre on the tile). Each prop is registered as its own manifest
  asset (`prop.<key>`) that points at the shared sheet, so the renderer can draw each prop from its own
  frame and anchor.
- 16 prop frames are defined (all 16 cells are used):

| Row | Col 0 | Col 1 | Col 2 | Col 3 | Col 4 | Col 5 | Col 6 | Col 7 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 0 | `chest_closed` | `chest_open` | `save_off` | `save_on` | `gate_closed` | `gate_open` | `block` | `switch_off` |
| 1 | `switch_on` | `crystal_off` | `crystal_on` | `torch_off` | `torch_on` | `arrow` | `sign` | `boss_rune` |

- `chest_closed`/`chest_open`, `gate_closed`/`gate_open`, `switch_off`/`switch_on`,
  `crystal_off`/`crystal_on`, `torch_off`/`torch_on`, `save_off`/`save_on` are state pairs. Keep each
  pair visually related: the "on/open" frame should be easy to tell from the "off/closed" frame.
- `arrow` is a legacy slot for a fired-arrow picture. The current renderer draws the Longbow shot
  itself as a trail line and spark, so this cell is not drawn on the map; Navi's sheet shows a small
  signpost/banner in this cell. Leave it in place (16 prop cells) so prop indices and the sheet grid
  stay unchanged.
- `block` and `gate_closed` are solid map objects; their frames should fill most of the tile so the
  obstacle reads clearly.
- To add a prop, add a transparent 32×32 cell in the sheet (or a new sheet), add a `prop.<key>` entry
  with its `col`/`row` to the manifest, and reference the prop name in map objects if the renderer
  knows it.

## 8. Enemy sheets — `sprites/enemies.png` and `sprites/enemies-bogey/`

Every enemy uses **64×64** cells. `anchor` is `{ "x": 0.5, "y": 0.5 }` (drawn centred on the
battle/scene spot) and `scale` is the draw multiplier on the 480×320 canvas. An enemy can be a
single cell (`frameCount: 1`) or an animated set of frames (idle loop + attack playback).

### Animated demo sheets — `sprites/enemies-anim/` and static `sprites/enemies.png`

The demo enemies use Sprite Animator action sheets in `public/assets/sprites/enemies-anim/`.
Navi's original 4×4 sheets (`moss_slime.png`, `gloom_bat.png`, `hollow_bellringer.png`) are
untouched and kept as `image.moss-slime-original`, `image.gloom-bat-original` and
`image.hollow-bellringer-original`.

- **Action sheet layout** — 384×256, 6 columns × 4 rows of 64×64, 24 frames: `idleFrames` [0..5]
  (row 0), `moveFrames` [6..11] (row 1), `attackFrames` [12..17] (row 2), `hurtFrames` [18, 19, 20]
  and `deathFrames` [21, 22, 23] (row 3). The battle UI plays all five clips: idle loop, move hop
  on its turn, attack once, hurt flash on a hit, death collapse/dissolve on falling.
- **Moss Slime** (`enemy.moss_slime`, `moss_slime6-actions.png`): all 24 frames and five clips.
  `enemy.moss_slime6_battle` points at the same actions sheet so every enemy entry has full clip
  data. The alternate `moss_slime6-battle.png` (**384×128**, **6×2**: 6-frame idle + 6-frame attack)
  stays as `image.moss-slime6-battle`.
- **Gloom Bat / Hollow Bellringer** (`enemy.gloom_bat`, `enemy.hollow_bellringer`):
  `gloom_bat6-actions.png` and `hollow_bellringer6-actions.png`, all 24 frames and five clips. The
  boss keeps `scale: 2.1`; the bat keeps `scale: 1.5`.
- **Bogey monsters** (`enemy.mon-b*`, 96 assets): one action sheet each in
  `sprites/enemies-bogey-anim/<key>.png`, all 24 frames and five clips (see below).

| Enemy key | Sheet | Frames | Scale | Notes |
| --- | --- | --- | --- | --- |
| `moss_slime` | `sprites/enemies-anim/moss_slime6-actions.png` | 24 (5 clips) | 1.5 | 64×64 cell draws at 96×96; idle/move/attack/hurt/death |
| `moss_slime6_battle` | `sprites/enemies-anim/moss_slime6-actions.png` | 24 (5 clips) | 1.5 | Same actions sheet |
| `gloom_bat` | `sprites/enemies-anim/gloom_bat6-actions.png` | 24 (5 clips) | 1.5 | 64×64 cell draws at 96×96 |
| `hollow_bellringer` | `sprites/enemies-anim/hollow_bellringer6-actions.png` | 24 (5 clips) | 2.1 | Boss; 64×64 cell draws at about 134×134 |
| `mon-b*` (96) | `sprites/enemies-bogey-anim/<key>.png` | 24 (5 clips) | 1.5 | One sheet per Bogey monster |

`sprites/enemies.png` (**256×128**, 4 columns × 2 rows of 64×64) stays on disk and is registered as
`image.enemies-demo`. No enemy sprite points at it any more.
Enemies are chosen by key in `data/enemies.json` (`sprite` field).

### Animated enemies — 4 frames per row, or a cell list

An `enemy.<key>` asset can use more than one frame. Two ways to list the frames:

- **Across a row:** set `frameCount` greater than 1. The frames are `frameCount` consecutive cells
  across the row that starts at `col,row`: `(col,row)`, `(col+1,row)`, … `(col+frameCount-1,row)`.
  A 4-frame, 64×64 enemy needs 4 columns, so use a **256×64** sheet (`columns: 4, rows: 1`) or a
  256×128 sheet (`columns: 4, rows: 2` on the 4-column rows) with `"col": 0, "row": 0,
  "frameCount": 4`. `col + frameCount` must fit inside `columns`.
- **Cell list:** set `frames` to a list of `{ "col", "row" }` cells in play order, for example
  `[{ "col": 0, "row": 0 }, { "col": 1, "row": 0 }, { "col": 2, "row": 1 }, { "col": 3, "row": 1 }]`.
  `frames` overrides the row layout and its length must equal `frameCount`. Every cell must be inside
  the sheet grid.

Playback (`src/engine/animation.ts`):

- **Idle loop:** while the enemy waits or is on the map as a trigger marker, its idle frames loop in
  order, one frame each **320 ms** (`ENEMY_IDLE_FRAME_MS`).
- **Attack:** when the enemy attacks in battle, its attack frames play once in order, one frame each
  **90 ms** (`ENEMY_ATTACK_FRAME_MS`), then the sprite returns to the idle loop. `BattleEvent.source`
  marks the enemy that attacked; `BattleUI` passes `{ uid, start }` to the renderer as `enemyAttack`.
- **Move:** when the enemy's turn starts, `moveFrames` play once (320 ms lead per frame in the battle
  pacing) before its attack clip, so it hops or lunges in from its battle spot.
- **Hurt:** when a hit lands, `hurtFrames` play once with the renderer's hit flash and recoil; this
  needs `hurtFrames` in the manifest (otherwise the enemy stays on its idle loop).
- **Death:** when a hit drops the enemy to 0 HP, `deathFrames` play once (collapse and dissolve) and
  the sprite is then hidden; the battle UI detects the fall event even though it carries no damage
  amount.
- `idleFrames`, `moveFrames`, `attackFrames`, `hurtFrames` and `deathFrames` are optional lists of
  frame **indices** into the enemy's frame list (`0 … frameCount-1`). When `idleFrames`/
  `attackFrames` are omitted, every frame is used for idle and attack. All 100 current enemies list
  all five clips: idle 6, move 6, attack 6, hurt 3, death 3.
- **Legacy behaviour:** `frameCount: 1` with no `frames` behaves exactly as before (one `col`/`row`
  cell drawn in idle and during its attack). An animated sheet with `idleFrames`/`attackFrames` but
  no `moveFrames`/`hurtFrames`/`deathFrames` keeps the old idle + attack playback.
- `enemyFrameCells()`, `enemyFrameAt()` and `enemyFrameRect()` in `src/engine/animation.ts` return the
  cell and source rectangle for a time value (`timeMs`) and optional phase timestamps (`moving`,
  `hurtStartMs`, `deathStartMs`); the battle renderer and the map marker renderer both use them.

### Bogey monster pack — `sprites/enemies-bogey-anim/` and originals in `sprites/enemies-bogey/`

- **96 animated sheets**, one per monster, in `public/assets/sprites/enemies-bogey-anim/<key>.png`.
  Each is **384×256** = 6 columns × 4 rows of 64×64, 24 frames with the same five clips as the demo
  enemies (idle 6, move 6, attack 6, hurt 3, death 3). Each was built 1:1 from the original 64×64
  cell (the animator ran with a 1×1 source sheet so pixels and scale did not change).
- **Originals:** 12 sheets, each **256×128** = 4 columns × 2 rows of 64×64, 8 monsters per sheet
  = 96 monsters, remain untouched in `public/assets/sprites/enemies-bogey/enemies-bogey-01..12.png`
  and are registered as `image.enemies-bogey-01..12`.
- All 96 are registered as `enemy.mon-b*` in `data/art-manifest.json` with `frameCount: 24`,
  `frames` = 24 cells, the five clip lists, `scale: 1.5`, anchor `0.5/0.5` and a `tier`: Common
  (29), Uncommon (24), Rare (19), Epic (14), Legendary (5), Mythic (5). Every sheet outlines with
  `#0f1031`.
- Keys and names come from the pack's draft manifest (for example `mon-b001-01` = Cloudmite Pup on
  `enemies-bogey-01.png` cell 0,0). The numbering has gaps: 96 monsters use keys in the range
  `mon-b001-01` … `mon-b108-18`.
- The 96 monsters are **not** added to the demo story: `data/enemies.json` still holds only the three
  demo enemies. The editor **Enemies** page lists every registered enemy (3 demo + 96 Bogey) in its
  animated-sheet sprite picker with preview, search and tier filter; add a new enemy record there to
  use a Bogey monster in an encounter.
- The Bogey figures fill each 64×64 cell (almost no bottom margin). Some draft names are very long;
  the picker wraps them.

## 9. Backgrounds, icon sheets and UI art

Full art direction, palette and per-cell slot names for these four new slots are in
[STYLE_GUIDE.md](STYLE_GUIDE.md#7-slot-table-for-navi). This section is the file contract.

### Title backdrop — `ui/title.png`

- Size: **480×320** px, single frame, anchor `{ "x": 0, "y": 0 }`.
- Drawn as the full title backdrop behind the logo, menu and save slots. Keep the left/centre darker
  and lower contrast; the menu text is light cream and gold.
- The game also works if this image is missing (the title layer falls back to its CSS background and
  the layer simply shows no image).

### Battle background — `bg/battle.png` (`bg.battle`)

- Size: **480×320** px, single image (`columns: 1`, `rows: 1`, `frameCount: 1`), anchor `0.5, 0.5`.
- Drawn 1:1 behind the enemies and the party panel in every battle. Enemies stand in the upper two
  thirds; the battle HUD covers the bottom ~35% (y ≈ 206–320), so keep that area low-contrast.
- A boss battle adds a flat Royal Purple tint over the same image in code; no separate boss
  background is needed.
- **Missing file:** the renderer draws flat palette bands (Deep Indigo wall, Slate/Steel floor, Dusty
  horizon strip). Never another art style.

### Item icons — `icons/items.png` (`icons.items`)

- Size: **256×128** px. Grid: **8 columns × 4 rows** of **32×32** cells (32 cells), anchor `0, 0`.
- `slots` lists names in grid order; index = `row × 8 + col`. **16 slots are mapped** and cells
  16–31 are spare (keep them transparent).
- The unified sheet follows Navi's `items_order_draft` from `data/palette.json`: `sword, shield,
  staff, potion, ether, lantern, key, coins, scroll, boots, compass, tent, crossed_swords,
  kite_shield, spark, flee_arrow`. Game item ids are mapped to the closest icon cell:

| Cell | Col,Row | Icon in the sheet | Slot name (= data id) | Source |
| --- | --- | --- | --- | --- |
| 0 | 0,0 | sword | `wanderers_blade` | `equipment.json` |
| 1 | 1,0 | shield | `sunsteel_blade` | `equipment.json` |
| 2 | 2,0 | staff | `tide_rod` | `equipment.json` |
| 3 | 3,0 | potion | `herb` | `items.json` |
| 4 | 4,0 | ether | `ether_drop` | `items.json` |
| 5 | 5,0 | lantern | `ember_wand` | `equipment.json` |
| 6 | 6,0 | key | `belfry_key` | `items.json` |
| 7 | 7,0 | coins | `lucky_koi` | `equipment.json` |
| 8 | 0,1 | scroll | `gale_fan` | `equipment.json` |
| 9 | 1,1 | boots | `travel_cloak` | `equipment.json` |
| 10 | 2,1 | compass | `ember_charm` | `equipment.json` |
| 11 | 3,1 | tent | `cloth_tunic` | `equipment.json` |
| 12 | 4,1 | crossed_swords | `stone_maul` | `equipment.json` |
| 13 | 5,1 | kite_shield | `bulwark_mail` | `equipment.json` |
| 14 | 6,1 | spark | `revive_ember` | `items.json` |
| 15 | 7,1 | flee_arrow | `longbow` | `tools.json` |

- Used in the battle item picker and Tool picker, the pause **Items** tab (consumables, key items,
  equipment bag), the **Equipment** tab, shop rows and the HUD Longbow button.
- To add a new item/equipment/tool: add its id to `slots` (next free cell) and it gets an icon with
  no code change. `validateProject` warns when a data id has no slot.
- **Missing file or slot:** the game draws a flat palette colour block with the ink border.

### Battle command icons — `icons/commands.png` (`icons.commands`)

- Size: **256×32** px. Grid: **8 columns × 1 row** of **32×32** cells, anchor `0, 0`.
- `slots` in picker order: `attack`, `ability`, `item`, `tool`, `spirit`, `summon`, `defend`, `flee`.
- Used on the eight battle command buttons (and in the picker order of `BATTLE_COMMANDS` in
  `src/engine/icons.ts`).
- **Missing file or slot:** flat palette colour block with the ink border.

### Battle UI frame — `ui/battle-frame.png` (`ui.battle-frame`)

- Size: **480×320** px, single image, anchor `0, 0`. **Full-stage overlay, not a 9-slice:** the centre
  must be transparent so the scene and the HUD panels show through.
- Drawn above the canvas and **behind** the battle panels (battle log, enemy cards, command buttons,
  party cards). Because the stage is always 480×320, one fixed image is stretched to fit; keep the
  border symmetric.
- **Missing file:** the battle UI draws a flat Abyss Ink border with an Amber Umber inner line.

## 10. `data/art-manifest.json` v2

This is the single source of truth for art. Shape:

```json
{
  "version": 2,
  "tileSize": 32,
  "assets": {
    "tileset.verdant": {
      "kind": "tileset", "key": "verdant", "name": "Verdant & Vault",
      "path": "/assets/tilesets/verdant.png",
      "frameWidth": 32, "frameHeight": 32, "columns": 8, "rows": 6, "frameCount": 48,
      "anchor": { "x": 0, "y": 0 },
      "tiles": {
        "grass": { "index": 0, "solid": false },
        "water": { "index": 8, "solid": true }
      }
    },
    "sprite.rin": {
      "kind": "sprite", "key": "rin", "label": "Rin",
      "path": "/assets/sprites/rin8.png",
      "frameWidth": 32, "frameHeight": 48, "columns": 8, "rows": 4, "frameCount": 32,
      "rowOrder": ["down", "left", "right", "up"],
      "animFrames": [0, 1, 2, 3, 4, 5, 6, 7],
      "anchor": { "x": 0.5, "y": 1 }
    },
    "sprite.elder": {
      "kind": "sprite", "key": "elder", "label": "Elder Maren",
      "path": "/assets/sprites/elder_npc.png",
      "frameWidth": 32, "frameHeight": 48, "columns": 10, "rows": 4, "frameCount": 40,
      "rowOrder": ["down", "left", "right", "up"],
      "animFrames": [0, 1, 2, 3], "idleColumns": [4, 5], "talkColumns": [6, 7, 8, 9],
      "anchor": { "x": 0.5, "y": 1 }
    },
    "portrait.rin": {
      "kind": "portrait", "key": "rin", "label": "rin",
      "path": "/assets/portraits/rin.png",
      "frameWidth": 96, "frameHeight": 96, "columns": 1, "rows": 1, "frameCount": 1,
      "anchor": { "x": 0.5, "y": 0.5 }
    },
    "prop.chest_closed": {
      "kind": "prop", "key": "chest_closed", "label": "chest_closed",
      "path": "/assets/sprites/props.png",
      "frameWidth": 32, "frameHeight": 32, "columns": 8, "rows": 2, "frameCount": 1,
      "col": 0, "row": 0, "anchor": { "x": 0.5, "y": 1 }
    },
    "enemy.moss_slime": {
      "kind": "enemy", "key": "moss_slime", "label": "Moss Slime",
      "path": "/assets/sprites/enemies-anim/moss_slime6-actions.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 6, "rows": 4, "frameCount": 24,
      "col": 0, "row": 0, "scale": 1.5, "anchor": { "x": 0.5, "y": 0.5 },
      "frames": [
        { "col": 0, "row": 0 }, { "col": 1, "row": 0 }, { "col": 2, "row": 0 }, { "col": 3, "row": 0 }, { "col": 4, "row": 0 }, { "col": 5, "row": 0 },
        { "col": 0, "row": 1 }, { "col": 1, "row": 1 }, { "col": 2, "row": 1 }, { "col": 3, "row": 1 }, { "col": 4, "row": 1 }, { "col": 5, "row": 1 },
        { "col": 0, "row": 2 }, { "col": 1, "row": 2 }, { "col": 2, "row": 2 }, { "col": 3, "row": 2 }, { "col": 4, "row": 2 }, { "col": 5, "row": 2 },
        { "col": 0, "row": 3 }, { "col": 1, "row": 3 }, { "col": 2, "row": 3 }, { "col": 3, "row": 3 }, { "col": 4, "row": 3 }, { "col": 5, "row": 3 }
      ],
      "idleFrames": [0, 1, 2, 3, 4, 5], "moveFrames": [6, 7, 8, 9, 10, 11],
      "attackFrames": [12, 13, 14, 15, 16, 17], "hurtFrames": [18, 19, 20], "deathFrames": [21, 22, 23]
    },
    "enemy.ember_wisp": {
      "kind": "enemy", "key": "ember_wisp", "label": "Ember Wisp",
      "path": "/assets/sprites/enemies/ember_wisp.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 4, "rows": 1, "frameCount": 4,
      "col": 0, "row": 0, "scale": 1.5,
      "idleFrames": [0, 1], "attackFrames": [0, 1, 2, 3],
      "anchor": { "x": 0.5, "y": 0.5 }
    },
    "enemy.mon-b001-01": {
      "kind": "enemy", "key": "mon-b001-01", "label": "Cloudmite Pup", "tier": "Common",
      "path": "/assets/sprites/enemies-bogey-anim/mon-b001-01.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 6, "rows": 4, "frameCount": 24,
      "col": 0, "row": 0, "scale": 1.5, "anchor": { "x": 0.5, "y": 0.5 },
      "frames": [
        { "col": 0, "row": 0 }, { "col": 1, "row": 0 }, { "col": 2, "row": 0 }, { "col": 3, "row": 0 }, { "col": 4, "row": 0 }, { "col": 5, "row": 0 },
        { "col": 0, "row": 1 }, { "col": 1, "row": 1 }, { "col": 2, "row": 1 }, { "col": 3, "row": 1 }, { "col": 4, "row": 1 }, { "col": 5, "row": 1 },
        { "col": 0, "row": 2 }, { "col": 1, "row": 2 }, { "col": 2, "row": 2 }, { "col": 3, "row": 2 }, { "col": 4, "row": 2 }, { "col": 5, "row": 2 },
        { "col": 0, "row": 3 }, { "col": 1, "row": 3 }, { "col": 2, "row": 3 }, { "col": 3, "row": 3 }, { "col": 4, "row": 3 }, { "col": 5, "row": 3 }
      ],
      "idleFrames": [0, 1, 2, 3, 4, 5], "moveFrames": [6, 7, 8, 9, 10, 11],
      "attackFrames": [12, 13, 14, 15, 16, 17], "hurtFrames": [18, 19, 20], "deathFrames": [21, 22, 23]
    },
    "image.enemies-bogey-01": {
      "kind": "image", "key": "enemies-bogey-01", "label": "Bogey monster sheet 01 (original)",
      "path": "/assets/sprites/enemies-bogey/enemies-bogey-01.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 4, "rows": 2, "frameCount": 8,
      "anchor": { "x": 0.5, "y": 0.5 }
    },
    "ui.title": {
      "kind": "ui", "key": "title", "label": "title",
      "path": "/assets/ui/title.png",
      "frameWidth": 480, "frameHeight": 320, "columns": 1, "rows": 1, "frameCount": 1,
      "anchor": { "x": 0, "y": 0 }
    },
    "bg.battle": {
      "kind": "bg", "key": "battle", "label": "battle",
      "path": "/assets/bg/battle.png",
      "frameWidth": 480, "frameHeight": 320, "columns": 1, "rows": 1, "frameCount": 1,
      "anchor": { "x": 0.5, "y": 0.5 }
    },
    "icons.items": {
      "kind": "icons", "key": "items", "label": "items",
      "path": "/assets/icons/items.png",
      "frameWidth": 32, "frameHeight": 32, "columns": 8, "rows": 4, "frameCount": 32,
      "slots": ["herb", "ether_drop", "revive_ember", "belfry_key", "wanderers_blade", "tide_rod", "stone_maul", "ember_wand",
                "gale_fan", "sunsteel_blade", "cloth_tunic", "travel_cloak", "bulwark_mail", "lucky_koi", "ember_charm", "longbow"],
      "anchor": { "x": 0, "y": 0 }
    },
    "icons.commands": {
      "kind": "icons", "key": "commands", "label": "commands",
      "path": "/assets/icons/commands.png",
      "frameWidth": 32, "frameHeight": 32, "columns": 8, "rows": 1, "frameCount": 8,
      "slots": ["attack", "ability", "item", "tool", "spirit", "summon", "defend", "flee"],
      "anchor": { "x": 0, "y": 0 }
    },
    "ui.battle-frame": {
      "kind": "ui", "key": "battle-frame", "label": "battle-frame",
      "path": "/assets/ui/battle-frame.png",
      "frameWidth": 480, "frameHeight": 320, "columns": 1, "rows": 1, "frameCount": 1,
      "anchor": { "x": 0, "y": 0 }
    }
  }
}
```

### Asset id and fields

Asset ids are `"<kind>.<key>"` (for example `portrait.elder`, `tile` names live inside the tileset).
Data files refer to the **key** only: a character has `"sprite": "rin"`, `"portrait": "rin"`; an enemy
has `"sprite": "moss_slime"`; dialogue has `"portrait": "elder"`.

| Field | Applies to | Meaning |
| --- | --- | --- |
| `kind` | all | `tileset`, `bg`, `sprite`, `portrait`, `prop`, `building`, `icons`, `enemy`, `ui` or `image` |
| `key` | all | Short name used by data files. Must be unique per kind |
| `label` / `name` | all / tileset | Display name in the editor |
| `path` | all | URL path under `/assets/` (file under `public/assets/`) |
| `frameWidth`, `frameHeight` | all | Size of one frame in pixels |
| `columns`, `rows` | all | Frame grid on the sheet |
| `frameCount` | all | Number of frames used. Tilesets, sprites and `icons` must equal `columns × rows`; `bg` and `building` are always 1 |
| `anchor` | all | `{ x, y }` in 0..1: point of the frame placed on the target position |
| `tiles` | tileset | Map of tile name → `{ index, solid }` |
| `slots` | icons | Slot names in grid order. Cell index = position in the list; `col = index % columns`, `row = floor(index / columns)`. Names must be unique, non-empty and have no spaces. Extra cells stay transparent. An empty/missing list is a warning |
| `rowOrder` | sprite | Row directions, all four of down/left/right/up |
| `animFrames` | sprite | Optional walk columns in loop order; when absent, every column is used |
| `idleColumns`, `talkColumns` | sprite | Optional NPC column lists: `idleColumns` loop while standing between steps; `talkColumns` play while that NPC's dialogue is open. Without them, an NPC keeps the old walk-column behaviour |
| `col`, `row` | prop, enemy | Cell inside the shared sheet (for an animated enemy: the first frame cell) |
| `frameCount` | enemy | 1 = one cell (old behaviour); > 1 = that many frames, across a row or `frames.length` |
| `frames` | enemy | Optional list of `{ col, row }` cells in play order; overrides the row layout |
| `idleFrames`, `attackFrames` | enemy | Optional lists of frame indices (`0 … frameCount-1`) looped while idle / played once on attack |
| `moveFrames`, `hurtFrames`, `deathFrames` | enemy | Optional clip lists: `moveFrames` play when the enemy's turn starts, `hurtFrames` on a hit (flash/recoil), `deathFrames` on defeat (collapse/dissolve). Without them, the old idle + attack playback stays |
| `tier` | enemy | Optional display tier string (Bogey pack: Common, Uncommon, Rare, Epic, Legendary, Mythic) |
| `art` | building | Optional `{ x, y, width, height }` pixel rectangle inside the image to draw (used to crop the baked caption line off the three building PNGs). Must be inside `frameWidth` × `frameHeight`. Buildings are one full image (`columns: 1`, `rows: 1`, `frameCount: 1`); `anchor` is the source door point as a fraction of the image |
| `scale` | enemy | Draw multiplier |

### Runtime view

The server (and the tests) derive the runtime manifest from `data/art-manifest.json` with
`buildRuntimeManifest()` in `scripts/lib/art-manifest.mjs`. It produces the shape the game consumes:
`tilesets[key]` (with `tiles`), `sprites[key]` (with `frameWidth`, `frameHeight`, `columns`, `rows`,
`rowOrder`, `animFrames`, `idleColumns`, `talkColumns` and `anchor`; `animFrames` defaults to every
column), `portraits[key]`, `enemies[key]` (with `col`, `row`, `frameCount`, `frames`, `idleFrames`,
`moveFrames`, `attackFrames`, `hurtFrames`, `deathFrames` and `tier` passed through when present),
`ui[key]`, `backgrounds[key]` (`src`, `frameWidth`, `frameHeight`),
`icons[key]` (`src`, cell size, `columns`, `rows`, `frameCount`, `slotNames` and
`slots[name] = { index, col, row }`), `props` with one tile entry per prop (including its own
`src`, `col`, `row`, `frameWidth`, `frameHeight` and `anchor`), and `buildings[key]` (`src`, `label`,
`width`, `height`, `region` = the `art` rect, `scale`, `anchor`). When `data/palette.json` exists the
runtime manifest also carries `palette` (`name`, `outline`, and `colors` with `hex`, `name`, `role`,
`family`). If `data/art-manifest.json` is absent, the server falls back to `data/manifest.json` (the
legacy Stage 1 manifest).

## 11. How to replace or add art

### In the editor (recommended)

1. Start the editor (`npm run editor`, or open `/editor.html` after `npm start`).
2. Open **Assets**. Every image under `public/assets/` is listed with a preview, size, files, manifest
   asset ids, **where it is used** (for example "Hero portrait: Rin", "Tile sheet for town and dungeon"
   or "Bogey enemy sheet: 8 enemy assets") and style badges from `npm run style:check` (off-palette
   share, outline colour, gradient / mixed density / soft-edge flags). The demo lists 155 images:
   40 untouched Navi originals plus 111 Sprite Animator sheets (4 hero 8-frame sheets, 7 NPC
   10-column sheets, 100 enemy action sheets and Moss Slime's alternate battle sheet) and 4
   Reedmere NPC portraits, including the 3 buildings, 96 animated Bogey sheets and their 12
   originals. The top card shows the 32-colour
   **master palette** strip.
3. Use **Upload / replace**:
   - Enter a path under `public/assets/` (for example `portraits/navi_rin.png` or
     `sprites/rin.png`) and choose an image file.
   - **Upload** writes the file to `public/assets/`, adds a new manifest asset (for example
     `portrait.navi_rin` or `sprite.navi_rin`) and immediately checks the manifest.
   - **Replace** on an existing card overwrites the file and keeps the existing asset id and manifest
     entry. If the new pixels have different dimensions, the manifest check reports the exact mismatch
     until you update `frameWidth`/`columns`/`rows` in `data/art-manifest.json`.
   - Uploading onto an existing path with **Upload** also replaces that file; the manifest entry is reused.
4. Run **Sync manifest** if you added a file outside the editor (for example copied a PNG into
   `public/assets/portraits/`). This registers untracked images and reports the check result.
5. Open **Project checks** and confirm the *Art manifest* and *Style check* cards are valid. Style
   errors (missing palette, wrong size/grid, unregistered image) block the check; off-palette colours
   and style flags are warnings until Navi's unified pack lands.

### With the command line

```bash
npm run art:sync     # add untracked images under public/assets to data/art-manifest.json, then check
npm run art:check    # validate data/art-manifest.json against public/assets (exit 0 = no errors)
npm run style:check  # scan every PNG against data/palette.json (exit 0 = no errors; --json for machines)
npm run art:slots    # redraw the flat palette-only placeholders for the 4 new slots
node scripts/art-manifest.mjs --init   # rebuild art-manifest.json from legacy data/manifest.json (Stage 1)
```

`npm run build` is not needed for art-only changes when using the production server: it serves
`/assets/*` from `public/assets/` when the file is not part of the built bundle. A hard refresh (or the
editor's timestamped preview URL) shows the new image.

### Replacing a sheet with the same layout

1. Export the PNG at the exact size and grid of the slot (for example a hero sheet at **128×192**,
   32×48 frames, 4×4; or **256×192** for 8 frames per direction).
2. Keep the row order down, left, right, up (rows 0–3) and the anchor at `{ "x": 0.5, "y": 1 }`.
3. Overwrite `public/assets/sprites/<key>.png` (or upload it in **Assets → Replace**).
4. Run `npm run art:check` and `npm run style:check`. `art:check` should print `0 errors`;
   `style:check` prints `0 errors` (off-palette and style warnings drop as the unified pack lands).
5. Open the game and the editor; the new art appears everywhere the old art was used, because the
   manifest key did not change.

**Changing the frame count of a walk sheet:** the file size and the manifest must agree. For 8
frames per direction, use a 256×192 PNG and set `columns: 8`, `rows: 4`, `frameCount: 32` and
(optionally) `animFrames: [0, 1, 2, 3, 4, 5, 6, 7]` on the sprite asset in `data/art-manifest.json`.
For 16 frames, use 512×192 with `columns: 16`, `frameCount: 64`. `rows` stays 4.

### Replacing the new slots (battle background, icons, battle frame)

1. Keep the exact path and pixel size: `bg/battle.png` 480×320; `icons/items.png` 256×128 with
   **32×32** cells in an 8×4 grid; `icons/commands.png` 256×32 with **32×32** cells in an 8×1 grid;
   `ui/battle-frame.png` 480×320 with a transparent centre.
2. Keep the slot order in section 9 (or the order in `slots` in `data/art-manifest.json`). The game
   looks up icons **by slot name = data id**, not by cell number.
3. Overwrite the files (or upload them in **Assets → Replace**). No code change is needed.
4. If you add a new item/equipment/tool, add its id to `icons.items.slots` in the next free cell.
   If `slots` has more names than the grid has cells, or a name is duplicated or has a space,
   `art:check` fails.
5. Run `npm run art:check` and `npm run style:check`: both should report `0 errors`; with the
   unified pack `style:check` should also report `0 warnings`.

### Adding a new hero or NPC look

1. Make the sheet with `tools/sprite-gen/anim.mjs`: `--kind character --frames 8` gives a 256×192
   8-frame hero sheet; `--kind npc` gives a 320×192 sheet with walk/idle/talk columns. Run
   `node scripts/normalize-outline.mjs <sheet>` so the outline is `#0f1031`, then copy it to
   `public/assets/sprites/<newkey>.png` (for example `<newkey>8.png` or `<newkey>_npc.png`) and put
   the portrait at `public/assets/portraits/<newkey>.png` (96×96). Hand-made sheets with 2–16
   columns × 4 rows of 32×48 also work.
2. Run `npm run art:sync` (or use **Upload** in the editor). This adds `sprite.<newkey>` and/or
   `portrait.<newkey>` to the manifest. Copy the animation fields from the job's `anim.json`
   (`animFrames`, and for NPCs `idleColumns`/`talkColumns`); widen `columns`, `rows` and `frameCount`
   for a wider sheet.
3. In the editor, open **Characters** (or **NPCs**), pick `<newkey>` in the **Sprite key** and
   **Portrait key** lists, and save. The lists come from the manifest, so the new keys appear automatically.

### Adding a new enemy look

1. Draw a 64×64 frame into an empty cell of `sprites/enemies.png`, or upload a new sheet (for
   example `sprites/enemies/<key>.png`).
2. Add an `enemy.<key>` entry to `data/art-manifest.json` with `path`, `columns`, `rows`,
   `frameWidth: 64`, `frameHeight: 64`, `frameCount: 1`, `col`, `row`, `scale` and
   `anchor: { "x": 0.5, "y": 0.5 }`.
3. In the editor, open **Enemies**, press **+ New enemy**, pick the new sprite in the enemy sprite
   picker and press **Save enemy**. The new record is written to `data/enemies.json`; it does not
   add an encounter or story scene on its own.

### Adding an animated (multi-frame) enemy

1. Run the Sprite Animator: `node tools/sprite-gen/anim.mjs --source <still-or-sheet> --kind enemy
   --frames 6 --name <key>` (add `--sheet 4x4` when the source is an existing 4×4 sheet so column 0
   is reused). The `-actions.png` sheet is **384×256**, 6×4 of 64×64, 24 frames with idle, move,
   attack, hurt and death clips. For a single 64×64 cell (like a Bogey monster), use `--sheet 1x1`
   so the source is not downscaled, then run `node scripts/normalize-outline.mjs <sheet>`.
2. Copy the sheet to `public/assets/sprites/enemies-anim/<key>-actions.png` (or
   `sprites/enemies-bogey-anim/<key>.png`) and add the `enemy.<key>` entry from the job's `anim.json`:
   `columns`, `rows`, `frameCount`, `col`/`row`, `frames` (24 cells), `idleFrames`, `moveFrames`,
   `attackFrames`, `hurtFrames` and `deathFrames` (section 8). A hand-made sheet with fewer frames
   only needs `idleFrames`/`attackFrames`; sheets without the new fields keep the old playback.
3. Run `npm run art:check`. A row that does not fit (`col + frameCount > columns`) or a bad `frames` /
   clip list is reported as an error.
4. Select the enemy in the editor **Enemies** page (or set `"sprite": "<key>"` in `data/enemies.json`).
   Idle loops in battle and on map markers; moving, attack, hurt and death play their clips in battle.

### Using a Bogey monster

1. The 96 animated sheets are already in `public/assets/sprites/enemies-bogey-anim/` (the 12
   originals stay in `public/assets/sprites/enemies-bogey/`) and all 96 monsters are registered as
   `enemy.mon-b*` assets (`mon-b001-01` … `mon-b108-18`), each with 24 frames, five clips and a `tier`.
2. In the editor, open **Enemies → + New enemy**. The picker lists all 100 registered enemies; search
   by name, key, tier or sheet (for example `bogey-01`, `Mythic`, `mon-b001-01`) and click a preview.
3. Edit the stats and press **Save enemy** (`data/enemies.json`). Add the new enemy id to an
   encounter in `data/encounters.json` when it should appear in a battle.

## 32-bit art set: what to deliver (for Navi)

Drop-in files for the 32-bit, less blocky set. No engine code change should be needed if these arrive in `public/assets/` with matching manifest sizes.

| Set | Files | Grid / notes |
| --- | --- | --- |
| Overworld tileset | `tilesets/verdant-32.png` (or replace `verdant.png`) | Declare `frameWidth`/`frameHeight` equal to the tile cell (for example 48×48 or 64×64), `columns`, `rows`, `frameCount = columns × rows`; each cell must match `tileSize`; include the same solid flags and water/fire animation tile indices (or a new `tileset.*` entry and update maps), transparent background, no baked captions |
| Buildings | `buildings/inn_bram-32.png`, `elder_hall-32.png`, `shop_tilda-32.png` (or larger replacements) | Any larger single image is fine (`columns: 1`, `rows: 1`); include a door `anchor`; update `art` crop and map building collision tiles if the footprint grows |
| Hero walk sheets | `sprites/rin8-32.png`, `mira8-32.png`, `tobin8-32.png`, `sable8-32.png` | Optional larger cell (for example 48×64 or 64×64), 4 rows (`rowOrder` up/down/left/right), 8 columns; declare `frameWidth`/`frameHeight`/`columns`/`rows`/`frameCount` and `animFrames` in the manifest |
| NPC walk sheets | `sprites/elder_npc-32.png`, `shopkeep_npc-32.png`, `innkeep_npc-32.png`, `hesper_npc-32.png`, `orrin_npc-32.png`, `maud_npc-32.png`, `fen_npc-32.png` | 10 columns × 4 rows, 32×48 cells currently; larger cells allowed if declared; keep walk 0–3, `idleColumns: [4,5]`, `talkColumns: [6,7,8,9]` |
| Portraits | `portraits/*.png` (7 heroes/NPCs + 4 Reedmere NPCs) | Any square size; declare `frameWidth`/`frameHeight` (current 96×96) in the manifest |
| Enemies | `sprites/enemies-anim/*.png`, `sprites/enemies-bogey-anim/*.png` | Keep 6×4, 24 frames (idle 6, move 6, attack 6, hurt 3, death 3); larger cells allowed (current 64×64), declare `frameWidth`/`frameHeight` |
| Props, icons, battle bg, title, UI | `sprites/props.png`, `icons/items.png`, `icons/commands.png`, `bg/battle.png`, `bg/title.png`, `ui/battle-frame.png` | Same frame counts and slot order as today; sizes may grow if the manifest matches. `icons.items` must stay a square-cell grid with the same slot names |

Also deliver either a short note of each image's pixel size and cell grid, or updated manifest entries. Use `styleMode: "32bit"` (or `--mode 32bit`) so `style:check` runs in 32-bit mode; choose the pixel-art scale before drawing so tiles, props, characters and buildings share one density. Current strict check stays the default until the 32-bit set lands.

## 12. Validation rules (`npm run art:check`)

`checkArtManifest()` validates the manifest against the real files in `public/assets/`. Errors make
the check fail; warnings do not.

- `version`, `tileSize` and `assets` must exist; each asset must be an object with a known `kind` and a `key`.
- `kind:key` pairs must be unique (two `portrait.rin` entries are an error).
- `path` must point under `/assets/` with no `..`. The file must exist under `public/assets/`.
- The image must be a readable PNG, GIF, JPEG, WebP or SVG and its real pixel size must equal
  `columns × frameWidth` by `rows × frameHeight`.
- `frameWidth`, `frameHeight`, `columns`, `rows`, `frameCount` must be positive; `tileset`, `sprite`
  and `icons` frames must equal `columns × rows`; an enemy `frameCount` can be `1 … columns × rows`.
- `bg` and `building` assets must be a single image (`columns: 1`, `rows: 1`, `frameCount: 1`). A building `art` rect, when present, must be four integers inside the image. `icons` assets must
  have square cells (`frameWidth === frameHeight`) and a `slots` list of unique, non-empty names
  without spaces, with no more names than grid cells (an empty list is a warning).
- `anchor` must have numeric `x` and `y` between 0 and 1.
- Sprites need **2 to 16 columns** (frames per direction) and **exactly 4 rows**, a `rowOrder` that lists
  `up`, `down`, `left`, `right` once each, and `animFrames`, when present, must be column indices
  inside the sheet.
- Tileset tile indices must be between `0` and `frameCount - 1`; a tileset with no tiles is a warning.
- Prop and enemy `col`/`row` must be inside the sheet grid.
- Enemy frame layouts: with `frames`, the list length must equal `frameCount` and every `{ col, row }`
  cell must be inside the sheet grid; without `frames` and with `frameCount > 1`, `col + frameCount`
  must fit in one row and `row` must be inside the grid. `idleFrames`, `moveFrames`, `attackFrames`,
  `hurtFrames` and `deathFrames`, when present, must be non-empty lists of frame indices between `0`
  and `frameCount - 1`. `tier`, when present, must be a string.
- Sprite `idleColumns` and `talkColumns`, when present, must be non-empty lists of valid columns
  inside the sheet grid.
- In `data/enemies.json`, every enemy `sprite` must be a registered `enemy.<key>` asset (for example
  `moss_slime` or `mon-b001-01`). A map trigger `marker` must also be a registered enemy key.
- **NPC placement (project check, not `art:check`):** every NPC in `npcs.json` must have an entity
  on its home map at its home tile, and home/schedule tiles must be non-solid with a valid facing. A
  blocked tile in front of an NPC is a warning; an out-of-sync entity position is a warning (the
  editor syncs it on save).
- Any image under `public/assets/` that is not referenced by the manifest is reported with a warning:
  run `npm run art:sync` to register it. (`npm run style:check` treats an unregistered image as an
  error.)
- In `data/items.json`, `data/equipment.json` and `data/tools.json`, every id should have a slot in
  `icons.items`; every battle command should have a slot in `icons.commands`. `validateProject`
  reports a missing slot as a warning (the game still works with a flat palette fallback).

The **Project checks** page runs the same check and shows errors with their manifest field path
(for example `assets.sprite.rin.frameWidth: Image is 128x192, expected …`).

### Style check (`npm run style:check`)

`checkStyle({ assetsDir, dataDir })` in `scripts/lib/style-check.mjs` scans every image under
`public/assets/`. Errors fail the check (exit 1); warnings do not. Per image it reports the opaque
pixel count, unique colours, off-palette pixels and share, top off-palette colours, gradient share,
flat/painted 8×8 block shares, semi-transparent share, and the dominant dark edge colour (outline)
plus whether it matches `palette.outline` and whether it is in the palette.

| Rule | Severity | Threshold (`STYLE_THRESHOLDS`) |
| --- | --- | --- |
| Unregistered image | error | Any image under `public/assets/` with no manifest asset |
| Missing / invalid palette | error | `data/palette.json` missing, bad hex, duplicate colour, outline not in palette |
| Wrong size / grid | error | File pixels ≠ `columns × frameWidth` × `rows × frameHeight` |
| Off-palette colours | warning | Any opaque pixel whose exact hex is not in `data/palette.json` |
| Smooth gradients | warning | gradient share > 12% or unique colours / opaque pixels > 0.25 |
| Mixed pixel density | warning | ≥ 10% flat blocks (unique ratio ≤ 0.12) **and** ≥ 10% painted blocks (≥ 0.5) of 8×8 blocks |
| Soft edges | warning | > 2% of pixels have partial alpha |
| Outline colour | warning | ≥ 50% of edge pixels are dark (luminance < 84) and the dominant dark edge hex is **not in `data/palette.json`** (`#0f1031` is preferred; dark palette shades such as `#1b1e4b`, `#2a2f6b`, `#7a3b2e`, `#3f2a1a`, `#1e4638`, `#5d3a7a` pass) |

The CLI prints a per-image table and the errors/warnings; `node scripts/style-check.mjs --json`
prints the full result `{ ok, errors, warnings, images, palette, summary }`. The server exposes the
same result as `styleCheck` (and `palette`) from `GET /api/checks`.

## 13. Fallbacks and safety

- **No hard-coded art in game code.** The renderer, dialogue box, party menu, pause menu and editor
  previews all read paths and frame sizes from the manifest. Replacing a file or editing the manifest
  updates every screen.
- **Navi's unified art pack is the live set.** The 40 untouched Navi PNGs (tileset, original walk
  and monster sheets, portraits, props, buildings, title, battle background, icon sheets, battle
  frame and 12 Bogey originals) stay in `public/assets/`; the 107 Sprite Animator sheets sit next to
  them (4 hero sheets in `sprites/`, 3 NPC sheets in `sprites/`, demo enemy action sheets in
  `sprites/enemies-anim/`, 96 Bogey action sheets in `sprites/enemies-bogey-anim/`). The old
  code-generated placeholder PNGs are kept in `art-fallback/` (18 PNGs + `README.md`), outside the
  served path and not used at runtime. `npm run art:restore-fallback` copies `art-fallback/` over
  `public/assets/` and runs `art:check`; the buildings, animated sheets, Bogey sheets and manifest
  entries stay in place.
  `scripts/generate-assets.mjs` can still redraw the 18 placeholder PNGs and the legacy
  `data/manifest.json` (`npm run assets`); `node scripts/art-manifest.mjs --init` rebuilds the v2
  manifest from the legacy one.
- **Legacy manifest fallback.** If `data/art-manifest.json` is missing or unreadable, the server builds
  the runtime manifest from `data/manifest.json` so the game still runs.
- **Missing image safety.** If a sprite sheet, frame definition or image fails to load, the renderer
  skips that sprite or prop instead of crashing, and the editor previews show "No …" or an empty slot.
  Missing/flat fallbacks: `bg.battle` → flat palette bands; `ui.battle-frame` → flat ink/amber
  border; `icons.items` / `icons.commands` → flat palette colour blocks with an ink border;
  waystone/pause prop → flat Aether Teal diamond; a missing `building.*` is skipped while its wall
  collision still blocks. Never the old placeholder style. Validation reports the missing file so
  you can fix it before play.
- **Unknown keys.** An NPC record with no sprite key uses the default NPC sheet (`shopkeep`) on the map.
  A missing or unknown sprite key draws nothing for that figure instead of crashing; an unknown portrait
  key hides the portrait instead of breaking dialogue. Validation reports unknown keys where it can.

## 14. Buildings, tall tiles and animation limits

### Buildings — `public/assets/buildings/`

- Three single-image building sheets, drawn 1:1 on the Larkspur town map:

| Manifest id | File | Image size | `art` crop rect | Door pixel | Anchor | Drawn size |
| --- | --- | --- | --- | --- | --- | --- |
| `building.shop_tilda` | `buildings/shop_tilda.png` | 320×256 | `x=35 y=6 w=250 h=193` | (167.5, 189) | 0.5234, 0.7383 | 250×193 |
| `building.inn_bram` | `buildings/inn_bram.png` | 320×256 | `x=43 y=6 w=233 h=201` | (163.5, 190) | 0.5109, 0.7422 | 233×201 |
| `building.elder_hall` | `buildings/elder_hall.png` | 384×288 | `x=54 y=6 w=277 h=229` | (200, 198) | 0.5208, 0.6875 | 277×229 |

- The `art` rect crops the baked pink caption line at the bottom of each PNG without editing the
  file. The door pixel in the source art is the anchor: the renderer places it on the bottom centre
  of the door tile, so the door lines up with the tile the player walks into (`Z` still reaches the
  `door` entity there).
- Buildings are `kind: 'building'` map entities (`building: '<key>'`, `x`, `y` on the door tile) in
  `data/maps/town.json`, built by `scripts/seed-demo.mjs`. They are solid (`entityIsSolid`) and
  drawn with `sortY = ey * 32 + 30`, so the player and NPCs walk **in front of** the wall when south
  of the door tile and **behind the roof** on the walkable tiles north of the wall. Wall collision
  is in the map `collision` grid: shop cols 3–9 rows 6–7, inn cols 19–25 rows 6–7, hall cols 10–18
  rows 4–5. The roof tiles behind the walls stay walkable. Doors are about 60–70 px tall against a
  42–46 px character.
- No building is in `art-fallback/`; a missing building image is skipped, and its walls still
  block.

### Tall tiles — 3/4 map drawing

- `TALL_TILE_IDS` in `src/game/renderer.ts`: `tree`, `pine`, `bush`, `rock`, `fence`, `sign_post`,
  `door_wood`, `wall_stone`, `wall_window`, `roof_red`, `roof_slate`, `pillar`, `bell_pillar`,
  `brazier`, `statue`, `stump`, `gate_iron`, `window_stained`, `torch_wall`, `dungeon_wall`.
- Ground tiles (all of the ground layer and non-tall detail/overlay tiles) draw flat in layer
  order. Tall tiles in `detail`/`overlay` draw in the sorted pass with `sortY = y * 32 + 30`,
  next to props, entities, NPCs and party actors. The scan includes a 3-tile margin so a tall tile
  just outside the view still overlaps into it. Result: a tree canopy overlaps the tile below, a
  delver north of a tree or wall is covered by it, and a delver south of it draws in front.
- Walkability follows the visible art: the manifest `solid` flags did not change with the unified
  tileset, and every tall object tile is solid while ground tiles are walkable.

### Animations — playable today

- **Heroes:** `sprite.rin`, `sprite.mira`, `sprite.tobin`, `sprite.sable` use 256×192, 8×4 sheets
  (`animFrames` 0–7). The map draws the leader and follower walking through all 8 frames.
- **NPCs:** `sprite.elder`, `sprite.shopkeep`, `sprite.innkeep` use 320×192, 10×4 sheets: walk cols
  0–3, `idleColumns` [4, 5], `talkColumns` [6, 7, 8, 9]. Idle loops between steps; talk plays while
  that NPC's dialogue is open.
- **Enemies:** all 100 enemies (`moss_slime`, `moss_slime6_battle`, `gloom_bat`,
  `hollow_bellringer` and 96 `mon-b*`) use 384×256, 6×4 action sheets, 24 frames: idle 6, move 6,
  attack 6, hurt 3, death 3. Idle loops (320 ms/frame), move hops in on the enemy's turn, attack
  plays once (90 ms/frame), hurt flashes/recoils on a hit, and death collapses/dissolves before the
  enemy is hidden.
- **Legacy:** sheets with no clip fields keep the old walk/idle/attack playback.

Not played directly:
- **Navi's source GIFs** in `animations/npc/<name>/walk-*.gif`, `idle.gif` and `preview-strip.png`:
  reference art only; the engine plays the PNG idle/talk columns and does not play GIF files.
- **Building art** is one static image; no door-open or smoke frames exist.
- **Map tile water and lamp fire** animation is planned for a separate pass; tiles are static today.

### What still looks off in Navi's files

- 16 of the 147 PNGs (16 of Navi's 40 originals) outline with a dark palette shade (Deep Indigo,
  Midnight Indigo, Brick Shadow, Deep Umber, Deep Teal, Royal Purple) instead of `#0f1031`. All are
  on-palette; `style:check` accepts them. All 107 Sprite Animator sheets were normalized with
  `scripts/normalize-outline.mjs` and outline with `#0f1031`. The list is in
  [STYLE_GUIDE.md](STYLE_GUIDE.md#3-outline-rule).
- The three building PNGs contain a baked pink caption line at the bottom. The game crops it with
  the manifest `art` rect; the raw files still show it (for example in editor thumbnails).
- `icons/items.png` is drawn in Navi's draft icon order with 16 generic icons; two game items use
  stand-in art (`sunsteel_blade` → shield, `cloth_tunic` → tent), and there are no exact icons for
  the stone maul, gale fan or longbow.
- All 147 PNGs have 0 off-palette pixels, hard alpha edges, no gradients and no soft edges; every
  file passes `npm run style:check` with 0 errors and 0 warnings.
