/**
 * Shared code for the sprite generator CLI and Sprite Studio.
 * Holds the style phrases, model list, credential lookup, Workers AI call,
 * clean-up pipeline and output writing.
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
} from './image.mjs';

export const SCRIPT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REPO_ROOT = path.resolve(SCRIPT_DIR, '..', '..');
export const DEFAULT_MODEL = '@cf/black-forest-labs/flux-1-schnell';
export const DEFAULT_STEPS = 4;
export const DEFAULT_CUTOUT_TOLERANCE = 32;
export const DEFAULT_OUT_DIR = path.join(SCRIPT_DIR, 'out');
export const DEFAULT_ENV_FILE = path.join(SCRIPT_DIR, '.env');
export const DEFAULT_PALETTE_FILE = path.join(REPO_ROOT, 'data', 'palette.json');

/**
 * Workers AI text-to-image models that accept a plain JSON body.
 * Steps limits come from the Cloudflare model docs (checked 25 Dec 2026).
 */
export const MODELS = [
  {
    id: '@cf/black-forest-labs/flux-1-schnell',
    label: 'flux-1-schnell (Black Forest Labs)',
    defaultSteps: 4,
    maxSteps: 8,
    payload: (prompt, steps) => ({ prompt, steps }),
  },
  {
    id: '@cf/leonardo/lucid-origin',
    label: 'lucid-origin (Leonardo)',
    defaultSteps: 20,
    maxSteps: 40,
    payload: (prompt, steps) => ({ prompt, steps }),
  },
  {
    id: '@cf/leonardo/phoenix-1.0',
    label: 'phoenix-1.0 (Leonardo)',
    defaultSteps: 25,
    maxSteps: 50,
    payload: (prompt, steps) => ({ prompt, num_steps: steps }),
  },
];

export function findModel(id) {
  return MODELS.find((m) => m.id === id) ?? null;
}

/** Check steps against a known model's limit. Unknown models pass through. */
export function validateStepsForModel(modelId, steps) {
  const m = findModel(modelId);
  if (!m) return;
  if (!Number.isInteger(steps) || steps < 1 || steps > m.maxSteps) {
    throw new Error(`Steps for ${m.label} must be a whole number from 1 to ${m.maxSteps} (got ${steps}).`);
  }
}

/** Build the request body for a model. Unknown models get {prompt, steps}. */
export function buildModelPayload(modelId, prompt, steps) {
  validateStepsForModel(modelId, steps);
  const m = findModel(modelId);
  return m ? m.payload(prompt, steps) : { prompt, steps };
}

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

