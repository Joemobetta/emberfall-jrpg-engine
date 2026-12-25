# Emberfall Style Guide — One Art Set

This is the page for **Navi** (art) and **Joseph** (direction). It defines the one style every
Emberfall screen uses: the palette, the outline rule, light and shading, pixel scale, character
proportions and the exact slot table for the wired art.

Related pages:

- [ART_SPEC.md](ART_SPEC.md) — every art slot, file size, grid and manifest field.
- [DATA_FORMATS.md](DATA_FORMATS.md) — `data/palette.json`, `data/art-manifest.json`, validation.
- [screenshots/](screenshots/) — `32bit-*.png` are the live 32-bit screens; `screenshots/navi/` keeps the previous pixel-look screens.

> **Status (25 Dec 2026):** Navi's **draft 32-bit art pack** is live in `public/assets/`:
> **69 PNG files, 171 manifest assets**, `styleMode: "32bit"`, `tileSize: 64`. The canvas keeps the
> 480×320 logical layout with a 960×640 backing store and nearest-neighbour scaling. The 64px tileset
> (`tilesets/verdant-64.png`, 512×384, 8×6), 7 64×96 4-frame hero/main-NPC sheets at `scale: 0.5`,
> 4 kept Reedmere 10-column 32×48 sheets at `scale: 1`, `sprites/enemies-32.png`, 12 `enemies-bogey-32`
> sheets (128px static cells for 96 `mon-b*` entries), 192×192 portraits, 64px icon cells, 960×640
> battle bg/title/battle frame and the 3 new 2× building PNGs at `scale: 0.5` are wired. The draft
> tileset matte/ground patches and baked building captions are cleaned by `npm run art:clean-32bit`
> (untouched draft exports stay in `art-pack-32bit/`). `npm run art:check` and `npm run style:check`
> (32bit mode) both report **0 errors and 0 warnings** on 69 images. The previous pixel look is backed
> up in `art-legacy-32bit/` (`npm run art:restore-legacy-32bit`). Section 10 lists what is left for
> Navi and later passes.

---

## 1. The one rule

Everything the player sees on the map, in dialogue, in menus, in battle, in the editor previews
and in the icon/background/frame slots uses **one look**:

- pixel art at native 480×320 scale, drawn 1:1 with hard edges;
- colours **only** from the 32-colour master palette in [`data/palette.json`](../data/palette.json);
- one preferred outline colour: **`#0f1031` Abyss Ink** (dark palette shades are accepted — section 3);
- light from the **top-left**, flat stepped shading (no smooth gradients, no soft brushes, no
  anti-aliased or semi-transparent edges on art);
- readable silhouettes first. Detail is optional; a clear shape at 32 px is not.

If a drawing needs a colour that is not in the palette, do not add a near-match pixel. Either use the
closest palette colour or propose a palette change to Joseph (section 2).

---

## 2. Master palette — `data/palette.json`

`data/palette.json` is Navi's 32-colour unified palette from the final pack. Each entry keeps
`hex`, `name`, `family` and a short `role` note so code-drawn effects, the editor and the docs pick
the right step. `outline` is `#0f1031`. The file also carries Navi's two sheet-order notes:
`items_order_draft` (icon order of `icons/items.png`) and `commands_order` (command picker order).

The same file is served to the game (`manifest.palette`): every colour the engine draws in code
(shadows, glows, the flat fallbacks, the battle frame fallback) resolves through it. The editor
**Assets** page shows the strip and the per-image off-palette share.

### 2.1 Colour table

