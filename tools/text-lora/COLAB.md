# Train the Joegetta Mobetta writing LoRA on Google Colab (free T4 GPU)

`train-lora-colab.ipynb` trains a small LoRA for Joseph Goree's business writing on top of
`Qwen/Qwen2.5-1.5B-Instruct`.

- It needs a **normal Google account** (for example a Gmail account) and **no payment**. Colab is
  free. The free tier gives a T4 GPU (16 GB VRAM) for about 90 minutes per session in blocks.
- Training takes about **10–20 minutes** on a T4: about 5 minutes to install the packages and
  download Qwen2.5-1.5B (about 3 GB), then about 5–10 minutes for 3 epochs (about 27 steps).
- The notebook uses no token, key or account name. It downloads `joemobetta-writing-dataset.zip`
  from the public repo itself, so there is nothing to upload.
- If Colab offers only a CPU, wait and try again later, or use another Google account. The T4 GPU
  is free, but it is not always free at busy times.

## Steps

1. **Download the notebook from the repo.** Open
   <https://github.com/Joemobetta/emberfall-jrpg-engine/blob/main/tools/text-lora/train-lora-colab.ipynb>,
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
   - **Install cell:** installs `peft`, `trl`, `transformers`, `datasets`, `accelerate` and
     `bitsandbytes`. It keeps Colab's preinstalled torch with CUDA.
   - **Dataset cell:** downloads `joemobetta-writing-dataset.zip` from the public repo and unzips
     `dataset.jsonl` to `/content/dataset` (68 examples). If the zip link fails, it reads
     `dataset.jsonl` from the repo directly.
   - **Train cell:** loads Qwen2.5-1.5B in fp16, wraps it with a rank-16 LoRA, and trains 3 epochs
     with `peft` + `trl` `SFTTrainer`. The full transcript shows in Colab; each epoch saves a
     checkpoint in `/content/lora`.
   - **Results cell:** copies the adapter to `/content/joemobetta-writing-lora/`, writes
     `/content/joemobetta-writing-samples.txt` (base model vs LoRA on 3 prompts), and zips the
     adapter and samples into `/content/joemobetta-writing-lora.zip`.
   - **Drive cell (optional):** mounts Google Drive and copies the zip and samples to
     `My Drive/joemobetta-writing-lora/`.
7. **Download the adapter.** Open the **Files** panel on the left → `/content` → right-click
   `joemobetta-writing-lora.zip` → **Download** (one click). The zip holds the adapter folder
   `joemobetta-writing-lora/` (`adapter_config.json`, `adapter_model.safetensors`) and
   `joemobetta-writing-samples.txt`. If you ran the Drive cell, the same files are in
   **My Drive → joemobetta-writing-lora**.
8. **Try it locally (optional).** Unzip `joemobetta-writing-lora/` into
   `tools/text-lora/joemobetta-writing-lora/` and run `test_local.py` on Nitro, as described in
   [README.md](README.md).

## If Colab stops early

The train cell saves a checkpoint after every epoch in `/content/lora` (`checkpoint-*`), and each
checkpoint holds its own adapter files.

- If the train cell stops before epoch 3 (you pressed Stop, or an error) and the session is still
  open, run the **Results cell** again: it picks the last saved checkpoint and copies it to
  `/content/joemobetta-writing-lora/`. It prints which checkpoint it used.
- If the whole session ends, the Colab machine is wiped and `/content` is lost. Run the **Drive
  cell** as soon as the Results cell finishes so you keep a copy.
- A full 3-epoch run takes about 10–20 minutes and fits inside the ~90 minute free window. Keep the
  tab open and connected during training.

## Settings

| Setting | Value |
| --- | --- |
| Base model | `Qwen/Qwen2.5-1.5B-Instruct` (public, Apache-2.0, no token) |
| Method | `peft` `LoraConfig` + `trl` `SFTTrainer` (`SFTConfig`, TRL 1.20 API) |
| Rank / alpha / dropout | 16 / 32 / 0.05 |
| Target modules | `q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, `down_proj` |
| Learning rate | `2e-4`, cosine schedule, 3% warmup, weight decay 0.01 |
| Batch | 1 per device × gradient accumulation 8 |
| Precision | fp16 (the T4 has no native bf16) |
| Optimizer | `paged_adamw_8bit` |
| Epochs / seed | 3 / 42 |
| Max sequence length | 1024 tokens, packing off |
| Output | `/content/joemobetta-writing-lora/`, `/content/joemobetta-writing-samples.txt`, `/content/joemobetta-writing-lora.zip` |

Prompt template for new copy:

```
system: Joegetta Mobetta business writing. Write business copy and messages for Joegetta Mobetta LLC, owner-operated lawn care and exterior maintenance in Gladstone, the Northland, and Greater Kansas City. Write in the voice of the owner, Joseph Goree: plain words, friendly, local, short sentences.
user: <the copy or message you need>
```

If the GPU runs out of memory, change `per_device_train_batch_size=1` and
`gradient_accumulation_steps=8` in the train cell to batch 1 × accumulation 4, or shorten
`max_length` to 768, and run the cell again.

## Notes

- The notebook was checked here for valid JSON, Python syntax, current `peft` + `trl` `SFTTrainer`
  usage, matching settings and no secrets (`node tools/text-lora/verify-dataset.mjs`). **It was not
  run on Colab from the build machine**, so the first real run is the test. If a cell fails, read
  the error and the cell output in Colab.
- If the sample generation in the Results cell fails, it prints the error and still zips the
  adapter.
