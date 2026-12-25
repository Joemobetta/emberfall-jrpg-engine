import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { buildRuntimeManifest, checkArtManifest, createArtManifestFromLegacy, syncArtManifest } from '../../scripts/lib/art-manifest.mjs';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { roundTripData, validateDataName, validateProject } from '../../scripts/lib/project-checks.mjs';
import { loadDb } from './helpers';

const ROOT = process.cwd();
const DATA_DIR = path.join(ROOT, 'data');
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');

function readJson(rel: string): any {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
}

describe('project validation on the real data', () => {
  it('passes with zero errors and zero warnings', () => {
    const report = validateProject({ dataDir: DATA_DIR, assetsDir: ASSETS_DIR });
    expect(report.ok).toBe(true);
    expect(report.summary.errors).toBe(0);
    expect(report.summary.warnings).toBe(0);
    expect(report.filesChecked).toBe(26);
  });

  it('checks the art manifest against public/assets', () => {
    const art = readJson('data/art-manifest.json');
    const check = checkArtManifest(art, { assetsDir: ASSETS_DIR });
    expect(check.ok).toBe(true);
    expect(check.errors).toEqual([]);
    expect(check.assetsChecked).toBe(Object.keys(art.assets).length);
    expect(check.untracked).toEqual([]);
    expect(check.imagesOnDisk).toBeGreaterThanOrEqual(18);
  });

  it('reports broken data with the file and field to fix', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-validate-'));
    try {
      fs.cpSync(DATA_DIR, tmp, { recursive: true });
      const charsFile = path.join(tmp, 'characters.json');
      const chars = JSON.parse(fs.readFileSync(charsFile, 'utf8'));
      chars.characters[0].base.atk = 'strong';
      chars.characters[1].sprite = 'missing_sprite';
      fs.writeFileSync(charsFile, JSON.stringify(chars, null, 2));

      const loreFile = path.join(tmp, 'lore.json');
      const lore = JSON.parse(fs.readFileSync(loreFile, 'utf8'));
      lore.entries[0].body += '\n\nSee [[Nowhere|no_such_entry]].';
      fs.writeFileSync(loreFile, JSON.stringify(lore, null, 2));

      const npcFile = path.join(tmp, 'npcs.json');
      const npcs = JSON.parse(fs.readFileSync(npcFile, 'utf8'));
      npcs.npcs[0].dialogue.default = 'no_such_dialogue';
      npcs.npcs[0].home.x = 999;
      fs.writeFileSync(npcFile, JSON.stringify(npcs, null, 2));

      const report = validateProject({ dataDir: tmp, assetsDir: ASSETS_DIR });
      expect(report.ok).toBe(false);
      const charErrors = report.errorsByFile['characters.json'] || [];
      expect(charErrors.some((e: any) => e.field === 'characters[0].base.atk')).toBe(true);
      expect(charErrors.some((e: any) => e.field === 'characters[1].sprite')).toBe(true);
      const loreErrors = report.errorsByFile['lore.json'] || [];
      expect(loreErrors.some((e: any) => e.field.includes('no_such_entry') && e.message.includes('Broken lore link'))).toBe(true);
      const npcErrors = report.errorsByFile['npcs.json'] || [];
      expect(npcErrors.some((e: any) => e.field === 'npcs[0].dialogue.default')).toBe(true);
      expect(npcErrors.some((e: any) => e.field === 'npcs[0].home.x')).toBe(true);

      // Save feedback for one file only shows issues for that file.
      const single = validateDataName({ dataDir: tmp, assetsDir: ASSETS_DIR, name: 'characters' });
      expect(single.errors.length).toBeGreaterThan(0);
      expect(single.errors.every((e: any) => e.file === 'characters.json')).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('flags NPCs that are not on their home map or stand on a solid tile', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-npc-place-'));
    try {
      fs.cpSync(DATA_DIR, tmp, { recursive: true });
      const townFile = path.join(tmp, 'maps', 'town.json');
      const town = JSON.parse(fs.readFileSync(townFile, 'utf8'));
      town.entities = town.entities.filter((e: any) => e.id !== 'npc_tilda');
      fs.writeFileSync(townFile, JSON.stringify(town, null, 2));
      const npcFile = path.join(tmp, 'npcs.json');
      const npcs = JSON.parse(fs.readFileSync(npcFile, 'utf8'));
      const bram = npcs.npcs.find((n: any) => n.id === 'bram');
      bram.home.x = 0; bram.home.y = 0; // solid tree border tile
      bram.schedule[0].x = 0; bram.schedule[0].y = 0;
      fs.writeFileSync(npcFile, JSON.stringify(npcs, null, 2));
      const report = validateProject({ dataDir: tmp, assetsDir: ASSETS_DIR });
      const npcErrors = report.errorsByFile['npcs.json'] || [];
      expect(npcErrors.some((e: any) => e.message.includes('is not placed on map "town"') && e.message.includes('tilda'))).toBe(true);
      expect(npcErrors.some((e: any) => e.field === 'npcs[2].home' && e.message.includes('is solid'))).toBe(true);
      expect(npcErrors.some((e: any) => e.field === 'npcs[2].schedule[0]' && e.message.includes('is solid'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('flags a missing image and a wrong frame size', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-assets-'));
    try {
      fs.mkdirSync(path.join(tmp, 'portraits'), { recursive: true });
      fs.copyFileSync(path.join(ASSETS_DIR, 'portraits', 'rin.png'), path.join(tmp, 'portraits', 'rin.png'));
      const art = {
        version: 2,
        tileSize: 32,
        assets: {
          'portrait.rin': {
            kind: 'portrait', key: 'rin', path: '/assets/portraits/rin.png',
            frameWidth: 48, frameHeight: 48, columns: 1, rows: 1, frameCount: 1, anchor: { x: 0.5, y: 0.5 },
          },
          'sprite.ghost': {
            kind: 'sprite', key: 'ghost', path: '/assets/sprites/ghost.png',
            frameWidth: 32, frameHeight: 48, columns: 4, rows: 4, frameCount: 16, anchor: { x: 0.5, y: 1 },
          },
        },
      };
      const check = checkArtManifest(art, { assetsDir: tmp, file: 'art-manifest.json' });
      expect(check.ok).toBe(false);
      expect(check.errors.some((e: any) => e.field === 'assets.portrait.rin.frameWidth' && e.message.includes('192x192'))).toBe(true);
      expect(check.errors.some((e: any) => e.field === 'assets.sprite.ghost.path' && e.message.includes('not found'))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

describe('art manifest sync and runtime manifest', () => {
  it('syncs a new image into the manifest without touching code', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-sync-'));
    try {
      fs.mkdirSync(path.join(tmp, 'portraits'), { recursive: true });
      fs.copyFileSync(path.join(ASSETS_DIR, 'portraits', 'rin.png'), path.join(tmp, 'portraits', 'navi_rin.png'));
      const empty = { version: 2, tileSize: 32, assets: {} };
      const synced = syncArtManifest(empty, { assetsDir: tmp });
      expect(synced.added).toEqual(['portrait.navi_rin']);
      expect(synced.manifest.assets['portrait.navi_rin']).toMatchObject({
        kind: 'portrait', key: 'navi_rin', path: '/assets/portraits/navi_rin.png',
        frameWidth: 192, frameHeight: 192, columns: 1, rows: 1, frameCount: 1, anchor: { x: 0.5, y: 0.5 },
      });
      expect(checkArtManifest(synced.manifest, { assetsDir: tmp }).ok).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it('builds the same runtime manifest shape from the legacy manifest', () => {
    const legacy = readJson('data/manifest.json');
    const art = createArtManifestFromLegacy(legacy, ASSETS_DIR);
    expect(art.version).toBe(2);
    expect(Object.keys(art.assets).length).toBeGreaterThanOrEqual(35);
    const runtime = buildRuntimeManifest(art);
    const live = buildRuntimeManifest(readJson('data/art-manifest.json'));
    expect(runtime.tilesets.verdant.tiles.grass.index).toBe(legacy.tilesets.verdant.tiles.grass.index);
    expect(runtime.sprites.rin).toMatchObject({ src: '/assets/sprites/rin.png', frameWidth: 32, frameHeight: 48, columns: 4, rows: 4 });
    expect(runtime.sprites.rin.anchor).toEqual({ x: 0.5, y: 1 });
    expect(live.sprites.rin).toMatchObject({ src: '/assets/sprites/rin-32.png', frameWidth: 64, frameHeight: 96, columns: 4, rows: 4, animFrames: [0, 1, 2, 3], scale: 0.5 });
    expect(live.sprites.mira).toMatchObject({ src: '/assets/sprites/mira-32.png', columns: 4, rows: 4, animFrames: [0, 1, 2, 3], scale: 0.5 });
    expect(live.sprites.elder).toMatchObject({ src: '/assets/sprites/elder-32.png', frameWidth: 64, frameHeight: 96, columns: 4, rows: 4 });
    expect(live.enemies.moss_slime).toMatchObject({ src: '/assets/sprites/enemies-32.png', columns: 4, rows: 2, frameWidth: 128, frameHeight: 128, frameCount: 1 });
    expect(live.enemies.gloom_bat).toMatchObject({ src: '/assets/sprites/enemies-32.png', columns: 4, rows: 2, frameCount: 1, col: 1, row: 0 });
    expect(runtime.portraits.elder).toBe('/assets/portraits/elder.png');
    expect(runtime.props.tiles.chest_closed.index).toBe(0);
    expect(runtime.props.tiles.chest_open.index).toBe(1);
    expect(runtime.enemies.moss_slime).toMatchObject({ col: 0, row: 0, cell: 64 }); // legacy manifest keeps its 64px cell
    expect(live.enemies.moss_slime).toMatchObject({ col: 0, row: 0, cell: 128 });
    expect(runtime.enemies.gloom_bat).toMatchObject({ col: 1, row: 0 });
    expect(runtime.enemies.hollow_bellringer).toMatchObject({ col: 0, row: 1, scale: 2.1 });
    expect(runtime.ui.title).toBe('/assets/ui/title.png');
    for (const [key, def] of Object.entries(legacy.tilesets.verdant.tiles) as [string, any][]) {
      expect(runtime.tilesets.verdant.tiles[key].index).toBe(def.index);
    }
    for (const [key, sp] of Object.entries(legacy.sprites) as [string, any][]) {
      expect(runtime.sprites[key].src).toBe(sp.src);
      expect(runtime.sprites[key].rowOrder).toEqual(sp.rowOrder);
    }
    expect(live.tileSize).toBe(64);
  });

  it('uses the art manifest in the game database (not hard-coded paths)', () => {
    const db = loadDb();
    expect(db.manifest.sprites.rin.src).toBe('/assets/sprites/rin-32.png');
    expect(db.manifest.portraits.mira).toBe('/assets/portraits/mira.png');
    expect(db.manifest.tilesets.verdant.columns).toBe(8);
  });
});

describe('round-trip test', () => {
  let tmp = '';
  beforeAll(() => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-roundtrip-test-'));
    fs.mkdirSync(path.join(tmp, 'maps'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'alpha.json'), '{"a":1,"list":[1,2,3]}');
    fs.writeFileSync(path.join(tmp, 'maps', 'beta.json'), JSON.stringify({ id: 'beta', nested: { ok: true } }, null, 2) + '\n');
  });
  afterAll(() => {
    fs.rmSync(tmp, { recursive: true, force: true });
  });

  it('loads, saves, reloads and compares every JSON file under data/', async () => {
    const result = await roundTripData({ dataDir: DATA_DIR });
    expect(result.ok).toBe(true);
    expect(result.files).toBe(26);
    expect(result.failed).toBe(0);
    expect(result.passed).toBe(result.files);
    expect(result.results.every((r: any) => r.ok && r.bytes > 0)).toBe(true);
    const story = result.results.find((r: any) => r.file === 'story.json');
    expect(story.ok).toBe(true);
    const art = result.results.find((r: any) => r.file === 'art-manifest.json');
    expect(art.ok).toBe(true);
    expect(result.results.some((r: any) => r.file === 'maps/town.json')).toBe(true);
    expect(typeof result.ranAt).toBe('string');
  });

  it('normalizes formatting on save and reports unreadable files', async () => {
    const okResult = await roundTripData({ dataDir: tmp });
    expect(okResult.ok).toBe(true);
    expect(okResult.files).toBe(2);
    const alpha = okResult.results.find((r: any) => r.file === 'alpha.json');
    expect(alpha.message).toContain('Normalized');
    const beta = okResult.results.find((r: any) => r.file === 'maps/beta.json');
    expect(beta.ok).toBe(true);
    expect(beta.message).toBe('Unchanged');

    fs.writeFileSync(path.join(tmp, 'broken.json'), '{not json');
    const badResult = await roundTripData({ dataDir: tmp });
    expect(badResult.ok).toBe(false);
    expect(badResult.failed).toBe(1);
    expect(badResult.results.find((r: any) => r.file === 'broken.json').ok).toBe(false);
  });
});