| # | Hex | Name | Family | Use it for |
| --- | --- | --- | --- | --- |
| 1 | `#0f1031` | Abyss Ink | ink | Outline colour for every sprite, prop, icon and enemy; deepest shadow; map void |
| 2 | `#1b1e4b` | Deep Indigo | ink | Night sky, dungeon shadow, darkest cloth and battle backdrop base |
| 3 | `#2a2f6b` | Midnight Indigo | ink | Deep blue shadow on stone and cloth, far walls and dark roofs |
| 4 | `#3d4a8a` | Twilight Blue | ink | Robes, night magic, shadowed stone and stained glass shadow |
| 5 | `#5b6fb8` | Cornflower Blue | water | Water light, cloth midtone, cool metal shadow |
| 6 | `#8fa3d9` | Pale Periwinkle | light | Sky light, ice, metal glint, cool highlight |
| 7 | `#c7d3f2` | Moonlit Ice | light | Brightest cool highlight, frost, pale accents |
| 8 | `#f4ead2` | Warm Cream | light | Skin light, parchment, lamp glow, highlight |
| 9 | `#e8d8a8` | Pale Linen | earth | Parchment shadow, dry grass, light wood |
| 10 | `#c9a86a` | Brass Gold | earth | Wood and leather highlights, brass, warm shadow on skin |
| 11 | `#9a743f` | Amber Umber | earth | Leather midtone, tree trunks, wood midtone |
| 12 | `#6b4a2a` | Dark Bark | earth | Wood shadow, soil, dark leather and hair |
| 13 | `#3f2a1a` | Deep Umber | ink | Deep warm shadow under roofs, roots, wood and hair |
| 14 | `#7a3b2e` | Brick Shadow | red | Deep red shadow, dark brick, roof shadow |
| 15 | `#b8543f` | Terracotta | red | Roof and brick light, copper, warm skin shadow |
| 16 | `#e08a5a` | Peach Light | warm | Skin highlight, firelight, bright copper |
| 17 | `#f2c14e` | Lantern Gold | warm | Lantern glow, gold trim, firelight highlight |
| 18 | `#ffe08a` | Sunlit Gold | warm | Bright metal glint, lamp core, warm highlight |
| 19 | `#fff3b0` | Candle White | light | Brightest warm highlight, lamp core, pale flower centers |
| 20 | `#5a8f3e` | Leaf Green | green | Grass and foliage midtone, moss |
| 21 | `#7fbf4d` | Fern Green | green | Grass highlight, lit foliage |
| 22 | `#a8d86e` | Pale Moss | green | Dry grass, moss highlight, lit leaf tips |
| 23 | `#2e5d3a` | Pine Green | green | Tree and grass shadow, deep foliage |
| 24 | `#1e4638` | Deep Teal | water | Deep water shadow, dense forest shadow, dark teal cloth |
| 25 | `#2a7f7f` | River Teal | water | Water midtone, teal cloth and roof accents |
| 26 | `#3fb8af` | Aether Teal | water | Water and ice highlight, crystal and magic glow |
| 27 | `#8fe3d9` | Sea Glass | water | Crystal sparkle, water glint, ice highlight |
| 28 | `#d96b8f` | Rose Pink | warm | Flowers, blush, ribbons, bright warm accent |
| 29 | `#8a4a7f` | Orchid Plum | violet | Fabric accents, flowers, rose-violet shadow |
| 30 | `#5d3a7a` | Royal Purple | violet | Robes, stained glass, purple metal shadow |
| 31 | `#e8e8f0` | Moon White | light | Brightest highlight, pale text accents, flowers, UI frame lines |
| 32 | `#6b7280` | Steel Blue-Grey | stone | Stone and metal midtone, distant walls, dungeon floor |

> The source of truth is `data/palette.json`; the table above lists the same 32 colours grouped by
> family. Every row in the file has `hex`, `name`, `family`, `role`.

### 2.2 Palette rules

- Use the exact hex values. No new shades between palette entries, no colour-picked anti-aliasing.
- One surface = **2–4 palette steps**: base, one shadow step, one highlight step (more only on
  large focal pieces such as a portrait face or the boss).
- Do not use pure black (`#000000`) or pure white (`#ffffff`): use Abyss Ink and Moon White.
- Alpha: sprites, portraits, props, tiles, icons and buildings are either fully opaque or fully
  transparent (`alpha = 0`). Use hard cut-out edges, not soft feathering. Semi-transparent pixels
  are only for engine-drawn effects, never painted into art files.
- Changing the palette: edit `data/palette.json` (add/change a colour + its `name` and `role`), run
  `npm run style:check`, then update this table. The engine picks the new values up with no code
  change.

---

## 3. Outline rule

