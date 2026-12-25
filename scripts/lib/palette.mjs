/**
 * Master palette helpers (data/palette.json).
 * The palette lists every colour the unified art pack may use.
 */
import fs from 'node:fs';
import path from 'node:path';

export const HEX_RE = /^#[0-9a-f]{6}$/i;

export function palettePath(dataDir) {
  return path.join(dataDir, 'palette.json');
}

/** Load data/palette.json. Returns null when the file is missing or invalid JSON. */
export function loadPalette(dataDir) {
  try {
    return JSON.parse(fs.readFileSync(palettePath(dataDir), 'utf8'));
  } catch {
    return null;
  }
}

/** Normalise a hex string to lowercase "#rrggbb", or null when invalid. */
export function normHex(hex) {
  if (typeof hex !== 'string') return null;
  const h = hex.trim().toLowerCase();
  return HEX_RE.test(h) ? h : null;
}

/** Set of lowercase palette hex strings. */
export function paletteHexSet(palette) {
  const set = new Set();
  for (const c of Array.isArray(palette?.colors) ? palette.colors : []) {
    const hex = normHex(c?.hex);
    if (hex) set.add(hex);
  }
  return set;
}

/** Validate the palette file structure. Returns a list of { field, message }. */
export function validatePalette(palette) {
  const errors = [];
  const err = (field, message) => errors.push({ field, message });
  if (!palette || typeof palette !== 'object' || Array.isArray(palette)) {
    err('', 'Palette must be a JSON object.');
    return errors;
  }
  if (!Array.isArray(palette.colors) || palette.colors.length === 0) {
    err('colors', 'Palette needs a non-empty "colors" list.');
    return errors;
  }
  const seen = new Set();
  palette.colors.forEach((c, i) => {
    const hex = normHex(c?.hex);
    if (!hex) {
      err(`colors[${i}].hex`, `Hex colour must look like "#rrggbb" (got ${JSON.stringify(c?.hex)}).`);
      return;
    }
    if (hex !== c.hex) err(`colors[${i}].hex`, `Write hex colours in lowercase with a leading # (got ${c.hex}).`);
    if (seen.has(hex)) err(`colors[${i}].hex`, `Duplicate palette colour ${hex}.`);
    seen.add(hex);
    if (typeof c.name !== 'string' || !c.name.trim()) err(`colors[${i}].name`, 'Each colour needs a short name.');
    if (typeof c.role !== 'string' || !c.role.trim()) err(`colors[${i}].role`, 'Each colour needs a short role note.');
  });
  if (palette.outline !== undefined) {
    const outline = normHex(palette.outline);
    if (!outline) err('outline', 'outline must be a "#rrggbb" hex colour.');
    else if (!seen.has(outline)) err('outline', `outline ${outline} is not one of the palette colours.`);
  }
  return errors;
}
