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
mocked generate run with a stubbed `fetch`). They do not need the network or credentials.
