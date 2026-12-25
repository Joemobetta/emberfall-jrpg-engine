/**
 * Sprite Studio animator: procedural pixel-art animation on a single still or a sheet.
 *
 * Everything here is pure and offline: no network, no GPU, no external packages. Every frame
 * keeps the 32-colour Emberfall palette and hard alpha edges, and all motion uses whole-pixel
 * offsets and nearest-neighbour scaling, so the outline stays crisp.
 *
 * Paths:
 *  - Humanoid (character / NPC): records the still into bands (head, torso, arms, legs) and moves
 *    them for walk cycles (4 directions, 4 or 8 frames), idle breathing and talk gestures.
 *  - Creature (enemy): squash & stretch, hop, lunge, hit flash, darken + dither dissolve.
 *
 * The output layouts follow docs/ART_SPEC.md and data/art-manifest.json.
 */
import fs from 'node:fs';
import path from 'node:path';
import { decodePng, encodePng } from './png.mjs';
import { decodeImage, parsePaletteColors, mapToPalette, resizeBox, makeContactSheet } from './image.mjs';
import { encodeApng, encodeGif } from './anim-encode.mjs';
import { loadPaletteFile, sanitizeName } from './core.mjs';

export const DIRS = ['down', 'left', 'right', 'up'];
export const CHAR_CELL_W = 32;
export const CHAR_CELL_H = 48;
export const ENEMY_CELL = 64;
export const OUTLINE_RGB = { r: 15, g: 16, b: 49 };
export const FLASH_HEX = '#f4ead2';
export const DEFAULT_ANIM_FPS = { 'walk': 8, 'idle': 6, 'move': 10, 'attack': 11, 'hurt': 12, 'death': 7, 'talk': 7 };

const SKIN_HEXES = new Set(['#f4ead2', '#e8d8a8', '#e08a5a', '#c9a86a', '#b8543f', '#f2c14e']);

// ---------------------------------------------------------------------------
// Palette
// ---------------------------------------------------------------------------

export function createPalette(palettePath) {
  const raw = loadPaletteFile(palettePath);
  const entries = raw.map((entry) => {
    const hex = typeof entry === 'string' ? entry : entry.hex;
    const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
    const n = m ? parseInt(m[1], 16) : 0;
    return {
      hex: m ? `#${m[1].toLowerCase()}` : String(hex),
      name: typeof entry === 'object' && entry ? entry.name || '' : '',
      family: typeof entry === 'object' && entry ? entry.family || '' : '',
      r: (n >> 16) & 255,
      g: (n >> 8) & 255,
      b: n & 255,
    };
  });
  const colors = parsePaletteColors(raw);
  return { raw, entries, colors, hexSet: new Set(entries.map((e) => e.hex)) };
}

function lum(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function nearestColor(r, g, b, colors, filter = null) {
  let best = colors[0];
  let bestD = Infinity;
  for (const c of colors) {
    if (filter && !filter(c)) continue;
    const dr = r - c.r, dg = g - c.g, db = b - c.b;
    const d = dr * dr + dg * dg + db * db;
    if (d < bestD) { bestD = d; best = c; }
  }
  return best;
}

/** Snap an image to the palette and make alpha hard (0 or 255). */
export function paletteImage(img, pal) {
  const out = { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i + 3] = out.data[i + 3] >= 128 ? 255 : 0;
  }
  const snapped = mapToPalette(out, pal.raw);
  const data = new Uint8Array(snapped.data);
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] === 0) { data[i] = 0; data[i + 1] = 0; data[i + 2] = 0; }
  }
  return { width: out.width, height: out.height, data };
}

/** List the opaque colours in an image as #rrggbb strings (sorted, unique). */
export function colorsUsed(img) {
  const set = new Set();
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] === 0) continue;
    const hex = '#' + [img.data[i], img.data[i + 1], img.data[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    set.add(hex);
  }
  return [...set].sort();
}

// ---------------------------------------------------------------------------
// Pixel helpers
// ---------------------------------------------------------------------------

export function makeImage(width, height) {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

export function cloneImage(img) {
  return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
}

function setPixel(img, x, y, r, g, b, a = 255) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  img.data[o] = r; img.data[o + 1] = g; img.data[o + 2] = b; img.data[o + 3] = a;
}

export function bounds(img) {
  let minX = img.width, minY = img.height, maxX = -1, maxY = -1;
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      if (img.data[(y * img.width + x) * 4 + 3] === 0) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (maxX < 0) return null;
  return { minX, minY, maxX, maxY, w: maxX - minX + 1, h: maxY - minY + 1 };
}

export function crop(img, x0, y0, w, h) {
  const out = makeImage(Math.max(1, w), Math.max(1, h));
  if (w <= 0 || h <= 0) return out;
  for (let y = 0; y < h; y++) {
    const sy = y0 + y;
    if (sy < 0 || sy >= img.height) continue;
    for (let x = 0; x < w; x++) {
      const sx = x0 + x;
      if (sx < 0 || sx >= img.width) continue;
      const so = (sy * img.width + sx) * 4;
      if (img.data[so + 3] === 0) continue;
      const to = (y * out.width + x) * 4;
      out.data[to] = img.data[so]; out.data[to + 1] = img.data[so + 1]; out.data[to + 2] = img.data[so + 2]; out.data[to + 3] = 255;
    }
  }
  return out;
}

/** Draw src on dst at (dx, dy): opaque pixels overwrite, transparent pixels leave dst alone. */
function blit(dst, src, dx, dy) {
  dx = Math.round(dx); dy = Math.round(dy);
  for (let y = 0; y < src.height; y++) {
    const ty = dy + y;
    if (ty < 0 || ty >= dst.height) continue;
    for (let x = 0; x < src.width; x++) {
      const so = (y * src.width + x) * 4;
      if (src.data[so + 3] === 0) continue;
      const tx = dx + x;
      if (tx < 0 || tx >= dst.width) continue;
      const to = (ty * dst.width + tx) * 4;
      dst.data[to] = src.data[so]; dst.data[to + 1] = src.data[so + 1]; dst.data[to + 2] = src.data[so + 2]; dst.data[to + 3] = 255;
    }
  }
}