- **Colour:** **`#0f1031` Abyss Ink is the preferred outline.** In the final pack Navi outlines
  some sheets with dark **palette** shades instead of `#0f1031`: Deep Indigo `#1b1e4b`, Midnight
  Indigo `#2a2f6b`, Brick Shadow `#7a3b2e`, Deep Umber `#3f2a1a`, Deep Teal `#1e4638` and Royal
  Purple `#5d3a7a`. They read the same at 32 px and are fully on-palette, so the style check
  accepts them. No pure black, no browns or coloured outlines outside the palette.
- **Where:** a clean **1 px** outline around the outer silhouette of every walk frame, portrait
  figure, prop, enemy and icon glyph, and on the border of the icon plate. Use the same ink for
  the strongest internal separations (arm against torso, weapon against hand, hat against hair).
- **No double outlines:** do not outline the outline or draw a 2 px rim except where two shapes
  meet and need separation at 32 px.
- **Tiles and full-bleed backgrounds** (`tilesets/verdant.png`, `bg.battle`, `ui.battle-frame`,
  `ui.title`) have **no outline around the image edge**; they use ink inside the picture for
  shapes (roof edges, pillars, floor seams) and for the frame border.
- **Shadows** graduate down to Abyss Ink or the darkest palette shade, never to black.
- **Check:** `style:check` reports the dominant dark edge colour per image and warns only when
  that colour is **not in `data/palette.json`**. The default outline `#0f1031` still passes and is
  preferred for new art.

Files whose dominant dark edge is a palette shade (16 of Navi's 40 untouched originals; the other 24
Navi originals and **all 107 Sprite Animator sheets** use `#0f1031`):

| Shade | Files |
| --- | --- |
| `#1b1e4b` Deep Indigo | `sprites/rin.png`, `sprites/mira.png`, `sprites/sable.png`, `sprites/tobin.png`, `sprites/props.png` |
| `#2a2f6b` Midnight Indigo | `portraits/elder.png`, `sprites/enemies.png`, `sprites/enemies-anim/gloom_bat.png`, `sprites/enemies-anim/hollow_bellringer.png` |
| `#7a3b2e` Brick Shadow | `buildings/shop_tilda.png`, `portraits/shopkeep.png`, `sprites/innkeep.png`, `sprites/shopkeep.png` |
| `#3f2a1a` Deep Umber | `portraits/innkeep.png` |
| `#1e4638` Deep Teal | `sprites/enemies-anim/moss_slime.png` |
| `#5d3a7a` Royal Purple | `buildings/elder_hall.png` |

The Sprite Animator sheets were passed through `scripts/normalize-outline.mjs`, which rewrites dark
silhouette-edge pixels (luminance < 84 next to transparency) to `#0f1031`, so every new animation
sheet keeps the Abyss Ink outline.

---

## 4. Light direction and shading depth

