#!/usr/bin/env node
/**
 * Emberfall sprite generator.
 * Calls Cloudflare Workers AI (flux-1-schnell) for sprite images, saves PNG files,
 * and can box-downscale, map to the game palette, cut out the background and slice sheets.
 *
 * Usage: node tools/sprite-gen/sprite-gen.mjs --help
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  decodeImage,
  encodeImage,
  boxDownscale,
  mapToPalette,
  cutout,
  sliceGrid,
  makeContactSheet,
} from './lib/image.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
const DEFAULT_MODEL = '@cf/black-forest-labs/flux-1-schnell';
const DEFAULT_STEPS = 4;
const DEFAULT_CUTOUT_TOLERANCE = 32;

// Style phrases come from docs/STYLE_GUIDE.md (section 1 "The one rule", section 5/6 sizes and shapes).
const BASE_STYLE =
  'top-down 16-bit snes-style JRPG pixel art, flat shading, dark outline, single subject, plain solid background.';

export const STYLE_PHRASES = {
  monster: `${BASE_STYLE} Enemy sprite: one full-body monster, clear silhouette, centered in the frame with clear margin.`,
  item: `${BASE_STYLE} Item icon: one object on a flat square plate, centered, readable at 32 px.`,
  portrait: `${BASE_STYLE} Character portrait: one bust, face centered in the upper middle, hard cut-out edges, flat backdrop.`,
  tile: `${BASE_STYLE} Tile: one seamless terrain tile, top-down, grid aligned.`,
  character: `${BASE_STYLE} Character sprite: one full-body figure, large head, short body, feet at the bottom center.`,
};

/** Prepend the style phrase for a kind to a prompt. */
export function buildPrompt(prompt, kind) {
  if (!kind) return prompt;
  const phrase = STYLE_PHRASES[kind];
  if (!phrase) throw new Error(`Unknown kind "${kind}". Use one of: ${Object.keys(STYLE_PHRASES).join(', ')}.`);
  return `${phrase} ${prompt}`;
}

/** Turn a batch name into a safe file name (no path separators or odd characters). */
export function sanitizeName(name) {
  const safe = String(name ?? '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '').replace(/^[-.]+|[-.]+$/g, '');
  if (!safe) throw new Error(`Invalid image name: ${JSON.stringify(name)}`);
  return safe;
}

const VALUE_FLAGS = new Set(['--prompt', '--batch', '--kind', '--model', '--steps', '--out', '--pixel', '--palette', '--sheet']);

function usage() {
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
  --model MODEL            Workers AI model (default ${DEFAULT_MODEL}).
  --steps N                Diffusion steps (default ${DEFAULT_STEPS}).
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

/** Read KEY=VALUE pairs from a .env file. Missing file returns an empty object. */
export function readDotEnv(file) {
  const result = {};
  let text;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return result;
  }
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let value = m[2].trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    result[m[1]] = value;
  }
  return result;
}

/** Load credentials: environment first, then tools/sprite-gen/.env. */
export function loadCredentials(envFile = path.join(SCRIPT_DIR, '.env')) {
  const fileEnv = readDotEnv(envFile);
  const accountId = (process.env.CF_ACCOUNT_ID || fileEnv.CF_ACCOUNT_ID || '').trim();
  const apiToken = (process.env.CF_API_TOKEN || fileEnv.CF_API_TOKEN || '').trim();
  return { accountId, apiToken };
}

