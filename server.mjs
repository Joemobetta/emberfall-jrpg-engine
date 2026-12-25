#!/usr/bin/env node
/**
 * Aurelith Engine local server.
 * - `node server.mjs --dev` starts Vite middleware + data API on port 3000.
 * - `node server.mjs` serves the production build + data API on port 4173.
 * The same server will host the desktop editor in stage 2.
 */
import http from 'node:http';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import {
  buildRuntimeManifest,
  checkArtManifest,
  loadArtManifest,
  syncArtManifest,
  writeArtManifest,
  listAssetImages,
  normalizeAssetRel,
  readImageSize,
  ART_KINDS,
  IMAGE_EXTS,
} from './scripts/lib/art-manifest.mjs';
import { validateProject, validateDataName, roundTripData } from './scripts/lib/project-checks.mjs';
import { loadPalette, validatePalette, paletteHexSet } from './scripts/lib/palette.mjs';
import { checkStyle } from './scripts/lib/style-check.mjs';
import {
  listCombatModules,
  setActiveCombatModule,
  importCombatModule,
} from './scripts/lib/combat-modules.mjs';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const DIST_DIR = path.join(ROOT, 'dist');
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const args = new Set(process.argv.slice(2));
const DEV = args.has('--dev');
const OPEN = args.has('--open');
const OPEN_EDITOR = args.has('--editor');
const PORT = Number(process.env.PORT || (DEV ? 3000 : 4173));

const TOP_LEVEL_FILES = {
  project: { file: 'project.json', mode: 'raw' },
  manifest: { file: 'manifest.json', mode: 'raw' },
  characters: { file: 'characters.json', key: 'characters' },
  classes: { file: 'classes.json', key: 'classes' },
  abilities: { file: 'abilities.json', key: 'abilities' },
  items: { file: 'items.json', key: 'items' },
  equipment: { file: 'equipment.json', key: 'equipment' },
  tools: { file: 'tools.json', key: 'tools' },
  enemies: { file: 'enemies.json', key: 'enemies' },
  encounters: { file: 'encounters.json', key: 'encounters' },
  shops: { file: 'shops.json', key: 'shops' },
  spirits: { file: 'spirits.json', key: 'spirits' },
  summons: { file: 'summons.json', key: 'summons' },
  lore: { file: 'lore.json', key: 'entries' },
  npcs: { file: 'npcs.json', key: 'npcs' },
  palette: { file: 'palette.json', mode: 'raw' },
  combat: { file: 'combat.json', mode: 'raw' },
};
const DIALOGUE_FILE = 'dialogues.json';
const STORY_FILE = 'story.json';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.map': 'application/json',
};

async function readJson(file) {
  try {
    return JSON.parse(await fsp.readFile(file, 'utf8'));
  } catch (err) {
    if (err && err.code === 'ENOENT') return null;
    throw err;
  }
}

async function writeJsonAtomic(file, value) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, JSON.stringify(value, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, file);
}

function dataPathFor(name) {
  if (typeof name !== 'string' || name.includes('..') || name.includes('\\')) return null;
  const mapMatch = /^maps\/([a-z0-9][a-z0-9_-]*)$/.exec(name);
  if (mapMatch) return path.join(DATA_DIR, 'maps', `${mapMatch[1]}.json`);
  if (Object.prototype.hasOwnProperty.call(TOP_LEVEL_FILES, name)) {
    return path.join(DATA_DIR, TOP_LEVEL_FILES[name].file);
  }
  if (name === 'dialogues') return path.join(DATA_DIR, DIALOGUE_FILE);
  if (name === 'story') return path.join(DATA_DIR, STORY_FILE);
  if (name === 'art-manifest') return path.join(DATA_DIR, 'art-manifest.json');
  return null;
}

/** Runtime art manifest: built from data/art-manifest.json, falling back to legacy data/manifest.json. */
async function loadRuntimeArt() {
  let art = null;
  try {
    art = loadArtManifest(ROOT);
  } catch {
    art = null;
  }
  if (art) return { art, manifest: buildRuntimeManifest(art, loadPalette(DATA_DIR)) };
  const legacy = (await readJson(path.join(DATA_DIR, 'manifest.json'))) || {};
  return { art: null, manifest: legacy };
}

