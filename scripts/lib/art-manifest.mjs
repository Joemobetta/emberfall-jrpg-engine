/**
 * Art manifest helpers shared by the server, CLI and tests.
 *
 * data/art-manifest.json is the single source of truth for art:
 *   { version: 2, tileSize: 32, assets: { [assetId]: ArtAsset } }
 *
 * Every ArtAsset maps an asset id to:
 *   kind, key, path (under /assets/), frameWidth, frameHeight, columns, rows,
 *   frameCount, anchor { x, y } (0..1, the point placed on the tile anchor),
 *   plus kind-specific fields (tiles, rowOrder, animFrames, col, row, scale).
 *
 * The game consumes a runtime view built by buildRuntimeManifest(), so no
 * image path or frame size is hard-coded in game code.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

export const ART_KINDS = ['tileset', 'bg', 'sprite', 'portrait', 'prop', 'building', 'icons', 'enemy', 'ui', 'image'];
export const IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
export const DIR_ORDER = { down: 0, left: 1, right: 2, up: 3 };

export function artManifestPath(root) {
  return path.join(root, 'data', 'art-manifest.json');
}
export function assetsDirOf(root) {
  return path.join(root, 'public', 'assets');
}

/** Turn an asset path like "/assets/portraits/rin.png" into "portraits/rin.png". */
export function assetRelPath(assetPath) {
  if (typeof assetPath !== 'string') return null;
  const clean = assetPath.split('?')[0].split('#')[0];
  const rel = clean.startsWith('/assets/') ? clean.slice('/assets/'.length) : clean.replace(/^assets\//, '');
  if (!rel || rel.startsWith('/') || rel.includes('..') || rel.includes('\\')) return null;
  return rel;
}

/** Normalize a user supplied asset-relative path. Returns null when unsafe. */
export function normalizeAssetRel(rel) {
  if (typeof rel !== 'string') return null;
  let out = rel.trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (out.startsWith('assets/')) out = out.slice('assets/'.length);
  if (!out || out.includes('..')) return null;
  out = path.posix.normalize(out);
  if (!out || out.startsWith('..') || out.startsWith('/')) return null;
  const ext = path.posix.extname(out).toLowerCase();
  if (!IMAGE_EXTS.has(ext)) return null;
  return out;
}

/** Read pixel dimensions of PNG, GIF, JPEG or WebP without external packages. */
export function readImageSize(file) {
  let buf;
  try {
    buf = fs.readFileSync(file);
  } catch {
    return null;
  }
  if (buf.length >= 24 && buf.readUInt32BE(0) === 0x89504e47) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), type: 'png' };
  }
  if (buf.length >= 10 && (buf.toString('ascii', 0, 6) === 'GIF87a' || buf.toString('ascii', 0, 6) === 'GIF89a')) {
    return { width: buf.readUInt16LE(6), height: buf.readUInt16LE(8), type: 'gif' };
  }
  if (buf.length >= 4 && buf[0] === 0xff && buf[1] === 0xd8) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) { i += 1; continue; }
      const marker = buf[i + 1];
      if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), type: 'jpeg' };
      }
      if (marker >= 0xd0 && marker <= 0xd9) { i += 2; continue; }
      const len = buf.readUInt16BE(i + 2);
      if (len < 2) break;
      i += 2 + len;
    }
    return null;
  }
  if (buf.length >= 30 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const kind = buf.toString('ascii', 12, 16);
    if (kind === 'VP8X') return { width: 1 + buf.readUIntLE(24, 3), height: 1 + buf.readUIntLE(27, 3), type: 'webp' };
    if (kind === 'VP8 ') return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff, type: 'webp' };
    if (kind === 'VP8L') {
      const b0 = buf.readUInt8(21), b1 = buf.readUInt8(22), b2 = buf.readUInt8(23), b3 = buf.readUInt8(24);
      return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)), type: 'webp' };
    }
  }
  if (buf.length > 64 && buf.toString('ascii', 0, 4) === '<svg') {
    const text = buf.toString('utf8', 0, Math.min(buf.length, 600));
    const w = /width="(\d+)/.exec(text);
    const h = /height="(\d+)/.exec(text);
    if (w && h) return { width: Number(w[1]), height: Number(h[1]), type: 'svg' };
  }
  return null;
}

