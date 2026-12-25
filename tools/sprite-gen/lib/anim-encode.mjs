/**
 * Animated preview encoders for the Sprite Studio animator (no external packages).
 * - encodeApng: animated PNG with exact per-frame delays (milliseconds) and palette alpha.
 * - encodeGif: GIF89a with a shared palette, one transparent index and looping forever.
 * Both take frames as { width, height, data: Uint8Array RGBA } of the same size.
 */
import zlib from 'node:zlib';

// ---------------------------------------------------------------------------
// APNG
// ---------------------------------------------------------------------------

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

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

/** APNG frame control block (26 bytes). */
function fctl(seq, width, height, delayMs) {
  const d = Buffer.alloc(26);
  d.writeUInt32BE(seq >>> 0, 0);
  d.writeUInt32BE(width >>> 0, 4);
  d.writeUInt32BE(height >>> 0, 8);
  d.writeUInt32BE(0, 12); // x offset
  d.writeUInt32BE(0, 16); // y offset
  // Delay in milliseconds as num/den. 0/0 and 0/100 are both "as fast as possible", so keep num >= 1.
  d.writeUInt16BE(Math.max(1, Math.round(delayMs)), 20);
  d.writeUInt16BE(1000, 22);
  d[24] = 0; // dispose op: none (every frame is a full canvas)
  d[25] = 0; // blend op: source
  return d;
}

/**
 * Encode frames as an APNG (looping forever when loop is true).
 * delayMs may be a single number or an array with one delay per frame.
 */
