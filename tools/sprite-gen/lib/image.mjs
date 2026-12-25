/**
 * Image helpers for the sprite generator: decode, box-downscale, palette mapping,
 * background cutout, grid slicing and contact sheets. All operations use RGBA
 * buffers ({ width, height, data }) and do not touch the network.
 */
import jpeg from 'jpeg-js';
import { decodePng, encodePng, hexToRgb } from './png.mjs';

/** Decode a JPEG or PNG buffer into { width, height, data: Uint8Array RGBA }. */
export function decodeImage(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length >= 8 && buf.readUInt32BE(0) === 0x89504e47 && buf.readUInt32BE(4) === 0x0d0a1a0a) {
    return decodePng(buf);
  }
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    // jpeg-js returns width, height and RGBA data.
    const decoded = jpeg.decode(buf, { useTArray: true, formatAsRGBA: true });
    return { width: decoded.width, height: decoded.height, data: decoded.data };
  }
  throw new Error('Unsupported image format (expected JPEG or PNG).');
}

/** Encode an RGBA image as a PNG buffer. */
export function encodeImage(img) {
  return encodePng(img.width, img.height, img.data);
}

function makeImage(width, height) {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

/**
 * Box-filter resize to an exact pixel size. Averages each source region,
 * weighted by alpha, so transparent areas do not darken the edges.
 */
export function resizeBox(img, newWidth, newHeight) {
  const { width, height, data } = img;
  if (newWidth === width && newHeight === height) {
    return { width, height, data: new Uint8Array(data) };
  }
  const out = makeImage(newWidth, newHeight);
  const sx = width / newWidth;
  const sy = height / newHeight;
  for (let oy = 0; oy < newHeight; oy++) {
    const y0 = Math.floor(oy * sy);
    const y1 = Math.max(y0 + 1, Math.floor((oy + 1) * sy));
    for (let ox = 0; ox < newWidth; ox++) {
      const x0 = Math.floor(ox * sx);
      const x1 = Math.max(x0 + 1, Math.floor((ox + 1) * sx));
      let r = 0, g = 0, b = 0, a = 0;
      let count = 0;
      for (let y = y0; y < y1 && y < height; y++) {
        for (let x = x0; x < x1 && x < width; x++) {
          const i = (y * width + x) * 4;
          const alpha = data[i + 3];
          r += data[i] * alpha;
          g += data[i + 1] * alpha;
          b += data[i + 2] * alpha;
          a += alpha;
          count++;
        }
      }
      const o = (oy * newWidth + ox) * 4;
      if (a > 0) {
        out.data[o] = Math.round(r / a);
        out.data[o + 1] = Math.round(g / a);
        out.data[o + 2] = Math.round(b / a);
        out.data[o + 3] = Math.round(a / count);
      }
    }
  }
  return out;
}

/**
 * Box-downscale so the longest side equals maxSize (aspect ratio kept).
 * Images already at or below maxSize are returned unchanged.
 */
export function boxDownscale(img, maxSize) {
  if (!Number.isInteger(maxSize) || maxSize < 1) {
    throw new Error(`Pixel size must be a positive integer (got ${maxSize}).`);
  }
  const longest = Math.max(img.width, img.height);
  if (longest <= maxSize) return { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  const scale = maxSize / longest;
  const newWidth = Math.max(1, Math.round(img.width * scale));
  const newHeight = Math.max(1, Math.round(img.height * scale));
  return resizeBox(img, newWidth, newHeight);
}

/** Nearest-neighbour resize, used for contact-sheet previews of pixel art. */
export function resizeNearest(img, newWidth, newHeight) {
  const out = makeImage(newWidth, newHeight);
  for (let y = 0; y < newHeight; y++) {
    const srcY = Math.min(img.height - 1, Math.floor(((y + 0.5) * img.height) / newHeight));
    for (let x = 0; x < newWidth; x++) {
      const srcX = Math.min(img.width - 1, Math.floor(((x + 0.5) * img.width) / newWidth));
      const s = (srcY * img.width + srcX) * 4;
      const d = (y * newWidth + x) * 4;
      out.data[d] = img.data[s];
      out.data[d + 1] = img.data[s + 1];
      out.data[d + 2] = img.data[s + 2];
      out.data[d + 3] = img.data[s + 3];
    }
  }
  return out;
}

/** Parse palette colours from hex strings or { hex } objects. */
export function parsePaletteColors(colors) {
  const parsed = [];
  for (const entry of colors) {
    const hex = typeof entry === 'string' ? entry : entry?.hex;
    const rgb = hexToRgb(hex);
    if (!rgb) throw new Error(`Invalid palette colour: ${JSON.stringify(hex)}`);
    parsed.push(rgb);
  }
  if (parsed.length === 0) throw new Error('Palette has no colours.');
  return parsed;
}

/**
 * Map every opaque pixel to the nearest palette colour (Euclidean RGB distance).
 * Alpha is kept as is. Transparent pixels are left alone.
 */
export function mapToPalette(img, colors) {
  const palette = parsePaletteColors(colors);
  const out = { width: img.width, height: img.height, data: new Uint8Array(img.data) };
  const cache = new Map();
  for (let i = 0; i < out.data.length; i += 4) {
    if (out.data[i + 3] === 0) continue;
    const r = out.data[i], g = out.data[i + 1], b = out.data[i + 2];
    const key = (r << 16) | (g << 8) | b;
    let best = cache.get(key);
    if (!best) {
      let bestDist = Infinity;
      for (const c of palette) {
        const dr = r - c.r, dg = g - c.g, db = b - c.b;
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          best = c;
        }
      }
      cache.set(key, best);
    }
    out.data[i] = best.r;
    out.data[i + 1] = best.g;
    out.data[i + 2] = best.b;
  }
  return out;
}

/**
 * Make the plain background transparent: flood-fill inward from all four corners,
 * clearing pixels whose RGB distance from that corner's colour is within tolerance.
 * Touched pixels that do not match stop the flood, so interior art stays opaque.
 */
export function cutout(img, tolerance = 32) {
  const { width, height } = img;
  const out = { width, height, data: new Uint8Array(img.data) };
  const data = out.data;
  const seen = new Uint8Array(width * height);
  const tol2 = tolerance * tolerance;
  const corners = [
    [0, 0],
    [width - 1, 0],
    [0, height - 1],
    [width - 1, height - 1],
  ];
  for (const [cx, cy] of corners) {
    const start = cy * width + cx;
    if (seen[start] || data[start * 4 + 3] === 0) continue;
    const sr = data[start * 4], sg = data[start * 4 + 1], sb = data[start * 4 + 2];
    const stack = [start];
    seen[start] = 1;
    while (stack.length > 0) {
      const idx = stack.pop();
      const o = idx * 4;
      if (data[o + 3] === 0) continue;
      const dr = data[o] - sr, dg = data[o + 1] - sg, db = data[o + 2] - sb;
      if (dr * dr + dg * dg + db * db > tol2) continue;
      data[o + 3] = 0;
      const x = idx % width;
      const y = (idx - x) / width;
      const neighbours = [];
      if (x > 0) neighbours.push(idx - 1);
      if (x < width - 1) neighbours.push(idx + 1);
      if (y > 0) neighbours.push(idx - width);
      if (y < height - 1) neighbours.push(idx + width);
      for (const n of neighbours) {
        if (!seen[n]) {
          seen[n] = 1;
          stack.push(n);
        }
      }
    }
  }
  return out;
}

/**
 * Cut an image into a cols x rows grid of equal cells, in row-major order.
 * Throws when the image size is not divisible by the grid.
 */
export function sliceGrid(img, cols, rows) {
  if (!Number.isInteger(cols) || !Number.isInteger(rows) || cols < 1 || rows < 1) {
    throw new Error(`Sheet grid must be positive integers like 4x4 (got ${cols}x${rows}).`);
  }
  if (img.width % cols !== 0 || img.height % rows !== 0) {
    throw new Error(
      `Image ${img.width}x${img.height} cannot be cut into ${cols}x${rows} equal cells. ` +
        'Choose a grid that divides the image size (for example --pixel 64 --sheet 4x4).',
    );
  }
  const cellWidth = img.width / cols;
  const cellHeight = img.height / rows;
  const frames = [];
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const data = new Uint8Array(cellWidth * cellHeight * 4);
      for (let y = 0; y < cellHeight; y++) {
        const src = ((row * cellHeight + y) * img.width + col * cellWidth) * 4;
        data.set(img.data.subarray(src, src + cellWidth * 4), y * cellWidth * 4);
      }
      frames.push({
        index: frames.length,
        col,
        row,
        x: col * cellWidth,
        y: row * cellHeight,
        width: cellWidth,
        height: cellHeight,
        data,
      });
    }
  }
  return { cols, rows, count: cols * rows, cellWidth, cellHeight, frames };
}

