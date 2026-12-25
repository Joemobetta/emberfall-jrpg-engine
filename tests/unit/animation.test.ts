import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore - shared plain-JS helper used by the server and the CLI.
import { buildRuntimeManifest, checkArtManifest } from '../../scripts/lib/art-manifest.mjs';
import {
  characterAnimColumn,
  characterFrame,
  enemyFrameAt,
  enemyFrameCells,
  enemyFrameRect,
  enemyHasPhaseClips,
  walkColumns,
  walkFrameColumn,
  ENEMY_ATTACK_FRAME_MS,
  ENEMY_DEATH_FRAME_MS,
  ENEMY_HURT_FRAME_MS,
  ENEMY_IDLE_FRAME_MS,
  ENEMY_MOVE_FRAME_MS,
  NPC_IDLE_FRAME_MS,
  NPC_TALK_FRAME_MS,
  WALK_CYCLE_MS,
} from '../../src/engine/animation';
import { resolveRound, startBattle } from '../../src/engine/battle';
import type { Manifest } from '../../src/engine/types';
import { freshState, loadDb } from './helpers';

const ROOT = process.cwd();
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');

function readJson(rel: string): any {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

const anchorSprite = { x: 0.5, y: 1 };

describe('walk animation — frame counts come from the manifest', () => {
  let tmp = '';
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-walk8-'));
    fs.mkdirSync(path.join(tmp, 'sprites'), { recursive: true });
    // 256x192 is the 8-frames-per-direction sheet size; the tileset has the same pixel size.
    fs.copyFileSync(path.join(ASSETS_DIR, 'tilesets', 'verdant.png'), path.join(tmp, 'sprites', 'hero8.png'));
  });
  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('parses and validates an 8-frame-per-direction walk sheet (256x192, 8 columns x 4 rows)', () => {
    const art = {
      version: 2,
      tileSize: 32,
      assets: {
        'sprite.hero8': {
          kind: 'sprite', key: 'hero8', label: 'Hero (8 frames)',
          path: '/assets/sprites/hero8.png',
          frameWidth: 32, frameHeight: 48, columns: 8, rows: 4, frameCount: 32,
          rowOrder: ['down', 'left', 'right', 'up'],
          animFrames: [0, 1, 2, 3, 4, 5, 6, 7],
          anchor: anchorSprite,
        },
      },
    };
    const check = checkArtManifest(art, { assetsDir: tmp, file: 'art-manifest.json' });
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    const runtime = buildRuntimeManifest(art) as Manifest;
    expect(runtime.sprites.hero8).toMatchObject({
      src: '/assets/sprites/hero8.png',
      frameWidth: 32, frameHeight: 48, columns: 8, rows: 4, frameCount: 32,
    });
    expect(runtime.sprites.hero8.rowOrder).toEqual(['down', 'left', 'right', 'up']);
    expect(walkColumns(runtime.sprites.hero8)).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
  });

  it('plays a smooth loop over all 8 columns with one steady 320 ms cycle regardless of frame count', () => {
    const def8 = { columns: 8 };
    const shown: number[] = [];
    for (let i = 0; i < 8; i++) shown.push(walkFrameColumn(def8, (i * WALK_CYCLE_MS) / 8, true));
    expect(shown).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(walkFrameColumn(def8, 1, true)).toBe(0);
    expect(walkFrameColumn(def8, 40, true)).toBe(1);
    expect(walkFrameColumn(def8, 80, true)).toBe(2);
    expect(walkFrameColumn(def8, WALK_CYCLE_MS - 1, true)).toBe(7);
    // The loop is continuous across cycles.
    expect(walkFrameColumn(def8, WALK_CYCLE_MS, true)).toBe(0);
    expect(walkFrameColumn(def8, WALK_CYCLE_MS * 3 + 40, true)).toBe(1);

    // 2, 4, 8 and 16 frames per direction all finish exactly one full cycle in WALK_CYCLE_MS.
    for (const n of [2, 4, 8, 16]) {
      const def = { columns: n };
      expect(walkFrameColumn(def, 0, true)).toBe(0);
      expect(walkFrameColumn(def, WALK_CYCLE_MS - 1, true)).toBe(n - 1);
      expect(walkFrameColumn(def, WALK_CYCLE_MS, true)).toBe(0);
      const frames = new Set<number>();
      for (let i = 0; i < n; i++) frames.add(walkFrameColumn(def, (i * WALK_CYCLE_MS) / n, true));
      expect(frames.size).toBe(n);
    }
    // Idle uses the first walk column.
    expect(walkFrameColumn(def8, 4321, false)).toBe(0);
  });

  it('uses animFrames when present and falls back to every column when absent', () => {
    expect(walkColumns({ columns: 8 })).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
    expect(walkColumns({ columns: 8, animFrames: [0, 2, 4, 6] })).toEqual([0, 2, 4, 6]);
    const seen: number[] = [];
    for (let i = 0; i < 4; i++) seen.push(walkFrameColumn({ columns: 8, animFrames: [0, 2, 4, 6] }, (i * WALK_CYCLE_MS) / 4, true));
    expect(seen).toEqual([0, 2, 4, 6]);
    // Out-of-range entries are ignored; an all-invalid list falls back to all columns.
    expect(walkColumns({ columns: 4, animFrames: [1, 9] })).toEqual([1]);
    expect(walkColumns({ columns: 4, animFrames: [7, 9] })).toEqual([0, 1, 2, 3]);
  });

  it('selects the renderer source rectangle for every direction and 8th frame', () => {
    const def = { frameWidth: 32, frameHeight: 48, columns: 8, rowOrder: ['down', 'left', 'right', 'up'] as any };
    expect(characterFrame(def, 'down', 0)).toMatchObject({ col: 0, row: 0, sx: 0, sy: 0, sw: 32, sh: 48 });
    expect(characterFrame(def, 'left', 2)).toMatchObject({ col: 2, row: 1, sx: 64, sy: 48, sw: 32, sh: 48 });
    expect(characterFrame(def, 'right', 5)).toMatchObject({ col: 5, row: 2, sx: 160, sy: 96 });
    expect(characterFrame(def, 'up', 7)).toMatchObject({ col: 7, row: 3, sx: 224, sy: 144 });
    // Wraps safely and defaults a missing row order to down/left/right/up.
    expect(characterFrame(def, 'down', 8)).toMatchObject({ col: 0, row: 0 });
    expect(characterFrame({ frameWidth: 32, frameHeight: 48, columns: 4 }, 'up', 1)).toMatchObject({ col: 1, row: 3, sx: 32, sy: 144 });
  });

  it('rejects walk sheets outside 2..16 frames per direction or without 4 rows', () => {
    const make = (key: string, columns: number, rows: number) => ({
      kind: 'sprite', key, label: key, path: `/assets/sprites/${key}.png`,
      frameWidth: 32, frameHeight: 48, columns, rows, frameCount: columns * rows,
      rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0], anchor: anchorSprite,
    });
    const art = {
      version: 2, tileSize: 32,
      assets: {
        'sprite.one': make('one', 1, 4),
        'sprite.many': make('many', 17, 4),
        'sprite.three_rows': make('three_rows', 4, 3),
      },
    };
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR, file: 'art-manifest.json' });
    expect(check.ok).toBe(false);
    expect(check.errors.some((e: any) => e.field === 'assets.sprite.one.columns' && /between 2 and 16/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.sprite.many.columns' && /between 2 and 16/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.sprite.three_rows.rows' && /4 rows/.test(e.message))).toBe(true);
  });

});