export function encodeApng(frames, { delayMs = 100, loop = true } = {}) {
  if (!Array.isArray(frames) || frames.length === 0) throw new Error('APNG needs at least one frame.');
  const { width, height } = frames[0];
  if (!Number.isInteger(width) || width < 1 || !Number.isInteger(height) || height < 1) throw new Error('APNG frames must have a size.');
  const delays = Array.isArray(delayMs) ? delayMs : frames.map(() => delayMs);
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  const parts = [];
  parts.push(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  parts.push(chunk('IHDR', ihdr));

  const actl = Buffer.alloc(8);
  actl.writeUInt32BE(frames.length, 0);
  actl.writeUInt32BE(loop ? 0 : 1, 4);
  parts.push(chunk('acTL', actl));

  let seq = 0;
  frames.forEach((frame, i) => {
    if (frame.width !== width || frame.height !== height) throw new Error('APNG frames must all be the same size.');
    if (frame.data.length !== width * height * 4) throw new Error('APNG frame data has the wrong length.');
    parts.push(chunk('fcTL', fctl(seq++, width, height, delays[i] ?? delays[0] ?? 100)));
    for (let y = 0; y < height; y++) {
      raw[y * (stride + 1)] = 0;
      Buffer.from(frame.data.buffer, frame.data.byteOffset + y * stride, stride).copy(raw, y * (stride + 1) + 1);
    }
    const compressed = zlib.deflateSync(raw, { level: 9 });
    if (i === 0) {
      parts.push(chunk('IDAT', compressed));
    } else {
      const fdat = Buffer.concat([Buffer.alloc(4), compressed]);
      fdat.writeUInt32BE(seq++, 0);
      parts.push(chunk('fdAT', fdat));
    }
  });
  parts.push(chunk('IEND', Buffer.alloc(0)));
  return Buffer.concat(parts);
}

// ---------------------------------------------------------------------------
// GIF
// ---------------------------------------------------------------------------

/** Pack a list of { r, g, b } palette entries plus one transparent slot into 6-bit GCT. */
function buildGifPalette(colors) {
  // 32 palette colours + 1 transparent slot = 33 entries -> next power of two is 64 (size code 5).
  let sizeBits = 1;
  while (1 << (sizeBits + 1) < colors.length + 1) sizeBits++;
  const table = Buffer.alloc((1 << (sizeBits + 1)) * 3);
  colors.forEach((c, i) => {
    table[i * 3] = c.r;
    table[i * 3 + 1] = c.g;
    table[i * 3 + 2] = c.b;
  });
  return { table, sizeBits, transparentIndex: colors.length };
}

/** LZW-compress a stream of palette indexes for GIF (minimum code size given). */
function lzwEncode(indexes, minCodeSize) {
  const clearCode = 1 << minCodeSize;
  const eofCode = clearCode + 1;
  const bytes = [];
  let bitBuf = 0;
  let bitCount = 0;
  let codeSize = minCodeSize + 1;
  let nextCode = eofCode + 1;
  let dict = new Map();

  const emit = (code, size) => {
    bitBuf |= code << bitCount;
    bitCount += size;
    while (bitCount >= 8) {
      bytes.push(bitBuf & 0xff);
      bitBuf >>>= 8;
      bitCount -= 8;
    }
  };

  emit(clearCode, codeSize);
  let prefix = indexes[0];
  for (let i = 1; i < indexes.length; i++) {
    const k = indexes[i];
    const key = (prefix << 8) | k;
    const found = dict.get(key);
    if (found !== undefined) {
      prefix = found;
      continue;
    }
    emit(prefix, codeSize);
    if (nextCode < 4096) {
      dict.set(key, nextCode);
      if (nextCode === 1 << codeSize && codeSize < 12) codeSize++;
      nextCode++;
    } else {
      emit(clearCode, codeSize);
      dict = new Map();
      codeSize = minCodeSize + 1;
      nextCode = eofCode + 1;
    }
    prefix = k;
  }
  emit(prefix, codeSize);
  emit(eofCode, codeSize);
  if (bitCount > 0) bytes.push(bitBuf & 0xff);

  // Data sub-blocks: [min code size][len][up to 255 bytes]...[0x00 terminator]
  const out = [[minCodeSize]];
  for (let i = 0; i < bytes.length; i += 255) {
    const piece = bytes.slice(i, i + 255);
    out.push([piece.length], piece);
  }
  out.push([0]);
  return Buffer.from(out.flat());
}

/**
 * Encode frames as a looping GIF89a. `colors` is the palette ([{r,g,b}]); pixels must already
 * use those colours (use mapToPalette first). Transparent pixels become the transparent index.
 * GIF stores delays in hundredths of a second; browsers slow frames under 20 ms, so 20 ms is the floor.
 */
export function encodeGif(frames, { colors, delayMs = 100, loop = true } = {}) {
  if (!Array.isArray(frames) || frames.length === 0) throw new Error('GIF needs at least one frame.');
  if (!Array.isArray(colors) || colors.length === 0) throw new Error('GIF needs a palette.');
  if (colors.length > 255) throw new Error('GIF palette is too large.');
  const { width, height } = frames[0];
  const { table, sizeBits, transparentIndex } = buildGifPalette(colors);
  const colorIndex = new Map();
  colors.forEach((c, i) => colorIndex.set(`${c.r},${c.g},${c.b}`, i));
  const delays = Array.isArray(delayMs) ? delayMs : frames.map(() => delayMs);
  const parts = [];
  parts.push(Buffer.from('GIF89a', 'ascii'));
  const lsd = Buffer.alloc(7);
  lsd.writeUInt16LE(width, 0);
  lsd.writeUInt16LE(height, 2);
  lsd[4] = 0x80 | (7 << 4) | sizeBits; // global colour table, 8-bit colour resolution, table size
  lsd[5] = 0; // background colour index
  lsd[6] = 0; // pixel aspect ratio
  parts.push(lsd, table);

  if (loop) {
    parts.push(Buffer.from([0x21, 0xff, 0x0b]), Buffer.from('NETSCAPE2.0', 'ascii'), Buffer.from([0x03, 0x01, 0x00, 0x00, 0x00]));
  }

  frames.forEach((frame, f) => {
    if (frame.width !== width || frame.height !== height) throw new Error('GIF frames must all be the same size.');
    const indexes = new Uint8Array(width * height);
    for (let i = 0; i < width * height; i++) {
      const o = i * 4;
      if (frame.data[o + 3] === 0) {
        indexes[i] = transparentIndex;
      } else {
        const idx = colorIndex.get(`${frame.data[o]},${frame.data[o + 1]},${frame.data[o + 2]}`);
        if (idx === undefined) throw new Error(`Pixel colour ${frame.data[o]},${frame.data[o + 1]},${frame.data[o + 2]} is not in the GIF palette.`);
        indexes[i] = idx;
      }
    }
    const cs = Math.max(2, Math.min(100, Math.round((delays[f] ?? delays[0] ?? 100) / 10)));
    parts.push(Buffer.from([0x21, 0xf9, 0x04, 0x08 | 0x01, cs & 0xff, cs >> 8, transparentIndex, 0x00])); // disposal 2, transparent flag
    const desc = Buffer.alloc(10);
    desc[0] = 0x2c;
    desc.writeUInt16LE(0, 1);
    desc.writeUInt16LE(0, 3);
    desc.writeUInt16LE(width, 5);
    desc.writeUInt16LE(height, 7);
    desc[9] = 0; // no local colour table, not interlaced
    parts.push(desc);
    const minCodeSize = Math.max(2, sizeBits + 1);
    parts.push(lzwEncode(indexes, minCodeSize));
  });
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}