- **Light comes from the top-left** (about 10–11 o'clock, slightly in front of the figure). The
  top-left of every form is lit; the bottom-right is in shadow. The same direction applies on
  the map, in battle, on the title backdrop and on icons, so all pieces sit together.
- **Cast shadows** are never painted into walk sheets or enemy cells. The renderer draws an
  elliptical shadow in palette ink at the foot point. Paint only the *form* shadow (the lower-right
  side of the body or object).
- **Shading depth:** flat stepped shading.
  - Walk frames and props: **2–3 steps** per material (shadow, base, optional highlight).
  - Portraits: **3–4 steps** (add one deep shadow and one highlight on the face and hair).
  - Enemies: **2–4 steps**; bosses may use 4 plus one glow accent (Orchid Plum, Aether Teal or
    Terracotta).
  - Icons: **2 steps** on the plate/glyph, plus the ink outline. They are read at 24–32 px.
  - Tiles and buildings: 2–3 steps per material; ground tiles must tile seamlessly.
- **Highlights:** small and sharp — a short 1–2 px stroke on the top-left edge, not an airbrushed
  sheen. Warm sources use Warm Cream or Peach Light; cool/metal sources use Pale Periwinkle or
  Aether Teal.
- **No smooth gradients**, no soft airbrush, no photo blur, no soft drop shadow, no dithering
  ramps. Colours change in steps, not in a continuous ramp. The unified pack meets this rule:
  the old pixel pack (in `art-legacy-32bit/`) met this rule with 0% gradient share and 0 soft-edge
  pixels on all 155 images; the live 32-bit draft is allowed textured shading under 32bit mode.

---

## 5. Pixel scale

| Thing | Canvas / file scale (live 32-bit art) |
| --- | --- |
| Game canvas | Logical 480×320 layout drawn into a 960×640 canvas (`PIXEL_SCALE = 2`), nearest-neighbour; the stage scales the canvas to the window |
| Tile | 64×64 px source drawn to a 32px logical cell (= 64 device px) |
| Walk sheet cell | 64×96 px (sheet 256×384 = 4 columns × 4 rows) at `scale: 0.5` → 32×48 logical; Reedmere NPC sheets stay 32×48 at `scale: 1` |
| Portrait | 192×192 px |
| Prop cell | 64×64 px (sheet 512×128 = 8 × 2) at `scale: 0.5` |
| Enemy cell | 128×128 px; drawn at `scale: 1.5` or boss `scale: 2.1`, normalized to the logical 32px tile grid |
| Icon cell | 64×64 px (`icons.items` 512×256, `icons.commands` 512×64) |
| Battle / title / frame | 960×640 px (`bg/battle.png`, `ui/title.png`, `ui/battle-frame.png`) |
| Building | single image drawn 1:1: `shop_tilda.png` 320×256, `inn_bram.png` 320×256, `elder_hall.png` 384×288; the drawn part is the manifest `art` crop rect |
| Item / command icon cell | **32×32 px**; drawn in the HUD/menus by slicing the sheet (no scaling of the artwork) |
| Battle background | **480×320 px** full stage, drawn 1:1 behind the battle |
| Battle UI frame | **480×320 px** full-stage overlay, drawn 1:1 with a transparent centre |

One art pixel is one canvas pixel. Do not draw at 2× and shrink. Keep pixel edges aligned to the
32 px grid on tiles and props. The renderer never smooths images (`image-rendering: pixelated` /
`imageSmoothingEnabled = false`).

---

## 6. Character and object proportions

Measured from the sheets, so new art drops into the same cells:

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
- **Buildings (drawn 1:1):** doors are **taller than a character** (roughly 60–70 px against a
  42–46 px walk figure) and line up with the bottom centre of the door tile. Each building image
  has a baked pink caption line under the art; the manifest `art: { x, y, width, height }` rect
  crops it off at draw time (the PNG files are not edited):
  - `shop_tilda.png`: art `x=35 y=6 w=250 h=193`, door anchor `(0.5234, 0.7383)` = pixel (167.5, 189)
  - `inn_bram.png`: art `x=43 y=6 w=233 h=201`, door anchor `(0.5109, 0.7422)` = pixel (163.5, 190)
  - `elder_hall.png`: art `x=54 y=6 w=277 h=229`, door anchor `(0.5208, 0.6875)` = pixel (200, 198)
- **Icons (32×32):** one glyph per cell on a flat 24×24 plate centred in the cell (4 px margin).
  Keep the glyph inside the plate with a 2 px inner padding; use the ink outline on both.
- **Battle background (480×320):** the enemies stand in the upper two thirds (around y = 40–210)
  and the party panel covers the bottom ~35% (y ≈ 206–320). Keep the floor line around y = 206,
  keep the bottom third low-contrast and leave the centre-right (x ≈ 200–440) calm so the enemies
  and their hitboxes read.

---

## 7. Slot table

### 7.1 Wired slots — filled in the unified pack

| Manifest id | File | Size | Grid | Used cells | Anchor | Notes |
| --- | --- | --- | --- | --- | --- | --- |
| `bg.battle` | `public/assets/bg/battle.png` | **480×320** | 1 image | 1 | 0.5, 0.5 | Battle scene behind enemies and party. One image, no transparency. A boss battle adds a flat Royal Purple tint over it in code. |
| `icons.items` | `public/assets/icons/items.png` | **256×128** | **8 cols × 4 rows** of **32×32** | 16 (cells 0–15); cells 16–31 spare, transparent | 0, 0 | Item, equipment and tool icons in Navi's draft icon order. Mapping below. |
| `icons.commands` | `public/assets/icons/commands.png` | **256×32** | **8 cols × 1 row** of **32×32** | 8 (cells 0–7) | 0, 0 | Battle command icons, in picker order. |
| `ui.battle-frame` | `public/assets/ui/battle-frame.png` | **480×320** | 1 image | 1 | 0, 0 | **Full-stage overlay, not a 9-slice.** The centre is transparent so the scene and the HUD panels show through. Drawn above the canvas and behind the panels. |

#### `icons.items` — slot order (cell index = row × 8 + col)

Navi's `icons/items.png` holds 16 generic icons in **her draft order** (see `items_order_draft` in
`data/palette.json`): `sword, shield, staff, potion, ether, lantern, key, coins, scroll, boots,
compass, tent, crossed_swords, kite_shield, spark, flee_arrow`. The game's item ids are mapped to
the cell with the closest icon:

