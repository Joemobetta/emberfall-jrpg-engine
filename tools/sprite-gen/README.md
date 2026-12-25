# Sprite generator and Sprite Studio

A small Node tool for the Golden Engine (Emberfall). It asks Cloudflare Workers AI for an image,
saves it as a PNG, and can clean it up for the game: downscale to pixel-art size, snap colours to
`data/palette.json`, cut out the plain background, and slice the result into a sprite sheet.

There are two ways to use it:

- **Sprite Studio** — a local web app with a window, a prompt box, a batch box and a results grid.
- **The command line script** — `sprite-gen.mjs` for scripts and one-off runs.

Both use the same code in `lib/` and the same `CF_ACCOUNT_ID` / `CF_API_TOKEN` lookup. Neither
changes the game, the art files or `data/art-manifest.json`. Output goes to
`tools/sprite-gen/out/` (ignored by git) unless you pass `--out`.

For a local Style LoRA trained on Navi's art pack (SD 1.5, for generation on Nitro), see [`tools/sprite-lora/`](../sprite-lora/README.md).

## Install (one line)

```sh
npm --prefix tools/sprite-gen install
```

This installs one small package, `jpeg-js` (needed to read the JPEG that Workers AI returns).
Everything else uses Node's built-in `fetch`, `fs`, `http` and `zlib`.

## Credentials

The tool reads `CF_ACCOUNT_ID` and `CF_API_TOKEN` from the environment, or from
`tools/sprite-gen/.env` when the environment does not have them.

1. Copy the example file:
   ```sh
   cp tools/sprite-gen/.env.example tools/sprite-gen/.env
   ```
2. Put your Cloudflare account ID and your API token (with Workers AI access) into
   `tools/sprite-gen/.env`:
   ```
   CF_ACCOUNT_ID=your-cloudflare-account-id
   CF_API_TOKEN=your-cloudflare-api-token-with-workers-ai-access
   ```
   Or set them in your shell: `export CF_ACCOUNT_ID=...` and `export CF_API_TOKEN=...`.

`.env` and `out/` are in `tools/sprite-gen/.gitignore`. Never commit a real token.

## Sprite Studio (one-click app on Linux)

Sprite Studio is a small local web app. It serves a page on `http://127.0.0.1:8790` and talks to
the same Node process. The page has a prompt box, kind dropdown, model dropdown, steps field,
clean-up options (pixel size 32/64/128, snap to game palette, cut out background, grid sheet),
a batch box (one prompt per line), a results grid, a dry-run check button that needs no token,
a contact sheet link after a batch, and a button that opens the output folder.

### Install the icon and app entry (on Nitro)

Run this once from the repo root:

```sh
npm --prefix tools/sprite-gen run install-desktop
```

It writes:

- `~/.local/bin/sprite-studio` — the launcher. It starts the server if it is not up, then opens
  `http://127.0.0.1:8790` in an app window with `chromium --app=...` (or `google-chrome`), and
  falls back to `xdg-open` when no Chromium/Chrome is found.
- `~/.local/share/applications/sprite-studio.desktop` — the app entry, named **Sprite Studio**. It
  appears in your apps list.
- `~/.local/share/icons/hicolor/256x256/apps/sprite-studio.png` — a copy of `icon.png`.

The script prints the exact paths it used. It overwrites the same files each time, so it is safe
to run twice. Run it again if you move the repo folder.

Requirements and notes:

- A Linux desktop with **Node.js** and **chromium** or **google-chrome** installed (or `xdg-open`
  for the default browser).
- Generating images needs your `.env` values (`CF_ACCOUNT_ID` and `CF_API_TOKEN`). If they are
  missing, the page shows a clear warning. The dry-run check still works without them.
- The launcher starts the server in the background. Its log is at
  `~/.local/state/sprite-studio/server.log` (`$XDG_STATE_HOME` is used when it is set).
- After editing `.env`, stop the server (or log out and back in) and open Sprite Studio again so
  it reads the new values.

### Run the server by hand

```sh
npm --prefix tools/sprite-gen run studio
```

Then open `http://127.0.0.1:8790` in a browser. Press Ctrl+C to stop.

### Models in the dropdown

These Workers AI text-to-image models accept a plain JSON request (checked against the Cloudflare
model docs on 25 Dec 2026):