export function mirrorH(img) {
  const out = makeImage(img.width, img.height);
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const so = (y * img.width + x) * 4;
      if (img.data[so + 3] === 0) continue;
      const to = (y * img.width + (img.width - 1 - x)) * 4;
      out.data[to] = img.data[so]; out.data[to + 1] = img.data[so + 1]; out.data[to + 2] = img.data[so + 2]; out.data[to + 3] = 255;
    }
  }
  return out;
}

export function translateImage(img, dx, dy) {
  const out = makeImage(img.width, img.height);
  blit(out, img, dx, dy);
  return out;
}

/** Nearest-neighbour scale of the sprite's bounding box, anchored at bottom-centre. */
function resampleAnchored(img, dw, dh) {
  if (!dw && !dh) return cloneImage(img);
  const b = bounds(img);
  if (!b) return cloneImage(img);
  const nw = Math.max(1, Math.min(img.width, b.w + dw));
  const nh = Math.max(1, Math.min(img.height, b.h + dh));
  const out = makeImage(img.width, img.height);
  const center = b.minX + b.w / 2;
  const dx0 = Math.round(center - nw / 2);
  const dy0 = b.maxY - nh + 1;
  for (let y = 0; y < nh; y++) {
    const sy = b.minY + Math.min(b.h - 1, Math.max(0, Math.floor(((y + 0.5) * b.h) / nh)));
    for (let x = 0; x < nw; x++) {
      const sx = b.minX + Math.min(b.w - 1, Math.max(0, Math.floor(((x + 0.5) * b.w) / nw)));
      const so = (sy * img.width + sx) * 4;
      if (img.data[so + 3] === 0) continue;
      setPixel(out, dx0 + x, dy0 + y, img.data[so], img.data[so + 1], img.data[so + 2], 255);
    }
  }
  return out;
}

/** Shear rows sideways with the bottom fixed (lean forward/back). */
function shearRows(img, amount) {
  if (!amount) return img;
  const b = bounds(img);
  if (!b) return img;
  const out = makeImage(img.width, img.height);
  const h = Math.max(1, b.h - 1);
  for (let y = b.minY; y <= b.maxY; y++) {
    const t = (b.maxY - y) / h;
    const off = Math.round(amount * t);
    for (let x = b.minX; x <= b.maxX; x++) {
      const so = (y * img.width + x) * 4;
      if (img.data[so + 3] === 0) continue;
      setPixel(out, x + off, y, img.data[so], img.data[so + 1], img.data[so + 2], 255);
    }
  }
  return out;
}

/** Flat light silhouette for the hurt flash. */
export function flashImage(img, pal) {
  const entry = pal.entries.find((e) => e.hex === FLASH_HEX) || pal.entries[0];
  const out = makeImage(img.width, img.height);
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] === 0) continue;
    out.data[i] = entry.r; out.data[i + 1] = entry.g; out.data[i + 2] = entry.b; out.data[i + 3] = 255;
  }
  return out;
}

const DARKEN_CACHE = new WeakMap();
/** Move every colour down the palette by `amount` (0..1) toward the ink outline. */
export function darkenImage(img, amount, pal) {
  if (!amount) return cloneImage(img);
  let lut = DARKEN_CACHE.get(pal);
  if (!lut) { lut = new Map(); DARKEN_CACHE.set(pal, lut); }
  const out = makeImage(img.width, img.height);
  const ink = OUTLINE_RGB;
  for (let i = 0; i < img.data.length; i += 4) {
    if (img.data[i + 3] === 0) continue;
    const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
    const key = (r << 16) | (g << 8) | b;
    let c = lut.get(key);
    if (!c) {
      const rgb = { r, g, b };
      if (r === ink.r && g === ink.g && b === ink.b) {
        c = rgb;
      } else {
        const tr = r + (ink.r - r) * amount, tg = g + (ink.g - g) * amount, tb = b + (ink.b - b) * amount;
        const baseLum = lum(r, g, b);
        const darker = pal.colors.filter((p) => lum(p.r, p.g, p.b) < baseLum - 0.5);
        c = darker.length ? nearestColor(tr, tg, tb, darker) : nearestColor(tr, tg, tb, pal.colors);
      }
      lut.set(key, c);
    }
    out.data[i] = c.r; out.data[i + 1] = c.g; out.data[i + 2] = c.b; out.data[i + 3] = 255;
  }
  return out;
}

const BAYER4 = [
  [0, 8, 2, 10],
  [12, 4, 14, 6],
  [3, 11, 1, 9],
  [15, 7, 13, 5],
];

/** Keep a Bayer-dithered share of the pixels (threshold 0..1); the rest turn transparent. */
export function dissolveImage(img, threshold, pal) {
  const out = cloneImage(img);
  for (let y = 0; y < out.height; y++) {
    for (let x = 0; x < out.width; x++) {
      const o = (y * out.width + x) * 4;
      if (out.data[o + 3] === 0) continue;
      if ((BAYER4[y & 3][x & 3] + 0.5) / 16 >= threshold) {
        out.data[o] = 0; out.data[o + 1] = 0; out.data[o + 2] = 0; out.data[o + 3] = 0;
      }
    }
  }
  return out;
}

