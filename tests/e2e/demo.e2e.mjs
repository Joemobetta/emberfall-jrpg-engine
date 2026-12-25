#!/usr/bin/env node
/**
 * Headless browser test for the Stage 1 demo.
 *
 * Boots the demo, walks, talks to an NPC, accepts the quest, solves both dungeon
 * puzzles, collects the Longbow and Cinderling, wins the boss battle with a
 * summon, saves at the waystone, reloads the page and loads the slot again.
 *
 * Run with:  npm run test:e2e
 * Optional env:
 *   E2E_URL=http://localhost:3000   use an already running server (skips build + server start)
 *   E2E_PORT=4317                   port for the self-started production server
 *   E2E_SCREENSHOTS=docs/screenshots  save screenshots while running
 *   E2E_HEADED=1                    show the browser window
 */
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PORT = Number(process.env.E2E_PORT || 4317);
const EXTERNAL_URL = process.env.E2E_URL || '';
const BASE = EXTERNAL_URL || `http://127.0.0.1:${PORT}`;
const SHOTS = process.env.E2E_SCREENSHOTS ? path.resolve(ROOT, process.env.E2E_SCREENSHOTS) : '';
if (SHOTS) fs.mkdirSync(SHOTS, { recursive: true });

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function shot(page, name) {
  if (!SHOTS) return;
  await page.screenshot({ path: path.join(SHOTS, name) });
}

async function getState(page) {
  return page.evaluate(() => window.__ember.getState());
}

async function waitUnblocked(page) {
  await page.waitForFunction(
    () => window.__ember && window.__ember.getMode() === 'map' && !window.__ember.isBlocked(),
    null,
    { timeout: 20000 },
  );
}

async function waitDialogue(page, speakerPart) {
  await page.waitForSelector('[data-testid="dialogue-box"]', { timeout: 20000 });
  if (speakerPart) {
    const speaker = (await page.textContent('[data-testid="dialogue-speaker"]')) || '';
    assert.ok(speaker.includes(speakerPart), `Expected speaker containing "${speakerPart}", got "${speaker}"`);
  }
}

async function pressZ(page, times) {
  for (let i = 0; i < times; i++) {
    await page.keyboard.press('z');
    await page.waitForTimeout(150);
  }
}

async function advanceUntilChoices(page) {
  for (let i = 0; i < 6; i++) {
    if ((await page.locator('[data-testid="dialogue-choice-0"]').count()) > 0) return;
    await page.keyboard.press('z');
    await page.waitForTimeout(180);
  }
  throw new Error('Dialogue choices never appeared');
}

async function tapStep(page, key, x, y) {
  await page.keyboard.press(key);
  await page.waitForFunction(
    ([tx, ty]) => {
      const s = window.__ember.getState();
      return s.x === tx && s.y === ty;
    },
    [x, y],
    { timeout: 5000 },
  );
  // Wait for the 170 ms step animation to finish so the next action is accepted.
  await page.waitForTimeout(270);
}

async function teleport(page, mapId, x, y, dir) {
  const ok = await page.evaluate(([m, tx, ty, d]) => window.__ember.teleport(m, tx, ty, d), [mapId, x, y, dir]);
  assert.equal(ok, true, `teleport to ${mapId} (${x},${y}) failed`);
  await page.waitForFunction(
    ([m, tx, ty]) => {
      const s = window.__ember.getState();
      return s.mapId === m && s.x === tx && s.y === ty;
    },
    [mapId, x, y],
    { timeout: 5000 },
  );
  await page.waitForTimeout(260);
}

async function interact(page) {
  await page.keyboard.press('z');
  await page.waitForTimeout(260);
}

// ---------------------------------------------------------------------------
// Battle helpers
// ---------------------------------------------------------------------------
async function clickTestId(page, testid) {
  await page.click(`[data-testid="${testid}"]`);
}

async function clickFirstEnemyTarget(page) {
  const target = page.locator('[data-testid^="target-enemy-"]').first();
  await target.waitFor({ state: 'visible', timeout: 6000 });
  await target.click();
}

