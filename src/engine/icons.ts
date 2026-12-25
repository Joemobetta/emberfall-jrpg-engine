/**
 * Icon slot helpers. Icon sheets live in data/art-manifest.json (kind "icons"):
 * each sheet lists slot names in grid order; the cell index is the slot position
 * (col = index % columns, row = floor(index / columns)).
 */
import type { IconSheetDef, IconSlotDef, Manifest, PaletteDef } from './types';
import { paletteAt } from './palette';

/** Battle command ids, in the order used by the command picker and icons.commands. */
export const BATTLE_COMMANDS = ['attack', 'ability', 'item', 'tool', 'spirit', 'summon', 'defend', 'flee'] as const;
export type BattleCommandId = (typeof BATTLE_COMMANDS)[number];

export const ITEM_ICON_SHEET = 'items';
export const COMMAND_ICON_SHEET = 'commands';

/** The icon sheet definition for a key such as "items" or "commands". */
export function iconSheet(manifest: Manifest | null | undefined, sheet: string): IconSheetDef | null {
  return manifest?.icons?.[sheet] || null;
}

/** Resolve a named icon to its sheet and grid cell. Returns null when the slot has no mapping. */
export function iconSlot(
  manifest: Manifest | null | undefined,
  sheet: string,
  name: string,
): { sheet: IconSheetDef; slot: IconSlotDef } | null {
  const def = iconSheet(manifest, sheet);
  const slot = def?.slots?.[name];
  if (!def || !slot) return null;
  return { sheet: def, slot };
}

/** Stable hash for choosing a fallback colour from a slot name. */
export function hashName(name: string): number {
  let h = 2166136261;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Flat placeholder colour for an icon whose slot or sheet is missing. Always a palette colour. */
export function iconFallbackColour(palette: PaletteDef | null | undefined, name: string): string {
  const colors = Array.isArray(palette?.colors) ? palette.colors : [];
  if (!colors.length) return '#8a4a7f';
  return paletteAt(palette, colors[hashName(name) % colors.length]?.hex || '#8a4a7f', hashName(name) % colors.length);
}
