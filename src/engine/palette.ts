/** Palette helpers: every code-drawn colour resolves through the master palette (data/palette.json). */
import type { PaletteDef } from './types';

/** Parse "#rrggbb" into an [r, g, b] tuple. Unknown strings return ink. */
export function hexRgb(hex: string | null | undefined): [number, number, number] {
  const m = /^#?([0-9a-fA-F]{6})$/.exec(String(hex || '').trim());
  if (!m) return [15, 16, 49];
  const n = parseInt(m[1], 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** rgba() string from a palette hex and an alpha value. */
export function rgba(hex: string | null | undefined, alpha: number): string {
  const [r, g, b] = hexRgb(hex);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

/** Pick a colour from the palette. Keeps `preferred` when it is in the palette, else uses a palette colour. */
export function paletteAt(palette: PaletteDef | null | undefined, preferred: string, index = 0): string {
  const colors = Array.isArray(palette?.colors) ? palette.colors : [];
  if (!colors.length) return preferred;
  const hit = colors.find((c) => typeof c.hex === 'string' && c.hex.toLowerCase() === preferred.toLowerCase());
  if (hit) return hit.hex;
  const i = colors.length ? ((index % colors.length) + colors.length) % colors.length : 0;
  return colors[i]?.hex || preferred;
}

/** rgba() of a palette colour (keeps `preferred` when present in the palette). */
export function paletteRgba(palette: PaletteDef | null | undefined, preferred: string, alpha: number, index = 0): string {
  return rgba(paletteAt(palette, preferred, index), alpha);
}

/** The outline colour from the palette, or `#0f1031` when no palette is loaded. */
export function paletteOutline(palette: PaletteDef | null | undefined, fallback = '#0f1031'): string {
  if (palette?.outline) return palette.outline;
  return paletteAt(palette, fallback);
}
