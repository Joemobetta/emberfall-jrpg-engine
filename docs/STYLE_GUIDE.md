# Emberfall Style Guide — One Art Set

This is the page for **Navi** (art) and **Joseph** (direction). It defines the one style every
Emberfall screen uses: the palette, the outline rule, light and shading, pixel scale, character
proportions and the exact slot table for the new pieces.

Related pages:

- [ART_SPEC.md](ART_SPEC.md) — every existing art slot, file size, grid and manifest field.
- [DATA_FORMATS.md](DATA_FORMATS.md) — `data/palette.json`, `data/art-manifest.json`, validation.
- [screenshots/navi/](screenshots/navi/) — current game screens with the wired slots.

> **Status (25 Dec 2026):** this style is the **target** for Navi's unified pack. The live sheets
> are Navi's current painted set plus Bogey's pixel-art monsters, so they do not match each other
> yet. `npm run style:check` reports the gap: 0 errors and 85 warnings, almost all "off-palette"
> and "smooth shading" on the existing sheets. The four new slot files are flat palette-only
> placeholders that Navi replaces with finished art — no code change is needed when they land.

---

## 1. The one rule

Everything the player sees on the map, in dialogue, in menus, in battle, in the editor previews
and in the new icon/background/frame slots uses **one look**:

- pixel art at native 480×320 scale, drawn 1:1 with hard edges;
- colours **only** from the 32-colour master palette in [`data/palette.json`](../data/palette.json);
- one outline colour: **`#0f1031` Abyss Ink**;
- light from the **top-left**, flat stepped shading (no smooth gradients, no soft brushes, no
  anti-aliased or semi-transparent edges on art);
- readable silhouettes first. Detail is optional; a clear shape at 32 px is not.

If a drawing needs a colour that is not in the palette, do not add a near-match pixel. Either use the
closest palette colour or propose a palette change to Joseph (section 2).

---

## 2. Master palette — `data/palette.json`

The palette was extracted from the art the engine actually draws today: 32-colour k-means over
**128,847 opaque pixels** from `tilesets/verdant.png` and the seven walk sheets (`rin`, `mira`,
`tobin`, `sable`, `elder`, `shopkeep`, `innkeep`). Those pixels contain 104,361 distinct colours,
so the palette is the set of cluster centres, not a hand-picked list. `outline` is `#0f1031`.

The same file is served to the game (`manifest.palette`): every colour the engine draws in code
(shadows, glows, the flat fallbacks, the battle frame fallback) resolves through it. The editor
**Assets** page shows the strip and the per-image off-palette share.

### 2.1 Colour table

| # | Hex | Name | Family | Use it for |
| --- | --- | --- | --- | --- |
| 1 | `#0f1031` | Abyss Ink | ink | **Outline colour** for every sprite, prop, icon and enemy; deepest shadow; map void |
| 2 | `#231d4b` | Deep Indigo | ink | Night sky, dungeon shadow, darkest cloth, battle backdrop base |
| 3 | `#3d1c2f` | Aubergine | ink | Deep warm shadow under roofs, wood and hair |
| 4 | `#613749` | Dusky Plum | ink | Soft shadow on skin and mauve cloth, distant stone |
| 5 | `#5e2f25` | Dark Bark | earth | Wood shadow, soil, dark leather and hair |
| 6 | `#7e442c` | Burnt Umber | earth | Leather midtone, tree trunks, wood midtone |
| 7 | `#a06733` | Amber Umber | earth | Wood and leather highlights, brass, warm skin shadow, frame accent |
| 8 | `#b48468` | Rosy Tan | earth | Skin midtone, clay, light wood |
| 9 | `#f4cc98` | Warm Cream | light | Skin light, parchment, lamp glow, highlight |
| 10 | `#fdf6fa` | Moon White | light | Brightest highlight, flowers, pale accents |
| 11 | `#b1bdde` | Pale Periwinkle | light | Sky light, ice, metal glint, cool highlight |
| 12 | `#313758` | Slate Blue | stone | Stone shadow, dark building walls, cloth shadow |
| 13 | `#49546a` | Steel Blue-Grey | stone | Stone and metal midtone, dungeon floor |
| 14 | `#6f6e88` | Dusty Violet-Grey | stone | Stone and metal light, cloth shadow |
| 15 | `#9f96ac` | Lilac Mist | stone | Stone and metal highlight, smoke, soft shadow tint |
| 16 | `#1d5977` | Deep River Teal | water | Water shadow, deep river, cool cloth shadow |
| 17 | `#2d7686` | River Teal | water | Water midtone, teal cloth and roof accents |
| 18 | `#509ae1` | Aether Blue | water | Water and ice highlight, crystal and magic glow |
| 19 | `#203839` | Deep Teal | water | Deep water shadow, dense forest shadow, dark teal cloth |
| 20 | `#36572e` | Pine Green | green | Tree and grass shadow, deep foliage |
| 21 | `#4b6d2e` | Leaf Green | green | Grass and foliage midtone, moss |
| 22 | `#787a4d` | Moss Olive | green | Dry grass, moss highlight, khaki cloth |
| 23 | `#3c2d79` | Twilight Violet | violet | Robes, night magic, stained glass shadow |
| 24 | `#633a7c` | Royal Purple | violet | Robes, stained glass, purple metal shadow |
| 25 | `#6340bb` | Arcane Violet | violet | Magic glow, crystals, arcane accents, frame corners |
| 26 | `#934880` | Orchid Plum | violet | Fabric accents, flowers, rose-violet shadow |
| 27 | `#ea73f5` | Fey Magenta | magic | Rare magic glow, bright flowers, crystal sparkle |
| 28 | `#e5619b` | Rose Pink | warm | Flowers, blush, ribbons, bright warm accent |
| 29 | `#ed9e6e` | Peach Light | warm | Skin highlight, firelight, bright copper |
| 30 | `#6f0e20` | Dried Blood | red | Deep red shadow, dark brick, roof shadow |
| 31 | `#964342` | Brick Red | red | Roofs, banners, brick walls, rust |
| 32 | `#c85b42` | Terracotta | red | Roof and brick light, copper, warm skin shadow |

