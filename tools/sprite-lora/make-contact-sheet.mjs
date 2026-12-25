#!/usr/bin/env node
/**
 * Make the contact sheet of every training crop: docs/screenshots/lora-dataset.jpg
 * Reads tools/sprite-lora/dataset/ and writes a labelled JPEG grid.
 *
 * Needs jpeg-js (the small package that tools/sprite-gen already installs):
 *   npm --prefix tools/sprite-gen install
 * Run from the repo root:  node tools/sprite-lora/make-contact-sheet.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { decodePng } from '../sprite-gen/lib/png.mjs';
import { makeContactSheet } from '../sprite-gen/lib/image.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const DATASET = path.join(HERE, 'dataset');
const OUT = path.join(ROOT, 'docs/screenshots/lora-dataset.jpg');

const require = createRequire(import.meta.url);
let jpeg;
try {
  jpeg = require('jpeg-js');
} catch {
  jpeg = require(path.join(HERE, '../sprite-gen/node_modules/jpeg-js'));
}

function typeRank(name) {
  if (name.startsWith('walk-')) return 0;
  if (name.startsWith('portrait-')) return 1;
  if (/-idle-|-attack-/.test(name)) return 2;
  return 3;
}

const names = fs.readdirSync(DATASET).filter((f) => f.endsWith('.png')).sort((a, b) => {
  const d = typeRank(a) - typeRank(b);
  return d !== 0 ? d : a.localeCompare(b);
});
if (names.length === 0) throw new Error('No crops in dataset/. Run build-dataset.mjs first.');

const items = names.map((file) => ({
  name: file.replace(/\.png$/, ''),
  image: decodePng(fs.readFileSync(path.join(DATASET, file))),
}));

const sheet = makeContactSheet(items, { cellSize: 96, maxCols: 16 });
const rgba = Buffer.from(sheet.data.buffer, sheet.data.byteOffset, sheet.data.length);
const encoded = jpeg.encode({ data: rgba, width: sheet.width, height: sheet.height }, 86);
fs.mkdirSync(path.dirname(OUT), { recursive: true });
fs.writeFileSync(OUT, encoded.data);
console.log(`contact sheet: ${path.relative(ROOT, OUT)} (${sheet.width}x${sheet.height}, ${items.length} crops, ${(encoded.data.length / 1024).toFixed(0)} KB)`);