// Tiny 5x7 bitmap font for contact-sheet labels (lowercase, digits, dash, underscore, dot).
const FONT = {
  a: ['01110', '10001', '00001', '01111', '10001', '10001', '01111'],
  b: ['10000', '10000', '10110', '11001', '10001', '10001', '11110'],
  c: ['01110', '10001', '10000', '10000', '10001', '10001', '01110'],
  d: ['00001', '00001', '01101', '10011', '10001', '10001', '01111'],
  e: ['01110', '10001', '11111', '10000', '10001', '10001', '01110'],
  f: ['00110', '01001', '01000', '11100', '01000', '01000', '01000'],
  g: ['01111', '10001', '10001', '01111', '00001', '00001', '01110'],
  h: ['10000', '10000', '10110', '11001', '10001', '10001', '10001'],
  i: ['00100', '00000', '01100', '00100', '00100', '00100', '01110'],
  j: ['00010', '00000', '00110', '00010', '00010', '10010', '01100'],
  k: ['10000', '10010', '10100', '11000', '10100', '10010', '10001'],
  l: ['01100', '00100', '00100', '00100', '00100', '00100', '01110'],
  m: ['00000', '11010', '10101', '10101', '10001', '10001', '10001'],
  n: ['00000', '10110', '11001', '10001', '10001', '10001', '10001'],
  o: ['00000', '01110', '10001', '10001', '10001', '10001', '01110'],
  p: ['00000', '11110', '10001', '10001', '11110', '10000', '10000'],
  q: ['00000', '01101', '10011', '10001', '01111', '00001', '00001'],
  r: ['00000', '10110', '11001', '10000', '10000', '10000', '10000'],
  s: ['00000', '01111', '10000', '01110', '00001', '10001', '01110'],
  t: ['01000', '11100', '01000', '01000', '01000', '01001', '00110'],
  u: ['00000', '10001', '10001', '10001', '10001', '10011', '01101'],
  v: ['00000', '10001', '10001', '10001', '10001', '01010', '00100'],
  w: ['00000', '10001', '10001', '10101', '10101', '10101', '01010'],
  x: ['00000', '10001', '01010', '00100', '01010', '10001', '00000'],
  y: ['00000', '10001', '10001', '01111', '00001', '00001', '01110'],
  z: ['00000', '11111', '00010', '00100', '01000', '10000', '11111'],
  0: ['01110', '10001', '10011', '10101', '11001', '10001', '01110'],
  1: ['00100', '01100', '00100', '00100', '00100', '00100', '01110'],
  2: ['01110', '10001', '00001', '00010', '00100', '01000', '11111'],
  3: ['11110', '00001', '00001', '01110', '00001', '00001', '11110'],
  4: ['00010', '00110', '01010', '10010', '11111', '00010', '00010'],
  5: ['11111', '10000', '11110', '00001', '00001', '10001', '01110'],
  6: ['00110', '01000', '10000', '11110', '10001', '10001', '01110'],
  7: ['11111', '00001', '00010', '00100', '01000', '01000', '01000'],
  8: ['01110', '10001', '10001', '01110', '10001', '10001', '01110'],
  9: ['01110', '10001', '10001', '01111', '00001', '00010', '01100'],
  '-': ['00000', '00000', '00000', '11111', '00000', '00000', '00000'],
  _: ['00000', '00000', '00000', '00000', '00000', '00000', '11111'],
  '.': ['00000', '00000', '00000', '00000', '00000', '00110', '00110'],
  ' ': ['00000', '00000', '00000', '00000', '00000', '00000', '00000'],
};