> The source of truth is `data/palette.json`; the table above lists the same 32 colours grouped by
> family. Every row in the file has `hex`, `name`, `family`, `role`.

### 2.2 Palette rules

- Use the exact hex values. No new shades between palette entries, no colour-picked anti-aliasing.
- One surface = **2–4 palette steps**: base, one shadow step, one highlight step (more only on
  large focal pieces such as a portrait face or the boss).
- Do not use pure black (`#000000`) or pure white (`#ffffff`): use Abyss Ink and Moon White.
- Alpha: sprites, portraits, props, tiles and icons are either fully opaque or fully transparent
  (`alpha = 0`). Use hard cut-out edges, not soft feathering. Semi-transparent pixels are only for
  engine-drawn effects, never painted into art files.
- Changing the palette: edit `data/palette.json` (add/change a colour + its `name` and `role`), run
  `npm run style:check`, then update this table. The engine picks the new values up with no code
  change.

---

## 3. Outline rule

- **Colour:** `#0f1031` (Abyss Ink) only. No pure black, no brown or coloured outlines, no
  different outline colours per character.
- **Where:** a clean **1 px** outline around the outer silhouette of every walk frame, portrait
  figure, prop, enemy and icon glyph, and on the border of the icon plate. Use the same ink for
  the strongest internal separations (arm against torso, weapon against hand, hat against hair).
- **No double outlines:** do not outline the outline or draw a 2 px rim except where two shapes
  meet and need separation at 32 px.
- **Tiles and full-bleed backgrounds** (`tilesets/verdant.png`, `bg.battle`, `ui.battle-frame`,
  `ui.title`) have **no outline around the image edge**; they use ink inside the picture for
  shapes (roof edges, pillars, floor seams) and for the frame border.
- **Shadows** graduate down to Abyss Ink, never to black.
- Current mismatch: Navi's sheets use dark edges around `#0e0036`–`#5b3043` and Bogey's sheets use
  `#0a0a0c`. Both are close to ink, but only `#0f1031` passes the check.
  `style:check` reports the dominant dark edge colour per image and warns when it is not the
  palette outline.

---

## 4. Light direction and shading depth

