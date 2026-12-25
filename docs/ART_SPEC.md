# Art Specification — Aurelith Engine / Emberfall

This document tells an artist how to replace, add or check art for **Emberfall: The Sunken Bell**.
All art is plain image files under `public/assets/` and is registered in one file: `data/art-manifest.json`.
Game code never contains an image path or a frame size. Change the manifest and the files, and the game,
the editor and the project checks all use the new art.

The checked-in PNGs under `public/assets/` are **Navi's final unified art pack** plus three
Sprite Animator sheets: 43 PNG files and 142 manifest assets, all on the 32-colour palette. It holds the 3/4 tileset, seven walk sheets,
seven portraits, the prop sheet, three Y-sorted Larkspur buildings (`buildings/`), the title
painting, the battle background, the item and command icon sheets, the battle UI frame, the static
`sprites/enemies.png` sheet (`image.enemies-demo`), the three original animated demo enemy sheets
in `sprites/enemies-anim/`, the new `rin8.png` and `moss_slime6-actions.png` / `-battle.png`
animator sheets, and the 12 Bogey monster sheets under `sprites/enemies-bogey/`. The old
code-generated placeholder set is kept outside the served path in `art-fallback/` (see
[section 13](#13-fallbacks-and-safety)); it is not a runtime fallback.
The style rules, the 32-colour master palette and the slot table are in
**[STYLE_GUIDE.md](STYLE_GUIDE.md)**. Section 14 lists the buildings, the 3/4 map drawing rules and
the animations from `animations/` that the engine cannot play yet.

Screenshots of the game with Navi's unified pack are in `docs/screenshots/navi/` (title, town map,
dialogue, pause menu, item list, waystone save, battle, boss, Old Aqueduct entrance hall and Hall
of Echoes).

![Asset browser](screenshots/editor-assets.jpg)

## 1. Where art lives

| Location | Purpose |
| --- | --- |
| `public/assets/tilesets/` | Map tile sheets |
| `public/assets/sprites/` | Character walk sheets, prop sheet, static `enemies.png` reference |
| `public/assets/sprites/enemies-anim/` | Animated 256×256 sheets for the three demo enemies (`moss_slime`, `gloom_bat`, `hollow_bellringer`) |
| `public/assets/buildings/` | Y-sorted map buildings (`shop_tilda.png`, `inn_bram.png`, `elder_hall.png`) |
| `public/assets/portraits/` | 96×96 dialogue and menu portraits |
| `public/assets/bg/` | Full-stage battle background (`bg.battle`, 480×320) |
| `public/assets/icons/` | Icon grid sheets (`icons.items`, `icons.commands`: 32×32 cells) |
| `public/assets/ui/` | Full-screen UI art (title backdrop, battle UI frame overlay) |
| `data/art-manifest.json` | Canonical list of every asset: id, kind, key, path, frame grid, anchor, icon slots |
| `data/palette.json` | Master palette: 32 hex colours with name, family and role notes, plus the outline colour |
| `data/manifest.json` | Legacy Stage 1 runtime manifest. Kept only as a fallback if `art-manifest.json` is missing |
| `public/assets/sprites/enemies-bogey/` | Bogey monster pack: `enemies-bogey-01.png` … `enemies-bogey-12.png` (8 monsters each, 96 total) |
| `animations/` (art pack source, outside `public/assets/`) | Navi's animation builder and source GIFs/sheets: NPC walk and idle GIFs, 4×4 monster sheets, `build_animations.py` and `README.md`. Only the three monster sheets are copied into `public/assets/sprites/enemies-anim/`; see section 14 for what is not wired |
| `art-fallback/` | The old generated placeholder PNGs (18 files), outside `public/assets/` so the server never serves them. Restore with `npm run art:restore-fallback` |
| `src/engine/animation.ts` | Pure frame selection for walk cycles and enemy idle/attack playback |
| `scripts/lib/art-manifest.mjs` | Shared library: load, validate, sync, and build the runtime view |
| `scripts/art-manifest.mjs` | Command line tool: `--check`, `--write`, `--init` |
| `scripts/style-check.mjs` + `scripts/lib/style-check.mjs` | `npm run style:check`: scans every PNG against the palette (off-palette, gradients, mixed density, soft edges, outline, unregistered images) |
| `scripts/lib/palette.mjs`, `scripts/lib/png.mjs` | Palette load/validate helpers and a dependency-free PNG decoder/encoder |
| `scripts/generate-slot-placeholders.mjs` | `npm run art:slots`: legacy command that redraws the old flat palette-only slot placeholders (not used for the unified pack) |
| `scripts/restore-art-fallback.mjs` | `npm run art:restore-fallback`: copies `art-fallback/` over `public/assets/`, then checks the manifest |

Supported file types: PNG (recommended), GIF, JPEG, WebP and SVG. PNG with an alpha channel is expected
for all sprites, portraits, props, tiles and enemies.

## 2. File summary

There are **43 image files** in the demo, and they provide **142 manifest assets**
(1 tileset asset with 48 tiles, 1 battle background, 7 walk sheets, 7 portraits, 16 props,
3 buildings, 2 icon sheets, 100 enemies — 4 animated demo enemy sheets + 96 Bogey — 3 static
reference images and 2 UI images):

| File | Pixel size | Layout | Manifest assets | Used for |
| --- | --- | --- | --- | --- |
| `tilesets/verdant.png` | 256×192 | 8 cols × 6 rows, 32×32 frames | `tileset.verdant` (48 tiles) | Both maps: Larkspur town and Old Aqueduct |
| `sprites/rin8.png` | 256×192 | 8 cols × 4 rows, 32×48 frames | `sprite.rin` | Rin on the map, follower, duels: 8-frame walk from the Sprite Animator |
| `sprites/rin.png` | 128×192 | 4 cols × 4 rows, 32×48 frames | `image.rin-original` | Navi's original 4-frame Rin sheet, kept on disk and in the manifest |
| `sprites/mira.png` | 128×192 | 4 × 4, 32×48 | `sprite.mira` | Mira |
| `sprites/tobin.png` | 128×192 | 4 × 4, 32×48 | `sprite.tobin` | Tobin |
| `sprites/sable.png` | 128×192 | 4 × 4, 32×48 | `sprite.sable` | Sable |
| `sprites/elder.png` | 128×192 | 4 × 4, 32×48 | `sprite.elder` | Elder Maren (NPC) |
| `sprites/shopkeep.png` | 128×192 | 4 × 4, 32×48 | `sprite.shopkeep` | Tilda (NPC) |
| `sprites/innkeep.png` | 128×192 | 4 × 4, 32×48 | `sprite.innkeep` | Bram (NPC) |
| `sprites/props.png` | 256×64 | 8 cols × 2 rows, 32×32 frames | 16 `prop.*` assets | Chests, doors, gates, torches, switches, crystals, etc. |
| `sprites/enemies.png` | 256×128 | 4 cols × 2 rows, 64×64 frames | `image.enemies-demo` | Static reference sheet of Moss Slime, Gloom Bat and Hollow Bellringer (not used as an enemy sprite) |
| `sprites/enemies-anim/moss_slime6-actions.png` | 384×256 | 6 cols × 4 rows, 64×64 frames | `enemy.moss_slime` (24 frames) | Moss Slime from the Sprite Animator: idle, move, attack, hurt and death |
| `sprites/enemies-anim/moss_slime6-battle.png` | 384×128 | 6 cols × 2 rows, 64×64 frames | `enemy.moss_slime6_battle` (12 frames) | Alternate Moss Slime battle sheet: idle + attack |
| `sprites/enemies-anim/moss_slime.png`, `gloom_bat.png`, `hollow_bellringer.png` | 256×256 each | 4 cols × 4 rows, 64×64 frames | `image.moss-slime-original` (Moss Slime), `enemy.gloom_bat`, `enemy.hollow_bellringer` (8 frames each) | Navi's original sheets: Moss Slime kept as reference; Gloom Bat and Hollow Bellringer still animate with idle row 0 and attack row 2 |
| `buildings/shop_tilda.png` | 320×256 | Single frame | `building.shop_tilda` | Copper Kettle shop, drawn 1:1, art crop 250×193 |
| `buildings/inn_bram.png` | 320×256 | Single frame | `building.inn_bram` | Wayfarer's Rest inn, drawn 1:1, art crop 233×201 |
| `buildings/elder_hall.png` | 384×288 | Single frame | `building.elder_hall` | Council Hall, drawn 1:1, art crop 277×229 |
| `sprites/enemies-bogey/enemies-bogey-01.png` … `-12.png` | 256×128 each | 4 cols × 2 rows, 64×64 frames | 8 `enemy.mon-b*` assets each (96 total) | Bogey monster pack; selectable enemy looks in the editor |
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

All seven character sprite sheets use the same 4 × 4 layout, so a new hero or NPC sheet can replace
an old one without code changes. The engine reads the frame count from the manifest, so a sheet with
more columns (for example 8 frames per direction) also works without code changes (section 5).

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

Seven sheets exist: `rin`, `mira`, `tobin`, `sable`, `elder`, `shopkeep`, `innkeep`. Navi's pack
draws each one at 128×192 with 4 columns × 4 rows. The engine reads the column count from the
manifest instead of assuming 4, so a sheet can have **2 to 16 frames per direction**.

- Frame size: **32×48** px. Grid: **`columns` columns × 4 rows**, where `columns` is the number of
  walk frames per direction (2–16). Sheet size = `columns × 32` wide by `4 × 48 = 192` tall:
  - 4 frames per direction → **128×192** (the demo sheets in Navi's pack)
  - 8 frames per direction → **256×192**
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
  empty, every column `0 … columns-1` is used (columns 0–3 on a 4-frame sheet, columns 0–7 on an
  8-frame sheet). Idle uses the first walk column (column 0), so column 0 should be a neutral
  standing frame.
- Walk speed: one full walk cycle takes **320 ms** (`WALK_CYCLE_MS`) whatever the frame count, so a
  2-, 4-, 8- and 16-frame sheet all play a smooth loop at the same pace. Each frame is shown for
  `320 / frameCount` ms (80 ms at 4 frames, 40 ms at 8 frames, 20 ms at 16 frames). Frame selection
  lives in `walkColumns()` and `walkFrameColumn()` in `src/engine/animation.ts`; the renderer's
  `characterFrame()` picks the row for the facing direction.
- The figure is 32 px wide and up to 48 px tall, so a head or hat may rise above the 32×32 tile while the
  feet sit at the bottom centre. Leave the bottom 2 px of each frame transparent so the feet do not
  clip the shadow.
- Characters are drawn in draw order by their foot row, so all four directions must show the whole body.
- Who uses each sheet in the demo: `rin`, `mira`, `tobin`, `sable` (party heroes); `elder` (Elder Maren);
  `shopkeep` (Tilda, and the fallback for any NPC without a valid sprite); `innkeep` (Bram).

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

The demo enemies use Navi's 4×4 animation sheets from the pack's `animations/monsters/`
folder, copied to `public/assets/sprites/enemies-anim/`. Moss Slime now uses a Sprite Animator
sheet instead (its original Navi sheet stays on disk as `image.moss-slime-original`):

- **Moss Slime** (`enemy.moss_slime`, `moss_slime6-actions.png`, **384×256**, **6 columns × 4 rows**
  of 64×64): `frames` lists all 24 cells; `idleFrames: [0..5]` (row 0), `moveFrames: [6..11]`
  (row 1), `attackFrames: [12..17]` (row 2), `hurtFrames: [18, 19, 20]` and
  `deathFrames: [21, 22, 23]` (row 3). The battle UI plays all five clips: idle loop, move hop
  on its turn, attack once, hurt flash on a hit, death collapse/dissolve on falling. The alternate
  `moss_slime6-battle.png` (**384×128**, **6×2**) is registered as `enemy.moss_slime6_battle` with
  `frameCount: 12`, `frames` = 12 cells, `idleFrames: [0..5]` and `attackFrames: [6..11]`.
- **Gloom Bat / Hollow Bellringer** (`enemy.gloom_bat`, `enemy.hollow_bellringer`, **256×256**,
  **4 columns × 4 rows**): Navi's original sheets. The manifest registers 8 frames each: `frames` =
  row 0 cells 0–3 then row 2 cells 0–3; `idleFrames: [0, 1, 2, 3]`, `attackFrames: [4, 5, 6, 7]`.
  They still play idle and attack only; move row 1 and hurt/death row 3 stay unused (section 14).

| Enemy key | Sheet | Frames | Scale | Notes |
| --- | --- | --- | --- | --- |
| `moss_slime` | `sprites/enemies-anim/moss_slime6-actions.png` | 24 (5 clips) | 1.5 | 64×64 cell draws at 96×96; idle/move/attack/hurt/death |
| `moss_slime6_battle` | `sprites/enemies-anim/moss_slime6-battle.png` | 12 (2 clips) | 1.5 | Alternate battle sheet: idle + attack |
| `gloom_bat` | `sprites/enemies-anim/gloom_bat.png` | 8 | 1.5 | 64×64 cell draws at 96×96 |
| `hollow_bellringer` | `sprites/enemies-anim/hollow_bellringer.png` | 8 | 2.1 | Boss; 64×64 cell draws at about 134×134 |

`sprites/enemies.png` (**256×128**, 4 columns × 2 rows of 64×64, the old 3-cell demo sheet) stays on
disk and is registered as `image.enemies-demo`. No enemy sprite points at it any more.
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

- **Idle loop:** while the enemy waits or is on the map as a trigger marker, its frames loop in
  order, one frame each **320 ms** (`ENEMY_IDLE_FRAME_MS`).
- **Attack:** when the enemy attacks in battle, its frames play once in order, one frame each
  **90 ms** (`ENEMY_ATTACK_FRAME_MS`), then the sprite returns to the idle loop. `BattleEvent.source`
  marks the enemy that attacked; `BattleUI` passes `{ uid, start }` to the renderer as `enemyAttack`.
- `idleFrames` and `attackFrames` are optional lists of frame **indices** into the enemy's frame list
  (`0 … frameCount-1`). Example: a 4-frame enemy with `"idleFrames": [0, 1]` and
  `"attackFrames": [0, 1, 2, 3]` loops frames 0–1 while idle and plays all four frames when it
  attacks. When omitted, every frame is used for both idle and attack.
- `frameCount: 1` with no `frames` behaves exactly as before: the one `col`/`row` cell is drawn in
  idle and during its attack.
- `enemyFrameCells()`, `enemyFrameAt()` and `enemyFrameRect()` in `src/engine/animation.ts` return the
  cell and source rectangle for a time value (`timeMs`) and optional attack start time; the battle
  renderer and the map marker renderer both use them.

### Bogey monster pack — `sprites/enemies-bogey/enemies-bogey-01..12.png`

- **12 sheets**, each **256×128** = 4 columns × 2 rows of 64×64, 8 monsters per sheet = **96 monsters**.
- Put the sheets in `public/assets/sprites/enemies-bogey/`. All 96 are registered as `enemy.mon-b*`
  in `data/art-manifest.json` with `frameCount: 1`, `col`, `row`, `scale: 1.5`, anchor `0.5/0.5` and a
  `tier`: Common (29), Uncommon (24), Rare (19), Epic (14), Legendary (5), Mythic (5).
- Keys and names come from the pack's draft manifest (for example `mon-b001-01` = Cloudmite Pup on
  `enemies-bogey-01.png` cell 0,0). The numbering has gaps: 96 monsters use keys in the range
  `mon-b001-01` … `mon-b108-18`.
- The 96 monsters are **not** added to the demo story: `data/enemies.json` still holds only the three
  demo enemies. The editor **Enemies** page lists every registered enemy (3 demo + 96 Bogey) in its
  enemy sprite picker with a preview, search and tier filter; add a new enemy record there to use a
  Bogey monster in an encounter.
- The Bogey cells are fully used and the figures reach the bottom row of each 64×64 cell (they have
  almost no bottom margin). Some draft names are very long; the picker wraps them.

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
      "path": "/assets/sprites/rin.png",
      "frameWidth": 32, "frameHeight": 48, "columns": 4, "rows": 4, "frameCount": 16,
      "rowOrder": ["down", "left", "right", "up"],
      "animFrames": [0, 1, 2, 3],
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
      "path": "/assets/sprites/enemies.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 4, "rows": 2, "frameCount": 1,
      "col": 0, "row": 0, "scale": 1.5, "anchor": { "x": 0.5, "y": 0.5 }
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
      "path": "/assets/sprites/enemies-bogey/enemies-bogey-01.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 4, "rows": 2, "frameCount": 1,
      "col": 0, "row": 0, "scale": 1.5, "anchor": { "x": 0.5, "y": 0.5 }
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
| `col`, `row` | prop, enemy | Cell inside the shared sheet (for an animated enemy: the first frame cell) |
| `frameCount` | enemy | 1 = one cell (old behaviour); > 1 = that many frames, across a row or `frames.length` |
| `frames` | enemy | Optional list of `{ col, row }` cells in play order; overrides the row layout |
| `idleFrames`, `attackFrames` | enemy | Optional lists of frame indices (`0 … frameCount-1`) looped while idle / played once on attack |
| `tier` | enemy | Optional display tier string (Bogey pack: Common, Uncommon, Rare, Epic, Legendary, Mythic) |
| `art` | building | Optional `{ x, y, width, height }` pixel rectangle inside the image to draw (used to crop the baked caption line off the three building PNGs). Must be inside `frameWidth` × `frameHeight`. Buildings are one full image (`columns: 1`, `rows: 1`, `frameCount: 1`); `anchor` is the source door point as a fraction of the image |
| `scale` | enemy | Draw multiplier |

### Runtime view

The server (and the tests) derive the runtime manifest from `data/art-manifest.json` with
`buildRuntimeManifest()` in `scripts/lib/art-manifest.mjs`. It produces the shape the game consumes:
`tilesets[key]` (with `tiles`), `sprites[key]` (with `frameWidth`, `frameHeight`, `columns`, `rows`,
`rowOrder`, `animFrames` and `anchor`; `animFrames` defaults to every column), `portraits[key]`,
`enemies[key]` (with `col`, `row`, `frameCount`, `frames`, `idleFrames`, `attackFrames` and `tier`
passed through when present), `ui[key]`, `backgrounds[key]` (`src`, `frameWidth`, `frameHeight`),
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
   share, outline colour, gradient / mixed density / soft-edge flags). The demo lists 43 images,
   including the 3 buildings, the 3 animated demo enemy sheets and the 12 Bogey sheets. The top card shows the 32-colour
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

