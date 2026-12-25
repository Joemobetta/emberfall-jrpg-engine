/**
 * Style check: scans every PNG under public/assets and reports
 *   - colours that are not in the master palette (warning)
 *   - smooth gradients / too many colours for pixel art (warning)
 *   - mixed pixel density inside one image (warning)
 *   - soft, semi-transparent edges (warning)
 *   - outline colour used, and whether it is the palette outline (warning)
 *   - images not referenced by the art manifest (error)
 * Real problems (missing palette, wrong size, wrong grid, unregistered image)
 * fail the check (exit 1). Off-palette colours only warn until the unified pack lands.
 */
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, rgbToHex, hexToRgb } from './png.mjs';
import { checkArtManifest, loadArtManifest, readImageSize, assetRelPath } from './art-manifest.mjs';
import { loadPalette, paletteHexSet, validatePalette, normHex } from './palette.mjs';

/**
 * Style modes:
 *   'pixel' (default) - the strict 16-bit pack rules: master palette only, flat shading,
 *                        hard edges, dark palette outline.
 *   '32bit'           - richer art set: more colours and textured shading are allowed and
 *                        no dark palette outline is required. File/grid checks still fail.
 */
export const STYLE_MODES = ['pixel', '32bit'];

export const STYLE_THRESHOLDS = {
  /** A pixel is "opaque" when alpha is at least this value. */
  opaqueAlpha: 250,
  /** Gradient flag: share of opaque pixels touching a slightly different neighbour (%). */
  gradientPct: 12,
  /** Gradient flag: unique opaque colours divided by opaque pixels. */
  uniqueRatio: 0.25,
  /** Block size for pixel density analysis. */
  block: 8,
  /** Blocks with uniqueRatio >= painted are "painted". */
  paintedBlockRatio: 0.5,
  /** Blocks with uniqueRatio <= flat are "flat". */
  flatBlockRatio: 0.12,
  /** Mixed density flag: at least this share of blocks is painted AND flat (%). */
  mixedBlockPct: 10,
  /** Soft edge flag: share of pixels with partial alpha (%). */
  semiAlphaPct: 2,
  /** Dark outline: luminance below this value counts as a dark outline pixel. */
  outlineLum: 84,
  /** Share of edge pixels that must be dark before an outline is reported as consistent. */
  outlineDarkShare: 50,
};