/** Walk public/assets and list every supported image with its dimensions. */
export function listAssetImages(assetsDir) {
  const out = [];
  function walk(dir, rel = '') {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) {
        if (ent.name.startsWith('_')) continue;
        walk(path.join(dir, ent.name), r);
      } else if (IMAGE_EXTS.has(path.extname(ent.name).toLowerCase())) {
        const full = path.join(dir, ent.name);
        const size = readImageSize(full);
        out.push({ rel: r, path: `/assets/${r}`, size, bytes: fs.statSync(full).size });
      }
    }
  }
  walk(assetsDir);
  return out;
}

/** Convert the Stage 1 data/manifest.json shape into the v2 art manifest. */
export function createArtManifestFromLegacy(legacy, assetsDir) {
  const assets = {};
  const dims = (p) => readImageSize(path.join(assetsDir, ...(assetRelPath(p) || '').split('/'))) || { width: 0, height: 0 };
  for (const [key, ts] of Object.entries(legacy.tilesets || {})) {
    const d = dims(ts.src);
    const rows = d.height && ts.tileSize ? Math.floor(d.height / ts.tileSize) : 1;
    assets[`tileset.${key}`] = {
      kind: 'tileset', key, name: ts.name || key, path: ts.src,
      frameWidth: ts.tileSize || 32, frameHeight: ts.tileSize || 32,
      columns: ts.columns || 8, rows, frameCount: (ts.columns || 8) * rows,
      anchor: { x: 0, y: 0 }, tiles: ts.tiles || {},
    };
  }
  for (const [key, sp] of Object.entries(legacy.sprites || {})) {
    const rows = sp.rows || 4;
    const columns = sp.columns || 4;
    assets[`sprite.${key}`] = {
      kind: 'sprite', key, label: sp.label || key, path: sp.src,
      frameWidth: sp.frameWidth || 32, frameHeight: sp.frameHeight || 48,
      columns, rows, frameCount: columns * rows,
      rowOrder: sp.rowOrder || ['down', 'left', 'right', 'up'],
      animFrames: Array.isArray(sp.animFrames) && sp.animFrames.length ? sp.animFrames : Array.from({ length: columns }, (_, i) => i),
      anchor: { x: 0.5, y: 1 },
    };
  }
  const portraitDims = new Map();
  for (const [key, src] of Object.entries(legacy.portraits || {})) {
    const d = dims(src);
    portraitDims.set(key, d);
    assets[`portrait.${key}`] = {
      kind: 'portrait', key, label: key, path: src,
      frameWidth: d.width || 96, frameHeight: d.height || 96,
      columns: 1, rows: 1, frameCount: 1, anchor: { x: 0.5, y: 0.5 },
    };
  }
  if (legacy.props && legacy.props.src) {
    const columns = legacy.props.columns || 8;
    const rows = legacy.props.rows || 2;
    const size = legacy.props.size || 32;
    for (const [key, def] of Object.entries(legacy.props.tiles || {})) {
      const index = def.index || 0;
      assets[`prop.${key}`] = {
        kind: 'prop', key, label: key, path: legacy.props.src,
        frameWidth: size, frameHeight: size, columns, rows, frameCount: 1,
        col: index % columns, row: Math.floor(index / columns),
        anchor: { x: 0.5, y: 1 },
      };
    }
  }
  for (const [key, en] of Object.entries(legacy.enemies || {})) {
    const d = dims(en.src);
    const cell = en.cell || 64;
    const columns = en.columns || 4;
    const rows = d.height ? Math.max(1, Math.floor(d.height / cell)) : 1;
    assets[`enemy.${key}`] = {
      kind: 'enemy', key, label: en.label || key, path: en.src,
      frameWidth: cell, frameHeight: cell, columns, rows, frameCount: 1,
      col: en.col || 0, row: en.row || 0, scale: en.scale ?? 1.5,
      anchor: { x: 0.5, y: 0.5 },
    };
  }
  for (const [key, src] of Object.entries(legacy.ui || {})) {
    const d = dims(src);
    assets[`ui.${key}`] = {
      kind: 'ui', key, label: key, path: src,
      frameWidth: d.width || 480, frameHeight: d.height || 320,
      columns: 1, rows: 1, frameCount: 1, anchor: { x: 0, y: 0 },
    };
  }
  return { version: 2, tileSize: legacy.tileSize || 32, assets: sortAssets(assets) };
}