async function battleAct(page, round, char) {
  if (char === 'rin') {
    if (round === 1) {
      // Put Cinderling on Standby so a summon is possible next round.
      await clickTestId(page, 'cmd-spirit');
      await clickTestId(page, 'spirit-cinderling');
    } else if (round === 2) {
      await clickTestId(page, 'cmd-summon');
      await clickTestId(page, 'summon-cinder_burst');
    } else {
      await clickTestId(page, 'cmd-ability');
      await clickTestId(page, 'ability-gale_slash');
      await clickFirstEnemyTarget(page);
    }
    return;
  }
  if (char === 'mira') {
    await clickTestId(page, 'cmd-ability');
    await clickTestId(page, 'ability-tide_bolt');
    await clickFirstEnemyTarget(page);
    return;
  }
  if (char === 'tobin') {
    if (round >= 4) {
      await clickTestId(page, 'cmd-attack');
    } else {
      await clickTestId(page, 'cmd-ability');
      await clickTestId(page, 'ability-stone_fist');
    }
    await clickFirstEnemyTarget(page);
    return;
  }
  if (char === 'sable') {
    await clickTestId(page, 'cmd-ability');
    await clickTestId(page, 'ability-ember_dart');
    await clickFirstEnemyTarget(page);
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------
let server = null;
let browser = null;
let serverLog = '';

async function main() {
  if (!EXTERNAL_URL) {
    console.log('Building production bundle...');
    const viteBin = path.join(ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
    const build = spawnSync(process.execPath, [viteBin, 'build'], { cwd: ROOT, stdio: 'pipe', encoding: 'utf8' });
    if (build.status !== 0) {
      console.error(build.stdout, build.stderr);
      throw new Error('vite build failed');
    }

    console.log(`Starting production server on port ${PORT}...`);
    server = spawn(process.execPath, ['server.mjs'], {
      cwd: ROOT,
      env: { ...process.env, PORT: String(PORT), BROWSER_OPEN: '0' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    server.stdout.on('data', (d) => { serverLog += d.toString(); });
    server.stderr.on('data', (d) => { serverLog += d.toString(); });

    let healthy = false;
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${BASE}/api/health`);
        if (res.ok) {
          healthy = true;
          break;
        }
      } catch {
        /* server still booting */
      }
      await sleep(150);
    }
    if (!healthy) throw new Error(`Server did not become healthy.\n${serverLog}`);
  }

  console.log(`Opening ${BASE} in headless Chromium...`);
  browser = await chromium.launch({ headless: !process.env.E2E_HEADED });
  const page = await browser.newPage({ viewport: { width: 1280, height: 860 } });
  const errors = [];
  page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
  });

  // ---- 1. Boot + title -----------------------------------------------------
  await page.goto(BASE + '/', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ember && window.__ember.ready === true, null, { timeout: 20000 });
  await page.waitForSelector('[data-testid="title-screen"]');
  assert.equal(await page.isEnabled('[data-testid="title-new"]'), true, 'New Game should be enabled');
  assert.equal(await page.isDisabled('[data-testid="title-continue"]'), true, 'Continue should start disabled');
  await sleep(550);
  await shot(page, '01-title.png');

  // ---- 2. New game + opening cutscene --------------------------------------
  await clickTestId(page, 'title-new');
  await waitDialogue(page, 'Narrator');
  const narrationPages = await page.locator('[data-testid="dialogue-dots"] .dot').count();
  assert.ok(narrationPages >= 3, 'Opening narration should have page breaks');
  await shot(page, '02-narration.png');
  await pressZ(page, narrationPages);

  await page.waitForFunction(
    () => document.querySelector('[data-testid="dialogue-speaker"]')?.textContent?.includes('Elder Maren'),
    null,
    { timeout: 12000 },
  );
  await shot(page, '03-maren-opening.png');
  const marenPages = await page.locator('[data-testid="dialogue-dots"] .dot').count();
  await pressZ(page, marenPages);
  await waitUnblocked(page);

  let s = await getState(page);
  assert.equal(s.mapId, 'town');
  assert.equal(s.x, 14);
  assert.equal(s.y, 15);
  assert.equal(s.direction, 'up');
  assert.equal(s.gold, 55, 'Start 40 + opening gift 15');
  assert.equal(s.inventory.herb, 4, 'Start 3 herbs + 1 gift');
  assert.equal(s.flags.opening_done, true);
  assert.equal(s.quests.bell_below?.status, 'active');
  await sleep(200);
  await shot(page, '04-town.png');
  console.log('  ok  opening cutscene: narrator pages, Maren walk, gifts, quest started');

  // ---- 3. Walk + talk to Maren + yes/no choice -----------------------------
  await tapStep(page, 'ArrowUp', 14, 14);
  await tapStep(page, 'ArrowUp', 14, 13);
  assert.equal((await getState(page)).playSteps, 2, 'Two walking steps counted');

  await page.keyboard.press('z');
  await waitDialogue(page, 'Elder Maren');
  await advanceUntilChoices(page);
  const choiceTexts = await page.locator('.dialogue-choices .choice-btn').allTextContents();
  assert.ok(choiceTexts.length === 2, 'Maren offers two choices');
  assert.ok(choiceTexts[0].includes('Yes. We will silence the bell.'), 'First choice text');
  assert.ok(choiceTexts[1].includes('Not yet'), 'Second choice text');
  await shot(page, '05-maren-choice.png');
  await clickTestId(page, 'dialogue-choice-0');
  await page.waitForSelector('[data-testid="dialogue-choice-0"]', { state: 'detached' });
  await waitDialogue(page, 'Elder Maren');
  const acceptPages = await page.locator('[data-testid="dialogue-dots"] .dot').count();
  await pressZ(page, acceptPages);
  await waitUnblocked(page);
  s = await getState(page);
  assert.equal(s.flags.quest_accepted, true);
  assert.equal(s.quests.bell_below?.status, 'active');
  console.log('  ok  walked two tiles, talked to Elder Maren, accepted the quest');

  // ---- 4. Dungeon: enter through the real stairs, Vault of Stone puzzle -----
  await page.evaluate(() => window.__ember.suppressEncounters(true));
  await teleport(page, 'dungeon', 17, 26, 'up');
  await tapStep(page, 'ArrowUp', 17, 25);
  await page.waitForFunction(() => window.__ember.getState().flags.entered_dungeon === true, null, { timeout: 6000 });
  await waitUnblocked(page);
  await page.waitForFunction(
    () => document.querySelector('[data-testid="hud-quest"]')?.textContent?.includes('Claim the Larkspur Longbow'),
    null,
    { timeout: 4000 },
  );
  s = await getState(page);
  assert.equal(s.flags.entered_dungeon, true, 'Step trigger ran the enter_depths scene');
  console.log('  ok  stair step trigger ran enter_depths and advanced the quest objective');

  await teleport(page, 'dungeon', 4, 16, 'down');
  await shot(page, '06-vault-of-stone.png');
  await tapStep(page, 'ArrowDown', 4, 17);
  await tapStep(page, 'ArrowDown', 4, 18);
  s = await getState(page);
  assert.equal(s.objects['dungeon:block_vault']?.y, 19, 'Block pushed onto the floor switch');
  assert.equal(s.objects['dungeon:gate_vault']?.opened, true, 'Vault gate opens from the switch');
  await sleep(200);
  await shot(page, '07-puzzle-block-solved.png');
  console.log('  ok  puzzle 1: pushed the block onto the floor switch, vault gate opened');

  // Open the Cinderling chest from above, facing down.
  await teleport(page, 'dungeon', 4, 24, 'down');
  await interact(page);
  await page.waitForFunction(() => {
    const st = window.__ember.getState();
    return st.flags.found_cinderling === true && st.spirits.cinderling?.mode === 'set';
  }, null, { timeout: 5000 });
  await waitUnblocked(page);
  s = await getState(page);
  assert.equal(s.spirits.cinderling.owner, 'rin');
  assert.equal(s.spirits.cinderling.mode, 'set');
  assert.equal(s.party[0].maxHp, 60, 'Cinderling Set (+6 HP) and Flame Adept (+4% HP) raise Rin to 60 max HP');
  await sleep(350);
  await shot(page, '08-cinderling-chest.png');

  // Open the Longbow chest from below, facing up.
  await teleport(page, 'dungeon', 3, 25, 'up');
  await interact(page);
  await page.waitForFunction(() => {
    const st = window.__ember.getState();
    return st.tools.longbow === true && st.flags.found_longbow === true;
  }, null, { timeout: 5000 });
  await waitUnblocked(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="hud-tool"]')?.textContent?.includes('Longbow ready'), null, { timeout: 4000 });
  await sleep(300);
  await shot(page, '09-longbow-chest.png');
  console.log('  ok  opened the spirit chest (Cinderling, Set on Rin) and the Longbow chest');

  // ---- 5. Dungeon: Hall of Echoes crystal/bow puzzle -----------------------
  await teleport(page, 'dungeon', 26, 14, 'up');
  await page.keyboard.press('f');
  await page.waitForFunction(() => {
    const st = window.__ember.getState();
    return st.objects['dungeon:crystal_east']?.active === true && st.objects['dungeon:gate_bow']?.opened === true;
  }, null, { timeout: 6000 });
  await sleep(650);
  await waitUnblocked(page);
  await shot(page, '10-hall-of-echoes.png');
  console.log('  ok  puzzle 2: Longbow arrow hit the crystal switch, bridge gate opened');

  // Key chest on the far side.
  await teleport(page, 'dungeon', 32, 16, 'up');
  await interact(page);
  await page.waitForFunction(() => {
    const st = window.__ember.getState();
    return st.keyItems.belfry_key >= 1 && st.flags.found_key === true;
  }, null, { timeout: 5000 });
  await waitUnblocked(page);

  // Unlock the belfry gate with the key.
  await teleport(page, 'dungeon', 17, 15, 'up');
  await interact(page);
  await page.waitForFunction(() => {
    const st = window.__ember.getState();
    return st.flags.belfry_opened === true && st.objects['dungeon:gate_boss']?.opened === true && !(st.keyItems.belfry_key > 0);
  }, null, { timeout: 5000 });
  await waitUnblocked(page);
  s = await getState(page);
  assert.equal(s.flags.belfry_opened, true);
  console.log('  ok  took the Belfry Key and unlocked the Belfry Door');

  // ---- 6. Walk into the boss room ------------------------------------------
  for (let y = 14; y >= 8; y--) {
    await page.keyboard.press('ArrowUp');
    await page.waitForFunction((yy) => window.__ember.getState().y === yy, y, { timeout: 5000 });
  }
  await waitDialogue(page, '???');
  await shot(page, '11-boss-intro.png');
  const bossIntroPages = await page.locator('[data-testid="dialogue-dots"] .dot').count();
  await pressZ(page, bossIntroPages);
  await page.waitForSelector('[data-testid="battle-ui"]', { timeout: 20000 });
  await page.waitForFunction(
    () => document.querySelector('[data-testid="battle-ui"]')?.dataset.activeChar === 'rin' && !!document.querySelector('[data-testid="cmd-attack"]'),
    null,
    { timeout: 10000 },
  );
  await sleep(250);
  await shot(page, '12-battle-start.png');
  // Wired art slots: battle frame, command icons, item icons in the battle item picker.
  const battleArt = await page.evaluate(() => {
    const frame = document.querySelector('[data-testid="battle-frame"]');
    const cmd = document.querySelector('[data-testid="cmd-attack"] .icon');
    return {
      frame: frame?.getAttribute('data-frame-source'),
      frameBg: frame ? getComputedStyle(frame).backgroundImage : '',
      cmdSource: cmd?.getAttribute('data-icon-source'),
      cmdBg: cmd ? getComputedStyle(cmd).backgroundImage : '',
      cmdSlot: cmd?.getAttribute('data-icon-slot'),
    };
  });
  assert.equal(battleArt.frame, 'sprite', 'battle UI frame uses ui.battle-frame');
  assert.ok(battleArt.frameBg.includes('/assets/ui/battle-frame.png'), 'battle frame background comes from the manifest');
  assert.equal(battleArt.cmdSource, 'sprite', 'battle commands use icons.commands');
  assert.equal(battleArt.cmdSlot, 'attack');
  assert.ok(battleArt.cmdBg.includes('/assets/icons/commands.png'), 'command icon points at the command sheet');
  assert.equal(await page.locator('[data-testid^="cmd-icon-"]').count(), 8, 'all 8 battle commands have an icon');
  await clickTestId(page, 'cmd-item');
  await page.waitForSelector('[data-testid^="item-icon-"]', { timeout: 4000 });
  const itemIcon = await page.evaluate(() => {
    const el = document.querySelector('[data-testid^="item-icon-"]');
    return { source: el?.getAttribute('data-icon-source'), bg: el ? getComputedStyle(el).backgroundImage : '' };
  });
  assert.equal(itemIcon.source, 'sprite', 'battle item picker uses icons.items');
  assert.ok(itemIcon.bg.includes('/assets/icons/items.png'), 'item icon points at the item sheet');
  await clickTestId(page, 'cmd-back');
  await page.waitForFunction(() => !!document.querySelector('[data-testid="cmd-attack"]'), null, { timeout: 4000 });
  const logText = (await page.textContent('[data-testid="battle-log"]')) || '';
  assert.ok(logText.includes('The bell tolls once'), 'Battle intro log line');
  console.log('  ok  walked into the belfry, entered the boss battle');

  // ---- 7. Battle: Standby -> Summon, win with the party --------------------
  let won = false;
  for (let round = 1; round <= 6 && !won; round++) {
    if (round === 2) {
      await page.waitForFunction(
        () => !!document.querySelector('[data-testid="battle-victory"]') || document.querySelector('[data-testid="battle-ui"]')?.dataset.activeChar === 'rin',
        null,
        { timeout: 25000 },
      );
      await shot(page, '13-battle-round2.png');
    }
    for (const char of ['rin', 'mira', 'tobin', 'sable']) {
      if ((await page.locator('[data-testid="battle-victory"]').count()) > 0) {
        won = true;
        break;
      }
      const ko = await page.locator(`[data-testid="battle-party-${char}"].ko`).count();
      if (ko > 0) continue;
      await page.waitForFunction(
        (ch) => !!document.querySelector('[data-testid="battle-victory"]') || document.querySelector('[data-testid="battle-ui"]')?.dataset.activeChar === ch,
        char,
        { timeout: 30000 },
      );
      if ((await page.locator('[data-testid="battle-victory"]').count()) > 0) {
        won = true;
        break;
      }
      await battleAct(page, round, char);
      await page.waitForFunction(
        (ch) => !!document.querySelector('[data-testid="battle-victory"]') || document.querySelector('[data-testid="battle-ui"]')?.dataset.activeChar !== ch,
        char,
        { timeout: 15000 },
      );
    }
    if (!won) {
      const phase = await page.getAttribute('[data-testid="battle-ui"]', 'data-phase');
      console.log(`  ..  round ${round} submitted (battle phase: ${phase})`);
      await sleep(120);
    }
    won = (await page.locator('[data-testid="battle-victory"]').count()) > 0;
  }
  await page.waitForSelector('[data-testid="battle-victory"]', { timeout: 35000 });
  await sleep(350);
  await shot(page, '14-battle-victory.png');
  assert.ok(((await page.textContent('[data-testid="reward-exp"]')) || '').includes('220'), 'Boss gives 220 EXP');
  assert.ok(((await page.textContent('[data-testid="reward-gold"]')) || '').includes('150'), 'Boss gives 150 gold');
  const levelUps = await page.locator('[data-testid="levelup-list"] li').allTextContents();
  assert.equal(levelUps.length, 4, 'All four heroes level up');
  assert.ok(levelUps[0].includes('Rin') && levelUps[0].includes('Lv 4'), `Rin level up text: ${levelUps[0]}`);
  assert.ok(levelUps[0].includes('Gale Shear'), 'Rin learns Gale Shear at level 4');
  console.log('  ok  boss defeated using Cinderling Standby + Cinder Burst summon; victory rewards shown');

  await clickTestId(page, 'battle-continue');
  await waitDialogue(page, 'The Hollow Bellringer');
  await shot(page, '15-boss-after.png');
  const bossAfterPages = await page.locator('[data-testid="dialogue-dots"] .dot').count();
  await pressZ(page, bossAfterPages);
  await waitUnblocked(page);
  s = await getState(page);
  assert.equal(s.flags.boss_down, true);
  assert.equal(s.quests.bell_below?.status, 'complete');
  assert.equal(s.spirits.cinderling.mode, 'set', 'Cinderling returns to Set after battle');
  assert.equal(s.gold, 205, '55 + 150 boss gold');
  assert.equal(s.party[0].level, 4);
  await sleep(250);
  await shot(page, '16-belfry-cleared.png');
  console.log('  ok  boss flags, quest completion, levels and rewards persisted');

  // ---- 8. Save at the waystone, reload, load -------------------------------
  await teleport(page, 'dungeon', 20, 25, 'up');
  await interact(page);
  await page.waitForSelector('[data-testid="savepoint-modal"]', { timeout: 6000 });
  const saveIcon = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="savepoint-icon"]');
    return { source: el?.getAttribute('data-icon-source'), bg: el ? getComputedStyle(el).backgroundImage : '' };
  });
  assert.equal(saveIcon.source, 'sprite', 'waystone uses the save_on prop sprite');
  assert.ok(saveIcon.bg.includes('/assets/sprites/props.png'), 'waystone icon points at the prop sheet');
  assert.equal(await page.locator('.savepoint-crystal').count(), 0, 'old CSS crystal removed from the save screen');
  await shot(page, '17-savepoint.png');
  await clickTestId(page, 'save-slot-1');
  await page.waitForFunction(() => localStorage.getItem('aurelith.save.1') !== null, null, { timeout: 5000 });
  await sleep(300);
  const slotText = (await page.textContent('[data-testid="slot-card-1"]')) || '';
  assert.ok(slotText.includes('Old Aqueduct'), 'Slot card names the saved map');
  assert.ok(slotText.includes('Bell silenced'), 'Slot card shows boss flag');
  await shot(page, '18-savepoint-saved.png');
  await clickTestId(page, 'savepoint-close');
  await page.waitForSelector('[data-testid="savepoint-modal"]', { state: 'detached', timeout: 4000 });
  await waitUnblocked(page);
  const saved = await getState(page);
  assert.equal(saved.mapId, 'dungeon');
  assert.equal(saved.x, 20);
  assert.equal(saved.y, 25);
  const rawSave = await page.evaluate(() => JSON.parse(localStorage.getItem('aurelith.save.1')).state);
  assert.deepEqual(rawSave, saved, 'Stored save state matches live state');

  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__ember && window.__ember.ready === true, null, { timeout: 20000 });
  await page.waitForSelector('[data-testid="title-screen"]');
  assert.equal(await page.isEnabled('[data-testid="title-continue"]'), true, 'Continue enabled after save');
  assert.equal(await page.isEnabled('[data-testid="title-load"]'), true, 'Load enabled after save');
  await sleep(550);
  await shot(page, '19-title-with-save.png');
  await clickTestId(page, 'title-load');
  await page.waitForSelector('[data-testid="title-load-slot-1"]', { timeout: 4000 });
  await shot(page, '20-title-load-slots.png');
  await clickTestId(page, 'title-load-slot-1');
  await waitUnblocked(page);
  await page.waitForFunction(() => document.querySelector('[data-testid="hud-location"]')?.textContent?.includes('Old Aqueduct'), null, { timeout: 6000 });
  const loaded = await getState(page);
  for (const key of ['version', 'mapId', 'x', 'y', 'direction', 'gold', 'inventory', 'equipmentBag', 'keyItems', 'tools', 'flags', 'variables', 'quests', 'spirits', 'objects', 'entities', 'circuits', 'party', 'playSteps']) {
    assert.deepEqual(loaded[key], saved[key], `Loaded state field "${key}" differs from saved state`);
  }
  assert.equal(loaded.mapId, 'dungeon');
  assert.equal(loaded.x, 20);
  assert.equal(loaded.y, 25);
  assert.equal(loaded.gold, 205);
  assert.equal(loaded.flags.boss_down, true);
  assert.equal(loaded.tools.longbow, true);
  assert.equal(loaded.spirits.cinderling.owner, 'rin');
  assert.equal(loaded.spirits.cinderling.mode, 'set');
  assert.equal(loaded.party[0].level, 4);
  console.log('  ok  saved to slot 1, reloaded the page and loaded slot 1 back');

  // ---- 9. Quick menu sanity after load -------------------------------------
  await clickTestId(page, 'hud-menu');
  await page.waitForSelector('[data-testid="pause-menu"]', { timeout: 4000 });
  assert.equal((await page.textContent('[data-testid="class-rin"]'))?.trim(), 'Flame Adept');
  assert.equal(await page.locator('.pause-crystal').count(), 0, 'old CSS crystal removed from the pause menu');
  const brandIcon = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="pause-brand-icon"]');
    return { source: el?.getAttribute('data-icon-source'), bg: el ? getComputedStyle(el).backgroundImage : '' };
  });
  assert.ok(brandIcon.bg.includes('/assets/sprites/props.png'), 'pause brand uses the manifest prop sprite');
  await shot(page, '21-party-menu.png');
  await clickTestId(page, 'pause-tab-items');
  await page.waitForSelector('[data-testid^="item-row-icon-"]', { timeout: 4000 });
  const rowIcon = await page.evaluate(() => {
    const el = document.querySelector('[data-testid^="item-row-icon-"]');
    return { source: el?.getAttribute('data-icon-source'), bg: el ? getComputedStyle(el).backgroundImage : '' };
  });
  assert.equal(rowIcon.source, 'sprite', 'item list uses icons.items');
  assert.ok(rowIcon.bg.includes('/assets/icons/items.png'), 'item row icon points at the item sheet');
  assert.equal(await page.locator('.row-icon').count(), 0, 'old letter tiles removed from the item list');
  await clickTestId(page, 'pause-tab-aetherlings');
  await page.waitForSelector('[data-testid="spirit-card-cinderling"]', { timeout: 4000 });
  assert.ok(((await page.textContent('[data-testid="spirit-mode-cinderling"]')) || '').includes('Set'));
  await shot(page, '22-aetherlings-menu.png');
  await clickTestId(page, 'pause-tab-quests');
  await page.waitForSelector('[data-testid="quest-card-bell_below"]', { timeout: 4000 });
  assert.ok(((await page.textContent('[data-testid="quest-card-bell_below"]')) || '').includes('Complete'));
  await clickTestId(page, 'pause-close');
  await page.waitForSelector('[data-testid="pause-menu"]', { state: 'detached', timeout: 4000 });
  await waitUnblocked(page);
  const hudToolIcon = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="hud-tool-icon"]');
    return { source: el?.getAttribute('data-icon-source'), bg: el ? getComputedStyle(el).backgroundImage : '' };
  });
  assert.equal(hudToolIcon.source, 'sprite', 'HUD tool button uses the Longbow icon');
  assert.ok(hudToolIcon.bg.includes('/assets/icons/items.png'), 'HUD Longbow icon points at the item sheet');
  console.log('  ok  pause menu shows Flame Adept class, Cinderling Set, and completed quest; HUD Longbow icon uses icons.items');

  assert.deepEqual(errors, [], `Browser reported errors:\n${errors.join('\n')}`);

  console.log('\nE2E PASS: title, walk, NPC dialogue/choice, two dungeon puzzles, spirit chest,');
  console.log('          Longbow tool, boss battle with Aetherling Standby/Summon, waystone save,');
  console.log('          page reload and slot load all succeeded with no browser errors.');
}

main()
  .catch((err) => {
    console.error('\nE2E FAIL:', err && err.stack ? err.stack : err);
    if (serverLog) console.error('--- server log ---\n' + serverLog.slice(-2000));
    process.exitCode = 1;
  })
  .finally(async () => {
    try {
      if (browser) await browser.close();
    } catch {
      /* ignore */
    }
    if (server) {
      try {
        server.kill('SIGTERM');
      } catch {
        /* ignore */
      }
    }
  });
