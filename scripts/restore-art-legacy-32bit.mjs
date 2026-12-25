#!/usr/bin/env node
/**
 * Restore the pre-32-bit look: replace public/assets/ with art-legacy-32bit/assets/
 * and restore data/art-manifest.json + data/palette.json from the same backup, then run art:check.
 * To return to the 32-bit look afterwards, restore those three paths from git.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BACKUP = path.join(ROOT, 'art-legacy-32bit');
const ASSETS = path.join(ROOT, 'public', 'assets');
const DATA = path.join(ROOT, 'data');

if (!fs.existsSync(path.join(BACKUP, 'assets')) || !fs.existsSync(path.join(BACKUP, 'data', 'art-manifest.json'))) {
  console.error('art-legacy-32bit/ is missing or incomplete.');
  process.exit(1);
}

fs.rmSync(ASSETS, { recursive: true, force: true });
fs.cpSync(path.join(BACKUP, 'assets'), ASSETS, { recursive: true });
fs.copyFileSync(path.join(BACKUP, 'data', 'art-manifest.json'), path.join(DATA, 'art-manifest.json'));
fs.copyFileSync(path.join(BACKUP, 'data', 'palette.json'), path.join(DATA, 'palette.json'));
console.log('Restored the pre-32-bit art, art-manifest.json and palette.json from art-legacy-32bit/.');
console.log('Run `npm run build` before serving the production bundle. To return to the 32-bit look: `git checkout -- public/assets data/art-manifest.json data/palette.json`.');
const check = spawnSync(process.execPath, [path.join(ROOT, 'scripts', 'art-manifest.mjs'), '--check'], { cwd: ROOT, stdio: 'inherit' });
process.exit(check.status ?? 1);