1. Add `public/assets/sprites/<newkey>.png` (2–16 columns × 4 rows, 32×48 frames; 128×192 for 4
   frames per direction, 256×192 for 8) and/or `public/assets/portraits/<newkey>.png` (96×96).
2. Run `npm run art:sync` (or use **Upload** in the editor). This adds `sprite.<newkey>` and/or
   `portrait.<newkey>` to the manifest. Check `columns`, `rows` and `frameCount` for a wider sheet.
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

1. Export the frames on one sheet with 64×64 cells, for example **256×64** (4 columns × 1 row) for a
   4-frame enemy, or **256×128** (4 × 2) with `frames` if the frames sit in different rows.
2. Add the `enemy.<key>` entry with `columns`, `rows`, `frameCount` (for example 4) and either
   `col`/`row` at the first cell of the row or a `frames` list. Add `idleFrames`/`attackFrames` if the
   idle and attack should use different frames (section 8).
3. Run `npm run art:check`. A row that does not fit (`col + frameCount > columns`) or a bad
   `frames` / `idleFrames` / `attackFrames` list is reported as an error.
4. Select the enemy in the editor **Enemies** page (or set `"sprite": "<key>"` in `data/enemies.json`).
   The idle loop plays in battle and on map markers; the attack frames play once when the enemy attacks.

