#!/usr/bin/env node
/**
 * Draws the Sprite Studio icon in code (no Workers AI, no image libraries).
 * A slate-green sprite slime on a dark tile, drawn on a 32x32 grid and scaled
 * 8x with nearest-neighbour to 256x256, then written to tools/sprite-gen/icon.png.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng, hexToRgb } from './lib/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const GRID = 32;
const SCALE = 8;

const PALETTE = {
  clear: '#00000000',
  ink: '#0f1031',     // Abyss Ink
  indigo: '#231d4b',  // Deep Indigo
  slate: '#313758',   // Slate Blue
  steel: '#49546a',   // Steel Blue-Grey
  green: '#4b6d2e',   // Leaf Green
  olive: '#787a4d',   // Moss Olive
  pine: '#36572e',    // Pine Green
  cream: '#f4cc98',   // Warm Cream
  white: '#fdf6fa',   // Moon White
  pink: '#e5619b',    // Rose Pink
};

function parse(color) {
  if (color.length === 9) {
    const rgb = hexToRgb('#' + color.slice(1, 7));
    return [rgb.r, rgb.g, rgb.b, parseInt(color.slice(7, 9), 16)];
  }
  const rgb = hexToRgb(color);
  return [rgb.r, rgb.g, rgb.b, 255];
}

const grid = new Uint8Array(GRID * GRID * 4);
const colors = Object.fromEntries(Object.entries(PALETTE).map(([k, v]) => [k, parse(v)]));

function set(x, y, key) {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return;
  const c = colors[key];
  const o = (y * GRID + x) * 4;
  grid[o] = c[0]; grid[o + 1] = c[1]; grid[o + 2] = c[2]; grid[o + 3] = c[3];
}

function getKey(x, y) {
  if (x < 0 || y < 0 || x >= GRID || y >= GRID) return 'clear';
  const o = (y * GRID + x) * 4;
  if (grid[o + 3] === 0) return 'clear';
  for (const [k, c] of Object.entries(colors)) {
    if (c[3] === 255 && grid[o] === c[0] && grid[o + 1] === c[1] && grid[o + 2] === c[2]) return k;
  }
  return 'other';
}

/** Fill a rounded rectangle [x0, x1) x [y0, y1) with corner radius r (pixel centres). */
function roundedRect(x0, y0, x1, y1, r, key) {
  const innerX0 = x0 + r, innerX1 = x1 - r;
  const innerY0 = y0 + r, innerY1 = y1 - r;
  for (let y = Math.floor(y0); y < Math.ceil(y1); y++) {
    for (let x = Math.floor(x0); x < Math.ceil(x1); x++) {
      const px = x + 0.5, py = y + 0.5;
      if (px < x0 || px > x1 || py < y0 || py > y1) continue;
      const cx = Math.min(Math.max(px, innerX0), innerX1);
      const cy = Math.min(Math.max(py, innerY0), innerY1);
      const dx = px - cx, dy = py - cy;
      if (dx * dx + dy * dy <= r * r) set(x, y, key);
    }
  }
}

function ellipse(cx, cy, rx, ry, key, filter = null) {
  for (let y = 0; y < GRID; y++) {
    for (let x = 0; x < GRID; x++) {
      const px = x + 0.5, py = y + 0.5;
      const nx = (px - cx) / rx, ny = (py - cy) / ry;
      if (nx * nx + ny * ny > 1) continue;
      if (filter && !filter(x, y, nx, ny)) continue;
      set(x, y, key);
    }
  }
}

