#!/usr/bin/env node
// npm run style:check [-- --json]
// Scans every PNG under public/assets against data/palette.json and the art manifest.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkStyle, formatStyleReport } from './lib/style-check.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));

const result = checkStyle({
  assetsDir: path.join(ROOT, 'public', 'assets'),
  dataDir: path.join(ROOT, 'data'),
});

if (args.has('--json')) {
  process.stdout.write(JSON.stringify(result, null, 2) + '\n');
} else {
  console.log(formatStyleReport(result));
}
process.exit(result.ok ? 0 : 1);