/** 50% checker-dither ground shadow (palette ink) drawn only on empty pixels. */
function withShadow(frame, enabled, shape) {
  if (!enabled || !shape) return frame;
  const out = cloneImage(frame);
  const ink = OUTLINE_RGB;
  const { cx, cy, rx, ry } = shape;
  for (let y = Math.max(0, cy - ry); y <= Math.min(out.height - 1, cy + ry); y++) {
    for (let x = Math.max(0, cx - rx); x <= Math.min(out.width - 1, cx + rx); x++) {
      const dx = (x - cx) / rx;
      const dy = (y - cy) / ry;
      if (dx * dx + dy * dy > 1) continue;
      if (((x + y) & 1) !== 0) continue;
      const o = (y * out.width + x) * 4;
      if (out.data[o + 3] !== 0) continue;
      out.data[o] = ink.r; out.data[o + 1] = ink.g; out.data[o + 2] = ink.b; out.data[o + 3] = 255;
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Still preparation
// ---------------------------------------------------------------------------

/**
 * Trim a still and place it in an engine cell, anchored bottom-centre ("bottom", characters)
 * or centred with margins ("center", enemies). Bigger stills are box-downscaled and snapped
 * back to the palette; smaller stills keep 1:1 pixels.
 */
export function fitStillToCell(img, cellW, cellH, align, pal) {
  const b = bounds(img);
  if (!b) throw new Error('The source image has no visible pixels.');
  const trim = crop(img, b.minX, b.minY, b.w, b.h);
  const padX = align === 'bottom' ? 1 : 7;
  const maxW = cellW - padX * 2;
  const maxH = cellH - (align === 'bottom' ? 3 : 12);
  let work = trim;
  if (trim.width > maxW || trim.height > maxH) {
    const s = Math.min(maxW / trim.width, maxH / trim.height);
    const nw = Math.max(1, Math.floor(trim.width * s));
    const nh = Math.max(1, Math.floor(trim.height * s));
    work = paletteImage(mapToPalette(resizeBox(trim, nw, nh), pal.raw), pal);
  }
  const out = makeImage(cellW, cellH);
  const dx = Math.round((cellW - work.width) / 2);
  const dy = align === 'bottom' ? cellH - 2 - work.height : cellH - 4 - work.height;
  blit(out, work, dx, Math.max(0, dy));
  return paletteImage(out, pal);
}

// ---------------------------------------------------------------------------
// Humanoid rig (characters and NPCs)
// ---------------------------------------------------------------------------

/** Find the head, torso, arm and leg bands of a standing character still. */
export function analyzeHumanoid(cell, overrides = {}) {
  const b = bounds(cell);
  if (!b) throw new Error('The character still has no visible pixels.');
  const waistY = Math.min(b.maxY, Math.max(b.minY + 2, Math.round(overrides.waistY ?? b.minY + b.h * 0.66)));
  const headBottom = Math.min(waistY - 1, Math.max(b.minY, Math.round(overrides.headBottom ?? b.minY + b.h * 0.36)));
  let lMin = Infinity, lMax = -Infinity;
  for (let y = waistY; y <= b.maxY; y++) {
    for (let x = b.minX; x <= b.maxX; x++) {
      if (cell.data[(y * cell.width + x) * 4 + 3] === 0) continue;
      if (x < lMin) lMin = x;
      if (x > lMax) lMax = x;
    }
  }
  if (!Number.isFinite(lMin)) { lMin = b.minX; lMax = b.maxX; }
  const splitX = Math.min(lMax, Math.max(lMin, Math.round(overrides.splitX ?? (lMin + lMax) / 2)));
  const legH = b.maxY - waistY + 1;
  const footTopY = Math.min(b.maxY + 1, Math.max(waistY + 1, Math.round(overrides.footTopY ?? waistY + Math.max(1, legH * 0.5))));
  const torsoTop = Math.min(waistY, headBottom + 1);
  const torsoH = waistY - torsoTop + 1;
  const armW = Math.max(1, Math.min(Math.round(overrides.armW ?? b.w * 0.2) || 3, Math.floor(b.w / 2)));
  const handTopY = Math.min(waistY, Math.max(torsoTop + 1, Math.round(overrides.handTopY ?? torsoTop + torsoH * 0.5)));
  return { ...b, waistY, headBottom, torsoTop, splitX, footTopY, armW, handTopY };
}

/**
 * Render one humanoid frame by moving whole-pixel parts of `cell`.
 * Every offset only overlaps its neighbour (foot over shin, hand over arm, head over torso),
 * so no gaps open, and the neutral pose reproduces the still exactly.
 */
export function renderHumanoid(cell, rig, pose = {}) {
  const out = makeImage(cell.width, cell.height);
  const { minX, maxX, minY, maxY, headBottom, torsoTop, waistY, footTopY, splitX, armW, handTopY } = rig;
  const torsoDy = Math.round(pose.torsoDy ?? pose.bob ?? 0);
  const torsoDx = Math.round(pose.torsoDx ?? 0);
  const headDy = Math.max(Math.round(pose.headDy ?? torsoDy), torsoDy);
  const headDx = Math.round(pose.headDx ?? 0);
  const fl = pose.footL ?? { dx: 0, dy: 0 };
  const fr = pose.footR ?? { dx: 0, dy: 0 };
  const hl = pose.handL ?? { dx: 0, dy: 0 };
  const hr = pose.handR ?? { dx: 0, dy: 0 };

  // Legs: shins stay, feet slide and lift over them.
  const shinH = Math.max(0, footTopY - waistY);
  if (shinH > 0) {
    blit(out, crop(cell, minX, waistY, splitX - minX + 1, shinH), minX, waistY);
    blit(out, crop(cell, splitX + 1, waistY, maxX - splitX, shinH), splitX + 1, waistY);
  }
  const footH = maxY - footTopY + 1;
  if (footH > 0) {
    blit(out, crop(cell, minX, footTopY, splitX - minX + 1, footH), minX + Math.round(fl.dx), footTopY + Math.round(fl.dy));
    blit(out, crop(cell, splitX + 1, footTopY, maxX - splitX, footH), splitX + 1 + Math.round(fr.dx), footTopY + Math.round(fr.dy));
  }

  // Torso (middle columns only; the arm columns are drawn from their own crops).
  const midX = minX + armW;
  const midW = maxX - armW - midX + 1;
  const torsoH = waistY - torsoTop + 1;
  if (midW > 0 && torsoH > 0) blit(out, crop(cell, midX, torsoTop, midW, torsoH), midX + torsoDx, torsoTop + torsoDy);

  // Arms: upper arm with the torso, hand swings over it.
  const upperArmH = handTopY - torsoTop;
  const handH = waistY - handTopY + 1;
  const arms = [
    { x: minX, w: armW, hand: hl },
    { x: maxX - armW + 1, w: armW, hand: hr },
  ];
  for (const arm of arms) {
    if (upperArmH > 0) blit(out, crop(cell, arm.x, torsoTop, arm.w, upperArmH), arm.x + torsoDx, torsoTop + torsoDy);
    if (handH > 0) {
      blit(out, crop(cell, arm.x, handTopY, arm.w, handH), arm.x + torsoDx + Math.round(arm.hand.dx), handTopY + torsoDy + Math.round(arm.hand.dy));
    }
  }

  // Head band on top (full width): only moves down, so it overlaps the torso and never leaves a gap.
  blit(out, crop(cell, minX, minY, maxX - minX + 1, headBottom - minY + 1), minX + headDx, minY + headDy);
  return out;
}

/** Walk-cycle poses for a direction and frame count (4 or 8). Frame 0 is always the neutral pose. */
export function walkPoses(n, dir) {
  const side = dir === 'left' || dir === 'right';
  const f = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
  let fwdA, liftA, fwdB, liftB, bob;
  if (n === 4) {
    fwdA = [1, 0, -1, 0]; liftA = [0, 2, 0, 0];
    fwdB = [-1, 0, 1, 0]; liftB = [0, 0, 0, 2];
    bob = [0, 1, 0, 1];
  } else {
    fwdA = [0, 1, 2, 1, 0, -1, -1, -1]; liftA = [0, 1, 2, 1, 0, 0, 0, 0];
    fwdB = [0, -1, -1, -1, 0, 1, 2, 1]; liftB = [0, 0, 0, 0, 0, 1, 2, 1];
    bob = [0, 1, 0, 0, 0, 1, 0, 0];
  }
  const poses = [];
  for (let i = 0; i < n; i++) {
    const prevBob = bob[(i - 1 + n) % n];
    const headDy = i === 0 ? 0 : Math.max(bob[i], prevBob && bob[i] === 0 ? 1 : 0);
    let footL, footR, handL, handR;
    if (side) {
      footL = { dx: f * fwdA[i], dy: -liftA[i] };
      footR = { dx: f * fwdB[i], dy: -liftB[i] };
      handL = { dx: -f * Math.sign(fwdA[i]), dy: 0 };
      handR = { dx: -f * Math.sign(fwdB[i]), dy: 0 };
    } else {
      footL = { dx: liftA[i] > 0 ? -1 : 0, dy: -liftA[i] };
      footR = { dx: liftB[i] > 0 ? 1 : 0, dy: -liftB[i] };
      handL = { dx: liftB[i] > 0 ? -1 : 0, dy: liftB[i] > 0 ? -1 : 0 };
      handR = { dx: liftA[i] > 0 ? 1 : 0, dy: liftA[i] > 0 ? -1 : 0 };
    }
    poses.push({ bob: bob[i], torsoDy: bob[i], headDy, footL, footR, handL, handR });
  }
  return poses;
}

/** Idle breathing poses. 2 frames for NPC idle columns, 4 for previews. Frame 0 neutral. */
export function idlePoses(n = 2) {
  if (n <= 2) {
    return [
      { torsoDy: 0, headDy: 0 },
      { torsoDy: 1, headDy: 1, handL: { dx: 0, dy: 0 }, handR: { dx: 0, dy: 0 } },
    ];
  }
  const torso = [0, 1, 1, 0];
  const head = [0, 1, 1, 1];
  return torso.map((t, i) => ({ torsoDy: t, headDy: head[i] }));
}

/** Talk poses: head nods and hands gesture, hands raised over the arms. Frame 0 neutral. */
export function talkPoses(n = 4) {
  const base = [
    { torsoDy: 0, headDy: 0, handL: { dx: 0, dy: 0 }, handR: { dx: 0, dy: 0 } },
    { torsoDy: 0, headDy: 1, handL: { dx: 0, dy: 0 }, handR: { dx: 1, dy: -2 } },
    { torsoDy: 1, headDy: 1, handL: { dx: -1, dy: -1 }, handR: { dx: 1, dy: -1 } },
    { torsoDy: 0, headDy: 1, handL: { dx: -1, dy: -2 }, handR: { dx: 0, dy: 0 } },
  ];
  if (n === 4) return base;
  return Array.from({ length: n }, (_, i) => base[Math.floor((i * 4) / n) % 4]);
}

/**
 * Make a rough back view from a front-facing still: the face colours in the head band
 * are repainted with the dominant hair/hat colour. Used only when a single still is
 * turned into a 4-direction sheet. Returns null when the still does not look front-facing.
 */
export function deriveBackView(cell, rig, pal) {
  const { minX, maxX, minY, headBottom } = rig;
  const counts = new Map();
  let skin = 0, total = 0;
  for (let y = minY; y <= headBottom; y++) {
    for (let x = minX; x <= maxX; x++) {
      const o = (y * cell.width + x) * 4;
      if (cell.data[o + 3] === 0) continue;
      total++;
      const hex = '#' + [cell.data[o], cell.data[o + 1], cell.data[o + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
      if (SKIN_HEXES.has(hex)) skin++;
      if (y <= minY + Math.max(2, Math.floor((headBottom - minY) * 0.3))) counts.set(hex, (counts.get(hex) || 0) + 1);
    }
  }
  if (total === 0 || skin / total < 0.08) return null;
  let hairHex = null, hairCount = 0;
  for (const [hex, count] of counts) {
    if (SKIN_HEXES.has(hex)) continue;
    if (count > hairCount) { hairCount = count; hairHex = hex; }
  }
  if (!hairHex) return null;
  const hair = pal.entries.find((e) => e.hex === hairHex);
  if (!hair) return null;
  const out = cloneImage(cell);
  const ink = OUTLINE_RGB;
  // Face area: the inner 80% of the head band, below the top hair rows, down to the chin.
  const faceTop = minY + Math.round((headBottom - minY) * 0.25);
  const inset = Math.max(1, Math.round((maxX - minX) * 0.18));
  for (let y = faceTop; y <= headBottom; y++) {
    for (let x = minX + inset; x <= maxX - inset; x++) {
      const o = (y * cell.width + x) * 4;
      if (out.data[o + 3] === 0) continue;
      const hex = '#' + [out.data[o], out.data[o + 1], out.data[o + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
      const isInk = out.data[o] === ink.r && out.data[o + 1] === ink.g && out.data[o + 2] === ink.b;
      if (SKIN_HEXES.has(hex) || (!isInk && lum(out.data[o], out.data[o + 1], out.data[o + 2]) < lum(hair.r, hair.g, hair.b) - 10)) {
        out.data[o] = hair.r; out.data[o + 1] = hair.g; out.data[o + 2] = hair.b;
      }
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Creature poses (enemies)
// ---------------------------------------------------------------------------

function stepFor(h) {
  return Math.max(1, Math.min(3, Math.round(h * 0.035)));
}

/** Interpolate key poses { t, dx, dy, dw, dh, lean } at n evenly spaced points (t = i/n). */
function sampleKeys(n, keys) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const t = i / n;
    let a = keys[0], b = keys[keys.length - 1];
    for (let k = 0; k < keys.length - 1; k++) {
      if (t >= keys[k].t && t <= keys[k + 1].t) { a = keys[k]; b = keys[k + 1]; break; }
    }
    const span = b.t - a.t || 1;
    const u = Math.max(0, Math.min(1, (t - a.t) / span));
    const mix = (prop) => Math.round((a[prop] ?? 0) + ((b[prop] ?? 0) - (a[prop] ?? 0)) * u);
    out.push({ dx: mix('dx'), dy: mix('dy'), dw: mix('dw'), dh: mix('dh'), lean: mix('lean') });
  }
  return out;
}

function enemyIdlePoses(n, size) {
  const s = stepFor(size.b.h);
  const keys = [
    { t: 0, dw: 0, dh: 0 },
    { t: 0.25, dw: s, dh: -s },
    { t: 0.5, dw: 0, dh: 0 },
    { t: 0.75, dw: -s, dh: s },
    { t: 1, dw: 0, dh: 0 },
  ];
  return sampleKeys(n, keys);
}

function enemyMovePoses(n, size, f) {
  const s = stepFor(size.b.h);
  const hop = Math.max(3, Math.min(7, Math.round(size.b.h * 0.09)));
  const keys = [
    { t: 0, dw: s, dh: -s },
    { t: 0.2, dy: -Math.round(hop * 0.6), dw: -s, dh: s, lean: f },
    { t: 0.45, dy: -hop, dw: 0, dh: 0, lean: f },
    { t: 0.7, dy: -Math.round(hop * 0.5), dw: -s, dh: s, lean: f },
    { t: 0.85, dy: 0, dw: s, dh: -s },
    { t: 1, dw: s, dh: -s },
  ];
  return sampleKeys(n, keys);
}

function enemyAttackPoses(n, size, f) {
  const s = stepFor(size.b.h);
  const lunge = Math.max(3, Math.min(8, Math.round(Math.min(size.b.w, size.b.h) * 0.13)));
  const keys = [
    { t: 0, dx: -f, dw: s, dh: -s },
    { t: 0.25, dx: f * Math.round(lunge * 0.66), dw: 3, dh: -1, dy: -1, lean: f * 2 },
    { t: 0.5, dx: f * lunge, dw: 2, dh: 0, dy: 0, lean: f * 1 },
    { t: 0.75, dx: f * 1, dw: -s, dh: s, lean: 0 },
    { t: 1, dx: -f, dw: s, dh: -s },
  ];
  return sampleKeys(n, keys);
}

function renderEnemyPose(cell, pose) {
  let img = resampleAnchored(cell, Math.round(pose.dw || 0), Math.round(pose.dh || 0));
  if (pose.lean) img = shearRows(img, pose.lean);
  let dx = Math.round(pose.dx || 0);
  const dy = Math.round(pose.dy || 0);
  // Keep the moved sprite inside the cell (lunges use the empty margin around the still).
  const fb = bounds(img);
  if (fb && dx !== 0) dx = Math.max(-fb.minX, Math.min(cell.width - 1 - fb.maxX, dx));
  return dx || dy ? translateImage(img, dx, dy) : img;
}

function shadowInfo(b, width) {
  return { cx: Math.round(b.minX + b.w / 2), cy: b.maxY, rx: Math.max(3, Math.round(b.w * 0.42)), ry: Math.max(2, Math.round(b.w * 0.13)) };
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

const CLIP_FPS = DEFAULT_ANIM_FPS;

function clip(id, label, row, images, colIndexes, fps, loop) {
  return { id, label, row, images, colIndexes, fps, loop };
}

function makeSheet(cols, rows, cw, ch, place) {
  const sheet = makeImage(cols * cw, rows * ch);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const img = place(c, r);
      if (!img) continue;
      blit(sheet, img, c * cw, r * ch);
    }
  }
  return sheet;
}

/**
 * Build all frames, sheets and metadata for one animation job. Pure: no files written.
 *
 * @param {object} opts
 * @param {object} opts.image  decoded RGBA still or sheet ({width, height, data})
 * @param {'character'|'npc'|'enemy'} opts.kind
 * @param {number} [opts.frames] 4 or 8 (character/npc walk), 4, 6 or 8 (enemy)
 * @param {{cols:number, rows:number}|null} [opts.sheet] grid of the source sheet, if it is one
 * @param {'down'|'left'|'right'|'up'} [opts.facing] direction the single still faces
 * @param {boolean} [opts.shadow] draw the dither ground shadow
 * @param {string} [opts.name]
 * @param {string} opts.palettePath
 */
export function buildAnimation(opts) {
  const kind = opts.kind;
  if (!['character', 'npc', 'enemy'].includes(kind)) {
    throw new Error(`Unknown animation kind "${kind}". Use character, npc or enemy.`);
  }
  const frames = Number(opts.frames ?? 4);
  if (kind === 'enemy') {
    if (![4, 6, 8].includes(frames)) throw new Error('Enemy animations need 4, 6 or 8 frames per row.');
  } else if (![4, 8].includes(frames)) {
    throw new Error('Character and NPC walk cycles need 4 or 8 frames.');
  }
  const pal = createPalette(opts.palettePath);
  const shadow = opts.shadow === true;
  const name = sanitizeName(opts.name || 'anim');
  const source = paletteImage(opts.image, pal);
  if (!bounds(source)) throw new Error('The source image has no visible pixels.');
  const anyClipFps = (base) => CLIP_FPS[base] ?? 8;

  if (kind === 'enemy') return buildEnemy({ ...opts, pal, shadow, name, frames, source, anyClipFps });
  return buildHumanoid({ ...opts, pal, shadow, name, frames, source, anyClipFps });
}

function buildHumanoid(o) {
  const { pal, shadow, name, frames, source, kind, anyClipFps } = o;
  const sheetInfo = o.sheet && o.sheet.cols >= 1 && o.sheet.rows >= 1 ? o.sheet : null;
  const derived = [];
  let neutrals; // per direction: { image, label }
  if (sheetInfo) {
    const { cols, rows } = sheetInfo;
    if (rows !== 4) throw new Error(`A character sheet needs 4 rows (down, left, right, up); got ${rows}.`);
    if (source.width % cols !== 0 || source.height % rows !== 0) {
      throw new Error(`The ${source.width}x${source.height} sheet does not divide into ${cols}x${rows} cells.`);
    }
    const cw = source.width / cols, ch = source.height / rows;
    if (cw !== CHAR_CELL_W || ch !== CHAR_CELL_H) {
      throw new Error(`Character walk sheets need ${CHAR_CELL_W}x${CHAR_CELL_H} cells; got ${cw}x${ch}.`);
    }
    neutrals = DIRS.map((dir, r) => ({ dir, image: paletteImage(crop(source, 0, r * ch, cw, ch), pal), source: 'sheet column 0' }));
  } else {
    const cell = fitStillToCell(source, CHAR_CELL_W, CHAR_CELL_H, 'bottom', pal);
    const facing = DIRS.includes(o.facing) ? o.facing : 'down';
    const frontRig = analyzeHumanoid(cell, o.rig || {});
    const back = deriveBackView(cell, frontRig, pal);
    neutrals = DIRS.map((dir) => {
      if (dir === facing) return { dir, image: cell, source: 'still' };
      if (dir === 'left' || dir === 'right') {
        if (facing === 'left' || facing === 'right') {
          return dir === facing
            ? { dir, image: cell, source: 'still' }
            : { dir, image: mirrorH(cell), source: 'mirror of the still' };
        }
        // Front-facing still: the two side rows are the same front walk (left is mirrored).
        derived.push(`${dir} (from front view)`);
        return { dir, image: dir === 'left' ? mirrorH(cell) : cell, source: dir === 'left' ? 'mirror of the still' : 'still' };
      }
      // up (opposite of a front still, or down under a back still)
      if (facing === 'down' && dir === 'up') {
        if (back) { derived.push('up (recoloured back view)'); return { dir, image: back, source: 'back view from the still' }; }
        derived.push('up (front view, no back view found)');
        return { dir, image: cell, source: 'still' };
      }
      if (facing === 'up' && dir === 'down') {
        derived.push('down (same as the back view)');
        return { dir, image: cell, source: 'still' };
      }
      derived.push(`${dir} (mirror)`);
      return { dir, image: dir === 'left' ? mirrorH(cell) : cell, source: 'mirror of the still' };
    });
  }

  const walkN = frames;
  const idleN = kind === 'npc' ? 2 : 0;
  const talkN = kind === 'npc' ? 4 : 0;
  const columns = walkN + idleN + talkN;
  const clips = [];
  const rowImages = DIRS.map(() => new Map());

  DIRS.forEach((dir, row) => {
    const still = neutrals[row].image;
    const rig = analyzeHumanoid(still, o.rig || {});
    const groundShadow = shadowInfo(rig, rig.w);
    const walkImgs = walkPoses(walkN, dir).map((pose) => withShadow(renderHumanoid(still, rig, pose), shadow, groundShadow));
    clips.push(clip(`walk-${dir}`, `Walk · ${dir}`, row, walkImgs, walkImgs.map((_, i) => i), anyClipFps('walk'), true));
    if (kind === 'npc') {
      const idleImgs = idlePoses(idleN).map((pose) => withShadow(renderHumanoid(still, rig, pose), shadow, groundShadow));
      const talkImgs = talkPoses(talkN).map((pose) => withShadow(renderHumanoid(still, rig, pose), shadow, groundShadow));
      clips.push(clip(`idle-${dir}`, `Idle · ${dir}`, row, idleImgs, idleImgs.map((_, i) => walkN + i), anyClipFps('idle'), true));
      clips.push(clip(`talk-${dir}`, `Talk · ${dir}`, row, talkImgs, talkImgs.map((_, i) => walkN + idleN + i), anyClipFps('talk'), true));
    }
  });

  const sheetImage = makeSheet(columns, 4, CHAR_CELL_W, CHAR_CELL_H, (col, row) => {
    for (const c of clips) {
      if (c.row !== row) continue;
      const idx = c.colIndexes.indexOf(col);
      if (idx >= 0) return c.images[idx];
    }
    return null;
  });

  const manifest = kind === 'npc'
    ? {
        kind: 'sprite',
        frameWidth: CHAR_CELL_W,
        frameHeight: CHAR_CELL_H,
        columns,
        rows: 4,
        frameCount: columns * 4,
        rowOrder: DIRS,
        animFrames: Array.from({ length: walkN }, (_, i) => i),
        idleColumns: Array.from({ length: idleN }, (_, i) => walkN + i),
        talkColumns: Array.from({ length: talkN }, (_, i) => walkN + idleN + i),
        anchor: { x: 0.5, y: 1 },
      }
    : {
        kind: 'sprite',
        frameWidth: CHAR_CELL_W,
        frameHeight: CHAR_CELL_H,
        columns,
        rows: 4,
        frameCount: columns * 4,
        rowOrder: DIRS,
        anchor: { x: 0.5, y: 1 },
      };

  return {
    name,
    kind,
    shadow,
    framesPerRow: frames,
    cellWidth: CHAR_CELL_W,
    cellHeight: CHAR_CELL_H,
    columns,
    rows: 4,
    rowOrder: DIRS,
    sheetImage,
    sheets: [{ key: 'sheet', file: `${name}.png`, image: sheetImage, label: kind === 'npc' ? 'NPC sheet (walk + idle + talk)' : 'Walk sheet' }],
    clips,
    manifest,
    manifestKey: kind === 'npc' ? 'sprite.<key> (NPC with idle and talk columns)' : 'sprite.<key>',
    derived,
    fpsByClip: { walk: anyClipFps('walk'), idle: anyClipFps('idle'), talk: anyClipFps('talk') },
    defaultPreviewClip: 'walk-down',
  };
}

function buildEnemy(o) {
  const { pal, shadow, name, frames: n, source, anyClipFps } = o;
  const sheetInfo = o.sheet && o.sheet.cols >= 1 && o.sheet.rows >= 1 ? o.sheet : null;
  let cell;
  if (sheetInfo) {
    const { cols, rows } = sheetInfo;
    if (source.width % cols !== 0 || source.height % rows !== 0) {
      throw new Error(`The ${source.width}x${source.height} sheet does not divide into ${cols}x${rows} cells.`);
    }
    const cw = source.width / cols, ch = source.height / rows;
    if (cw !== ENEMY_CELL || ch !== ENEMY_CELL) {
      throw new Error(`Enemy sheets need ${ENEMY_CELL}x${ENEMY_CELL} cells; got ${cw}x${ch}.`);
    }
    cell = paletteImage(crop(source, 0, 0, cw, ch), pal);
  } else {
    cell = fitStillToCell(source, ENEMY_CELL, ENEMY_CELL, 'center', pal);
  }
  const b = bounds(cell);
  if (!b) throw new Error('The enemy still has no visible pixels.');
  const facing = o.facing === 'right' ? 'right' : 'left';
  const f = facing === 'right' ? 1 : -1;
  const s = stepFor(b.h);
  const ground = shadowInfo(b, b.w);
  const paint = (pose) => withShadow(renderEnemyPose(cell, pose), shadow, ground);

  const idle = enemyIdlePoses(n, { b }).map((p) => paint(p));
  const move = enemyMovePoses(n, { b }, f).map((p) => paint(p));
  const attack = enemyAttackPoses(n, { b }, f).map((p) => paint(p));

  // Hurt frames: flash on contact, recoil, then settle toward neutral.
  const h = Math.floor(n / 2);
  const d = n - h;
  const fbp = bounds(cell);
  const marginLeft = fbp.minX, marginRight = ENEMY_CELL - 1 - fbp.maxX;
  const knock = (px) => Math.max(-marginRight, Math.min(marginLeft, Math.round(-f * px)));
  const hurt = [];
  for (let i = 0; i < h; i++) {
    if (i === 0) {
      hurt.push(withShadow(translateImage(flashImage(cell, pal), knock(1), 0), shadow, ground));
    } else {
      const t = (i - 1) / Math.max(1, h - 1); // 0 at recoil, 1 at neutral
      const pose = {
        dx: knock(2 * (1 - t) + 0.4),
        dw: Math.round(s * (1 - t)),
        dh: -Math.round(s * (1 - t)),
      };
      hurt.push(paint(pose));
    }
  }
  // Death frames: collapse (squash + darken), then dither dissolve.
  const collapsePose = { dw: Math.round(b.w * 0.18), dh: -Math.round(b.h * 0.45) };
  const collapsed = renderEnemyPose(cell, collapsePose);
  const death = [];
  for (let j = 0; j < d; j++) {
    const u = d === 1 ? 1 : j / (d - 1);
    let img = darkenImage(collapsed, 0.25 + 0.45 * u, pal);
    if (j > 0) img = dissolveImage(img, 0.3 + 0.25 * u + (j === d - 1 ? 0.1 : 0), pal);
    death.push(withShadow(img, shadow, ground));
  }

  const cols = n;
  const rowImgs = [idle, move, attack, [...hurt, ...death]];
  const sheet4 = makeSheet(cols, 4, ENEMY_CELL, ENEMY_CELL, (c, r) => rowImgs[r][c] ?? null);
  const sheet2 = makeSheet(cols, 2, ENEMY_CELL, ENEMY_CELL, (c, r) => (r === 0 ? idle[c] : attack[c]) ?? null);

  const allCells = (rows) => {
    const list = [];
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) list.push({ col: c, row: r });
    return list;
  };
  const idx = (row, i) => row * cols + i;

  const clips = [
    clip('idle', 'Idle', 0, idle, idle.map((_, i) => idx(0, i)), anyClipFps('idle'), true),
    clip('move', 'Move (hop)', 1, move, move.map((_, i) => idx(1, i)), anyClipFps('move'), true),
    clip('attack', 'Attack', 2, attack, attack.map((_, i) => idx(2, i)), anyClipFps('attack'), false),
    clip('hurt', 'Hurt', 3, hurt, hurt.map((_, i) => idx(3, i)), anyClipFps('hurt'), false),
    clip('death', 'Death', 3, death, death.map((_, i) => idx(3, h + i)), anyClipFps('death'), false),
  ];

  const manifest4 = {
    kind: 'enemy',
    frameWidth: ENEMY_CELL,
    frameHeight: ENEMY_CELL,
    columns: cols,
    rows: 4,
    frameCount: cols * 4,
    frames: allCells(4),
    idleFrames: idle.map((_, i) => idx(0, i)),
    moveFrames: move.map((_, i) => idx(1, i)),
    attackFrames: attack.map((_, i) => idx(2, i)),
    hurtFrames: hurt.map((_, i) => idx(3, i)),
    deathFrames: death.map((_, i) => idx(3, h + i)),
    anchor: { x: 0.5, y: 0.5 },
  };
  const manifest2 = {
    kind: 'enemy',
    frameWidth: ENEMY_CELL,
    frameHeight: ENEMY_CELL,
    columns: cols,
    rows: 2,
    frameCount: cols * 2,
    frames: allCells(2),
    idleFrames: idle.map((_, i) => i),
    attackFrames: attack.map((_, i) => cols + i),
    anchor: { x: 0.5, y: 0.5 },
  };

  return {
    name,
    kind: 'enemy',
    shadow,
    framesPerRow: n,
    cellWidth: ENEMY_CELL,
    cellHeight: ENEMY_CELL,
    columns: cols,
    rows: 4,
    rowOrder: null,
    facing,
    sheetImage: sheet4,
    sheets: [
      { key: 'actions', file: `${name}-actions.png`, image: sheet4, label: 'Full action sheet, 4 rows (Navi layout)' },
      { key: 'battle', file: `${name}-battle.png`, image: sheet2, label: 'Engine battle sheet, 2 rows (idle + attack)' },
    ],
    clips,
    manifest: manifest4,
    manifests: { actions: manifest4, battle: manifest2 },
    manifestKey: 'enemy.<key>',
    derived: [],
    fpsByClip: { idle: anyClipFps('idle'), move: anyClipFps('move'), attack: anyClipFps('attack'), hurt: anyClipFps('hurt'), death: anyClipFps('death') },
    defaultPreviewClip: 'idle',
  };
}

// ---------------------------------------------------------------------------
// Files
// ---------------------------------------------------------------------------

/** Find the clip for a preview: by id, or the kind's default. */
export function pickPreviewClip(result, clipId) {
  if (clipId) {
    const found = result.clips.find((c) => c.id === clipId);
    if (!found) throw new Error(`Unknown clip "${clipId}". Use one of: ${result.clips.map((c) => c.id).join(', ')}.`);
    return found;
  }
  return result.clips.find((c) => c.id === result.defaultPreviewClip) || result.clips[0];
}

/**
 * Write the exporter folder for a built animation:
 *   <outDir>/anim/<name>/<sheet files>, frames/, preview.gif, preview.apng, contact-sheet.png, anim.json
 * Returns a summary with absolute paths (the caller turns them into URLs).
 */
export function writeAnimationFiles(result, { outDir, palettePath, fps = null, previewClip = null, sourceInfo = null }) {
  const pal = createPalette(palettePath);
  const dir = path.join(outDir, 'anim', result.name);
  const framesDir = path.join(dir, 'frames');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });

  const written = { dir, sheets: [], frames: [], preview: null, contactSheet: null, json: null };

  for (const sheet of result.sheets) {
    const file = path.join(dir, sheet.file);
    fs.writeFileSync(file, encodePng(sheet.image.width, sheet.image.height, sheet.image.data));
    written.sheets.push({ key: sheet.key, file, label: sheet.label, width: sheet.image.width, height: sheet.image.height });
  }

  const preview = pickPreviewClip(result, previewClip);
  const previewFps = fps ?? preview.fps;
  const delayMs = 1000 / previewFps;

  const clipsOut = [];
  for (const c of result.clips) {
    const framePaths = [];
    c.images.forEach((img, i) => {
      const file = path.join(framesDir, `${c.id}-${i}.png`);
      fs.writeFileSync(file, encodePng(img.width, img.height, img.data));
      framePaths.push(file);
    });
    clipsOut.push({
      id: c.id,
      label: c.label,
      row: c.row,
      fps: fps ?? c.fps,
      loop: c.loop,
      frames: framePaths,
      frameIndexes: c.colIndexes,
    });
    written.frames.push(...framePaths);
  }

  // Animated previews of the chosen clip (APNG keeps exact ms; GIF rounds to 1/100 s, min 20 ms).
  const gifPath = path.join(dir, 'preview.gif');
  const apngPath = path.join(dir, 'preview.apng');
  fs.writeFileSync(apngPath, encodeApng(preview.images, { delayMs }));
  try {
    fs.writeFileSync(gifPath, encodeGif(preview.images, { colors: pal.colors, delayMs }));
  } catch (err) {
    written.gifError = err.message;
  }
  written.preview = { clip: preview.id, label: preview.label, fps: previewFps, delayMs, gif: gifPath, apng: apngPath, frameCount: preview.images.length };

  // Contact sheet of the preview clip (nearest-neighbour, dark ink background, labels).
  const contactImg = makeContactSheet(
    preview.images.map((img, i) => ({ name: `${preview.id} ${i + 1}`, image: img })),
    { cellSize: 128, maxCols: Math.min(preview.images.length, 6) },
  );
  written.contactSheet = path.join(dir, 'contact-sheet.png');
  fs.writeFileSync(written.contactSheet, encodePng(contactImg.width, contactImg.height, contactImg.data));

  const sheetInfo = {
    file: written.sheets[0].file.split(path.sep).pop(),
    width: result.sheets[0].image.width,
    height: result.sheets[0].image.height,
    cellWidth: result.cellWidth,
    cellHeight: result.cellHeight,
    columns: result.columns,
    rows: result.rows,
    ...(result.rowOrder ? { rowOrder: result.rowOrder } : {}),
    extraSheets: written.sheets.slice(1).map((s) => ({ key: s.key, file: s.file.split(path.sep).pop(), width: s.width, height: s.height, label: s.label })),
  };
  const meta = {
    name: result.name,
    kind: result.kind,
    tool: 'Sprite Studio animator (tools/sprite-gen)',
    framesPerRow: result.framesPerRow,
    shadow: result.shadow === true,
    source: sourceInfo,
    sheet: sheetInfo,
    manifests: result.manifests || { sheet: result.manifest },
    manifestKey: result.manifestKey,
    rowOrder: result.rowOrder,
    clips: clipsOut.map((c) => ({
      id: c.id,
      label: c.label,
      row: c.row,
      fps: c.fps,
      loop: c.loop,
      frames: c.frameIndexes,
      frameFiles: c.frames.map((f) => `frames/${f.split(path.sep).pop()}`),
    })),
    preview: {
      clip: preview.id,
      fps: previewFps,
      gif: 'preview.gif',
      apng: 'preview.apng',
      contactSheet: 'contact-sheet.png',
    },
    derived: result.derived,
    palette: { coloursUsed: colorsUsed(result.sheetImage).length, onlyPaletteColours: colorsUsed(result.sheetImage).filter((hex) => !pal.hexSet.has(hex)) },
    outline: '#0f1031',
  };
  delete meta.shadow;
  written.json = path.join(dir, 'anim.json');
  fs.writeFileSync(written.json, JSON.stringify(meta, null, 2) + '\n');
  return { ...written, clips: clipsOut, previewClip: preview, paletteColours: meta.palette };
}

/** Engine sprite sources for the Studio picker: walk sheets, animated enemies and the enemy sheet. */
export function listEngineSprites({ manifestPath, assetsDir }) {
  const out = [];
  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  } catch {
    return out;
  }
  const pngSize = (file) => {
    try {
      const fd = fs.openSync(file, 'r');
      const buf = Buffer.alloc(24);
      fs.readSync(fd, buf, 0, 24, 0);
      fs.closeSync(fd);
      return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
    } catch {
      return null;
    }
  };
  for (const [id, def] of Object.entries(manifest.assets || {})) {
    if (!def || typeof def.path !== 'string' || !def.path.startsWith('/assets/sprites/')) continue;
    const isSprite = def.kind === 'sprite' && def.columns >= 2 && def.rows === 4;
    const isEnemy = def.kind === 'enemy' && def.columns >= 1;
    const isDemo = id === 'image.enemies-demo';
    if (!isSprite && !isEnemy && !isDemo) continue;
    const file = path.join(assetsDir, ...def.path.replace(/^\/assets\//, '').split('/'));
    const size = pngSize(file);
    if (!size) continue;
    out.push({
      id,
      key: def.key || id.replace(/^[^.]+\./, ''),
      label: def.label || def.key || id,
      path: def.path,
      file,
      width: size.width,
      height: size.height,
      kind: def.kind,
      columns: def.columns || 1,
      rows: def.rows || 1,
      frameWidth: def.frameWidth || def.cell || 0,
      frameHeight: def.frameHeight || def.cell || 0,
    });
  }
  return out;
}
