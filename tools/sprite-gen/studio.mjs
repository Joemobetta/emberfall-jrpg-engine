#!/usr/bin/env node
/**
 * Sprite Studio server.
 * A small local web app on http://127.0.0.1:8790 that wraps the sprite generator.
 * Uses the same lib/core.mjs code and the same CF_ACCOUNT_ID / CF_API_TOKEN lookup.
 *
 * Usage: node tools/sprite-gen/studio.mjs
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  SCRIPT_DIR,
  MODELS,
  STYLE_PHRASES,
  DEFAULT_MODEL,
  DEFAULT_STEPS,
  DEFAULT_OUT_DIR,
  DEFAULT_ENV_FILE,
  DEFAULT_PALETTE_FILE,
  REPO_ROOT,
  findModel,
  buildPrompt,
  buildModelPayload,
  validateStepsForModel,
  sanitizeName,
  loadCredentials,
  missingCredentials,
  loadPaletteFile,
  renderEntry,
  writeContactSheet,
} from './lib/core.mjs';
import { decodePng } from './lib/png.mjs';
import { decodeImage } from './lib/image.mjs';
import {
  buildAnimation,
  writeAnimationFiles,
  listEngineSprites,
} from './lib/anim.mjs';

const HOST = '127.0.0.1';
const PORT = 8790;
const STUDIO_HTML = path.join(SCRIPT_DIR, 'studio.html');
const ICON_PNG = path.join(SCRIPT_DIR, 'icon.png');
const MAX_BODY_BYTES = 1_000_000;
const MAX_ANIM_BODY_BYTES = 8_000_000;
const MAX_BATCH_LINES = 64;
const DEFAULT_MANIFEST_FILE = path.join(REPO_ROOT, 'data', 'art-manifest.json');
const DEFAULT_ASSETS_DIR = path.join(REPO_ROOT, 'public', 'assets');

class HttpError extends Error {
  constructor(status, message, extra = {}) {
    super(message);
    this.statusCode = status;
    this.extra = extra;
  }
}

function toInteger(value, label, min, max) {
  const n = typeof value === 'string' && /^\d+$/.test(value.trim()) ? Number(value.trim()) : value;
  if (!Number.isInteger(n) || n < min || n > max) {
    throw new HttpError(400, `${label} must be a whole number from ${min} to ${max} (got ${JSON.stringify(value)}).`);
  }
  return n;
}

function normalizeKind(value) {
  if (value === undefined || value === null || value === '' || value === 'none') return null;
  if (typeof value !== 'string' || !STYLE_PHRASES[value]) {
    throw new HttpError(400, `Unknown kind ${JSON.stringify(value)}. Use one of: monster, item, portrait, tile, character, none.`);
  }
  return value;
}

function autoName(index, prompt) {
  const words = prompt.toLowerCase().replace(/[^a-z0-9\s-]/g, ' ').split(/\s+/).filter(Boolean).slice(0, 4);
  const slug = (words.join('-') || 'image').slice(0, 40).replace(/-+$/g, '');
  return `${String(index + 1).padStart(2, '0')}-${slug || 'image'}`;
}

/** Validate a /api/generate body and return a normalised plan. Throws HttpError(400). */
export function planGeneration(body, { outDir = DEFAULT_OUT_DIR, palettePath = DEFAULT_PALETTE_FILE } = {}) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new HttpError(400, 'Request body must be a JSON object.');
  }
  const dryRun = body.dryRun === true;
  const topKind = normalizeKind(body.kind);
  const isBatch = body.batch !== undefined && body.batch !== null;

  if (isBatch) {
    const hasPrompt = typeof body.prompt === 'string' && body.prompt.trim() !== '';
    if (hasPrompt) throw new HttpError(400, 'Send a single prompt or a batch, not both.');
    if (!Array.isArray(body.batch) || body.batch.length === 0) {
      throw new HttpError(400, 'The batch must be a list with at least one prompt line.');
    }
    if (body.batch.length > MAX_BATCH_LINES) {
      throw new HttpError(400, `The batch has too many lines (${body.batch.length}). The limit is ${MAX_BATCH_LINES}.`);
    }
  } else if (typeof body.prompt !== 'string' || body.prompt.trim() === '') {
    throw new HttpError(400, 'Enter a prompt, or put one prompt per line in the batch box.');
  }

  const modelId = body.model === undefined || body.model === null || body.model === '' ? DEFAULT_MODEL : body.model;
  if (typeof modelId !== 'string' || !findModel(modelId)) {
    throw new HttpError(400, `Unknown model ${JSON.stringify(modelId)}. Use one of: ${MODELS.map((m) => m.id).join(', ')}.`);
  }
  const model = findModel(modelId);
  const rawSteps = body.steps === undefined || body.steps === null || body.steps === '' ? model.defaultSteps : body.steps;
  const steps = toInteger(rawSteps, 'Steps', 1, 1000);
  try {
    validateStepsForModel(modelId, steps);
  } catch (err) {
    throw new HttpError(400, err.message);
  }

  let pixel = null;
  if (body.pixel !== undefined && body.pixel !== null && body.pixel !== '' && body.pixel !== 0 && body.pixel !== 'off') {
    pixel = toInteger(body.pixel, 'Pixel size', 1, 2048);
  }

  const usePalette = body.palette === true;
  let paletteColors = null;
  if (usePalette) {
    try {
      paletteColors = loadPaletteFile(palettePath);
    } catch (err) {
      throw new HttpError(400, err.message);
    }
  }

  let cutoutTolerance = null;
  if (body.cutout === true) cutoutTolerance = 32;
  else if (typeof body.cutout === 'number') cutoutTolerance = toInteger(body.cutout, 'Cutout tolerance', 0, 255);

  let sheet = null;
  if (body.sheet !== undefined && body.sheet !== null && body.sheet !== false && body.sheet !== '') {
    if (typeof body.sheet === 'string') {
      const m = /^(\d+)\s*[xX]\s*(\d+)$/.exec(body.sheet.trim());
      if (!m) throw new HttpError(400, `Sheet grid must look like 4x4 (got ${JSON.stringify(body.sheet)}).`);
      sheet = {
        cols: toInteger(m[1], 'Sheet columns', 1, 16),
        rows: toInteger(m[2], 'Sheet rows', 1, 16),
      };
    } else if (typeof body.sheet === 'object' && !Array.isArray(body.sheet)) {
      sheet = {
        cols: toInteger(body.sheet.cols, 'Sheet columns', 1, 16),
        rows: toInteger(body.sheet.rows, 'Sheet rows', 1, 16),
      };
    } else {
      throw new HttpError(400, 'Sheet grid must be {cols, rows} or a string like "4x4".');
    }
  }

  let rawEntries;
  if (isBatch) {
    rawEntries = body.batch.map((item, i) => {
      if (typeof item === 'string') {
        const prompt = item.trim();
        if (!prompt) throw new HttpError(400, `Batch line ${i + 1} is empty.`);
        return { prompt, name: null, kind: null };
      }
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        if (typeof item.prompt !== 'string' || item.prompt.trim() === '') {
          throw new HttpError(400, `Batch line ${i + 1} needs a prompt.`);
        }
        return {
          prompt: item.prompt.trim(),
          name: item.name === undefined || item.name === null || item.name === '' ? null : sanitizeName(item.name),
          kind: item.kind === undefined || item.kind === null || item.kind === '' ? null : normalizeKind(item.kind),
        };
      }
      throw new HttpError(400, `Batch line ${i + 1} must be a prompt string or {prompt, name?, kind?}.`);
    });
  } else {
    rawEntries = [{
      prompt: body.prompt.trim(),
      name: body.name === undefined || body.name === null || body.name === '' ? 'sprite' : sanitizeName(body.name),
      kind: null,
    }];
  }

  // Make names unique within this run so files do not overwrite each other.
  const used = new Map();
  const entries = rawEntries.map((entry, i) => {
    const base = entry.name ?? sanitizeName(autoName(i, entry.prompt));
    const seen = used.get(base) ?? 0;
    used.set(base, seen + 1);
    const name = seen === 0 ? base : `${base}-${seen + 1}`;
    const kind = entry.kind ?? topKind;
    return { name, prompt: buildPrompt(entry.prompt, kind), kind };
  });

  return {
    dryRun,
    isBatch,
    model: modelId,
    modelLabel: model.label,
    steps,
    pixel,
    usePalette,
    paletteColors,
    cutoutTolerance,
    sheet,
    entries,
    outDir: path.resolve(outDir),
  };
}

