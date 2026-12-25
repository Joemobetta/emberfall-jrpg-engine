import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng, decodePng, hexToRgb } from '../lib/png.mjs';
import {
  boxDownscale,
  mapToPalette,
  cutout,
  sliceGrid,
  parsePaletteColors,
  makeContactSheet,
  resizeNearest,
} from '../lib/image.mjs';
import { buildPrompt, sanitizeName, readDotEnv, parseArgs, STYLE_PHRASES } from '../sprite-gen.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..');

/** Build a generated RGBA test image from a pixel callback: (x, y) => [r, g, b, a?]. */
function makeImage(width, height, pixel) {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const [r, g, b, a = 255] = pixel(x, y);
      const o = (y * width + x) * 4;
      data[o] = r; data[o + 1] = g; data[o + 2] = b; data[o + 3] = a;
    }
  }
  return { width, height, data };
}

function pixelAt(img, x, y) {
  const o = (y * img.width + x) * 4;
  return [img.data[o], img.data[o + 1], img.data[o + 2], img.data[o + 3]];
}

test('PNG encode/decode round-trips an RGBA test image', () => {
  const img = makeImage(6, 4, (x, y) => [x * 40, y * 60, (x + y) * 20, x === 5 ? 0 : 255]);
  const decoded = decodePng(encodePng(img.width, img.height, img.data));
  assert.equal(decoded.width, 6);
  assert.equal(decoded.height, 4);
  assert.deepEqual(Array.from(decoded.data), Array.from(img.data));
});

test('boxDownscale keeps the aspect ratio and averages each region', () => {
  // 8x8: left half red, right half blue, with a white top-left 4x4 block.
  const img = makeImage(8, 8, (x, y) => {
    if (x < 4 && y < 4) return [255, 255, 255, 255];
    return x < 4 ? [255, 0, 0, 255] : [0, 0, 255, 255];
  });
  const small = boxDownscale(img, 4);
  assert.equal(small.width, 4);
  assert.equal(small.height, 4);
  // Top-left output pixel sits inside the white block.
  assert.deepEqual(pixelAt(small, 0, 0), [255, 255, 255, 255]);
  // Top-right output pixel is solid blue.
  assert.deepEqual(pixelAt(small, 3, 0), [0, 0, 255, 255]);
  // Bottom-left output pixel is solid red.
  assert.deepEqual(pixelAt(small, 0, 3), [255, 0, 0, 255]);
  // A 2x2 block of two red and two blue pixels averages to purple in one pixel.
  const mixed = makeImage(2, 2, (x) => (x === 0 ? [255, 0, 0, 255] : [0, 0, 255, 255]));
  const one = boxDownscale(mixed, 1);
  assert.equal(one.width, 1);
  assert.equal(one.height, 1);
  assert.deepEqual(pixelAt(one, 0, 0), [128, 0, 128, 255]);
  // A non-square image scales by its longest side.
  const wide = makeImage(8, 4, () => [10, 20, 30, 255]);
  const wideSmall = boxDownscale(wide, 4);
  assert.equal(wideSmall.width, 4);
  assert.equal(wideSmall.height, 2);
  // Images already small enough are unchanged.
  const same = boxDownscale(wideSmall, 64);
  assert.equal(same.width, 4);
  assert.equal(same.height, 2);
});

test('mapToPalette maps every opaque pixel to the nearest palette colour and keeps alpha', () => {
  const colors = parsePaletteColors(['#000000', '#ffffff', '#ff0000']);
  const img = makeImage(4, 1, (x) => [
    [10, 10, 10, 255],
    [240, 240, 240, 255],
    [200, 30, 30, 255],
    [12, 34, 56, 0],
  ][x]);
  const mapped = mapToPalette(img, ['#000000', '#ffffff', '#ff0000']);
  assert.deepEqual(pixelAt(mapped, 0, 0), [0, 0, 0, 255]);
  assert.deepEqual(pixelAt(mapped, 1, 0), [255, 255, 255, 255]);
  assert.deepEqual(pixelAt(mapped, 2, 0), [255, 0, 0, 255]);
  // Transparent pixel is left untouched.
  assert.deepEqual(pixelAt(mapped, 3, 0), [12, 34, 56, 0]);
  assert.equal(colors.length, 3);
  // Source image is not modified.
  assert.deepEqual(pixelAt(img, 0, 0), [10, 10, 10, 255]);
});

