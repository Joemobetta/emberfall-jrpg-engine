import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { buildRuntimeManifest, checkArtManifest } from '../../scripts/lib/art-manifest.mjs';
// @ts-ignore - shared plain-JS helper used by the server and the CLI.
import { validatePalette } from '../../scripts/lib/palette.mjs';
// @ts-ignore - shared plain-JS helper used by the server and the CLI.
import { BATTLE_COMMANDS as DATA_BATTLE_COMMANDS } from '../../scripts/lib/project-checks.mjs';
import {
  BATTLE_COMMANDS,
  COMMAND_ICON_SHEET,
  ITEM_ICON_SHEET,
  hashName,
  iconFallbackColour,
  iconSheet,
  iconSlot,
} from '../../src/engine/icons';
import { hexRgb, paletteAt, paletteOutline, paletteRgba } from '../../src/engine/palette';
import type { Manifest, PaletteDef } from '../../src/engine/types';
import { loadDb } from './helpers';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const art = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/art-manifest.json'), 'utf8'));
const palette: PaletteDef = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/palette.json'), 'utf8'));
const runtime = buildRuntimeManifest(art, palette) as Manifest;

const ITEM_IDS = ['herb', 'ether_drop', 'revive_ember', 'belfry_key', 'wanderers_blade', 'tide_rod', 'stone_maul', 'ember_wand', 'gale_fan', 'sunsteel_blade', 'cloth_tunic', 'travel_cloak', 'bulwark_mail', 'lucky_koi', 'ember_charm', 'longbow'];
// Navi's unified icons/items.png follows her draft icon order (see items_order_draft in
// data/palette.json): sword, shield, staff, potion, ether, lantern, key, coins, scroll, boots,
// compass, tent, crossed_swords, kite_shield, spark, flee_arrow. Game items are mapped to the
// cell with the closest icon, in grid order.
const ITEM_SLOT_GRID = ['wanderers_blade', 'sunsteel_blade', 'tide_rod', 'herb', 'ether_drop', 'ember_wand', 'belfry_key', 'lucky_koi', 'gale_fan', 'travel_cloak', 'ember_charm', 'cloth_tunic', 'stone_maul', 'bulwark_mail', 'revive_ember', 'longbow'];

