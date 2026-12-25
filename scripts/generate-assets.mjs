#!/usr/bin/env node
/**
 * Draws every Stage 1 asset from code. No downloads, no third-party art.
 * Output: public/assets/... and data/manifest.json
 *
 * Run: npm run assets
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const ASSETS = path.join(ROOT, 'public', 'assets');
const DATA = path.join(ROOT, 'data');

// ---------------------------------------------------------------------------
// Tiny raster + PNG encoder
// ---------------------------------------------------------------------------
const colorCache = new Map();
function parseColor(c) {
  if (Array.isArray(c)) return c;
  let v = colorCache.get(c);
  if (v) return v;
  const h = c.replace('#', '');
  v = [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), h.length >= 8 ? parseInt(h.slice(6, 8), 16) : 255];
  colorCache.set(c, v);
  return v;
}

class Raster {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.d = new Uint8Array(w * h * 4);
  }
  set(x, y, c, alphaMul = 1) {
    x = Math.floor(x);
    y = Math.floor(y);
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const [r, g, b, a] = parseColor(c);
    const i = (y * this.w + x) * 4;
    const sa = (a / 255) * alphaMul;
    if (sa >= 0.999) {
      this.d[i] = r; this.d[i + 1] = g; this.d[i + 2] = b; this.d[i + 3] = 255;
    } else {
      const da = this.d[i + 3] / 255;
      const oa = sa + da * (1 - sa);
      if (oa <= 0) return;
      this.d[i] = Math.round((r * sa + this.d[i] * da * (1 - sa)) / oa);
      this.d[i + 1] = Math.round((g * sa + this.d[i + 1] * da * (1 - sa)) / oa);
      this.d[i + 2] = Math.round((b * sa + this.d[i + 2] * da * (1 - sa)) / oa);
      this.d[i + 3] = Math.round(oa * 255);
    }
  }
  rect(x, y, w, h, c, alphaMul = 1) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, c, alphaMul);
  }
  ellipse(cx, cy, rx, ry, c, alphaMul = 1) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, c, alphaMul);
      }
    }
  }
  poly(points, c, alphaMul = 1) {
    const ys = points.map((p) => p[1]);
    const y0 = Math.floor(Math.min(...ys));
    const y1 = Math.ceil(Math.max(...ys));
    for (let y = y0; y <= y1; y++) {
      const xs = [];
      for (let i = 0; i < points.length; i++) {
        const a = points[i], b = points[(i + 1) % points.length];
        const py = y + 0.5;
        if ((a[1] <= py && b[1] > py) || (b[1] <= py && a[1] > py)) {
          const t = (py - a[1]) / (b[1] - a[1]);
          xs.push(a[0] + t * (b[0] - a[0]));
        }
      }
      xs.sort((m, n) => m - n);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        for (let x = Math.ceil(xs[k] - 0.5); x <= Math.floor(xs[k + 1] - 0.5); x++) this.set(x, y, c, alphaMul);
      }
    }
  }
  blit(src, dx, dy) {
    for (let y = 0; y < src.h; y++) for (let x = 0; x < src.w; x++) {
      const i = (y * src.w + x) * 4;
      const a = src.d[i + 3];
      if (!a) continue;
      this.set(dx + x, dy + y, [src.d[i], src.d[i + 1], src.d[i + 2], a]);
    }
  }
  scale(f) {
    const out = new Raster(this.w * f, this.h * f);
    for (let y = 0; y < out.h; y++) for (let x = 0; x < out.w; x++) {
      const i = (Math.floor(y / f) * this.w + Math.floor(x / f)) * 4;
      const j = (y * out.w + x) * 4;
      out.d[j] = this.d[i]; out.d[j + 1] = this.d[i + 1]; out.d[j + 2] = this.d[i + 2]; out.d[j + 3] = this.d[i + 3];
    }
    return out;
  }
}

const crcTable = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const t = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([t, data])), 0);
  return Buffer.concat([len, t, data, crc]);
}
function encodePng(img) {
  const raw = Buffer.alloc((img.w * 4 + 1) * img.h);
  for (let y = 0; y < img.h; y++) {
    raw[y * (img.w * 4 + 1)] = 0;
    Buffer.from(img.d.buffer, y * img.w * 4, img.w * 4).copy(raw, y * (img.w * 4 + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(img.w, 0);
  ihdr.writeUInt32BE(img.h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}
function savePng(rel, img) {
  const file = path.join(ASSETS, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, encodePng(img));
}

// deterministic hash noise
function rnd(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}
function speckle(r, ox, oy, w, h, colors, density, seed) {
  const rand = rnd(seed);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (rand() < density) r.set(ox + x, oy + y, colors[Math.floor(rand() * colors.length)]);
  }
}

// ---------------------------------------------------------------------------
// Tileset
// ---------------------------------------------------------------------------
const TILE_DEFS = [
  ['grass', false], ['grass_alt', false], ['grass_flowers', false], ['grass_tuft', false],
  ['path', false], ['path_alt', false], ['cobble', false], ['cobble_alt', false],
  ['water', true], ['water_deep', true], ['void', true], ['dirt', false],
  ['bridge_wood', false], ['wall_stone', true], ['wall_window', true], ['roof_red', true],
  ['roof_slate', true], ['door_wood', true], ['tree', true], ['pine', true],
  ['bush', true], ['rock', true], ['fence', true], ['sign_post', true],
  ['floor_wood', false], ['floor_stone', false], ['dungeon_wall', true], ['dungeon_floor', false],
  ['dungeon_floor_alt', false], ['pillar', true], ['stairs_up', false], ['ice', false],
  ['torch_wall', true], ['vine_floor', false], ['moss_floor', false], ['bell_pillar', true],
  ['rug_red', false], ['rug_gold', false], ['window_stained', true], ['floor_cracked', false],
  ['brazier', true], ['statue', true], ['flowerbed', false], ['stump', true],
  ['gate_iron', true], ['stair_down', false], ['flower_pink', false], ['flower_blue', false],
];

function grassBase(r, ox, oy, base = '#4f8f4a', alt = '#458647') {
  r.rect(ox, oy, 32, 32, base);
  speckle(r, ox + 1, oy + 1, 30, 30, [alt, '#5a9d52'], 0.24, ox * 131 + oy * 17 + 7);
}

function flower(r, ox, oy, x, y, c, center = '#ffe07a') {
  r.set(ox + x, oy + y - 1, c); r.set(ox + x - 1, oy + y, c); r.set(ox + x + 1, oy + y, c); r.set(ox + x, oy + y + 1, c);
  r.set(ox + x, oy + y, center);
}

function drawTile(r, idx, ox, oy) {
  const R = (x, y, w, h, c, a) => r.rect(ox + x, oy + y, w, h, c, a);
  const E = (cx, cy, rx, ry, c) => r.ellipse(ox + cx, oy + cy, rx, ry, c);
  const S = (x, y, c) => r.set(ox + x, oy + y, c);
  switch (idx) {
    case 0: grassBase(r, ox, oy); break;
    case 1:
      grassBase(r, ox, oy, '#488a47', '#3d7c40');
      for (let i = 0; i < 5; i++) { const x = 3 + i * 6, y = 6 + ((i * 7) % 20); R(x, y, 2, 4, '#5fa55a'); R(x + 2, y + 1, 2, 3, '#3f7e42'); }
      break;
    case 2:
      grassBase(r, ox, oy);
      flower(r, ox, oy, 7, 9, '#f4f0d8'); flower(r, ox, oy, 21, 14, '#ffd76a'); flower(r, ox, oy, 12, 24, '#f2a7c4');
      break;
    case 3:
      grassBase(r, ox, oy);
      for (const [x, y] of [[5, 22], [8, 20], [11, 23], [22, 9], [25, 8], [20, 25]]) { R(x, y, 2, 5, '#6cb564'); R(x + 1, y - 2, 2, 5, '#6cb564'); R(x - 1, y + 1, 2, 4, '#3e7d43'); }
      break;
    case 4:
      R(0, 0, 32, 32, '#d2b57e'); speckle(r, ox, oy, 32, 32, ['#c2a16c', '#e0c591', '#b99660'], 0.16, 41);
      E(9, 22, 2.2, 1.4, '#a98a5e'); E(24, 8, 1.6, 1.1, '#b09265');
      break;
    case 5:
      R(0, 0, 32, 32, '#cfae76'); speckle(r, ox, oy, 32, 32, ['#bf9d66', '#dfc28e'], 0.15, 43);
      E(20, 21, 2, 1.3, '#a8895b');
      break;
    case 6:
    case 7: {
      const a = idx === 6 ? '#8f8e95' : '#858590';
      R(0, 0, 32, 32, a);
      for (let row = 0; row < 4; row++) {
        const y = row * 8;
        R(0, y, 32, 1, '#5c5c67', 0.65);
        const off = row % 2 === 0 ? 0 : 8;
        for (let x = off; x <= 32; x += 16) R(x % 32, y + 1, 1, 7, '#5c5c67', 0.6);
        for (let x = off + 2; x < 32; x += 16) R(x, y + 2, 8, 1, '#b0afb5', 0.55);
      }
      speckle(r, ox, oy, 32, 32, ['#77767f', '#a3a2a8'], 0.06, 51 + idx);
      break;
    }
    case 8:
      R(0, 0, 32, 32, '#2f76b8');
      for (let i = 0; i < 6; i++) { const y = 3 + i * 5; R(3, y, 8, 1, '#69b1e6', 0.7); R(17 + (i % 2) * 3, y + 2, 9, 1, '#4b95d3', 0.8); }
      speckle(r, ox, oy, 32, 32, ['#2a6cab', '#3a82c4'], 0.12, 61);
      break;
    case 9:
      R(0, 0, 32, 32, '#245e99');
      for (let i = 0; i < 5; i++) R(4, 5 + i * 6, 11, 1, '#3f80bd', 0.75);
      break;
    case 10:
      R(0, 0, 32, 32, '#0a0e1c');
      speckle(r, ox, oy, 32, 32, ['#1a2340', '#25325a'], 0.09, 71);
      S(6, 7, '#9fb5ff'); S(23, 14, '#f5e8b8'); S(13, 25, '#7f97d9');
      break;
    case 11:
      R(0, 0, 32, 32, '#a88356'); speckle(r, ox, oy, 32, 32, ['#977447', '#b99668', '#8a6a43'], 0.2, 81);
      break;
    case 12:
      R(0, 0, 32, 32, '#8b5a2b');
      for (let y = 0; y < 32; y += 8) { R(0, y, 32, 1, '#5d3a1b'); R(1, y + 2, 30, 1, '#a56f3b', 0.6); }
      R(0, 0, 2, 32, '#5d3a1b'); R(30, 0, 2, 32, '#5d3a1b');
      break;
    case 13:
    case 14:
    case 32: {
      R(0, 0, 32, 32, '#8f8a83');
      for (let row = 0; row < 4; row++) {
        const y = row * 8, off = row % 2 ? 8 : 0;
        R(0, y, 32, 1, '#57534e'); R(0, y + 7, 32, 1, '#6e6962', 0.65);
        for (let x = off; x <= 32; x += 16) R((x + off) % 32, y, 1, 8, '#57534e', 0.75);
        R(off + 2, y + 2, 10, 1, '#b5afa6', 0.5);
      }
      R(0, 0, 32, 2, '#c1bcb2', 0.45);
      if (idx === 14) {
        R(9, 7, 14, 18, '#4c3a2d'); R(10, 8, 12, 16, '#7fc3e8'); R(11, 9, 4, 6, '#c8efff', 0.8);
        R(15, 8, 2, 16, '#4c3a2d'); R(10, 14, 12, 2, '#4c3a2d'); R(8, 24, 16, 2, '#5b4636');
      }
      if (idx === 32) {
        R(13, 8, 6, 12, '#4a3a2c'); R(11, 19, 10, 4, '#3a2d22'); R(14, 3, 4, 7, '#ff9c3a'); R(15, 1, 2, 5, '#ffe37a'); E(16, 21, 3, 2, '#ff7a2e');
      }
      break;
    }
    case 15:
      R(0, 0, 32, 32, '#a8433c');
      for (let row = 0; row < 5; row++) {
        const y = row * 7, off = row % 2 ? 6 : 0;
        R(0, y + 6, 32, 1, '#6f2828'); R(0, y, 32, 1, '#c85a4d', 0.65);
        for (let x = off; x < 32; x += 12) { R(x % 32, y, 1, 7, '#7c2e2c'); R((x + 2) % 32, y + 2, 6, 1, '#bd5549', 0.6); }
      }
      R(0, 0, 32, 2, '#d06a5a', 0.5);
      break;
    case 16:
      R(0, 0, 32, 32, '#40506b');
      for (let row = 0; row < 5; row++) {
        const y = row * 7, off = row % 2 ? 6 : 0;
        R(0, y + 6, 32, 1, '#222d42'); R(0, y, 32, 1, '#607392', 0.65);
        for (let x = off; x < 32; x += 12) { R(x % 32, y, 1, 7, '#2a3750'); R((x + 2) % 32, y + 2, 6, 1, '#4c5e7c', 0.7); }
      }
      R(0, 0, 32, 2, '#7185a5', 0.4);
      break;
    case 17:
      R(0, 0, 32, 32, '#5b4636'); R(0, 0, 32, 2, '#3a2c22');
      R(6, 2, 20, 30, '#3a2c22'); R(8, 5, 16, 27, '#8a5a33');
      for (let x = 10; x < 24; x += 5) R(x, 6, 1, 26, '#6b4224', 0.8);
      R(20, 18, 2, 3, '#f2c14e'); R(12, 24, 8, 1, '#6b4224');
      E(16, 2, 11, 4, '#6b4a36'); E(16, 1, 8, 2, '#3a2c22');
      break;
    case 18: {
      R(12, 22, 8, 10, '#6b4423'); R(13, 22, 3, 10, '#8a5a33');
      E(16, 14, 14, 11, '#1f4a35'); E(11, 11, 8, 6, '#2f6b44'); E(21, 13, 8, 6, '#2f6b44'); E(16, 19, 11, 5, '#2a5f3d');
      E(14, 10, 6, 4, '#4b9055'); E(22, 12, 4, 3, '#3f8050'); E(9, 15, 4, 3, '#3f8050');
      speckle(r, ox + 4, oy + 5, 24, 14, ['#5aa263', '#234f39'], 0.08, 181);
      break;
    }
    case 19: {
      R(14, 24, 4, 8, '#5d3b22');
      R(16, 2, 1, 20, '#1c4532');
      for (let i = 0; i < 4; i++) {
        const y = 5 + i * 5, w = 5 + i * 3;
        r.poly([[ox + 16, oy + y - 3], [ox + 16 - w, oy + y + 6], [ox + 16 + w, oy + y + 6]], i % 2 ? '#23583d' : '#2e6b48');
        r.poly([[ox + 16, oy + y - 2], [ox + 16 - w + 3, oy + y + 3], [ox + 16, oy + y + 3]], '#3d7d55', 0.6);
      }
      break;
    }
    case 20:
      grassBase(r, ox, oy);
      E(16, 20, 11, 8, '#2e6b44'); E(11, 18, 6, 5, '#438854'); E(21, 18, 6, 5, '#3a7d4d'); E(16, 15, 6, 4, '#56a064');
      R(9, 22, 2, 2, '#d8475a'); R(20, 19, 2, 2, '#d8475a'); R(15, 16, 2, 2, '#f0c04a');
      break;
    case 21:
      grassBase(r, ox, oy);
      E(16, 21, 12, 9, '#5e616c'); E(14, 18, 9, 6, '#858894'); E(11, 16, 4, 3, '#a9acb5');
      R(7, 27, 19, 2, '#31343d', 0.55); R(22, 23, 3, 4, '#4a4d58', 0.7);
      break;
    case 22:
      grassBase(r, ox, oy);
      R(2, 12, 28, 4, '#9b6b3f'); R(2, 22, 28, 4, '#9b6b3f');
      for (const x of [5, 15, 25]) { R(x, 7, 4, 21, '#7a4f2b'); R(x, 7, 4, 2, '#c08a55'); }
      break;
    case 23:
      grassBase(r, ox, oy);
      R(14, 14, 4, 16, '#6b4423'); R(15, 14, 2, 16, '#8a5a33');
      R(6, 5, 20, 12, '#7a4f2b'); R(8, 7, 16, 8, '#c79a5c'); R(10, 9, 10, 1, '#7a4f2b'); R(10, 11, 7, 1, '#7a4f2b');
      break;
    case 24:
      R(0, 0, 32, 32, '#9a6b43');
      for (let y = 0; y < 32; y += 8) { R(0, y, 32, 1, '#6e4828'); R(0, y + 2, 32, 1, '#b38255', 0.55); }
      for (let row = 0; row < 4; row++) { const off = row % 2 ? 10 : 0; for (let x = off; x < 32; x += 20) R(x % 32, row * 8, 1, 8, '#6e4828', 0.8); }
      break;
    case 25: {
      R(0, 0, 32, 32, '#82818d');
      for (let row = 0; row < 2; row++) for (let col = 0; col < 2; col++) {
        const x = col * 16 + (row % 2 ? 8 : 0), y = row * 16;
        R(x % 32, y, 15, 15, row === col ? '#8a8996' : '#7a7986'); R(x % 32, y, 15, 1, '#a5a4b0', 0.6); R(x % 32, y + 14, 15, 1, '#5a5965', 0.7);
      }
      for (let x = 0; x < 32; x += 16) R(x, 0, 1, 32, '#5a5965', 0.6); R(0, 15, 32, 1, '#5a5965', 0.6);
      break;
    }
    case 26:
      R(0, 0, 32, 32, '#293047');
      for (let row = 0; row < 4; row++) {
        const y = row * 8, off = row % 2 ? 8 : 0;
        R(0, y, 32, 1, '#151a2a'); R(0, y + 1, 32, 1, '#3a4563', 0.55);
        for (let x = off; x <= 32; x += 16) R((x + off) % 32, y, 1, 8, '#151a2a', 0.9);
        R(off + 2, y + 3, 9, 1, '#3d496a', 0.5);
      }
      speckle(r, ox, oy, 32, 32, ['#222a40', '#303958'], 0.08, 261);
      break;
    case 27:
    case 28:
    case 39: {
      R(0, 0, 32, 32, idx === 28 ? '#3b4360' : '#414966');
      R(0, 0, 32, 1, '#5a6488', 0.65); R(0, 0, 1, 32, '#2a3148', 0.8); R(31, 0, 1, 32, '#252c42', 0.7); R(0, 31, 32, 1, '#252c42', 0.8);
      speckle(r, ox, oy, 32, 32, ['#39415c', '#4a5373'], 0.1, 271 + idx);
      if (idx === 39) {
        let x = 6, y = 9;
        for (let i = 0; i < 9; i++) { S(x, y, '#1d2336'); S(x + 1, y, '#1d2336'); x += i % 3 === 0 ? 2 : 3; y += i % 2 ? 3 : 1; }
        S(20, 22, '#1d2336'); S(21, 23, '#1d2336'); S(22, 24, '#1d2336'); S(23, 25, '#1d2336');
      }
      break;
    }
    case 29:
      R(0, 0, 32, 32, '#293047');
      R(5, 0, 22, 32, '#6f7590'); R(5, 0, 3, 32, '#9298b3'); R(24, 0, 3, 32, '#444a63');
      R(2, 0, 28, 5, '#8a90ab'); R(2, 27, 28, 5, '#555b75'); R(10, 0, 1, 32, '#5b617c', 0.6); R(21, 0, 1, 32, '#5b617c', 0.6);
      break;
    case 30:
      R(0, 0, 32, 32, '#6e7490');
      for (let i = 0; i < 5; i++) { R(0, 5 + i * 6, 32, 1, '#333a54'); R(2, 6 + i * 6, 28, 2, i % 2 ? '#959bb6' : '#8389a4'); }
      break;
    case 31:
      R(0, 0, 32, 32, '#a6dcf2'); speckle(r, ox, oy, 32, 32, ['#c8eeff', '#86c6e6'], 0.12, 311);
      for (const [x, y, dx, dy] of [[5, 7, 1, 1], [20, 18, 1, 1], [10, 24, 1, -1]]) for (let i = 0; i < 7; i++) S(x + dx * i + (i > 3 ? 1 : 0), y + dy * i, '#e7f8ff');
      break;
    case 33:
      R(0, 0, 32, 32, '#3b7a4a'); speckle(r, ox, oy, 32, 32, ['#2f6b40', '#4f9158', '#6aa65c'], 0.2, 331);
      for (const [x, y] of [[4, 6], [15, 4], [24, 10], [8, 18], [20, 22]]) { E(x, y, 4, 3, '#2d6b3e'); E(x - 1, y - 1, 2, 1.5, '#5a9b5b'); }
      break;
    case 34:
      R(0, 0, 32, 32, '#39415c'); E(8, 8, 6, 4, '#3f6a4d'); E(22, 20, 7, 5, '#3f6a4d'); E(12, 26, 4, 3, '#4a7a57'); speckle(r, ox, oy, 32, 32, ['#446f52', '#323a55'], 0.12, 341);
      break;
    case 35:
      R(0, 0, 32, 32, '#293047'); R(6, 0, 20, 32, '#4e5670'); R(6, 0, 4, 32, '#6f7792'); R(24, 0, 2, 32, '#333a52');
      E(16, 13, 6, 7, '#d8b04a'); E(16, 12, 4, 5, '#f2d27a'); R(13, 20, 6, 2, '#a37b2c'); R(15, 22, 2, 3, '#d8b04a'); R(15, 9, 2, 2, '#7a5a1f'); R(12, 24, 8, 4, '#4e5670');
      break;
    case 36:
      R(0, 0, 32, 32, '#8a2d38'); R(3, 0, 26, 32, '#a83b45'); R(4, 0, 26, 32, '#a83b45', 0.3);
      R(5, 0, 2, 32, '#e3bd5c'); R(25, 0, 2, 32, '#e3bd5c'); R(6, 14, 20, 4, '#c95a5f', 0.65);
      break;
    case 37:
      R(0, 0, 32, 32, '#b58a3a'); R(4, 0, 24, 32, '#d8b04a'); for (let y = 4; y < 32; y += 8) { S(8, y, '#8a6626'); S(16, y + 2, '#8a6626'); S(24, y, '#8a6626'); S(12, y + 4, '#f2d27a'); S(20, y + 4, '#f2d27a'); }
      break;
    case 38: {
      R(0, 0, 32, 32, '#293047'); R(7, 5, 18, 22, '#1b2033'); R(9, 7, 14, 18, '#7b4ea8'); R(9, 7, 6, 8, '#4fa8d8'); R(17, 7, 6, 8, '#d85a7a'); R(9, 16, 6, 9, '#e2b84a'); R(17, 16, 6, 9, '#5a8ad8'); R(15, 7, 2, 18, '#1b2033'); R(9, 15, 14, 2, '#1b2033'); R(6, 26, 20, 2, '#6f7792');
      break;
    }
    case 40:
      R(0, 0, 32, 32, '#293047'); R(10, 22, 12, 8, '#3a4259'); E(16, 25, 9, 4, '#555f7a'); E(16, 20, 8, 4, '#1b2033'); E(16, 18, 6, 4, '#ff8a3a'); E(16, 15, 4, 5, '#ffb347'); E(16, 12, 2, 5, '#ffe07a'); S(14, 8, '#ffe07a'); S(19, 10, '#ff8a3a');
      break;
    case 41:
      R(0, 0, 32, 32, '#293047'); R(7, 26, 18, 5, '#5b617c'); R(9, 23, 14, 4, '#8a90ab'); R(12, 9, 8, 14, '#9298b3'); E(16, 8, 5, 5, '#a9aec7'); E(16, 7, 3, 3, '#6f7590'); R(10, 13, 2, 8, '#7d839e'); R(20, 13, 2, 8, '#7d839e'); R(14, 14, 4, 2, '#5b617c');
      break;
    case 42:
      grassBase(r, ox, oy, '#3d6f49', '#35633f');
      E(16, 17, 13, 10, '#3f5f45'); for (let i = 0; i < 14; i++) { const a = i * 2.399, rr = 4 + (i % 4) * 2.2; flower(r, ox, oy, 16 + Math.cos(a) * rr, 17 + Math.sin(a) * rr * 0.65, i % 3 === 0 ? '#ffd76a' : i % 3 === 1 ? '#f2a7c4' : '#f4f0d8'); }
      break;
    case 43:
      grassBase(r, ox, oy);
      E(16, 23, 11, 6, '#6e4828'); E(16, 21, 9, 5, '#a5713f'); E(16, 21, 5, 3, '#c9965c'); E(16, 21, 2, 1.4, '#7a4f2b');
      break;
    case 44:
      for (const y of [4, 12, 20, 28]) { R(0, y, 32, 2, '#2c3247'); R(0, y, 32, 1, '#8790ad', 0.55); }
      for (const x of [3, 11, 19, 27]) { R(x, 0, 3, 32, '#4b5370'); R(x, 0, 1, 32, '#9aa2c0'); R(x, 28, 3, 4, '#2c3247'); }
      break;
    case 45:
      R(0, 0, 32, 32, '#1a2032');
      for (let i = 0; i < 5; i++) { R(2, 4 + i * 5, 28, 1, '#0c101c'); R(4, 1 + i * 5, 24, 3, ['#7f86a2', '#6d748f', '#5c637d', '#4b5269', '#3b4258'][i]); }
      break;
    case 46:
    case 47: {
      const c = idx === 46 ? '#f29ac4' : '#8fb6ff';
      const c2 = idx === 46 ? '#ffd0e4' : '#c9deff';
      for (const [x, y] of [[7, 9], [22, 13], [13, 24], [26, 26]]) { flower(r, ox, oy, x, y, c); flower(r, ox, oy, x + 1, y, c2, '#ffe07a'); }
      break;
    }
    default: R(0, 0, 32, 32, '#ff00ff');
  }
}

function buildTileset() {
  const cols = 8;
  const rows = Math.ceil(TILE_DEFS.length / cols);
  const sheet = new Raster(cols * 32, rows * 32);
  const tiles = {};
  TILE_DEFS.forEach(([name, solid], i) => {
    drawTile(sheet, i, (i % cols) * 32, Math.floor(i / cols) * 32);
    tiles[name] = { index: i, solid };
  });
  savePng('tilesets/verdant.png', sheet);
  return { name: 'Verdant & Vault', src: '/assets/tilesets/verdant.png', columns: cols, tileSize: 32, tiles };
}

// ---------------------------------------------------------------------------
// Characters + portraits
// ---------------------------------------------------------------------------
const CHARS = {
  rin: { label: 'Rin', skin: '#f0c39a', hair: '#d9a441', style: 'short', outfit: '#2f7f7a', outfitDark: '#1f5655', accent: '#f4d06f', pants: '#394867', boots: '#5c3b28', backdrop: '#1f4a52' },
  mira: { label: 'Mira', skin: '#f4cfa8', hair: '#3b6ea5', style: 'long', outfit: '#3f69a8', outfitDark: '#27436f', accent: '#9ad7f0', pants: '#2c3e5c', boots: '#4a352a', backdrop: '#223b63' },
  tobin: { label: 'Tobin', skin: '#d9a074', hair: '#6b4a2f', style: 'short', outfit: '#6e7f3d', outfitDark: '#47542a', accent: '#c9a24a', pants: '#4b3a2a', boots: '#3b2a1d', backdrop: '#364a2a' },
  sable: { label: 'Sable', skin: '#e8b48e', hair: '#7a2f4f', style: 'long', outfit: '#6f3b5f', outfitDark: '#47243e', accent: '#ff9c6b', pants: '#3a2b47', boots: '#2c1f2b', backdrop: '#4a2642' },
  elder: { label: 'Elder Maren', skin: '#e1b892', hair: '#cfd3da', style: 'beard', outfit: '#7b6c9b', outfitDark: '#4e446a', accent: '#d8c07a', pants: '#3d3552', boots: '#3a2f2f', backdrop: '#403a63' },
  shopkeep: { label: 'Tilda', skin: '#f0c39a', hair: '#a8542f', style: 'bun', outfit: '#7a9b58', outfitDark: '#4d6938', accent: '#f3e2b3', pants: '#5b4a3a', boots: '#463122', backdrop: '#4b5e36' },
  innkeep: { label: 'Bram', skin: '#d8a27c', hair: '#7a5b3f', style: 'bald', outfit: '#8c5b3a', outfitDark: '#5a3823', accent: '#e2c27a', pants: '#42362f', boots: '#2f231d', backdrop: '#5b3b28', mustache: true },
};

function drawCharFrame(cfg, dir, frame) {
  const c = new Raster(16, 24);
  const O = '#17131f';
  const skin = cfg.skin, hair = cfg.hair, hairD = '#00000055', outfit = cfg.outfit, outfitD = cfg.outfitDark, accent = cfg.accent, pants = cfg.pants, boots = cfg.boots;
  const step = frame === 1 ? 1 : frame === 3 ? -1 : 0;
  const bob = frame === 1 || frame === 3 ? 0 : 0;

  // long hair behind body
  if (cfg.style === 'long') {
    c.rect(3, 4, 2, 10, hair); c.rect(11, 4, 2, 10, hair); c.rect(3, 13, 2, 2, O); c.rect(11, 13, 2, 2, O);
  }
  // legs
  const lY = 19, lH = step > 0 ? 4 : 3, rH = step < 0 ? 4 : 3;
  c.rect(5, lY, 2, lH, pants); c.rect(9, lY, 2, rH, pants);
  c.rect(5, lY + lH - 1, 2, 2, boots); c.rect(9, lY + rH - 1, 2, 2, boots);
  c.set(4, lY + 1, O); c.set(11, lY + 1, O); c.set(5, 23, O); c.set(10, 23, O);
  // arms
  const armSwingL = frame === 1 ? 1 : 0, armSwingR = frame === 3 ? 1 : 0;
  c.rect(3, 12 + armSwingL, 2, 5, outfitD); c.rect(11, 12 + armSwingR, 2, 5, outfitD);
  c.rect(3, 17 + armSwingL, 2, 2, skin); c.rect(11, 17 + armSwingR, 2, 2, skin);
  c.set(3, 12 + armSwingL, O); c.set(12, 12 + armSwingR, O);
  // torso
  c.rect(5, 11 + bob, 6, 8, outfit);
  c.rect(5, 11 + bob, 1, 8, outfitD, 0.5); c.rect(10, 11 + bob, 1, 8, outfitD, 0.55);
  c.rect(5, 15 + bob, 6, 1, accent); c.set(8, 15 + bob, '#2a2233');
  c.set(4, 12 + bob, O); c.set(11, 12 + bob, O); c.set(4, 18 + bob, O); c.set(11, 18 + bob, O);
  c.rect(5, 18, 6, 1, outfitD);

  // head
  const faceOff = dir === 'left' ? -1 : dir === 'right' ? 1 : 0;
  c.rect(5, 3 + bob, 6, 8, skin);
  c.rect(4, 4 + bob, 8, 6, skin);
  c.set(4, 3 + bob, O); c.set(11, 3 + bob, O); c.set(4, 10 + bob, O); c.set(11, 10 + bob, O);
  c.rect(4, 10 + bob, 8, 1, skin); // chin
  c.set(4, 10 + bob, O); c.set(11, 10 + bob, O);
  // ears
  c.set(3, 7 + bob, skin); c.set(12, 7 + bob, skin); c.set(3, 8 + bob, O); c.set(12, 8 + bob, O);

  // hair / hat
  if (cfg.style === 'bald') {
    c.rect(4, 6 + bob, 1, 3, hair); c.rect(11, 6 + bob, 1, 3, hair);
    c.set(7, 3 + bob, hair); c.set(8, 3 + bob, hair); c.set(7, 4 + bob, hair); c.set(8, 4 + bob, hair);
  } else {
    c.rect(4, 2 + bob, 8, 3, hair); c.rect(5, 1 + bob, 6, 2, hair);
    c.set(4, 1 + bob, O); c.set(11, 1 + bob, O); c.set(3, 3 + bob, hair); c.set(12, 3 + bob, hair);
    c.rect(4, 5 + bob, 1, 3, hair); c.rect(11, 5 + bob, 1, 3, hair);
    if (cfg.style === 'bun') { c.ellipse(8, 1 + bob, 2.6, 2, hair); c.set(7, -1 + bob + 1, O); }
    if (dir === 'left') c.rect(9, 4 + bob, 3, 4, hair);
    if (dir === 'right') c.rect(4, 4 + bob, 3, 4, hair);
    c.rect(6, 3 + bob, 3, 1, '#ffffff30');
  }
  if (cfg.style === 'beard') {
    c.rect(5, 9 + bob, 6, 2, hair); c.rect(6, 11 + bob, 4, 3, hair); c.rect(7, 14 + bob, 2, 2, hair);
    c.set(8, 10 + bob, '#9aa0aa');
  }
  if (cfg.mustache) { c.rect(6, 9 + bob, 4, 1, hair); c.set(5, 8 + bob, hair); c.set(10, 8 + bob, hair); }
  // face details
  const eye = '#221a2e';
  if (dir === 'down') {
    if (cfg.style !== 'beard' && !cfg.mustache) { c.set(6, 7 + bob, eye); c.set(6, 8 + bob, eye); c.set(9, 7 + bob, eye); c.set(9, 8 + bob, eye); c.set(5, 8 + bob, '#ffb7a0'); c.set(10, 8 + bob, '#ffb7a0'); c.set(7, 9 + bob, '#a8654a'); }
  } else if (dir === 'left') {
    c.set(5, 7 + bob, eye); c.set(5, 8 + bob, eye); c.set(8, 9 + bob, '#a8654a'); c.set(6, 8 + bob, '#ffb7a0');
  } else if (dir === 'right') {
    c.set(10, 7 + bob, eye); c.set(10, 8 + bob, eye); c.set(7, 9 + bob, '#a8654a'); c.set(9, 8 + bob, '#ffb7a0');
  } else {
    // back of head
    c.rect(5, 4 + bob, 6, 6, hair);
    c.rect(5, 9 + bob, 6, 1, cfg.style === 'long' ? hair : skin);
    c.set(7, 3 + bob, '#ffffff24');
  }
  return c;
}

function buildCharSheet(cfg) {
  const dirs = ['down', 'left', 'right', 'up'];
  const sheet = new Raster(128, 192);
  dirs.forEach((dir, row) => {
    for (let frame = 0; frame < 4; frame++) {
      const low = drawCharFrame(cfg, dir, frame);
      const hi = low.scale(2);
      sheet.blit(hi, frame * 32, row * 48);
    }
  });
  return sheet;
}

function drawPortrait(cfg) {
  const p = new Raster(24, 24);
  const bg = cfg.backdrop;
  p.rect(0, 0, 24, 24, bg);
  // decorative background rays / frame
  for (let i = 0; i < 24; i += 2) p.set(i, 0, '#ffffff18'), p.set(23 - i, 23, '#00000030');
  p.ellipse(12, 12, 9, 9, '#ffffff12');
  p.rect(0, 0, 24, 1, '#00000055'); p.rect(0, 23, 24, 1, '#00000070'); p.rect(0, 0, 1, 24, '#00000045'); p.rect(23, 0, 1, 24, '#00000065');
  const O = '#17131f';
  const skin = cfg.skin, hair = cfg.hair, outfit = cfg.outfit, outfitD = cfg.outfitDark, accent = cfg.accent;
  if (cfg.style === 'long') { p.rect(5, 7, 4, 11, hair); p.rect(15, 7, 4, 11, hair); }
  // shoulders
  p.ellipse(12, 25, 11, 7, outfit);
  p.rect(4, 20, 16, 4, outfit); p.rect(4, 21, 4, 3, outfitD); p.rect(16, 21, 4, 3, outfitD);
  p.rect(10, 19, 4, 5, accent); p.poly([[10, 19], [14, 19], [12, 23]], '#ffffff28');
  // neck
  p.rect(10, 16, 4, 4, skin); p.rect(10, 18, 4, 1, '#c98d69');
  // head
  p.ellipse(12, 11, 5.6, 6.2, skin); p.rect(7, 8, 10, 7, skin); p.ellipse(12, 12, 5.4, 5.4, skin);
  // jaw shading
  p.rect(8, 15, 8, 1, skin, 0.8);
  // ears
  p.ellipse(6.2, 11.5, 1.2, 1.8, skin); p.ellipse(17.8, 11.5, 1.2, 1.8, skin);
  // hair
  if (cfg.style === 'bald') {
    p.ellipse(7, 10, 1.3, 2.2, hair); p.ellipse(17, 10, 1.3, 2.2, hair);
    p.ellipse(12, 5.4, 3, 1.2, hair);
  } else {
    p.ellipse(12, 6.5, 6.5, 4.2, hair); p.rect(5, 6, 14, 3, hair);
    p.rect(5, 9, 2, 5, hair); p.rect(17, 9, 2, 5, hair);
    p.ellipse(9, 5.5, 3, 1.4, '#ffffff28');
    if (cfg.style === 'bun') { p.ellipse(12, 2.8, 3.4, 2.4, hair); p.rect(9, 2, 6, 2, hair); }
    if (cfg.style === 'beard') { p.rect(5, 8, 2, 5, hair); p.rect(17, 8, 2, 5, hair); }
  }
  // eyes
  const eye = '#221a2e';
  if (cfg.style === 'beard' || cfg.mustache) {
    p.rect(8, 10, 3, 1, '#8b8f9a'); p.rect(13, 10, 3, 1, '#8b8f9a'); p.rect(9, 11, 1, 1, eye); p.rect(14, 11, 1, 1, eye);
  } else {
    p.rect(8, 10, 3, 2, '#ffffff'); p.rect(14, 10, 3, 2, '#ffffff'); p.rect(9, 10, 2, 2, eye); p.rect(14, 10, 2, 2, eye); p.set(9, 10, '#ffffffcc'); p.set(14, 10, '#ffffffcc');
    p.rect(8, 9, 3, 1, hair); p.rect(14, 9, 3, 1, hair);
  }
  // nose + mouth
  p.set(12, 13, '#c98d69'); p.set(13, 13, '#c98d69'); p.set(11, 14, '#b67b5b');
  if (cfg.style === 'beard') {
    p.ellipse(12, 18, 5.2, 4.4, hair); p.ellipse(12, 15.4, 4, 1.6, hair); p.rect(10, 15, 4, 1, '#9aa0aa');
  } else if (cfg.mustache) {
    p.ellipse(10, 15.5, 2.4, 1, hair); p.ellipse(15, 15.5, 2.4, 1, hair); p.rect(11, 17, 3, 1, '#8f5a44');
  } else {
    p.rect(11, 16, 3, 1, '#a35e49'); p.set(10, 15, '#d7907a'); p.set(14, 15, '#d7907a');
  }
  // subtle outline around silhouette
  p.set(6, 9, O); p.set(17, 9, O); p.set(6, 16, O, 0.5); p.set(17, 16, O, 0.5);
  return p.scale(4);
}

// ---------------------------------------------------------------------------
// Props sheet (8 cols x 2 rows of 32x32)
// ---------------------------------------------------------------------------
function buildProps() {
  const sheet = new Raster(8 * 32, 2 * 32);
  const tiles = {};
  const add = (name, idx, fn) => { const ox = (idx % 8) * 32, oy = Math.floor(idx / 8) * 32; fn(ox, oy); tiles[name] = { index: idx }; };
  // 0/1 chest
  const chest = (ox, oy, open) => {
    const R = (x, y, w, h, c, a) => sheet.rect(ox + x, oy + y, w, h, c, a);
    sheet.ellipse(ox + 16, oy + 28, 12, 3, '#00000045');
    R(5, 13, 22, 15, '#5b3a22'); R(6, 14, 20, 13, '#9a642f'); R(5, 13, 22, 2, '#3a2416'); R(6, 20, 20, 1, '#5b3a22');
    R(6, 14, 2, 13, '#d8b04a'); R(24, 14, 2, 13, '#d8b04a'); R(15, 19, 4, 5, '#f2d27a'); R(16, 21, 2, 2, '#5b3a22');
    if (open) { R(6, 6, 20, 8, '#3a2416'); R(7, 5, 18, 6, '#7a4f2b'); R(8, 3, 16, 4, '#a86f3a'); R(8, 15, 16, 2, '#1b1220'); }
    else { R(6, 8, 20, 7, '#7a4f2b'); R(7, 8, 18, 6, '#a86f3a'); R(6, 8, 20, 2, '#d8b04a'); R(8, 9, 12, 1, '#c98d55', 0.6); }
  };
  add('chest_closed', 0, (ox, oy) => chest(ox, oy, false));
  add('chest_open', 1, (ox, oy) => chest(ox, oy, true));
  // save crystal 2/3
  const crystal = (ox, oy, on) => {
    const halo = on ? '#7fe7ff' : '#4a5c8a';
    sheet.ellipse(ox + 16, oy + 28, 12, 4, '#00000045');
    sheet.ellipse(ox + 16, oy + 18, on ? 15 : 10, on ? 15 : 10, halo, on ? 0.16 : 0.08);
    sheet.rect(ox + 8, oy + 25, 16, 4, '#4e5670'); sheet.rect(ox + 10, oy + 23, 12, 3, '#7d839e'); sheet.rect(ox + 9, oy + 27, 14, 1, '#293047');
    sheet.poly([[ox + 16, oy + 2], [ox + 24, oy + 13], [ox + 20, oy + 24], [ox + 12, oy + 24], [ox + 8, oy + 13]], on ? '#58c8e8' : '#3e5d86');
    sheet.poly([[ox + 16, oy + 2], [ox + 16, oy + 24], [ox + 8, oy + 13]], on ? '#a6f0ff' : '#5f82ad');
    sheet.poly([[ox + 16, oy + 5], [ox + 20, oy + 12], [ox + 16, oy + 16]], '#ffffffaa', on ? 0.9 : 0.4);
    if (on) { sheet.set(ox + 16, oy + 1, '#ffffff'); sheet.set(ox + 26, oy + 8, '#bff6ff'); sheet.set(ox + 5, oy + 17, '#bff6ff'); }
  };
  add('save_off', 2, (ox, oy) => crystal(ox, oy, false));
  add('save_on', 3, (ox, oy) => crystal(ox, oy, true));
  // gate 4/5
  add('gate_closed', 4, (ox, oy) => {
    sheet.rect(ox, oy, 32, 32, '#0e1322', 0.55);
    sheet.rect(ox + 2, oy + 2, 4, 28, '#5b617c'); sheet.rect(ox + 26, oy + 2, 4, 28, '#5b617c'); sheet.rect(ox + 2, oy + 2, 4, 2, '#9aa2c0'); sheet.rect(ox + 26, oy + 2, 4, 2, '#9aa2c0');
    for (const x of [8, 12, 16, 20, 24]) { sheet.rect(ox + x, oy + 3, 2, 26, '#353c55'); sheet.set(ox + x, oy + 6, '#7d86a6'); sheet.set(ox + x, oy + 22, '#7d86a6'); }
    sheet.rect(ox + 2, oy + 9, 28, 3, '#454d69'); sheet.rect(ox + 2, oy + 20, 28, 3, '#454d69'); sheet.rect(ox + 2, oy + 9, 28, 1, '#8e97b8', 0.6);
    sheet.ellipse(ox + 16, oy + 16, 3, 4, '#d8b04a'); sheet.rect(ox + 15, oy + 16, 2, 2, '#3a2a16');
  });
  add('gate_open', 5, (ox, oy) => { sheet.rect(ox + 1, oy, 3, 32, '#5b617c'); sheet.rect(ox + 28, oy, 3, 32, '#5b617c'); sheet.rect(ox + 1, oy, 3, 2, '#9aa2c0'); sheet.rect(ox + 28, oy, 3, 2, '#9aa2c0'); });
  // block 6
  add('block', 6, (ox, oy) => {
    const R = (x, y, w, h, c, a) => sheet.rect(ox + x, oy + y, w, h, c, a);
    sheet.ellipse(ox + 16, oy + 29, 13, 3, '#00000050');
    R(4, 5, 24, 25, '#1c2234'); R(5, 6, 22, 23, '#5f6783'); R(7, 7, 18, 8, '#8a92af'); R(6, 16, 20, 12, '#4d5570'); R(6, 6, 3, 14, '#a5adc9'); R(6, 17, 20, 2, '#333a52');
    R(10, 10, 4, 4, '#c9d0e8'); R(18, 20, 5, 2, '#333a52'); R(9, 22, 2, 4, '#333a52'); R(21, 9, 2, 4, '#59617e');
  });
  // switches 7/8
  const sw = (ox, oy, on) => {
    sheet.ellipse(ox + 16, oy + 22, 13, 7, '#1c2234'); sheet.ellipse(ox + 16, oy + 19, 12, 7, on ? '#6f7792' : '#4d5570'); sheet.ellipse(ox + 16, oy + 17, 9, 5, on ? '#f2d27a' : '#8a92af'); sheet.ellipse(ox + 16, oy + 16, 6, 3.5, on ? '#ffe9a8' : '#a5adc9'); sheet.ellipse(ox + 16, oy + 15, 3, 2, on ? '#fff6d8' : '#c9d0e8');
    if (on) sheet.rect(ox + 15, oy + 6, 2, 5, '#fff2b0', 0.8);
  };
  add('switch_off', 7, (ox, oy) => sw(ox, oy, false));
  add('switch_on', 8, (ox, oy) => sw(ox, oy, true));
  // crystal switch 9/10
  const xtal = (ox, oy, on) => {
    sheet.ellipse(ox + 16, oy + 28, 11, 3, '#00000045');
    sheet.rect(ox + 9, oy + 24, 14, 5, '#3a4259'); sheet.rect(ox + 11, oy + 22, 10, 3, '#6f7792');
    sheet.ellipse(ox + 16, oy + 13, on ? 14 : 9, on ? 14 : 9, '#ffb347', on ? 0.22 : 0.07);
    sheet.poly([[ox + 16, oy + 2], [ox + 24, oy + 12], [ox + 21, oy + 23], [ox + 11, oy + 23], [ox + 8, oy + 12]], on ? '#ffb347' : '#6c4a86');
    sheet.poly([[ox + 16, oy + 2], [ox + 16, oy + 23], [ox + 8, oy + 12]], on ? '#ffe08a' : '#8b63a8');
    sheet.poly([[ox + 16, oy + 5], [ox + 19, oy + 11], [ox + 16, oy + 15]], '#ffffffbb', on ? 0.95 : 0.35);
    if (on) { sheet.set(ox + 16, oy + 0, '#fff6d8'); sheet.set(ox + 27, oy + 7, '#ffe08a'); sheet.set(ox + 4, oy + 8, '#ffe08a'); sheet.set(ox + 16, oy + 26, '#ffe08a'); }
  };
  add('crystal_off', 9, (ox, oy) => xtal(ox, oy, false));
  add('crystal_on', 10, (ox, oy) => xtal(ox, oy, true));
  // torches 11/12
  const torch = (ox, oy, on) => {
    sheet.ellipse(ox + 16, oy + 29, 8, 3, '#00000045');
    sheet.rect(ox + 13, oy + 17, 6, 12, '#5b3a22'); sheet.rect(ox + 14, oy + 17, 2, 12, '#8a5a33'); sheet.rect(ox + 10, oy + 25, 12, 3, '#3a2416');
    sheet.ellipse(ox + 16, oy + 14, 7, 4, '#2c3247'); sheet.rect(ox + 10, oy + 12, 12, 2, '#6f7792');
    if (on) { sheet.ellipse(ox + 16, oy + 18, 18, 16, '#ff9c3a', 0.12); sheet.ellipse(ox + 16, oy + 8, 6, 9, '#ff7a2e'); sheet.ellipse(ox + 16, oy + 7, 4, 7, '#ffb347'); sheet.ellipse(ox + 16, oy + 6, 2, 5, '#ffe98a'); sheet.set(ox + 13, oy + 2, '#ffb347'); sheet.set(ox + 20, oy + 3, '#ff7a2e'); }
    else { sheet.ellipse(ox + 16, oy + 11, 4, 2, '#3a2d22'); }
  };
  add('torch_off', 11, (ox, oy) => torch(ox, oy, false));
  add('torch_on', 12, (ox, oy) => torch(ox, oy, true));
  // 13 arrow
  add('arrow', 13, (ox, oy) => { sheet.rect(ox + 6, oy + 15, 17, 2, '#d8c59a'); sheet.poly([[ox + 22, oy + 11], [ox + 29, oy + 16], [ox + 22, oy + 21]], '#c8d0e8'); sheet.poly([[ox + 5, oy + 16], [ox + 9, oy + 12], [ox + 9, oy + 20]], '#ffb347'); });
  // 14 sign
  add('sign', 14, (ox, oy) => { sheet.ellipse(ox + 16, oy + 29, 10, 3, '#00000045'); sheet.rect(ox + 14, oy + 15, 4, 15, '#6b4423'); sheet.rect(ox + 6, oy + 5, 20, 12, '#7a4f2b'); sheet.rect(ox + 8, oy + 7, 16, 8, '#c79a5c'); sheet.rect(ox + 10, oy + 9, 10, 1, '#7a4f2b'); sheet.rect(ox + 10, oy + 12, 7, 1, '#7a4f2b'); });
  // 15 boss rune
  add('boss_rune', 15, (ox, oy) => { sheet.ellipse(ox + 16, oy + 16, 14, 14, '#7a3fa8', 0.2); sheet.ellipse(ox + 16, oy + 16, 11, 11, '#b06be0', 0.28); sheet.ellipse(ox + 16, oy + 16, 6, 6, '#e0b0ff', 0.2); for (const [x, y] of [[16, 3], [29, 16], [16, 29], [3, 16]]) sheet.rect(ox + x - 1, oy + y - 1, 2, 2, '#e0b0ff', 0.75); });
  savePng('sprites/props.png', sheet);
  return { src: '/assets/sprites/props.png', columns: 8, rows: 2, size: 32, tiles };
}

// ---------------------------------------------------------------------------
// Enemies
// ---------------------------------------------------------------------------
function buildEnemies() {
  const sheet = new Raster(4 * 64, 2 * 64);
  // Moss slime
  {
    const ox = 0, oy = 0;
    const c = new Raster(64, 64);
    c.ellipse(32, 46, 22, 16, '#2d5a34'); c.ellipse(32, 45, 20, 14, '#5fb553'); c.ellipse(28, 39, 13, 8, '#82d16d'); c.ellipse(23, 35, 5, 3, '#b6f09a', 0.8);
    c.ellipse(25, 44, 5, 6, '#f4fff0'); c.ellipse(40, 44, 5, 6, '#f4fff0'); c.ellipse(26, 45, 2.5, 3.2, '#1b2c2a'); c.ellipse(41, 45, 2.5, 3.2, '#1b2c2a'); c.rect(26, 43, 2, 2, '#ffffff'); c.rect(41, 43, 2, 2, '#ffffff');
    c.ellipse(32, 52, 4, 2, '#274c2d'); c.ellipse(32, 47, 18, 2, '#3f8242', 0.5);
    // moss cap leaves + flower
    c.ellipse(27, 28, 7, 4, '#3f8242'); c.ellipse(36, 27, 6, 4, '#3f8242'); c.ellipse(31, 25, 4, 3, '#4e9c4e');
    c.rect(22, 27, 2, 6, '#2d5a34'); c.ellipse(22, 26, 3, 2, '#78c767'); c.rect(42, 29, 2, 5, '#2d5a34'); c.ellipse(43, 28, 3, 2, '#78c767');
    c.ellipse(38, 22, 3, 2.5, '#ffe27a'); c.rect(38, 23, 1, 3, '#4e9c4e');
    sheet.blit(c, 0, 0);
  }
  // Gloom bat
  {
    const c = new Raster(64, 64);
    c.poly([[24, 28], [4, 16], [8, 30], [2, 36], [22, 38]], '#3a2a5c'); c.poly([[40, 28], [60, 16], [56, 30], [62, 36], [42, 38]], '#3a2a5c');
    c.poly([[22, 30], [9, 23], [12, 31], [7, 35], [22, 36]], '#5a4185'); c.poly([[42, 30], [55, 23], [52, 31], [57, 35], [42, 36]], '#5a4185');
    c.ellipse(32, 34, 11, 12, '#2a1f45'); c.ellipse(32, 36, 9, 9, '#4a3770');
    c.poly([[24, 24], [22, 10], [30, 20]], '#3a2a5c'); c.poly([[40, 24], [42, 10], [34, 20]], '#3a2a5c');
    c.ellipse(27, 31, 3.4, 3.4, '#ffe27a'); c.ellipse(37, 31, 3.4, 3.4, '#ffe27a'); c.rect(27, 31, 2, 2, '#2a1f45'); c.rect(37, 31, 2, 2, '#2a1f45');
    c.poly([[28, 40], [30, 45], [32, 40]], '#f4fff0'); c.poly([[32, 40], [34, 45], [36, 40]], '#f4fff0');
    c.rect(29, 21, 2, 3, '#4a3770'); c.rect(35, 21, 2, 3, '#4a3770');
    sheet.blit(c, 64, 0);
  }
  // unused placeholder 2/3 kept transparent
  // Hollow Bellringer (boss) at col 0 row 1
  {
    const c = new Raster(64, 64);
    // shadow aura
    c.ellipse(32, 56, 24, 6, '#00000050'); c.ellipse(32, 32, 30, 30, '#7b3fb0', 0.08);
    // cloak
    c.poly([[32, 20], [48, 36], [56, 60], [8, 60], [16, 36]], '#222b48'); c.poly([[32, 24], [44, 38], [50, 58], [14, 58], [20, 38]], '#33405f');
    c.poly([[32, 28], [38, 40], [40, 58], [24, 58], [26, 40]], '#3f4e73');
    c.rect(12, 56, 40, 4, '#161c2e');
    // tattered edges
    for (const x of [12, 20, 28, 36, 44, 52]) c.poly([[x, 56], [x + 4, 62], [x + 6, 56]], '#222b48');
    // arms / sleeves reaching
    c.poly([[20, 38], [6, 46], [10, 52], [24, 46]], '#2c3856'); c.poly([[44, 38], [58, 46], [54, 52], [40, 46]], '#2c3856');
    c.ellipse(9, 50, 4, 3, '#b9c5d8'); c.ellipse(55, 50, 4, 3, '#b9c5d8');
    // hood shoulders
    c.ellipse(32, 24, 17, 10, '#3a4768'); c.ellipse(32, 24, 12, 7, '#1a2036');
    // cracked bell head
    c.poly([[32, 5], [41, 12], [45, 22], [49, 28], [15, 28], [19, 22], [23, 12]], '#c79a3a');
    c.poly([[32, 5], [36, 11], [38, 21], [40, 27], [16, 27], [20, 21], [24, 11]], '#f0c756');
    c.rect(26, 28, 12, 4, '#8a6626'); c.ellipse(32, 33, 4, 3, '#5b431b');
    c.rect(30, 2, 4, 5, '#8a6626'); c.ellipse(32, 2, 4, 2.5, '#c79a3a');
    c.rect(15, 26, 34, 3, '#8a6626'); c.rect(15, 26, 34, 1, '#ffe08a', 0.7);
    // hollow eyes
    c.ellipse(26, 18, 4, 4.5, '#141326'); c.ellipse(38, 18, 4, 4.5, '#141326'); c.ellipse(26, 18, 2, 2.4, '#ffd66b'); c.ellipse(38, 18, 2, 2.4, '#ffd66b'); c.set(25, 17, '#fff6d8'); c.set(37, 17, '#fff6d8');
    // crack + runes
    c.poly([[35, 6], [33, 12], [36, 15], [34, 21], [37, 24], [36, 26]], '#5b431b'); c.rect(23, 23, 2, 2, '#8a6626'); c.rect(41, 23, 2, 2, '#8a6626');
    // wisps
    c.ellipse(10, 34, 3, 4, '#9f7aea', 0.65); c.ellipse(55, 32, 2.5, 3.5, '#9f7aea', 0.6); c.ellipse(49, 14, 2, 2.5, '#9f7aea', 0.5);
    sheet.blit(c, 0, 64);
  }
  savePng('sprites/enemies.png', sheet);
  return {
    moss_slime: { src: '/assets/sprites/enemies.png', columns: 4, cell: 64, col: 0, row: 0, scale: 1.5, label: 'Moss Slime' },
    gloom_bat: { src: '/assets/sprites/enemies.png', columns: 4, cell: 64, col: 1, row: 0, scale: 1.5, label: 'Gloom Bat' },
    hollow_bellringer: { src: '/assets/sprites/enemies.png', columns: 4, cell: 64, col: 0, row: 1, scale: 2.1, label: 'Hollow Bellringer' },
  };
}

// ---------------------------------------------------------------------------
// Title screen illustration (480x320)
// ---------------------------------------------------------------------------
function buildTitle() {
  const W = 480, H = 320;
  const r = new Raster(W, H);
  // banded twilight sky
  const bands = ['#151a3a', '#1c2148', '#282656', '#3a2c60', '#553568', '#7a3f6c', '#a3546c', '#cf7068', '#e89a6a'];
  for (let i = 0; i < 160; i++) {
    const t = i / 160;
    const idx = Math.min(bands.length - 1, Math.floor(t * bands.length * 0.98));
    r.rect(0, i * 2, W, 2, bands[idx]);
    if (i < 78) { r.rect(0, i * 2, W, 1, bands[Math.min(bands.length - 1, idx + 1)], 0.35); }
  }
  const rand = rnd(9001);
  for (let i = 0; i < 130; i++) {
    const x = Math.floor(rand() * W), y = Math.floor(rand() * 150), s = rand() < 0.15 ? 2 : 1;
    r.rect(x, y, s, s, rand() < 0.2 ? '#ffe8c2' : '#cfd8ff', 0.35 + rand() * 0.55);
  }
  // moon
  r.ellipse(376, 74, 48, 48, '#ffe9c4', 0.08); r.ellipse(376, 74, 36, 36, '#ffe9c4', 0.14); r.ellipse(376, 74, 28, 28, '#ffe3ae');
  r.ellipse(368, 66, 20, 20, '#fff1d2'); r.ellipse(386, 80, 7, 6, '#ecd09c', 0.65); r.ellipse(367, 84, 5, 4, '#ecd09c', 0.5); r.ellipse(382, 58, 4, 3, '#ecd09c', 0.45);
  // clouds
  for (const [cx, cy, w] of [[80, 72, 110], [280, 112, 140], [420, 146, 90], [150, 142, 130]]) {
    r.ellipse(cx, cy, w * 0.45, 8, '#f7b7a0', 0.16); r.ellipse(cx + 24, cy - 5, w * 0.3, 7, '#ffd2b0', 0.2); r.ellipse(cx - 26, cy + 2, w * 0.26, 5, '#ad6f9a', 0.16);
  }
  // far mountains
  r.poly([[0, 214], [70, 162], [130, 196], [212, 148], [286, 198], [360, 168], [440, 204], [480, 188], [480, 260], [0, 260]], '#2c2a55');
  r.poly([[0, 232], [96, 192], [170, 222], [260, 186], [350, 226], [480, 196], [480, 280], [0, 280]], '#232247');
  // hill
  r.ellipse(240, 330, 320, 98, '#171a35'); r.ellipse(240, 342, 330, 95, '#11142a');
  // bell tower silhouette on the hill
  const tx = 214, baseY = 262;
  r.rect(tx, 150, 52, 116, '#0d1126');
  r.poly([[tx - 12, 154], [tx + 26, 82], [tx + 64, 154]], '#0d1126');
  r.rect(tx + 20, 70, 12, 24, '#0d1126'); r.rect(tx + 16, 62, 20, 8, '#0d1126'); r.rect(tx + 22, 48, 8, 16, '#0d1126');
  r.rect(tx + 4, 160, 44, 4, '#1e2748'); r.rect(tx + 10, 180, 32, 40, '#1b2240'); r.ellipse(tx + 26, 198, 13, 20, '#1b2240');
  // bell in opening
  r.poly([[tx + 18, 176], [tx + 26, 172], [tx + 34, 176], [tx + 37, 196], [tx + 15, 196]], '#e8b94a');
  r.poly([[tx + 22, 177], [tx + 26, 175], [tx + 30, 177], [tx + 32, 190], [tx + 20, 190]], '#ffe08a');
  r.ellipse(tx + 26, 198, 4, 4, '#8a6626'); r.rect(tx + 24, 168, 4, 5, '#b5882f');
  // cracked glow
  r.rect(tx + 24, 184, 2, 8, '#6b4a1e'); r.rect(tx + 27, 190, 2, 5, '#6b4a1e');
  // tower windows
  r.rect(tx + 12, 210, 5, 9, '#ffb45e'); r.rect(tx + 35, 166, 4, 7, '#ffb45e'); r.ellipse(tx + 14, 214, 7, 9, '#ff9c4a', 0.25);
  r.rect(tx + 21, 234, 10, 32, '#090c1c'); r.ellipse(tx + 26, 236, 8, 9, '#090c1c');
  // warm light from door
  r.poly([[tx + 24, 248], [tx + 28, 248], [tx + 52, 284], [tx - 2, 284]], '#ffb45e', 0.14);
  // side ruins / walls
  r.rect(tx - 44, 236, 44, 34, '#0f1329'); r.rect(tx - 48, 230, 10, 12, '#0f1329'); r.rect(tx - 30, 228, 12, 10, '#0f1329'); r.rect(tx - 8, 226, 10, 14, '#0f1329');
  r.rect(tx + 52, 244, 48, 26, '#0f1329'); r.rect(tx + 56, 238, 10, 10, '#0f1329'); r.rect(tx + 76, 234, 12, 12, '#0f1329');
  r.rect(tx - 38, 244, 5, 10, '#ffb45e', 0.8); r.rect(tx + 70, 250, 5, 10, '#ffb45e', 0.7);
  // foreground trees / grass
  const fg = '#0a0d1e';
  for (const [x, h, w] of [[18, 60, 24], [52, 38, 18], [430, 52, 22], [462, 74, 26], [398, 34, 16], [96, 30, 16], [356, 28, 14]]) {
    r.poly([[x, 320], [x - w, 320], [x - w * 0.7, 320 - h * 0.55], [x - w * 0.25, 320 - h * 0.38], [x, 320 - h], [x + w * 0.3, 320 - h * 0.5], [x + w * 0.8, 320 - h * 0.28], [x + w, 320]], fg);
  }
  r.rect(0, 300, W, 20, fg);
  // drifting embers
  for (let i = 0; i < 46; i++) {
    const x = Math.floor(rand() * W), y = 130 + Math.floor(rand() * 170), s = rand() < 0.25 ? 3 : 2;
    r.rect(x, y, s, s, rand() < 0.5 ? '#ffcf6b' : '#ff9a4a', 0.35 + rand() * 0.55);
    if (s === 3) r.rect(x + 1, y + 1, 1, 1, '#fff1c0', 0.9);
  }
  // thin vignette edges
  for (let i = 0; i < 24; i++) { r.rect(i, 0, 1, H, '#05060f', (24 - i) / 24 * 0.35); r.rect(W - 1 - i, 0, 1, H, '#05060f', (24 - i) / 24 * 0.35); }
  savePng('ui/title.png', r);
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
function main() {
  fs.mkdirSync(ASSETS, { recursive: true });
  fs.mkdirSync(DATA, { recursive: true });
  const tilesets = { verdant: buildTileset() };
  const sprites = {};
  const portraits = {};
  for (const [id, cfg] of Object.entries(CHARS)) {
    savePng(`sprites/${id}.png`, buildCharSheet(cfg));
    savePng(`portraits/${id}.png`, drawPortrait(cfg));
    sprites[id] = { src: `/assets/sprites/${id}.png`, frameWidth: 32, frameHeight: 48, columns: 4, rows: 4, rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0, 1, 2, 3], label: cfg.label };
    portraits[id] = `/assets/portraits/${id}.png`;
  }
  const props = buildProps();
  const enemies = buildEnemies();
  buildTitle();
  const manifest = {
    version: 1,
    tileSize: 32,
    tilesets,
    sprites,
    portraits,
    props,
    enemies,
    ui: { title: '/assets/ui/title.png' },
    audio: { music: {}, sfx: {} },
  };
  fs.writeFileSync(path.join(DATA, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
  console.log('Generated assets:');
  console.log('  public/assets/tilesets/verdant.png');
  console.log('  public/assets/sprites/*.png');
  console.log('  public/assets/portraits/*.png');
  console.log('  public/assets/sprites/props.png');
  console.log('  public/assets/sprites/enemies.png');
  console.log('  public/assets/ui/title.png');
  console.log('  data/manifest.json');
}

main();