export function sortAssets(assets) {
  const out = {};
  for (const id of Object.keys(assets).sort((a, b) => {
    const ka = ART_KINDS.indexOf(assets[a].kind);
    const kb = ART_KINDS.indexOf(assets[b].kind);
    if (ka !== kb) return (ka < 0 ? 99 : ka) - (kb < 0 ? 99 : kb);
    return a.localeCompare(b);
  })) out[id] = assets[id];
  return out;
}

/** Build the runtime manifest shape consumed by Renderer / overlays / UIManager. */
export function buildRuntimeManifest(art, palette = null) {
  const tilesets = {};
  const backgrounds = {};
  const sprites = {};
  const portraits = {};
  const icons = {};
  const enemies = {};
  const buildings = {};
  const ui = {};
  const propTiles = {};
  let propPrimary = null;
  const assets = art && art.assets ? art.assets : {};
  for (const [id, def] of Object.entries(assets)) {
    if (!def || typeof def !== 'object') continue;
    const key = def.key || id.split('.').slice(1).join('.') || id;
    const anchor = def.anchor || { x: 0.5, y: 0.5 };
    switch (def.kind) {
      case 'tileset': {
        // tileSize is the source cell size; frameWidth/frameHeight carry the full cell
        // rectangle (they differ for tall/wide tiles). A richer tileset can declare any
        // positive cell size, columns and rows in the manifest; 32x32 stays the default.
        const cellW = Number(def.frameWidth) || Number(def.tileSize) || 32;
        const cellH = Number(def.frameHeight) || Number(def.tileSize) || cellW;
        const cols = Number(def.columns) || 8;
        const rows = Number(def.rows) || 1;
        tilesets[key] = {
          name: def.name || key, src: def.path, columns: cols,
          rows, frameWidth: cellW, frameHeight: cellH, tileSize: cellW,
          frameCount: def.frameCount || cols * rows,
          anchor, tiles: def.tiles || {},
        };
        // Optional animated tile groups (e.g. water: ['water', 'water_deep']); carried to the game.
        if (def.animations && typeof def.animations === 'object' && !Array.isArray(def.animations)) {
          tilesets[key].animations = def.animations;
        }
        break;
      }
      case 'bg':
        backgrounds[key] = {
          src: def.path, frameWidth: def.frameWidth, frameHeight: def.frameHeight,
          columns: 1, rows: 1, anchor,
        };
        break;
      case 'icons': {
        const columns = def.columns || 8;
        const slots = {};
        const slotNames = [];
        (Array.isArray(def.slots) ? def.slots : []).forEach((name, index) => {
          if (typeof name !== 'string' || !name || slots[name]) return;
          slots[name] = { index, col: index % columns, row: Math.floor(index / columns) };
          slotNames.push(name);
        });
        icons[key] = {
          src: def.path, label: def.label || key,
          frameWidth: def.frameWidth, frameHeight: def.frameHeight,
          columns, rows: def.rows, frameCount: def.frameCount,
          slots, slotNames,
        };
        break;
      }
      case 'sprite': {
        const columns = def.columns || 4;
        sprites[key] = {
          src: def.path, frameWidth: def.frameWidth, frameHeight: def.frameHeight,
          columns, rows: def.rows, frameCount: def.frameCount,
          rowOrder: def.rowOrder || ['down', 'left', 'right', 'up'],
          animFrames: Array.isArray(def.animFrames) && def.animFrames.length ? def.animFrames : Array.from({ length: columns }, (_, i) => i),
          anchor, label: def.label || key,
        };
        if (Array.isArray(def.idleColumns) && def.idleColumns.length) sprites[key].idleColumns = [...def.idleColumns];
        if (Array.isArray(def.talkColumns) && def.talkColumns.length) sprites[key].talkColumns = [...def.talkColumns];
        // Optional logical draw multiplier: 0.5 for 2x-resolution 32-bit sheets whose
        // larger source cells should cover the same logical map footprint.
        if (typeof def.scale === 'number' && def.scale > 0) sprites[key].scale = def.scale;
        break;
      }
      case 'portrait':
        portraits[key] = def.path;
        break;
      case 'prop': {
        const columns = def.columns || 8;
        const col = def.col ?? ((def.frameIndex || 0) % columns);
        const row = def.row ?? Math.floor((def.frameIndex || 0) / columns);
        propTiles[key] = {
          index: row * columns + col, col, row,
          frameWidth: def.frameWidth, frameHeight: def.frameHeight, anchor, src: def.path,
          scale: typeof def.scale === 'number' && def.scale > 0 ? def.scale : 1,
        };
        if (!propPrimary) propPrimary = def;
        break;
      }
      case 'building': {
        const fw = def.frameWidth || 320;
        const fh = def.frameHeight || 256;
        buildings[key] = {
          src: def.path, label: def.label || key,
          width: fw, height: fh,
          region: def.art || { x: 0, y: 0, width: fw, height: fh },
          scale: def.scale ?? 1,
          anchor,
        };
        break;
      }
      case 'enemy': {
        const out = {
          src: def.path, columns: def.columns || 4, rows: def.rows || 2, cell: def.frameWidth || 64,
          frameWidth: def.frameWidth || 64, frameHeight: def.frameHeight || 64,
          col: def.col || 0, row: def.row || 0, frameCount: def.frameCount || 1,
          scale: def.scale ?? 1.5, anchor, label: def.label || key,
        };
        if (Array.isArray(def.frames)) out.frames = def.frames.map((c) => ({ col: c.col, row: c.row }));
        if (Array.isArray(def.idleFrames)) out.idleFrames = [...def.idleFrames];
        if (Array.isArray(def.attackFrames)) out.attackFrames = [...def.attackFrames];
        if (Array.isArray(def.moveFrames)) out.moveFrames = [...def.moveFrames];
        if (Array.isArray(def.hurtFrames)) out.hurtFrames = [...def.hurtFrames];
        if (Array.isArray(def.deathFrames)) out.deathFrames = [...def.deathFrames];
        if (typeof def.tier === 'string') out.tier = def.tier;
        enemies[key] = out;
        break;
      }
      case 'ui':
        ui[key] = def.path;
        break;
      default:
        break;
    }
  }
  const out = {
    version: 2,
    tileSize: art?.tileSize || 32,
    styleMode: art?.styleMode || 'pixel',
    tilesets,
    backgrounds,
    sprites,
    portraits,
    icons,
    props: propPrimary
      ? {
          src: propPrimary.path,
          columns: propPrimary.columns || 8,
          rows: propPrimary.rows || 2,
          size: propPrimary.frameWidth || 32,
          scale: typeof propPrimary.scale === 'number' && propPrimary.scale > 0 ? propPrimary.scale : 1,
          tiles: propTiles,
        }
      : { src: '', columns: 8, rows: 2, size: 32, tiles: {} },
    enemies,
    buildings,
    ui,
    audio: { music: {}, sfx: {} },
  };
  if (palette && Array.isArray(palette.colors)) {
    out.palette = {
      name: palette.name || 'palette',
      outline: palette.outline || null,
      colors: palette.colors.map((c) => ({ hex: c.hex, name: c.name || c.hex, role: c.role || '', family: c.family || '' })),
    };
  }
  return out;
}