describe('enemy animation — frame counts come from the manifest', () => {
  let tmp = '';
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-enemy4-'));
    fs.mkdirSync(path.join(tmp, 'sprites'), { recursive: true });
    // 256x64 is the 4-frames-in-a-row enemy sheet size; the prop sheet has the same pixel size.
    fs.copyFileSync(path.join(ASSETS_DIR, 'sprites', 'props.png'), path.join(tmp, 'sprites', 'slime4.png'));
  });
  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('parses and validates a 4-frame enemy (256x64, 4 columns x 1 row) and exposes its four cells', () => {
    const art = {
      version: 2,
      tileSize: 32,
      assets: {
        'enemy.slime4': {
          kind: 'enemy', key: 'slime4', label: 'Animated Slime',
          path: '/assets/sprites/slime4.png',
          frameWidth: 64, frameHeight: 64, columns: 4, rows: 1, frameCount: 4,
          col: 0, row: 0, scale: 1.5, anchor: { x: 0.5, y: 0.5 },
        },
      },
    };
    const check = checkArtManifest(art, { assetsDir: tmp, file: 'art-manifest.json' });
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    const runtime = buildRuntimeManifest(art) as Manifest;
    expect(runtime.enemies.slime4).toMatchObject({ columns: 4, rows: 1, frameCount: 4, col: 0, row: 0, scale: 1.5 });
    expect(enemyFrameCells(runtime.enemies.slime4)).toEqual([
      { col: 0, row: 0 }, { col: 1, row: 0 }, { col: 2, row: 0 }, { col: 3, row: 0 },
    ]);
    // Renderer source rectangles across the row: sx = 0, 64, 128, 192.
    const rects = [0, 1, 2, 3].map((i) => enemyFrameRect(runtime.enemies.slime4, (i * ENEMY_IDLE_FRAME_MS) + 5));
    expect(rects.map((r) => r.sx)).toEqual([0, 64, 128, 192]);
    expect(rects.map((r) => r.sy)).toEqual([0, 0, 0, 0]);
    expect(rects.map((r) => r.frame)).toEqual([0, 1, 2, 3]);
    expect(rects.every((r) => r.phase === 'idle' && r.sw === 64 && r.sh === 64)).toBe(true);
  });

  it('loops while idle and plays the attack frames once when the enemy attacks', () => {
    const def = { columns: 4, rows: 1, frameCount: 4, col: 0, row: 0 };
    // Idle loop: frame advances every ENEMY_IDLE_FRAME_MS and wraps.
    expect(enemyFrameAt(def, 0)).toMatchObject({ frame: 0, phase: 'idle', cell: { col: 0, row: 0 } });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS)).toMatchObject({ frame: 1, phase: 'idle' });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS * 2)).toMatchObject({ frame: 2, phase: 'idle' });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS * 3)).toMatchObject({ frame: 3, phase: 'idle' });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS * 4)).toMatchObject({ frame: 0, phase: 'idle' });

    // Attack: frames 0, 1, 2, 3 at 90 ms each, then back to the idle loop.
    const start = 5000;
    for (let i = 0; i < 4; i++) {
      const at = enemyFrameAt(def, start + i * ENEMY_ATTACK_FRAME_MS, start);
      expect(at).toMatchObject({ frame: i, phase: 'attack', cell: { col: i, row: 0 } });
      expect(enemyFrameRect(def, start + i * ENEMY_ATTACK_FRAME_MS, start).sx).toBe(i * 64);
    }
    const after = enemyFrameAt(def, start + 4 * ENEMY_ATTACK_FRAME_MS + 1, start);
    expect(after.phase).toBe('idle');
    // Before the attack start time the enemy is still idle.
    expect(enemyFrameAt(def, start - 10, start).phase).toBe('idle');
  });

  it('supports a frames cell list and optional idleFrames / attackFrames subsets', () => {
    const def = {
      columns: 4, rows: 2, frameCount: 3,
      frames: [{ col: 0, row: 0 }, { col: 2, row: 1 }, { col: 3, row: 0 }],
      idleFrames: [0, 1], attackFrames: [2],
    };
    expect(enemyFrameCells(def)).toEqual([{ col: 0, row: 0 }, { col: 2, row: 1 }, { col: 3, row: 0 }]);
    expect(enemyFrameAt(def, 0)).toMatchObject({ frame: 0, phase: 'idle', cell: { col: 0, row: 0 } });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS)).toMatchObject({ frame: 1, phase: 'idle', cell: { col: 2, row: 1 } });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS * 2)).toMatchObject({ frame: 0, phase: 'idle' });
    const attack = enemyFrameAt(def, 5000, 5000);
    expect(attack).toMatchObject({ frame: 2, phase: 'attack', cell: { col: 3, row: 0 } });
    expect(enemyFrameRect(def, 5000, 5000)).toMatchObject({ sx: 192, sy: 0, sw: 64, sh: 64 });
    // After its single attack frame, it returns to idle.
    expect(enemyFrameAt(def, 5000 + ENEMY_ATTACK_FRAME_MS, 5000).phase).toBe('idle');
  });

  it('keeps a single-frame enemy exactly like the old fixed cell, during idle and attack', () => {
    const slime = { columns: 4, rows: 2, frameCount: 1, col: 0, row: 0 };
    const bat = { columns: 4, rows: 2, frameCount: 1, col: 1, row: 0 };
    for (const t of [0, 123, 9999]) {
      expect(enemyFrameRect(slime, t)).toMatchObject({ col: 0, row: 0, sx: 0, sy: 0, sw: 64, sh: 64, frame: 0, phase: 'idle' });
      expect(enemyFrameRect(bat, t, t - 10)).toMatchObject({ col: 1, row: 0, sx: 64, sy: 0, sw: 64, sh: 64, frame: 0, phase: 'idle' });
    }
    // Single-cell frames list behaves the same.
    expect(enemyFrameCells({ columns: 4, rows: 2, frameCount: 1, frames: [{ col: 3, row: 1 }] })).toEqual([{ col: 3, row: 1 }]);
  });

  it('validates enemy frame layouts: rows, cell lists, idleFrames and attackFrames', () => {
    const make = (key: string, extra: Record<string, unknown>) => ({
      kind: 'enemy', key, label: key, path: '/assets/sprites/missing.png',
      frameWidth: 64, frameHeight: 64, columns: 4, rows: 2, frameCount: 1,
      col: 0, row: 0, scale: 1.5, anchor: { x: 0.5, y: 0.5 },
      ...extra,
    });
    const art = {
      version: 2, tileSize: 32,
      assets: {
        'enemy.wide': make('wide', { columns: 2, rows: 2, frameCount: 4, col: 0, row: 0 }),
        'enemy.longlist': make('longlist', { frameCount: 3, frames: [{ col: 0, row: 0 }, { col: 1, row: 0 }] }),
        'enemy.badcell': make('badcell', { frameCount: 2, frames: [{ col: 0, row: 0 }, { col: 9, row: 0 }] }),
        'enemy.sub': make('sub', { frameCount: 3, col: 0, attackFrames: [0, 4], idleFrames: [] }),
        'enemy.badtier': make('badtier', { tier: 5 }),
      },
    };
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR, file: 'art-manifest.json' });
    expect(check.ok).toBe(false);
    expect(check.errors.some((e: any) => e.field === 'assets.enemy.wide.frameCount' && /does not fit in a row/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.enemy.longlist.frames' && /frameCount/.test(e.message))).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.enemy.badcell.frames[1]')).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.enemy.sub.attackFrames')).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.enemy.sub.idleFrames')).toBe(true);
    expect(check.errors.some((e: any) => e.field === 'assets.enemy.badtier.tier')).toBe(true);
  });

  const IDLE6 = [0, 1, 2, 3, 4, 5];
  const MOVE6 = [6, 7, 8, 9, 10, 11];
  const ATTACK6 = [12, 13, 14, 15, 16, 17];
  const HURT6 = [18, 19, 20];
  const DEATH6 = [21, 22, 23];

  it('live manifest: all 100 enemies use Sprite Animator action sheets with idle, move, attack, hurt and death clips', () => {
    const art = readJson('data/art-manifest.json');
    const runtime = buildRuntimeManifest(art) as Manifest;
    const keys = Object.keys(runtime.enemies);
    expect(keys.length).toBe(100);
    for (const key of keys) {
      const def = runtime.enemies[key];
      expect(def, key).toMatchObject({
        columns: 6, rows: 4, frameWidth: 64, frameHeight: 64, frameCount: 24,
        idleFrames: IDLE6, moveFrames: MOVE6, attackFrames: ATTACK6, hurtFrames: HURT6, deathFrames: DEATH6,
      });
      expect(def.frames, key).toHaveLength(24);
      expect(def.frames![0], key).toEqual({ col: 0, row: 0 });
      expect(def.frames![6], key).toEqual({ col: 0, row: 1 });
      expect(def.frames![12], key).toEqual({ col: 0, row: 2 });
      expect(def.frames![18], key).toEqual({ col: 0, row: 3 });
      expect(def.frames![23], key).toEqual({ col: 5, row: 3 });
      expect(enemyHasPhaseClips(def), key).toBe(true);
      expect(fs.existsSync(path.join(ASSETS_DIR, def.src.replace(/^\/assets\//, ''))), `${key} sheet`).toBe(true);
      // Every enemy plays all five phases from its own 6x4 action sheet.
      expect(enemyFrameAt(def, 0), key).toMatchObject({ phase: 'idle', cell: { col: 0, row: 0 } });
      expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS, null, { moving: true }), key).toMatchObject({ phase: 'move', cell: { col: 1, row: 1 } });
      expect(enemyFrameAt(def, 1000 + ENEMY_ATTACK_FRAME_MS, 1000), key).toMatchObject({ phase: 'attack', cell: { col: 1, row: 2 } });
      expect(enemyFrameAt(def, 5000, null, { hurtStartMs: 5000 }), key).toMatchObject({ phase: 'hurt', cell: { col: 0, row: 3 } });
      expect(enemyFrameAt(def, 9000, null, { deathStartMs: 9000 }), key).toMatchObject({ phase: 'death', cell: { col: 3, row: 3 } });
    }
    // Demo enemy sheets (new animator builds) and their Navi originals.
    expect(runtime.enemies.gloom_bat).toMatchObject({ src: '/assets/sprites/enemies-anim/gloom_bat6-actions.png', scale: 1.5 });
    expect(runtime.enemies.hollow_bellringer).toMatchObject({ src: '/assets/sprites/enemies-anim/hollow_bellringer6-actions.png', scale: 2.1 });
    expect(runtime.enemies.moss_slime).toMatchObject({ src: '/assets/sprites/enemies-anim/moss_slime6-actions.png', scale: 1.5 });
    expect(runtime.enemies.moss_slime6_battle).toMatchObject({ src: '/assets/sprites/enemies-anim/moss_slime6-actions.png', scale: 1.5 });
    expect(art.assets['image.gloom-bat-original']).toMatchObject({ kind: 'image', path: '/assets/sprites/enemies-anim/gloom_bat.png', columns: 4, rows: 4, frameCount: 8 });
    expect(art.assets['image.hollow-bellringer-original']).toMatchObject({ kind: 'image', path: '/assets/sprites/enemies-anim/hollow_bellringer.png', columns: 4, rows: 4, frameCount: 8 });
    for (const rel of ['enemies-anim/gloom_bat.png', 'enemies-anim/hollow_bellringer.png']) {
      expect(fs.existsSync(path.join(ASSETS_DIR, 'sprites', rel)), rel).toBe(true);
    }
    // Every Bogey monster has its own animated action sheet; the 12 Navi sheets stay as references.
    const bogey = keys.filter((k) => k.startsWith('mon-b'));
    expect(bogey.length).toBe(96);
    const bogeySheets = new Set(bogey.map((k) => runtime.enemies[k].src));
    expect(bogeySheets.size).toBe(96);
    for (const src of bogeySheets) expect(src).toMatch(/^\/assets\/sprites\/enemies-bogey-anim\/mon-b\d{3}-\d{2}\.png$/);
    expect(runtime.enemies['mon-b001-01']).toMatchObject({
      src: '/assets/sprites/enemies-bogey-anim/mon-b001-01.png', scale: 1.5, label: 'Cloudmite Pup', tier: 'Common',
    });
    expect(runtime.enemies['mon-b108-18']).toMatchObject({
      src: '/assets/sprites/enemies-bogey-anim/mon-b108-18.png', tier: 'Epic',
    });
    for (let i = 1; i <= 12; i++) {
      const n = String(i).padStart(2, '0');
      expect(art.assets[`image.enemies-bogey-${n}`]).toMatchObject({
        kind: 'image', path: `/assets/sprites/enemies-bogey/enemies-bogey-${n}.png`, columns: 4, rows: 2, frameCount: 8,
      });
    }
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR });
    expect(check.ok).toBe(true);
    expect(check.untracked).toEqual([]);
    expect(check.imagesOnDisk).toBe(155);
    expect(check.assetsChecked).toBe(171);
  });

  it('live manifest: every playable hero walks with an 8-frame Sprite Animator sheet; originals stay as image references', () => {
    const art = readJson('data/art-manifest.json');
    const runtime = buildRuntimeManifest(art) as Manifest;
    for (const key of ['rin', 'mira', 'tobin', 'sable']) {
      const def = runtime.sprites[key];
      expect(def, key).toMatchObject({
        src: `/assets/sprites/${key}8.png`, frameWidth: 32, frameHeight: 48, columns: 8, rows: 4, frameCount: 32,
        rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0, 1, 2, 3, 4, 5, 6, 7],
      });
      expect(walkColumns(def), key).toEqual([0, 1, 2, 3, 4, 5, 6, 7]);
      expect(walkFrameColumn(def, 0, true)).toBe(0);
      expect(walkFrameColumn(def, 40, true)).toBe(1);
      expect(walkFrameColumn(def, WALK_CYCLE_MS - 1, true)).toBe(7);
      expect(walkFrameColumn(def, WALK_CYCLE_MS, true)).toBe(0);
      expect(characterFrame(def, 'down', 7)).toMatchObject({ col: 7, row: 0, sx: 224, sy: 0, sw: 32, sh: 48 });
      expect(characterFrame(def, 'left', 3)).toMatchObject({ col: 3, row: 1, sx: 96, sy: 48 });
      expect(characterFrame(def, 'right', 5)).toMatchObject({ col: 5, row: 2, sx: 160, sy: 96 });
      expect(characterFrame(def, 'up', 0)).toMatchObject({ col: 0, row: 3, sx: 0, sy: 144 });
      expect(def.idleColumns, key).toBeUndefined();
      expect(def.talkColumns, key).toBeUndefined();
      expect(fs.existsSync(path.join(ASSETS_DIR, 'sprites', `${key}8.png`)), `${key}8.png`).toBe(true);
      // Navi's original 4-frame sheets are not overwritten.
      expect(art.assets[`image.${key}-original`]).toMatchObject({
        kind: 'image', path: `/assets/sprites/${key}.png`, frameWidth: 32, frameHeight: 48, columns: 4, rows: 4, frameCount: 16,
      });
      expect(fs.existsSync(path.join(ASSETS_DIR, 'sprites', `${key}.png`)), `${key}.png`).toBe(true);
    }
  });

  it('live manifest: every NPC has walk, idle and talk columns; originals stay as image references', () => {
    const art = readJson('data/art-manifest.json');
    const runtime = buildRuntimeManifest(art) as Manifest;
    for (const key of ['elder', 'shopkeep', 'innkeep']) {
      const def = runtime.sprites[key];
      expect(def, key).toMatchObject({
        src: `/assets/sprites/${key}_npc.png`, frameWidth: 32, frameHeight: 48, columns: 10, rows: 4, frameCount: 40,
        rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0, 1, 2, 3],
        idleColumns: [4, 5], talkColumns: [6, 7, 8, 9],
      });
      expect(walkColumns(def), key).toEqual([0, 1, 2, 3]);
      expect(walkFrameColumn(def, 0, true)).toBe(0);
      expect(walkFrameColumn(def, WALK_CYCLE_MS - 1, true)).toBe(3);
      expect(characterAnimColumn(def, 0, 'idle')).toBe(4);
      expect(characterAnimColumn(def, NPC_IDLE_FRAME_MS, 'idle')).toBe(5);
      expect(characterAnimColumn(def, NPC_IDLE_FRAME_MS * 2, 'idle')).toBe(4);
      expect(characterAnimColumn(def, 0, 'talk')).toBe(6);
      expect(characterAnimColumn(def, NPC_TALK_FRAME_MS, 'talk')).toBe(7);
      expect(characterAnimColumn(def, NPC_TALK_FRAME_MS * 2, 'talk')).toBe(8);
      expect(characterAnimColumn(def, NPC_TALK_FRAME_MS * 3, 'talk')).toBe(9);
      expect(characterAnimColumn(def, NPC_TALK_FRAME_MS * 4, 'talk')).toBe(6);
      expect(characterAnimColumn(def, 500, 'move')).toBe(walkFrameColumn(def, 500, true));
      expect(characterFrame(def, 'down', 9)).toMatchObject({ col: 9, row: 0, sx: 288, sy: 0, sw: 32, sh: 48 });
      expect(fs.existsSync(path.join(ASSETS_DIR, 'sprites', `${key}_npc.png`)), `${key}_npc.png`).toBe(true);
      expect(art.assets[`image.${key}-original`]).toMatchObject({
        kind: 'image', path: `/assets/sprites/${key}.png`, columns: 4, rows: 4, frameCount: 16,
      });
      expect(fs.existsSync(path.join(ASSETS_DIR, 'sprites', `${key}.png`)), `${key}.png`).toBe(true);
    }
  });

  it('live manifest: Moss Slime has 6-frame idle, move, attack, hurt and death clips', () => {
    const art = readJson('data/art-manifest.json');
    const runtime = buildRuntimeManifest(art) as Manifest;
    const def = runtime.enemies.moss_slime;
    expect(def).toMatchObject({
      src: '/assets/sprites/enemies-anim/moss_slime6-actions.png',
      frameWidth: 64, frameHeight: 64, columns: 6, rows: 4, frameCount: 24, scale: 1.5,
      idleFrames: IDLE6, moveFrames: MOVE6, attackFrames: ATTACK6, hurtFrames: HURT6, deathFrames: DEATH6,
    });
    expect(enemyHasPhaseClips(def)).toBe(true);
    expect(def.frames).toHaveLength(24);
    expect(def.frames![5]).toEqual({ col: 5, row: 0 });
    expect(def.frames![6]).toEqual({ col: 0, row: 1 });
    expect(def.frames![12]).toEqual({ col: 0, row: 2 });
    expect(def.frames![18]).toEqual({ col: 0, row: 3 });
    expect(def.frames![23]).toEqual({ col: 5, row: 3 });
    // Idle loops all 6 row-0 frames.
    expect(enemyFrameAt(def, 0)).toMatchObject({ frame: 0, phase: 'idle', cell: { col: 0, row: 0 } });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS * 5)).toMatchObject({ frame: 5, phase: 'idle', cell: { col: 5, row: 0 } });
    expect(enemyFrameAt(def, ENEMY_IDLE_FRAME_MS * 6)).toMatchObject({ frame: 0, phase: 'idle' });
    // Move loops all 6 row-1 frames while the enemy approaches.
    expect(enemyFrameAt(def, 0, null, { moving: true })).toMatchObject({ frame: 6, phase: 'move', cell: { col: 0, row: 1 } });
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS, null, { moving: true })).toMatchObject({ frame: 7, phase: 'move', cell: { col: 1, row: 1 } });
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS * 5, null, { moving: true })).toMatchObject({ frame: 11, phase: 'move', cell: { col: 5, row: 1 } });
    expect(enemyFrameAt(def, 0, null, {})).toMatchObject({ phase: 'idle' });
    // Attack plays all 6 row-2 frames once, then returns to idle.
    expect(enemyFrameAt(def, 1000, 1000)).toMatchObject({ frame: 12, phase: 'attack', cell: { col: 0, row: 2 } });
    expect(enemyFrameAt(def, 1000 + ENEMY_ATTACK_FRAME_MS * 5, 1000)).toMatchObject({ frame: 17, phase: 'attack', cell: { col: 5, row: 2 } });
    expect(enemyFrameAt(def, 1000 + ENEMY_ATTACK_FRAME_MS * 6, 1000)).toMatchObject({ phase: 'idle' });
    // Hurt plays 3 frames of row 3 (cols 0-2), then settles.
    expect(enemyFrameAt(def, 5000, null, { hurtStartMs: 5000 })).toMatchObject({ frame: 18, phase: 'hurt', cell: { col: 0, row: 3 } });
    expect(enemyFrameAt(def, 5000 + ENEMY_HURT_FRAME_MS * 2, null, { hurtStartMs: 5000 })).toMatchObject({ frame: 20, phase: 'hurt', cell: { col: 2, row: 3 } });
    expect(enemyFrameAt(def, 5000 + ENEMY_HURT_FRAME_MS * 3, null, { hurtStartMs: 5000 })).toMatchObject({ phase: 'idle' });
    // Death plays 3 frames of row 3 (cols 3-5) and holds the last one.
    expect(enemyFrameAt(def, 9000, null, { deathStartMs: 9000 })).toMatchObject({ frame: 21, phase: 'death', cell: { col: 3, row: 3 } });
    expect(enemyFrameAt(def, 9000 + ENEMY_DEATH_FRAME_MS * 2, null, { deathStartMs: 9000 })).toMatchObject({ frame: 23, phase: 'death', cell: { col: 5, row: 3 } });
    expect(enemyFrameAt(def, 9000 + ENEMY_DEATH_FRAME_MS * 100, null, { deathStartMs: 9000 })).toMatchObject({ frame: 23, phase: 'death' });
    expect(enemyFrameRect(def, 9000 + ENEMY_DEATH_FRAME_MS, null, { deathStartMs: 9000 })).toMatchObject({ sx: 4 * 64, sy: 3 * 64, sw: 64, sh: 64 });
    // The alternate battle entry shares the full 6x4 action sheet and all five clips; the 2-row sheet stays as a reference image.
    const battleSheet = runtime.enemies.moss_slime6_battle;
    expect(battleSheet).toMatchObject({
      src: '/assets/sprites/enemies-anim/moss_slime6-actions.png',
      columns: 6, rows: 4, frameWidth: 64, frameHeight: 64, frameCount: 24,
      idleFrames: IDLE6, moveFrames: MOVE6, attackFrames: ATTACK6, hurtFrames: HURT6, deathFrames: DEATH6,
    });
    expect(enemyFrameAt(battleSheet, 0)).toMatchObject({ phase: 'idle', cell: { col: 0, row: 0 } });
    expect(enemyFrameAt(battleSheet, 1000, 1000)).toMatchObject({ phase: 'attack', cell: { col: 0, row: 2 } });
    expect(art.assets['image.moss-slime6-battle']).toMatchObject({
      kind: 'image', path: '/assets/sprites/enemies-anim/moss_slime6-battle.png', columns: 6, rows: 2, frameCount: 12,
    });
  });

  it('marks enemy attacks in battle events so the UI can play the attack frames', () => {
    const db = loadDb();
    const state = freshState(db);
    const battle = startBattle(db, state, 'bat_slime');
    const events = resolveRound(db, state, battle, {});
    const enemyAttacks = events.filter((e) => e.type === 'enemy');
    expect(enemyAttacks.length).toBeGreaterThan(0);
    for (const ev of enemyAttacks) {
      expect(ev.source).toBeTruthy();
      expect(battle.enemies.some((e) => e.uid === ev.source)).toBe(true);
    }
  });
});


