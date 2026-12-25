/** Minimal ZIP reader for combat module uploads (stored and deflate entries). */
import zlib from 'node:zlib';

const EOCD_SIG = 0x06054b50;
const CENTRAL_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/**
 * Read a zip archive from a Buffer. Returns { entries: [{ name, data }] }.
 * Refuses invalid archives and archives whose uncompressed size exceeds maxBytes.
 */
export function readZipEntries(buffer, opts = {}) {
  const maxBytes = opts.maxBytes ?? 4 * 1024 * 1024;
  if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw new Error('File is not a valid zip archive.');
  let eocd = -1;
  for (let i = buffer.length - 22; i >= Math.max(0, buffer.length - 22 - 65535); i--) {
    if (buffer.readUInt32LE(i) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) throw new Error('File is not a valid zip archive (missing end record).');
  const count = buffer.readUInt16LE(eocd + 10);
  const cdOffset = buffer.readUInt32LE(eocd + 16);
  if (cdOffset >= buffer.length) throw new Error('Zip archive is damaged (bad central directory offset).');
  const entries = [];
  let total = 0;
  let pos = cdOffset;
  for (let n = 0; n < count; n++) {
    if (pos + 46 > buffer.length || buffer.readUInt32LE(pos) !== CENTRAL_SIG) throw new Error('Zip archive is damaged (bad central directory entry).');
    const method = buffer.readUInt16LE(pos + 10);
    const compSize = buffer.readUInt32LE(pos + 20);
    const uncompSize = buffer.readUInt32LE(pos + 24);
    const nameLen = buffer.readUInt16LE(pos + 28);
    const extraLen = buffer.readUInt16LE(pos + 30);
    const commentLen = buffer.readUInt16LE(pos + 32);
    const localOffset = buffer.readUInt32LE(pos + 42);
    const name = buffer.toString('utf8', pos + 46, pos + 46 + nameLen).replace(/\\/g, '/');
    pos += 46 + nameLen + extraLen + commentLen;
    if (!name || name.endsWith('/')) continue;
    total += uncompSize;
    if (total > maxBytes) throw new Error('Zip archive is too large (over 4 MB unpacked).');
    if (localOffset + 30 > buffer.length || buffer.readUInt32LE(localOffset) !== LOCAL_SIG) throw new Error(`Zip entry "${name}" is damaged.`);
    const lNameLen = buffer.readUInt16LE(localOffset + 26);
    const lExtraLen = buffer.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + lNameLen + lExtraLen;
    const dataEnd = dataStart + compSize;
    if (dataEnd > buffer.length) throw new Error(`Zip entry "${name}" is truncated.`);
    const raw = buffer.subarray(dataStart, dataEnd);
    let data;
    if (method === 0) data = Buffer.from(raw);
    else if (method === 8) {
      try {
        data = zlib.inflateRawSync(raw, { maxOutputLength: maxBytes });
      } catch {
        throw new Error(`Zip entry "${name}" could not be decompressed.`);
      }
    } else {
      throw new Error(`Zip entry "${name}" uses unsupported compression method ${method}.`);
    }
    if (data.length > maxBytes) throw new Error('Zip archive is too large (over 4 MB unpacked).');
    entries.push({ name, data });
  }
  if (!entries.length) throw new Error('Zip archive has no files.');
  return { entries };
}