const LABEL_HEIGHT = 9;
const LABEL_GAP = 6;
const PAD = 12;
const BG = [15, 16, 49, 255];       // Abyss Ink
const LABEL_COLOR = [244, 204, 152, 255]; // Warm Cream

function setPixel(img, x, y, rgba) {
  if (x < 0 || y < 0 || x >= img.width || y >= img.height) return;
  const o = (y * img.width + x) * 4;
  const srcA = rgba[3] / 255;
  if (srcA >= 1) {
    img.data[o] = rgba[0]; img.data[o + 1] = rgba[1]; img.data[o + 2] = rgba[2]; img.data[o + 3] = 255;
    return;
  }
  if (srcA <= 0) return;
  const dstA = img.data[o + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  img.data[o] = Math.round((rgba[0] * srcA + img.data[o] * dstA * (1 - srcA)) / outA);
  img.data[o + 1] = Math.round((rgba[1] * srcA + img.data[o + 1] * dstA * (1 - srcA)) / outA);
  img.data[o + 2] = Math.round((rgba[2] * srcA + img.data[o + 2] * dstA * (1 - srcA)) / outA);
  img.data[o + 3] = Math.round(outA * 255);
}

function drawText(img, text, x, y, color) {
  let cursor = x;
  for (const rawChar of String(text).toLowerCase()) {
    const glyph = FONT[rawChar] ?? FONT[' '];
    for (let gy = 0; gy < glyph.length; gy++) {
      for (let gx = 0; gx < 5; gx++) {
        if (glyph[gy][gx] === '1') setPixel(img, cursor + gx, y + gy, color);
      }
    }
    cursor += 6;
  }
}

/**
 * Build a contact sheet with every image in a grid, on a dark background.
 * Each image is fit into a square cell (pixel art is scaled with nearest-neighbour)
 * and labelled with its name underneath.
 */
export function makeContactSheet(items, options = {}) {
  const count = items.length;
  if (count === 0) throw new Error('Contact sheet needs at least one image.');
  const cellSize = options.cellSize ?? 192;
  const cols = Math.min(options.maxCols ?? Math.ceil(Math.sqrt(count)), count);
  const rows = Math.ceil(count / cols);
  const box = cellSize;
  const cellW = box + PAD * 2;
  const cellH = box + PAD * 2 + LABEL_HEIGHT + LABEL_GAP;
  const sheet = makeImage(cols * cellW, rows * cellH);
  for (let i = 0; i < sheet.data.length; i += 4) {
    sheet.data[i] = BG[0]; sheet.data[i + 1] = BG[1]; sheet.data[i + 2] = BG[2]; sheet.data[i + 3] = 255;
  }
  items.forEach((item, i) => {
    const cellX = (i % cols) * cellW;
    const cellY = Math.floor(i / cols) * cellH;
    const img = item.image;
    const scale = Math.min(box / img.width, box / img.height);
    let drawW, drawH, scaled;
    if (scale < 1) {
      drawW = Math.max(1, Math.round(img.width * scale));
      drawH = Math.max(1, Math.round(img.height * scale));
      scaled = resizeBox(img, drawW, drawH);
    } else {
      // Keep crisp pixels: use a whole-number scale when there is room.
      const intScale = Math.max(1, Math.floor(scale));
      drawW = img.width * intScale;
      drawH = img.height * intScale;
      scaled = resizeNearest(img, drawW, drawH);
    }
    const dx = cellX + Math.floor((cellW - drawW) / 2);
    const dy = cellY + PAD + Math.floor((box - drawH) / 2);
    for (let y = 0; y < drawH; y++) {
      for (let x = 0; x < drawW; x++) {
        const o = (y * drawW + x) * 4;
        setPixel(sheet, dx + x, dy + y, [
          scaled.data[o], scaled.data[o + 1], scaled.data[o + 2], scaled.data[o + 3],
        ]);
      }
    }
    const label = String(item.name ?? `frame-${i}`);
    const maxChars = Math.floor((cellW - 8) / 6);
    const shown = label.length > maxChars ? label.slice(0, Math.max(1, maxChars - 1)) + '.' : label;
    drawText(sheet, shown, cellX + 6, cellY + cellH - LABEL_HEIGHT - 4, LABEL_COLOR);
  });
  return sheet;
}