function luminance(r, g, b) {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Analyse one decoded RGBA image. Exported for tests. */
export function analysePixels({ width, height, data }, { paletteSet, outlineHex } = {}) {
  const T = STYLE_THRESHOLDS;
  const total = width * height;
  const counts = new Map();
  let opaque = 0;
  let semi = 0;
  let offPx = 0;
  const offCounts = new Map();

  for (let i = 0; i < total; i++) {
    const o = i * 4;
    const a = data[o + 3];
    if (a < T.opaqueAlpha) {
      if (a > 0) semi++;
      continue;
    }
    opaque++;
    const hex = rgbToHex(data[o], data[o + 1], data[o + 2]);
    counts.set(hex, (counts.get(hex) || 0) + 1);
    if (paletteSet && !paletteSet.has(hex)) {
      offPx++;
      offCounts.set(hex, (offCounts.get(hex) || 0) + 1);
    }
  }
  const uniqueColours = counts.size;
  const uniqueRatio = opaque ? uniqueColours / opaque : 0;
  const offPalettePct = opaque ? (offPx / opaque) * 100 : 0;
  const semiAlphaPct = total ? (semi / total) * 100 : 0;

  // Smooth gradient: share of opaque pixels with an opaque right or down neighbour
  // that differs by a small, smooth amount.
  let gradientPx = 0;
  let adjPx = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (data[o + 3] < T.opaqueAlpha) continue;
      let smooth = 0;
      let hasAdj = false;
      for (const [nx, ny] of [[x + 1, y], [x, y + 1]]) {
        if (nx >= width || ny >= height) continue;
        const p = (ny * width + nx) * 4;
        if (data[p + 3] < T.opaqueAlpha) continue;
        hasAdj = true;
        const dr = Math.abs(data[p] - data[o]);
        const dg = Math.abs(data[p + 1] - data[o + 1]);
        const db = Math.abs(data[p + 2] - data[o + 2]);
        const diff = dr + dg + db;
        if (diff > 0 && diff <= 30) { smooth = 1; break; }
      }
      if (hasAdj) {
        adjPx++;
        if (smooth) gradientPx++;
      }
    }
  }
  const gradientPct = adjPx ? (gradientPx / adjPx) * 100 : 0;

  // Pixel density blocks.
  const B = T.block;
  let flatBlocks = 0;
  let paintedBlocks = 0;
  let blocks = 0;
  for (let by = 0; by + B <= height; by += B) {
    for (let bx = 0; bx + B <= width; bx += B) {
      const set = new Set();
      let n = 0;
      for (let y = by; y < by + B; y++) {
        for (let x = bx; x < bx + B; x++) {
          const o = (y * width + x) * 4;
          if (data[o + 3] < T.opaqueAlpha) continue;
          n++;
          set.add((data[o] << 16) | (data[o + 1] << 8) | data[o + 2]);
        }
      }
      if (n < B * B * 0.25) continue;
      blocks++;
      const r = set.size / n;
      if (r <= T.flatBlockRatio) flatBlocks++;
      else if (r >= T.paintedBlockRatio) paintedBlocks++;
    }
  }
  const flatBlockPct = blocks ? (flatBlocks / blocks) * 100 : 0;
  const paintedBlockPct = blocks ? (paintedBlocks / blocks) * 100 : 0;
  const mixedDensity = blocks >= 4 && flatBlockPct >= T.mixedBlockPct && paintedBlockPct >= T.mixedBlockPct;

  // Outline: opaque pixels on the border of transparency.
  let edgePx = 0;
  let darkEdgePx = 0;
  let lumSum = 0;
  const darkEdgeCounts = new Map();
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      if (data[o + 3] < T.opaqueAlpha) continue;
      let edge = false;
      for (const [nx, ny] of [[x - 1, y], [x + 1, y], [x, y - 1], [x, y + 1]]) {
        if (nx < 0 || ny < 0 || nx >= width || ny >= height) continue;
        if (data[(ny * width + nx) * 4 + 3] < T.opaqueAlpha) { edge = true; break; }
      }
      if (!edge) continue;
      edgePx++;
      const r = data[o], g = data[o + 1], b = data[o + 2];
      const lum = luminance(r, g, b);
      lumSum += lum;
      if (lum < T.outlineLum) {
        darkEdgePx++;
        const hex = rgbToHex(r, g, b);
        darkEdgeCounts.set(hex, (darkEdgeCounts.get(hex) || 0) + 1);
      }
    }
  }
  const darkEdgeShare = edgePx ? (darkEdgePx / edgePx) * 100 : 0;
  let dominantDarkHex = null;
  let outlineCount = 0;
  for (const [hex, n] of darkEdgeCounts) {
    if (n > outlineCount) { dominantDarkHex = hex; outlineCount = n; }
  }
  const hasOutline = edgePx > 0 && darkEdgeShare >= T.outlineDarkShare;
  const outlineMatches = !hasOutline ? null : Boolean(dominantDarkHex && dominantDarkHex === normHex(outlineHex));
  // Navi's final pack outlines some sheets with dark palette shades (Deep Indigo, Dark Bark, ...)
  // instead of Abyss Ink. A dark edge colour is valid as long as it is in the master palette.
  const outlineInPalette = !hasOutline ? null : Boolean(dominantDarkHex && (!paletteSet || paletteSet.size === 0 || paletteSet.has(dominantDarkHex)));

  const topOff = [...offCounts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6).map(([hex, px]) => ({ hex, px }));

  return {
    opaquePixels: opaque,
    partialAlphaPixels: semi,
    uniqueColours,
    uniqueRatio: round(uniqueRatio, 4),
    offPalettePixels: offPx,
    offPalettePct: round(offPalettePct, 1),
    paletteSharePct: round(100 - offPalettePct, 1),
    topOffPalette: topOff,
    gradientPct: round(gradientPct, 1),
    flatBlockPct: round(flatBlockPct, 1),
    paintedBlockPct: round(paintedBlockPct, 1),
    blocks,
    mixedDensity,
    semiAlphaPct: round(semiAlphaPct, 2),
    edgePixels: edgePx,
    darkEdgeShare: round(darkEdgeShare, 1),
    outlineHex: dominantDarkHex,
    outlineMatches,
    outlineInPalette,
  };
}

