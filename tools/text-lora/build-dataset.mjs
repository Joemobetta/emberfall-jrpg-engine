#!/usr/bin/env node
/**
 * Build the Joegetta Mobetta writing LoRA dataset from sources/*.json.
 *
 * Every response is text Joseph Goree actually wrote. Nothing here rewrites or
 * generates samples: the script only drops short fragments and app template
 * lines, attaches a short task prompt to each piece, adds the shared system
 * prompt (the trigger), removes duplicates, and writes dataset.jsonl,
 * dataset-stats.json and the zip.
 *
 * Run from the repo root:  node tools/text-lora/build-dataset.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const SRC = path.join(HERE, 'sources');
const OUT_JSONL = path.join(HERE, 'dataset.jsonl');
const STATS_PATH = path.join(HERE, 'dataset-stats.json');
const ZIP_NAME = 'joemobetta-writing-dataset.zip';
const ZIP_PATH = path.join(HERE, ZIP_NAME);

export const TRIGGER = 'Joegetta Mobetta business writing.';
export const SYSTEM_PROMPT =
  `${TRIGGER} Write business copy and messages for Joegetta Mobetta LLC, ` +
  'owner-operated lawn care and exterior maintenance in Gladstone, the Northland, and Greater Kansas City. ' +
  'Write in the voice of the owner, Joseph Goree: plain words, friendly, local, short sentences.';

const MIN_RESPONSE = 60;
const MAX_RESPONSE = 4000;

const readJson = (name) => JSON.parse(fs.readFileSync(path.join(SRC, name), 'utf8'));
const tidy = (s) => String(s ?? '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();

const rows = [];
const dropped = [];

function addRow({ id, source, kind, prompt, response, page = null }) {
  const text = tidy(response);
  const ask = tidy(prompt);
  if (!ask || ask.length < 15) return dropped.push({ id, why: 'prompt too short' });
  if (text.length < MIN_RESPONSE) return dropped.push({ id, why: `response shorter than ${MIN_RESPONSE} chars` });
  if (text.length > MAX_RESPONSE) return dropped.push({ id, why: `response longer than ${MAX_RESPONSE} chars` });
  rows.push({ id, source, kind, page, prompt: ask, response: text });
}

// --- 1. joemobetta.com site copy ------------------------------------------------------
const site = readJson('site-copy.json');
for (const b of site.blocks) {
  addRow({
    id: b.id,
    source: 'joemobetta.com',
    kind: b.kind,
    page: b.page,
    prompt: b.prompt,
    response: b.response,
  });
}

// --- 2. Forest team chat (Joseph's owner messages) ------------------------------------
const forest = readJson('forest-chat.json');
for (const m of forest.messages) {
  addRow({ id: `forest-${m.id}`, source: 'forest-chat', kind: 'team-message', prompt: m.prompt, response: m.body });
}

// --- 3. Porchlight posts and marketplace listings -------------------------------------
const porch = readJson('porchlight.json');
const POST_PROMPTS = {
  'FREE tools for business owners!':
    'Write a Porchlight community post about free invoice and estimate tools for small business owners.',
  'Joegetta Mobetta LLC':
    'Write a Porchlight Local Business Spotlight post for Joegetta Mobetta LLC in Greater Kansas City.',
};
for (const p of porch.posts) {
  const prompt = POST_PROMPTS[p.title];
  if (!prompt) {
    dropped.push({ id: `porchlight-${p.id}`, why: `short post or no task prompt: ${p.title}` });
    continue;
  }
  addRow({ id: `porchlight-${p.id}`, source: 'porchlight', kind: 'post', prompt, response: p.body });
}
for (const m of porch.marketListings) {
  // The app wraps each listing in a fixed template. Keep only Joseph's title, rate
  // and his own "Key Highlights" words.
  const hl = /Key Highlights:\s*(.+?)(?:\n\n|\n?$)/s.exec(m.description ?? '');
  const highlight = hl ? tidy(hl[1]) : '';
  if (!highlight || highlight.length < 60) {
    dropped.push({ id: `porchlight-market-${m.id}`, why: 'key highlights too short (listing template only)' });
    continue;
  }
  addRow({
    id: `porchlight-market-${m.id}`,
    source: 'porchlight-marketplace',
    kind: 'marketplace-listing',
    prompt: `Write a Porchlight marketplace listing for ${m.title}.`,
    response: `${m.title}\nRate: ${m.price}\n\n${highlight}`,
  });
}

// --- 4. Sent email --------------------------------------------------------------------
const email = readJson('email.json');
for (const m of email.messages) {
  addRow({ id: m.id, source: 'email', kind: 'email', prompt: m.prompt, response: m.body });
}

// --- 5. Drop exact duplicates (same answer word for word) -----------------------------
const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
const seen = new Map();
const unique = [];
for (const r of rows) {
  const key = norm(r.response);
  if (seen.has(key)) {
    dropped.push({ id: r.id, why: `duplicate of ${seen.get(key)}` });
    continue;
  }
  seen.set(key, r.id);
  unique.push(r);
}

// --- 6. Write dataset.jsonl (chat messages for TRL SFTTrainer) -------------------------
const lines = unique.map((r) => JSON.stringify({
  id: r.id,
  source: r.source,
  kind: r.kind,
  messages: [
    { role: 'system', content: SYSTEM_PROMPT },
    { role: 'user', content: r.prompt },
    { role: 'assistant', content: r.response },
  ],
}));
fs.writeFileSync(OUT_JSONL, `${lines.join('\n')}\n`, 'utf8');

const bySource = {};
const byKind = {};
for (const r of unique) {
  bySource[r.source] = (bySource[r.source] ?? 0) + 1;
  byKind[r.kind] = (byKind[r.kind] ?? 0) + 1;
}
const chars = unique.reduce((n, r) => n + r.response.length, 0);

const stats = {
  trigger: TRIGGER,
  systemPrompt: SYSTEM_PROMPT,
  format: 'JSONL, one chat example per line: system (trigger + voice), user (task), assistant (Joseph\'s real words)',
  examples: unique.length,
  responsesChars: chars,
  bySource,
  byKind,
  rule: `responses are verbatim writing by Joseph Goree; responses under ${MIN_RESPONSE} chars, over ${MAX_RESPONSE} chars, app template text, and exact duplicates are dropped`,
  dropped,
  missing: [
    'Sent business email from joseph@joemobetta.com: the connected Gmail account (smokeys328@gmail.com) has only 19 sent messages in total, mostly sign-up codes, personal notes and one-line test sends; only 1 message was usable. No business inbox is connected.',
    'Porchlight digest / news copy written by Joseph: all 57 public newsItems are authored by "Bogey" (an agent), and the Porchlight neighbor_posts, local events and favorites tables are empty. No digest copy by Joseph was found.',
    'Two short Porchlight posts by Joseph ("Leaf Removal!" and "Joegetta Mobetta again!") and one short marketplace listing ("Mulching and stick removal") were dropped as short fragments.',
    'Forest team chat game-development messages (Sunderfront, Eggclash API, GBA emulator, Minecraft guide), short replies, one empty attachment message, one duplicate Sticky Story note and the big Sticky Story HTML paste were left out; the paste copy is already in the joemobetta.com page text.',
  ],
  sources: [
    { name: 'joemobetta.com site copy', where: 'github.com/Joemobetta/joemobetta-site public/{index,services,request,projects,reviews}.html', examples: bySource['joemobetta.com'] ?? 0 },
    { name: 'Forest team chat (owner messages)', where: 'Supabase project snkmrmjqdkwkqkexhuvf, public.team_messages + public.jm_messages, author Joseph Goree', examples: bySource['forest-chat'] ?? 0 },
    { name: 'Porchlight posts', where: 'porchlight.fun public state, posts by user usr_1794490978139 (joseph goree)', examples: bySource.porchlight ?? 0 },
    { name: 'Porchlight marketplace listing', where: 'porchlight.fun public state, listings by user usr_1794490978139', examples: bySource['porchlight-marketplace'] ?? 0 },
    { name: 'Sent email', where: 'Gmail smokeys328@gmail.com SENT, message 1a1ecc0f5e619a3e', examples: bySource.email ?? 0 },
  ],
  zip: ZIP_NAME,
  generatedBy: 'tools/text-lora/build-dataset.mjs',
};
fs.writeFileSync(STATS_PATH, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

// --- 7. Zip the dataset (flat) ---------------------------------------------------------
fs.rmSync(ZIP_PATH, { force: true });
execFileSync('zip', ['-X', '-9', '-q', ZIP_PATH, 'dataset.jsonl'], { cwd: HERE });
const zipKb = (fs.statSync(ZIP_PATH).size / 1024).toFixed(1);

console.log(`examples: ${unique.length} (${chars} response chars)`);
console.log(`by source: ${JSON.stringify(bySource)}`);
console.log(`by kind:   ${JSON.stringify(byKind)}`);
console.log(`dropped:   ${dropped.length}`);
for (const d of dropped) console.log(`  - ${d.id}: ${d.why}`);
console.log(`zip: ${path.relative(ROOT, ZIP_PATH)} (${zipKb} KB)`);
console.log(`stats: ${path.relative(ROOT, STATS_PATH)}`);
