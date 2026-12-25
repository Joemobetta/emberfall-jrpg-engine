import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { buildRuntimeManifest, checkArtManifest } from '../../scripts/lib/art-manifest.mjs';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { encodePng } from '../../scripts/lib/png.mjs';
import { characterFrame } from '../../src/engine/animation';
import type { Manifest, SpriteDef, TilesetRuntimeDef } from '../../src/engine/types';
import { loadDb } from './helpers';

const ROOT = process.cwd();
const LIVE_MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', 'art-manifest.json'), 'utf8'));

function flatPng(width: number, height: number): Buffer {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) { data[i] = 90; data[i + 1] = 140; data[i + 2] = 200; data[i + 3] = 255; }
  return encodePng(width, height, data);
}

describe('art readiness: tileset manifest data', () => {
  it('keeps the current verdant 32-bit tileset at 64x64 with its 8x6 grid', () => {
    const db = loadDb();
    const ts = db.manifest.tilesets.verdant;
    expect(ts.frameWidth).toBe(64);
    expect(ts.frameHeight).toBe(64);
    expect(ts.tileSize).toBe(64);
    expect(ts.columns).toBe(8);
    expect(ts.rows).toBe(6);
    expect(ts.tiles.water).toMatchObject({ index: 6, solid: true });
    expect(ts.tiles.water_deep).toMatchObject({ index: 7, solid: true });
    expect(ts.tiles.brazier).toMatchObject({ index: 38, solid: true });
    expect(db.manifest.styleMode).toBe('32bit');
  });

  it('accepts a larger tileset cell size and grid declared in the manifest', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'emberfall-tileset-'));
    try {
      const assetsDir = path.join(root, 'assets');
      fs.mkdirSync(path.join(assetsDir, 'tilesets'), { recursive: true });
      // 12 columns x 4 rows of 64x64 cells = 768x256 source sheet. Only a manifest change
      // (frameWidth/frameHeight/columns/rows and tile indices) is needed to drop it in.
      fs.writeFileSync(path.join(assetsDir, 'tilesets', 'verdant32.png'), flatPng(12 * 64, 4 * 64));
      const art = {
        version: 2,
        tileSize: 32,
        styleMode: '32bit',
        assets: {
          'tileset.verdant32': {
            kind: 'tileset', key: 'verdant32', name: 'Verdant 32-bit', path: '/assets/tilesets/verdant32.png',
            frameWidth: 64, frameHeight: 64, columns: 12, rows: 4, frameCount: 48,
            anchor: { x: 0, y: 0 },
            animations: { water: ['water'], fire: ['brazier'] },
            tiles: {
              grass: { index: 0, solid: false },
              water: { index: 12, solid: true },
              brazier: { index: 24, solid: true },
            },
          },
        },
      };
      const checked = checkArtManifest(art, { assetsDir });
      expect(checked.ok).toBe(true);
      expect(checked.errors).toEqual([]);
      const runtime = buildRuntimeManifest(art, null) as Manifest;
      const ts = runtime.tilesets.verdant32 as TilesetRuntimeDef & { frameWidth?: number; frameHeight?: number };
      expect(ts.frameWidth).toBe(64);
      expect(ts.frameHeight).toBe(64);
      expect(ts.columns).toBe(12);
      expect(ts.rows).toBe(4);
      expect(ts.frameCount).toBe(48);
      expect(ts.animations).toEqual({ water: ['water'], fire: ['brazier'] });
      // A wrong image size for a declared larger grid still fails the manifest check.
      const bad = structuredClone(art);
      bad.assets['tileset.verdant32'].frameWidth = 32;
      bad.assets['tileset.verdant32'].frameHeight = 32;
      expect(checkArtManifest(bad, { assetsDir }).ok).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('keeps 32x32 as the default when the manifest has no richer tileset', () => {
    expect(LIVE_MANIFEST.tileSize).toBe(64);
    const runtime = buildRuntimeManifest({ version: 2, assets: {} }, null) as Manifest;
    expect(runtime.tileSize).toBe(32);
  });
});

describe('art readiness: sprite frame sizes from the manifest', () => {
  it('reads frame width and height from the sprite definition, not from 32x48', () => {
    const big: SpriteDef = {
      src: '/assets/sprites/future_hero.png',
      frameWidth: 64, frameHeight: 72, columns: 6, rows: 4,
      rowOrder: ['down', 'left', 'right', 'up'], anchor: { x: 0.5, y: 1 },
    };
    expect(characterFrame(big, 'down', 0)).toMatchObject({ sx: 0, sy: 0, sw: 64, sh: 72 });
    expect(characterFrame(big, 'up', 3)).toMatchObject({ sx: 192, sy: 3 * 72, sw: 64, sh: 72 });
    // NPC idle/talk helper uses the same columns and frame size.
    const wide: SpriteDef = { ...big, frameWidth: 48, frameHeight: 64, columns: 10, idleColumns: [4, 5], talkColumns: [6, 7, 8, 9] };
    expect(characterFrame(wide, 'left', 9)).toMatchObject({ sx: 9 * 48, sy: 64, sw: 48, sh: 64 });
  });

  it('carries larger sprite frame sizes through the runtime manifest', () => {
    const art = {
      version: 2, tileSize: 32,
      assets: {
        'sprite.future': {
          kind: 'sprite', key: 'future', label: 'Future hero', path: '/assets/sprites/future.png',
          frameWidth: 64, frameHeight: 72, columns: 8, rows: 4, frameCount: 32,
          rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0, 1, 2, 3, 4, 5, 6, 7],
          idleColumns: [4, 5], talkColumns: [6, 7], anchor: { x: 0.5, y: 1 },
        },
      },
    };
    const runtime = buildRuntimeManifest(art, null) as Manifest;
    const def = runtime.sprites.future;
    expect(def.frameWidth).toBe(64);
    expect(def.frameHeight).toBe(72);
    expect(def.columns).toBe(8);
    expect(def.idleColumns).toEqual([4, 5]);
    expect(def.talkColumns).toEqual([6, 7]);
    expect(characterFrame(def, 'right', 7)).toMatchObject({ sx: 7 * 64, sy: 2 * 72, sw: 64, sh: 72 });
  });

  it('uses 64x96 4-frame 32-bit sheets at 0.5 scale for the heroes and main NPCs; Reedmere keeps its 32x48 sheets at 1x', () => {
    const db = loadDb();
    expect(db.manifest.sprites.elder).toMatchObject({ frameWidth: 64, frameHeight: 96, columns: 4, rows: 4, scale: 0.5 });
    expect(db.manifest.sprites.elder.frameWidth * (db.manifest.sprites.elder.scale ?? 1)).toBe(32);
    expect(db.manifest.sprites.elder.frameHeight * (db.manifest.sprites.elder.scale ?? 1)).toBe(48);
    expect(db.manifest.sprites.elder.idleColumns).toBeUndefined();
    expect(db.manifest.sprites.hesper.frameWidth).toBe(32);
    expect(db.manifest.sprites.hesper.frameHeight).toBe(48);
    expect(db.manifest.sprites.hesper.scale).toBe(1);
    expect(db.manifest.sprites.hesper.talkColumns?.length).toBeGreaterThan(0);
  });
});
