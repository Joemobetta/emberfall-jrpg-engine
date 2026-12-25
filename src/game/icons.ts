/** Manifest-driven icon and prop markup with flat palette fallbacks. */
import type { Game } from './main';
import { iconFallbackColour, iconSlot } from '../engine/icons';
import { paletteAt, paletteOutline } from '../engine/palette';

function escAttr(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export interface IconOptions {
  /** Square size in em so the icon scales with the stage font size. */
  sizeEm?: number;
  className?: string;
  testid?: string;
}

/**
 * Render an icon from an icon sheet (icons.items / icons.commands) by slot name.
 * When the sheet, slot or file is missing, draw a flat palette colour block instead.
 */
export function iconHtml(game: Game, sheet: string, name: string, opts: IconOptions = {}): string {
  const manifest = game.db.manifest;
  const size = opts.sizeEm ?? 1.8;
  const cls = `icon${opts.className ? ` ${opts.className}` : ''}`;
  const testid = opts.testid ? ` data-testid="${escAttr(opts.testid)}"` : '';
  const hit = iconSlot(manifest, sheet, name);
  if (hit && hit.sheet.src && game.assetAvailable(hit.sheet.src)) {
    const s = hit.sheet;
    const fw = s.frameWidth || 32;
    const fh = s.frameHeight || 32;
    const k = size / fw;
    const style = [
      `width:${size.toFixed(3)}em`,
      `height:${(fh * k).toFixed(3)}em`,
      `background-image:url('${escAttr(s.src)}')`,
      `background-size:${(s.columns * fw * k).toFixed(3)}em ${(s.rows * fh * k).toFixed(3)}em`,
      `background-position:-${(hit.slot.col * fw * k).toFixed(3)}em -${(hit.slot.row * fh * k).toFixed(3)}em`,
    ].join(';');
    return `<span class="${cls} icon-sprite" style="${style};"${testid} data-icon-sheet="${escAttr(sheet)}" data-icon-slot="${escAttr(name)}" data-icon-source="sprite" aria-hidden="true"></span>`;
  }
  const fill = iconFallbackColour(manifest.palette, name);
  const ink = paletteOutline(manifest.palette);
  const style = `width:${size.toFixed(3)}em;height:${size.toFixed(3)}em;background:${fill};border-color:${ink};`;
  return `<span class="${cls} icon-flat" style="${style}"${testid} data-icon-sheet="${escAttr(sheet)}" data-icon-slot="${escAttr(name)}" data-icon-source="flat" aria-hidden="true"></span>`;
}

/**
 * Render a map prop (for example save_on for waystones) from the prop sheet.
 * Falls back to a flat palette diamond when the prop sheet or frame is missing.
 */
export function propIconHtml(game: Game, prop: string, opts: IconOptions = {}): string {
  const manifest = game.db.manifest;
  const size = opts.sizeEm ?? 2.4;
  const cls = `icon prop-icon${opts.className ? ` ${opts.className}` : ''}`;
  const testid = opts.testid ? ` data-testid="${escAttr(opts.testid)}"` : '';
  const def = manifest.props?.tiles?.[prop];
  const src = def?.src || manifest.props?.src;
  if (def && src && game.assetAvailable(src)) {
    const fw = def.frameWidth || manifest.props?.size || 32;
    const fh = def.frameHeight || manifest.props?.size || 32;
    const cols = manifest.props?.columns || 8;
    const rows = manifest.props?.rows || 2;
    const col = def.col ?? def.index % cols;
    const row = def.row ?? Math.floor(def.index / cols);
    const k = size / fw;
    const style = [
      `width:${(fw * k).toFixed(3)}em`,
      `height:${(fh * k).toFixed(3)}em`,
      `background-image:url('${escAttr(src)}')`,
      `background-size:${(cols * fw * k).toFixed(3)}em ${(rows * fh * k).toFixed(3)}em`,
      `background-position:-${(col * fw * k).toFixed(3)}em -${(row * fh * k).toFixed(3)}em`,
    ].join(';');
    return `<span class="${cls}" style="${style};"${testid} data-prop="${escAttr(prop)}" data-icon-source="sprite" aria-hidden="true"></span>`;
  }
  const fill = paletteAt(manifest.palette, '#509ae1', 2);
  const ink = paletteOutline(manifest.palette);
  const style = `width:${size.toFixed(3)}em;height:${size.toFixed(3)}em;background:${fill};box-shadow:inset 0 0 0 0.16em ${ink};`;
  return `<span class="${cls} prop-flat" style="${style};"${testid} data-prop="${escAttr(prop)}" data-icon-source="flat" aria-hidden="true"></span>`;
}
