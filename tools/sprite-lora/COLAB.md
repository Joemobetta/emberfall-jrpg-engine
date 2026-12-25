# Train the Emberfall style LoRA on Google Colab (free T4 GPU)

Use this if Kaggle blocks your account ("Your account is too new to run notebooks").
The notebook `train-lora-colab.ipynb` trains the same SD 1.5 LoRA with the same settings as
`train-lora.ipynb` (the Kaggle notebook).

- It needs a **normal Google account** (for example a Gmail account) and **no payment**. Colab is
  free. The free tier gives a T4 GPU (16 GB VRAM) for about 90 minutes per session in blocks.
- Training takes about **45 minutes** on a T4: about 5 minutes to install sd-scripts and download
  SD 1.5, then about 35–40 minutes for 15 epochs (about 896 steps).
- The notebook uses no token, key or account name. It downloads `emberfall-lora-dataset.zip` from
  the public repo itself, so there is nothing to upload.
- If Colab offers only a CPU, wait and try again later, or use another Google account. The T4 GPU
  is free, but it is not always free at busy times.

## Steps

1. **Download the notebook from the repo.** Open
   <https://github.com/Joemobetta/emberfall-jrpg-engine/blob/main/tools/sprite-lora/train-lora-colab.ipynb>,
   click the download button (or **Raw → Save as**) and save `train-lora-colab.ipynb` on your
   computer.
2. **Open Colab.** Go to <https://colab.research.google.com> and sign in with your normal Google
   account. No payment is needed.
3. **Upload the notebook.** **File → Upload notebook → Upload** and choose
   `train-lora-colab.ipynb`. (Or **File → Open notebook → Upload**.)
4. **Pick the GPU.** **Runtime → Change runtime type → Hardware accelerator: T4 GPU → Save.**
5. **Run all.** **Runtime → Run all** (or Ctrl+F9). If a pop-up asks to allow Drive, click
   **Connect to Google Drive** (or **Cancel** — the Drive cell is optional).
6. **Wait.** Keep the tab open. The cells run in order:
   - **Install cell:** clones kohya sd-scripts `v0.13.1`, installs its packages (it keeps Colab's
     preinstalled torch with CUDA), downloads SD 1.5 fp16 (about 2.0 GB).
   - **Dataset cell:** downloads `emberfall-lora-dataset.zip` from the public repo and unzips it to
     `/content/dataset` (239 images + 239 captions). If the zip link fails, it fetches each file
     from the raw URL.
   - **Train cell:** writes `/content/train.sh` and runs it. The full log goes to
     `/content/train.log`; only the last lines are printed.
   - **Results cell:** copies the LoRA to `/content/emberfall-style.safetensors`, makes a 2×2
     sample grid, writes `/content/emberfall-lora.zip`, and prints the last trained step and the
     file size.
   - **Drive cell (optional):** mounts Google Drive and copies the LoRA, the sample grid and the
     zip to `My Drive/emberfall-lora/`.
7. **Download the LoRA.** Open the **Files** panel on the left → `/content` → right-click
   `emberfall-lora.zip` → **Download** (one click). The zip holds `emberfall-style.safetensors` and
   the sample grid `emberfall-lora-sample.jpg`. If you ran the Drive cell, the same files are in
   **My Drive → emberfall-lora**.
8. **Try it locally (optional).** Put `emberfall-style.safetensors` at
   `tools/sprite-lora/emberfall-style.safetensors` and run `test_local.py` on Nitro, as described
   in [README.md](README.md).

## If Colab stops early

The train cell saves a snapshot every 5 epochs in `/content/lora`:
`emberfall-style-000005.safetensors`, `emberfall-style-000010.safetensors`,
`emberfall-style-000015.safetensors`. After epoch 15 it also writes the final file
`emberfall-style.safetensors`.

- If the train cell stops before epoch 15 (you pressed Stop, or an error) and the session is still
  open, run the **Results cell** again: it picks the last saved snapshot and copies it to
  `/content/emberfall-style.safetensors`. It prints which file it used.
- If the whole session ends, the Colab machine is wiped and `/content` is lost. Run the **Drive
  cell** as soon as the Results cell finishes so you keep a copy.
- A full 15-epoch run takes about 45 minutes and fits inside the ~90 minute free window. Keep the
  tab open and connected during training.

## Settings (same as the Kaggle notebook)

| Setting | Value |
| --- | --- |
| Base model | SD 1.5 fp16, `v1-5-pruned-emaonly-fp16.safetensors` (public download, no token) |
| Script | kohya sd-scripts `v0.13.1`, `train_network.py`, `networks.lora` |
| Rank / alpha | 16 / 16 |
| Learning rate | `1e-4`, cosine schedule, AdamW8bit (`weight_decay=0.01`) |
| Text encoder | trained (no `--network_train_unet_only`) |
| Precision | fp16 mixed precision, fp16 save, `--no_half_vae` |
| Memory | `--gradient_checkpointing`, batch 2 × accumulation 2, `--cache_latents`, `--sdpa` |
| Resolution | 512×512 |
| Captions | `.txt`, `--keep_tokens=1` keeps `emberfall_sprite` first |
| Epochs | 15 about 896 steps; snapshot every 5 epochs, seed 42 |
| Output | `/content/emberfall-style.safetensors`, `/content/emberfall-lora-sample.jpg`, `/content/emberfall-lora.zip` |

Prompt template for new art:

```
emberfall_sprite, <character or monster>, <pose>, pixel art, twilight fantasy palette, 32-colour master palette, dark ink outline, flat stepped shading, hard edges, flat steel-grey background
```

If the GPU runs out of memory, change `--train_batch_size=2` to `--train_batch_size=1` in the
train cell and run it again.

## Notes

- The notebook was checked here for valid JSON, Python syntax, `bash -n` on `train.sh`, matching
  training settings and no secrets (`node tools/sprite-lora/verify-dataset.mjs`). **It was not run
  on Colab from the build machine**, so the first real run is the test. If a cell fails, read the
  error and check `/content/train.log` in the Files panel.
- If the sample grid cell fails (for example a diffusers problem), it is skipped with a message
  and the LoRA is still saved and zipped.