/** Validate an art manifest object against files in assetsDir. */
export function checkArtManifest(art, { assetsDir, file = 'art-manifest.json' } = {}) {
  const errors = [];
  const err = (field, message, severity = 'error') => errors.push({ severity, file, field, message });
  if (!art || typeof art !== 'object' || Array.isArray(art)) {
    err('', 'Art manifest must be a JSON object.');
    return { ok: false, errors, warnings: 0, assetsChecked: 0, imagesOnDisk: 0, untracked: [] };
  }
  if (!art.assets || typeof art.assets !== 'object' || Array.isArray(art.assets)) {
    err('assets', 'Missing "assets" object.');
    return { ok: false, errors, warnings: 0, assetsChecked: 0, imagesOnDisk: 0, untracked: [] };
  }
  const knownKeys = new Set();
  const referenced = new Set();
  const ids = Object.entries(art.assets);
  for (const [id, a] of ids) {
    const f = `assets.${id}`;
    if (!a || typeof a !== 'object') { err(f, 'Asset entry must be an object.'); continue; }
    if (!a.kind || !ART_KINDS.includes(a.kind)) err(`${f}.kind`, `Unknown kind "${a.kind}". Use one of: ${ART_KINDS.join(', ')}.`);
    if (!a.key) err(`${f}.key`, 'Missing short key (used by data files, e.g. "rin").');
    if (a.kind && a.key) {
      const k = `${a.kind}:${a.key}`;
      if (knownKeys.has(k)) err(`${f}.key`, `Duplicate ${a.kind} key "${a.key}".`);
      knownKeys.add(k);
    }
    const rel = assetRelPath(a.path);
    if (!rel) {
      err(`${f}.path`, 'Path must point under /assets/ without "..".');
    } else {
      referenced.add(rel);
      const full = path.join(assetsDir, ...rel.split('/'));
      if (!fs.existsSync(full)) {
        err(`${f}.path`, `File not found: public/assets/${rel}.`);
      } else {
        const dims = readImageSize(full);
        if (!dims) {
          err(`${f}.path`, `Cannot read image size of public/assets/${rel}.`);
        } else {
          const fw = Number(a.frameWidth), fh = Number(a.frameHeight);
          const cols = Number(a.columns), rows = Number(a.rows);
          if (!(fw > 0) || !(fh > 0)) err(`${f}.frameWidth`, 'frameWidth and frameHeight must be positive numbers.');
          if (!Number.isInteger(cols) || cols < 1) err(`${f}.columns`, 'columns must be a positive integer.');
          if (!Number.isInteger(rows) || rows < 1) err(`${f}.rows`, 'rows must be a positive integer.');
          if (fw > 0 && fh > 0 && Number.isInteger(cols) && Number.isInteger(rows) && cols >= 1 && rows >= 1) {
            if (dims.width !== cols * fw || dims.height !== rows * fh) {
              err(`${f}.frameWidth`, `Image is ${dims.width}x${dims.height}, expected ${cols * fw}x${rows * fh} (${cols} columns x ${rows} rows of ${fw}x${fh}).`);
            }
          }
          if (!Number.isInteger(Number(a.frameCount)) || Number(a.frameCount) < 1) {
            err(`${f}.frameCount`, 'frameCount must be a positive integer.');
          } else {
            if (a.kind === 'sprite' || a.kind === 'tileset' || a.kind === 'icons') {
              if (Number(a.frameCount) !== Number(a.columns) * Number(a.rows)) {
                err(`${f}.frameCount`, `${a.kind} frameCount must equal columns x rows (${Number(a.columns) * Number(a.rows)}).`);
              }
            } else if (Number(a.frameCount) > Number(a.columns) * Number(a.rows)) {
              err(`${f}.frameCount`, 'frameCount is larger than the sheet grid.');
            }
          }
          if ((a.kind === 'prop' || a.kind === 'enemy') && dims && Number.isInteger(Number(a.columns))) {
            const col = Number(a.col || 0), row = Number(a.row || 0);
            if (col < 0 || col >= Number(a.columns) || row < 0 || row >= Number(a.rows || 1)) {
              err(`${f}.col`, `Frame col/row (${col},${row}) is outside the ${a.columns}x${a.rows || 1} grid.`);
            }
          }
        }
      }
    }
    if (!a.anchor || typeof a.anchor !== 'object' || !Number.isFinite(Number(a.anchor.x)) || !Number.isFinite(Number(a.anchor.y))) {
      err(`${f}.anchor`, 'anchor must be { "x": number, "y": number } (0..1).');
    } else if (Number(a.anchor.x) < 0 || Number(a.anchor.x) > 1 || Number(a.anchor.y) < 0 || Number(a.anchor.y) > 1) {
      err(`${f}.anchor`, 'anchor x and y must be between 0 and 1.');
    }
    if (a.kind === 'sprite') {
      const colsN = Number(a.columns);
      const rowsN = Number(a.rows);
      if (Number.isInteger(colsN) && (colsN < 2 || colsN > 16)) err(`${f}.columns`, `Sprite columns must be between 2 and 16 frames per direction (got ${colsN}).`);
      if (Number.isInteger(rowsN) && rowsN !== 4) err(`${f}.rows`, `Sprite sheets must have 4 rows (down, left, right, up); got ${rowsN}.`);
      const order = a.rowOrder;
      if (!Array.isArray(order) || order.length !== 4 || !['up', 'down', 'left', 'right'].every((d) => order.includes(d))) {
        err(`${f}.rowOrder`, 'rowOrder must list up, down, left and right once each.');
      }
      if (a.animFrames && (!Array.isArray(a.animFrames) || a.animFrames.some((n) => !Number.isInteger(n) || n < 0 || n >= Number(a.columns || 4)))) {
        err(`${f}.animFrames`, 'animFrames must be column indices inside the sheet.');
      }
      for (const fieldName of ['idleColumns', 'talkColumns']) {
        const list = a[fieldName];
        if (list === undefined) continue;
        if (!Array.isArray(list) || !list.length || list.some((n) => !Number.isInteger(n) || n < 0 || n >= Number(a.columns || 4))) {
          err(`${f}.${fieldName}`, `${fieldName} must be a non-empty list of column indices inside the sheet.`);
        }
      }
    }
    if (a.kind === 'enemy') {
      const colsN = Number(a.columns) || 0;
      const rowsN = Number(a.rows) || 0;
      const count = Number(a.frameCount) || 0;
      if (Number.isInteger(count) && count >= 1 && colsN >= 1 && rowsN >= 1) {
        if (Array.isArray(a.frames)) {
          if (a.frames.length !== count) err(`${f}.frames`, `frames list must have frameCount (${count}) cells.`);
          a.frames.forEach((c, i) => {
            if (!c || !Number.isInteger(c.col) || !Number.isInteger(c.row) || c.col < 0 || c.row < 0 || c.col >= colsN || c.row >= rowsN) {
              err(`${f}.frames[${i}]`, `Frame cell must be inside the ${colsN}x${rowsN} grid.`);
            }
          });
        } else if (a.frames !== undefined) {
          err(`${f}.frames`, 'frames must be a list of { col, row } cells.');
        } else if (count > 1) {
          const col = Number(a.col || 0);
          const row = Number(a.row || 0);
          if (col + count > colsN) {
            err(`${f}.frameCount`, `frameCount ${count} starting at col ${col} does not fit in a row of ${colsN} columns. Use a wider sheet or a frames cell list.`);
          }
          if (row < 0 || row >= rowsN) err(`${f}.row`, `Frame row ${row} is outside the ${colsN}x${rowsN} grid.`);
        }
        for (const [fieldName, list] of [['idleFrames', a.idleFrames], ['attackFrames', a.attackFrames], ['moveFrames', a.moveFrames], ['hurtFrames', a.hurtFrames], ['deathFrames', a.deathFrames]]) {
          if (list === undefined) continue;
          if (!Array.isArray(list) || !list.length || list.some((n) => !Number.isInteger(n) || n < 0 || n >= count)) {
            err(`${f}.${fieldName}`, `${fieldName} must be a non-empty list of frame indices between 0 and ${count - 1}.`);
          }
        }
      }
      if (a.tier !== undefined && typeof a.tier !== 'string') err(`${f}.tier`, 'tier must be a string such as "Common".');
    }
    if (a.kind === 'bg') {
      if (Number(a.columns) !== 1 || Number(a.rows) !== 1 || Number(a.frameCount) !== 1) {
        err(`${f}.columns`, 'A bg asset is one full image: columns, rows and frameCount must all be 1.');
      }
    }
    if (a.kind === 'building') {
      if (Number(a.columns) !== 1 || Number(a.rows) !== 1 || Number(a.frameCount) !== 1) {
        err(`${f}.columns`, 'A building asset is one full image: columns, rows and frameCount must all be 1.');
      }
      if (a.art !== undefined) {
        const r = a.art;
        const ints = r && ['x', 'y', 'width', 'height'].every((k) => Number.isInteger(r[k]));
        const inside = ints && r.x >= 0 && r.y >= 0 && r.width > 0 && r.height > 0 && r.x + r.width <= Number(a.frameWidth) && r.y + r.height <= Number(a.frameHeight);
        if (!inside) err(`${f}.art`, 'art must be { x, y, width, height } in pixels inside the image.');
      }
    }
    if (a.kind === 'icons') {
      if (Number(a.frameWidth) !== Number(a.frameHeight)) {
        err(`${f}.frameWidth`, `Icon cells must be square (got ${a.frameWidth}x${a.frameHeight}).`);
      }
      const slots = a.slots;
      if (slots === undefined || (Array.isArray(slots) && slots.length === 0)) {
        err(`${f}.slots`, 'No icon slots mapped. List slot names in grid order so data files can point at a cell.', 'warning');
      } else if (!Array.isArray(slots)) {
        err(`${f}.slots`, 'slots must be a list of names in grid order.');
      } else {
        const seenSlots = new Set();
        const maxCells = Number(a.columns) * Number(a.rows);
        if (slots.length > maxCells) err(`${f}.slots`, `slots lists ${slots.length} names but the grid has ${maxCells} cells.`);
        slots.forEach((name, i) => {
          if (typeof name !== 'string' || !name.trim()) err(`${f}.slots[${i}]`, 'Each slot must be a non-empty name.');
          else if (/\s/.test(name)) err(`${f}.slots[${i}]`, `Slot name "${name}" must not contain spaces.`);
          else if (seenSlots.has(name)) err(`${f}.slots[${i}]`, `Duplicate icon slot "${name}".`);
          else seenSlots.add(name);
        });
      }
    }
    if (a.kind === 'tileset') {
      const tiles = a.tiles || {};
      if (!Object.keys(tiles).length) err(`${f}.tiles`, 'Tileset has no tile definitions.', 'warning');
      for (const [tileId, t] of Object.entries(tiles)) {
        if (!t || !Number.isInteger(t.index) || t.index < 0 || t.index >= Number(a.frameCount || 0)) {
          err(`${f}.tiles.${tileId}`, `Tile index must be between 0 and ${Number(a.frameCount || 0) - 1}.`);
        }
      }
    }
  }
  const images = listAssetImages(assetsDir);
  const untracked = images.filter((img) => !referenced.has(img.rel)).map((i) => i.rel);
  for (const rel of untracked) err('assets', `Image public/assets/${rel} is not in the art manifest. Run "npm run art:sync".`, 'warning');
  const realErrors = errors.filter((e) => e.severity === 'error').length;
  return {
    ok: realErrors === 0,
    errors,
    warnings: errors.length - realErrors,
    assetsChecked: ids.length,
    imagesOnDisk: images.length,
    untracked,
  };
}