/** Turn a name into a safe file name (no path separators or odd characters). */
export function sanitizeName(name) {
  const safe = String(name ?? '').trim().replace(/[^a-zA-Z0-9._-]+/g, '-').replace(/^\.+/, '').replace(/^[-.]+|[-.]+$/g, '');
  if (!safe) throw new Error(`Invalid image name: ${JSON.stringify(name)}`);
  return safe;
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

/** Load credentials: environment first, then the .env file. */
export function loadCredentials(envFile = DEFAULT_ENV_FILE, env = process.env) {
  const fileEnv = readDotEnv(envFile);
  const accountId = (env.CF_ACCOUNT_ID || fileEnv.CF_ACCOUNT_ID || '').trim();
  const apiToken = (env.CF_API_TOKEN || fileEnv.CF_API_TOKEN || '').trim();
  return { accountId, apiToken };
}

/** Which credential names are missing. */
export function missingCredentials(credentials) {
  const missing = [];
  if (!credentials.accountId) missing.push('CF_ACCOUNT_ID');
  if (!credentials.apiToken) missing.push('CF_API_TOKEN');
  return missing;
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

/** Load a palette JSON file and return its colour list. */
export function loadPaletteFile(file) {
  let paletteData;
  try {
    paletteData = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`Cannot read palette file ${file}: ${err.message}`);
  }
  const colors = Array.isArray(paletteData) ? paletteData : paletteData?.colors;
  if (!Array.isArray(colors) || colors.length === 0) {
    throw new Error(`Palette file ${file} needs a non-empty "colors" list.`);
  }
  return colors;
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
export async function requestImage({ accountId, apiToken, model, prompt, steps, fetchImpl = globalThis.fetch }) {
  const payload = buildModelPayload(model, prompt, steps);
  const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(accountId)}/ai/run/${model}`;
  let res;
  try {
    res = await fetchImpl(url, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(payload),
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
    const err = new Error(`Cloudflare Workers AI request failed (HTTP ${res.status}).\nCloudflare response: ${detail}`);
    err.httpStatus = res.status;
    throw err;
  }

  // Some models (for example SDXL and phoenix-1.0) return raw image bytes instead of JSON.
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

/** Apply the optional clean-up steps, in order: pixel, palette, cutout. */
export function cleanupImage(image, { pixel = null, paletteColors = null, cutoutTolerance = null } = {}) {
  let out = image;
  if (pixel !== null) out = boxDownscale(out, pixel);
  if (paletteColors !== null) out = mapToPalette(out, paletteColors);
  if (cutoutTolerance !== null) out = cutout(out, cutoutTolerance);
  return out;
}

/**
 * Generate one image (unless rawBytes is given), clean it up, save <name>.png and
 * optionally cut a sheet into <outDir>/<name>-frames/. Returns paths and the image.
 */
export async function renderEntry({
  name,
  prompt,
  kind = null,
  model = DEFAULT_MODEL,
  steps = DEFAULT_STEPS,
  pixel = null,
  paletteColors = null,
  cutoutTolerance = null,
  sheet = null,
  outDir,
  accountId = '',
  apiToken = '',
  fetchImpl = globalThis.fetch,
  rawBytes = null,
}) {
  const safeName = sanitizeName(name);
  const fullPrompt = buildPrompt(prompt, kind);
  const bytes = rawBytes ?? (await requestImage({ accountId, apiToken, model, prompt: fullPrompt, steps, fetchImpl }));
  let image;
  try {
    image = decodeImage(bytes);
  } catch (err) {
    throw new Error(`Could not decode the image for "${safeName}": ${err.message}`);
  }
  image = cleanupImage(image, { pixel, paletteColors, cutoutTolerance });

  fs.mkdirSync(outDir, { recursive: true });
  const pngPath = path.join(outDir, `${safeName}.png`);
  fs.writeFileSync(pngPath, encodeImage(image));

  let framePaths = [];
  let framesDir = null;
  let sheetJsonPath = null;
  let grid = null;
  if (sheet) {
    try {
      grid = sliceGrid(image, sheet.cols, sheet.rows);
    } catch (err) {
      throw new Error(`${safeName}: ${err.message}`);
    }
    framesDir = path.join(outDir, `${safeName}-frames`);
    fs.mkdirSync(framesDir, { recursive: true });
    const frameFiles = [];
    for (const frame of grid.frames) {
      const file = `frame-${String(frame.index).padStart(2, '0')}.png`;
      const framePath = path.join(framesDir, file);
      fs.writeFileSync(
        framePath,
        encodeImage({ width: grid.cellWidth, height: grid.cellHeight, data: frame.data }),
      );
      frameFiles.push({ index: frame.index, file, col: frame.col, row: frame.row });
      framePaths.push(framePath);
    }
    const sheetJson = {
      name: safeName,
      source: `${safeName}.png`,
      cols: grid.cols,
      rows: grid.rows,
      count: grid.count,
      cellWidth: grid.cellWidth,
      cellHeight: grid.cellHeight,
      frames: frameFiles,
    };
    sheetJsonPath = path.join(framesDir, 'sheet.json');
    fs.writeFileSync(sheetJsonPath, JSON.stringify(sheetJson, null, 2) + '\n');
  }

  return {
    name: safeName,
    prompt: fullPrompt,
    model,
    steps,
    pngPath,
    width: image.width,
    height: image.height,
    image,
    grid,
    framesDir,
    framePaths,
    sheetJsonPath,
  };
}

/** Write contact-sheet.png for the given [{ name, image }] items. */
export function writeContactSheet(items, outDir) {
  const sheet = makeContactSheet(items);
  fs.mkdirSync(outDir, { recursive: true });
  const sheetPath = path.join(outDir, 'contact-sheet.png');
  fs.writeFileSync(sheetPath, encodeImage(sheet));
  return sheetPath;
}