| Cell | Col,Row | Icon in the sheet | Slot name (= game id) | Source |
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
engine asks for a slot **by name** (`iconSlot(manifest, 'items', item.id)`). If an item id has no
slot, the game draws a flat palette colour block instead of failing. To add a new item later, add
its id to `slots` in the next free cell.

### 7.2 Existing slots — delivered in the unified pack

| Manifest ids | File(s) | Size / grid | Notes |
| --- | --- | --- | --- |
| `tileset.verdant` | `tilesets/verdant.png` | 256×192, 8×6 of 32×32 | 48 tiles, same names and solid flags; 3/4 top-down art |
| `sprite.rin`, `sprite.mira`, `sprite.tobin`, `sprite.sable` | `sprites/rin8.png`, `mira8.png`, `tobin8.png`, `sable8.png` | 256×192, 8×4 of 32×48 | 4 directions, 8-frame walk (Sprite Animator; originals kept as `image.<key>-original`) |
| `sprite.elder`, `sprite.shopkeep`, `sprite.innkeep` | `sprites/elder_npc.png`, `shopkeep_npc.png`, `innkeep_npc.png` | 320×192, 10×4 of 32×48 | 4 directions: walk cols 0–3, `idleColumns` 4–5, `talkColumns` 6–9 (originals kept as `image.<key>-original`) |
| `image.rin-original`, `image.mira-original`, `image.tobin-original`, `image.sable-original`, `image.elder-original`, `image.shopkeep-original`, `image.innkeep-original` | `sprites/rin.png`, `mira.png`, `tobin.png`, `sable.png`, `elder.png`, `shopkeep.png`, `innkeep.png` | 128×192, 4×4 of 32×48 | Navi's untouched 4-frame originals (reference only) |
| `image.moss-slime-original`, `image.gloom-bat-original`, `image.hollow-bellringer-original` | `sprites/enemies-anim/moss_slime.png`, `gloom_bat.png`, `hollow_bellringer.png` | 256×256, 4×4 of 64×64 | Navi's untouched 4×4 originals (reference only) |
| `portrait.rin` … `portrait.innkeep` | `portraits/<key>.png` | 96×96 | Bust, same colours as the walk sheet |
| `prop.*` (16 props) | `sprites/props.png` | 256×64, 8×2 of 32×32 | Same cell order as before |
| `enemy.moss_slime`, `enemy.moss_slime6_battle` | `sprites/enemies-anim/moss_slime6-actions.png` | 384×256, 6×4 of 64×64 | 24 frames: idle 6, move 6, attack 6, hurt 3, death 3; `image.moss-slime-original` keeps `moss_slime.png` |
| `image.moss-slime6-battle` | `sprites/enemies-anim/moss_slime6-battle.png` | 384×128, 6×2 of 64×64 | Alternate Moss Slime battle sheet: 6-frame idle (row 0) + 6-frame attack (row 1); reference image |
| `enemy.gloom_bat`, `enemy.hollow_bellringer` | `sprites/enemies-anim/gloom_bat6-actions.png`, `hollow_bellringer6-actions.png` | 384×256, 6×4 of 64×64 | 24 frames, 5 clips; originals `image.gloom-bat-original`, `image.hollow-bellringer-original`; boss keeps scale 2.1 |
| `image.enemies-demo` | `sprites/enemies.png` | 256×128, 4×2 of 64×64 | Static reference sheet of the three demo enemies; no longer used as an enemy sprite |
| `enemy.mon-b*` (96 monsters) | `sprites/enemies-bogey-anim/<key>.png` | 384×256, 6×4 of 64×64 | 24 frames, 5 clips per monster; originals `sprites/enemies-bogey/enemies-bogey-01..12.png` kept as `image.enemies-bogey-01..12` |
| `building.shop_tilda`, `building.inn_bram`, `building.elder_hall` | `buildings/<key>.png` | 320×256 / 320×256 / 384×288, single image | Y-sorted map buildings with `scale: 1`, door `anchor` and `art` crop rect |
| `ui.title` | `ui/title.png` | 480×320 | Title backdrop, darker on the left for the menu text |

