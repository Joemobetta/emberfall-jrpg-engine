# Art Specification — Aurelith Engine / Emberfall

This document tells an artist how to replace, add or check art for **Emberfall: The Sunken Bell**.
All art is plain image files under `public/assets/` and is registered in one file: `data/art-manifest.json`.
Game code never contains an image path or a frame size. Change the manifest and the files, and the game,
the editor and the project checks all use the new art.

The checked-in PNGs are generated pixel art (see `scripts/generate-assets.mjs`). They are the fallback
set and show the correct size, layout and naming for each slot.

![Asset browser](screenshots/editor-assets.jpg)

## 1. Where art lives

| Location | Purpose |
| --- | --- |
| `public/assets/tilesets/` | Map tile sheets |
| `public/assets/sprites/` | Character walk sheets, prop sheet, enemy sheet |
| `public/assets/portraits/` | 96×96 dialogue and menu portraits |
| `public/assets/ui/` | Full-screen UI art (title backdrop) |
| `data/art-manifest.json` | Canonical list of every asset: id, kind, key, path, frame grid, anchor |
| `data/manifest.json` | Legacy Stage 1 runtime manifest. Kept only as a fallback if `art-manifest.json` is missing |
| `scripts/lib/art-manifest.mjs` | Shared library: load, validate, sync, and build the runtime view |
| `scripts/art-manifest.mjs` | Command line tool: `--check`, `--write`, `--init` |

Supported file types: PNG (recommended), GIF, JPEG, WebP and SVG. PNG with an alpha channel is expected
for all sprites, portraits, props, tiles and enemies.

## 2. File summary

There are **18 image files** in the demo, and they provide **35 manifest assets**:

| File | Pixel size | Layout | Manifest assets | Used for |
| --- | --- | --- | --- | --- |
| `tilesets/verdant.png` | 256×192 | 8 cols × 6 rows, 32×32 frames | `tileset.verdant` (48 tiles) | Both maps: Larkspur town and Old Aqueduct |
| `sprites/rin.png` | 128×192 | 4 cols × 4 rows, 32×48 frames | `sprite.rin` | Rin on the map, follower, battle standby |
| `sprites/mira.png` | 128×192 | 4 × 4, 32×48 | `sprite.mira` | Mira |
| `sprites/tobin.png` | 128×192 | 4 × 4, 32×48 | `sprite.tobin` | Tobin |
| `sprites/sable.png` | 128×192 | 4 × 4, 32×48 | `sprite.sable` | Sable |
| `sprites/elder.png` | 128×192 | 4 × 4, 32×48 | `sprite.elder` | Elder Maren (NPC) |
| `sprites/shopkeep.png` | 128×192 | 4 × 4, 32×48 | `sprite.shopkeep` | Tilda (NPC) |
| `sprites/innkeep.png` | 128×192 | 4 × 4, 32×48 | `sprite.innkeep` | Bram (NPC) |
| `sprites/props.png` | 256×64 | 8 cols × 2 rows, 32×32 frames | 16 `prop.*` assets | Chests, doors, gates, torches, switches, crystals, etc. |
| `sprites/enemies.png` | 256×128 | 4 cols × 2 rows, 64×64 frames | 3 `enemy.*` assets | Moss Slime, Gloom Bat, Hollow Bellringer |
| `portraits/rin.png` | 96×96 | Single frame | `portrait.rin` | Rin in dialogue and party menus |
| `portraits/mira.png` | 96×96 | Single frame | `portrait.mira` | Mira |
| `portraits/tobin.png` | 96×96 | Single frame | `portrait.tobin` | Tobin |
| `portraits/sable.png` | 96×96 | Single frame | `portrait.sable` | Sable |
| `portraits/elder.png` | 96×96 | Single frame | `portrait.elder` | Elder Maren |
| `portraits/shopkeep.png` | 96×96 | Single frame | `portrait.shopkeep` | Tilda |
| `portraits/innkeep.png` | 96×96 | Single frame | `portrait.innkeep` | Bram |
| `ui/title.png` | 480×320 | Single frame | `ui.title` | Title screen backdrop (drawn behind the menu) |

All character sprite sheets are identical in layout, so a new hero or NPC sheet can replace an old one
without code changes.

## 3. Style and drawing rules

- **Look:** quiet twilight fantasy. Deep ink outlines, slate and violet shadows, moss green and river
  teal, warm lantern and ember gold accents. Readable silhouettes matter more than fine detail.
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
- Maps refer to tiles by name only. If you add a 6th row or an extra sheet, update `rows`,
  `frameCount` and `tiles` for that tileset in the manifest and run `npm run art:check`.

## 5. Character walk sheets — `sprites/<key>.png`

Seven sheets exist: `rin`, `mira`, `tobin`, `sable`, `elder`, `shopkeep`, `innkeep`.

