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

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const DATA_DIR = path.join(ROOT, 'data');
const DIST_DIR = path.join(ROOT, 'dist');
const args = new Set(process.argv.slice(2));
const DEV = args.has('--dev');
const OPEN = args.has('--open');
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
  return null;
}

async function buildProjectBundle() {
  const project = (await readJson(path.join(DATA_DIR, 'project.json'))) || {};
  const manifest = (await readJson(path.join(DATA_DIR, 'manifest.json'))) || {};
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
  return { project, manifest, data, maps };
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

function readBody(req, limit = 5 * 1024 * 1024) {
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
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

async function handleApi(req, res, url) {
  const pathname = url.pathname;
  if (!pathname.startsWith('/api/')) return false;

  try {
    if (req.method === 'GET' && pathname === '/api/health') {
      sendJson(res, 200, { ok: true, name: 'aurelith-engine', stage: 1, mode: DEV ? 'dev' : 'production' });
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
        sendJson(res, 200, { ok: true, saved: name });
        return true;
      }
      sendJson(res, 405, { ok: false, error: 'Method not allowed' });
      return true;
    }

    if (req.method === 'GET' && pathname === '/api/assets') {
      const assetsDir = path.join(ROOT, 'public', 'assets');
      const out = [];
      async function walk(dir, rel = '') {
        let entries = [];
        try {
          entries = await fsp.readdir(dir, { withFileTypes: true });
        } catch {
          return;
        }
        for (const ent of entries) {
          const r = rel ? `${rel}/${ent.name}` : ent.name;
          if (ent.isDirectory()) await walk(path.join(dir, ent.name), r);
          else out.push(r);
        }
      }
      await walk(assetsDir);
      sendJson(res, 200, { ok: true, files: out.sort() });
      return true;
    }

    sendJson(res, 404, { ok: false, error: 'Unknown API route' });
    return true;
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err instanceof Error ? err.message : String(err) });
    return true;
  }
}

async function serveStatic(req, res, url) {
  let rel = decodeURIComponent(url.pathname);
  if (rel === '/') rel = '/index.html';
  const file = path.normalize(path.join(DIST_DIR, rel));
  if (!file.startsWith(DIST_DIR)) {
    res.writeHead(403);
    res.end('Forbidden');
    return;
  }
  try {
    const stat = await fsp.stat(file);
    if (stat.isDirectory()) throw Object.assign(new Error('dir'), { code: 'ENOENT' });
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=3600' : 'no-cache',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  } catch {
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
  console.log(`\n  Aurelith Engine (${DEV ? 'dev' : 'production'})`);
  console.log(`  Game:    ${DEV ? 'http://localhost:3000' : `http://localhost:${PORT}`}`);
  console.log(`  Health:  http://localhost:${PORT}/api/health`);
  console.log(`  Data:    ${DATA_DIR}\n`);
  if (OPEN) openBrowser(shownHost);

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