test('mapToPalette works with the real game palette data/palette.json', () => {
  const palette = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, 'data', 'palette.json'), 'utf8'));
  const allowed = new Set(palette.colors.map((c) => c.hex.toLowerCase()));
  assert.equal(allowed.size, 32);
  const img = makeImage(2, 2, (x, y) => (x + y) % 2 === 0 ? [200, 10, 10, 255] : [253, 245, 250, 255]);
  const mapped = mapToPalette(img, palette.colors);
  for (let i = 0; i < mapped.width * mapped.height; i++) {
    const o = i * 4;
    const hex = '#' + [mapped.data[o], mapped.data[o + 1], mapped.data[o + 2]]
      .map((v) => v.toString(16).padStart(2, '0')).join('');
    assert.ok(allowed.has(hex), `colour ${hex} is not in data/palette.json`);
  }
  // Near-white snaps to Moon White (#e8e8f0), the nearest entry in the current palette.
  const [wr, wg, wb] = pixelAt(mapped, 1, 0);
  assert.deepEqual({ r: wr, g: wg, b: wb }, hexToRgb('#e8e8f0'));
});

test('cutout floods the plain background from the corners and leaves the subject', () => {
  const bg = [240, 240, 240];
  const img = makeImage(7, 7, (x, y) => {
    // 3x3 red subject in the middle, plus a separate 1 px red dot at (1, 5).
    if (x >= 2 && x <= 4 && y >= 2 && y <= 4) return [200, 20, 20, 255];
    if (x === 1 && y === 5) return [200, 20, 20, 255];
    return [...bg, 255];
  });
  const result = cutout(img, 20);
  // Corners and outer background become transparent.
  assert.equal(pixelAt(result, 0, 0)[3], 0);
  assert.equal(pixelAt(result, 0, 6)[3], 0);
  assert.equal(pixelAt(result, 6, 0)[3], 0);
  assert.equal(pixelAt(result, 6, 6)[3], 0);
  assert.equal(pixelAt(result, 1, 1)[3], 0);
  // Subject and the separate dot stay opaque.
  assert.deepEqual(pixelAt(result, 3, 3), [200, 20, 20, 255]);
  assert.deepEqual(pixelAt(result, 1, 5), [200, 20, 20, 255]);
  // Source is not modified.
  assert.equal(pixelAt(img, 0, 0)[3], 255);
});

test('cutout stops at colours outside the tolerance and on a non-matching border', () => {
  // Background has a slight colour shift within tolerance on the right side.
  const img = makeImage(4, 4, (x) => x < 2 ? [250, 250, 250, 255] : [235, 240, 245, 255]);
  const result = cutout(img, 30);
  for (let x = 0; x < 4; x++) assert.equal(pixelAt(result, x, 0)[3], 0, 'pixel x=' + x + ' should be transparent');

  // Dark border around a light centre: the centre must stay opaque.
  const framed = makeImage(5, 5, (x, y) => x === 0 || y === 0 || x === 4 || y === 4
    ? [10, 10, 10, 255]
    : [250, 250, 250, 255]);
  const framedResult = cutout(framed, 20);
  assert.equal(pixelAt(framedResult, 0, 0)[3], 0);
  assert.equal(pixelAt(framedResult, 2, 2)[3], 255);
});

test('sliceGrid cuts into row-major cells with the right pixels and metadata', () => {
  // 8x6 image: pixel colour encodes x * 10 + y.
  const img = makeImage(8, 6, (x, y) => [x * 10, y * 10, 0, 255]);
  const grid = sliceGrid(img, 4, 2);
  assert.equal(grid.cols, 4);
  assert.equal(grid.rows, 2);
  assert.equal(grid.count, 8);
  assert.equal(grid.cellWidth, 2);
  assert.equal(grid.cellHeight, 3);
  assert.equal(grid.frames.length, 8);
  // Frame 5 is row 1, col 1: source starts at (2, 3).
  const frame5 = grid.frames[5];
  assert.equal(frame5.index, 5);
  assert.equal(frame5.col, 1);
  assert.equal(frame5.row, 1);
  const [r, g, b, a] = pixelAt(frame5, 0, 0);
  assert.deepEqual([r, g, b, a], [20, 30, 0, 255]);
  const [r2, g2] = pixelAt(frame5, 1, 2);
  assert.deepEqual([r2, g2], [30, 50]);
  // A grid that does not divide the size throws a clear error.
  assert.throws(() => sliceGrid(img, 3, 2), /cannot be cut/);
});

