# Joegetta Mobetta writing LoRA

A small writing LoRA in the voice of **Joseph Goree**, owner of Joegetta Mobetta LLC
(lawn care and exterior maintenance in Gladstone, the Northland, and Greater Kansas City,
<https://joemobetta.com>). Train it free on Google Colab, then run it on Nitro.

**Trigger (system prompt):**

```
Joegetta Mobetta business writing. Write business copy and messages for Joegetta Mobetta LLC, owner-operated lawn care and exterior maintenance in Gladstone, the Northland, and Greater Kansas City. Write in the voice of the owner, Joseph Goree: plain words, friendly, local, short sentences.
```

**The training set has 68 examples.** Every answer is text Joseph actually wrote. No samples were
invented or written by AI.

## The training set

`dataset.jsonl` holds **68 chat examples** (17,891 characters of Joseph's answers). Each line is
one example: `system` (the trigger above), `user` (a short task, for example
`Write the home page hero for Joegetta Mobetta.`), and `assistant` (Joseph's real words).

| Source | Where it came from | Examples |
| --- | --- | --- |
| joemobetta.com site copy | `github.com/Joemobetta/joemobetta-site`, `public/{index,services,request,projects,reviews}.html` | 59 |
| Forest team chat (owner messages) | Forest team chat in Supabase project `snkmrmjqdkwkqkexhuvf`: `team_messages` (Team chat) and the older `jm_messages`, written by Joseph Goree (`joseph@joemobetta.com`, owner) | 5 |
| Porchlight posts | <https://porchlight.fun> public state, posts by user `usr_1794490978139` (`joseph goree`) | 2 |
| Porchlight marketplace listing | Same public state, Joseph's overgrowth removal listing (title, rate and his "Key Highlights" words only; the app template lines are removed) | 1 |
| Sent email | Gmail `smokeys328@gmail.com`, SENT folder, message `1a1ecc0f5e619a3e` (one short friendly reply) | 1 |

By kind: 32 site copy sections, 16 FAQ answers, 11 service sections, 5 team messages, 2 Porchlight
posts, 1 marketplace listing, 1 email.

### Sources that were not reachable or had nothing usable

- **Sent business email from `joseph@joemobetta.com` is missing.** The connected Gmail account
  (`smokeys328@gmail.com`) has only 19 sent messages in total, mostly sign-up codes, personal
  notes and one-line test sends. Only one message was usable. No business inbox is connected.
- **Porchlight digest / news copy written by Joseph is missing.** All 57 public `newsItems` are
  authored by "Bogey" (an agent), and the Porchlight `neighbor_posts`, local event and favorite
  tables in Supabase are empty. No digest copy written by Joseph was found.
- **Short fragments were cut on purpose:** the Porchlight posts "Leaf Removal!" and "Joegetta
  Mobetta again!", and the "Mulching and stick removal" marketplace listing (template and one short
  line only).
- **Most Forest team chat messages were left out on purpose.** Joseph wrote 33 non-empty messages
  in the team chat plus 2 text messages in the older admin chat. The 5 kept ones are about the
  business, the website and the team. The other 30 were left out: game-development instructions
  (Sunderfront, Eggclash API, GBA emulator, a Minecraft guide), short replies, an empty attachment
  message, a duplicate Sticky Story note, and the big Sticky Story HTML paste (its copy is already
  in the joemobetta.com page text).
- One FAQ answer ("What is included in a mow?") appears on both the home page and the services
  page; the duplicate is dropped.

**The count is 68, not a few hundred.** That is all of Joseph's real writing that could be reached
from the sources above. The set was not padded with AI-written text. Adding more real writing later
(for example sent business email, more Porchlight posts, or more team-chat messages about customer
work) means new entries in `sources/` and a rebuild.

**How each example is made**

- The words are copied verbatim from the sources (the site HTML is turned into text; only the
  customer review quotes, the form field labels, the work-gallery captions, the page eyebrows and
  the button labels are left out).
- The task line in `user` is a short wrapper written for this dataset, so the model knows what
  piece to write. It is not part of the answer.
- Responses under 60 characters or over 4,000 characters are dropped, and exact duplicates are
  dropped. The dropped list is recorded in `dataset-stats.json`.
- Snapshot of the sources: `sources/site-copy.json`, `sources/forest-chat.json`,
  `sources/porchlight.json`, `sources/email.json` (snapshots taken 2026-12-25).

**Upload file:** `joemobetta-writing-dataset.zip` (beside `dataset.jsonl`, flat: one file,
`dataset.jsonl`). `dataset-stats.json` holds the counts, the trigger, the source list, the dropped
items and the missing sources.

### Rebuild and check

```sh
node tools/text-lora/build-dataset.mjs     # dataset.jsonl + dataset-stats.json + joemobetta-writing-dataset.zip
node tools/text-lora/verify-dataset.mjs    # format, verbatim check against sources, zip, notebook, no secrets
```

Nothing in the game, the site repo, the Forest chat or the Porchlight state is changed.

## Why Qwen2.5-1.5B-Instruct

- **Nitro's GPU is a GTX 1650 with 4 GB VRAM.** Qwen2.5-1.5B-Instruct has 1.5 billion parameters:
  fp16 weights are about 3 GB, and in 4-bit they are about 1 GB. `test_local.py` loads it in 4-bit
  on CUDA, so the 4 GB card can run it. A 7B model needs about 14 GB in fp16 and will not fit.
- **No token or license click.** Qwen2.5-1.5B-Instruct is public and Apache-2.0 on Hugging Face, so
  Colab can download it with no login. Llama 3.2 1B is gated and needs a Hugging Face token and
  license acceptance.
- **Good at short instruct writing and chat format.** Qwen2.5-1.5B-Instruct follows a system
  prompt and a short task well, which is what this dataset uses. Qwen2.5-0.5B works too (change
  `BASE` in the notebook and `--base-model` in `test_local.py`) and is lighter on the 4 GB card.
- Training happens free on Colab's T4 (16 GB); the 4 GB card only has to run the model, not train
  it.

## Train on Google Colab (free T4 GPU)

`train-lora-colab.ipynb` trains the LoRA on Colab's free T4 GPU in about 10–20 minutes. It needs
only a normal Google account and no payment. It downloads `joemobetta-writing-dataset.zip` from
this public repo itself, so there is nothing to upload, and it saves:

- `/content/joemobetta-writing-lora/` — the adapter (`adapter_config.json`,
  `adapter_model.safetensors`)
- `/content/joemobetta-writing-samples.txt` — base model vs LoRA on 3 sample prompts
- `/content/joemobetta-writing-lora.zip` — the adapter folder plus the samples, for one-click
  download

A short Drive cell copies the zip and samples to `My Drive/joemobetta-writing-lora/`.

Step-by-step instructions: [`COLAB.md`](COLAB.md). Short version:

1. Download `train-lora-colab.ipynb` from the repo to your computer.
2. Go to <https://colab.research.google.com>, sign in with a normal Google account, and upload the
   notebook (**File → Upload notebook**).
3. **Runtime → Change runtime type → T4 GPU → Save.**
4. **Runtime → Run all** and allow Drive if asked.
5. Open the **Files** panel on the left, right-click `/content/joemobetta-writing-lora.zip`, and
   choose **Download**.

If the train cell stops before epoch 3 while the session is open, run the results cell again: it
picks the last saved checkpoint in `/content/lora` (`checkpoint-*`) and prints which one it used.
If the whole session ends, the Colab machine is wiped, so run the Drive cell right after training
to keep a copy.

### What the notebook trains

| Setting | Value |
| --- | --- |
| Base model | `Qwen/Qwen2.5-1.5B-Instruct` (public, Apache-2.0, no token) |
| Method | `peft` `LoraConfig` + `trl` `SFTTrainer` with the current `SFTConfig` API (TRL 1.20) |
| Rank / alpha / dropout | 16 / 32 / 0.05 |
| Target modules | `q_proj`, `k_proj`, `v_proj`, `o_proj`, `gate_proj`, `up_proj`, `down_proj` |
| Learning rate | `2e-4`, cosine schedule, 3% warmup, weight decay 0.01 |
| Batch | 1 × gradient accumulation 8 (about 27 optimizer steps) |
| Precision | fp16 (the T4 has no native bf16) |
| Optimizer | `paged_adamw_8bit` |
| Epochs / seed | 3 / 42 |
| Max length | 1024 tokens, packing off |
| Dataset | `dataset.jsonl` (68 chat examples), downloaded from the public repo |
| Output | `/content/joemobetta-writing-lora/`, `joemobetta-writing-samples.txt`, `joemobetta-writing-lora.zip` |

If Colab runs out of memory, change `per_device_train_batch_size=1` and
`gradient_accumulation_steps=8` to accumulation 4, or shorten `max_length` to 768, in the train
cell and run it again.

## Optional: test on Nitro (GTX 1650, 4 GB)

Put the unzipped adapter folder at `tools/text-lora/joemobetta-writing-lora/` and install the
Python packages in a local environment:

```sh
python -m venv tools/text-lora/.venv
tools/text-lora/.venv/bin/pip install -r tools/text-lora/requirements-local.txt
```

Then compare the base model with the LoRA on 3 prompts:

```sh
tools/text-lora/.venv/bin/python tools/text-lora/test_local.py --dry-run
tools/text-lora/.venv/bin/python tools/text-lora/test_local.py
```

The 3 prompts:

1. `Write a friendly reply to a customer asking about gutter cleaning prices.`
2. `Write a short Facebook post about fall leaf removal in Gladstone.`
3. `Write a short reply to a customer who asks if you can clean gutters and wash the house in one visit.`

For each prompt the script prints the base model's answer and the LoRA's answer, and writes the
same text to `tools/text-lora/out/sample-output.txt` (ignored by git). On CUDA it loads the base
model in 4-bit (nf4, fp16 compute) for the 4 GB card; on CPU it loads in float32, which is slow.
Options: `--base-model`, `--adapter`, `--max-new-tokens 220`, `--out`, `--dry-run`.

### Sample outputs

**No sample answers yet.** The machine that built this folder has no torch install and no CUDA
GPU, so the base-vs-LoRA answers were not generated here. `--dry-run` was run (it prints the
prompts and paths with no model), and the empty slot below is where to paste the real outputs from
`test_local.py` or from Colab's `/content/joemobetta-writing-samples.txt`:

```
(paste sample-output.txt here after the first Colab run or local run)
```

## Files

| File | Purpose |
| --- | --- |
| `dataset.jsonl` | 68 training examples (`id`, `source`, `kind`, `messages` with system, user, assistant) |
| `dataset-stats.json` | Counts, trigger, system prompt, sources, dropped items, missing sources |
| `joemobetta-writing-dataset.zip` | The same `dataset.jsonl` in a zip, downloaded by the Colab notebook |
| `sources/` | Snapshots of Joseph's real writing: `site-copy.json`, `forest-chat.json`, `porchlight.json`, `email.json` |
| `build-dataset.mjs` | Builds `dataset.jsonl`, `dataset-stats.json` and the zip from `sources/` |
| `verify-dataset.mjs` | Checks the dataset, the verbatim link to sources, the zip, the notebook, `test_local.py` and no secrets |
| `train-lora-colab.ipynb` | Colab notebook (free T4 GPU): installs peft + trl, downloads the dataset, trains the LoRA, writes samples and a zip, optional Drive copy |
| `COLAB.md` | Step-by-step Google Colab instructions and early-stop notes |
| `test_local.py` | Optional local script for Nitro: base model vs LoRA on 3 prompts (4-bit on CUDA, `--dry-run` without a model) |
| `requirements-local.txt` | Python packages for `test_local.py` |
| `out/` | Local test output (ignored by git) |
| `joemobetta-writing-lora/` | Unzipped adapter after Colab (ignored by git) |

## Notes

- The training set is small (68 examples), so the LoRA teaches voice and format more than facts.
  It will sound like Joseph on lawn care and KC local business copy. Check prices, phone numbers,
  hours and claims before publishing anything it writes.
- The model can only sound like the sources it saw. Sent business email and Porchlight digest copy
  are missing, so replies to customers are learned from the site FAQ, the Porchlight posts and the
  one email.
- Training is untested here: Colab and Hugging Face model runs were not done from the machine that
  built this folder. The dataset, notebook JSON, Python syntax of every cell, `test_local.py
  --dry-run`, the zip and the sources were validated locally with
  `node tools/text-lora/verify-dataset.mjs`.
- The GTX 1650 4-bit path in `test_local.py` is untested (no CUDA GPU here). If CUDA reports out of
  memory, close the browser and use the 0.5B base model with an adapter trained on it.
