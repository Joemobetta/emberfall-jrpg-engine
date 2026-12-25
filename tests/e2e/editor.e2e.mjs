#!/usr/bin/env node
/**
 * Headless browser test for the Stage 2 editor.
 *
 * Opens /editor.html, edits a character (name + base ATK) and saves, edits an NPC
 * (name, sprite, home tile via the map picker, default dialogue) and saves, checks
 * classes/story/flow/test-play/lore/assets/checks, then opens the game and confirms
 * that the game loads the character and NPC changes, and that dialogue lore terms
 * open the in-game lore reader.
 *
 * The test backs up data/ before it starts and restores it in a finally block, so
 * the committed demo data stays unchanged. It removes any uploaded test image too.
 *
 * Run with:  npm run test:editor
 * Optional env:
 *   E2E_URL=http://localhost:3000   use an already running server (skips build + server start)
 *   E2E_PORT=4318                   port for the self-started production server
 *   E2E_HEADED=1                    show the browser window
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.E2E_PORT || 4318);
const EXTERNAL_URL = process.env.E2E_URL || '';
const BASE = EXTERNAL_URL || `http://127.0.0.1:${PORT}`;
const DATA_DIR = path.join(ROOT, 'data');
const ASSETS_DIR = path.join(ROOT, 'public', 'assets');
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Tiny stored zip for the editor Combat import test. */
function makeZip(files) {
  const names = Object.keys(files);
  const local = [];
  const central = [];
  let offset = 0;
  for (const name of names) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(files[name], 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    local.push(lh, nameBuf, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const body = Buffer.concat(local);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cd, eocd]);
}

async function waitForServer(url, timeoutMs = 20000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const res = await fetch(`${url}/api/health`);
      if (res.ok) return;
    } catch {
      /* not up yet */
    }
    await sleep(150);
  }
  throw new Error(`Server did not start at ${url}`);
}