- **Light comes from the top-left** (about 10–11 o'clock, slightly in front of the figure). The
  top-left of every form is lit; the bottom-right is in shadow. The same direction applies on
  the map, in battle, on the title backdrop and on icons, so all pieces sit together.
- **Cast shadows** are never painted into walk sheets or enemy cells. The renderer draws an
  elliptical shadow in palette ink at the foot point. Paint only the *form* shadow (the lower-right
  side of the body or object).
- **Shading depth (target):** flat stepped shading.
  - Walk frames and props: **2–3 steps** per material (shadow, base, optional highlight).
  - Portraits: **3–4 steps** (add one deep shadow and one highlight on the face and hair).
  - Enemies: **2–4 steps**; bosses may use 4 plus one glow accent (Arcane Violet, Aether Blue or
    Terracotta).
  - Icons: **2 steps** on the plate/glyph, plus the ink outline. They are read at 24–32 px.
  - Tiles: 2–3 steps per material; ground tiles must tile seamlessly.
- **Highlights:** small and sharp — a short 1–2 px stroke on the top-left edge, not an airbrushed
  sheen. Warm sources use Warm Cream or Peach Light; cool/metal sources use Pale Periwinkle or
  Aether Blue.
- **No smooth gradients**, no soft airbrush, no photo blur, no soft drop shadow, no dithering
  ramps. Colours change in steps, not in a continuous ramp.
- Current mismatch: the painted sheets use smooth shading and thousands of colours (48–85%
  "gradient" pixels). The unified pack should replace that with the palette steps above.

---

## 5. Pixel scale

| Thing | Canvas / file scale |
| --- | --- |
| Game canvas | 480×320 (3:2). Everything is drawn 1:1 and the stage scales it with nearest-neighbour |
| Tile | 32×32 px |
| Walk sheet cell | 32×48 px (sheet 128×192 = 4 columns × 4 rows) |
| Portrait | 96×96 px |
| Prop cell | 32×32 px (sheet 256×64 = 8 × 2) |
| Enemy cell | 64×64 px; drawn at `scale: 1.5` (96×96) or boss `scale: 2.1` (≈134×134) |
| Item / command icon cell | **32×32 px**; drawn in the HUD/menus by slicing the sheet (no scaling of the artwork) |
| Battle background | **480×320 px** full stage, drawn 1:1 behind the battle |
| Battle UI frame | **480×320 px** full-stage overlay, drawn 1:1 with a transparent centre |

One art pixel is one canvas pixel. Do not draw at 2× and shrink. Keep pixel edges aligned to the
32 px grid on tiles and props. The renderer never smooths images (`image-rendering: pixelated` /
`imageSmoothingEnabled = false`).

---

## 6. Character and object proportions

Measured from the current sheets, so new art drops into the same cells:

- **Walk sheets (all seven):** each 32×48 cell holds a figure about **42–46 px tall** and
  **20–30 px wide**, feet at the bottom centre, with the **bottom 2 px clear** for the ground
  shadow. The head is large — about **one third of the figure height** — with a short body and
  readable hands and feet. Keep the same proportions and head size for every hero and NPC so they
  read as one cast. The figure may rise above a 32 px tile (hats and hair are fine).
- **Facing rows:** row 0 down, row 1 left, row 2 right, row 3 up. Column 0 is the neutral standing
  frame. Keep clothing, hair and skin colours identical in every row and in the portrait.
- **Portraits (96×96):** a bust filling about **68–86 px wide × 92 px tall**, face centred in the
  upper-middle, top of the hair near y = 2. Keep the same face colours and silhouette cues as the
  walk sheet. Hard cut-out edges around the bust, flat backdrop allowed.
- **Props (32×32):** object fills about **22×30 px**, bottom-aligned, leaving the outer 1–2 px
  clear. State pairs (open/closed, on/off) must read differently at a glance.
- **Enemies (64×64):** figure fills about **50–58 px** of the cell with **4–7 px clear margin** on
  every side. The boss (`scale: 2.1`) needs **8–10 px** margin so it never clips.
- **Icons (32×32):** one glyph per cell on a flat 24×24 plate centred in the cell (4 px margin).
  Keep the glyph inside the plate with a 2 px inner padding; use the ink outline on both. The
  plate colour tells the group apart (green/blue/red for consumables, amber/purple for gear,
  slate for commands).
- **Battle background (480×320):** the enemies stand in the upper two thirds (around y = 40–210)
  and the party panel covers the bottom ~35% (y ≈ 206–320). Keep the floor line around y = 206,
  keep the bottom third low-contrast and leave the centre-right (x ≈ 200–440) calm so the enemies
  and their hitboxes read.

---

## 7. Slot table for Navi

### 7.1 New slots (empty slots today — flat placeholders in place)

| Manifest id | File | Size | Grid | Used cells | Anchor | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `bg.battle` | `public/assets/bg/battle.png` | **480×320** | 1 image | 1 | 0.5, 0.5 | Battle scene behind enemies and party. One image, no transparency needed. A boss battle adds a flat Royal Purple tint over the same image in code. |
| `icons.items` | `public/assets/icons/items.png` | **256×128** | **8 cols × 4 rows** of **32×32** | 16 (cells 0–15); cells 16–31 spare, transparent | 0, 0 | Item, equipment and tool icons. Names below. |
| `icons.commands` | `public/assets/icons/commands.png` | **256×32** | **8 cols × 1 row** of **32×32** | 8 (cells 0–7) | 0, 0 | Battle command icons, in picker order. |
| `ui.battle-frame` | `public/assets/ui/battle-frame.png` | **480×320** | 1 image | 1 | 0, 0 | **Full-stage overlay, not a 9-slice.** The centre is transparent so the scene and the HUD panels (battle log, enemy cards, command buttons, party cards) show through. Drawn above the canvas and behind the panels. Keep the border thickness the same on all four sides because the image is stretched to 480×320. |

`ui.battle-frame` was chosen over a 9-slice because the stage is always 480×320 and the frame is a
decorative border with corner marks; one fixed 480×320 PNG is simpler for Navi and needs no
border-slice metadata.

#### `icons.items` — slot order (cell index = row × 8 + col)

| Cell | Col,Row | Slot name (= data id) | Data file | What it is |
| --- | --- | --- | --- | --- |
| 0 | 0,0 | `herb` | `items.json` | Healing herb (consumable) |
| 1 | 1,0 | `ether_drop` | `items.json` | PP-restoring drop (consumable) |
| 2 | 2,0 | `revive_ember` | `items.json` | Revive ember (consumable) |
| 3 | 3,0 | `belfry_key` | `items.json` | Belfry key (key item) |
| 4 | 4,0 | `wanderers_blade` | `equipment.json` | Rin's sword (weapon) |
| 5 | 5,0 | `tide_rod` | `equipment.json` | Mira's rod (weapon) |
| 6 | 6,0 | `stone_maul` | `equipment.json` | Tobin's maul (weapon) |
| 7 | 7,0 | `ember_wand` | `equipment.json` | Sable's wand (weapon) |
| 8 | 0,1 | `gale_fan` | `equipment.json` | Gale fan (weapon) |
| 9 | 1,1 | `sunsteel_blade` | `equipment.json` | Sunsteel blade (weapon) |
| 10 | 2,1 | `cloth_tunic` | `equipment.json` | Cloth tunic (armor) |
| 11 | 3,1 | `travel_cloak` | `equipment.json` | Travel cloak (armor) |
| 12 | 4,1 | `bulwark_mail` | `equipment.json` | Bulwark mail (armor) |
| 13 | 5,1 | `lucky_koi` | `equipment.json` | Lucky koi charm (accessory) |
| 14 | 6,1 | `ember_charm` | `equipment.json` | Ember charm (accessory) |
| 15 | 7,1 | `longbow` | `tools.json` | Longbow (tool) |
| 16–31 | row 2–3 | *(spare)* | — | Leave transparent; add the id to `slots` to use one |

#### `icons.commands` — slot order

| Cell | Col,Row | Slot name | Command |
| --- | --- | --- | --- |
| 0 | 0,0 | `attack` | Attack |
| 1 | 1,0 | `ability` | Ability |
| 2 | 2,0 | `item` | Item |
| 3 | 3,0 | `tool` | Tool |
| 4 | 4,0 | `spirit` | Aetherling (Set / Standby) |
| 5 | 5,0 | `summon` | Summon |
| 6 | 6,0 | `defend` | Defend |
| 7 | 7,0 | `flee` | Flee |

**How the mapping works:** `data/art-manifest.json` stores each sheet's `slots` as a list of names
in grid order. Slot index `i` is drawn at `col = i % columns`, `row = floor(i / columns)`. The
engine asks for a slot **by name** (`iconSlot(manifest, 'items', item.id)`), so Navi only fills the
grid cells in the order above. If an item id has no slot, the game draws a flat palette colour
block instead of failing. To add a new item later, add its id to `slots` in the next free cell.

### 7.2 Existing slots to redraw in the unified style

These files already exist and are wired; Navi replaces them with unified-style art at the same
size and grid. Full tables are in [ART_SPEC.md](ART_SPEC.md).

| Manifest ids | File(s) | Size / grid | Notes |
| --- | --- | --- | --- |
| `tileset.verdant` | `tilesets/verdant.png` | 256×192, 8×6 of 32×32 | 48 tiles, same names and solid flags |
| `sprite.rin`, `sprite.mira`, `sprite.tobin`, `sprite.sable`, `sprite.elder`, `sprite.shopkeep`, `sprite.innkeep` | `sprites/<key>.png` | 128×192, 4×4 of 32×48 | 4 directions, 4 frames each |
| `portrait.rin` … `portrait.innkeep` | `portraits/<key>.png` | 96×96 | Bust, same colours as the walk sheet |
| `prop.*` (16 props) | `sprites/props.png` | 256×64, 8×2 of 32×32 | Same cell order as today |
| `enemy.moss_slime`, `enemy.gloom_bat`, `enemy.hollow_bellringer` | `sprites/enemies.png` | 256×128, 4×2 of 64×64 | Boss keeps scale 2.1 |
| `enemy.mon-b*` (96 monsters) | `sprites/enemies-bogey/enemies-bogey-01..12.png` | 256×128 each, 4×2 of 64×64 | Bogey's monsters redrawn in the same palette/outline/light |
| `ui.title` | `ui/title.png` | 480×320 | Title backdrop, darker on the left for the menu text |

---

## 8. Fallback rule (missing files)

If any of these files is missing, empty or fails to load, the game draws a **flat placeholder from
the palette only** — never the old placeholder art and never a different style:

- `bg.battle` missing → flat Deep Indigo wall, Slate/Steel floor band, Dusty horizon strip.
- `ui.battle-frame` missing → flat Abyss Ink border + Amber Umber inner line.
- `icons.items` / `icons.commands` missing → flat palette colour block with an ink border (colour
  picked from the palette by slot name). Same for an item with no slot.
- Waystone / pause crystal → falls back to a flat Aether Blue diamond in ink.

`art-fallback/` is **not** part of the build or the served path; it is only the old generated set
kept outside `public/assets/` for reference and can be restored with
`npm run art:restore-fallback`. The server never serves it.

---

## 9. Checking style

```bash
npm run art:check     # manifest: wrong size, wrong grid, missing file → exit 1
npm run style:check   # palette + style: scans every PNG under public/assets
```

`style:check` reads `data/palette.json` and `data/art-manifest.json` and reports per image:

| Finding | Severity | Rule |
| --- | --- | --- |
| Unregistered image | **error** | A PNG under `public/assets/` that no manifest asset points at |
| Missing/invalid palette | **error** | `data/palette.json` missing, bad hex, duplicate colour, outline not in the palette |
| Wrong size / wrong grid | **error** | File size ≠ `columns × frameWidth` × `rows × frameHeight`; icons must have square cells and `frameCount = columns × rows`; `bg` must be 1×1×1 |
| Off-palette colours | warning | Any opaque pixel whose colour is not an exact palette hex; reports count, share and top colours |
| Smooth gradients | warning | > 12% of opaque pixels touch a slightly-different neighbour, or unique colours > 0.25 per opaque pixel |
| Mixed pixel density | warning | ≥ 10% flat 8×8 blocks (≤ 0.12 unique colours per pixel) **and** ≥ 10% painted blocks (≥ 0.5) in the same image |
| Soft edges | warning | > 2% of pixels have partial alpha |
| Outline colour | warning | ≥ 50% of edge pixels are dark (luminance < 84) and the most common dark edge colour is not `#0f1031` |

Exit code is 1 only for errors. Off-palette and style warnings do not fail the build, so the pack
can be tightened image by image. The editor **Assets** page shows the same data: the palette strip,
an off-palette badge and outline colour per image, and style flags. **Project checks** shows the
summary card.

**Definition of done for the unified pack:**

1. `npm run art:check` → 0 errors, 0 warnings, 34 images, 135 assets.
2. `npm run style:check` → 0 errors and **0 warnings** (all 34 images clean: 0% off-palette, no
   gradients, no soft edges, outline `#0f1031` on every outlined image).
3. Screens checked by eye: title, map, dialogue, pause menu, item list, equipment, waystone save
   screen, battle, editor previews.

---

## 10. What still needs Navi's files

| Slot | State today | Needed from Navi |
| --- | --- | --- |
| `bg.battle` | Flat palette placeholder (480×320) | Finished battle scene in the unified style |
| `icons.items` | Flat palette placeholders in 16 cells, 16 spare | Finished 32×32 icons for the 16 mapped slots; spare cells transparent |
| `icons.commands` | Flat palette placeholders in 8 cells | Finished 32×32 command icons in the order above |
| `ui.battle-frame` | Flat palette border with transparent centre | Finished 480×320 overlay frame, transparent centre, symmetric border |
| Tileset, walk sheets, portraits, props, enemies (demo + 96 Bogey), title | Navi's painted set + Bogey's pixel-art set | Redraw in this palette, outline, light and shading, at the same sizes/grids |

No code change is needed when these files land: replace the files (same paths and sizes) and run
`npm run art:check` and `npm run style:check`.