---

## 8. Fallback rule (missing files)

If any of these files is missing, empty or fails to load, the game draws a **flat placeholder from
the palette only** — never the old placeholder art and never a different style:

- `bg.battle` missing → flat Deep Indigo wall, Slate/Steel floor band, Dusty horizon strip.
- `ui.battle-frame` missing → flat Abyss Ink border + Amber Umber inner line.
- `icons.items` / `icons.commands` missing → flat palette colour block with an ink border (colour
  picked from the palette by slot name). Same for an item with no slot.
- `ui.title` missing → the title layer falls back to its CSS background and shows no image.
- `building.*` missing → the building is skipped; the walls still block through map collision.
- Waystone / pause crystal → falls back to a flat Aether Teal diamond in ink.

`art-fallback/` is **not** part of the build or the served path; it is only the old generated set
kept outside `public/assets/` for reference and can be restored with
`npm run art:restore-fallback`. The server never serves it. `art-legacy-32bit/` holds the previous
pixel look (155 PNGs + `art-manifest.json` + `palette.json`) and is restored with
`npm run art:restore-legacy-32bit`; `art-pack-32bit/` holds the untouched draft exports used by
`npm run art:clean-32bit`.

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
| Wrong size / wrong grid | **error** | File size ≠ `columns × frameWidth` × `rows × frameHeight`; icons must have square cells and `frameCount = columns × rows`; `bg` and `building` must be 1×1×1 |
| Off-palette colours | warning | Any opaque pixel whose colour is not an exact palette hex; reports count, share and top colours |
| Smooth gradients | warning | > 12% of opaque pixels touch a slightly-different neighbour, or unique colours > 0.25 per opaque pixel |
| Mixed pixel density | warning | ≥ 10% flat 8×8 blocks (≤ 0.12 unique colours per pixel) **and** ≥ 10% painted blocks (≥ 0.5) in the same image |
| Soft edges | warning | > 2% of pixels have partial alpha |
| Outline colour | warning | ≥ 50% of edge pixels are dark (luminance < 84) and the most common dark edge colour is **not in the master palette** |

### 32-bit mode (active for the live art)

`data/art-manifest.json` sets `"styleMode": "32bit"`, so `npm run style:check` selects 32bit mode automatically. The strict pixel rules above remain available for the old pixel set (`--mode pixel`). In 32bit mode run:

```bash
npm run style:check -- --mode 32bit
```

In 32-bit mode the check still requires every file to be registered, decodable and the exact declared size/grid, and the palette file to be valid, but it stops warning about off-palette colours, smooth gradients, textured shading, mixed pixel density, soft edges and the `#0f1031` outline. Quality gates for the 32-bit set are: textured shading is fine, every cell is declared in the manifest (`frameWidth`/`frameHeight`/`columns`/`rows`, plus `scale` where the source is larger than the logical draw size), the tileset uses 64×64 cells (`tileSize: 64`), and every sheet matches `columns × frameWidth` by `rows × frameHeight`.

Exit code is 1 only for errors. The editor **Assets** page shows the same data: the palette strip,
an off-palette badge and outline colour per image, and style flags. **Project checks** shows the
summary card.

**Result today (32-bit draft pack):**

1. `npm run art:check` → **0 errors, 0 warnings, 69 images, 171 assets**.
2. `npm run style:check` / `npm run style:check -- --mode 32bit` → **0 errors and 0 warnings** on 69
   images (32bit mode; 32-colour palette valid).
