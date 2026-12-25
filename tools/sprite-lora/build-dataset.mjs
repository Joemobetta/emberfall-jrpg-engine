#!/usr/bin/env node
/**
 * Build the Emberfall style LoRA training set from Navi's final unified art pack.
 *
 * Reads the character and monster art in public/assets (through data/art-manifest.json),
 * cuts every frame, scales it with nearest-neighbour to about 512 px, and writes one PNG
 * plus one caption .txt per crop into tools/sprite-lora/dataset/. Then zips the set.
 *
 * Included: 7 walk sheets (4x4 of 32x48), 7 portraits (96x96), the 3 animated enemy sheets
 * (256x256, 4x4 of 64x64, idle row 0 and attack row 2) and the 12 Bogey monster sheets
 * (256x128, 4x2 of 64x64).
 * Excluded: tilesets, props, buildings, UI, icons, backgrounds and the static reference
 * sheet sprites/enemies.png (its three cells are the first idle frame of the animated sheets).
 *
 * Run from the repo root:  node tools/sprite-lora/build-dataset.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { decodePng, encodePng, hexToRgb } from '../sprite-gen/lib/png.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const OUT_DIR = path.join(HERE, 'dataset');
const ZIP_NAME = 'emberfall-lora-dataset.zip';
const ZIP_PATH = path.join(HERE, ZIP_NAME);
const STATS_PATH = path.join(HERE, 'dataset-stats.json');
const MANIFEST_PATH = path.join(ROOT, 'data/art-manifest.json');

export const TRIGGER = 'emberfall_sprite';
export const STYLE_WORDS =
  'pixel art, twilight fantasy palette, 32-colour master palette, dark ink outline, flat stepped shading, hard edges, flat steel-grey background';
export const BG_HEX = '#6b7280'; // Steel Blue-Grey from data/palette.json
export const CANVAS = 512;

// Short, honest descriptions of each character (checked against the art in public/assets).
const CHARACTERS = {
  rin: ['Rin', 'a young hero with spiky brown hair and a teal cloak'],
  mira: ['Mira', 'a young witch with a wide blue pointed hat, long dark blue hair and a blue robe with gold trim'],
  tobin: ['Tobin', 'a bearded man with brown hair, a green shirt, a brown vest and a lantern at his belt'],
  sable: ['Sable', 'a hooded figure in a dark blue cloak with green lining and a small bell pendant'],
  elder: ['Elder Maren', 'an old woman with grey hair in a bun and a purple robe with gold trim'],
  shopkeep: ['Tilda', 'a smiling woman with a red-brown braid, a cream blouse and a rust apron'],
  innkeep: ['Bram', 'a bearded man with brown hair, a rust-brown tunic and a blue sash'],
};

const FACING = {
  down: 'facing toward the viewer',
  left: 'facing left',
  right: 'facing right',
  up: 'facing away from the viewer',
};

// Animated demo enemies: row 0 idle, row 2 attack (see data/art-manifest.json frames).
const ANIM_ENEMIES = {
  moss_slime: ['Moss Slime', 'a round moss-covered green slime with a leaf sprout on its head'],
  gloom_bat: ['Gloom Bat', 'a small dark violet bat with spread wings'],
  hollow_bellringer: ['Hollow Bellringer', 'a hooded figure in tattered indigo robes holding a brass bell'],
};

const TYPE_ORDER = ['walk', 'portrait', 'enemy-anim', 'monster'];

function cropRegion(img, x, y, w, h) {
  const out = new Uint8Array(w * h * 4);
  for (let row = 0; row < h; row++) {
    const src = ((y + row) * img.width + x) * 4;
    out.set(img.data.subarray(src, src + w * 4), row * w * 4);
  }
  return { width: w, height: h, data: out };
}

/** Nearest-neighbour whole-number upscale, centred on a flat 512x512 backdrop. */
function placeOnCanvas(crop, bg) {
  const factor = Math.max(1, Math.floor(CANVAS / Math.max(crop.width, crop.height)));
  const drawW = crop.width * factor;
  const drawH = crop.height * factor;
  const ox = Math.floor((CANVAS - drawW) / 2);
  const oy = Math.floor((CANVAS - drawH) / 2);
  const out = new Uint8Array(CANVAS * CANVAS * 4);
  const bgColor = new Uint8Array([bg.r, bg.g, bg.b, 255]);
  for (let i = 0; i < out.length; i += 4) out.set(bgColor, i);
  for (let sy = 0; sy < crop.height; sy++) {
    for (let sx = 0; sx < crop.width; sx++) {
      const o = (sy * crop.width + sx) * 4;
      if (crop.data[o + 3] < 128) continue; // transparent -> keep the flat backdrop
      for (let dy = 0; dy < factor; dy++) {
        const y = oy + sy * factor + dy;
        for (let dx = 0; dx < factor; dx++) {
          const x = ox + sx * factor + dx;
          const d = (y * CANVAS + x) * 4;
          out[d] = crop.data[o];
          out[d + 1] = crop.data[o + 1];
          out[d + 2] = crop.data[o + 2];
          out[d + 3] = 255;
        }
      }
    }
  }
  return { image: { width: CANVAS, height: CANVAS, data: out }, factor, drawW, drawH };
}