| Model | Steps | Notes |
| --- | --- | --- |
| `@cf/black-forest-labs/flux-1-schnell` | 1–8 (default 4) | Default. Returns a base64 JPEG. |
| `@cf/leonardo/lucid-origin` | 1–40 (default 20) | Returns a base64 image. Uses more credit per image. |
| `@cf/leonardo/phoenix-1.0` | 1–50 (default 25) | Returns raw image bytes; the tool handles both shapes. Uses more credit per image. |

The older SDXL models are marked deprecated in the Cloudflare docs, and the flux-2 models need a
multipart request, so they are not in the dropdown.

### The page in short

- **Generate** sends the prompt and settings to `/api/generate` and adds each new image card to
  the results grid with its name, size, PNG link, frames link and `sheet.json` link.
- **Dry-run check** shows the exact request that would be sent, with no network call and no cost.
- **Batch** takes one prompt per line. Each line makes one image with the same settings. Names are
  `01-<first words>`, `02-...` and so on. A batch also writes `contact-sheet.png` and shows an
  **Open contact sheet** link.
- **Open output folder** asks the server to run `xdg-open` on the output folder.
- Errors from Cloudflare are shown on the page with the response text.

## Single prompt (command line)

Run from the repo root:

```sh
node tools/sprite-gen/sprite-gen.mjs --prompt "a round moss slime with sleepy eyes" --kind monster --pixel 64 --palette data/palette.json --cutout --sheet 4x4
```

This writes:

- `tools/sprite-gen/out/sprite.png` — the cleaned 64×64 image;
- `tools/sprite-gen/out/sprite-frames/frame-00.png` … `frame-15.png` — the 4×4 cells;
- `tools/sprite-gen/out/sprite-frames/sheet.json` — cell size, grid size and frame list.

Use `--out tools/sprite-gen/out/monsters` (or any folder) to keep runs apart.

## Batch (command line)

```sh
node tools/sprite-gen/sprite-gen.mjs --batch tools/sprite-gen/batch.example.json --pixel 64 --palette data/palette.json --cutout --out tools/sprite-gen/out/run1
```

`batch.example.json` is a list of entries. Each entry needs `name` and `prompt`, and can have
its own `kind`. A batch writes `<name>.png` for each entry, each frame folder when `--sheet` is
set, and `contact-sheet.png` with every result on one labelled image. Every written path is
printed.

## Flags

| Flag | What it does |
| --- | --- |
| `--prompt "text"` | Generate one image from this prompt. Saved as `sprite.png` (or use `--batch` with a name). |
| `--batch file.json` | Generate every entry in the file: `[{"name": "...", "prompt": "...", "kind": "monster"}]`. `kind` is optional. |
| `--kind KIND` | Prepend a style phrase from `docs/STYLE_GUIDE.md`: `monster`, `item`, `portrait`, `tile` or `character`. In a batch, an entry's own `kind` wins. |
| `--model MODEL` | Workers AI model. Default `@cf/black-forest-labs/flux-1-schnell`. Also works: `@cf/leonardo/lucid-origin` and `@cf/leonardo/phoenix-1.0`. |
| `--steps N` | Diffusion steps. Default `4`. Must fit the model's limit (flux-1-schnell: 1–8, lucid-origin: 1–40, phoenix-1.0: 1–50). |
| `--out DIR` | Output folder. Default `tools/sprite-gen/out/`. |
| `--dry-run` | Print the request(s) the tool would send, then exit. No network call, no cost. Works without credentials. |
| `--pixel N` | Box-downscale so the longest side is `N` px (for example `64`) before the other clean-up steps. |
| `--palette FILE` | Map every pixel to the nearest colour in a palette file, for example `data/palette.json`. |
| `--cutout [TOL]` | Flood-fill the plain background from the four corners to transparent. `TOL` is the colour tolerance, default `32`. |
| `--sheet COLSxROWS` | After clean-up, cut the image into equal cells (for example `4x4`). Saves `frame-NN.png` files and `sheet.json` in `<out>/<name>-frames/`. The image size must divide evenly by the grid. |
| `-h`, `--help` | Show the help text. |

Clean-up runs in this order: `--pixel`, then `--palette`, then `--cutout`, then `--sheet`.
A failed Workers AI call prints the full Cloudflare response and exits with a non-zero code.

