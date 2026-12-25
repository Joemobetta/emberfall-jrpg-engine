#!/usr/bin/env node
/**
 * Emberfall sprite generator CLI.
 * Calls Cloudflare Workers AI for sprite images, saves PNG files, and can
 * box-downscale, map to the game palette, cut out the background and slice sheets.
 * Shared code lives in lib/core.mjs; Sprite Studio uses the same code.
 *
 * Usage: node tools/sprite-gen/sprite-gen.mjs --help
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STYLE_PHRASES,
  DEFAULT_MODEL,
  DEFAULT_STEPS,
  DEFAULT_CUTOUT_TOLERANCE,
  DEFAULT_OUT_DIR,
  DEFAULT_ENV_FILE,
  buildPrompt,
  sanitizeName,
  readDotEnv,
  loadCredentials,
  loadBatch,
  loadPaletteFile,
  missingCredentials,
  buildModelPayload,
  requestImage,
  cleanupImage,
  renderEntry,
  writeContactSheet,
  MODELS,
} from './lib/core.mjs';

export {
  STYLE_PHRASES,
  buildPrompt,
  sanitizeName,
  readDotEnv,
  loadCredentials,
  loadBatch,
  loadPaletteFile,
  requestImage,
  cleanupImage,
};

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const VALUE_FLAGS = new Set(['--prompt', '--batch', '--kind', '--model', '--steps', '--out', '--pixel', '--palette', '--sheet']);

function usage() {
  const modelLines = MODELS.map((m) => `                           ${m.id} (steps 1-${m.maxSteps}, default ${m.defaultSteps})`).join('\n');
  return `Emberfall sprite generator

Usage:
  node tools/sprite-gen/sprite-gen.mjs --prompt "text" [options]
  node tools/sprite-gen/sprite-gen.mjs --batch tools/sprite-gen/batch.example.json [options]

Inputs:
  --prompt "text"          Generate one image from this prompt.
  --batch file.json        Generate every entry: [{"name": "...", "prompt": "...", "kind": "monster"}]
  --kind KIND              Prepend the style phrase for: monster | item | portrait | tile | character.
                           In a batch, an entry's own "kind" wins over this flag.

Generation:
  --model MODEL            Workers AI model (default ${DEFAULT_MODEL}). Known models:
${modelLines}
  --steps N                Diffusion steps (default ${DEFAULT_STEPS}; must fit the model's limit).
  --out DIR                Output folder (default tools/sprite-gen/out/).
  --dry-run                Print the requests and exit. No network call, no cost.

Clean-up, in this order:
  --pixel N                Box-downscale so the longest side is N px (for example 64).
  --palette FILE           Map every pixel to the nearest colour in a palette file (for example data/palette.json).
  --cutout [TOL]           Flood-fill the plain background from the corners to transparent (tolerance default ${DEFAULT_CUTOUT_TOLERANCE}).
  --sheet COLSxROWS        Cut the cleaned image into equal cells (for example 4x4) and save each frame plus sheet.json.

Credentials:
  CF_ACCOUNT_ID and CF_API_TOKEN come from the environment or from tools/sprite-gen/.env.

  -h, --help               Show this help.
`;
}

function parseIntStrict(value, flag, min = 0) {
  if (!/^-?\d+$/.test(String(value))) throw new Error(`${flag} needs a whole number (got ${JSON.stringify(value)}).`);
  const n = Number(value);
  if (!Number.isInteger(n) || n < min) throw new Error(`${flag} needs a whole number >= ${min} (got ${value}).`);
  return n;
}

export function parseArgs(argv) {
  const args = {
    prompt: null,
    batch: null,
    kind: null,
    model: DEFAULT_MODEL,
    steps: DEFAULT_STEPS,
    out: null,
    pixel: null,
    palette: null,
    cutout: null,
    sheet: null,
    dryRun: false,
    help: false,
  };
  const list = [...argv];
  while (list.length > 0) {
    let arg = list.shift();
    let inlineValue = null;
    if (arg.startsWith('--') && arg.includes('=')) {
      const eq = arg.indexOf('=');
      inlineValue = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const takeValue = () => {
      if (inlineValue !== null) return inlineValue;
      const next = list.shift();
      if (next === undefined) throw new Error(`${arg} needs a value.`);
      return next;
    };
    if (arg === '--help' || arg === '-h') {
      args.help = true;
    } else if (arg === '--dry-run') {
      if (inlineValue !== null) throw new Error('--dry-run does not take a value.');
      args.dryRun = true;
    } else if (arg === '--prompt') {
      args.prompt = takeValue();
    } else if (arg === '--batch') {
      args.batch = takeValue();
    } else if (arg === '--kind') {
      const kind = takeValue();
      if (!STYLE_PHRASES[kind]) throw new Error(`Unknown kind "${kind}". Use one of: ${Object.keys(STYLE_PHRASES).join(', ')}.`);
      args.kind = kind;
    } else if (arg === '--model') {
      const model = takeValue();
      if (!model.trim()) throw new Error('--model needs a model name.');
      args.model = model.trim();
    } else if (arg === '--steps') {
      args.steps = parseIntStrict(takeValue(), '--steps', 1);
    } else if (arg === '--out') {
      args.out = takeValue();
    } else if (arg === '--pixel') {
      args.pixel = parseIntStrict(takeValue(), '--pixel', 1);
    } else if (arg === '--palette') {
      args.palette = takeValue();
    } else if (arg === '--cutout') {
      if (inlineValue !== null) {
        args.cutout = parseIntStrict(inlineValue, '--cutout', 0);
      } else if (list.length > 0 && /^\d+$/.test(list[0])) {
        args.cutout = parseIntStrict(list.shift(), '--cutout', 0);
      } else {
        args.cutout = DEFAULT_CUTOUT_TOLERANCE;
      }
    } else if (arg === '--sheet') {
      const value = takeValue();
      const m = /^(\d+)[xX](\d+)$/.exec(value.trim());
      if (!m) throw new Error(`--sheet needs COLSxROWS, for example 4x4 (got ${JSON.stringify(value)}).`);
      args.sheet = { cols: parseIntStrict(m[1], '--sheet cols', 1), rows: parseIntStrict(m[2], '--sheet rows', 1) };
    } else if (VALUE_FLAGS.has(arg)) {
      throw new Error(`${arg} is not handled.`);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }
  return args;
}

function displayPath(p) {
  const rel = path.relative(process.cwd(), p);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return p;
  return rel;
}

function describeCleanup(args, palettePath) {
  const steps = [];
  if (args.pixel !== null) steps.push(`--pixel ${args.pixel}`);
  if (palettePath) steps.push(`--palette ${displayPath(palettePath)}`);
  if (args.cutout !== null) steps.push(`--cutout ${args.cutout}`);
  return steps;
}

async function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    process.stdout.write(usage());
    return;
  }
  if (args.prompt === null && args.batch === null) {
    throw new Error('Give either --prompt "text" or --batch file.json. Run with --help for options.');
  }
  if (args.prompt !== null && args.batch !== null) {
    throw new Error('Use --prompt or --batch, not both.');
  }

  const cwd = process.cwd();
  const outDir = args.out ? path.resolve(cwd, args.out) : DEFAULT_OUT_DIR;
  const palettePath = args.palette ? path.resolve(cwd, args.palette) : null;
  const paletteColors = palettePath ? loadPaletteFile(palettePath) : null;

  let entries;
  if (args.prompt !== null) {
    if (!args.prompt.trim()) throw new Error('--prompt must not be empty.');
    entries = [{ name: 'sprite', prompt: args.prompt.trim(), kind: args.kind }];
  } else {
    entries = loadBatch(path.resolve(cwd, args.batch));
  }

  if (args.dryRun) {
    const accountLabel = process.env.CF_ACCOUNT_ID || '<CF_ACCOUNT_ID>';
    const cleanup = describeCleanup(args, palettePath);
    for (const entry of entries) {
      const kind = entry.kind ?? args.kind;
      const prompt = buildPrompt(entry.prompt, kind);
      const name = sanitizeName(entry.name);
      const url = `https://api.cloudflare.com/client/v4/accounts/${accountLabel}/ai/run/${args.model}`;
      console.log('[dry-run] No network call, no cost.');
      console.log(`[dry-run] POST ${url}`);
      console.log('[dry-run] Authorization: Bearer <CF_API_TOKEN>');
      console.log(`[dry-run] Body: ${JSON.stringify(buildModelPayload(args.model, prompt, args.steps))}`);
      console.log(`[dry-run] Would save: ${displayPath(path.join(outDir, `${name}.png`))}`);
      if (cleanup.length > 0) console.log(`[dry-run] Clean-up: ${cleanup.join(' -> ')}`);
      if (args.sheet) {
        console.log(`[dry-run] Sheet: cut into ${args.sheet.cols}x${args.sheet.rows} cells -> ${displayPath(path.join(outDir, `${name}-frames`))}/frame-*.png + sheet.json`);
      }
      console.log('');
    }
    if (args.batch !== null) {
      console.log(`[dry-run] Batch contact sheet: ${displayPath(path.join(outDir, 'contact-sheet.png'))}`);
    }
    return;
  }

  const credentials = loadCredentials(DEFAULT_ENV_FILE);
  const missing = missingCredentials(credentials);
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(' and ')}. Set ${missing.length > 1 ? 'them' : 'it'} in your environment, ` +
        'or copy tools/sprite-gen/.env.example to tools/sprite-gen/.env and fill in the values.',
    );
  }

  const made = [];
  for (const entry of entries) {
    const kind = entry.kind ?? args.kind;
    const name = sanitizeName(entry.name);
    console.log(`Generating ${name} (${args.model}, steps ${args.steps})...`);
    const result = await renderEntry({
      name,
      prompt: entry.prompt,
      kind,
      model: args.model,
      steps: args.steps,
      pixel: args.pixel,
      paletteColors,
      cutoutTolerance: args.cutout,
      sheet: args.sheet,
      outDir,
      accountId: credentials.accountId,
      apiToken: credentials.apiToken,
    });
    console.log(displayPath(result.pngPath));
    for (const framePath of result.framePaths) console.log(displayPath(framePath));
    if (result.sheetJsonPath) console.log(displayPath(result.sheetJsonPath));
    made.push({ name: result.name, image: result.image });
  }

  if (args.batch !== null) {
    const sheetPath = writeContactSheet(made, outDir);
    console.log(displayPath(sheetPath));
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main(process.argv.slice(2)).catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exitCode = 1;
  });
}
