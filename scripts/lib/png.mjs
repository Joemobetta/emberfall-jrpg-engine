/**
 * Minimal PNG reader for the style checker (no external packages).
 * Supports non-interlaced 8-bit PNGs: RGB, RGBA, grey, grey+alpha and indexed colour.
 */
import zlib from 'node:zlib';

function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

/** Decode a PNG buffer into { width, height, data } where data is RGBA (4 bytes per pixel). */
export function decodePng(buffer) {
  if (!Buffer.isBuffer(buffer)) buffer = Buffer.from(buffer);
  if (buffer.length < 33 || buffer.readUInt32BE(0) !== 0x89504e47 || buffer.readUInt32BE(4) !== 0x0d0a1a0a) {
    throw new Error('Not a PNG file');
  }
  let width = 0;
  let height = 0;
  let bitDepth = 0;
  let colorType = 0;
  let interlace = 0;
  let palette = null;
  let transparency = null;
  const idat = [];
  let pos = 8;
  while (pos + 8 <= buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    const end = start + len;
    if (end > buffer.length) throw new Error('Truncated PNG chunk');
    if (type === 'IHDR') {
      width = buffer.readUInt32BE(start);
      height = buffer.readUInt32BE(start + 4);
      bitDepth = buffer[start + 8];
      colorType = buffer[start + 9];
      interlace = buffer[start + 12];
    } else if (type === 'PLTE') {
      palette = buffer.subarray(start, end);
    } else if (type === 'tRNS') {
      transparency = buffer.subarray(start, end);
    } else if (type === 'IDAT') {
      idat.push(buffer.subarray(start, end));
    } else if (type === 'IEND') {
      break;
    }
    pos = end + 4;
  }
  if (!width || !height) throw new Error('PNG has no IHDR');
  if (interlace !== 0) throw new Error('Interlaced PNG is not supported');
  if (bitDepth !== 8) throw new Error(`PNG bit depth ${bitDepth} is not supported (8-bit expected)`);
  const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
  if (!channels) throw new Error(`PNG colour type ${colorType} is not supported`);
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) throw new Error('PNG pixel data is truncated');
  const pixels = Buffer.alloc(stride * height);
  let src = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[src++];
    const rowStart = y * stride;
    const prevStart = rowStart - stride;
    for (let x = 0; x < stride; x++) {
      const value = raw[src++];
      const left = x >= channels ? pixels[rowStart + x - channels] : 0;
      const up = y > 0 ? pixels[prevStart + x] : 0;
      const upLeft = y > 0 && x >= channels ? pixels[prevStart + x - channels] : 0;
      let out;
      if (filter === 0) out = value;
      else if (filter === 1) out = (value + left) & 0xff;
      else if (filter === 2) out = (value + up) & 0xff;
      else if (filter === 3) out = (value + ((left + up) >> 1)) & 0xff;
      else if (filter === 4) out = (value + paeth(left, up, upLeft)) & 0xff;
      else throw new Error(`Unsupported PNG filter ${filter}`);
      pixels[rowStart + x] = out;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    let r = 0, g = 0, b = 0, a = 255;
    const o = i * channels;
    if (colorType === 6) {
      r = pixels[o]; g = pixels[o + 1]; b = pixels[o + 2]; a = pixels[o + 3];
    } else if (colorType === 2) {
      r = pixels[o]; g = pixels[o + 1]; b = pixels[o + 2];
      if (transparency && transparency.length >= 6) {
        const tr = transparency.readUInt16BE(0), tg = transparency.readUInt16BE(2), tb = transparency.readUInt16BE(4);
        if (r === tr && g === tg && b === tb) a = 0;
      }
    } else if (colorType === 0) {
      r = g = b = pixels[o];
      if (transparency && transparency.length >= 2 && r === transparency.readUInt16BE(0)) a = 0;
    } else if (colorType === 4) {
      r = g = b = pixels[o]; a = pixels[o + 1];
    } else if (colorType === 3) {
      const idx = pixels[o];
      if (!palette || idx * 3 + 2 >= palette.length) throw new Error('PNG palette index out of range');
      r = palette[idx * 3]; g = palette[idx * 3 + 1]; b = palette[idx * 3 + 2];
      if (transparency && idx < transparency.length) a = transparency[idx];
    }
    const d = i * 4;
    data[d] = r; data[d + 1] = g; data[d + 2] = b; data[d + 3] = a;
  }
  return { width, height, data };
}

let crcTable = null;
function crc32(buf) {
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let n = 0; n < 256; n++) {
      let c = n;
      for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      crcTable[n] = c >>> 0;
    }
  }
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** Encode an RGBA pixel buffer as a non-interlaced 8-bit PNG. */
export function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    Buffer.from(rgba.buffer, rgba.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

/** Hex string "#rrggbb" from r, g, b numbers. */
export function rgbToHex(r, g, b) {
  return '#' + [r, g, b].map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
}

/** Parse "#rrggbb" into { r, g, b } (null when invalid). */
export function hexToRgb(hex) {
  if (typeof hex !== 'string') return null;
  const m = /^#?([0-9a-fA-F]{6})$/.exec(hex.trim());
  if (!m) return null;
  const n = parseInt(m[1], 16);
  return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
}