### Using a Bogey monster

1. The 12 sheets are already in `public/assets/sprites/enemies-bogey/` and all 96 monsters are
   registered as `enemy.mon-b*` assets (`mon-b001-01` … `mon-b108-18`), each with a `tier`.
2. In the editor, open **Enemies → + New enemy**. The picker lists all 100 registered enemies; search
   by name, key, tier or sheet (for example `bogey-01`, `Mythic`, `mon-b001-01`) and click a preview.
3. Edit the stats and press **Save enemy** (`data/enemies.json`). Add the new enemy id to an
   encounter in `data/encounters.json` when it should appear in a battle.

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
  must fit in one row and `row` must be inside the grid. `idleFrames` and `attackFrames`, when
  present, must be non-empty lists of frame indices between `0` and `frameCount - 1`. `tier`, when
  present, must be a string.
- In `data/enemies.json`, every enemy `sprite` must be a registered `enemy.<key>` asset (for example
  `moss_slime` or `mon-b001-01`). A map trigger `marker` must also be a registered enemy key.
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
- **Navi's unified art pack is the live set.** It replaced every file in `public/assets/` and added
  the three buildings (`buildings/`), the animated demo enemy sheets (`sprites/enemies-anim/`, including the new `rin8.png` and `moss_slime6-*.png` animator sheets),
  the finished `bg/battle.png`, `icons/items.png`, `icons/commands.png` and `ui/battle-frame.png`,
  and the 12 palette-matched Bogey sheets. The old code-generated placeholder PNGs are kept in
  `art-fallback/` (18 PNGs + `README.md`), outside the served path and not used at runtime.
  `npm run art:restore-fallback` copies `art-fallback/` over `public/assets/` and runs `art:check`;
  the buildings, animated enemy sheets, Bogey sheets and manifest entries stay in place.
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

