import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore - shared plain-JS helper used by the server and the CLI.
import { buildRuntimeManifest, checkArtManifest } from '../../scripts/lib/art-manifest.mjs';
import {
  characterFrame,
  enemyFrameAt,
  enemyFrameCells,
  enemyFrameRect,
  walkColumns,
  walkFrameColumn,
  ENEMY_ATTACK_FRAME_MS,
  ENEMY_IDLE_FRAME_MS,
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

  it('live manifest: all seven character sheets are 4 columns x 4 rows of 32x48', () => {
    const db = loadDb();
    for (const key of ['rin', 'mira', 'tobin', 'sable', 'elder', 'shopkeep', 'innkeep']) {
      expect(db.manifest.sprites[key]).toMatchObject({ columns: 4, rows: 4, frameWidth: 32, frameHeight: 48 });
      expect(walkColumns(db.manifest.sprites[key])).toEqual([0, 1, 2, 3]);
      expect(characterFrame(db.manifest.sprites[key], 'up', 3)).toMatchObject({ sx: 96, sy: 144, sw: 32, sh: 48 });
    }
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

  it('live manifest: 99 enemies (3 animated demo + 96 Bogey pack), 12 animated sheets, 40 images, 139 assets', () => {
    const art = readJson('data/art-manifest.json');
    const runtime = buildRuntimeManifest(art) as Manifest;
    const keys = Object.keys(runtime.enemies);
    expect(keys.length).toBe(99);
    // Demo enemies use Navi's 4x4 256x256 animation sheets: row 0 idle, row 2 attack.
    for (const [key, scale] of [['moss_slime', 1.5], ['gloom_bat', 1.5], ['hollow_bellringer', 2.1]] as const) {
      const def = runtime.enemies[key];
      expect(def).toMatchObject({
        src: `/assets/sprites/enemies-anim/${key}.png`,
        columns: 4, rows: 4, frameWidth: 64, frameHeight: 64, frameCount: 8, scale,
        idleFrames: [0, 1, 2, 3], attackFrames: [4, 5, 6, 7],
      });
      expect(def.frames).toHaveLength(8);
      expect(def.frames!.slice(0, 4)).toEqual([0, 1, 2, 3].map((col) => ({ col, row: 0 })));
      expect(def.frames!.slice(4, 8)).toEqual([0, 1, 2, 3].map((col) => ({ col, row: 2 })));
      // Idle loops row 0, and an attack plays row 2 frame by frame.
      expect(enemyFrameAt(def, 0)).toMatchObject({ cell: { col: 0, row: 0 }, phase: 'idle' });
      expect(enemyFrameAt(def, 330)).toMatchObject({ cell: { col: 1, row: 0 }, phase: 'idle' });
      expect(enemyFrameAt(def, 1000, 1000)).toMatchObject({ cell: { col: 0, row: 2 }, phase: 'attack' });
      expect(enemyFrameAt(def, 1000 + 90, 1000)).toMatchObject({ cell: { col: 1, row: 2 }, phase: 'attack' });
      expect(enemyFrameAt(def, 1000 + 360, 1000)).toMatchObject({ cell: { col: 0, row: 0 }, phase: 'idle' });
    }
    const bogey = keys.filter((k) => k.startsWith('mon-b'));
    expect(bogey.length).toBe(96);
    const sheets = new Set(bogey.map((k) => runtime.enemies[k].src));
    expect(sheets.size).toBe(12);
    for (const sheet of sheets) expect(sheet).toMatch(/^\/assets\/sprites\/enemies-bogey\/enemies-bogey-(0[1-9]|1[0-2])\.png$/);
    expect(runtime.enemies['mon-b001-01']).toMatchObject({
      src: '/assets/sprites/enemies-bogey/enemies-bogey-01.png',
      col: 0, row: 0, frameCount: 1, scale: 1.5, label: 'Cloudmite Pup', tier: 'Common',
    });
    expect(runtime.enemies['mon-b108-18']).toMatchObject({ src: '/assets/sprites/enemies-bogey/enemies-bogey-12.png', col: 3, row: 1, tier: 'Epic' });
    // Every cell of every Bogey sheet is used exactly once.
    for (const sheet of sheets) {
      const cells = bogey.filter((k) => runtime.enemies[k].src === sheet).map((k) => `${runtime.enemies[k].col},${runtime.enemies[k].row}`);
      expect(new Set(cells).size).toBe(8);
    }
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR });
    expect(check.ok).toBe(true);
    expect(check.untracked).toEqual([]);
    expect(check.imagesOnDisk).toBe(40);
    expect(check.assetsChecked).toBe(139);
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