// ---------------------------------------------------------------------------
// Sprite animator output: enemy move / hurt / death and NPC idle / talk
// ---------------------------------------------------------------------------

describe('enemy move, hurt and death phases (sprite animator sheets)', () => {
  // A Navi-layout action sheet: 4x4 grid of 64 px cells.
  // Row 0 idle [0..3], row 1 move [4..7], row 2 attack [8..11], row 3 hurt [12,13] + death [14,15].
  const cellAt = (frame: number) => ({ col: frame % 4, row: Math.floor(frame / 4) });
  const allCells = Array.from({ length: 16 }, (_, i) => cellAt(i));
  const def = {
    columns: 4, rows: 4, cell: 64, frameWidth: 64, frameHeight: 64, frameCount: 16,
    frames: allCells,
    idleFrames: [0, 1, 2, 3],
    moveFrames: [4, 5, 6, 7],
    attackFrames: [8, 9, 10, 11],
    hurtFrames: [12, 13],
    deathFrames: [14, 15],
  };

  it('loops the move row while the engine moves the enemy', () => {
    expect(enemyFrameAt(def, 0, null, { moving: true })).toMatchObject({ frame: 4, phase: 'move' });
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS - 1, null, { moving: true })).toMatchObject({ frame: 4, phase: 'move' });
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS, null, { moving: true })).toMatchObject({ frame: 5, phase: 'move' });
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS * 4, null, { moving: true })).toMatchObject({ frame: 4, phase: 'move', cell: { col: 0, row: 1 } });
    // Standing still ignores the move row.
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS, null, {})).toMatchObject({ frame: 0, phase: 'idle' });
    expect(enemyFrameAt(def, ENEMY_MOVE_FRAME_MS, null, { moving: false })).toMatchObject({ frame: 0, phase: 'idle' });
  });

  it('plays the hurt frames once, then returns to idle or move', () => {
    const start = 5000;
    expect(enemyFrameAt(def, start, null, { hurtStartMs: start })).toMatchObject({ frame: 12, phase: 'hurt', cell: { col: 0, row: 3 } });
    expect(enemyFrameAt(def, start + ENEMY_HURT_FRAME_MS, null, { hurtStartMs: start })).toMatchObject({ frame: 13, phase: 'hurt' });
    // Two frames only: after that it falls back to the idle loop (or the move loop when moving).
    const after = enemyFrameAt(def, start + ENEMY_HURT_FRAME_MS * 2, null, { hurtStartMs: start });
    expect(after.phase).toBe('idle');
    expect(after.frame).toBeLessThan(4);
    expect(enemyFrameAt(def, start + ENEMY_HURT_FRAME_MS * 2, null, { hurtStartMs: start, moving: true })).toMatchObject({ phase: 'move' });
    // Before the hurt started, nothing changes.
    expect(enemyFrameAt(def, start - 1, null, { hurtStartMs: start })).toMatchObject({ phase: 'idle' });
    // Without hurtFrames a hurt still returns the idle frames (no crash, no stuck phase).
    const plain = { ...def, hurtFrames: undefined };
    const noHurt = enemyFrameAt(plain, start, null, { hurtStartMs: start, moving: true });
    expect(noHurt.phase).toBe('move');
  });

  it('plays the death frames once and holds the last frame', () => {
    const start = 9000;
    expect(enemyFrameAt(def, start - 10)).toMatchObject({ phase: 'idle' });
    expect(enemyFrameAt(def, start, null, { deathStartMs: start })).toMatchObject({ frame: 14, phase: 'death', cell: { col: 2, row: 3 } });
    expect(enemyFrameAt(def, start + ENEMY_DEATH_FRAME_MS - 1, null, { deathStartMs: start })).toMatchObject({ frame: 14, phase: 'death' });
    expect(enemyFrameAt(def, start + ENEMY_DEATH_FRAME_MS, null, { deathStartMs: start })).toMatchObject({ frame: 15, phase: 'death', cell: { col: 3, row: 3 } });
    // Held for a long time after the last frame.
    expect(enemyFrameAt(def, start + ENEMY_DEATH_FRAME_MS * 200, null, { deathStartMs: start })).toMatchObject({ frame: 15, phase: 'death' });
    // Death wins over attack and hurt.
    expect(enemyFrameAt(def, start + 10, start, { hurtStartMs: start, deathStartMs: start, moving: true })).toMatchObject({ frame: 14, phase: 'death' });
  });

  it('attack still wins over hurt and move, and 8-frame rows map to the wider sheet', () => {
    const atkStart = 2000;
    expect(enemyFrameAt(def, atkStart + 10, atkStart, { hurtStartMs: atkStart, moving: true })).toMatchObject({ phase: 'attack', frame: 8 });
    // 8 frames per row: 4 hurt + 4 death columns in row 3, 512x256 sheet.
    const wideCells = Array.from({ length: 32 }, (_, i) => ({ col: i % 8, row: Math.floor(i / 8) }));
    const wide = {
      columns: 8, rows: 4, cell: 64, frameWidth: 64, frameHeight: 64, frameCount: 32,
      frames: wideCells,
      idleFrames: [0, 1, 2, 3, 4, 5, 6, 7], moveFrames: [8, 9, 10, 11, 12, 13, 14, 15],
      attackFrames: [16, 17, 18, 19, 20, 21, 22, 23],
      hurtFrames: [24, 25, 26, 27], deathFrames: [28, 29, 30, 31],
    };
    expect(enemyFrameAt(wide, 0, null, { hurtStartMs: 0 })).toMatchObject({ frame: 24, cell: { col: 0, row: 3 } });
    expect(enemyFrameAt(wide, ENEMY_HURT_FRAME_MS * 3, null, { hurtStartMs: 0 })).toMatchObject({ frame: 27, cell: { col: 3, row: 3 } });
    expect(enemyFrameAt(wide, ENEMY_HURT_FRAME_MS * 4, null, { hurtStartMs: 0 }).phase).toBe('idle');
    expect(enemyFrameAt(wide, ENEMY_DEATH_FRAME_MS * 3, null, { deathStartMs: 0 })).toMatchObject({ frame: 31, cell: { col: 7, row: 3 }, phase: 'death' });
    // The frame rect uses the cell's source rectangle.
    expect(enemyFrameRect(wide, ENEMY_DEATH_FRAME_MS * 3, null, { deathStartMs: 0 })).toMatchObject({ sx: 7 * 64, sy: 3 * 64, sw: 64, sh: 64, frame: 31, phase: 'death' });
  });

  it('old 8-frame engine sheets keep working unchanged', () => {
    const demo = {
      columns: 4, rows: 4, cell: 64, frameWidth: 64, frameHeight: 64, frameCount: 8,
      frames: [...[0, 1, 2, 3].map((col) => ({ col, row: 0 })), ...[0, 1, 2, 3].map((col) => ({ col, row: 2 }))],
      idleFrames: [0, 1, 2, 3], attackFrames: [4, 5, 6, 7],
    };
    // No moveFrames: moving is ignored and idle keeps looping.
    expect(enemyFrameAt(demo, 330, null, { moving: true })).toMatchObject({ cell: { col: 1, row: 0 }, phase: 'idle' });
    // No hurtFrames / deathFrames: those phases are skipped and the idle loop keeps playing.
    expect(enemyFrameAt(demo, 10, null, { hurtStartMs: 0 }).phase).toBe('idle');
    expect(enemyFrameAt(demo, 10, null, { deathStartMs: 0 }).phase).toBe('idle');
    expect(enemyFrameAt(demo, 640, null, {})).toMatchObject({ cell: { col: 2, row: 0 }, phase: 'idle' });
  });
});