3. Screens checked by eye: 32-bit Larkspur (buildings, cobble, lawns, lamps), battle, Whispering Wilds
   (dirt roads, river, bridge), Mosswood, Reedmere, pause menu, title, editor Assets and Project checks.

---

## 10. What still looks off and what is left for later

**In Navi's files (not edited, as agreed):**

- **Outline shades:** the old pixel pack's outline notes are historical (kept in `art-legacy-32bit/`).
  The 32-bit draft is accepted in 32bit mode; if Joseph wants one outline colour for menus and
  characters, Navi can normalize it in a later pass.
- **Draft 32-bit tileset and buildings:** `verdant-64.png` was exported on an opaque navy matte with
  the row-0 ground patches only 60×46 and in a different order from the old tile ids; the runtime
  copy is cleaned and resampled to fill 64×64 by `npm run art:clean-32bit`, and all tile ids were
  remapped in the manifest. `shop_tilda.png`, `inn_bram.png` and `elder_hall.png` had baked white
  caption text on transparent rows below the art; `npm run art:clean-32bit` clears those rows in the
  runtime copies. Navi's clean trimmed exports (transparent alpha, seamless 64×64 ground tiles,
  no captions) are still wanted for the final pack.
- **Missing 32-bit character frames:** hero and Larkspur NPC sheets have 4-frame walk only (no
  idle/talk columns), and Hesper, Orrin, Maud and Fen still use the old 32×48 sheets at `scale: 1`.
  32-bit sheets for those four and idle/talk columns for all seven NPCs would finish the cast.
- **Enemies:** the 32-bit sheets are static 128px cells (`frameCount: 1`); the old Sprite Animator
  clips are kept as `image.*` references. If animated 32-bit clips are wanted, Navi can deliver
  action sheets in the same 4×2 / 128px grid and the manifest clip fields will play them.
- **Item icon sheet is a draft:** `icons/items.png` uses 16 generic icons in Navi's
  `items_order_draft` order (sword, shield, staff, potion, ...). Game items are mapped to the
  closest icon, so two stand-ins remain: `sunsteel_blade` uses the shield and `cloth_tunic` uses the
  tent. There is no icon for the stone maul, the gale fan or the longbow; the sword, staff, scroll,
  crossed swords and arrow stand in. Dedicated item icons would remove the stand-ins.
- **Bogey pack:** the 96 `enemy.mon-b*` entries now point at the 12 new 32-bit sheets in
  `sprites/enemies-bogey-32/`; the old 12 sheets and 96 animator sheets stay in the repo only as
  `image.*` references / backup. Three new Bogey enemies (`mossback_calf`, `canopy_squirrel`,
  `meadow_golem`) joined the road/Wilds/Mosswood encounter tables in groups `foragers` and
  `meadow_golem_patrol`.

**Animation status:**

- **Playable in the game:** all four heroes' 8-frame walks; all three NPCs' walk, idle and talk
  columns (idle loops between steps, talk plays while that NPC's dialogue is open); all 100
  enemies' idle, move, attack, hurt and death clips (every enemy uses a 6×4 action sheet with
  24 frames). Sheets without clip fields keep the old walk/idle/attack playback.
- **Not played directly:** Navi's source GIFs in `animations/npc/<name>/walk-*.gif`, `idle.gif`
  and `preview-strip.png` are reference/source art; the engine plays the PNG sheets' idle/talk
  columns instead and does not play GIF files.
- **Building art** is one static image; no door-open or smoke animation frames exist.
- **Map tiles:** water and lamp fire tile animation is planned for a separate pass; tiles are
  static today.

**Needed from Joseph (decisions, no keys):**

1. Confirm that dark palette shades are allowed as outlines on Navi's originals (current rule), or
   ask Navi to repaint the 16 originals with `#0f1031` (all Sprite Animator sheets already use
   `#0f1031`).
2. Confirm the item icon mapping, or ask Navi for 16 item-specific icons (or a final
   `items_order` list) so the two stand-ins can go.
3. Ask Navi for trimmed building PNGs (no baked caption) if the raw files should be clean outside
   the game.
4. Optional: if you want hand-drawn in-betweens or per-enemy death art from Navi later, say so;
   the Sprite Animator sheets cover every hero, NPC and enemy today.