describe('art slot definitions in data/art-manifest.json', () => {
  it('defines bg.battle, icons.items, icons.commands and ui.battle-frame', () => {
    expect(art.assets['bg.battle']).toMatchObject({
      kind: 'bg', key: 'battle', path: '/assets/bg/battle.png',
      frameWidth: 480, frameHeight: 320, columns: 1, rows: 1, frameCount: 1,
    });
    expect(art.assets['icons.items']).toMatchObject({
      kind: 'icons', key: 'items', path: '/assets/icons/items.png',
      frameWidth: 32, frameHeight: 32, columns: 8, rows: 4, frameCount: 32,
    });
    expect(art.assets['icons.items'].slots).toEqual(ITEM_SLOT_GRID);
    expect(new Set(art.assets['icons.items'].slots)).toEqual(new Set(ITEM_IDS));
    expect(art.assets['icons.commands']).toMatchObject({
      kind: 'icons', key: 'commands', path: '/assets/icons/commands.png',
      frameWidth: 32, frameHeight: 32, columns: 8, rows: 1, frameCount: 8,
    });
    expect(art.assets['icons.commands'].slots).toEqual([...BATTLE_COMMANDS]);
    expect(art.assets['ui.battle-frame']).toMatchObject({
      kind: 'ui', key: 'battle-frame', path: '/assets/ui/battle-frame.png',
      frameWidth: 480, frameHeight: 320, columns: 1, rows: 1, frameCount: 1,
    });
  });

  it('has 163 assets, 147 images and no manifest problems on disk', () => {
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR });
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    expect(check.assetsChecked).toBe(163);
    expect(check.imagesOnDisk).toBe(147);
    expect(check.untracked).toEqual([]);
    const dims = (rel: string) => {
      const b = fs.readFileSync(path.join(ASSETS_DIR, ...rel.split('/')));
      return { width: b.readUInt32BE(16), height: b.readUInt32BE(20) };
    };
    expect(dims('bg/battle.png')).toEqual({ width: 480, height: 320 });
    expect(dims('icons/items.png')).toEqual({ width: 256, height: 128 });
    expect(dims('icons/commands.png')).toEqual({ width: 256, height: 32 });
    expect(dims('ui/battle-frame.png')).toEqual({ width: 480, height: 320 });
  });

  it('rejects a bad icon grid, non-square cells, duplicate slots and multi-cell bg', () => {
    const bad = JSON.parse(JSON.stringify(art));
    bad.assets['icons.items'].frameWidth = 40;
    bad.assets['icons.items'].frameCount = 31;
    bad.assets['icons.items'].slots[1] = bad.assets['icons.items'].slots[0];
    bad.assets['icons.items'].slots[2] = 'bad name';
    bad.assets['icons.commands'].slots = Array.from({ length: 9 }, (_, i) => `cmd${i}`);
    bad.assets['bg.battle'].columns = 2;
    const check = checkArtManifest(bad, { assetsDir: ASSETS_DIR });
    expect(check.ok).toBe(false);
    expect(check.errors.some((e: any) => e.field === 'assets.icons.items.frameWidth' && /square/i.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.icons.items.frameCount')).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.icons.items.slots[1]' && /Duplicate/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.icons.items.slots[2]' && /spaces/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.icons.commands.slots' && /9 names/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.bg.battle.columns')).toBe(true);
  });

  it('warns when an icon sheet has no slots yet', () => {
    const bad = JSON.parse(JSON.stringify(art));
    bad.assets['icons.items'].slots = [];
    const check = checkArtManifest(bad, { assetsDir: ASSETS_DIR });
    expect(check.ok).toBe(true);
    expect(check.errors.some((e: any) => e.severity === 'warning' && e.field === 'assets.icons.items.slots')).toBe(true);
  });

  it('builds the runtime slots and palette the game consumes', () => {
    expect(runtime.backgrounds?.battle).toMatchObject({ src: '/assets/bg/battle.png', frameWidth: 480, frameHeight: 320 });
    expect(runtime.icons?.items).toMatchObject({
      src: '/assets/icons/items.png', frameWidth: 32, frameHeight: 32, columns: 8, rows: 4, frameCount: 32,
    });
    expect(runtime.icons?.items.slotNames).toEqual(ITEM_SLOT_GRID);
    expect(runtime.icons?.items.slots.herb).toEqual({ index: 3, col: 3, row: 0 });
    expect(runtime.icons?.items.slots.belfry_key).toEqual({ index: 6, col: 6, row: 0 });
    expect(runtime.icons?.items.slots.wanderers_blade).toEqual({ index: 0, col: 0, row: 0 });
    expect(runtime.icons?.items.slots.ether_drop).toEqual({ index: 4, col: 4, row: 0 });
    expect(runtime.icons?.items.slots.longbow).toEqual({ index: 15, col: 7, row: 1 });
    // Cells 16..31 stay spare for future items.
    expect(Object.keys(runtime.icons?.items.slots || {}).length).toBe(16);
    expect(runtime.icons?.commands).toMatchObject({ src: '/assets/icons/commands.png', columns: 8, rows: 1, frameCount: 8 });
    expect(runtime.icons?.commands.slotNames).toEqual([...BATTLE_COMMANDS]);
    expect(runtime.icons?.commands.slots.flee).toEqual({ index: 7, col: 7, row: 0 });
    expect(runtime.ui?.['battle-frame']).toBe('/assets/ui/battle-frame.png');
    expect(runtime.palette?.outline).toBe('#0f1031');
    expect(runtime.palette?.colors.length).toBe(32);
  });

  it('maps an arbitrary slot list to grid cells (8 columns)', () => {
    const custom = {
      version: 2,
      tileSize: 32,
      assets: {
        'icons.test': {
          kind: 'icons', key: 'test', path: '/assets/icons/items.png',
          frameWidth: 32, frameHeight: 32, columns: 8, rows: 2, frameCount: 16,
          slots: ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'],
          anchor: { x: 0, y: 0 },
        },
      },
    };
    const rt = buildRuntimeManifest(custom) as Manifest;
    expect(rt.icons?.test.slots.a).toEqual({ index: 0, col: 0, row: 0 });
    expect(rt.icons?.test.slots.h).toEqual({ index: 7, col: 7, row: 0 });
    expect(rt.icons?.test.slots.i).toEqual({ index: 8, col: 0, row: 1 });
  });
});