### Animations in `animations/` — playable and not playable yet

Playable today (wired in `data/art-manifest.json`):
- `moss_slime`, `gloom_bat`, `hollow_bellringer`: 4×4 256×256 sheets, `frameCount: 8`,
  `frames` = row 0 + row 2, `idleFrames: [0, 1, 2, 3]`, `attackFrames: [4, 5, 6, 7]`.
  Idle loops every 320 ms; an attack plays row 2 once every 90 ms, then returns to idle.

Not playable yet (left out on purpose, not forced):
- **Enemy move row (row 1)** of the 4×4 monster sheets: the engine never moves enemy sprites.
- **Enemy hurt/death row (row 3)**: the engine has no hurt flash or death animation state; fallen
  enemies are drawn with the normal battle card state.
- **NPC walk and idle GIFs** (`animations/npc/<name>/walk-*.gif`, `idle.gif`, `preview-strip.png`):
  the engine draws walk frames from the 4×4 PNG sheets and has no separate idle animation; it does
  not play GIF files.
- **Bogey animation sheets** (96 individual sheets in the pack): not copied or registered; Bogey
  monsters stay static single-cell sprites from `enemies-bogey-01..12.png`.
- **Building art** is one static image; no door-open or smoke animation frames exist.

### What still looks off in Navi's files

- 19 of 43 PNGs (16 of Navi's 40, plus the three Sprite Animator sheets) outline with a dark
  palette shade (Deep Indigo, Midnight Indigo, Brick Shadow, Deep Umber, Deep Teal, Royal Purple)
  instead of `#0f1031`. All are on-palette; `style:check` accepts them. The list is in [STYLE_GUIDE.md](STYLE_GUIDE.md#3-outline-rule).
- The three building PNGs contain a baked pink caption line at the bottom. The game crops it with
  the manifest `art` rect; the raw files still show it (for example in editor thumbnails).
- `icons/items.png` is drawn in Navi's draft icon order with 16 generic icons; two game items use
  stand-in art (`sunsteel_blade` → shield, `cloth_tunic` → tent), and there are no exact icons for
  the stone maul, gale fan or longbow.
- All 43 PNGs have 0 off-palette pixels, hard alpha edges, no gradients and no soft edges; the
  Bogey sheets and every other file pass `npm run style:check` with 0 errors and 0 warnings.