function round(n, d) {
  const f = 10 ** d;
  return Math.round(n * f) / f;
}

/**
 * Run the full style check.
 * Returns { ok, errors, warnings, images, palette, summary }.
 */
export function checkStyle({ assetsDir, dataDir, artManifest = null, palette = null, mode = null } = {}) {
  const errors = [];
  const warnings = [];
  const images = [];
  const art = artManifest || (dataDir ? loadArtManifest(path.dirname(dataDir)) : null);
  const pal = palette || (dataDir ? loadPalette(dataDir) : null);
  const requestedMode = mode || art?.styleMode || 'pixel';
  const styleMode = STYLE_MODES.includes(requestedMode) ? requestedMode : 'pixel';
  const rich = styleMode === '32bit';

  const palErrors = [];
  if (!pal) {
    if (rich) {
      // The 32-bit mode allows more colours, so a missing master palette is not fatal.
    } else {
      errors.push({ severity: 'error', file: 'palette.json', field: '', message: 'Master palette data/palette.json is missing or unreadable.' });
    }
  } else {
    for (const e of validatePalette(pal)) {
      if (rich) break;
      const item = { severity: 'error', file: 'palette.json', field: e.field, message: e.message };
      errors.push(item);
      palErrors.push(item);
    }
  }
  const paletteSet = paletteHexSet(pal);
  const outlineHex = normHex(pal?.outline) || null;

  // ---- manifest checks: size, grid, registration ----------------------------
  const tracked = new Map(); // rel -> { id, def }
  if (!art) {
    errors.push({ severity: 'error', file: 'art-manifest.json', field: '', message: 'Art manifest data/art-manifest.json is missing.' });
  } else {
    const res = checkArtManifest(art, { assetsDir, file: 'art-manifest.json' });
    for (const e of res.errors) {
      if (String(e.message).includes('is not in the art manifest')) continue;
      const item = { severity: e.severity, file: e.file, field: e.field, message: e.message };
      (e.severity === 'error' ? errors : warnings).push(item);
    }
    for (const rel of res.untracked || []) {
      errors.push({
        severity: 'error', file: 'art-manifest.json', field: `assets.${rel}`,
        message: `Image public/assets/${rel} is not referenced by the art manifest. Add it (npm run art:sync) or remove the file.`,
        code: 'untracked',
      });
    }
    for (const [id, def] of Object.entries(art.assets || {})) {
      const rel = def && assetRelPath(def.path);
      if (rel) tracked.set(rel, { id, def });
    }
  }

  // ---- scan every image under public/assets ---------------------------------
  const list = listAllImages(assetsDir);
  for (const img of list) {
    const full = path.join(assetsDir, ...img.rel.split('/'));
    const entry = { rel: img.rel, path: `/assets/${img.rel}`, ext: img.ext, bytes: img.bytes || 0 };
    const meta = tracked.get(img.rel);
    if (meta) { entry.assetId = meta.id; entry.kind = meta.def.kind; }
    const size = readImageSize(full);
    if (size) { entry.width = size.width; entry.height = size.height; }
    const findings = [];
    const addFinding = (code, severity, message) => {
      findings.push({ code, severity, message });
      const item = { severity, file: `assets/${img.rel}`, field: code, message, code, assetId: entry.assetId || null };
      (severity === 'error' ? errors : warnings).push(item);
    };
    if (meta) {
      const expectedW = Number(meta.def.columns) * Number(meta.def.frameWidth);
      const expectedH = Number(meta.def.rows) * Number(meta.def.frameHeight);
      if (size && (size.width !== expectedW || size.height !== expectedH)) {
        addFinding('size', 'error', `Wrong size: ${size.width}x${size.height}, manifest grid expects ${expectedW}x${expectedH} (${meta.def.columns}x${meta.def.rows} of ${meta.def.frameWidth}x${meta.def.frameHeight}).`);
      }
    }
    if (img.ext !== '.png') {
      entry.decodable = false;
      entry.note = 'Pixel analysis runs on PNG images only.';
      entry.findings = findings;
      images.push(entry);
      continue;
    }
    let decoded = null;
    try {
      decoded = decodePng(fs.readFileSync(full));
    } catch (err) {
      entry.decodable = false;
      entry.note = `Could not decode PNG: ${err instanceof Error ? err.message : String(err)}`;
      addFinding('decode', 'warning', entry.note);
      entry.findings = findings;
      images.push(entry);
      continue;
    }
    entry.decodable = true;
    if (size && (decoded.width !== size.width || decoded.height !== size.height)) {
      entry.width = decoded.width;
      entry.height = decoded.height;
    }
    const a = analysePixels(decoded, rich ? { paletteSet: null, outlineHex: null } : { paletteSet, outlineHex });
    Object.assign(entry, a);
    if (!rich) {
      if (pal && paletteSet.size) {
        if (a.offPalettePixels > 0) {
          addFinding('off-palette', 'warning', `${a.offPalettePixels} off-palette pixels (${a.offPalettePct}% of opaque pixels); top: ${a.topOffPalette.slice(0, 4).map((c) => c.hex).join(', ')}.`);
        }
      }
      const smooth = a.gradientPct > STYLE_THRESHOLDS.gradientPct || a.uniqueRatio > STYLE_THRESHOLDS.uniqueRatio;
      entry.smoothGradient = smooth;
      if (smooth) {
        addFinding('smooth-gradient', 'warning', `Smooth shading or gradients detected (gradient ${a.gradientPct}%, ${a.uniqueColours} colours for ${a.opaquePixels} opaque pixels).`);
      }
      if (a.mixedDensity) {
        addFinding('mixed-density', 'warning', `Mixed pixel density: ${a.paintedBlockPct}% painted blocks and ${a.flatBlockPct}% flat blocks.`);
      }
      if (a.semiAlphaPct > STYLE_THRESHOLDS.semiAlphaPct) {
        addFinding('soft-edges', 'warning', `${a.partialAlphaPixels} semi-transparent pixels (${a.semiAlphaPct}%); hard edges only.`);
      }
      if (a.outlineHex && a.darkEdgeShare >= STYLE_THRESHOLDS.outlineDarkShare && a.outlineInPalette === false) {
        addFinding('outline', 'warning', `Outline colour ${a.outlineHex} is not in the master palette (palette outline ${outlineHex}; ${a.darkEdgeShare}% of edge pixels are dark).`);
      }
    } else {
      // 32-bit art mode: richer colours and textured shading are expected; no warnings for them.
      entry.smoothGradient = false;
      entry.mixedDensity = false;
      entry.offPalettePixels = 0;
      entry.offPalettePct = 0;
    }
    entry.findings = findings;
    images.push(entry);
  }

  const errorCount = errors.length;
  const warningCount = warnings.length;
  return {
    ok: errorCount === 0,
    mode: styleMode,
    errors,
    warnings,
    images,
    palette: pal ? { name: pal.name || 'palette', outline: outlineHex, colours: paletteSet.size, valid: palErrors.length === 0 } : null,
    summary: {
      mode: styleMode,
      images: images.length,
      pngs: images.filter((i) => i.ext === '.png').length,
      tracked: tracked.size,
      paletteColours: paletteSet.size,
      errors: errorCount,
      warnings: warningCount,
      imagesWithOffPalette: images.filter((i) => i.offPalettePixels > 0).length,
      imagesWithSmoothGradient: images.filter((i) => i.smoothGradient).length,
      imagesWithMixedDensity: images.filter((i) => i.mixedDensity).length,
      imagesWithSoftEdges: images.filter((i) => i.semiAlphaPct > STYLE_THRESHOLDS.semiAlphaPct).length,
      imagesWithOutline: images.filter((i) => i.outlineHex && i.darkEdgeShare >= STYLE_THRESHOLDS.outlineDarkShare).length,
    },
  };
}

