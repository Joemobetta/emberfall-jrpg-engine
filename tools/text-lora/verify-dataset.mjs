#!/usr/bin/env node
/**
 * Validate the Joegetta Mobetta writing LoRA package without training anything.
 *
 * Checks:
 *  - dataset.jsonl is valid JSONL with 68 chat examples (system, user, assistant)
 *  - every answer is at least 60 characters, at most 4000, and is verbatim text from sources/
 *  - dataset-stats.json matches the file, and lists the missing sources
 *  - joemobetta-writing-dataset.zip holds exactly dataset.jsonl and passes unzip -t
 *  - train-lora-colab.ipynb is valid JSON, every code cell is valid Python, uses current
 *    peft + trl SFTTrainer, keeps Colab's torch, has no /kaggle paths and no token or key
 *  - test_local.py compiles, has the 3 prompts, and --dry-run works without a model
 *  - COLAB.md and README.md exist and list the steps, count and missing sources
 *
 * Run from the repo root:  node tools/text-lora/verify-dataset.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const JSONL = path.join(HERE, 'dataset.jsonl');
const STATS_PATH = path.join(HERE, 'dataset-stats.json');
const ZIP = path.join(HERE, 'joemobetta-writing-dataset.zip');
const NOTEBOOK = path.join(HERE, 'train-lora-colab.ipynb');
const COLAB_DOC = path.join(HERE, 'COLAB.md');
const README = path.join(HERE, 'README.md');
const TEST_LOCAL = path.join(HERE, 'test_local.py');
const SRC = path.join(HERE, 'sources');
const TRIGGER = 'Joegetta Mobetta business writing.';

const failures = [];
const checks = [];
function check(ok, label, detail = '') {
  checks.push({ ok, label, detail });
  if (!ok) failures.push(detail ? `${label}: ${detail}` : label);
}
const norm = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

// --- 1. Dataset file ------------------------------------------------------------------
const stats = JSON.parse(fs.readFileSync(STATS_PATH, 'utf8'));
const lines = fs.readFileSync(JSONL, 'utf8').split('\n').filter((l) => l.trim());
const rows = [];
let badJson = '';
for (const [i, line] of lines.entries()) {
  try { rows.push(JSON.parse(line)); } catch (err) { badJson ||= `line ${i + 1}: ${err.message}`; }
}
check(!badJson && rows.length === lines.length, 'dataset.jsonl is valid JSONL', badJson);
check(rows.length === 68 && stats.examples === 68, 'dataset has 68 examples and stats agree', `file ${rows.length}, stats ${stats.examples}`);
check(stats.trigger === TRIGGER, 'dataset-stats.json holds the trigger', stats.trigger);

const ids = new Set();
const bySource = {};
const problems = [];
for (const [i, r] of rows.entries()) {
  const tag = r.id ?? `line ${i + 1}`;
  if (!r.id || !r.source || !r.kind || !Array.isArray(r.messages) || r.messages.length !== 3) { problems.push(`${tag} (fields)`); continue; }
  if (ids.has(r.id)) problems.push(`${tag} (duplicate id)`);
  ids.add(r.id);
  const [sys, user, asst] = r.messages;
  if (sys.role !== 'system' || user.role !== 'user' || asst.role !== 'assistant') { problems.push(`${tag} (roles)`); continue; }
  if (sys.content !== stats.systemPrompt || !sys.content.startsWith(TRIGGER)) problems.push(`${tag} (system prompt)`);
  if (user.content.length < 15) problems.push(`${tag} (short prompt)`);
  if (asst.content.length < 60 || asst.content.length > 4000) problems.push(`${tag} (answer length ${asst.content.length})`);
  if (asst.content !== asst.content.trim()) problems.push(`${tag} (answer whitespace)`);
  bySource[r.source] = (bySource[r.source] ?? 0) + 1;
}
check(problems.length === 0, 'every example has unique id, system/user/assistant roles, trigger and answer length 60..4000', problems.slice(0, 4).join('; '));
check(JSON.stringify(bySource) === JSON.stringify(stats.bySource), 'dataset-stats.json bySource matches the file', `${JSON.stringify(bySource)} vs ${JSON.stringify(stats.bySource)}`);
check(stats.bySource['joemobetta.com'] === 59 && stats.bySource['forest-chat'] === 5 && stats.bySource.porchlight === 2 &&
  stats.bySource['porchlight-marketplace'] === 1 && stats.bySource.email === 1, 'source counts match the collected writing',
  JSON.stringify(stats.bySource));

// --- 2. Every answer is verbatim text from the sources -------------------------------
const site = JSON.parse(fs.readFileSync(path.join(SRC, 'site-copy.json'), 'utf8'));
const forest = JSON.parse(fs.readFileSync(path.join(SRC, 'forest-chat.json'), 'utf8'));
const porch = JSON.parse(fs.readFileSync(path.join(SRC, 'porchlight.json'), 'utf8'));
const email = JSON.parse(fs.readFileSync(path.join(SRC, 'email.json'), 'utf8'));
const corpus = norm([
  ...site.blocks.map((b) => b.response),
  ...forest.messages.map((m) => m.body),
  ...porch.posts.map((p) => p.body),
  ...porch.marketListings.map((m) => m.description),
  ...email.messages.map((m) => m.body),
].join('\n'));
const notFound = [];
for (const r of rows) {
  const m = r.messages;
  const answer = norm(m[2].content);
  if (r.source === 'porchlight-marketplace') {
    const [titleAndRate, highlight] = m[2].content.split('\n\n');
    const listing = porch.marketListings.find((x) => x.title === titleAndRate.split('\n')[0]);
    if (!listing || !norm(highlight) || !corpus.includes(norm(highlight)) || !norm(listing.price).length) notFound.push(r.id);
    if (!titleAndRate.includes(listing?.price ?? '\u0000')) notFound.push(r.id);
  } else if (!corpus.includes(answer)) {
    notFound.push(r.id);
  }
}
check(notFound.length === 0, 'every answer is verbatim text from sources/ (nothing invented)', notFound.slice(0, 5).join(', '));
check(site.blocks.every((b) => b.prompt && b.response) && forest.messages.every((m) => m.body && m.prompt) &&
  JSON.stringify(forest.author).includes('joseph@joemobetta.com') && porch.author.userId === 'usr_1794490978139' &&
  email.messages.length === 1, 'sources hold Joseph\'s writing with author notes');
check(Array.isArray(stats.missing) && stats.missing.length >= 2 &&
  stats.missing.some((s) => /email/i.test(s)) && stats.missing.some((s) => /porchlight/i.test(s) && /digest/i.test(s)),
  'dataset-stats.json lists the missing sources (business email, Porchlight digest)');

// --- 3. Zip ---------------------------------------------------------------------------
let zipOk = false;
let zipDetail = '';
try {
  execFileSync('unzip', ['-tq', ZIP], { stdio: 'pipe' });
  const listed = execFileSync('unzip', ['-Z1', ZIP], { encoding: 'utf8' }).split('\n').map((s) => s.trim()).filter(Boolean);
  const zipped = execFileSync('unzip', ['-p', ZIP, 'dataset.jsonl'], { encoding: 'utf8' });
  zipOk = listed.length === 1 && listed[0] === 'dataset.jsonl' && zipped === fs.readFileSync(JSONL, 'utf8');
  zipDetail = zipOk ? `dataset.jsonl, ${(fs.statSync(ZIP).size / 1024).toFixed(1)} KB` : `zip lists ${listed.join(', ')}`;
} catch (err) {
  zipDetail = err.message;
}
check(zipOk, 'joemobetta-writing-dataset.zip passes unzip -t and holds exactly dataset.jsonl', zipDetail);

// --- 4. Colab notebook ----------------------------------------------------------------
const nbSource = (c) => (Array.isArray(c.source) ? c.source.join('') : String(c.source ?? ''));
let nb = null;
try { nb = JSON.parse(fs.readFileSync(NOTEBOOK, 'utf8')); } catch (err) { check(false, 'train-lora-colab.ipynb is valid JSON', err.message); }
if (nb) {
  const cells = Array.isArray(nb.cells) ? nb.cells : [];
  const codeCells = cells.filter((c) => c.cell_type === 'code');
  const code = codeCells.map(nbSource).join('\n');
  check(nb.nbformat === 4 && cells.length >= 6 && codeCells.length >= 4, 'train-lora-colab.ipynb is a valid nbformat 4 notebook', `nbformat ${nb.nbformat}, ${cells.length} cells, ${codeCells.length} code cells`);
  check(cells.every((c) => typeof c.cell_type === 'string' && c.source !== undefined), 'every notebook cell has a type and source');

  const needed = [
    ['Qwen/Qwen2.5-1.5B-Instruct', 'Qwen2.5-1.5B-Instruct base model'],
    ['from trl import SFTConfig, SFTTrainer', 'trl SFTTrainer with SFTConfig'],
    ['from peft import LoraConfig', 'peft LoraConfig'],
    ['r=16', 'LoRA rank 16'],
    ['lora_alpha=32', 'LoRA alpha 32'],
    ['num_train_epochs=3', '3 epochs'],
    ['fp16=True', 'fp16 training'],
    ['optim="paged_adamw_8bit"', 'paged AdamW 8-bit'],
    ['processing_class=tokenizer', 'processing_class tokenizer'],
    ['peft_config=peft_config', 'peft config passed to the trainer'],
    ['save_strategy="epoch"', 'checkpoint every epoch'],
    ['model.disable_adapter()', 'base vs LoRA comparison'],
    ['joemobetta-writing-dataset.zip', 'dataset zip download'],
    ['https://github.com/Joemobetta/emberfall-jrpg-engine/raw/main/tools/text-lora', 'public raw URL'],
    ['api.github.com/repos/Joemobetta/emberfall-jrpg-engine/contents/tools/text-lora', 'per-file fallback'],
    ['/content/dataset', 'Colab dataset folder'],
    ['/content/joemobetta-writing-lora', 'adapter output folder'],
    ['joemobetta-writing-samples.txt', 'samples file'],
    ['joemobetta-writing-lora.zip', 'zip download'],
    ['drive.mount', 'Drive mount'],
    ['/content/drive/MyDrive/joemobetta-writing-lora', 'Drive destination'],
    ['checkpoint-', 'checkpoint fallback'],
    ['torch', 'torch is imported'],
  ];
  for (const [needle, label] of needed) check(code.includes(needle), `Colab notebook has ${label}`, needle);
  check(!/torch==/.test(code) && !PKGS_has_torch(code), 'Colab notebook keeps the preinstalled torch (no torch package in the install list)');
  check(!/\/kaggle\//.test(code), 'Colab notebook has no Kaggle paths');
  check(/len\(rows\)\s*>=\s*60/.test(code) && code.includes('Joegetta Mobetta business writing.'), 'Colab dataset cell checks the example count and trigger');
  check(!/assistant_only_loss=True|packing=True/.test(code), 'Colab notebook leaves packing and assistant-only loss off (safe defaults)');

  let pyErr = '';
  codeCells.forEach((c, i) => {
    const r = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "cell.py", "exec")'], { input: nbSource(c) });
    if (r.status !== 0 && !pyErr) pyErr = `cell ${i + 1}: ${r.stderr.toString().trim().split('\n').pop()}`;
  });
  check(!pyErr, 'every Colab code cell is valid Python', pyErr);

  const stripped = cells.map(nbSource).join('\n')
    .replace(/https:\/\/(api\.)?github\.com\/(repos\/)?Joemobetta\/emberfall-jrpg-engine/g, '')
    .replace(/joemobetta-(writing|lora)/gi, '')
    .replace(/joemobetta\.com/gi, '');
  const secrets = [/hf_[A-Za-z0-9]{10,}/, /github_pat_/, /ghp_[A-Za-z0-9]{10,}/, /CF_API_TOKEN/, /CF_ACCOUNT_ID/, /kaggle\.json/, /Joemobetta/i, /api[_-]?token\s*=/i, /password\s*=/i, /@gmail\.com/i];
  const hits = secrets.filter((re) => re.test(stripped)).map((re) => String(re));
  check(hits.length === 0, 'Colab notebook contains no token, key or account name (only the public repo URL)', hits.join(', '));
  check(!/gated|api key|access token/i.test(code), 'Colab notebook needs no login or token to download');
  const mdText = cells.filter((c) => c.cell_type === 'markdown').map(nbSource).join('\n');
  check(/68 examples/.test(mdText) && /T4 GPU/.test(mdText), 'notebook intro states 68 examples and the T4 GPU step');
}

function PKGS_has_torch(code) {
  const m = code.match(/PKGS = \[(.*?)\]/s);
  return Boolean(m && /\btorch\b/.test(m[1]));
}

// --- 5. test_local.py -----------------------------------------------------------------
const testSrc = fs.readFileSync(TEST_LOCAL, 'utf8');
const py = spawnSync('python3', ['-c', 'import sys; compile(sys.stdin.read(), "test_local.py", "exec")'], { input: testSrc });
check(py.status === 0, 'test_local.py is valid Python', py.stderr.toString().trim().split('\n').pop());
const prompts = [
  'Write a friendly reply to a customer asking about gutter cleaning prices.',
  'Write a short Facebook post about fall leaf removal in Gladstone.',
  'Write a short reply to a customer who asks if you can clean gutters and wash the house in one visit.',
];
check(prompts.every((p) => testSrc.includes(p)), 'test_local.py has all 3 sample prompts');
check(testSrc.includes('disable_adapter()') && testSrc.includes('PeftModel.from_pretrained') && testSrc.includes('--dry-run') && testSrc.includes('BitsAndBytesConfig'),
  'test_local.py compares base vs LoRA, has a dry run and a 4-bit CUDA path');
const dry = spawnSync('python3', [TEST_LOCAL, '--dry-run'], { encoding: 'utf8' });
check(dry.status === 0 && dry.stdout.includes('gutter cleaning prices') && dry.stdout.includes('no model loaded') && dry.stdout.includes('Qwen/Qwen2.5-1.5B-Instruct'),
  'test_local.py --dry-run prints the prompts and model with no download', dry.stderr.trim());

// --- 6. Docs --------------------------------------------------------------------------
const colabDoc = fs.existsSync(COLAB_DOC) ? fs.readFileSync(COLAB_DOC, 'utf8') : '';
check(colabDoc.length > 600, 'COLAB.md exists');
const colabSteps = [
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
  ['checkpoint', 'the early-stop checkpoint note'],
  ['joemobetta-writing-lora.zip', 'the download zip name'],
  ['Qwen/Qwen2.5-1.5B-Instruct', 'the base model name'],
];
for (const [needle, label] of colabSteps) {
  check(colabDoc.toLowerCase().includes(needle.toLowerCase()), `COLAB.md mentions ${label}`, needle);
}

const readme = fs.existsSync(README) ? fs.readFileSync(README, 'utf8') : '';
check(readme.length > 1500, 'README.md exists');
const readmeBits = [
  ['68 examples', 'the dataset count'],
  ['joemobetta.com site copy', 'the site copy source'],
  ['Forest team chat', 'the Forest chat source'],
  ['Porchlight', 'the Porchlight source'],
  ['missing', 'the missing sources section'],
  ['not reachable', 'the missing sources section title'],
  ['invented', 'the no-invented-samples note'],
  ['Qwen2.5-1.5B-Instruct', 'the base model'],
  ['GTX 1650', 'the 4 GB GTX 1650 reason'],
  ['test_local.py', 'the local test script'],
  ['train-lora-colab.ipynb', 'the Colab notebook'],
  ['COLAB.md', 'the Colab guide'],
  ['joemobetta-writing-dataset.zip', 'the dataset zip'],
  ['Sample outputs', 'the sample outputs section'],
  ['No sample answers yet', 'the honest note that samples were not run here'],
];
for (const [needle, label] of readmeBits) check(readme.toLowerCase().includes(needle.toLowerCase()), `README.md mentions ${label}`, needle);

// --- Report ---------------------------------------------------------------------------
let passed = 0;
for (const c of checks) {
  if (c.ok) passed += 1;
  console.log(`${c.ok ? 'ok  ' : 'FAIL'}  ${c.label}${c.detail && !c.ok ? ` — ${c.detail}` : ''}`);
}
console.log(`\n${passed}/${checks.length} checks passed`);
console.log(`dataset: ${rows.length} examples | ${JSON.stringify(bySource)} | ${rows.reduce((n, r) => n + r.messages[2].content.length, 0)} answer chars`);
if (failures.length) {
  console.error(`\n${failures.length} check(s) failed:`);
  for (const f of failures) console.error(` - ${f}`);
  process.exit(1);
}
