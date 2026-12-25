#!/usr/bin/env node
/** Copy the generated placeholder PNGs from art-fallback/ over public/assets/, then run art:check. */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'art-fallback');
const DST = path.join(ROOT, 'public', 'assets');

function copyDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    if (ent.name === 'README.md') continue;
    const a = path.join(from, ent.name);
    const b = path.join(to, ent.name);
    if (ent.isDirectory()) copyDir(a, b);
    else if (ent.name.toLowerCase().endsWith('.png')) fs.copyFileSync(a, b);
  }
}

if (!fs.existsSync(SRC)) {
  console.error('art-fallback/ is missing.');
  process.exit(1);
}
copyDir(SRC, DST);
console.log('Restored the generated placeholder art from art-fallback/ into public/assets/.');
const check = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'art-manifest.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' });
process.exit(check.status ?? 1);