// 1. Dark tile with a slate bevel and Deep Indigo face.
roundedRect(0, 0, 32, 32, 6, 'ink');
roundedRect(2, 2, 30, 30, 5, 'slate');
roundedRect(3, 3, 29, 29, 4, 'indigo');
// Slate bevel light on the top-left, dark on the bottom-right.
for (let i = 6; i <= 25; i++) {
  if (getKey(i, 2) === 'slate') set(i, 2, 'steel');
  if (getKey(2, i) === 'slate') set(2, i, 'steel');
  if (getKey(i, 29) === 'slate') set(i, 29, 'ink');
  if (getKey(29, i) === 'slate') set(29, i, 'ink');
}
// Small corner studs, like tile rivets.
for (const [sx, sy] of [[6, 6], [25, 6], [6, 25], [25, 25]]) {
  set(sx, sy, 'slate');
  set(sx + (sx < 16 ? 1 : -1), sy, 'steel');
  set(sx, sy + (sy < 16 ? 1 : -1), 'steel');
}

// 2. Ground shadow under the slime.
ellipse(16, 26.6, 8.6, 1.3, 'ink');

// 3. Slime body: a rounded blob with a flat bottom.
const bodyMask = new Uint8Array(GRID * GRID);

function insideBody(x, y) {
  const px = x + 0.5, py = y + 0.5;
  if (py > 26) return false; // flat bottom on row 25
  const nx = (px - 16) / 9.2;
  const ny = (py - 19) / 7.8;
  return nx * nx + ny * ny <= 1;
}

for (let y = 0; y < GRID; y++) {
  for (let x = 0; x < GRID; x++) {
    if (!insideBody(x, y)) continue;
    bodyMask[y * GRID + x] = 1;
    const px = x + 0.5, py = y + 0.5;
    const nx = (px - 16) / 9.2;
    const ny = (py - 19) / 7.8;
    let key = 'green';
    // Shadow on the bottom-right.
    if (nx * 0.6 + ny * 0.8 > 0.42) key = 'pine';
    // Top-left highlight ellipse.
    const hx = (px - 12) / 3.2, hy = (py - 15) / 2.3;
    if (key === 'green' && hx * hx + hy * hy <= 1) key = 'olive';
    set(x, y, key);
  }
}

// 4. One-pixel Abyss Ink outline around the slime silhouette.
for (let y = 0; y < GRID; y++) {
  for (let x = 0; x < GRID; x++) {
    if (bodyMask[y * GRID + x]) continue;
    const near =
      (x > 0 && bodyMask[y * GRID + x - 1]) ||
      (x < GRID - 1 && bodyMask[y * GRID + x + 1]) ||
      (y > 0 && bodyMask[(y - 1) * GRID + x]) ||
      (y < GRID - 1 && bodyMask[(y + 1) * GRID + x]);
    if (near) set(x, y, 'ink');
  }
}

// 5. Highlight glint on the top-left of the body.
set(11, 14, 'white');
set(12, 14, 'cream');
set(11, 15, 'cream');

// 6. Face: two dark eyes with a white glint, Rose Pink cheeks, small smile.
for (const eyeX of [12, 19]) {
  for (let y = 17; y <= 19; y++) {
    set(eyeX, y, 'ink');
    set(eyeX + 1, y, 'ink');
  }
  set(eyeX, 17, 'white');
}
set(9, 21, 'pink');
set(22, 21, 'pink');
set(15, 22, 'ink');
set(16, 22, 'ink');
set(14, 21, 'ink');
set(17, 21, 'ink');

// 7. Scale 8x with nearest-neighbour into a 256x256 RGBA buffer.
const size = GRID * SCALE;
const out = new Uint8Array(size * size * 4);
for (let y = 0; y < size; y++) {
  for (let x = 0; x < size; x++) {
    const gx = Math.floor(x / SCALE);
    const gy = Math.floor(y / SCALE);
    const s = (gy * GRID + gx) * 4;
    const d = (y * size + x) * 4;
    out[d] = grid[s]; out[d + 1] = grid[s + 1]; out[d + 2] = grid[s + 2]; out[d + 3] = grid[s + 3];
  }
}

const outPath = path.join(HERE, 'icon.png');
fs.writeFileSync(outPath, encodePng(size, size, out));
console.log(`Wrote ${outPath} (${size}x${size})`);