function listAllImages(assetsDir) {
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
      } else {
        const ext = path.extname(ent.name).toLowerCase();
        if (['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg'].includes(ext)) {
          const full = path.join(dir, ent.name);
          out.push({ rel: r, ext, bytes: fs.statSync(full).size });
        }
      }
    }
  }
  walk(assetsDir);
  return out;
}

/** Human-readable report for the CLI. */
export function formatStyleReport(result) {
  const lines = [];
  const s = result.summary;
  lines.push('');
  lines.push('Emberfall style check');
  lines.push('======================');
  lines.push(`Palette: ${result.palette ? `${result.palette.colours} colours, outline ${result.palette.outline || 'n/a'}` : 'MISSING'}   Images: ${s.images} (${s.pngs} PNG)   Tracked: ${s.tracked}`);
  lines.push(`Errors: ${s.errors}   Warnings: ${s.warnings}`);
  lines.push('');
  lines.push('Per image:');
  for (const img of result.images) {
    const flags = [];
    if (img.decodable === false) flags.push('not analysed');
    if (img.offPalettePixels > 0) flags.push(`${img.offPalettePct}% off-palette`);
    if (img.smoothGradient) flags.push(`smooth ${img.gradientPct}%`);
    if (img.mixedDensity) flags.push(`mixed density ${img.paintedBlockPct}/${img.flatBlockPct}`);
    if (img.semiAlphaPct > STYLE_THRESHOLDS.semiAlphaPct) flags.push(`soft edges ${img.semiAlphaPct}%`);
    if (img.outlineHex && img.darkEdgeShare >= STYLE_THRESHOLDS.outlineDarkShare) flags.push(`outline ${img.outlineHex}${img.outlineInPalette === false ? ' (not palette)' : ''}`);
    else if (img.outlineHex) flags.push(`dark edges ${img.outlineHex} ${img.darkEdgeShare}%`);
    lines.push(`  ${img.assetId ? '✓' : '✗'} ${img.path.padEnd(40)} ${img.width || '?'}x${img.height || '?'}  ${flags.length ? flags.join('; ') : 'clean'}`);
  }
  if (result.errors.length) {
    lines.push('');
    lines.push('Errors (must fix):');
    for (const e of result.errors) lines.push(`  [error] ${e.file}${e.field ? ` (${e.field})` : ''}: ${e.message}`);
  }
  if (result.warnings.length) {
    lines.push('');
    lines.push('Warnings (tighten when the unified pack lands):');
    for (const w of result.warnings) lines.push(`  [warn] ${w.file}${w.field ? ` (${w.field})` : ''}: ${w.message}`);
  }
  lines.push('');
  lines.push(result.ok ? 'Result: PASS (no errors)' : `Result: FAIL (${result.errors.length} error${result.errors.length === 1 ? '' : 's'})`);
  return lines.join('\n');
}
