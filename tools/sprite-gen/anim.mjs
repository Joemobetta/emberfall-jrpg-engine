#!/usr/bin/env node
/**
 * Sprite Studio animator — command line batch path.
 *
 * Turn a still sprite (or an existing sheet) into engine-ready animation sheets, an APNG/GIF
 * preview, a contact sheet and an anim.json manifest snippet. No network and no GPU needed.
 *
 * Usage:
 *   node tools/sprite-gen/anim.mjs --source <file.png> --kind character|npc|enemy [options]
 *   node tools/sprite-gen/anim.mjs --batch tools/sprite-gen/anim-batch.example.json
 *
 * Options:
 *   --source FILE       Still PNG (or sheet PNG with --sheet COLSxROWS)
 *   --kind KIND         character (4-direction walk), npc (walk + idle + talk) or enemy
 *                       (idle, move, attack, hurt, death). Default: enemy for 64x64 sources, else character.
 *   --sheet COLSxROWS   Treat the source as a grid sheet (for example 4x4). Omit for a single still.
 *   --frames N          Character/NPC: 4 or 8 walk frames. Enemy: 4, 6 or 8 frames per row. Default 4.
 *   --facing DIR        Single still only: down (default), left, right or up.
 *   --fps N             Preview speed for the GIF/APNG (1..30). Default: each clip's own speed.
 *   --clip ID           Clip for the preview files (walk-down, idle, attack, ...). Default: walk-down / idle.
 *   --name NAME         Output name (default: source file name).
 *   --out DIR           Output folder (default tools/sprite-gen/out). Files go to DIR/anim/NAME/.
 *   --shadow            Draw the 50% dither ground shadow inside frames (off by default: the engine
 *                       already draws its own shadow under sprites).
 *   --batch FILE        JSON array (or {items:[...]}) of jobs with the same fields as the flags.
 *   -h, --help          Show this help.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodeImage } from './lib/image.mjs';
import { DEFAULT_OUT_DIR, DEFAULT_PALETTE_FILE, sanitizeName } from './lib/core.mjs';
import { buildAnimation, writeAnimationFiles } from './lib/anim.mjs';

const HELP = `Sprite Studio animator - make engine-ready animations from a still or a sheet.

Usage:
  node tools/sprite-gen/anim.mjs --source <file.png> --kind character|npc|enemy [options]
  node tools/sprite-gen/anim.mjs --batch <jobs.json> [--out DIR]

Options:
  --source FILE       Still PNG (or sheet PNG together with --sheet)
  --kind KIND         character | npc | enemy   (default: enemy for 64x64, else character)
  --sheet COLSxROWS   Source is a grid sheet, e.g. 4x4 (omit for one still)
  --frames N          character/npc: 4 or 8 walk frames; enemy: 4, 6 or 8 (default 4)
  --facing DIR        Single still facing: down (default), left, right, up
  --fps N             Preview speed for preview.gif / preview.apng (1..30)
  --clip ID           Clip to use for the preview files (default walk-down, or idle for enemy)
  --name NAME         Output name (default: the source file name)
  --out DIR           Output folder (default tools/sprite-gen/out)
  --shadow            Draw the dither ground shadow (off by default; the engine draws its own)
  --batch FILE        JSON array of jobs {source, kind, sheet, frames, facing, fps, clip, name, shadow}
  -h, --help          Show this help

Writes DIR/anim/NAME/: the engine sheet(s), frames/, preview.gif, preview.apng,
contact-sheet.png and anim.json (with the manifest fields to paste into data/art-manifest.json).
`;

function fail(message) {
  console.error(message);
  process.exitCode = 1;
}

function parseSheet(text) {
  const m = /^(\d+)\s*[xX]\s*(\d+)$/.exec(String(text).trim());
  if (!m) throw new Error(`--sheet must look like 4x4 (got ${JSON.stringify(text)}).`);
  return { cols: Number(m[1]), rows: Number(m[2]) };
}

function parseArgs(argv) {
  const args = { shadow: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) throw new Error(`Missing value for ${a}.`);
      i++;
      return v;
    };
    if (a === '-h' || a === '--help') args.help = true;
    else if (a === '--source') args.source = next();
    else if (a === '--kind') args.kind = next();
    else if (a === '--sheet') args.sheet = parseSheet(next());
    else if (a === '--frames') args.frames = Number(next());
    else if (a === '--facing') args.facing = next();
    else if (a === '--fps') args.fps = Number(next());
    else if (a === '--clip') args.clip = next();
    else if (a === '--name') args.name = next();
    else if (a === '--out') args.out = next();
    else if (a === '--batch') args.batch = next();
    else if (a === '--shadow') args.shadow = true;
    else throw new Error(`Unknown option ${a}. Use --help for the list.`);
  }
  return args;
}

function loadBatch(file) {
  let data;
  try { data = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (err) { throw new Error(`Cannot read batch file ${file}: ${err.message}`); }
  const items = Array.isArray(data) ? data : data?.items;
  if (!Array.isArray(items) || items.length === 0) throw new Error(`Batch file ${file} must be a non-empty JSON array (or {items:[...]}) of animation jobs.`);
  return items;
}

/** Run one animation job from flags/batch entry. Returns the written summary. */
export function runAnimJob(job, { outDir = DEFAULT_OUT_DIR, palettePath = DEFAULT_PALETTE_FILE } = {}) {
  if (!job || typeof job !== 'object') throw new Error('A job must be an object with a source file.');
  if (typeof job.source !== 'string' || !job.source.trim()) throw new Error('Each job needs a "source" PNG path.');
  const sourcePath = path.resolve(job.source);
  let bytes;
  try { bytes = fs.readFileSync(sourcePath); } catch (err) { throw new Error(`Cannot read source image ${job.source}: ${err.message}`); }
  let image;
  try { image = decodeImage(bytes); } catch (err) { throw new Error(`Cannot decode ${job.source}: ${err.message}`); }
  const sheet = job.sheet ? (typeof job.sheet === 'string' ? parseSheet(job.sheet) : { cols: Number(job.sheet.cols), rows: Number(job.sheet.rows) }) : null;
  const kind = job.kind || (image.width === 64 && image.height === 64 && !sheet ? 'enemy' : 'character');
  const name = sanitizeName(job.name || path.basename(job.source).replace(/\.[^.]+$/, '') || 'anim');
  const built = buildAnimation({
    image,
    kind,
    frames: job.frames === undefined ? 4 : Number(job.frames),
    facing: job.facing || 'down',
    sheet,
    shadow: job.shadow === true,
    name,
    palettePath,
  });
  const written = writeAnimationFiles(built, {
    outDir,
    palettePath,
    fps: job.fps === undefined || job.fps === null ? null : Number(job.fps),
    previewClip: job.clip || null,
    sourceInfo: { type: 'file', name: path.basename(job.source) },
  });
  return { built, written };
}