async function buildProjectBundle() {
  const project = (await readJson(path.join(DATA_DIR, 'project.json'))) || {};
  const { art, manifest } = await loadRuntimeArt();
  const data = {};
  for (const [name, def] of Object.entries(TOP_LEVEL_FILES)) {
    if (name === 'project' || name === 'manifest') continue;
    const raw = await readJson(path.join(DATA_DIR, def.file));
    if (raw == null) continue;
    data[name] = def.mode === 'raw' || def.key == null ? raw : raw[def.key] ?? (Array.isArray(raw) ? raw : []);
  }
  // Stage 1 data files are stored as readable keyed objects. Stage 2 keeps the same shape.
  const storyRaw = await readJson(path.join(DATA_DIR, STORY_FILE));
  if (storyRaw) data.story = storyRaw.story ?? storyRaw;
  const dlgRaw = await readJson(path.join(DATA_DIR, DIALOGUE_FILE));
  if (dlgRaw) data.dialogues = dlgRaw.dialogues ?? dlgRaw;
  if (!Array.isArray(data.lore)) data.lore = Array.isArray(data.lore) ? data.lore : [];
  if (!Array.isArray(data.npcs)) data.npcs = Array.isArray(data.npcs) ? data.npcs : [];

  const maps = {};
  const mapsDir = path.join(DATA_DIR, 'maps');
  try {
    for (const f of await fsp.readdir(mapsDir)) {
      if (f.endsWith('.json')) {
        const map = await readJson(path.join(mapsDir, f));
        if (map) maps[map.id || f.replace(/\.json$/, '')] = map;
      }
    }
  } catch (err) {
    if (!err || err.code !== 'ENOENT') throw err;
  }
  return { project, manifest, artManifest: art, data, maps };
}

function sendJson(res, status, value) {
  const body = JSON.stringify(value);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body),
  });
  res.end(body);
}