/** Load the batch file and normalise it to a list of entries. */
export function loadBatch(file) {
  let data;
  try {
    data = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read batch file ${file}: ${err.message}`);
  }
  const rawItems = Array.isArray(data) ? data : data?.items;
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new Error(`Batch file ${file} must be a non-empty JSON array (or {"items": [...]}) of {name, prompt} entries.`);
  }
  return rawItems.map((item, i) => {
    if (!item || typeof item !== 'object') throw new Error(`Batch entry ${i + 1} must be an object with name and prompt.`);
    if (typeof item.name !== 'string' || !item.name.trim()) throw new Error(`Batch entry ${i + 1} needs a non-empty "name".`);
    if (typeof item.prompt !== 'string' || !item.prompt.trim()) throw new Error(`Batch entry ${i + 1} ("${item.name}") needs a non-empty "prompt".`);
    if (item.kind !== undefined && item.kind !== null && !STYLE_PHRASES[item.kind]) {
      throw new Error(`Batch entry ${i + 1} ("${item.name}") has unknown kind "${item.kind}". Use one of: ${Object.keys(STYLE_PHRASES).join(', ')}.`);
    }
    return {
      name: sanitizeName(item.name),
      prompt: item.prompt.trim(),
      kind: item.kind ?? null,
    };
  });
}

function looksLikeImage(buf) {
  const png = buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a;
  const jpeg = buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
  return png || jpeg;
}

/**
 * Call Workers AI and return the image bytes (JPEG or PNG).
 * On any API error the thrown Error carries the full Cloudflare response.
 */
export async function requestImage({ accountId, apiToken, model, prompt, steps }) {
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  let res;
  try {
    res = await fetch(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ prompt, steps }),
    });
  } catch (err) {
    throw new Error(`Could not reach Cloudflare Workers AI: ${err.message}`);
  }
  const contentType = res.headers.get('content-type') || '';
  const raw = Buffer.from(await res.arrayBuffer());
  const text = raw.toString('utf8');
  let data = null;
  if (contentType.includes('json') || /^\s*[{[]/.test(text)) {
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
  }

  if (!res.ok || (data && data.success === false)) {
    const detail = text || `(empty body, HTTP ${res.status})`;
    throw new Error(`Cloudflare Workers AI request failed (HTTP ${res.status}).\nCloudflare response: ${detail}`);
  }

  // Some models return raw image bytes instead of JSON.
  if (!data) {
    if (looksLikeImage(raw)) return raw;
    throw new Error(`Unexpected response from Workers AI (no JSON and not an image).\nCloudflare response: ${text}`);
  }

  let image = data?.result?.image ?? data?.image ?? data?.result?.images?.[0];
  if (Array.isArray(image)) image = image[0];
  if (image === undefined && typeof data?.result === 'string' && data.result.length > 64) image = data.result;
  if (typeof image !== 'string' || !image.trim()) {
    throw new Error(`Workers AI response did not contain an image.\nCloudflare response: ${text}`);
  }
  let base64 = image.trim();
  const dataUrl = /^data:[^;]+;base64,(.*)$/s.exec(base64);
  if (dataUrl) base64 = dataUrl[1];
  base64 = base64.replace(/\s+/g, '');
  const bytes = Buffer.from(base64, 'base64');
  if (bytes.length === 0) {
    throw new Error(`Workers AI returned an empty image.\nCloudflare response: ${text}`);
  }
  return bytes;
}

function displayPath(p) {
  const rel = path.relative(process.cwd(), p);
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return p;
  return rel;
}

/** Apply the optional clean-up steps, in order: pixel, palette, cutout. */
export function cleanupImage(image, { pixel = null, paletteColors = null, cutoutTolerance = null } = {}) {
  let out = image;
  if (pixel !== null) out = boxDownscale(out, pixel);
  if (paletteColors !== null) out = mapToPalette(out, paletteColors);
  if (cutoutTolerance !== null) out = cutout(out, cutoutTolerance);
  return out;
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
  const outDir = args.out ? path.resolve(cwd, args.out) : path.join(SCRIPT_DIR, 'out');
  const palettePath = args.palette ? path.resolve(cwd, args.palette) : null;
  let paletteColors = null;
  if (palettePath) {
    let paletteData;
    try {
      paletteData = JSON.parse(fs.readFileSync(palettePath, 'utf8'));
    } catch (err) {
      throw new Error(`Cannot read palette file ${palettePath}: ${err.message}`);
    }
    const colors = Array.isArray(paletteData) ? paletteData : paletteData?.colors;
    if (!Array.isArray(colors) || colors.length === 0) {
      throw new Error(`Palette file ${palettePath} needs a non-empty "colors" list.`);
    }
    paletteColors = colors;
  }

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
      console.log(`[dry-run] Body: ${JSON.stringify({ prompt, steps: args.steps })}`);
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

  const { accountId, apiToken } = loadCredentials();
  const missing = [];
  if (!accountId) missing.push('CF_ACCOUNT_ID');
  if (!apiToken) missing.push('CF_API_TOKEN');
  if (missing.length > 0) {
    throw new Error(
      `Missing ${missing.join(' and ')}. Set ${missing.length > 1 ? 'them' : 'it'} in your environment, ` +
        'or copy tools/sprite-gen/.env.example to tools/sprite-gen/.env and fill in the values.',
    );
  }

  fs.mkdirSync(outDir, { recursive: true });
  const made = [];

  for (const entry of entries) {
    const kind = entry.kind ?? args.kind;
    const prompt = buildPrompt(entry.prompt, kind);
    const name = sanitizeName(entry.name);

    console.log(`Generating ${name} (${args.model}, steps ${args.steps})...`);
    const rawBytes = await requestImage({ accountId, apiToken, model: args.model, prompt, steps: args.steps });

    let image;
    try {
      image = decodeImage(rawBytes);
    } catch (err) {
      throw new Error(`Could not decode the image for "${name}": ${err.message}`);
    }
    image = cleanupImage(image, {
      pixel: args.pixel,
      paletteColors,
      cutoutTolerance: args.cutout,
    });

    const pngPath = path.join(outDir, `${name}.png`);
    fs.writeFileSync(pngPath, encodeImage(image));
    console.log(displayPath(pngPath));

    if (args.sheet) {
      let grid;
      try {
        grid = sliceGrid(image, args.sheet.cols, args.sheet.rows);
      } catch (err) {
        throw new Error(`${name}: ${err.message}`);
      }
      const framesDir = path.join(outDir, `${name}-frames`);
      fs.mkdirSync(framesDir, { recursive: true });
      const frameFiles = [];
      for (const frame of grid.frames) {
        const file = `frame-${String(frame.index).padStart(2, '0')}.png`;
        fs.writeFileSync(
          path.join(framesDir, file),
          encodeImage({ width: grid.cellWidth, height: grid.cellHeight, data: frame.data }),
        );
        frameFiles.push({ index: frame.index, file, col: frame.col, row: frame.row });
        console.log(displayPath(path.join(framesDir, file)));
      }
      const sheetJson = {
        name,
        source: `${name}.png`,
        cols: grid.cols,
        rows: grid.rows,
        count: grid.count,
        cellWidth: grid.cellWidth,
        cellHeight: grid.cellHeight,
        frames: frameFiles,
      };
      const jsonPath = path.join(framesDir, 'sheet.json');
      fs.writeFileSync(jsonPath, JSON.stringify(sheetJson, null, 2) + '\n');
      console.log(displayPath(jsonPath));
    }

    made.push({ name, image });
  }

  if (args.batch !== null) {
    const sheet = makeContactSheet(made);
    const sheetPath = path.join(outDir, 'contact-sheet.png');
    fs.writeFileSync(sheetPath, encodeImage(sheet));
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
