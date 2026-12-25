#!/usr/bin/env node
/**
 * Prepare Navi's draft 32-bit pack for runtime without redrawing art.
 * The untouched pack files live in art-pack-32bit/ (tileset + 3 buildings).
 *  1) tilesets/verdant-64.png: draft cells sit on an opaque navy matte and the row-0 ground
 *     patches are 60x46 inside 64px cells. Crop the matte and resample ground patches to 64x64;
 *     flood-remove the matte around object cells so they draw over the ground.
 *  2) buildings/*.png: draft sheets have baked caption text below the building (white text on
 *     transparent pixels, invisible on white but visible in game). Clear those bottom rows.
 * Writes into public/assets/. Run `npm run build` afterwards.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { decodePng, encodePng } from './lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PACK = path.join(ROOT, 'art-pack-32bit');
const OUT = path.join(ROOT, 'public', 'assets');

function cleanTileset() {
  const src = decodePng(fs.readFileSync(path.join(PACK, 'tilesets', 'verdant-64-original.png')));
  const W = src.width, H = src.height;
  const oidx = (x, y) => (y * W + x) * 4;
  const lum = (x, y) => src.data[oidx(x, y)] * 0.3 + src.data[oidx(x, y) + 1] * 0.6 + src.data[oidx(x, y) + 2] * 0.1;
  const matteLike = (x, y) => {
    const o = oidx(x, y);
    return src.data[o] <= 22 && src.data[o + 1] <= 26 && src.data[o + 2] <= 48;
  };
  const clean = new Uint8Array(src.data);
  for (let t = 9; t < 48; t++) {
    const ox = (t % 8) * 64, oy = Math.floor(t / 8) * 64;
    const seen = new Uint8Array(64 * 64);
    const stack = [];
    const push = (x, y) => {
      if (x < 0 || y < 0 || x >= 64 || y >= 64) return;
      const k = y * 64 + x;
      if (seen[k] || !matteLike(ox + x, oy + y)) return;
      seen[k] = 1; stack.push(x, y);
    };
    for (let i = 0; i < 64; i++) { push(i, 0); push(i, 63); push(0, i); push(63, i); }
    while (stack.length) {
      const y = stack.pop(), x = stack.pop();
      clean[oidx(ox + x, oy + y) + 3] = 0;
      push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1);
    }
  }
  const GROUND = new Set([0, 1, 2, 3, 4, 5, 6, 7, 9, 10, 23, 25, 37]);
  const out = new Uint8Array(W * H * 4);
  for (let t = 0; t < 48; t++) {
    const ox = (t % 8) * 64, oy = Math.floor(t / 8) * 64;
    if (t === 8) {
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        const s = oidx(ox + x, oy + y), d = ((oy + y) * W + ox + x) * 4;
        out[d] = src.data[s]; out[d + 1] = src.data[s + 1]; out[d + 2] = src.data[s + 2]; out[d + 3] = src.data[s + 3];
      }
      continue;
    }
    if (GROUND.has(t)) {
      if (t > 7) {
        // Dirt/flagstone/bridge/wall/floor cells in rows 1-4 touch the cell edge on all sides.
        // Resample the clean centre so any rim from a neighbouring preview cell is dropped.
        for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
          const sx = ox + 10 + Math.floor((x * 44) / 64);
          const sy = oy + 16 + Math.floor((y * 38) / 64);
          const s = oidx(sx, sy), d = ((oy + y) * W + ox + x) * 4;
          out[d] = src.data[s]; out[d + 1] = src.data[s + 1]; out[d + 2] = src.data[s + 2]; out[d + 3] = 255;
        }
        continue;
      }
      let x0 = 64, y0 = 64, x1 = -1, y1 = -1;
      if (t === 4 || t === 5) {
        // Path and cobble cells carry a grass/matte fringe around the dirt; use the clean centre.
        x0 = 10; y0 = 24; x1 = 53; y1 = 59;
      } else {
        for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
          if (lum(ox + x, oy + y) > 35) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
        }
        x0 += 2; y0 += 2; x1 -= 2; y1 -= 2; // trim the 1-2px dark rim of the draft patch
      }
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        const sx = ox + x0 + Math.floor((x * (x1 - x0 + 1)) / 64);
        const sy = oy + y0 + Math.floor((y * (y1 - y0 + 1)) / 64);
        const s = oidx(sx, sy), d = ((oy + y) * W + ox + x) * 4;
        out[d] = src.data[s]; out[d + 1] = src.data[s + 1]; out[d + 2] = src.data[s + 2]; out[d + 3] = 255;
      }
    } else {
      for (let y = 0; y < 64; y++) for (let x = 0; x < 64; x++) {
        const s = oidx(ox + x, oy + y), d = ((oy + y) * W + ox + x) * 4;
        const transparent = clean[s + 3] === 0 || (matteLike(ox + x, oy + y) && (x < 3 || y > 61));
        out[d] = clean[s]; out[d + 1] = clean[s + 1]; out[d + 2] = clean[s + 2];
        out[d + 3] = transparent ? 0 : clean[s + 3];
      }
    }
  }
  fs.writeFileSync(path.join(OUT, 'tilesets', 'verdant-64.png'), encodePng(W, H, out));
  console.log('cleaned tilesets/verdant-64.png');
}

function cleanBuildings() {
  const cuts = { elder_hall: 490, inn_bram: 430, shop_tilda: 420 };
  for (const [name, cut] of Object.entries(cuts)) {
    const file = path.join(PACK, 'buildings', `${name}.png`);
    const im = decodePng(fs.readFileSync(file));
    let cleared = 0;
    for (let y = cut; y < im.height; y++) for (let x = 0; x < im.width; x++) {
      const o = (y * im.width + x) * 4 + 3;
      if (im.data[o] !== 0) { im.data[o] = 0; cleared++; }
    }
    fs.writeFileSync(path.join(OUT, 'buildings', `${name}.png`), encodePng(im.width, im.height, im.data));
    console.log(`cleaned buildings/${name}.png (${cleared} caption pixels cleared)`);
  }
}

cleanTileset();
cleanBuildings();
console.log('Done. Run `npm run build` so the production bundle picks up the cleaned PNGs.');