function readRawBody(req, limit = 5 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(new Error('Body too large'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function readBody(req, limit = 5 * 1024 * 1024) {
  return (await readRawBody(req, limit)).toString('utf8');
}

function validationReport(name) {
  return validateDataName({ dataDir: DATA_DIR, assetsDir: ASSETS_DIR, name });
}

/** Write an uploaded image into public/assets. Returns the normalized relative path. */
async function saveAssetUpload(relInput, buffer) {
  const rel = normalizeAssetRel(relInput);
  if (!rel) throw Object.assign(new Error('Asset path must be a relative image path such as portraits/navi_rin.png'), { status: 400 });
  if (!buffer || !buffer.length) throw Object.assign(new Error('Upload body is empty.'), { status: 400 });
  const full = path.join(ASSETS_DIR, ...rel.split('/'));
  await fsp.mkdir(path.dirname(full), { recursive: true });
  const tmp = `${full}.upload-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, buffer);
  const dims = readImageSize(tmp);
  const ext = path.posix.extname(rel).toLowerCase();
  const headerOk = ext === '.svg' ? /<svg[\s>]/i.test(buffer.toString('utf8', 0, 400)) : Boolean(dims);
  if (!headerOk) {
    await fsp.rm(tmp, { force: true });
    throw Object.assign(new Error('File is not a valid PNG, GIF, JPEG, WebP or SVG image.'), { status: 400 });
  }
  await fsp.rename(tmp, full);
  return { rel, path: `/assets/${rel}`, bytes: buffer.length, size: dims ? { width: dims.width, height: dims.height, type: dims.type } : null };
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return false;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, name: 'aurelith-engine', stage: 2, mode: DEV ? 'dev' : 'production', editor: '/editor.html' });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/project') {
      sendJson(res, 200, await buildProjectBundle());
      return true;
    }

    const dataMatch = /^\/api\/data\/(.+)$/.exec(pathname);
    if (dataMatch) {
      const name = decodeURIComponent(dataMatch[1]);
      const file = dataPathFor(name);
      if (!file) {
        sendJson(res, 400, { ok: false, error: `Unknown data name: ${name}` });
        return true;
      }
      if (req.method === 'GET') {
        const value = await readJson(file);
        if (value == null) {
          sendJson(res, 404, { ok: false, error: 'Not found' });
        } else {
          sendJson(res, 200, value);
        }
        return true;
      }
      if (req.method === 'PUT' || req.method === 'POST') {
        const text = await readBody(req);
        let value;
        try {
          value = JSON.parse(text);
        } catch {
          sendJson(res, 400, { ok: false, error: 'Body must be valid JSON' });
          return true;
        }
        await writeJsonAtomic(file, value);
        const validation = validationReport(name);
        sendJson(res, 200, { ok: true, saved: name, validation });
        return true;
      }
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/assets') {
      const images = listAssetImages(ASSETS_DIR);
      sendJson(res, 200, { ok: true, files: images.map((i) => i.rel), images });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/assets/upload') {
      const relInput = url.searchParams.get('path') || '';
      const buffer = await readRawBody(req, 25 * 1024 * 1024);
      const saved = await saveAssetUpload(relInput, buffer);
      sendJson(res, 200, { ok: true, ...saved });
      return true;
    }

    for (const method of ['PUT', 'POST']) {
      if (req.method !== method) continue;
      const uploadMatch = /^\/api\/assets\/(.+)$/.exec(pathname);
      if (!uploadMatch || pathname === '/api/assets/sync' || pathname === '/api/assets/upload') continue;
      const relInput = decodeURIComponent(uploadMatch[1]);
      const buffer = await readRawBody(req, 25 * 1024 * 1024);
      const saved = await saveAssetUpload(relInput, buffer);
      sendJson(res, 200, { ok: true, ...saved });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/assets/sync') {
      const text = await readBody(req, 1024 * 1024);
      const body = text ? JSON.parse(text) : {};
      let art = loadArtManifest(ROOT);
      if (!art) {
        const legacy = (await readJson(path.join(DATA_DIR, 'manifest.json'))) || {};
        const { createArtManifestFromLegacy } = await import('./scripts/lib/art-manifest.mjs');
        art = createArtManifestFromLegacy(legacy, ASSETS_DIR);
      }
      let added = [];
      if (body.addMissing !== false) {
        const synced = syncArtManifest(art, { assetsDir: ASSETS_DIR });
        art = synced.manifest;
        added = synced.added;
      }
      await writeArtManifest(ROOT, art);
      const check = checkArtManifest(art, { assetsDir: ASSETS_DIR });
      sendJson(res, 200, { ok: check.ok, added, manifest: art, check });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/checks') {
      const report = validateProject({ dataDir: DATA_DIR, assetsDir: ASSETS_DIR });
      const art = loadArtManifest(ROOT);
      const palette = loadPalette(DATA_DIR);
      const artCheck = art ? checkArtManifest(art, { assetsDir: ASSETS_DIR }) : null;
      const styleCheck = checkStyle({ assetsDir: ASSETS_DIR, dataDir: DATA_DIR, artManifest: art, palette });
      // Off-palette pixels and style warnings do not fail the project check;
      // style errors (unregistered images, wrong size, missing palette) do.
      sendJson(res, 200, { ok: report.ok && styleCheck.ok, ...report, artCheck, styleCheck, palette });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/checks/roundtrip') {
      sendJson(res, 200, await roundTripData({ dataDir: DATA_DIR }));
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/combat') {
      sendJson(res, 200, { ok: true, ...(await listCombatModules({ root: ROOT })) });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/combat/active') {
      const text = await readBody(req, 64 * 1024);
      let body = null;
      try {
        body = JSON.parse(text || '{}');
      } catch {
        sendJson(res, 400, { ok: false, error: 'Body must be valid JSON' });
        return true;
      }
      const id = body && typeof body.active === 'string' ? body.active : body && typeof body.id === 'string' ? body.id : '';
      const saved = await setActiveCombatModule({ root: ROOT, id });
      sendJson(res, 200, { ok: true, ...saved, ...(await listCombatModules({ root: ROOT })) });
      return true;
    }

    if (req.method === 'POST' && pathname === '/api/combat/import') {
      const format = (url.searchParams.get('format') || '').toLowerCase();
      const contentType = String(req.headers['content-type'] || '').toLowerCase();
      let result;
      if (format === 'zip' || contentType.includes('zip') || contentType === 'application/octet-stream') {
        const buffer = await readRawBody(req, 2 * 1024 * 1024);
        result = await importCombatModule({ root: ROOT, zipBuffer: buffer });
      } else {
        const text = await readBody(req, 2 * 1024 * 1024);
        let body = null;
        try {
          body = JSON.parse(text || '{}');
        } catch {
          sendJson(res, 400, { ok: false, error: 'Body must be valid JSON' });
          return true;
        }
        if (!body || typeof body !== 'object' || !body.files || typeof body.files !== 'object') {
          sendJson(res, 400, { ok: false, error: 'Send a folder or zip with manifest.json, module.js and rules.json.' });
          return true;
        }
        result = await importCombatModule({ root: ROOT, files: body.files });
      }
      if (!result.ok) {
        sendJson(res, 400, { ok: false, error: result.error || (result.errors && result.errors[0]) || 'Import failed.', errors: result.errors || [] });
        return true;
      }
      const list = await listCombatModules({ root: ROOT });
      sendJson(res, 200, { ok: true, ...result, ...list });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/meta') {
      const images = listAssetImages(ASSETS_DIR);
      const art = loadArtManifest(ROOT);
      sendJson(res, 200, { ok: true, assetKinds: ART_KINDS, imageExts: [...IMAGE_EXTS], images, artManifestLoaded: Boolean(art) });
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'Unknown API route' });
    return true;
  } catch (err) {
    const status = typeof err?.status === 'number' ? err.status : 500;
    sendJson(res, status, { ok: false, error: err instanceof Error ? err.message : String(err) });
    return true;
  }
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  // Built files come from dist/. Art under /assets/ also falls back to public/assets,
  // so images uploaded or replaced in the editor show up without a rebuild.
  const candidates = [];
  const distFile = path.normalize(path.join(DIST_DIR, rel));
  if (distFile.startsWith(DIST_DIR)) candidates.push(distFile);
  if (rel.startsWith('/assets/')) {
    const publicFile = path.normalize(path.join(ASSETS_DIR, rel.slice('/assets/'.length)));
    if (publicFile.startsWith(ASSETS_DIR)) candidates.push(publicFile);
  }
  // Combat modules imported or edited after a build also live in public/combat.
  if (rel.startsWith('/combat/')) {
    const combatDir = path.join(ROOT, 'public', 'combat');
    const publicFile = path.normalize(path.join(combatDir, rel.slice('/combat/'.length)));
    if (publicFile.startsWith(combatDir)) candidates.push(publicFile);
  }
  for (const file of candidates) {
    try {
      const stat = await fsp.stat(file);
      if (stat.isDirectory()) continue;
      const ext = path.extname(file).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Content-Length': stat.size,
        'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=3600' : 'no-cache',
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(file).pipe(res);
      return;
    } catch {
      /* try next candidate */
    }
  }
  if (candidates.length === 0) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  // SPA fallback for extension-less paths. Stage 2 adds /editor.html as a real file.
  const ext = path.extname(rel);
  if (!ext) {
    try {
      const html = await fsp.readFile(path.join(DIST_DIR, 'index.html'));
      res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-cache' });
      res.end(html);
      return;
    } catch {
      /* fall through */
    }
  }
  res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('Not found');
}

function openBrowser(targetUrl) {
  if (process.env.BROWSER_OPEN === '0') return;
  const cmd = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'cmd' : 'xdg-open';
  const cmdArgs = process.platform === 'win32' ? ['/c', 'start', '', targetUrl] : [targetUrl];
  try {
    const child = spawn(cmd, cmdArgs, { detached: true, stdio: 'ignore' });
    child.on('error', () => {});
    child.unref();
  } catch {
    /* No desktop browser available: the URL is still printed. */
  }
}

async function main() {
  let vite = null;
  let viteRoutes = null;
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (await handleApi(req, res, url)) return;
    if (DEV) {
      if (!vite) {
        res.writeHead(503);
        res.end('Dev server is starting...');
        return;
      }
      vite.middlewares(req, res, () => {
        res.writeHead(404);
        res.end('Not found');
      });
      return;
    }
    await serveStatic(req, res, url);
  });

  if (DEV) {
    const { createServer: createViteServer } = await import('vite');
    vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: { server },
      },
      appType: 'spa',
    });
    viteRoutes = () => vite.middlewares;
  }

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, '0.0.0.0', resolve);
  });
  const shownHost = DEV ? 'http://localhost:3000' : `http://localhost:${PORT}`;
  const editorUrl = `${shownHost}/editor.html`;
  console.log(`\n  Aurelith Engine (${DEV ? 'dev' : 'production'})`);
  console.log(`  Game:    ${shownHost}`);
  console.log(`  Editor:  ${editorUrl}`);
  console.log(`  Health:  http://localhost:${PORT}/api/health`);
  console.log(`  Data:    ${DATA_DIR}\n`);
  if (OPEN_EDITOR) openBrowser(editorUrl);
  else if (OPEN) openBrowser(shownHost);

  const shutdown = async () => {
    try {
      if (vite) await vite.close();
    } catch {
      /* ignore */
    }
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 400).unref();
  };
  process.on('SIGINT', shutdown);
  process.on('SIGTERM', shutdown);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