## Sprite Animator (in Sprite Studio and on the command line)

The **Sprite Animator** card at the bottom of Sprite Studio turns a still sprite or an existing
sheet into clean animation frames, previews the loop in the browser, and exports sheets in the
engine's layout. It needs no token, no network and no GPU: the motion is procedural pixel motion
(moving limbs, body bob, squash and stretch, hops, lunges, a hurt flash, a collapse and dissolve).

How to use it:

1. Start Sprite Studio (`npm --prefix tools/sprite-gen run studio`) and open
   `http://127.0.0.1:8790`.
2. In **Sprite Animator**, pick a **Source**: a Studio result, an engine sprite (for example
   `Rin` or `Moss Slime`), or upload a PNG still / sheet. Uploading a still builds straight away.
3. Choose the **Kind** (Character, NPC or Enemy), **Frames per row**, output **Name**, preview
   **FPS** and, for a single still, the **Facing** direction.
4. Tick **Sheet grid** when the source is an existing sheet (the engine sources fill the grid in
   for you), and tick **Ground shadow** if you want the 50% dither shadow inside the frames
   (off by default: the engine draws its own shadow).
5. Press **Build & preview**. The canvas plays the chosen **Clip** with **onion skin** (previous
   frame red, next frame blue; toggle on or off), **Pause / Prev / Next**, and an adjustable
   FPS box. The frame strip shows every frame of the clip.
6. Download the sheet PNG, the **GIF** or **APNG** preview, the **contact sheet**, or `anim.json`.
   The **Engine manifest fields** box under the strip shows the JSON snippet to paste into
   `data/art-manifest.json`.

Files are written to `tools/sprite-gen/out/anim/<name>/`: the engine sheet(s), `frames/`,
`preview.gif`, `preview.apng`, `contact-sheet.png` and `anim.json`.

### What each kind makes

| Kind | Sheet layout | Clips |
| --- | --- | --- |
| `character` | 4 rows (down, left, right, up) × 4 or 8 columns of 32×48 cells: 128×192 or 256×192 | `walk-down`, `walk-left`, `walk-right`, `walk-up` |
| `npc` | 4 rows × (walk 4/8 + idle 2 + talk 4) columns of 32×48 cells: 320×192 or 448×192 | `walk-*`, `idle-*`, `talk-*` for each direction |
| `enemy` | `-actions.png`: 4 rows × 4, 6 or 8 columns of 64×64 cells (row 0 idle, row 1 move, row 2 attack, row 3 hurt then death; 256×256 at 4 frames, 512×256 at 8). `-battle.png`: 2 rows (idle + attack) × the same columns: 256×128 at 4 frames | `idle`, `move`, `attack` (4/6/8 frames), `hurt` and `death` (half of the row each) |

Column 0 of every row is the neutral pose: for a sheet source it is the source's column 0, so an
existing engine sheet re-animates without changing its neutral frame. Every written pixel is
snapped to `data/palette.json`, alpha stays hard (0 or 255), and nothing is upscaled smoothly.

A single still has one view, so the other directions are derived and listed in `anim.json`:
`left` / `right` mirror or reuse the front view, and `up` is a back view made from the head
(hair colour, no face). Re-animating an existing 4-direction sheet gives the best four-direction
result.

### Engine manifest fields

`anim.json` holds ready-to-paste fields:

- character / NPC (`kind: "sprite"`): `columns`, `rows`, `rowOrder`, `animFrames`, and for NPCs
  `idleColumns` and `talkColumns`.
- enemy (`kind: "enemy"`): `frames` (the cell list), `idleFrames`, `attackFrames`, and for the
  action sheet also `moveFrames`, `hurtFrames`, `deathFrames`.

The engine helpers in `src/engine/animation.ts` read these fields: `enemyFrameAt` /
`enemyFrameRect` take a fourth `options` argument (`moving`, `hurtStartMs`, `deathStartMs`) for
the move, hurt and death phases, and `characterAnimColumn(def, timeMs, 'idle' | 'move' | 'talk')`
picks the NPC idle and talk columns. The game now uses them everywhere: all four heroes walk with
8-frame sheets, all three NPCs play walk/idle/talk columns, and all 100 enemies (Moss Slime, Gloom
Bat, Hollow Bellringer and 96 Bogey monsters) play idle, move, attack, hurt and death in battle.
Navi's original sheets stay untouched as `image.*` references. Sheets without the new fields keep
the old walk, idle and attack behaviour.

