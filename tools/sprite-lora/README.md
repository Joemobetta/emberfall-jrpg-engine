# Emberfall style LoRA

A Stable Diffusion 1.5 style LoRA trained on **Navi's final unified art pack** in `public/assets/`.
New characters, NPCs and monsters come out in the same pixel-art look: 32-colour twilight palette,
dark ink outline, flat stepped shading, hard edges, readable silhouettes.

**Trigger word:** `emberfall_sprite`

![Training crops](../../docs/screenshots/lora-dataset.jpg)

The contact sheet of all 239 training crops is at
[`docs/screenshots/lora-dataset.jpg`](../../docs/screenshots/lora-dataset.jpg).

## Why SD 1.5 (and not SDXL or FLUX)

- Nitro's GPU is a **GTX 1650 with 4 GB VRAM**. SD 1.5 is the safe base for that card: small U-Net,
  fp16 weights, and the optional local test script can sample 512 px images with CPU offload.
  SDXL and FLUX need 8–16 GB even for a small LoRA.
- SD 1.5 is trained at **512 px**, which matches the upscaled 32×48, 64×64 and 96×96 game frames.
  The pixel grid stays the same as the training crops.
- SD 1.5 learns a flat, limited-colour pixel style well from a small set (239 images), and the
  result runs in most free tools for SD 1.5. Training is free on a Kaggle T4 or P100 (16 GB), so
  the 4 GB card only has to run the model, not train it.

## The training set

`dataset/` holds **239 PNG images** and **239 caption files**:

| Type | Source | Crops |
| --- | --- | --- |
| Walk frames (`walk-*.png`) | 7 walk sheets, 4×4 frames of 32×48 (`sprites/rin`, `mira`, `tobin`, `sable`, `elder`, `shopkeep`, `innkeep`) | 112 |
| Portraits (`portrait-*.png`) | 7 portraits, 96×96 (`portraits/*.png`) | 7 |
| Animated enemy frames (`enemy-*-idle-*`, `enemy-*-attack-*`) | 3 animated sheets, 256×256, 4×4 of 64×64 (`sprites/enemies-anim/`): idle row 0 and attack row 2 | 24 |
| Monsters (`enemy-mon-*.png`) | 12 Bogey monster sheets, 256×128, 4×2 of 64×64 (`sprites/enemies-bogey/`), one monster per cell | 96 |

**Left out on purpose:** tilesets, props (`sprites/props.png`), buildings, UI, icons, backgrounds,
and the static reference sheet `sprites/enemies.png` (its three cells are the first idle frame of
the animated enemies, so they would be duplicates).

**How each crop is made**

- The frame is cut at native size from the sheet.
- It is scaled with **whole-number nearest-neighbour** (`32×48 ×10 = 320×480`, `64×64 ×8 = 512×512`,
  `96×96 ×5 = 480×480`) so every art pixel stays a crisp square block.
- It is centred on a flat **512×512** canvas filled with palette colour `#6b7280` Steel Blue-Grey.
  This gives every image the same size for SD 1.5 and a flat backdrop behind the transparent
  sprites. Captions say "flat steel-grey background".
- Caption format (one `.txt` per image, same name):
  `emberfall_sprite, <character or monster>, <short description>, <pose or frame>, <fixed style words>`
  For example:
  `emberfall_sprite, Rin, a young hero with spiky brown hair and a teal cloak, facing left, walking, frame 3 of 4, pixel art, twilight fantasy palette, 32-colour master palette, dark ink outline, flat stepped shading, hard edges, flat steel-grey background`
- The fixed style words are the same on every caption:
  `pixel art, twilight fantasy palette, 32-colour master palette, dark ink outline, flat stepped shading, hard edges, flat steel-grey background`

**Upload file:** `emberfall-lora-dataset.zip` (beside `dataset/`, flat: all PNGs and `.txt` files).
`dataset-stats.json` holds the counts, the style words and the source list.

### Rebuild and check

The image is built from `public/assets/` through `data/art-manifest.json`. Nothing in the game or
the art files is changed.

```sh
node tools/sprite-lora/build-dataset.mjs        # dataset/ + emberfall-lora-dataset.zip + dataset-stats.json
node tools/sprite-lora/verify-dataset.mjs       # counts, images, captions, zip, notebook, no secrets
node tools/sprite-lora/make-contact-sheet.mjs   # docs/screenshots/lora-dataset.jpg (needs tools/sprite-gen/node_modules)
```

