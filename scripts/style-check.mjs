#!/usr/bin/env node
// npm run style:check [-- --json]
// Scans every PNG under public/assets against data/palette.json and the art manifest.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStyle, formatStyleReport } from './lib/style-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const args = new Set(argv);
const modeIdx = argv.indexOf('--mode');
const mode = modeIdx >= 0 ? argv[modeIdx + 1] : (args.has('--32bit') ? '32bit' : null);
if (mode && !['pixel', '32bit'].includes(mode)) {
  console.error(`Unknown style mode "${mode}". Use --mode pixel or --mode 32bit.`);
  process.exit(2);
}

const result = checkStyle({
  assetsDir: path.join(ROOT, 'public', 'assets'),
  dataDir: path.join(ROOT, 'data'),
  mode,
});

if (args.has('--json')) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else {
  console.log(formatStyleReport(result));
}
process.exit(result.ok ? 0 : 1);