function printResult(result) {
  const { built, written } = result;
  const rel = (p) => path.relative(process.cwd(), p) || p;
  console.log(`\n${built.name} (${built.kind}, ${built.framesPerRow} frames per row)`);
  for (const s of written.sheets) console.log(`  sheet        ${rel(s.file)}  (${s.width}x${s.height})  ${s.label}`);
  console.log(`  clips        ${built.clips.map((c) => `${c.id} [${c.images.length}]`).join(', ')}`);
  console.log(`  preview      ${rel(written.preview.gif)}  and  ${rel(written.preview.apng)}  (${written.preview.label}, ${written.preview.fps} fps)`);
  console.log(`  contact      ${rel(written.contactSheet)}`);
  console.log(`  metadata     ${rel(written.json)}`);
  console.log(`  palette      ${written.paletteColours.coloursUsed} colours used, ${written.paletteColours.onlyPaletteColours.length} off-palette`);
  if (built.derived.length) console.log(`  derived rows ${built.derived.join('; ')}`);
}

function main() {
  let args;
  try { args = parseArgs(process.argv.slice(2)); } catch (err) { fail(err.message); return; }
  if (args.help) { console.log(HELP); return; }
  const outDir = path.resolve(args.out || DEFAULT_OUT_DIR);
  try {
    if (args.batch) {
      const items = loadBatch(path.resolve(args.batch));
      for (const item of items) {
        const job = { ...item };
        if (job.source) job.source = path.resolve(path.dirname(path.resolve(args.batch)), job.source);
        if (args.out) job.out = args.out;
        const result = runAnimJob(job, { outDir: job.out ? path.resolve(job.out) : outDir });
        printResult(result);
      }
      return;
    }
    if (!args.source) { fail('Give --source <file.png> or --batch <file.json>. Use --help for the list.'); return; }
    const result = runAnimJob({ ...args, source: path.resolve(args.source) }, { outDir });
    printResult(result);
  } catch (err) {
    fail(`anim: ${err.message}`);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