describe('icon mapping for data entries', () => {
  const db = loadDb();

  it('gives every item, equipment and tool a slot cell in icons.items', () => {
    const entries = [...db.items, ...db.equipment, ...db.tools];
    expect(entries.length).toBe(ITEM_IDS.length);
    const cells = new Set<string>();
    for (const entry of entries) {
      const hit = iconSlot(db.manifest, ITEM_ICON_SHEET, entry.id);
      expect(hit, `missing icon slot ${entry.id}`).toBeTruthy();
      const sheet = hit!.sheet;
      expect(sheet.src).toBe('/assets/icons/items.png');
      expect(hit!.slot.col).toBeGreaterThanOrEqual(0);
      expect(hit!.slot.col).toBeLessThan(sheet.columns);
      expect(hit!.slot.row).toBeGreaterThanOrEqual(0);
      expect(hit!.slot.row).toBeLessThan(sheet.rows);
      cells.add(`${hit!.slot.col},${hit!.slot.row}`);
    }
    expect(cells.size).toBe(entries.length);
  });

  it('matches the item slot order to the data files', () => {
    expect(db.items.map((i) => i.id)).toEqual(ITEM_IDS.slice(0, 4));
    expect(db.equipment.map((e) => e.id)).toEqual(ITEM_IDS.slice(4, 15));
    expect(db.tools.map((t) => t.id)).toEqual(['longbow']);
    expect(iconSlot(db.manifest, ITEM_ICON_SHEET, 'longbow')?.slot).toEqual({ index: 15, col: 7, row: 1 });
  });

  it('gives each battle command a cell in icons.commands in picker order', () => {
    expect([...BATTLE_COMMANDS]).toEqual([...DATA_BATTLE_COMMANDS]);
    const sheet = iconSheet(db.manifest, COMMAND_ICON_SHEET);
    expect(sheet?.slotNames).toEqual([...DATA_BATTLE_COMMANDS]);
    BATTLE_COMMANDS.forEach((cmd, i) => {
      const hit = iconSlot(db.manifest, COMMAND_ICON_SHEET, cmd);
      expect(hit?.slot).toEqual({ index: i, col: i % 8, row: Math.floor(i / 8) });
    });
  });

  it('returns null for unknown sheets, slots and items (so the UI falls back to flat palette)', () => {
    expect(iconSheet(db.manifest, 'nope')).toBeNull();
    expect(iconSlot(db.manifest, 'nope', 'herb')).toBeNull();
    expect(iconSlot(db.manifest, ITEM_ICON_SHEET, 'no_such_item')).toBeNull();
    expect(iconSlot(db.manifest, COMMAND_ICON_SHEET, 'dance')).toBeNull();
  });

  it('picks a flat palette fallback colour for any icon name', () => {
    const hexes = new Set(palette.colors.map((c) => c.hex));
    expect(hexes.has(iconFallbackColour(palette, 'herb'))).toBe(true);
    expect(hexes.has(iconFallbackColour(palette, 'no_such_item'))).toBe(true);
    expect(iconFallbackColour(palette, 'herb')).toBe(iconFallbackColour(palette, 'herb'));
    expect(hashName('herb')).toBe(hashName('herb'));
    expect(hashName('herb')).not.toBe(hashName('ether_drop'));
    expect(iconFallbackColour(null, 'herb')).toBe('#8a4a7f');
  });
});

describe('palette helpers and master palette file', () => {
  it('data/palette.json is a valid 32-colour palette with notes', () => {
    expect(validatePalette(palette)).toEqual([]);
    expect(palette.colors.length).toBe(32);
    expect(new Set(palette.colors.map((c) => c.hex)).size).toBe(32);
    expect(palette.outline).toBe('#0f1031');
    expect(palette.colors.some((c) => c.hex === '#0f1031')).toBe(true);
    for (const c of palette.colors) {
      expect(c.hex).toMatch(/^#[0-9a-f]{6}$/);
      expect(c.name.length).toBeGreaterThan(1);
      expect(c.role.length).toBeGreaterThan(5);
    }
    expect(palette.source?.colours).toBe(32);
    expect(palette.source?.pack).toContain('unified');
    expect(palette.colors[0]).toMatchObject({ hex: '#0f1031', name: 'Abyss Ink', family: 'ink' });
  });

  it('reports broken palette files', () => {
    expect(validatePalette(null).length).toBeGreaterThan(0);
    expect(validatePalette({ colors: [] }).length).toBeGreaterThan(0);
    const bad = validatePalette({
      outline: '#123456',
      colors: [
        { hex: '#0f1031', name: 'Ink', role: 'outline' },
        { hex: '#0f1031', name: 'Ink again', role: 'duplicate' },
        { hex: 'bad', name: 'Nope', role: 'invalid hex' },
        { hex: '#A06733', name: '', role: 'upper case, no name' },
      ],
    });
    expect(bad.some((e: any) => /Duplicate/.test(e.message))).toBe(true);
    expect(bad.some((e: any) => /lowercase/.test(e.message))).toBe(true);
    expect(bad.some((e: any) => /Hex colour must look like/.test(e.message))).toBe(true);
    expect(bad.some((e: any) => e.field === 'colors[3].name')).toBe(true);
    expect(bad.some((e: any) => e.field === 'outline' && /not one of/.test(e.message))).toBe(true);
  });

  it('keeps palette colours and falls back to a palette colour when a hex is not listed', () => {
    expect(paletteAt(palette, '#0f1031')).toBe('#0f1031');
    expect(paletteAt(palette, '#123456', 3)).toBe(palette.colors[3].hex);
    expect(paletteAt(palette, '#123456', 0)).toBe(palette.colors[0].hex);
    expect(paletteAt(null, '#0f1031')).toBe('#0f1031');
    expect(paletteOutline(palette)).toBe('#0f1031');
    expect(paletteOutline({ colors: palette.colors })).toBe('#0f1031');
    expect(paletteRgba(palette, '#0f1031', 0.5)).toBe('rgba(15, 16, 49, 0.5)');
    expect(hexRgb('#fdf6fa')).toEqual([253, 246, 250]);
    expect(hexRgb('nope')).toEqual([15, 16, 49]);
  });

  it('the game database exposes the palette from the manifest', () => {
    const db = loadDb();
    expect(db.palette?.outline).toBe('#0f1031');
    expect(db.palette?.colors.length).toBe(32);
  });
});