The animator keeps whatever outline colour the source uses, so run
`node scripts/normalize-outline.mjs <sheet-or-dir>` on exported sheets before copying them into
`public/assets/`: it rewrites only dark silhouette-edge pixels to `#0f1031` Abyss Ink. The game
uses 6-frame hero sheets (256×192), 10-column NPC sheets (320×192: walk 4 + idle 2 + talk 4) and
6-column enemy action sheets (384×256, 24 frames, five clips). For a single 64×64 enemy cell, pass
`--sheet 1x1` (with `--kind enemy --frames 6`) so the source is re-animated at 1:1 without box
downscaling.

### Command line

```sh
# One job: an existing sheet, 8-frame walk
node tools/sprite-gen/anim.mjs --source public/assets/sprites/rin.png --sheet 4x4 --kind character --frames 8 --name rin8 --clip walk-down --fps 8

# One still: NPC with walk, idle and talk columns
node tools/sprite-gen/anim.mjs --source public/assets/sprites/shopkeep.png --kind npc --name tilda --facing down --clip talk-down

# One still: enemy action sheet + battle sheet
node tools/sprite-gen/anim.mjs --source my-slime.png --kind enemy --frames 4 --name slime --clip attack --fps 10 --shadow

# Batch
node tools/sprite-gen/anim.mjs --batch tools/sprite-gen/anim-batch.example.json
```

`--help` lists every flag. Output goes to `tools/sprite-gen/out/anim/<name>/` unless `--out DIR`
is given. In a batch file, `source` paths are relative to the batch file. See
`anim-batch.example.json`; an npm shortcut also exists: `npm --prefix tools/sprite-gen run anim`
(extra arguments go after `--`, for example `-- --help`).

The research behind the animator (how pixel artists animate today, which tools and techniques
were used or skipped) is in [`tools/sprite-anim/RESEARCH.md`](../sprite-anim/RESEARCH.md), with
screenshots in [`tools/sprite-anim/screenshots/`](../sprite-anim/screenshots/).

### Limits

- Procedural motion only: no drawn in-betweens, no bones or mesh rig, no AI frames. The looks
  that work best are the cel-shaded slime/bat style and re-animated engine sheets.
- The derived back view for a single front-facing humanoid still is rough (it reads as the back
  of the head but keeps the body shape).
- GIF previews keep the 20 ms frame delay floor of browsers; the APNG keeps exact millisecond
  delays. Both loop; an attack/hurt/death preview plays its frames once and holds the last frame.
- `anim.json` is a helper file; the tool does not edit `data/art-manifest.json` for you.

## Icon

`tools/sprite-gen/icon.png` is a 256×256 pixel-art icon (a slate-green sprite slime on a dark
tile). It is drawn in code by `make-icon.mjs`, not by Workers AI. To redraw it:

```sh
npm --prefix tools/sprite-gen run icon
npm --prefix tools/sprite-gen run install-desktop
```

## Cost

Each image costs a small amount of Workers AI credit (Cloudflare measures it in **Neurons**).
Workers AI includes **10,000 free Neurons per day**; use above that is billed on your paid
Workers plan. A batch of N images uses N image generations. `--dry-run` and the studio dry-run
check cost nothing, and the unit tests never call Workers AI. `lucid-origin` and `phoenix-1.0`
cost more per image than `flux-1-schnell`; check the Cloudflare model pages for current prices.

## Tests

```sh
npm --prefix tools/sprite-gen test
```

The tests use Node's built-in test runner and a generated test image. They cover palette mapping,
grid slicing, background cutout, box-downscale, PNG round-trip, contact sheets, and the Sprite
Studio endpoints (page load, status, dry-run, validation errors, missing credentials, 404s, and a
mocked generate run with a stubbed `fetch`). `tests/anim.test.mjs` covers the Sprite Animator:
neutral poses, sheet layouts and sizes, NPC walk/idle/talk columns, enemy move/hurt/death frames,
the ground shadow, APNG and GIF structure, the `/api/anim/sources` and `/api/anim/build`
endpoints, uploads, error messages and the command line. They do not need the network or
credentials.