async function main() {
  if (!EXTERNAL_URL) {
    console.log('Building production bundle...');
    const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    const build = spawnSync(process.execPath, [viteBin, 'build'], { cwd: ROOT, stdio: 'inherit' });
    if (build.status !== 0) throw new Error(`vite build failed with status ${build.status}`);
  }

  const backupDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-editor-e2e-'));
  fs.cpSync(DATA_DIR, path.join(backupDir, 'data'), { recursive: true });
  const uploadedRels = ['portraits/e2e_upload.png'];
  const importedCombatIds = ['e2e-imported'];

  let server = null;
  let serverLog = '';
  let browser = null;
  if (!EXTERNAL_URL) {
    console.log(`Starting production server on port ${PORT}...`);
    server = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), BROWSER_OPEN: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', (d) => { serverLog += String(d); });
    server.stderr.on('data', (d) => { serverLog += String(d); });
    await waitForServer(BASE);
  }

  const pageErrors = [];
  try {
    browser = await chromium.launch({ headless: process.env.E2E_HEADED !== '1' });
    const context = await browser.newContext({ viewport: { width: 1440, height: 960 } });
    const page = await context.newPage();
    const watch = (p, label) => {
      p.on('pageerror', (err) => pageErrors.push(`${label} pageerror: ${err.message}`));
      p.on('response', (res) => {
        const refusedImport = res.status() === 400 && res.url().includes('/api/combat/import');
        if (res.status() >= 400 && !refusedImport) pageErrors.push(`${label} HTTP ${res.status()} ${res.url()}`);
      });
      p.on('console', (msg) => {
        if (msg.type() === 'error' && !/Failed to load resource/.test(msg.text())) pageErrors.push(`${label} console: ${msg.text()}`);
      });
    };
    watch(page, 'editor');

    // -----------------------------------------------------------------------
    // 1. Editor loads on Characters
    // -----------------------------------------------------------------------
    await page.goto(`${BASE}/editor.html`, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector('[data-testid="char-list"]');
    assert.equal(await page.textContent('#ed-page-title'), 'Characters');
    assert.equal(await page.locator('[data-char-select]').count(), 4);
    assert.equal(await page.locator('.ed-nav-btn').count(), 9, 'editor should have nine pages');
    assert.equal(await page.locator('[data-testid="nav-enemies"]').count(), 1, 'editor should have an Enemies page');
    console.log('  ok  editor opens at /editor.html: sidebar, nine pages and hero roster');

    // -----------------------------------------------------------------------
    // 2. Edit a character + live preview, save, verify JSON
    // -----------------------------------------------------------------------
    await page.fill('[data-testid="char-name"]', 'Rin E2E');
    await page.fill('[data-testid="char-base-atk"]', '30');
    await page.waitForFunction(() => document.querySelector('[data-testid="char-preview-atk"]')?.textContent === '30');
    await page.fill('[data-testid="char-preview-level"]', '5');
    await page.waitForFunction(() => document.querySelector('[data-testid="char-preview-atk"]')?.textContent === '38');
    await page.fill('[data-testid="char-preview-level"]', '1');
    assert.match(await page.textContent('[data-testid="save-status"]'), /Unsaved.*characters/);
    await page.click('[data-testid="char-save"]');
    await page.waitForSelector('#char-notice .notice-ok');
    assert.match(await page.textContent('#char-notice'), /Saved data\/characters\.json/);
    assert.match(await page.textContent('[data-testid="save-status"]'), /All changes saved/);
    const savedChar = await page.evaluate(async () => {
      const res = await fetch('/api/data/characters');
      const body = await res.json();
      return body.characters.find((c) => c.id === 'rin');
    });
    assert.equal(savedChar.name, 'Rin E2E');
    assert.equal(savedChar.base.atk, 30);
    console.log('  ok  character edit: live stat preview (Lv 1 → 30, Lv 5 → 38), save notice and data/characters.json updated');

    // -----------------------------------------------------------------------
    // 3. Classes: mapping + multipliers
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-classes"]');
    await page.waitForSelector('[data-testid="class-mapping"]');
    const mapText = await page.textContent('[data-testid="class-mapping"]');
    for (const word of ['Cinderling', 'Flame Adept', 'Tidewisp', 'Wave Sage', 'Zephyr', 'Storm Dancer']) {
      assert.ok(mapText.includes(word), `class mapping should mention ${word}`);
    }
    await page.click('[data-testid="class-item-flame_adept"]');
    assert.equal(await page.inputValue('[data-testid="class-id"]'), 'flame_adept');
    assert.equal(await page.inputValue('[data-testid="class-mult-atk"]'), '1.08');
    assert.equal(await page.inputValue('[data-testid="class-req-ember"]'), '1');
    console.log('  ok  classes page: spirit → class map (Cinderling → Flame Adept), multipliers and spirit trigger');

    // -----------------------------------------------------------------------
    // 4. Story: scenes, script builder, flow graph, quests, chapters, test play
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-story"]');
    await page.waitForSelector('[data-testid="scene-list"]');
    assert.equal(await page.locator('[data-scene-select]').count(), 6);
    await page.click('[data-testid="scene-item-enter_depths"]');
    assert.equal(await page.inputValue('[data-testid="scene-id"]'), 'enter_depths');
    await page.waitForSelector('[data-testid="step-row-0"]');
    assert.equal(await page.locator('[data-testid="scene-steps"] .script-step').count(), 3);
    assert.equal(await page.inputValue('[data-testid="step-0-op"]'), 'setFlag');
    await page.click('[data-testid="story-tab-flow"]');
    await page.waitForSelector('[data-testid="flow-node-opening"]');
    assert.equal(await page.locator('.flow-node').count(), 6);
    assert.ok((await page.locator('.flow-lines path').count()) >= 4, 'flow graph should draw scene links');
    await page.click('[data-testid="flow-node-bellringer_fight"]');
    await page.waitForSelector('[data-testid="scene-id"]');
    assert.equal(await page.inputValue('[data-testid="scene-id"]'), 'bellringer_fight');
    assert.equal(await page.inputValue('[data-testid="step-0-op"]'), 'say');
    assert.equal(await page.inputValue('[data-testid="step-0-dialogue"]'), 'boss_intro');
    assert.equal(await page.locator('[data-testid="scene-steps"] .script-step').count(), 7);

    // Test play opens the game on the chosen scene.
    await page.click('[data-testid="scene-item-enter_depths"]');
    const [popup] = await Promise.all([
      context.waitForEvent('page', { timeout: 15000 }),
      page.click('[data-testid="scene-testplay"]'),
    ]);
    watch(popup, 'testplay');
    await popup.waitForLoadState('domcontentloaded');
    await popup.waitForFunction(() => window.__ember && window.__ember.ready === true, null, { timeout: 20000 });
    assert.ok(popup.url().includes('/index.html?testplay=enter_depths'), `unexpected test-play URL ${popup.url()}`);
    await popup.waitForFunction(() => window.__ember.getMode() === 'map' && !window.__ember.isBlocked(), null, { timeout: 15000 });
    const testPlayFlags = await popup.evaluate(() => window.__ember.getState().flags);
    assert.equal(testPlayFlags.entered_dungeon, true, 'test-play should run the scene script in the game');
    await popup.close();

    await page.click('[data-testid="story-tab-quests"]');
    await page.waitForSelector('[data-testid="quest-list"]');
    assert.equal(await page.inputValue('[data-testid="quest-id"]'), 'bell_below');
    assert.equal(await page.locator('[data-testid="quest-steps"] .row-card').count(), 6);
    await page.click('[data-testid="story-tab-chapters"]');
    await page.waitForSelector('[data-testid="chapter-list"]');
    assert.equal(await page.locator('[data-chapter-card]').count(), 1);
    console.log('  ok  story page: scenes, event-script steps, flow graph, quests, chapters and test-play (scene script ran in game)');

    // -----------------------------------------------------------------------
    // 5. Lore: search, links, backlinks, add + save
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-lore"]');
    await page.waitForSelector('[data-testid="lore-list"]');
    assert.equal(await page.locator('[data-testid="lore-list"] [data-lore-select]').count(), 13);
    await page.fill('[data-testid="lore-search"]', 'Cinderling');
    const filteredCount = await page.locator('[data-testid="lore-list"] [data-lore-select]').count();
    assert.ok(filteredCount >= 1 && filteredCount < 13, 'search should filter lore entries');
    await page.fill('[data-testid="lore-search"]', '');
    await page.click('[data-testid="lore-item-larkspur"]');
    assert.match(await page.textContent('[data-testid="lore-preview-body"]'), /Sunken Bell/);
    assert.match(await page.textContent('[data-testid="lore-entry-backlinks"]'), /Old Aqueduct/);
    assert.match(await page.textContent(`[data-testid="lore-dialogue-backlinks"]`), /maren_after_boss/);
    // Preview links jump to the linked entry.
    await page.click('[data-testid="lore-preview-body"] [data-lore-goto="sunken_bell"]');
    assert.equal(await page.inputValue('[data-testid="lore-id"]'), 'sunken_bell');
    // New linked entry: backlinks should list it under Larkspur.
    await page.click('[data-testid="lore-add"]');
    await page.fill('[data-testid="lore-title"]', 'E2E Test Entry');
    await page.fill('[data-testid="lore-tags"]', 'test, e2e');
    await page.fill('[data-testid="lore-body"]', 'A test entry that links to [[Larkspur|larkspur]].');
    await page.waitForSelector('[data-testid="lore-preview-body"] .lore-link-btn');
    await page.click('[data-testid="lore-save"]');
    await page.waitForSelector('#lore-notice .notice-ok');
    const savedLore = await page.evaluate(async () => {
      const res = await fetch('/api/data/lore');
      return (await res.json()).entries;
    });
    const newLore = savedLore.find((e) => e.title === 'E2E Test Entry');
    assert.ok(newLore, 'new lore entry should be saved in data/lore.json');
    assert.ok(newLore.id.startsWith('new_entry'), `new lore id should start with new_entry, got ${newLore.id}`);
    assert.equal(newLore.category, 'Places');
    assert.deepEqual(newLore.tags, ['test', 'e2e']);
    assert.ok(newLore.body.includes('[[Larkspur|larkspur]]'));
    await page.click('[data-testid="lore-item-larkspur"]');
    assert.match(await page.textContent('[data-testid="lore-entry-backlinks"]'), /E2E Test Entry/);
    console.log('  ok  lore page: search, [[label|id]] preview links, backlinks from lore and dialogue, new entry saved');

    // -----------------------------------------------------------------------
    // 6. NPC: edit name/sprite/dialogue, map picker home, save + sync map entity
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-npcs"]');
    await page.waitForSelector('[data-testid="npc-list"]');
    assert.equal(await page.locator('[data-npc-select]').count(), 3);
    await page.click('[data-testid="npc-item-tilda"]');
    assert.equal(await page.inputValue('[data-testid="npc-id"]'), 'tilda');
    await page.fill('[data-testid="npc-name"]', 'Tilda E2E');
    await page.selectOption('[data-testid="npc-sprite"]', 'mira');
    await page.selectOption('[data-testid="npc-dialogue-default"]', 'maren_opening');
    await page.waitForSelector('[data-testid="npc-dialogue-tree"] [data-testid="dlg-node-maren_opening"]');
    assert.ok((await page.textContent('[data-testid="npc-dialogue-tree"]')).includes('The Sunken Bell'));
    await page.click('[data-testid="map-pick-9-8"]');
    assert.equal(await page.inputValue('[data-testid="npc-home-x"]'), '9');
    assert.equal(await page.inputValue('[data-testid="npc-home-y"]'), '8');
    assert.equal(await page.locator('[data-testid="map-pin-home"]').count(), 1);
    // Branch builder add + remove round trip (Tilda starts with plain dialogue shorthand, so 0 branches).
    await page.click('[data-testid="npc-branch-add"]');
    assert.equal(await page.locator('[data-testid="npc-branches"] .row-card').count(), 1);
    await page.click('[data-branch-remove="0"]');
    assert.equal(await page.locator('[data-testid="npc-branches"] .row-card').count(), 0);
    await page.click('[data-testid="npc-save"]');
    await page.waitForSelector('#npc-notice .notice-ok');
    assert.match(await page.textContent('#npc-notice'), /Saved data\/npcs\.json/);
    assert.match(await page.textContent('#npc-notice'), /Map entity synced on town/);
    const savedNpcState = await page.evaluate(async () => {
      const npcs = (await (await fetch('/api/data/npcs')).json()).npcs;
      const town = await (await fetch('/api/data/maps%2Ftown')).json();
      return { tilda: npcs.find((n) => n.id === 'tilda'), ent: town.entities.find((e) => e.npcId === 'tilda') };
    });
    assert.equal(savedNpcState.tilda.name, 'Tilda E2E');
    assert.equal(savedNpcState.tilda.sprite, 'mira');
    assert.deepEqual([savedNpcState.tilda.home.x, savedNpcState.tilda.home.y], [9, 8]);
    assert.equal(savedNpcState.tilda.dialogue.default, 'maren_opening');
    assert.equal(savedNpcState.ent.x, 9);
    assert.equal(savedNpcState.ent.y, 8);
    assert.equal(savedNpcState.ent.sprite, 'mira');
    assert.equal(savedNpcState.ent.name, 'Tilda E2E');
    assert.equal(savedNpcState.ent.dialogue.default, 'maren_opening');
    console.log('  ok  NPC edit: appearance, dialogue branch builder, map picker home (9,8), save + map entity sync verified in JSON');

    // -----------------------------------------------------------------------
    // 7. Enemies: picker lists every registered enemy, add a Bogey monster, save
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-enemies"]');
    await page.waitForSelector('[data-testid="enemy-list"]');
    assert.equal(await page.locator('[data-enemy-select]').count(), 3, 'three demo enemy records');
    assert.equal(await page.locator('[data-testid="enemy-picker"] [data-enemy-pick]').count(), 100, 'picker should list the Moss Slime sheets (actions + battle), the other demo enemies and 96 Bogey monsters');
    assert.match(await page.textContent('[data-testid="enemy-picker-count"]'), /100 of 100 registered enemies/);
    const pickerThumb = await page.getAttribute('[data-testid="enemy-picker-option-mon-b001-01"] .sprite-frame', 'style');
    assert.ok(pickerThumb && pickerThumb.includes('/assets/sprites/enemies-bogey-anim/mon-b001-01.png'), `Bogey preview should use the animated Bogey sheet, got ${pickerThumb}`);
    const pickerDemoThumb = await page.getAttribute('[data-testid="enemy-picker-option-gloom_bat"] .sprite-frame', 'style');
    assert.ok(pickerDemoThumb && pickerDemoThumb.includes('/assets/sprites/enemies-anim/gloom_bat6-actions.png'), 'demo enemy preview should use the animated Gloom Bat actions sheet');
    const pickerSlimeThumb = await page.getAttribute('[data-testid="enemy-picker-option-moss_slime"] .sprite-frame', 'style');
    assert.ok(pickerSlimeThumb && pickerSlimeThumb.includes('/assets/sprites/enemies-anim/moss_slime6-actions.png'), `Moss Slime preview should use the 6-frame actions sheet, got ${pickerSlimeThumb}`);
    await page.fill('[data-testid="enemy-picker-search"]', 'Cloudmite');
    await page.waitForFunction(() => /1 of 100 registered enemies/.test(document.querySelector('[data-testid="enemy-picker-count"]')?.textContent || ''));
    await page.click('[data-testid="enemy-add"]');
    assert.equal(await page.locator('[data-enemy-select]').count(), 4, 'new enemy record added to the editor list');
    await page.fill('[data-testid="enemy-name"]', 'E2E Cloudmite');
    await page.fill('[data-testid="enemy-picker-search"]', 'mon-b001-01');
    await page.waitForFunction(() => /1 of 100 registered enemies/.test(document.querySelector('[data-testid="enemy-picker-count"]')?.textContent || ''));
    await page.click('[data-testid="enemy-picker-option-mon-b001-01"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="enemy-sprite-chip"]')?.textContent === 'mon-b001-01');
    assert.equal(await page.getAttribute('[data-testid="enemy-picker-option-mon-b001-01"]', 'aria-pressed'), 'true');
    await page.click('[data-testid="enemy-save"]');
    await page.waitForSelector('#enemy-notice .notice-ok');
    assert.match(await page.textContent('#enemy-notice'), /Saved data\/enemies\.json/);
    const savedEnemies = await page.evaluate(async () => (await (await fetch('/api/data/enemies')).json()).enemies);
    assert.equal(savedEnemies.length, 4);
    const addedEnemy = savedEnemies.find((e) => e.name === 'E2E Cloudmite');
    assert.ok(addedEnemy, 'new enemy record should be saved in data/enemies.json');
    assert.equal(addedEnemy.sprite, 'mon-b001-01');
    assert.equal(savedEnemies.find((e) => e.id === 'moss_slime').sprite, 'moss_slime');
    assert.equal(savedEnemies.find((e) => e.id === 'gloom_bat').sprite, 'gloom_bat');
    assert.equal(savedEnemies.find((e) => e.id === 'hollow_bellringer').sprite, 'hollow_bellringer');
    console.log('  ok  enemies page: enemy picker shows 100 registered enemies with previews (Moss Slime uses the 6-frame actions sheet), Bogey monster picked, new enemy saved, three demo enemies unchanged');

    // -----------------------------------------------------------------------
    // 8. Asset browser: list, usage, upload, replace, manifest sync
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-assets"]');
    await page.waitForSelector('[data-testid="asset-grid"] .asset-card');
    assert.equal(await page.locator('[data-testid="asset-grid"] .asset-card').count(), 147, 'all 147 images (40 Navi originals + 107 animator sheets) should be listed');
    assert.match(await page.textContent('[data-testid="asset-usage-portraits_rin_png"]'), /Hero portrait: Rin/);
    await page.waitForFunction(() => /Manifest OK · 163 assets/.test(document.querySelector('[data-testid="asset-art-status"]')?.textContent || ''));
    // Master palette strip, palette summary and per-image style badges.
    await page.waitForSelector('[data-testid="palette-strip"]');
    assert.equal(await page.locator('[data-testid="palette-strip"] [data-testid^="palette-swatch-"]').count(), 32, 'palette strip shows all 32 colours');
    assert.equal(await page.getAttribute('[data-testid="palette-swatch-0"]', 'data-hex'), '#0f1031');
    assert.ok(((await page.textContent('[data-testid="palette-summary"]')) || '').includes('32 colours · outline #0f1031'));
    assert.equal(((await page.textContent('[data-testid="palette-style-errors"]')) || '').trim(), '0');
    assert.match(((await page.textContent('[data-testid="asset-offpalette-portraits_rin_png"]')) || '').trim(), /^0% off-palette$/);
    assert.match(await page.textContent('[data-testid="asset-offpalette-icons_items_png"]'), /^0% off-palette$/);
    assert.equal(await page.textContent('[data-testid="asset-outline-icons_commands_png"]'), 'outline #0f1031');
    assert.match(await page.textContent('[data-testid="asset-usage-icons_items_png"]'), /Item \/ equipment \/ tool icons: 16 of 16 entries mapped/);
    assert.match(await page.textContent('[data-testid="asset-usage-icons_commands_png"]'), /Battle command icons: 8 slots/);
    assert.match(await page.textContent('[data-testid="asset-usage-bg_battle_png"]'), /Battle scene background/);
    assert.match(await page.textContent('[data-testid="asset-usage-ui_battle_frame_png"]'), /Battle UI frame/);
    await page.fill('[data-testid="asset-search"]', 'enemies-bogey/');
    assert.equal(await page.locator('[data-testid="asset-grid"] .asset-card').count(), 12, 'all 12 original Bogey sheets should stay listed');
    const bogeyUsage = await page.textContent('[data-testid="asset-usage-sprites_enemies_bogey_enemies_bogey_01_png"]');
    assert.match(bogeyUsage, /image\.enemies-bogey-01/);
    await page.fill('[data-testid="asset-search"]', 'enemies-bogey-anim');
    assert.equal(await page.locator('[data-testid="asset-grid"] .asset-card').count(), 96, 'all 96 animated Bogey sheets should be listed');
    const bogeyAnimUsage = await page.textContent('[data-testid="asset-usage-sprites_enemies_bogey_anim_mon_b001_01_png"]');
    assert.match(bogeyAnimUsage, /enemy\.mon-b001-01/);
    assert.match(bogeyAnimUsage, /Tier: Common/);
    await page.fill('[data-testid="asset-search"]', '');
    await page.fill('[data-testid="asset-search"]', 'portraits/rin.png');
    assert.equal(await page.locator('[data-testid="asset-grid"] .asset-card').count(), 1);
    await page.fill('[data-testid="asset-search"]', '');
    await page.fill('[data-testid="asset-upload-path"]', 'portraits/e2e_upload.png');
    await page.setInputFiles('[data-testid="asset-upload-file"]', {
      name: 'e2e_upload.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ASSETS_DIR, 'portraits', 'rin.png')),
    });
    await page.click('[data-testid="asset-upload-btn"]');
    await page.waitForSelector('[data-testid="asset-card-portraits_e2e_upload_png"]', { timeout: 15000 });
    await page.waitForFunction(() => /Uploaded public\/assets\/portraits\/e2e_upload\.png/.test(document.querySelector('#asset-notice')?.textContent || ''));
    const afterUpload = await page.evaluate(async () => {
      const art = await (await fetch('/api/data/art-manifest')).json();
      const checks = await (await fetch('/api/checks')).json();
      return { asset: art.assets['portrait.e2e_upload'], artOk: checks.artCheck?.ok, errors: checks.summary?.errors };
    });
    assert.ok(afterUpload.asset, 'uploaded image should be added to the art manifest');
    assert.equal(afterUpload.asset.path, '/assets/portraits/e2e_upload.png');
    assert.equal(afterUpload.artOk, true);
    assert.equal(afterUpload.errors, 0);
    await page.setInputFiles('[data-testid="asset-replace-portraits_e2e_upload_png"]', {
      name: 'e2e_upload.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(ASSETS_DIR, 'portraits', 'elder.png')),
    });
    await page.waitForFunction(() => /Replaced public\/assets\/portraits\/e2e_upload\.png/.test(document.querySelector('#asset-notice')?.textContent || ''), null, { timeout: 15000 });
    const afterReplace = await page.evaluate(async () => {
      const art = await (await fetch('/api/data/art-manifest')).json();
      const checks = await (await fetch('/api/checks')).json();
      return { assetCount: Object.keys(art.assets).length, asset: art.assets['portrait.e2e_upload'], artOk: checks.artCheck?.ok, styleOk: checks.styleCheck?.ok };
    });
    assert.equal(afterReplace.assetCount, 164);
    assert.equal(afterReplace.asset.key, 'e2e_upload');
    assert.equal(afterReplace.artOk, true);
    assert.equal(afterReplace.styleOk, true);
    console.log('  ok  asset browser: 147 images with usage, palette strip (32 colours) and off-palette badges, upload registers portrait.e2e_upload, replace keeps asset id, manifest stays valid');

    // -----------------------------------------------------------------------
    // 8b. Combat page: installed modules, active switch, zip import
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-combat"]');
    await page.waitForSelector('[data-testid="combat-modules"]');
    assert.equal(await page.textContent('#ed-page-title'), 'Combat');
    const combatCards = page.locator('[data-testid="combat-modules"] [data-testid^="combat-module-"][data-valid]');
    assert.equal(await combatCards.count(), 2, 'Combat page lists sun and plain');
    assert.equal(await page.getAttribute('[data-testid="combat-module-sun"]', 'data-valid'), 'true');
    assert.equal(await page.getAttribute('[data-testid="combat-module-plain"]', 'data-valid'), 'true');
    assert.equal(await page.getAttribute('[data-testid="combat-module-sun"]', 'data-active'), 'true');
    assert.equal((await page.textContent('[data-testid="combat-active-id"]')).trim(), 'sun');
    assert.match(await page.textContent('[data-testid="combat-module-sun"]'), /Sun \(Golden Sun style\)/);
    assert.match(await page.textContent('[data-testid="combat-module-sun"]'), /v1\.0\.0/);
    // Switch to plain: card, active banner and data/combat.json update.
    await page.click('[data-testid="combat-activate-plain"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="combat-active-card"]')?.getAttribute('data-active') === 'plain');
    assert.equal(await page.getAttribute('[data-testid="combat-module-plain"]', 'data-active'), 'true');
    const activePlain = await page.evaluate(async () => (await (await fetch('/api/data/combat', { cache: 'no-store' })).json()).active);
    assert.equal(activePlain, 'plain');
    // Switch back to sun.
    await page.click('[data-testid="combat-activate-sun"]');
    await page.waitForFunction(() => document.querySelector('[data-testid="combat-active-card"]')?.getAttribute('data-active') === 'sun');
    const activeSun = await page.evaluate(async () => (await (await fetch('/api/data/combat', { cache: 'no-store' })).json()).active);
    assert.equal(activeSun, 'sun');
    // Import a module from a zip (the commented template with a new id).
    const tplManifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'combat', '_template', 'manifest.json'), 'utf8'));
    const tplRules = fs.readFileSync(path.join(ROOT, 'public', 'combat', '_template', 'rules.json'), 'utf8');
    const tplSource = fs.readFileSync(path.join(ROOT, 'public', 'combat', '_template', 'module.js'), 'utf8');
    const zip = makeZip({
      'e2e-mod/manifest.json': JSON.stringify({ ...tplManifest, id: 'e2e-imported', name: 'E2E Imported' }, null, 2),
      'e2e-mod/rules.json': tplRules,
      'e2e-mod/module.js': tplSource,
    });
    await page.setInputFiles('[data-testid="combat-import-zip"]', { name: 'e2e-module.zip', mimeType: 'application/zip', buffer: zip });
    await page.waitForSelector('[data-testid="combat-import-status"][data-kind="ok"]', { timeout: 15000 });
    await page.waitForSelector('[data-testid="combat-module-e2e-imported"]');
    assert.equal(await page.getAttribute('[data-testid="combat-module-e2e-imported"]', 'data-valid'), 'true');
    assert.equal(await page.getAttribute('[data-testid="combat-module-e2e-imported"]', 'data-active'), 'false');
    assert.match(await page.textContent('[data-testid="combat-module-e2e-imported"]'), /E2E Imported/);
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'combat', 'e2e-imported', 'module.js')), 'zip import writes module.js');
    // A bad import is refused with a reason and does not write a folder.
    const badZip = makeZip({ 'bad/manifest.json': '{"id":"e2e-bad","name":"Bad","version":"1.0","description":"bad"}', 'bad/module.js': tplSource, 'bad/rules.json': tplRules });
    await page.setInputFiles('[data-testid="combat-import-zip"]', { name: 'bad.zip', mimeType: 'application/zip', buffer: badZip });
    await page.waitForSelector('[data-testid="combat-import-status"][data-kind="error"]', { timeout: 15000 });
    assert.match(await page.textContent('[data-testid="combat-import-status"]'), /refused/i);
    assert.match(await page.textContent('[data-testid="combat-import-status"]'), /not a valid version/);
    assert.equal(fs.existsSync(path.join(ROOT, 'public', 'combat', 'e2e-bad')), false, 'a refused import must not write files');
    console.log('  ok  combat page: lists sun/plain with validity, switches active (data/combat.json), imports a valid zip, refuses a bad version with the reason');

    // -----------------------------------------------------------------------
    // 9. Project checks: validation + round trip
    // -----------------------------------------------------------------------
    await page.click('[data-testid="nav-checks"]');
    await page.waitForSelector('[data-testid="checks-status"]');
    assert.equal(await page.textContent('[data-testid="checks-status"]'), 'PASS');
    assert.equal(await page.textContent('[data-testid="checks-error-count"]'), '0');
    assert.ok(await page.locator('[data-testid="checks-style"]').count() === 1, 'checks page shows the style check card');
    assert.equal(((await page.textContent('[data-testid="checks-style-status"]')) || '').trim(), 'OK');
    assert.equal(((await page.textContent('[data-testid="checks-art-status"]')) || '').trim(), 'OK');
    await page.click('[data-testid="checks-roundtrip-run"]');
    await page.waitForSelector('[data-testid="checks-roundtrip-result"]', { timeout: 15000 });
    assert.equal(await page.getAttribute('[data-testid="checks-roundtrip-result"]', 'data-ok'), 'true');
    const rtText = await page.textContent('[data-testid="checks-roundtrip-result"]');
    assert.match(rtText, /Round trip passed: 22 of 22 files/);
    assert.equal(await page.locator('[data-testid="checks-roundtrip-result"] tbody tr').count(), 22);
    console.log('  ok  project checks: validation PASS with 0 errors, style check OK and art manifest OK, round-trip passed for 22/22 JSON files');

    // -----------------------------------------------------------------------
    // 10. Game loads the saved changes
    // -----------------------------------------------------------------------
    const game = await context.newPage();
    watch(game, 'game');
    await game.goto(`${BASE}/index.html?testplay=enter_depths`, { waitUntil: 'domcontentloaded' });
    await game.waitForFunction(() => window.__ember && window.__ember.ready === true, null, { timeout: 20000 });
    await game.waitForFunction(() => window.__ember.getMode() === 'map' && !window.__ember.isBlocked(), null, { timeout: 20000 });
    await game.evaluate(() => window.__ember.suppressEncounters(true));

    // Character change: HUD name and pause-menu stats come from data/characters.json.
    await game.waitForSelector('[data-testid="hud-party"]');
    assert.match(await game.textContent('[data-testid="hud-party"]'), /Rin E2E/);
    await game.keyboard.press('x');
    await game.waitForSelector('[data-testid="pause-menu"]');
    const partyCard = await game.textContent('[data-testid="party-card-rin"]');
    assert.ok(partyCard.includes('Rin E2E'), 'pause menu should show the edited hero name');
    assert.ok(partyCard.includes('Wanderer'), 'hero should keep the authored default class');
    // Base ATK 30 was saved; the Wanderer's Blade adds +4, so the card shows 34.
    const statGrid = ((await game.textContent('[data-testid="party-card-rin"] .stat-grid')) || '').replace(/\s+/g, ' ');
    assert.ok(/ATK\s*34/.test(statGrid), `expected ATK 34 (30 base + 4 weapon) in "${statGrid}"`);
    assert.ok(/DEF\s*11/.test(statGrid), `expected DEF 11 (9 base + 2 armor) in "${statGrid}"`);

    // In-game lore reader: unlocked lore, search, entries and backlinks.
    await game.click('[data-testid="pause-tab-lore"]');
    await game.waitForSelector('[data-testid="lore-entry"]');
    assert.match(await game.textContent('[data-testid="lore-entry"]'), /Larkspur/);
    const allLoreItems = await game.locator('[data-testid="lore-list"] [data-lore-select]').count();
    await game.fill('[data-testid="lore-search"]', 'Cinderling');
    const shownLoreItems = await game.locator('[data-testid="lore-list"] [data-lore-select]:visible').count();
    assert.ok(shownLoreItems >= 1 && shownLoreItems < allLoreItems, 'lore search should filter the in-game reader');
    await game.click('[data-testid="pause-close"]');
    await game.waitForSelector('[data-testid="pause-menu"]', { state: 'detached' });

    // NPC change: Tilda now stands at the chosen tile (9,8) and plays maren_opening from data/npcs.json.
    const teleported = await game.evaluate(() => window.__ember.teleport('town', 9, 9, 'up'));
    assert.equal(teleported, true);
    await game.waitForFunction(() => window.__ember.getMode() === 'map' && !window.__ember.isBlocked());
    await game.evaluate(() => window.__ember.interact());
    await game.waitForSelector('[data-testid="dialogue-box"]', { timeout: 10000 });
    const speaker = (await game.textContent('[data-testid="dialogue-speaker"]')) || '';
    assert.ok(speaker.includes('Elder Maren'), `expected dialogue from the NPC record (maren_opening), got speaker "${speaker}"`);
    assert.ok((await game.textContent('[data-testid="dialogue-text"]')).includes('The Sunken Bell'));

    // Clickable lore term in dialogue opens the in-game lore reader popup.
    await game.click('[data-testid="dialogue-text"] .lore-term');
    await game.waitForSelector('[data-testid="lore-popup"]');
    const popupText = await game.textContent('[data-testid="lore-popup"]');
    assert.match(popupText, /The Sunken Bell/);
    assert.match(popupText, /History/);
    assert.match(popupText, /belfry/);
    await game.click('[data-testid="lore-popup-close"]');
    await game.waitForSelector('[data-testid="lore-popup"]', { state: 'detached' });
    // Close the dialogue (advance through its pages).
    for (let i = 0; i < 6 && (await game.locator('[data-testid="dialogue-box"]').count()) > 0; i++) {
      await game.keyboard.press('z');
      await game.waitForTimeout(140);
    }
    await game.waitForFunction(() => !document.querySelector('[data-testid="dialogue-box"]'));
    console.log('  ok  game loads changes: HUD/pause shows Rin E2E (ATK 34 = 30 base + 4 weapon, Wanderer), NPC at new tile plays NPC-record dialogue, lore term opens the wiki reader');
    await game.close();

    assert.deepEqual(pageErrors, [], `browser errors: ${pageErrors.join(' | ')}`);
    console.log('\nEDITOR E2E PASS: characters, classes, story/flow/test-play, lore, NPCs/map picker, enemies/picker,');
    console.log('                 asset upload/replace, combat module page/import, project checks + round trip, and game confirmation all succeeded with no browser errors.');
  } catch (err) {
    if (pageErrors.length) console.error('Browser errors:', pageErrors);
    if (serverLog) console.error('--- server log ---\n' + serverLog.slice(-3000));
    throw err;
  } finally {
    try {
      if (browser) await browser.close();
    } catch {
      /* ignore */
    }
    if (server) {
      server.kill('SIGTERM');
      await sleep(250);
    }
    // Remove imported test combat modules, uploaded test images and restore the committed demo data.
    for (const id of importedCombatIds) {
      try {
        fs.rmSync(path.join(ROOT, 'public', 'combat', id), { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
    for (const rel of uploadedRels) {
      try {
        fs.rmSync(path.join(ASSETS_DIR, ...rel.split('/')), { force: true });
      } catch {
        /* ignore */
      }
    }
    try {
      fs.rmSync(DATA_DIR, { recursive: true, force: true });
      fs.cpSync(path.join(backupDir, 'data'), DATA_DIR, { recursive: true });
    } finally {
      fs.rmSync(backupDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error('\nEDITOR E2E FAIL:', err && err.stack ? err.stack : err);
  process.exit(1);
});
