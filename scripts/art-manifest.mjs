#!/usr/bin/env node
/**
 * Art manifest command.
 *   node scripts/art-manifest.mjs --check   validate data/art-manifest.json against public/assets
 *   node scripts/art-manifest.mjs --write   add untracked images in public/assets to the manifest (sync)
 *   node scripts/art-manifest.mjs --init    create data/art-manifest.json from the Stage 1 manifest.json
 *
 * Exit code 0 on success, 1 when the check finds errors.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  artManifestPath,
  assetsDirOf,
  buildRuntimeManifest,
  checkArtManifest,
  createArtManifestFromLegacy,
  loadArtManifest,
  syncArtManifest,
  writeArtManifest,
} from './lib/art-manifest.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const assetsDir = assetsDirOf(ROOT);
const file = artManifestPath(ROOT);

function report(result) {
  for (const e of result.errors) {
    const tag = e.severity === 'error' ? 'ERROR' : 'WARN ';
    console.log(`  ${tag} ${e.file}${e.field ? ` [${e.field}]` : ''}: ${e.message}`);
  }
  console.log(`  ${result.assetsChecked} assets checked, ${result.imagesOnDisk} images on disk, ${result.errors.filter((e) => e.severity === 'error').length} errors, ${result.warnings || 0} warnings.`);
}

async function main() {
  if (args.has('--init')) {
    const legacyFile = path.join(ROOT, 'data', 'manifest.json');
    const legacy = fs.existsSync(legacyFile) ? JSON.parse(fs.readFileSync(legacyFile, 'utf8')) : {};
    const art = createArtManifestFromLegacy(legacy, assetsDir);
    const synced = syncArtManifest(art, { assetsDir });
    await writeArtManifest(ROOT, synced.manifest);
    console.log(`Wrote ${path.relative(ROOT, file)} (${Object.keys(synced.manifest.assets).length} assets, ${synced.added.length} added from files).`);
  } else if (args.has('--write')) {
    let art = loadArtManifest(ROOT);
    if (!art) {
      const legacyFile = path.join(ROOT, 'data', 'manifest.json');
      const legacy = fs.existsSync(legacyFile) ? JSON.parse(fs.readFileSync(legacyFile, 'utf8')) : {};
      art = createArtManifestFromLegacy(legacy, assetsDir);
    }
    const synced = syncArtManifest(art, { assetsDir });
    await writeArtManifest(ROOT, synced.manifest);
    console.log(`Synced ${path.relative(ROOT, file)}: ${synced.added.length} new asset(s) added.`);
    if (synced.added.length) for (const id of synced.added) console.log(`  + ${id}`);
    const result = checkArtManifest(synced.manifest, { assetsDir, file: 'art-manifest.json' });
    report(result);
    if (!result.ok) process.exitCode = 1;
  } else {
    const art = loadArtManifest(ROOT);
    if (!art) {
      console.error('data/art-manifest.json is missing. Run "node scripts/art-manifest.mjs --init".');
      process.exitCode = 1;
      return;
    }
    const result = checkArtManifest(art, { assetsDir, file: 'art-manifest.json' });
    console.log('Art manifest check:');
    report(result);
    // Also make sure the runtime view builds and every tileset has tiles.
    const runtime = buildRuntimeManifest(art);
    const tiles = Object.values(runtime.tilesets).reduce((n, ts) => n + Object.keys(ts.tiles || {}).length, 0);
    if (!tiles) {
      console.log('  ERROR runtime manifest has no tiles.');
      process.exitCode = 1;
    }
    if (!result.ok) process.exitCode = 1;
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