`build-dataset.mjs` and `verify-dataset.mjs` reuse `tools/sprite-gen/lib/png.mjs`; the contact sheet
uses `makeContactSheet` from `tools/sprite-gen/lib/image.mjs` and `jpeg-js`, so run
`npm --prefix tools/sprite-gen install` once first.

## Train on a free Kaggle GPU

If Kaggle refuses your account ("Your account is too new to run notebooks"), use the Colab
notebook instead: see [Train on Google Colab](#train-on-google-colab-free-t4-gpu) and [`COLAB.md`](COLAB.md).

You need a free Kaggle account and a phone number for GPU access. Training takes about 30–60 minutes.

1. **Create a Kaggle account.** Go to <https://www.kaggle.com> and choose **Sign in with Google**
   (or Register with email).
2. **Verify your phone number.** Click your avatar → **Settings** → **Phone verification** and enter
   the code. Without this, the GPU accelerator is locked.
3. **Upload the dataset.** Go to **Create → New Dataset** (or on the notebook: **Add Input → Upload →
   New Dataset**), drag in `emberfall-lora-dataset.zip`, give it a name (for example
   `emberfall-lora-dataset`), choose **Create**, and wait until it says Ready.
4. **Create the notebook.** Go to **Create → New Notebook**, then **File → Import Notebook** and
   upload `tools/sprite-lora/train-lora.ipynb`. (Or open a blank notebook and paste the cells.)
5. **Attach the dataset.** In the notebook: **Add Input → Your Datasets → emberfall-lora-dataset → Add**.
6. **Turn on the GPU.** **Settings → Accelerator → GPU T4 x2** (or **GPU P100**). Turn
   **Settings → Internet → On** (the notebook downloads kohya sd-scripts and SD 1.5).
7. **Run All.** The cells check the GPU, unpack the dataset, install kohya sd-scripts `v0.13.1`,
   download the SD 1.5 fp16 checkpoint, train, and copy the result.
8. **Download the LoRA.** Open the **Output** panel, `/kaggle/working`, and download
   `emberfall-style.safetensors`. Earlier snapshots (`lora/emberfall-style-000005.safetensors`,
   `lora/emberfall-style-000010.safetensors`) are there too if the last epoch is too stiff.

Training log: `/kaggle/working/train.log` (in the Output panel).

### What the notebook trains

| Setting | Value |
| --- | --- |
| Base model | SD 1.5 fp16, `v1-5-pruned-emaonly-fp16.safetensors` (public download, no token) |
| Script | kohya sd-scripts `v0.13.1`, `train_network.py`, `networks.lora` |
| Rank / alpha | `--network_dim=16` / `--network_alpha=16` |
| Learning rate | `1e-4`, cosine schedule, AdamW8bit (`weight_decay=0.01`) |
| Text encoder | trained (no `--network_train_unet_only`) |
| Precision | `fp16` mixed precision, fp16 save, `--no_half_vae` |
| Memory | `--gradient_checkpointing`, batch 2 × accumulation 2, `--cache_latents`, `--sdpa` |
| Resolution | 512×512, buckets off-range disabled (all images are 512×512) |
| Captions | `.txt`, `--keep_tokens=1` keeps `emberfall_sprite` first |
| Epochs | 15 about 896 steps; snapshot every 5 epochs |
| Output | `/kaggle/working/emberfall-style.safetensors` |

If Kaggle runs out of memory, change `--train_batch_size=2` to `--train_batch_size=1` in the
training cell and run the cell again.

## Train on Google Colab (free T4 GPU)

`train-lora-colab.ipynb` trains the same SD 1.5 LoRA with the same settings on Colab's free T4
GPU (about 45 minutes, inside the ~90 minute free session limit). It needs only a normal Google
account and no payment. It downloads `emberfall-lora-dataset.zip` from this public repo itself,
so there is nothing to upload, and it saves `/content/emberfall-style.safetensors`, a 2×2 sample
grid and `/content/emberfall-lora.zip` for one-click download. A short Drive cell copies the files
to `My Drive/emberfall-lora/`.

Step-by-step instructions: [`COLAB.md`](COLAB.md). Short version:

1. Download `train-lora-colab.ipynb` from the repo to your computer.
2. Go to <https://colab.research.google.com>, sign in with a normal Google account, and upload the
   notebook (**File → Upload notebook**).
3. **Runtime → Change runtime type → T4 GPU → Save.**
4. **Runtime → Run all** and allow Drive if asked.
5. Open the **Files** panel on the left, right-click `/content/emberfall-lora.zip`, and choose
   **Download**.

If the train cell stops before epoch 15 while the session is open, run the results cell again: it
picks the last saved snapshot (epoch 5, 10 or 15) from `/content/lora` and prints which one it
used. If the whole session ends, the Colab machine is wiped, so run the Drive cell right after
training to keep a copy.

## Optional: test on Nitro (GTX 1650, 4 GB)

Put the trained file at `tools/sprite-lora/emberfall-style.safetensors` and install the Python
packages in a local environment:

```sh
python -m venv tools/sprite-lora/.venv
tools/sprite-lora/.venv/bin/pip install -r tools/sprite-lora/requirements-local.txt
```

Then generate:

```sh
tools/sprite-lora/.venv/bin/python tools/sprite-lora/test_local.py --subject "a round moss slime with sleepy eyes" --count 2
tools/sprite-lora/.venv/bin/python tools/sprite-lora/test_local.py --subject "a hooded lantern keeper" --pose "standing, facing the viewer" --size 384 --count 4
```

PNGs are written to `tools/sprite-lora/out/` (ignored by git). The script uses the same prompt
template as the training captions:

```
emberfall_sprite, <subject>, <pose>, pixel art, twilight fantasy palette, 32-colour master palette, dark ink outline, flat stepped shading, hard edges, flat steel-grey background
```

Options: `--lora`, `--base-model` (diffusers id or local folder, default
`stable-diffusion-v1-5/stable-diffusion-v1-5`), `--steps 25`, `--guidance 7`, `--seed 42`,
`--size 512`, `--lora-scale 1.0`, `--out`, `--cpu`.

On the 4 GB card the script uses fp16, `enable_model_cpu_offload()`, VAE slicing/tiling and
attention slicing. **Not tested on the GTX 1650** — the machine that built this folder has no CUDA
GPU. If CUDA reports out of memory, use `--size 384` and close the browser.

## Files

| File | Purpose |
| --- | --- |
| `dataset/` | 239 PNG crops (512×512) and 239 caption `.txt` files |
| `emberfall-lora-dataset.zip` | The same 478 files flat, for Kaggle upload |
| `dataset-stats.json` | Counts, trigger word, style words, source list |
| `build-dataset.mjs` | Cuts, upscales and captions the crops from `public/assets/`, builds the zip |
| `verify-dataset.mjs` | Checks counts, images, captions, zip, notebook JSON and secrets |
| `make-contact-sheet.mjs` | Writes `docs/screenshots/lora-dataset.jpg` |
| `train-lora.ipynb` | Kaggle notebook: installs sd-scripts, trains SD 1.5 LoRA, saves the file |
| `train-lora-colab.ipynb` | Colab notebook (free T4 GPU): same LoRA, same settings, downloads the dataset from the public repo, saves a sample grid and a zip, optional Drive copy |
| `COLAB.md` | Step-by-step Google Colab instructions and early-stop notes |
| `test_local.py` | Optional diffusers sampling script for Nitro |
| `requirements-local.txt` | Python packages for `test_local.py` |
| `out/` | Local test images (ignored by git) |

## Notes

- The training set is small (239 images) and all frames are on a flat backdrop. Generated images
  inherit that look: a single figure on a flat steel-grey background, ready to cut out and scale
  down for the game.
- The Bogey monsters (96 crops) and the 3 demo enemies (24 crops) are single-cell battle poses, so
  their captions only say "neutral battle pose" or "idle/attack frame". They teach the palette,
  the outline and the shading, not extra walk cycles.
- The 112 walk frames are 7 characters × 4 directions × 4 frames. They teach the head-to-body
  proportions of heroes and NPCs in all four facing rows.
- Training is untested here: Kaggle, Colab and Workers AI are not reachable from the machine
  that built this folder. The dataset and both notebooks (`train-lora.ipynb` and
  `train-lora-colab.ipynb`) were validated locally with `node tools/sprite-lora/verify-dataset.mjs`.
- `verify-dataset.mjs` checks the Colab notebook too: valid JSON, Python syntax of each code cell,
  `bash -n` on its `train.sh`, the same training settings as the Kaggle notebook, no `/kaggle/`
  paths, no torch reinstall, and no token or key.
