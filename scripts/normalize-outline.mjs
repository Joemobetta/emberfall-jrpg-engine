#!/usr/bin/env node
// Normalize the outer outline of Sprite Animator sheets to Abyss Ink (#0f1031).
// Navi's source sheets use dark palette shades for some outlines; the animator keeps those
// pixels. This script rewrites only dark silhouette-edge pixels (opaque pixels next to
// transparency, luminance < 84) so every new animation sheet has the same ink outline.
// Usage: node scripts/normalize-outline.mjs <file-or-dir> [...]
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './lib/png.mjs';

const INK = { r: 15, g: 16, b: 49 };
const DARK_LUM = 84;

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function collect(args) {
  const files = [];
  for (const arg of args) {
    const p = path.resolve(arg);
    if (!fs.existsSync(p)) continue;
    const st = fs.statSync(p);
    if (st.isDirectory()) {
      for (const name of fs.readdirSync(p)) if (name.endsWith('.png')) files.push(path.join(p, name));
    } else if (nameHasPng(p)) files.push(p);
  }
  return files;
}

function nameHasPng(p) { return p.endsWith('.png'); }

function normalize(file) {
  const img = decodePng(fs.readFileSync(file));
  const { width, height, data } = img;
  let changed = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (data[o + 3] < 250) continue;
      let edge = false;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (data[(ny * width + nx) * 4 + 3] < 250) { edge = true; break; }
      }
      if (!edge) continue;
      const r = data[o], g = data[o + 1], b = data[o + 2];
      if (r === INK.r && g === INK.g && b === INK.b) continue;
      if (luminance(r, g, b) >= DARK_LUM) continue;
      data[o] = INK.r; data[o + 1] = INK.g; data[o + 2] = INK.b;
      changed++;
    }
  }
  if (changed) fs.writeFileSync(file, encodePng(width, height, data));
  return changed;
}

const files = collect(process.argv.slice(2));
let total = 0;
for (const file of files) {
  const n = normalize(file);
  total += n;
  if (n) console.log(`${path.relative(process.cwd(), file)}: ${n} edge pixels -> #0f1031`);
}
console.log(`normalized ${files.length} PNG(s), ${total} edge pixels changed`);
