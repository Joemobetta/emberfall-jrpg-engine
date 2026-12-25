# Sprite generator

A small Node tool for the Golden Engine (Emberfall). It asks Cloudflare Workers AI
(`@cf/black-forest-labs/flux-1-schnell` by default) for an image, saves it as a PNG, and can
clean it up for the game: downscale to pixel-art size, snap colours to `data/palette.json`,
cut out the plain background, and slice the result into a sprite sheet.

It does not change the game, the art files or `data/art-manifest.json`. Output goes to
`tools/sprite-gen/out/` (ignored by git) unless you pass `--out`.

## Install (one line)

```sh
npm --prefix tools/sprite-gen install
```

This installs one small package, `jpeg-js` (needed to read the JPEG that Workers AI returns).
Everything else uses Node's built-in `fetch`, `fs` and `zlib`.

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

## Single prompt

Run from the repo root:

```sh
node tools/sprite-gen/sprite-gen.mjs --prompt "a round moss slime with sleepy eyes" --kind monster --pixel 64 --palette data/palette.json --cutout --sheet 4x4
```

This writes:

- `tools/sprite-gen/out/sprite.png` — the cleaned 64×64 image;
- `tools/sprite-gen/out/sprite-frames/frame-00.png` … `frame-15.png` — the 4×4 cells;
- `tools/sprite-gen/out/sprite-frames/sheet.json` — cell size, grid size and frame list.

Use `--out tools/sprite-gen/out/monsters` (or any folder) to keep runs apart.

## Batch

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
| `--model MODEL` | Workers AI model. Default `@cf/black-forest-labs/flux-1-schnell`. |
| `--steps N` | Diffusion steps. Default `4`. |
| `--out DIR` | Output folder. Default `tools/sprite-gen/out/`. |
| `--dry-run` | Print the request(s) the tool would send, then exit. No network call, no cost. Works without credentials. |
| `--pixel N` | Box-downscale so the longest side is `N` px (for example `64`) before the other clean-up steps. |
| `--palette FILE` | Map every pixel to the nearest colour in a palette file, for example `data/palette.json`. |
| `--cutout [TOL]` | Flood-fill the plain background from the four corners to transparent. `TOL` is the colour tolerance, default `32`. |
| `--sheet COLSxROWS` | After clean-up, cut the image into equal cells (for example `4x4`). Saves `frame-NN.png` files and `sheet.json` in `<out>/<name>-frames/`. The image size must divide evenly by the grid. |
| `-h`, `--help` | Show the help text. |

Clean-up runs in this order: `--pixel`, then `--palette`, then `--cutout`, then `--sheet`.
A failed Workers AI call prints the full Cloudflare response and exits with a non-zero code.

## Cost

Each image costs a small amount of Workers AI credit (Cloudflare measures it in **Neurons**).
Workers AI includes **10,000 free Neurons per day**; use above that is billed on your paid
Workers plan. A batch of N images uses N image generations. `--dry-run` costs nothing, and the
unit tests never call Workers AI.

## Tests

```sh
npm --prefix tools/sprite-gen test
```

The tests use Node's built-in test runner and a generated test image. They cover palette mapping,
grid slicing, background cutout, box-downscale, PNG round-trip and contact sheets. They do not
need the network or credentials.