test('resizeNearest and makeContactSheet build a labelled sheet without errors', () => {
  const red = makeImage(8, 8, () => [200, 20, 20, 255]);
  const blue = makeImage(4, 8, () => [20, 20, 200, 255]);
  const up = resizeNearest(red, 16, 16);
  assert.equal(up.width, 16);
  assert.deepEqual(pixelAt(up, 15, 15), [200, 20, 20, 255]);
  const sheet = makeContactSheet([{ name: 'moss-slime', image: red }, { name: 'herb', image: blue }], { cellSize: 64 });
  assert.ok(sheet.width > 0 && sheet.height > 0);
  // Sheet is opaque everywhere it was painted (dark background).
  assert.equal(sheet.data[3], 255);
});

test('buildPrompt prepends the style phrase for each kind', () => {
  for (const kind of Object.keys(STYLE_PHRASES)) {
    const prompt = buildPrompt('a moss slime', kind);
    assert.ok(prompt.startsWith(STYLE_PHRASES[kind]));
    assert.ok(prompt.endsWith('a moss slime'));
    assert.match(prompt, /top-down 16-bit snes-style JRPG pixel art/);
    assert.match(prompt, /flat shading, dark outline, single subject, plain solid background/);
  }
  assert.equal(buildPrompt('plain prompt', null), 'plain prompt');
  assert.throws(() => buildPrompt('x', 'dragon'), /Unknown kind/);
});

test('parseArgs handles all flags, --cutout tolerance and --dry-run', () => {
  const args = parseArgs([
    '--prompt', 'a slime', '--kind', 'monster', '--model', 'm', '--steps', '2',
    '--out', 'tmp/out', '--pixel', '64', '--palette', 'data/palette.json',
    '--cutout', '48', '--sheet', '4x4', '--dry-run',
  ]);
  assert.equal(args.prompt, 'a slime');
  assert.equal(args.kind, 'monster');
  assert.equal(args.model, 'm');
  assert.equal(args.steps, 2);
  assert.equal(args.out, 'tmp/out');
  assert.equal(args.pixel, 64);
  assert.equal(args.palette, 'data/palette.json');
  assert.equal(args.cutout, 48);
  assert.deepEqual(args.sheet, { cols: 4, rows: 4 });
  assert.equal(args.dryRun, true);

  const defaults = parseArgs(['--prompt', 'x', '--cutout']);
  assert.equal(defaults.model, '@cf/black-forest-labs/flux-1-schnell');
  assert.equal(defaults.steps, 4);
  assert.equal(defaults.pixel, null);
  assert.equal(defaults.cutout, 32);
  assert.equal(defaults.sheet, null);

  assert.throws(() => parseArgs(['--prompt', 'x', '--kind', 'dragon']), /Unknown kind/);
  assert.throws(() => parseArgs(['--prompt', 'x', '--sheet', 'four']), /COLSxROWS/);
  assert.throws(() => parseArgs(['--prompt', 'x', '--pixel', '0']), /--pixel/);
  assert.throws(() => parseArgs(['--prompt', 'x', '--bogus']), /Unknown argument/);
});

test('readDotEnv reads KEY=VALUE lines and ignores comments and quotes', () => {
  const dir = fs.mkdtempSync(path.join(process.env.TMPDIR || '/tmp', 'sprite-gen-test-'));
  const file = path.join(dir, '.env');
  fs.writeFileSync(file, '# comment\nCF_ACCOUNT_ID=abc123\nCF_API_TOKEN="secret-token"\nexport OTHER=\'x\'\n');
  const env = readDotEnv(file);
  assert.deepEqual(env, { CF_ACCOUNT_ID: 'abc123', CF_API_TOKEN: 'secret-token', OTHER: 'x' });
  assert.deepEqual(readDotEnv(path.join(dir, 'missing.env')), {});
  fs.rmSync(dir, { recursive: true, force: true });
});

test('sanitizeName keeps names safe for file paths', () => {
  assert.equal(sanitizeName('moss slime'), 'moss-slime');
  assert.equal(sanitizeName('../evil/name'), 'evil-name');
  assert.equal(sanitizeName('herb_pouch-1'), 'herb_pouch-1');
  assert.throws(() => sanitizeName('...'), /Invalid image name/);
});