function sendJson(res, status, data) {
  if (res.headersSent) return;
  const body = JSON.stringify(data);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

function sendText(res, status, text, contentType = 'text/plain; charset=utf-8') {
  if (res.headersSent) return;
  res.writeHead(status, {
    'Content-Type': contentType,
    'Content-Length': Buffer.byteLength(text),
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(text);
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    let done = false;
    req.on('data', (chunk) => {
      if (done) return;
      total += chunk.length;
      if (total > maxBytes) {
        done = true;
        reject(new HttpError(413, 'Request body is too large.'));
        req.resume();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8');
      if (!text.trim()) return reject(new HttpError(400, 'Request body is empty.'));
      try {
        resolve(JSON.parse(text));
      } catch {
        reject(new HttpError(400, 'Request body is not valid JSON.'));
      }
    });
    req.on('error', () => {
      if (done) return;
      done = true;
      reject(new HttpError(400, 'Could not read the request body.'));
    });
  });
}

function defaultOpenFolder(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open';
  return new Promise((resolve, reject) => {
    let child;
    try {
      child = spawn(cmd, [dir], { detached: true, stdio: 'ignore' });
    } catch (err) {
      reject(new Error(`Could not open the folder with ${cmd}: ${err.message}`));
      return;
    }
    child.once('error', (err) => reject(new Error(`Could not open the folder with ${cmd}: ${err.message}`)));
    child.once('spawn', () => {
      child.unref();
      resolve(cmd);
    });
  });
}

function urlFor(outDir, filePath) {
  const rel = path.relative(outDir, filePath).split(path.sep).map(encodeURIComponent).join('/');
  let stamp = '';
  try {
    stamp = `?v=${Math.floor(fs.statSync(filePath).mtimeMs)}`;
  } catch {
    stamp = '';
  }
  return `/out/${rel}${stamp}`;
}

function pngSize(file) {
  try {
    const fd = fs.openSync(file, 'r');
    const buf = Buffer.alloc(24);
    fs.readSync(fd, buf, 0, 24, 0);
    fs.closeSync(fd);
    if (buf.readUInt32BE(0) !== 0x89504e47) return null;
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  } catch {
    return null;
  }
}

/** Normalise the source part of an /api/anim/build body into { image, name, info, sheet, kindHint }. */
export function resolveAnimSource(body, { outDir, engineList = [] }) {
  const src = body.source;
  if (!src || typeof src !== 'object' || Array.isArray(src)) {
    throw new HttpError(400, 'Choose an animation source: a Studio output, an engine sprite, or an uploaded PNG.');
  }
  if (src.type === 'engine') {
    const id = String(src.id ?? src.key ?? '');
    const hit = engineList.find((s) => s.id === id || s.key === id);
    if (!hit) throw new HttpError(400, `Unknown engine sprite ${JSON.stringify(id)}. Use GET /api/anim/sources for the list.`);
    const autoSheet = hit.kind === 'enemy' || (hit.kind === 'sprite' && hit.rows === 4) ? { cols: hit.columns, rows: hit.rows } : null;
    return {
      image: decodePng(fs.readFileSync(hit.file)),
      name: hit.key,
      info: { type: 'engine', id: hit.id, path: hit.path },
      sheet: autoSheet,
      kindHint: hit.kind === 'enemy' ? 'enemy' : 'character',
    };
  }
  if (src.type === 'out') {
    if (typeof src.name !== 'string' || !src.name.trim()) throw new HttpError(400, 'The Studio output source needs a name.');
    let name;
    try { name = sanitizeName(src.name); } catch (err) { throw new HttpError(400, err.message); }
    const file = path.join(outDir, `${name}.png`);
    if (!path.resolve(file).startsWith(path.resolve(outDir) + path.sep) || !fs.existsSync(file)) {
      throw new HttpError(400, `No Studio output named "${name}" was found in ${outDir}.`);
    }
    return { image: decodePng(fs.readFileSync(file)), name, info: { type: 'out', name, file: `${name}.png` }, sheet: null, kindHint: null };
  }
  if (src.type === 'upload') {
    let b64 = typeof src.data === 'string' ? src.data : typeof src.base64 === 'string' ? src.base64 : '';
    if (!b64) throw new HttpError(400, 'The uploaded image is empty.');
    const m = /^data:[^;]+;base64,(.*)$/s.exec(b64);
    if (m) b64 = m[1];
    const bytes = Buffer.from(b64.replace(/\s+/g, ''), 'base64');
    if (bytes.length === 0) throw new HttpError(400, 'The uploaded image is empty.');
    let image;
    try { image = decodeImage(bytes); } catch (err) { throw new HttpError(400, `Could not read the uploaded image: ${err.message}`); }
    const rawName = src.filename ? path.basename(String(src.filename)).replace(/\.[^.]+$/, '') : 'sprite';
    let name = 'sprite';
    try { name = sanitizeName(rawName || 'sprite'); } catch { name = 'sprite'; }
    return { image, name, info: { type: 'upload', filename: String(src.filename || '') }, sheet: null, kindHint: null };
  }
  throw new HttpError(400, 'Unknown animation source type. Use engine, out or upload.');
}

/**
 * Create the Sprite Studio HTTP server without starting it.
 * Options allow tests to use a temp output folder, env file and fetch stub.
 */
export function createStudioServer(options = {}) {
  const outDir = path.resolve(options.outDir ?? DEFAULT_OUT_DIR);
  const envFile = path.resolve(options.envFile ?? DEFAULT_ENV_FILE);
  const palettePath = path.resolve(options.palettePath ?? DEFAULT_PALETTE_FILE);
  const manifestPath = path.resolve(options.manifestPath ?? DEFAULT_MANIFEST_FILE);
  const engineAssetsDir = path.resolve(options.engineAssetsDir ?? DEFAULT_ASSETS_DIR);
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const openFolder = options.openFolder ?? defaultOpenFolder;
  const quiet = options.quiet === true;

  function statusPayload() {
    const credentials = loadCredentials(envFile);
    const missing = missingCredentials(credentials);
    return {
      ok: true,
      app: 'Sprite Studio',
      hasCredentials: missing.length === 0,
      missing,
      envFile: (() => {
        const rel = path.relative(process.cwd(), envFile);
        return !rel || rel.startsWith('..') || path.isAbsolute(rel) ? envFile : rel;
      })(),
      outDir,
      paletteAvailable: fs.existsSync(palettePath),
      models: MODELS.map((m) => ({ id: m.id, label: m.label, defaultSteps: m.defaultSteps, maxSteps: m.maxSteps })),
      kinds: Object.keys(STYLE_PHRASES),
      defaults: {
        model: DEFAULT_MODEL,
        steps: DEFAULT_STEPS,
        pixel: 64,
        palette: true,
        cutout: true,
        sheet: false,
        sheetCols: 4,
        sheetRows: 4,
      },
    };
  }

  function serveFile(res, filePath, contentType) {
    let data;
    try {
      data = fs.readFileSync(filePath);
    } catch {
      sendJson(res, 404, { ok: false, error: 'Not found.' });
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(data);
  }

  async function handleGenerate(req, res) {
    const body = await readJsonBody(req);
    const plan = planGeneration(body, { outDir, palettePath });

    if (plan.dryRun) {
      sendJson(res, 200, {
        ok: true,
        dryRun: true,
        model: plan.model,
        steps: plan.steps,
        outDir: plan.outDir,
        entries: plan.entries.map((entry) => ({
          name: entry.name,
          prompt: entry.prompt,
          payload: buildModelPayload(plan.model, entry.prompt, plan.steps),
          outPath: path.join(plan.outDir, `${entry.name}.png`),
        })),
        cleanup: {
          pixel: plan.pixel,
          palette: plan.usePalette,
          cutout: plan.cutoutTolerance,
          sheet: plan.sheet,
        },
        contactSheet: plan.isBatch ? path.join(plan.outDir, 'contact-sheet.png') : null,
      });
      return;
    }

    const credentials = loadCredentials(envFile);
    const missing = missingCredentials(credentials);
    if (missing.length > 0) {
      throw new HttpError(
        400,
        `Missing ${missing.join(' and ')}. Add ${missing.length > 1 ? 'them' : 'it'} to ${envFile} (or your environment) and start Sprite Studio again. The Dry-run check works without them.`,
        { missing },
      );
    }

    const images = [];
    const made = [];
    for (const entry of plan.entries) {
      let result;
      try {
        result = await renderEntry({
          name: entry.name,
          prompt: entry.prompt,
          kind: null,
          model: plan.model,
          steps: plan.steps,
          pixel: plan.pixel,
          paletteColors: plan.paletteColors,
          cutoutTolerance: plan.cutoutTolerance,
          sheet: plan.sheet,
          outDir,
          accountId: credentials.accountId,
          apiToken: credentials.apiToken,
          fetchImpl,
        });
      } catch (err) {
        if (err.httpStatus) {
          const wrapped = new HttpError(502, err.message);
          wrapped.cause = err;
          throw wrapped;
        }
        throw err;
      }
      made.push({ name: result.name, image: result.image });
      images.push({
        name: result.name,
        prompt: result.prompt,
        png: urlFor(outDir, result.pngPath),
        pngPath: result.pngPath,
        width: result.width,
        height: result.height,
        frames: result.framePaths.length > 0 ? urlFor(outDir, result.framePaths[0]) : null,
        frameCount: result.framePaths.length,
        sheetJson: result.sheetJsonPath ? urlFor(outDir, result.sheetJsonPath) : null,
      });
    }

    let contactSheet = null;
    if (plan.isBatch) {
      const sheetPath = writeContactSheet(made, outDir);
      contactSheet = { url: urlFor(outDir, sheetPath), path: sheetPath };
    }

    sendJson(res, 200, {
      ok: true,
      dryRun: false,
      model: plan.model,
      steps: plan.steps,
      outDir: plan.outDir,
      images,
      contactSheet,
    });
  }

  function animSourcesPayload() {
    const outputs = [];
    let names = [];
    try { names = fs.readdirSync(outDir); } catch { names = []; }
    for (const f of names) {
      if (!f.toLowerCase().endsWith('.png') || f === 'contact-sheet.png') continue;
      const abs = path.join(outDir, f);
      const size = pngSize(abs);
      if (!size) continue;
      outputs.push({ name: f.slice(0, -4), url: urlFor(outDir, abs), width: size.width, height: size.height });
    }
    outputs.sort((a, b) => a.name.localeCompare(b.name));
    const engine = listEngineSprites({ manifestPath, assetsDir: engineAssetsDir }).map((s) => ({
      id: s.id, key: s.key, label: s.label, path: s.path, kind: s.kind,
      columns: s.columns, rows: s.rows, frameWidth: s.frameWidth, frameHeight: s.frameHeight,
      width: s.width, height: s.height,
    }));
    return { ok: true, outputs, engine, kinds: ['character', 'npc', 'enemy'], defaults: { frames: 4, fps: 8, facing: 'down', shadow: false } };
  }

  function parseSheet(value) {
    if (value === undefined || value === null || value === false || value === '') return null;
    if (typeof value === 'string') {
      const m = /^(\d+)\s*[xX]\s*(\d+)$/.exec(value.trim());
      if (!m) throw new HttpError(400, `Sheet grid must look like 4x4 (got ${JSON.stringify(value)}).`);
      return { cols: toInteger(m[1], 'Sheet columns', 1, 16), rows: toInteger(m[2], 'Sheet rows', 1, 16) };
    }
    if (typeof value === 'object' && !Array.isArray(value)) {
      return { cols: toInteger(value.cols, 'Sheet columns', 1, 16), rows: toInteger(value.rows, 'Sheet rows', 1, 16) };
    }
    throw new HttpError(400, 'Sheet grid must be {cols, rows} or a string like "4x4".');
  }

  async function handleAnimBuild(req, res) {
    const body = await readJsonBody(req, MAX_ANIM_BODY_BYTES);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'Request body must be a JSON object.');
    const engineList = listEngineSprites({ manifestPath, assetsDir: engineAssetsDir });
    const src = resolveAnimSource(body, { outDir, engineList });
    const kind = body.kind === undefined || body.kind === null || body.kind === '' ? (src.kindHint || 'character') : body.kind;
    if (!['character', 'npc', 'enemy'].includes(kind)) throw new HttpError(400, `Unknown animation kind ${JSON.stringify(kind)}. Use character, npc or enemy.`);
    const defaultFrames = 4;
    const rawFrames = body.frames === undefined || body.frames === null || body.frames === '' ? defaultFrames : body.frames;
    const frames = Number(rawFrames);
    const allowedFrames = kind === 'enemy' ? [4, 6, 8] : [4, 8];
    if (!Number.isInteger(frames) || !allowedFrames.includes(frames)) {
      throw new HttpError(400, `${kind === 'enemy' ? 'Enemy animations' : 'Character and NPC walks'} need ${allowedFrames.slice(0, -1).join(', ')} or ${allowedFrames[allowedFrames.length - 1]} frames per row (got ${JSON.stringify(rawFrames)}).`);
    }
    const facing = body.facing === undefined || body.facing === null || body.facing === '' ? 'down' : body.facing;
    if (!['down', 'left', 'right', 'up'].includes(facing)) throw new HttpError(400, `Unknown facing ${JSON.stringify(facing)}. Use down, left, right or up.`);
    const sheet = body.sheet === undefined ? parseSheet(src.sheet) : parseSheet(body.sheet);
    const fps = body.fps === undefined || body.fps === null || body.fps === '' ? null : toInteger(body.fps, 'FPS', 1, 30);
    const clip = body.clip === undefined || body.clip === null || body.clip === '' ? null : String(body.clip);
    const rig = body.rig && typeof body.rig === 'object' && !Array.isArray(body.rig) ? body.rig : {};
    let name;
    try { name = sanitizeName(body.name || src.name || 'anim'); } catch (err) { throw new HttpError(400, err.message); }
    let built;
    try {
      built = buildAnimation({ image: src.image, kind, frames, facing, sheet, shadow: body.shadow === true, name, palettePath, rig });
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    let written;
    try {
      written = writeAnimationFiles(built, { outDir, palettePath, fps, previewClip: clip, sourceInfo: src.info });
    } catch (err) {
      throw new HttpError(400, err.message);
    }
    const u = (p) => urlFor(outDir, p);
    sendJson(res, 200, {
      ok: true,
      name: built.name,
      kind: built.kind,
      framesPerRow: built.framesPerRow,
      cellWidth: built.cellWidth,
      cellHeight: built.cellHeight,
      columns: built.columns,
      rows: built.rows,
      sheets: written.sheets.map((sh) => ({ key: sh.key, label: sh.label, file: path.basename(sh.file), width: sh.width, height: sh.height, url: u(sh.file) })),
      manifest: built.manifest,
      manifests: built.manifests || null,
      manifestKey: built.manifestKey,
      derived: built.derived || [],
      palette: written.paletteColours,
      clips: written.clips.map((c) => ({
        id: c.id, label: c.label, row: c.row, fps: c.fps, loop: c.loop,
        frames: c.frames.map(u), frameIndexes: c.frameIndexes,
      })),
      preview: {
        clip: written.preview.clip,
        label: written.preview.label,
        fps: written.preview.fps,
        frameCount: written.preview.frameCount,
        gif: u(written.preview.gif),
        apng: u(written.preview.apng),
        contactSheet: u(written.contactSheet),
      },
      json: u(written.json),
      dir: path.dirname(written.json),
    });
  }

  function handleOutFile(res, pathname) {
    let relRaw;
    try {
      relRaw = decodeURIComponent(pathname.slice('/out/'.length));
    } catch {
      sendJson(res, 404, { ok: false, error: 'Not found.' });
      return;
    }
    const root = path.resolve(outDir);
    const resolved = path.resolve(root, relRaw);
    if (!resolved.startsWith(root + path.sep)) {
      sendJson(res, 404, { ok: false, error: 'Not found.' });
      return;
    }
    const ext = path.extname(resolved).toLowerCase();
    const types = {
      '.png': 'image/png',
      '.gif': 'image/gif',
      '.apng': 'image/apng',
      '.json': 'application/json; charset=utf-8',
    };
    if (!types[ext]) {
      sendJson(res, 404, { ok: false, error: 'Not found.' });
      return;
    }
    let stat;
    try {
      stat = fs.statSync(resolved);
    } catch {
      sendJson(res, 404, { ok: false, error: 'Not found.' });
      return;
    }
    if (!stat.isFile()) {
      sendJson(res, 404, { ok: false, error: 'Not found.' });
      return;
    }
    serveFile(res, resolved, types[ext]);
  }

  const server = http.createServer(async (req, res) => {
    try {
      const method = req.method || 'GET';
      const url = new URL(req.url || '/', `http://${HOST}:${PORT}`);
      const pathname = url.pathname;

      if (method === 'GET' && (pathname === '/' || pathname === '/index.html')) {
        serveFile(res, STUDIO_HTML, 'text/html; charset=utf-8');
        return;
      }
      if (method === 'GET' && (pathname === '/icon.png' || pathname === '/favicon.ico')) {
        serveFile(res, ICON_PNG, 'image/png');
        return;
      }
      if (pathname === '/api/status') {
        if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Use GET for /api/status.' });
        sendJson(res, 200, statusPayload());
        return;
      }
      if (pathname === '/api/generate') {
        if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST for /api/generate.' });
        await handleGenerate(req, res);
        return;
      }
      if (pathname === '/api/anim/sources') {
        if (method !== 'GET') return sendJson(res, 405, { ok: false, error: 'Use GET for /api/anim/sources.' });
        sendJson(res, 200, animSourcesPayload());
        return;
      }
      if (pathname === '/api/anim/build') {
        if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST for /api/anim/build.' });
        await handleAnimBuild(req, res);
        return;
      }
      if (pathname === '/api/open-folder') {
        if (method !== 'POST') return sendJson(res, 405, { ok: false, error: 'Use POST for /api/open-folder.' });
        await openFolder(outDir);
        sendJson(res, 200, { ok: true, path: outDir });
        return;
      }
      if (method === 'GET' && pathname.startsWith('/out/')) {
        handleOutFile(res, pathname);
        return;
      }
      sendJson(res, 404, { ok: false, error: 'Not found.' });
    } catch (err) {
      const status = err instanceof HttpError ? err.statusCode : 500;
      const safe = err instanceof HttpError || err?.code === 'ENOENT' ? err.message : (err?.message || 'Server error.');
      if (status >= 500 && !quiet) console.error(`[sprite-studio] ${safe}`);
      sendJson(res, status, { ok: false, error: safe, ...(err?.extra || {}) });
    }
  });

  return server;
}

/** Start the server and resolve with { server, port, url, close }. */
export function startStudio({ port = PORT, host = HOST, ...options } = {}) {
  const server = createStudioServer(options);
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.off('error', onError);
      const address = server.address();
      const actualPort = typeof address === 'object' && address ? address.port : port;
      resolve({
        server,
        port: actualPort,
        url: `http://${host}:${actualPort}`,
        close: () => new Promise((done) => server.close(() => done())),
      });
    });
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const portArgIndex = process.argv.indexOf('--port');
  const port = portArgIndex !== -1 && process.argv[portArgIndex + 1] ? Number(process.argv[portArgIndex + 1]) : PORT;
  startStudio({ port }).then(({ url }) => {
    console.log(`Sprite Studio is running at ${url}`);
    console.log('Open that address in a browser. Press Ctrl+C to stop.');
  }).catch((err) => {
    if (err && err.code === 'EADDRINUSE') {
      console.error(`Port ${port} is already in use. Sprite Studio may already be running at http://${HOST}:${port}`);
    } else {
      console.error(`Sprite Studio could not start: ${err.message}`);
    }
    process.exitCode = 1;
  });
}