describe('NPC idle and talk columns (sprite animator sheets)', () => {
  // NPC sheet: 10 columns per row; walk [0..3], idle [4,5], talk [6..9].
  const npc = { columns: 10, animFrames: [0, 1, 2, 3], idleColumns: [4, 5], talkColumns: [6, 7, 8, 9] };
  const plainWalk = { columns: 4, animFrames: [0, 1, 2, 3] };

  it('idle breathes through idleColumns and falls back to column 0 without them', () => {
    expect(characterAnimColumn(npc, 0, 'idle')).toBe(4);
    expect(characterAnimColumn(npc, NPC_IDLE_FRAME_MS - 1, 'idle')).toBe(4);
    expect(characterAnimColumn(npc, NPC_IDLE_FRAME_MS, 'idle')).toBe(5);
    expect(characterAnimColumn(npc, NPC_IDLE_FRAME_MS * 2, 'idle')).toBe(4);
    // Default state is idle.
    expect(characterAnimColumn(npc, NPC_IDLE_FRAME_MS)).toBe(5);
    // Old sheets without idleColumns stand on the first walk column.
    expect(characterAnimColumn(plainWalk, 0, 'idle')).toBe(0);
    expect(characterAnimColumn(plainWalk, 5000, 'idle')).toBe(0);
    expect(characterAnimColumn(null, 10, 'idle')).toBe(0);
    // A single idle column stays put.
    expect(characterAnimColumn({ columns: 10, idleColumns: [4] }, 1000, 'idle')).toBe(4);
  });

  it('talk loops the talkColumns at the talk speed', () => {
    expect(characterAnimColumn(npc, 0, 'talk')).toBe(6);
    expect(characterAnimColumn(npc, NPC_TALK_FRAME_MS, 'talk')).toBe(7);
    expect(characterAnimColumn(npc, NPC_TALK_FRAME_MS * 2, 'talk')).toBe(8);
    expect(characterAnimColumn(npc, NPC_TALK_FRAME_MS * 3, 'talk')).toBe(9);
    expect(characterAnimColumn(npc, NPC_TALK_FRAME_MS * 4, 'talk')).toBe(6);
    // No talkColumns: hold the idle pose (or column 0).
    expect(characterAnimColumn({ columns: 10, idleColumns: [4, 5] }, 100, 'talk')).toBe(4);
    expect(characterAnimColumn(plainWalk, 100, 'talk')).toBe(0);
  });

  it('move keeps the normal walk cycle for any frame count', () => {
    expect(characterAnimColumn(npc, 0, 'move')).toBe(walkFrameColumn(npc, 0, true));
    expect(characterAnimColumn(npc, 1500, 'move')).toBe(walkFrameColumn(npc, 1500, true));
    // Columns outside the sheet are ignored, not drawn.
    const odd = { columns: 10, animFrames: [0, 1, 2, 3], idleColumns: [99, -1], talkColumns: [12] };
    expect(characterAnimColumn(odd, 0, 'idle')).toBe(0);
    expect(characterAnimColumn(odd, 0, 'talk')).toBe(6 - 6);
    expect(characterAnimColumn(odd, NPC_IDLE_FRAME_MS * 3, 'idle')).toBe(0);
  });

  it('manifest check and runtime manifest accept idleColumns, talkColumns and the enemy action lists', () => {
    const art = readJson('data/art-manifest.json');
    art.assets['sprite.anim_npc_test'] = {
      kind: 'sprite', key: 'anim_npc_test', label: 'Anim NPC test', path: '/assets/sprites/shopkeep.png',
      frameWidth: 32, frameHeight: 48, columns: 10, rows: 4, frameCount: 40,
      rowOrder: ['down', 'left', 'right', 'up'], animFrames: [0, 1, 2, 3], idleColumns: [4, 5], talkColumns: [6, 7, 8, 9],
      anchor: anchorSprite,
    };
    art.assets['enemy.anim_action_test'] = {
      kind: 'enemy', key: 'anim_action_test', label: 'Anim action test', path: '/assets/sprites/enemies-anim/moss_slime.png',
      frameWidth: 64, frameHeight: 64, columns: 4, rows: 4, frameCount: 16, scale: 1.5,
      frames: Array.from({ length: 16 }, (_, i) => ({ col: i % 4, row: Math.floor(i / 4) })),
      idleFrames: [0, 1, 2, 3], moveFrames: [4, 5, 6, 7], attackFrames: [8, 9, 10, 11],
      hurtFrames: [12, 13], deathFrames: [14, 15], tier: 'Common',
    };
    art.assets['enemy.anim_action_bad'] = {
      kind: 'enemy', key: 'anim_action_bad', label: 'Bad action test', path: '/assets/sprites/enemies-anim/moss_slime.png',
      frameWidth: 64, frameHeight: 64, columns: 4, rows: 4, frameCount: 16, scale: 1.5,
      frames: Array.from({ length: 16 }, (_, i) => ({ col: i % 4, row: Math.floor(i / 4) })),
      hurtFrames: [16], deathFrames: [],
    };
    const fields = (errors: Array<{ field: string }>) => errors.map((e) => e.field).join('\n');
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR, file: 'art-manifest.json' });
    const bad = fields(check.errors);
    expect(bad).toMatch(/enemy\.anim_action_bad\.hurtFrames/);
    expect(bad).toMatch(/enemy\.anim_action_bad\.deathFrames/);
    expect(bad).not.toMatch(/sprite\.anim_npc_test\.(idleColumns|talkColumns|animFrames)/);
    expect(bad).not.toMatch(/enemy\.anim_action_test\.(idleFrames|moveFrames|attackFrames|hurtFrames|deathFrames|frames)/);
    // A bad column list on a sprite is reported too.
    art.assets['sprite.anim_npc_test'].talkColumns = [10];
    const badCols = fields(checkArtManifest(art, { assetsDir: ASSETS_DIR, file: 'art-manifest.json' }).errors);
    expect(badCols).toMatch(/sprite\.anim_npc_test\.talkColumns/);
    // Runtime manifest passes the fields through.
    delete art.assets['enemy.anim_action_bad'];
    art.assets['sprite.anim_npc_test'].talkColumns = [6, 7, 8, 9];
    const runtime = buildRuntimeManifest(art) as Manifest;
    expect(runtime.sprites['anim_npc_test']).toMatchObject({ idleColumns: [4, 5], talkColumns: [6, 7, 8, 9] });
    expect(runtime.enemies['anim_action_test']).toMatchObject({ moveFrames: [4, 5, 6, 7], hurtFrames: [12, 13], deathFrames: [14, 15] });
    // The animator output drives the engine helpers directly.
    const npcDef = runtime.sprites['anim_npc_test'];
    expect(characterAnimColumn(npcDef, NPC_TALK_FRAME_MS, 'talk')).toBe(7);
    expect(enemyFrameAt(runtime.enemies['anim_action_test'], ENEMY_DEATH_FRAME_MS, null, { deathStartMs: 0 })).toMatchObject({ frame: 15, phase: 'death' });
  });
});
