#!/usr/bin/env node
/**
 * Validate the Emberfall style LoRA package without training anything.
 *
 * Checks:
 *  - crop counts per type, and every expected crop from data/art-manifest.json exists
 *  - every image is a 512x512 PNG that decodes, with a figure on it
 *  - every caption .txt starts with the trigger word and ends with the fixed style words
 *  - the zip beside the dataset holds exactly the dataset files and passes `unzip -t`
 *  - train-lora.ipynb is valid JSON, has the agreed settings and paths, and no token or account name
 *  - train-lora-colab.ipynb is valid JSON, every code cell is valid Python, its train.sh passes
 *    bash -n, it uses the same training settings as the Kaggle notebook, has no /kaggle paths and
 *    no token or key, and downloads the dataset from the public repo
 *  - COLAB.md exists and lists the Colab steps
 *  - docs/screenshots/lora-dataset.jpg exists
 *
 * Run from the repo root:  node tools/sprite-lora/verify-dataset.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { decodePng } from '../sprite-gen/lib/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const DATASET = path.join(HERE, 'dataset');
const STATS = JSON.parse(fs.readFileSync(path.join(HERE, 'dataset-stats.json'), 'utf8'));
const ZIP_NAME = 'emberfall-lora-dataset.zip';
const ZIP = path.join(HERE, ZIP_NAME);
const NOTEBOOK = path.join(HERE, 'train-lora.ipynb');
const COLAB = path.join(HERE, 'train-lora-colab.ipynb');
const COLAB_DOC = path.join(HERE, 'COLAB.md');
const CONTACT = path.join(ROOT, 'docs/screenshots/lora-dataset.jpg');
const TRIGGER = 'emberfall_sprite';

const failures = [];
const checks = [];
function check(ok, label, detail = '') {
  checks.push({ ok, label, detail });
  if (!ok) failures.push(detail ? `${label}: ${detail}` : label);
}

function typeOf(name) {
  if (name.startsWith('walk-')) return 'walk';
  if (name.startsWith('portrait-')) return 'portrait';
  if (/^enemy-.+-(idle|attack)-\d+$/.test(name)) return 'enemy-anim';
  if (/^enemy-mon-/.test(name)) return 'monster';
  return 'other';
}

// --- 1. Dataset files and counts ------------------------------------------------------
const all = fs.readdirSync(DATASET).sort();
const pngs = all.filter((f) => f.endsWith('.png'));
const txts = all.filter((f) => f.endsWith('.txt'));
check(all.length === pngs.length + txts.length, 'dataset holds only .png and .txt files', all.filter((f) => !/\.(png|txt)$/.test(f)).join(', '));
check(pngs.length === txts.length, 'one caption per image', `${pngs.length} images, ${txts.length} captions`);

const counts = { walk: 0, portrait: 0, 'enemy-anim': 0, monster: 0, other: 0 };
for (const f of pngs) counts[typeOf(f.replace(/\.png$/, ''))] += 1;
check(counts.other === 0, 'every file name belongs to a known type', `${counts.other} unclassified`);

// Rebuild the expected crop list from the art manifest (same sources as build-dataset.mjs).
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/art-manifest.json'), 'utf8'));
const expected = new Set();
const expectedByType = { walk: 0, portrait: 0, 'enemy-anim': 0, monster: 0 };
for (const asset of Object.values(manifest.assets)) {
  if (asset.kind === 'sprite') {
    let n = 0;
    for (let r = 0; r < asset.rows; r++) for (let c = 0; c < asset.columns; c++) { expected.add(`walk-${asset.key}-${asset.rowOrder[r]}-${c + 1}`); n++; }
    expectedByType.walk += n;
  } else if (asset.kind === 'portrait') {
    expected.add(`portrait-${asset.key}`);
    expectedByType.portrait += 1;
  } else if (asset.kind === 'enemy' && Array.isArray(asset.frames)) {
    const idle = new Set(asset.idleFrames ?? []);
    const attack = new Set(asset.attackFrames ?? []);
    let ni = 0, na = 0;
    asset.frames.forEach((_, i) => { if (idle.has(i)) expected.add(`enemy-${asset.key}-idle-${++ni}`); else if (attack.has(i)) expected.add(`enemy-${asset.key}-attack-${++na}`); });
    expectedByType['enemy-anim'] += ni + na;
  } else if (asset.kind === 'enemy' && asset.key.startsWith('mon-')) {
    expected.add(`enemy-${asset.key}`);
    expectedByType.monster += 1;
  }
}
const actualNames = new Set(pngs.map((f) => f.replace(/\.png$/, '')));
const missing = [...expected].filter((n) => !actualNames.has(n));
const extra = [...actualNames].filter((n) => !expected.has(n));
check(missing.length === 0, 'no expected crop is missing', missing.slice(0, 5).join(', '));
check(extra.length === 0, 'no unexpected crop is present', extra.slice(0, 5).join(', '));
check(counts.walk === 112 && counts.portrait === 7 && counts['enemy-anim'] === 24 && counts.monster === 96,
  'crop counts per type match the pack',
  `walk ${counts.walk}/112, portrait ${counts.portrait}/7, enemy-anim ${counts['enemy-anim']}/24, monster ${counts.monster}/96`);
check(JSON.stringify(counts) === JSON.stringify({ ...STATS.types, other: 0 }) && STATS.images === pngs.length && STATS.captions === txts.length,
  'dataset-stats.json matches the files on disk', `stats ${JSON.stringify(STATS.types)} vs disk ${JSON.stringify(counts)}`);
for (const t of Object.keys(expectedByType)) check(expectedByType[t] === counts[t], `type ${t} covers every manifest crop`, `manifest ${expectedByType[t]}, disk ${counts[t]}`);

// --- 2. Images and captions -----------------------------------------------------------
let badImages = [];
let badCaptions = [];
let minOpaque = 1;
let sizes = new Set();
for (const f of pngs) {
  const name = f.replace(/\.png$/, '');
  try {
    const img = decodePng(fs.readFileSync(path.join(DATASET, f)));
    sizes.add(`${img.width}x${img.height}`);
    let opaque = 0;
    let colours = new Set();
    for (let i = 0; i < img.data.length; i += 4) {
      if (img.data[i + 3] < 255) continue;
      opaque++;
      colours.add(`${img.data[i]},${img.data[i + 1]},${img.data[i + 2]}`);
    }
    if (img.width !== 512 || img.height !== 512 || opaque < 512 * 512 * 0.05 || colours.size < 4) badImages.push(`${name} (${img.width}x${img.height}, opaque ${opaque}, colours ${colours.size})`);
    minOpaque = Math.max(minOpaque, opaque);
    // The figure must sit on the flat backdrop, so most pixels are the backdrop colour.
  } catch (err) {
    badImages.push(`${name} (${err.message})`);
  }
  const capPath = path.join(DATASET, `${name}.txt`);
  if (!fs.existsSync(capPath)) { badCaptions.push(`${name} (no .txt)`); continue; }
  const caption = fs.readFileSync(capPath, 'utf8').trim();
  if (!caption.startsWith(`${TRIGGER}, `)) badCaptions.push(`${name} (trigger missing)`);
  else if (!caption.endsWith(STATS.styleWords)) badCaptions.push(`${name} (style words missing)`);
  else if (caption.includes('\n') || caption.length < 60 || caption.length > 400) badCaptions.push(`${name} (length/format)`);
}
check(badImages.length === 0, 'every image decodes as 512x512 with a figure', badImages.slice(0, 5).join('; '));
check(sizes.size === 1 && sizes.has('512x512'), 'all images are 512x512', [...sizes].join(', '));
check(badCaptions.length === 0, 'every caption starts with the trigger, ends with style words, one line', badCaptions.slice(0, 5).join('; '));
check(txts.every((f) => pngs.includes(f.replace(/\.txt$/, '.png'))), 'no caption without an image');

// --- 3. Zip beside the dataset --------------------------------------------------------
let zipOk = false;
let zipDetail = '';
try {
  execFileSync('unzip', ['-tq', ZIP], { stdio: 'pipe' });
  const listed = execFileSync('unzip', ['-Z1', ZIP], { encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean).sort();
  const same = listed.length === all.length && listed.every((f, i) => f === all[i]);
  zipOk = same;
  zipDetail = same ? `${listed.length} files, ${(fs.statSync(ZIP).size / 1024 / 1024).toFixed(2)} MB` : `zip lists ${listed.length} files, dataset has ${all.length}`;
} catch (err) {
  zipDetail = err.message;
}
check(zipOk, `${ZIP_NAME} passes unzip -t and holds exactly the dataset files`, zipDetail);

// --- 4. Notebook ----------------------------------------------------------------------
let nb = null;
try { nb = JSON.parse(fs.readFileSync(NOTEBOOK, 'utf8')); } catch (err) { check(false, 'train-lora.ipynb is valid JSON', err.message); }
if (nb) {
  const cells = Array.isArray(nb.cells) ? nb.cells : [];
  const code = cells.filter((c) => c.cell_type === 'code').map((c) => (Array.isArray(c.source) ? c.source.join('') : String(c.source ?? ''))).join('\n');
  check(nb.nbformat === 4 && cells.length >= 5, 'train-lora.ipynb is a valid nbformat 4 notebook', `nbformat ${nb.nbformat}, ${cells.length} cells`);
  check(cells.every((c) => typeof c.cell_type === 'string' && c.source !== undefined), 'every notebook cell has a type and source');
  const settings = [
    ['--network_module=networks.lora', 'LoRA module'],
    ['--network_dim=16', 'rank 16'],
    ['--network_alpha=16', 'alpha 16'],
    ['--learning_rate=1e-4', 'learning rate 1e-4'],
    ['--mixed_precision="fp16"', 'fp16 mixed precision'],
    ['--gradient_checkpointing', 'gradient checkpointing'],
    ['--max_train_epochs=15', '15 epochs'],
    ['--save_every_n_epochs=5', 'save every 5 epochs'],
    ['--output_name="emberfall-style"', 'output name emberfall-style'],
    ['--save_model_as=safetensors', 'safetensors output'],
    ['--output_dir="/kaggle/working/lora"', 'lora output dir'],
    ['--train_data_dir="/kaggle/temp/emberfall-dataset"', 'training data dir'],
    ['/kaggle/working/emberfall-style.safetensors', 'final LoRA copy path'],
  ];
  for (const [needle, label] of settings) check(code.includes(needle), `notebook sets ${label}`, needle);
  check(!code.includes('--network_train_unet_only'), 'notebook trains the text encoder (no --network_train_unet_only)');
  check(code.includes('emberfall-lora-dataset.zip') && code.includes('walk-rin-down-1.png'), 'notebook looks for the dataset zip and the expected file names');
  check(code.includes('train_network.py') && code.includes('kohya-ss/sd-scripts'), 'notebook installs and runs kohya sd-scripts');
  check(code.includes('v1-5-pruned-emaonly-fp16.safetensors'), 'notebook downloads the SD 1.5 fp16 checkpoint');
  const allText = cells.map((c) => (Array.isArray(c.source) ? c.source.join('') : String(c.source ?? ''))).join('\n');
  const secrets = [/hf_[A-Za-z0-9]{10,}/, /github_pat_/, /ghp_[A-Za-z0-9]{10,}/, /CF_API_TOKEN/, /CF_ACCOUNT_ID/, /kaggle\.json/, /Joemobetta/i, /api[_-]?token\s*=/i, /password\s*=/i];
  const hits = secrets.filter((re) => re.test(allText)).map((re) => String(re));
  check(hits.length === 0, 'notebook contains no token, key or account name', hits.join(', '));
  check(!/gated|login|authenticate/i.test(code), 'notebook needs no login or token to download');
}

// --- 4b. Colab notebook and COLAB.md --------------------------------------------------
const nbSource = (c) => (Array.isArray(c.source) ? c.source.join('') : String(c.source ?? ''));
const kaggleCode = nb ? nb.cells.filter((c) => c.cell_type === 'code').map(nbSource).join('\n') : '';
let cnb = null;
try { cnb = JSON.parse(fs.readFileSync(COLAB, 'utf8')); } catch (err) { check(false, 'train-lora-colab.ipynb is valid JSON', err.message); }
if (cnb) {
  const cells = Array.isArray(cnb.cells) ? cnb.cells : [];
  const codeCells = cells.filter((c) => c.cell_type === 'code');
  const code = codeCells.map(nbSource).join('\n');
  check(cnb.nbformat === 4 && cells.length >= 6 && codeCells.length >= 4, 'train-lora-colab.ipynb is a valid nbformat 4 notebook', `nbformat ${cnb.nbformat}, ${cells.length} cells, ${codeCells.length} code cells`);
  check(cells.every((c) => typeof c.cell_type === 'string' && c.source !== undefined), 'every Colab cell has a type and source');

  const settings = [
    ['--network_module=networks.lora', 'LoRA module'],
    ['--network_dim=16', 'rank 16'],
    ['--network_alpha=16', 'alpha 16'],
    ['--learning_rate=1e-4', 'learning rate 1e-4'],
    ['--optimizer_type="AdamW8bit"', 'AdamW8bit optimizer'],
    ['--mixed_precision="fp16"', 'fp16 mixed precision'],
    ['--gradient_checkpointing', 'gradient checkpointing'],
    ['--max_train_epochs=15', '15 epochs'],
    ['--save_every_n_epochs=5', 'save every 5 epochs'],
    ['--output_name="emberfall-style"', 'output name emberfall-style'],
    ['--save_model_as=safetensors', 'safetensors output'],
    ['--keep_tokens=1', 'trigger word kept first'],
    ['--cache_latents', 'latent cache'],
    ['--no_half_vae', 'no half VAE'],
    ['--seed=42', 'seed 42'],
    ['--output_dir="/content/lora"', 'Colab lora output dir'],
    ['--train_data_dir="/content/dataset"', 'Colab training data dir'],
    ['--pretrained_model_name_or_path="/content/models/v1-5-pruned-emaonly-fp16.safetensors"', 'Colab base model path'],
    ['/content/emberfall-style.safetensors', 'final LoRA copy path'],
  ];
  for (const [needle, label] of settings) check(code.includes(needle), `Colab notebook sets ${label}`, needle);

  // The shared training flags must have exactly the same values as the Kaggle notebook.
  const optVal = (text, flag) => {
    const esc = flag.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const m = text.match(new RegExp(`${esc}=(\\S+)`));
    return m ? m[1] : null;
  };
  const shared = ['--network_module', '--network_dim', '--network_alpha', '--learning_rate', '--optimizer_type',
    '--lr_scheduler', '--lr_warmup_steps', '--max_grad_norm', '--train_batch_size', '--gradient_accumulation_steps',
    '--mixed_precision', '--save_precision', '--save_model_as', '--max_train_epochs', '--save_every_n_epochs',
    '--seed', '--resolution', '--keep_tokens', '--output_name', '--gradient_checkpointing', '--cache_latents'];
  const diffs = [];
  for (const f of shared) {
    const k = optVal(kaggleCode, f);
    const c = optVal(code, f);
    const kw = f === '--gradient_checkpointing' || f === '--cache_latents';
    if (kw ? kaggleCode.includes(f) !== code.includes(f) : k !== c) diffs.push(`${f}: kaggle ${k} vs colab ${c}`);
  }
  check(diffs.length === 0, 'Colab notebook uses the same training settings as the Kaggle notebook', diffs.join('; '));

  check(!code.includes('--network_train_unet_only'), 'Colab notebook trains the text encoder (no --network_train_unet_only)');
  check(code.includes('https://github.com/Joemobetta/emberfall-jrpg-engine/raw/main/tools/sprite-lora') && code.includes('emberfall-lora-dataset.zip'), 'Colab notebook downloads the dataset zip from the public repo raw URL');
  check(code.includes('/content/dataset') && code.includes('walk-rin-down-1.png') && code.includes('walk-rin-down-1.txt'), 'Colab notebook unzips to /content/dataset and checks the expected file names');
  check(code.includes('zipfile') && /api\.github\.com\/repos\/Joemobetta\/emberfall-jrpg-engine/.test(code), 'Colab notebook has a per-file raw URL fallback if the zip link fails');
  check(code.includes('kohya-ss/sd-scripts') && code.includes('v0.13.1') && code.includes('train_network.py'), 'Colab notebook installs and runs kohya sd-scripts v0.13.1');
  check(code.includes('v1-5-pruned-emaonly-fp16.safetensors') && code.includes('hf_hub_download'), 'Colab notebook downloads the SD 1.5 fp16 checkpoint');
  check(!/\/kaggle\//.test(code), 'Colab notebook has no Kaggle paths');
  check(!/torch==/.test(code) && code.includes('startswith(("torch", "xformers"))'), 'Colab notebook keeps the preinstalled torch (skips torch and xformers lines)');
  check(code.includes('drive.mount') && code.includes('/content/drive/MyDrive/emberfall-lora'), 'Colab notebook has a Drive cell that copies to MyDrive/emberfall-lora');
  check(code.includes('StableDiffusionPipeline') && code.includes('emberfall-lora-sample.jpg'), 'Colab notebook makes a small sample grid');
  check(code.includes('emberfall-lora.zip') && code.includes('zipfile.ZipFile'), 'Colab notebook zips the result for one-click download');
  check(code.includes('last trained step') && code.includes('st_size') && code.includes('MB'), 'Colab notebook prints the last trained step and the file size');
  check(code.includes('saved = sorted') && /emberfall-style\*/.test(code) && code.includes('\\d{6}') && code.includes('saved[-1]'), 'Colab results cell uses the last saved snapshot if training stopped early');

  // Python syntax of every code cell, and bash -n on the embedded train.sh.
  let pyErr = '';
  codeCells.forEach((c, i) => {
    const r = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "cell.py", "exec")'], { input: nbSource(c) });
    if (r.status !== 0 && !pyErr) pyErr = `cell ${i + 1}: ${r.stderr.toString().trim().split('\n').pop()}`;
  });
  check(!pyErr, 'every Colab code cell is valid Python', pyErr);
  const shMatch = code.match(/TRAIN_SH = r'''([\s\S]*?)'''/);
  const shRun = shMatch ? spawnSync('bash', ['-n'], { input: shMatch[1] }) : null;
  check(Boolean(shMatch && shRun && shRun.status === 0), 'Colab train.sh passes bash -n', shRun ? shRun.stderr.toString().trim() : 'train.sh not found');

  const allText = cells.map(nbSource).join('\n');
  const stripped = allText.replace(/https:\/\/(api\.)?github\.com\/(repos\/)?Joemobetta\/emberfall-jrpg-engine/g, '');
  const secrets = [/hf_[A-Za-z0-9]{10,}/, /github_pat_/, /ghp_[A-Za-z0-9]{10,}/, /CF_API_TOKEN/, /CF_ACCOUNT_ID/, /kaggle\.json/, /Joemobetta/i, /api[_-]?token\s*=/i, /password\s*=/i, /@gmail\.com/i];
  const hits = secrets.filter((re) => re.test(stripped)).map((re) => String(re));
  check(hits.length === 0, 'Colab notebook contains no token, key or account name (only the public repo URL)', hits.join(', '));
  check(!/gated|api key|access token/i.test(code), 'Colab notebook needs no login or token to download');
}