/** Register untracked images under public/assets into the existing manifest. */
export function syncArtManifest(art, { assetsDir } = {}) {
  const next = JSON.parse(JSON.stringify(art || { version: 2, tileSize: 32, assets: {} }));
  if (!next.assets) next.assets = {};
  const referenced = new Set();
  for (const a of Object.values(next.assets)) {
    const rel = a && assetRelPath(a.path);
    if (rel) referenced.add(rel);
  }
  const added = [];
  for (const img of listAssetImages(assetsDir)) {
    if (referenced.has(img.rel)) continue;
    const ext = path.posix.extname(img.rel).toLowerCase();
    const base = path.posix.basename(img.rel, ext);
    const dir = path.posix.dirname(img.rel);
    const size = img.size || { width: 0, height: 0 };
    let asset = null;
    if (dir === 'portraits') {
      asset = {
        kind: 'portrait', key: base, label: base, path: img.path,
        frameWidth: size.width || 96, frameHeight: size.height || 96, columns: 1, rows: 1, frameCount: 1,
        anchor: { x: 0.5, y: 0.5 },
      };
    } else if (dir === 'ui') {
      asset = {
        kind: 'ui', key: base, label: base, path: img.path,
        frameWidth: size.width || 480, frameHeight: size.height || 320, columns: 1, rows: 1, frameCount: 1,
        anchor: { x: 0, y: 0 },
      };
    } else if (dir === 'sprites' && base !== 'props' && base !== 'enemies') {
      asset = {
        kind: 'sprite', key: base, label: base, path: img.path,
        frameWidth: 32, frameHeight: 48, columns: 4, rows: 4, frameCount: 16,
        rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0, 1, 2, 3],
        anchor: { x: 0.5, y: 1 },
      };
    } else if (dir === 'bg') {
      asset = {
        kind: 'bg', key: base, label: base, path: img.path,
        frameWidth: size.width || 480, frameHeight: size.height || 320, columns: 1, rows: 1, frameCount: 1,
        anchor: { x: 0.5, y: 0.5 },
      };
    } else if (dir === 'icons') {
      const cell = 32;
      const c = size.width && size.width % cell === 0 ? size.width / cell : 8;
      const r = size.height && size.height % cell === 0 ? size.height / cell : 1;
      asset = {
        kind: 'icons', key: base, label: base, path: img.path,
        frameWidth: cell, frameHeight: cell, columns: c, rows: r, frameCount: c * r,
        slots: [], anchor: { x: 0, y: 0 },
      };
    } else if (dir === 'tilesets') {
      const cols = 8;
      const rows = size.height ? Math.max(1, Math.floor(size.height / 32)) : 1;
      asset = {
        kind: 'tileset', key: base, name: base, path: img.path,
        frameWidth: 32, frameHeight: 32, columns: cols, rows, frameCount: cols * rows,
        anchor: { x: 0, y: 0 }, tiles: {},
      };
    } else {
      asset = {
        kind: 'image', key: `${dir === '.' ? '' : `${dir}.`}${base}`, label: base, path: img.path,
        frameWidth: size.width || 32, frameHeight: size.height || 32, columns: 1, rows: 1, frameCount: 1,
        anchor: { x: 0.5, y: 0.5 },
      };
    }
    let id = `${asset.kind}.${asset.key}`;
    while (next.assets[id]) id = `${id}_new`;
    next.assets[id] = asset;
    referenced.add(img.rel);
    added.push(id);
  }
  next.assets = sortAssets(next.assets);
  next.version = 2;
  next.tileSize = next.tileSize || 32;
  return { manifest: next, added };
}

export function loadArtManifest(root) {
  const p = artManifestPath(root);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf8'));
}

export async function writeArtManifest(root, art) {
  const p = artManifestPath(root);
  await fsp.mkdir(path.dirname(p), { recursive: true });
  const tmp = `${p}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, JSON.stringify(art, null, 2) + '\n', 'utf8');
  await fsp.rename(tmp, p);
}