- Size: **128×192** px. Grid: **4 columns × 4 rows** of **32×48** frames (16 frames).
- Anchor: `{ "x": 0.5, "y": 1 }` (bottom centre of the 32×48 frame sits on the character's foot point).
- Rows follow `rowOrder: ["down", "left", "right", "up"]`:

| Row | Facing | Frame columns |
| --- | --- | --- |
| 0 | `down` (toward the viewer) | 0, 1, 2, 3 |
| 1 | `left` | 0, 1, 2, 3 |
| 2 | `right` | 0, 1, 2, 3 |
| 3 | `up` (away from the viewer) | 0, 1, 2, 3 |

- `animFrames: [0, 1, 2, 3]` are the walk-cycle columns used while moving. Column 1 or 0 is a good
  neutral standing frame; the demo uses frames 0–3 as a four-step walk loop and frame 0 when idle.
- The figure is 32 px wide and up to 48 px tall, so a head or hat may rise above the 32×32 tile while the
  feet sit at the bottom centre. Leave the bottom 2 px transparent so the feet do not clip the shadow.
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
- `arrow` is drawn rotated by the game to the firing direction, with its anchor at the arrow's tile.
- `block` and `gate_closed` are solid map objects; their frames should fill most of the tile so the
  obstacle reads clearly.
- To add a prop, add a transparent 32×32 cell in the sheet (or a new sheet), add a `prop.<key>` entry
  with its `col`/`row` to the manifest, and reference the prop name in map objects if the renderer
  knows it.

## 8. Enemy sheet — `sprites/enemies.png`

- Size: **256×128** px. Grid: **4 columns × 2 rows** of **64×64** frames.
- Anchor: `{ "x": 0.5, "y": 0.5 }` (drawn centred on the battle/scene spot). `scale` is the draw
  multiplier on the 480×320 canvas.
- Three frames are defined; the other five cells are empty transparent placeholders and can hold new
  enemies.

| Enemy key | Col | Row | Scale | Notes |
| --- | --- | --- | --- | --- |
| `moss_slime` | 0 | 0 | 1.5 | 64×64 cell draws at 96×96 |
| `gloom_bat` | 1 | 0 | 1.5 | 64×64 cell draws at 96×96 |
| `hollow_bellringer` | 0 | 1 | 2.1 | Boss; 64×64 cell draws at about 134×134, so keep 8–10 px of clear margin around the figure |

- Leave the outer 4 px of each 64×64 cell transparent; the boss is scaled up and must not clip.
- `enemy.<key>` entries carry `label`, `col`, `row`, `scale`, `frameWidth`/`frameHeight` (64) and
  `frameCount: 1`. Enemies are chosen by key in `data/enemies.json` (`sprite` field).

## 9. UI art — `ui/title.png`

- Size: **480×320** px, single frame, anchor `{ "x": 0, "y": 0 }`.
- Drawn as the full title backdrop behind the logo, menu and save slots. Keep the left/centre darker
  and lower contrast; the menu text is light cream and gold.
- The game also works if this image is missing (the title layer falls back to its CSS background and
  the layer simply shows no image).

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
    "ui.title": {
      "kind": "ui", "key": "title", "label": "title",
      "path": "/assets/ui/title.png",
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
| `kind` | all | `tileset`, `sprite`, `portrait`, `prop`, `enemy`, `ui` or `image` |
| `key` | all | Short name used by data files. Must be unique per kind |
| `label` / `name` | all / tileset | Display name in the editor |
| `path` | all | URL path under `/assets/` (file under `public/assets/`) |
| `frameWidth`, `frameHeight` | all | Size of one frame in pixels |
| `columns`, `rows` | all | Frame grid on the sheet |
| `frameCount` | all | Number of frames used. Tilesets and sprites must equal `columns × rows` |
| `anchor` | all | `{ x, y }` in 0..1: point of the frame placed on the target position |
| `tiles` | tileset | Map of tile name → `{ index, solid }` |
| `rowOrder`, `animFrames` | sprite | Row directions (all four of down/left/right/up) and walk columns |
| `col`, `row` | prop, enemy | Cell inside the shared sheet |
| `scale` | enemy | Draw multiplier |

### Runtime view

The server (and the tests) derive the runtime manifest from `data/art-manifest.json` with
`buildRuntimeManifest()` in `scripts/lib/art-manifest.mjs`. It produces the shape the game consumes:
`tilesets[key]` (with `tiles`), `sprites[key]` (with `frameWidth`, `frameHeight`, `rowOrder`,
`anchor`), `portraits[key]`, `enemies[key]`, `ui[key]`, and `props` with one tile entry per prop
(including its own `src`, `col`, `row`, `frameWidth`, `frameHeight` and `anchor`). If
`data/art-manifest.json` is absent, the server falls back to `data/manifest.json` (the legacy Stage 1
manifest).

## 11. How to replace or add art

### In the editor (recommended)

1. Start the editor (`npm run editor`, or open `/editor.html` after `npm start`).
2. Open **Assets**. Every image under `public/assets/` is listed with a preview, size, files, manifest
   asset ids, and **where it is used** (for example "Hero portrait: Rin" or "Tile sheet for town and dungeon").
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
5. Open **Project checks** and confirm the *Art manifest* card is valid.

### With the command line

```bash
npm run art:sync     # add untracked images under public/assets to data/art-manifest.json, then check
npm run art:check    # validate data/art-manifest.json against public/assets (exit 0 = no errors)
node scripts/art-manifest.mjs --init   # rebuild art-manifest.json from legacy data/manifest.json (Stage 1)
```

`npm run build` is not needed for art-only changes when using the production server: it serves
`/assets/*` from `public/assets/` when the file is not part of the built bundle. A hard refresh (or the
editor's timestamped preview URL) shows the new image.

### Replacing a sheet with the same layout

1. Export the PNG at the exact size in the table (for example a hero sheet at **128×192**, 32×48
   frames, 4×4).
2. Keep the row order down, left, right, up (rows 0–3) and the anchor at `{ "x": 0.5, "y": 1 }`.
3. Overwrite `public/assets/sprites/<key>.png` (or upload it in **Assets → Replace**).
4. Run `npm run art:check`. It should print `0 errors`.
5. Open the game and the editor; the new art appears everywhere the old art was used, because the
   manifest key did not change.

### Adding a new hero or NPC look

1. Add `public/assets/sprites/<newkey>.png` (128×192, 4×4 layout) and/or
   `public/assets/portraits/<newkey>.png` (96×96).
2. Run `npm run art:sync` (or use **Upload** in the editor). This adds `sprite.<newkey>` and/or
   `portrait.<newkey>` to the manifest.
3. In the editor, open **Characters** (or **NPCs**), pick `<newkey>` in the **Sprite key** and
   **Portrait key** lists, and save. The lists come from the manifest, so the new keys appear automatically.

### Adding a new enemy look

1. Draw a 64×64 frame into an empty cell of `sprites/enemies.png` (or upload a new sheet).
2. Add an `enemy.<key>` entry to `data/art-manifest.json` with `path`, `columns`, `rows`,
   `frameWidth: 64`, `frameHeight: 64`, `frameCount: 1`, `col`, `row`, `scale` and
   `anchor: { "x": 0.5, "y": 0.5 }`.
3. Set `"sprite": "<key>"` on the enemy in `data/enemies.json` (or check `data/art-manifest.json` after sync).

## 12. Validation rules (`npm run art:check`)

`checkArtManifest()` validates the manifest against the real files in `public/assets/`. Errors make
the check fail; warnings do not.

- `version`, `tileSize` and `assets` must exist; each asset must be an object with a known `kind` and a `key`.
- `kind:key` pairs must be unique (two `portrait.rin` entries are an error).
- `path` must point under `/assets/` with no `..`. The file must exist under `public/assets/`.
- The image must be a readable PNG, GIF, JPEG, WebP or SVG and its real pixel size must equal
  `columns × frameWidth` by `rows × frameHeight`.
- `frameWidth`, `frameHeight`, `columns`, `rows`, `frameCount` must be positive; `tileset` and `sprite`
  frames must equal `columns × rows`.
- `anchor` must have numeric `x` and `y` between 0 and 1.
- Sprites need a `rowOrder` that lists `up`, `down`, `left`, `right` once each, and `animFrames` must
  be column indices inside the sheet.
- Tileset tile indices must be between `0` and `frameCount - 1`; a tileset with no tiles is a warning.
- Prop and enemy `col`/`row` must be inside the sheet grid.
- Any image under `public/assets/` that is not referenced by the manifest is reported with a warning:
  run `npm run art:sync` to register it.

The **Project checks** page runs the same check and shows errors with their manifest field path
(for example `assets.sprite.rin.frameWidth: Image is 128x192, expected …`).

## 13. Fallbacks and safety

- **No hard-coded art in game code.** The renderer, dialogue box, party menu, pause menu and editor
  previews all read paths and frame sizes from the manifest. Replacing a file or editing the manifest
  updates every screen.
- **Generated art is the fallback set.** `scripts/generate-assets.mjs` writes the 18 PNGs and the legacy
  `data/manifest.json`; `npm run assets` regenerates them from code if you need to restore the original
  look. (`npm run art:init` / `node scripts/art-manifest.mjs --init` rebuilds the v2 manifest from the
  legacy one.)
- **Legacy manifest fallback.** If `data/art-manifest.json` is missing or unreadable, the server builds
  the runtime manifest from `data/manifest.json` so the game still runs.
- **Missing image safety.** If a sprite sheet, frame definition or image fails to load, the renderer
  skips that sprite or prop instead of crashing, and the editor previews show "No …" or an empty slot.
  Validation reports the missing file so you can fix it before play.
- **Unknown keys.** An NPC record with no sprite key uses the default NPC sheet (`shopkeep`) on the map.
  A missing or unknown sprite key draws nothing for that figure instead of crashing; an unknown portrait
  key hides the portrait instead of breaking dialogue. Validation reports unknown keys where it can.