const colabDoc = fs.existsSync(COLAB_DOC) ? fs.readFileSync(COLAB_DOC, 'utf8') : '';
check(colabDoc.length > 600, 'COLAB.md exists');
const docSteps = [
  ['colab.research.google.com', 'the Colab link'],
  ['Upload notebook', 'uploading the notebook'],
  ['Change runtime type', 'changing the runtime type'],
  ['T4 GPU', 'the T4 GPU'],
  ['Run all', 'Run all'],
  ['Drive', 'Drive'],
  ['Download', 'downloading the file'],
  ['no payment', 'the no-payment note'],
  ['normal Google account', 'the normal Google account note'],
  ['train-lora-colab.ipynb', 'the notebook file name'],
  ['snapshot', 'the early-stop snapshot note'],
  ['emberfall-lora.zip', 'the download zip name'],
];
for (const [needle, label] of docSteps) {
  check(colabDoc.toLowerCase().includes(needle.toLowerCase()), `COLAB.md mentions ${label}`, needle);
}

// --- 5. Contact sheet -----------------------------------------------------------------
let contact = false;
if (fs.existsSync(CONTACT)) {
  const buf = fs.readFileSync(CONTACT);
  contact = buf.length > 20000 && buf[0] === 0xff && buf[1] === 0xd8;
}
check(contact, 'docs/screenshots/lora-dataset.jpg exists and is a JPEG');

// --- Report ---------------------------------------------------------------------------
let passed = 0;
for (const c of checks) {
  if (c.ok) passed += 1;
  console.log(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.label}${c.detail && !c.ok ? ` — ${c.detail}` : ''}`);
}
console.log(`\n${passed}/${checks.length} checks passed`);
console.log(`dataset: ${pngs.length} images + ${txts.length} captions | walk ${counts.walk}, portrait ${counts.portrait}, enemy-idle+attack ${counts['enemy-anim']}, monster ${counts.monster}`);
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