function readAsset(relPath) {
  const abs = path.join(ROOT, 'public', relPath.replace(/^\/assets\//, 'assets/'));
  if (!fs.existsSync(abs)) throw new Error(`Missing source image: ${abs}`);
  return { img: decodePng(fs.readFileSync(abs)), file: path.relative(ROOT, abs) };
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
const bg = hexToRgb(BG_HEX);
const entries = [];
const sources = new Map();

function addEntry({ name, type, file, caption, sourceFile, crop }) {
  if (!crop) throw new Error(`No crop built for ${name}`);
  entries.push({ name, type, file, caption, crop });
  const key = path.relative(ROOT, sourceFile);
  if (!sources.has(key)) sources.set(key, { file: key, crops: 0 });
  sources.get(key).crops += 1;
}

// --- 1. Walk sheets: 7 characters, 4x4 frames of 32x48 --------------------------------
for (const [id, asset] of Object.entries(manifest.assets)) {
  if (asset.kind !== 'sprite') continue;
  const [label, desc] = CHARACTERS[asset.key] ?? [asset.label ?? asset.key, 'a game character'];
  const { img, file } = readAsset(asset.path);
  const fw = asset.frameWidth;
  const fh = asset.frameHeight;
  for (let r = 0; r < asset.rows; r++) {
    const dir = asset.rowOrder[r];
    if (!FACING[dir]) throw new Error(`Unknown walk row ${dir} on ${id}`);
    for (let c = 0; c < asset.columns; c++) {
      const crop = cropRegion(img, c * fw, r * fh, fw, fh);
      const step = c === 0 ? 'standing' : `walking, frame ${c + 1} of ${asset.columns}`;
      addEntry({
        name: `walk-${asset.key}-${dir}-${c + 1}`,
        type: 'walk',
        file,
        caption: `${TRIGGER}, ${label}, ${desc}, ${FACING[dir]}, ${step}, ${STYLE_WORDS}`,
        sourceFile: path.join(ROOT, 'public', asset.path),
        crop,
      });
    }
  }
}

// --- 2. Portraits: 7 busts, 96x96 ------------------------------------------------------
for (const [id, asset] of Object.entries(manifest.assets)) {
  if (asset.kind !== 'portrait') continue;
  const [label, desc] = CHARACTERS[asset.key] ?? [asset.key, 'a game character'];
  const { img, file } = readAsset(asset.path);
  const crop = cropRegion(img, 0, 0, asset.frameWidth, asset.frameHeight);
  addEntry({
    name: `portrait-${asset.key}`,
    type: 'portrait',
    file,
    caption: `${TRIGGER}, bust portrait of ${label}, ${desc}, facing the viewer, ${STYLE_WORDS}`,
    sourceFile: path.join(ROOT, 'public', asset.path),
    crop,
  });
}

// --- 3. Animated enemy sheets: 3 monsters, 4x4 of 64x64, idle row 0 + attack row 2 ----
for (const [id, asset] of Object.entries(manifest.assets)) {
  if (asset.kind !== 'enemy' || !Array.isArray(asset.frames)) continue;
  const [label, desc] = ANIM_ENEMIES[asset.key] ?? [asset.label ?? asset.key, 'a game monster'];
  const { img, file } = readAsset(asset.path);
  const fw = asset.frameWidth;
  const fh = asset.frameHeight;
  const idle = new Set(asset.idleFrames ?? []);
  const attack = new Set(asset.attackFrames ?? []);
  const perPhase = idle.size;
  const seen = { idle: 0, attack: 0 };
  asset.frames.forEach((cell, i) => {
    if (cell.col < 0 || cell.row < 0 || (cell.col + 1) * fw > img.width || (cell.row + 1) * fh > img.height) {
      throw new Error(`Frame ${i} of ${id} is outside ${asset.path}`);
    }
    const phase = idle.has(i) ? 'idle' : attack.has(i) ? 'attack' : null;
    if (!phase) return;
    seen[phase] += 1;
    const crop = cropRegion(img, cell.col * fw, cell.row * fh, fw, fh);
    addEntry({
      name: `enemy-${asset.key}-${phase}-${seen[phase]}`,
      type: 'enemy-anim',
      file,
      caption: `${TRIGGER}, ${label}, ${desc}, ${phase} frame ${seen[phase]} of ${perPhase}, ${STYLE_WORDS}`,
      sourceFile: path.join(ROOT, 'public', asset.path),
      crop,
    });
  });
}

// --- 4. Bogey monster pack: 12 sheets, 4x2 of 64x64, one monster per cell ------------
for (const [id, asset] of Object.entries(manifest.assets)) {
  if (asset.kind !== 'enemy' || !asset.key.startsWith('mon-')) continue;
  if (typeof asset.col !== 'number' || typeof asset.row !== 'number') continue;
  const label = asset.label ?? asset.key;
  const { img, file } = readAsset(asset.path);
  const crop = cropRegion(img, asset.col * asset.frameWidth, asset.row * asset.frameHeight, asset.frameWidth, asset.frameHeight);
  addEntry({
    name: `enemy-${asset.key}`,
    type: 'monster',
    file,
    caption: `${TRIGGER}, ${label}, a full-body monster sprite in a neutral battle pose, ${STYLE_WORDS}`,
    sourceFile: path.join(ROOT, 'public', asset.path),
    crop,
  });
}

// --- Write the dataset -----------------------------------------------------------------
fs.rmSync(OUT_DIR, { recursive: true, force: true });
fs.mkdirSync(OUT_DIR, { recursive: true });

const typeCounts = {};
for (const entry of entries) {
  const placed = placeOnCanvas(entry.crop, bg);
  fs.writeFileSync(path.join(OUT_DIR, `${entry.name}.png`), encodePng(CANVAS, CANVAS, placed.image.data));
  fs.writeFileSync(path.join(OUT_DIR, `${entry.name}.txt`), `${entry.caption}\n`, 'utf8');
  typeCounts[entry.type] = (typeCounts[entry.type] ?? 0) + 1;
}

const files = fs.readdirSync(OUT_DIR).sort();
const sortedCounts = {};
for (const t of TYPE_ORDER) sortedCounts[t] = typeCounts[t] ?? 0;

const stats = {
  trigger: TRIGGER,
  styleWords: STYLE_WORDS,
  images: entries.length,
  captions: entries.length,
  types: sortedCounts,
  canvas: `${CANVAS}x${CANVAS}`,
  background: `${BG_HEX} Steel Blue-Grey (data/palette.json)`,
  scaling: 'whole-number nearest-neighbour (32x48 x10, 64x64 x8, 96x96 x5), centred on a flat canvas',
  excluded: [
    'tilesets', 'props', 'buildings', 'UI', 'icons', 'backgrounds',
    'sprites/enemies.png (static reference sheet: same first idle frame as the animated sheets)',
  ],
  sources: [...sources.values()].sort((a, b) => a.file.localeCompare(b.file)),
  zip: ZIP_NAME,
  generatedBy: 'tools/sprite-lora/build-dataset.mjs',
};
fs.writeFileSync(STATS_PATH, `${JSON.stringify(stats, null, 2)}\n`, 'utf8');

// --- Zip the set (flat, images and captions together) ---------------------------------
fs.rmSync(ZIP_PATH, { force: true });
execFileSync('zip', ['-X', '-9', '-q', ZIP_PATH, ...files], { cwd: OUT_DIR });

const zipMb = (fs.statSync(ZIP_PATH).size / (1024 * 1024)).toFixed(2);
console.log(`dataset: ${entries.length} images + ${entries.length} captions`);
for (const t of TYPE_ORDER) console.log(`  ${t.padEnd(10)} ${String(sortedCounts[t]).padStart(3)}`);
console.log(`zip: ${path.relative(ROOT, ZIP_PATH)} (${zipMb} MB, ${files.length} files)`);
console.log(`stats: ${path.relative(ROOT, STATS_PATH)}`);
