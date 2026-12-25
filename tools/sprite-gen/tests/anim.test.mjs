import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';
import { decodePng, encodePng } from '../lib/png.mjs';
import { decodeImage } from '../lib/image.mjs';
import { startStudio } from '../studio.mjs';
import { encodeApng, encodeGif } from '../lib/anim-encode.mjs';
import {
  analyzeHumanoid,
  bounds,
  buildAnimation,
  colorsUsed,
  createPalette,
  crop,
  renderHumanoid,
  writeAnimationFiles,
} from '../lib/anim.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const TOOL_DIR = path.resolve(HERE, '..');
const REPO_ROOT = path.resolve(TOOL_DIR, '..', '..');
const PALETTE = path.join(REPO_ROOT, 'data', 'palette.json');
const pal = createPalette(PALETTE);
const rin = decodePng(fs.readFileSync(path.join(REPO_ROOT, 'public', 'assets', 'sprites', 'rin.png')));
const slimeSheet = decodePng(fs.readFileSync(path.join(REPO_ROOT, 'public', 'assets', 'sprites', 'enemies-anim', 'moss_slime.png')));

function opaqueCount(img) {
  let n = 0;
  for (let i = 3; i < img.data.length; i += 4) if (img.data[i] !== 0) n++;
  return n;
}

function cell(img, cols, rows, col, row) {
  const cw = img.width / cols, ch = img.height / rows;
  return crop(img, col * cw, row * ch, cw, ch);
}

function assertPaletteAndAlpha(img, label) {
  const used = colorsUsed(img);
  const off = used.filter((hex) => !pal.hexSet.has(hex));
  assert.deepEqual(off, [], `${label}: off-palette colours ${off.join(', ')}`);
  for (let i = 3; i < img.data.length; i += 4) {
    assert.ok(img.data[i] === 0 || img.data[i] === 255, `${label}: alpha must be hard (0 or 255)`);
  }
}

function sameImage(a, b) {
  if (a.width !== b.width || a.height !== b.height) return false;
  for (let i = 0; i < a.data.length; i++) if (a.data[i] !== b.data[i]) return false;
  return true;
}

function parseChunks(png) {
  const chunks = [];
  let pos = 8;
  while (pos + 8 <= png.length) {
    const len = png.readUInt32BE(pos);
    const type = png.toString('ascii', pos + 4, pos + 8);
    chunks.push({ type, data: png.subarray(pos + 8, pos + 8 + len) });
    pos += 12 + len;
  }
  return chunks;
}

function tempOut() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'sprite-anim-test-'));
}

test('humanoid rig: the neutral pose reproduces the still exactly', () => {
  const still = cell(rin, 4, 4, 0, 0);
  const rig = analyzeHumanoid(still, {});
  assert.ok(rig.headBottom < rig.waistY && rig.waistY < rig.footTopY);
  const out = renderHumanoid(still, rig, {});
  assert.ok(sameImage(out, still), 'neutral pose must equal the source cell');
});

test('character sheet input (rin 4x4) becomes an 8-frame 256x192 walk sheet in the engine layout', () => {
  const built = buildAnimation({ image: rin, kind: 'character', frames: 8, sheet: { cols: 4, rows: 4 }, palettePath: PALETTE, name: 'rin8' });
  const sheet = built.sheets[0].image;
  assert.equal(sheet.width, 256);
  assert.equal(sheet.height, 192);
  assert.equal(built.clips.length, 4);
  assert.deepEqual(built.clips.map((c) => c.id), ['walk-down', 'walk-left', 'walk-right', 'walk-up']);
  assert.equal(built.manifest.columns, 8);
  assert.equal(built.manifest.rows, 4);
  assert.deepEqual(built.manifest.rowOrder, ['down', 'left', 'right', 'up']);
  assert.equal(built.manifest.frameWidth, 32);
  assert.equal(built.manifest.frameHeight, 48);
  assertPaletteAndAlpha(sheet, 'character sheet');
  // Column 0 of each row stays the neutral still from the source sheet.
  for (let r = 0; r < 4; r++) {
    const neutral = cell(rin, 4, 4, 0, r);
    const generated = crop(sheet, 0, r * 48, 32, 48);
    assert.ok(sameImage(neutral, generated), `neutral column for row ${r} must equal source column 0`);
    // The cycle moves: at least one other frame differs from neutral.
    const differs = built.clips[r].images.some((img) => !sameImage(img, neutral));
    assert.ok(differs, `walk row ${r} must move`);
  }
  // Frames inside one row differ from each other (not a copy of the neutral frame).
  const uniq = new Set(built.clips[0].images.map((img) => Buffer.from(img.data).toString('base64')));
  assert.ok(uniq.size >= 4, 'a walk clip should have several distinct frames');
});

test('character 4-frame walk from a sheet is 128x192 and keeps 4 frames per row', () => {
  const built = buildAnimation({ image: rin, kind: 'character', frames: 4, sheet: { cols: 4, rows: 4 }, palettePath: PALETTE, name: 'rin4' });
  assert.equal(built.sheets[0].image.width, 128);
  assert.equal(built.sheets[0].image.height, 192);
  assert.equal(built.manifest.columns, 4);
});

test('single still: character builds a derived 4-row sheet, marks the derived rows and keeps 32x48 cells', () => {
  const still = cell(rin, 4, 4, 0, 0);
  const built = buildAnimation({ image: still, kind: 'character', frames: 4, palettePath: PALETTE, name: 'rinstill' });
  assert.equal(built.sheets[0].image.width, 128);
  assert.equal(built.sheets[0].image.height, 192);
  assert.ok(built.derived.length >= 1, 'derived rows are recorded');
  assertPaletteAndAlpha(built.sheets[0].image, 'derived sheet');
  // The still is fitted to the 32x48 cell, anchored above the bottom 2 px.
  const row0 = crop(built.sheets[0].image, 0, 0, 32, 48);
  const b = bounds(row0);
  assert.ok(b.maxY <= 46, 'feet stay above the bottom 2 px');
  // A larger still is fitted into the cell: a 64x64 slime-style blob makes a 32x48 character still.
  const big = decodePng(fs.readFileSync(path.join(REPO_ROOT, 'tools', 'sprite-gen', 'icon.png')));
  const fitted = buildAnimation({ image: big, kind: 'npc', frames: 4, palettePath: PALETTE, name: 'iconnpc' });
  assert.equal(fitted.sheets[0].image.width, 320); // walk 4 + idle 2 + talk 4 columns
  assert.equal(fitted.sheets[0].image.height, 192);
  assertPaletteAndAlpha(fitted.sheets[0].image, 'npc sheet');
});

test('npc sheet holds walk, idle and talk columns with manifest fields', () => {
  const sheet = decodePng(fs.readFileSync(path.join(REPO_ROOT, 'public', 'assets', 'sprites', 'shopkeep.png')));
  const built = buildAnimation({ image: sheet, kind: 'npc', frames: 4, sheet: { cols: 4, rows: 4 }, palettePath: PALETTE, name: 'tilda' });
  assert.equal(built.columns, 10);
  assert.equal(built.sheets[0].image.width, 320);
  assert.equal(built.sheets[0].image.height, 192);
  assert.deepEqual(built.manifest.animFrames, [0, 1, 2, 3]);
  assert.deepEqual(built.manifest.idleColumns, [4, 5]);
  assert.deepEqual(built.manifest.talkColumns, [6, 7, 8, 9]);
  const ids = built.clips.map((c) => c.id);
  for (const id of ['walk-down', 'idle-down', 'talk-down', 'walk-up', 'idle-up', 'talk-up']) assert.ok(ids.includes(id), `missing clip ${id}`);
  const talk = built.clips.find((c) => c.id === 'talk-down');
  assert.equal(talk.images.length, 4);
  assert.equal(talk.colIndexes[0], 6);
  // Talk frames differ from the neutral still (head nod + hand gesture).
  const neutral = cell(sheet, 4, 4, 0, 0);
  assert.ok(talk.images.some((img) => !sameImage(img, neutral)), 'talk must move');
  // The talk frames live in the sheet at the listed columns.
  assert.ok(sameImage(talk.images[2], crop(built.sheets[0].image, 8 * 32, 0, 32, 48)));
});

test('enemy still: 4x4 action sheet (256x256), 4x2 battle sheet (256x128), five action clips', () => {
  const still = cell(slimeSheet, 4, 4, 0, 0);
  const built = buildAnimation({ image: still, kind: 'enemy', frames: 4, palettePath: PALETTE, name: 'slime' });
  const actions = built.sheets.find((s) => s.key === 'actions').image;
  const battle = built.sheets.find((s) => s.key === 'battle').image;
  assert.equal(actions.width, 256);
  assert.equal(actions.height, 256);
  assert.equal(battle.width, 256);
  assert.equal(battle.height, 128);
  assert.deepEqual(built.clips.map((c) => c.id), ['idle', 'move', 'attack', 'hurt', 'death']);
  const byId = Object.fromEntries(built.clips.map((c) => [c.id, c]));
  assert.equal(byId.idle.images.length, 4);
  assert.equal(byId.move.images.length, 4);
  assert.equal(byId.attack.images.length, 4);
  assert.equal(byId.hurt.images.length, 2);
  assert.equal(byId.death.images.length, 2);
  assert.equal(byId.idle.loop, true);
  assert.equal(byId.attack.loop, false);
  assert.equal(byId.death.loop, false);

  // Manifest order: row 0 idle, 1 move, 2 attack, 3 hurt then death.
  assert.deepEqual(built.manifests.actions.idleFrames, [0, 1, 2, 3]);
  assert.deepEqual(built.manifests.actions.moveFrames, [4, 5, 6, 7]);
  assert.deepEqual(built.manifests.actions.attackFrames, [8, 9, 10, 11]);
  assert.deepEqual(built.manifests.actions.hurtFrames, [12, 13]);
  assert.deepEqual(built.manifests.actions.deathFrames, [14, 15]);
  assert.equal(built.manifests.actions.frames.length, 16);
  assert.equal(built.manifests.battle.frames.length, 8);
  assert.deepEqual(built.manifests.battle.attackFrames, [4, 5, 6, 7]);
  // Battle sheet cells match the idle and attack rows of the action sheet.
  for (let c = 0; c < 4; c++) {
    assert.ok(sameImage(cell(battle, 4, 2, c, 0), cell(actions, 4, 4, c, 0)));
    assert.ok(sameImage(cell(battle, 4, 2, c, 1), cell(actions, 4, 4, c, 2)));
  }
  assertPaletteAndAlpha(actions, 'enemy actions');
  assertPaletteAndAlpha(battle, 'enemy battle');

  // Idle breathes: frames differ, first frame is the still (re-centred) or close to it.
  const idleUniq = new Set(byId.idle.images.map((img) => Buffer.from(img.data).toString('base64')));
  assert.ok(idleUniq.size >= 3, 'idle should breathe across frames');
  // Move hops: some frame rises above the neutral bottom.
  const baseBottom = bounds(byId.idle.images[0]).maxY;
  assert.ok(byId.move.images.some((img) => bounds(img).maxY < baseBottom - 1), 'move should lift the sprite');
  // Attack lunges left (default enemy facing): the left-most pixel moves left of neutral.
  const baseLeft = bounds(byId.idle.images[0]).minX;
  assert.ok(byId.attack.images.some((img) => bounds(img).minX < baseLeft - 2), 'attack should lunge left');
  // Hurt frame 0 is the flat light flash silhouette.
  const flash = byId.hurt.images[0];
  const flashUsed = colorsUsed(flash);
  assert.deepEqual(flashUsed, ['#f4ead2'], 'hurt flash uses the Warm Cream palette colour');
  assert.ok(opaqueCount(flash) > 100);
  assert.ok(!sameImage(byId.hurt.images[0], byId.hurt.images[1]));
  // Death: collapses, darkens and dissolves (last frame has fewer pixels than the first).
  const death = byId.death.images;
  assert.ok(opaqueCount(death[death.length - 1]) < opaqueCount(death[0]) * 0.75, 'death dissolves');
  assert.ok(bounds(death[0]).h < bounds(byId.idle.images[0]).h * 0.75, 'death collapses');
});

test('enemy with 8 frames per row: 512x256 sheet, 4 hurt + 4 death cells in the last row', () => {
  const still = cell(slimeSheet, 4, 4, 0, 0);
  const built = buildAnimation({ image: still, kind: 'enemy', frames: 8, palettePath: PALETTE, name: 'slime8' });
  assert.equal(built.sheets[0].image.width, 512);
  assert.equal(built.sheets[0].image.height, 256);
  assert.equal(built.sheets[0].image.width, 64 * 8);
  const byId = Object.fromEntries(built.clips.map((c) => [c.id, c]));
  assert.equal(byId.idle.images.length, 8);
  assert.equal(byId.attack.images.length, 8);
  assert.equal(byId.hurt.images.length, 4);
  assert.equal(byId.death.images.length, 4);
  assert.deepEqual(built.manifests.actions.hurtFrames, [24, 25, 26, 27]);
  assert.deepEqual(built.manifests.actions.deathFrames, [28, 29, 30, 31]);
  assertPaletteAndAlpha(built.sheets[0].image, 'enemy 8');
});

test('dither ground shadow stays on the palette and only fills empty pixels', () => {
  const still = cell(slimeSheet, 4, 4, 0, 0);
  const plain = buildAnimation({ image: still, kind: 'enemy', frames: 4, palettePath: PALETTE, name: 'plain' });
  const shaded = buildAnimation({ image: still, kind: 'enemy', frames: 4, shadow: true, palettePath: PALETTE, name: 'shaded' });
  assertPaletteAndAlpha(shaded.sheets[0].image, 'shaded');
  const a = plain.clips[0].images[0], b = shaded.clips[0].images[0];
  let added = 0, changedOpaque = 0;
  for (let i = 0; i < a.data.length; i += 4) {
    const aOpaque = a.data[i + 3] !== 0, bOpaque = b.data[i + 3] !== 0;
    if (!aOpaque && bOpaque) {
      added++;
      assert.deepEqual([b.data[i], b.data[i + 1], b.data[i + 2]], [15, 16, 49], 'shadow is the ink outline colour');
    }
    if (aOpaque && (a.data[i] !== b.data[i] || a.data[i + 1] !== b.data[i + 1] || a.data[i + 2] !== b.data[i + 2] || !bOpaque)) changedOpaque++;
  }
  assert.ok(added > 10, 'shadow adds dither pixels under the sprite');
  assert.equal(changedOpaque, 0, 'shadow never covers sprite pixels');
});

test('writeAnimationFiles writes sheets, frames, GIF, APNG, contact sheet and anim.json', () => {
  const outDir = tempOut();
  try {
    const still = cell(slimeSheet, 4, 4, 0, 0);
    const built = buildAnimation({ image: still, kind: 'enemy', frames: 4, palettePath: PALETTE, name: 'slime' });
    const written = writeAnimationFiles(built, { outDir, palettePath: PALETTE, fps: 10, previewClip: 'idle', sourceInfo: { type: 'file' } });
    for (const f of ['slime-actions.png', 'slime-battle.png', 'preview.gif', 'preview.apng', 'contact-sheet.png', 'anim.json']) {
      assert.ok(fs.existsSync(path.join(written.dir, f)), `missing ${f}`);
    }
    assert.equal(written.clips.find((c) => c.id === 'idle').frames.length, 4);
    const meta = JSON.parse(fs.readFileSync(written.json, 'utf8'));
    assert.equal(meta.name, 'slime');
    assert.equal(meta.kind, 'enemy');
    assert.equal(meta.preview.clip, 'idle');
    assert.equal(meta.preview.fps, 10);
    assert.equal(meta.palette.onlyPaletteColours.length, 0);
    assert.equal(meta.manifests.actions.idleFrames.length, 4);
    assert.equal(meta.sheet.width, 256);
    assert.equal(meta.clips.length, 5);
    // The GIF and APNG are valid animated files of the preview clip.
    const gif = fs.readFileSync(written.preview.gif);
    assert.equal(gif.toString('ascii', 0, 6), 'GIF89a');
    assert.equal(gif[gif.length - 1], 0x3b);
    assert.ok(gif.includes(Buffer.from('NETSCAPE2.0')));
    const apng = fs.readFileSync(written.preview.apng);
    const chunks = parseChunks(apng);
    assert.equal(chunks.find((c) => c.type === 'acTL').data.readUInt32BE(0), 4);
    assert.equal(chunks.filter((c) => c.type === 'fcTL').length, 4);
    assert.equal(chunks.filter((c) => c.type === 'IDAT').length, 1);
    assert.equal(chunks.filter((c) => c.type === 'fdAT').length, 3);
    // The APNG embeds the exact 10 fps delay (100 ms) for every frame.
    assert.equal(chunks.find((c) => c.type === 'fcTL').data.readUInt16BE(20), 100);
    assert.equal(chunks.find((c) => c.type === 'fcTL').data.readUInt16BE(22), 1000);
    // Preview frames are PNGs at the cell size.
    const frame0 = decodePng(fs.readFileSync(written.clips[0].frames[0]));
    assert.equal(frame0.width, 64);
    assert.equal(frame0.height, 64);
    assert.equal(written.previewClip.id, 'idle');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});

test('APNG and GIF encoders: delays, loop flag and the 20 ms GIF floor', () => {
  const mk = (r) => ({ width: 2, height: 2, data: new Uint8Array([r, 0, 0, 255, 0, 0, 0, 0, 0, 0, 0, 0, 255, 255, 255, 255]) });
  const frames = [mk(200), mk(100), mk(50)];
  const colors = [{ r: 200, g: 0, b: 0 }, { r: 100, g: 0, b: 0 }, { r: 50, g: 0, b: 0 }, { r: 255, g: 255, b: 255 }];
  const apng = encodeApng(frames, { delayMs: 125, loop: false });
  const chunks = parseChunks(apng);
  assert.equal(chunks.find((c) => c.type === 'acTL').data.readUInt32BE(4), 1, 'loop false means one play');
  assert.equal(chunks.filter((c) => c.type === 'fcTL').length, 3);
  assert.equal(chunks.filter((c) => c.type === 'fcTL')[2].data.readUInt16BE(20), 125);
  assert.throws(() => encodeApng([]), /at least one frame/);

  const gif = encodeGif(frames, { colors, delayMs: 12 }); // 12 ms -> floor at 20 ms (2/100 s)
  assert.equal(gif.toString('ascii', 0, 6), 'GIF89a');
  const gceIndex = [];
  for (let i = 0; i < gif.length - 8; i++) if (gif[i] === 0x21 && gif[i + 1] === 0xf9 && gif[i + 2] === 0x04) gceIndex.push(i);
  assert.equal(gceIndex.length, 3);
  for (const i of gceIndex) {
    const cs = gif.readUInt16LE(i + 4);
    assert.equal(cs, 2, 'GIF delay never goes under 20 ms');
    assert.equal(gif[i + 3] & 0x01, 1, 'transparent colour flag set');
  }
  // Every frame's LZW stream is a chain of length-prefixed sub-blocks ending in a 0 byte
  // (a missing length byte makes browsers and ffmpeg reject the GIF: "LZW decode failed").
  {
    let p = 6;
    p += 7 + 3 * (1 << ((gif[p + 4] & 7) + 1)); // header + global colour table
    let imageBlocks = 0;
    while (p < gif.length - 1) {
      if (gif[p] === 0x21) {
        p += 2;
        while (gif[p] !== 0) p += gif[p] + 1;
        p += 1;
      } else if (gif[p] === 0x2c) {
        p += 10; // descriptor
        p += 1; // LZW minimum code size
        let sub = 0;
        while (gif[p] !== 0) {
          assert.ok(gif[p] >= 1 && gif[p] <= 255, 'sub-block length byte must be 1..255');
          p += gif[p] + 1;
          sub++;
        }
        p += 1;
        assert.ok(sub >= 1, 'frame has LZW data');
        imageBlocks++;
      } else {
        assert.equal(gif[p], 0x3b, `unexpected GIF block 0x${gif[p].toString(16)} at ${p}`);
        break;
      }
    }
    assert.equal(imageBlocks, 3);
    assert.equal(gif[p], 0x3b);
  }
  const slow = encodeGif(frames, { colors, delayMs: 100 });
  const idx = slow.indexOf(Buffer.from([0x21, 0xf9, 0x04]));
  assert.equal(slow.readUInt16LE(idx + 4), 10, '100 ms = 10 hundredths');
  // A colour missing from the GIF palette is reported, not silently changed.
  assert.throws(() => encodeGif([{ width: 1, height: 1, data: new Uint8Array([9, 9, 9, 255]) }], { colors }), /not in the GIF palette/);
});

test('unknown animation options give clear errors', () => {
  const still = cell(slimeSheet, 4, 4, 0, 0);
  assert.throws(() => buildAnimation({ image: still, kind: 'dragon', palettePath: PALETTE }), /Unknown animation kind/);
  assert.throws(() => buildAnimation({ image: still, kind: 'character', frames: 6, palettePath: PALETTE }), /4 or 8 frames/);
  assert.throws(() => buildAnimation({ image: still, kind: 'enemy', frames: 5, palettePath: PALETTE }), /4, 6 or 8/);
  assert.throws(() => buildAnimation({ image: rin, kind: 'character', sheet: { cols: 4, rows: 3 }, palettePath: PALETTE }), /4 rows/);
  assert.throws(() => buildAnimation({ image: slimeSheet, kind: 'character', sheet: { cols: 4, rows: 4 }, palettePath: PALETTE }), /32x48 cells/);
  assert.throws(() => buildAnimation({ image: rin, kind: 'enemy', sheet: { cols: 4, rows: 4 }, palettePath: PALETTE }), /64x64 cells/);
});

// ---------------------------------------------------------------------------
// Studio endpoints
// ---------------------------------------------------------------------------

async function withStudio(fn) {
  const dir = tempOut();
  const outDir = path.join(dir, 'out');
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, '');
  const studio = await startStudio({ port: 0, quiet: true, outDir, envFile });
  try {
    await fn({ url: studio.url, outDir, dir });
  } finally {
    await studio.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function postJson(url, body) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: typeof body === 'string' ? body : JSON.stringify(body) });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { res, data };
}

test('studio: /api/anim/sources lists engine sprites and Studio outputs', async () => {
  await withStudio(async ({ url, outDir }) => {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'fresh-slime.png'), encodePng(64, 64, new Uint8Array(64 * 64 * 4)));
    const res = await fetch(url + '/api/anim/sources');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    const engineIds = data.engine.map((s) => s.id);
    assert.ok(engineIds.includes('sprite.rin'), 'rin walk sheet is in the engine list');
    assert.ok(engineIds.includes('enemy.moss_slime'), 'animated slime sheet is in the engine list');
    assert.ok(data.outputs.some((o) => o.name === 'fresh-slime' && o.width === 64));
    assert.deepEqual(data.kinds, ['character', 'npc', 'enemy']);
    const page = await (await fetch(url + '/')).text();
    for (const id of ['animator', 'animSource', 'animBuildBtn', 'animStage', 'animOnion', 'animFps', 'animClip', 'animFile', 'animManifest']) {
      assert.match(page, new RegExp(`id="${id}"`), `page is missing #${id}`);
    }
  });
});

test('studio: POST /api/anim/build animates an engine sprite and serves the sheet, GIF, APNG and contact sheet', async () => {
  await withStudio(async ({ url, outDir }) => {
    const { res, data } = await postJson(url + '/api/anim/build', {
      source: { type: 'engine', id: 'sprite.rin' },
      kind: 'character',
      frames: 8,
      name: 'rin-test',
    });
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.ok, true);
    assert.equal(data.name, 'rin-test');
    assert.equal(data.kind, 'character');
    assert.equal(data.sheets[0].width, 256);
    assert.equal(data.sheets[0].height, 192);
    assert.equal(data.clips.length, 4);
    assert.equal(data.clips[0].id, 'walk-down');
    assert.equal(data.clips[0].frames.length, 8);
    assert.equal(data.palette.onlyPaletteColours.length, 0);
    // The sheet is a PNG in the engine layout on disk and over /out.
    const sheetPath = path.join(outDir, 'anim', 'rin-test', 'rin-test.png');
    const sheetRes = await fetch(url + data.sheets[0].url);
    assert.equal(sheetRes.status, 200);
    assert.match(sheetRes.headers.get('content-type'), /image\/png/);
    const sheetImg = decodePng(Buffer.from(await sheetRes.arrayBuffer()));
    assert.equal(sheetImg.width, 256);
    assert.equal(sheetImg.height, 192);
    // Preview files and frame images.
    for (const [key, type] of [['gif', /image\/gif/], ['apng', /image\/apng/], ['contactSheet', /image\/png/]]) {
      const r = await fetch(url + data.preview[key]);
      assert.equal(r.status, 200, `${key} not served`);
      assert.match(r.headers.get('content-type'), type);
    }
    const frameRes = await fetch(url + data.clips[1].frames[0]);
    assert.equal(frameRes.status, 200);
    const frameImg = decodePng(Buffer.from(await frameRes.arrayBuffer()));
    assert.equal(frameImg.width, 32);
    assert.equal(frameImg.height, 48);
    const meta = await (await fetch(url + data.json)).json();
    assert.equal(meta.name, 'rin-test');
    assert.equal(meta.clips.length, 4);
    assert.equal(meta.sheet.file, 'rin-test.png');
  });
});

test('studio: enemy build writes both sheets, and the upload source works', async () => {
  await withStudio(async ({ url, outDir }) => {
    const { res, data } = await postJson(url + '/api/anim/build', {
      source: { type: 'engine', id: 'enemy.moss_slime' },
      kind: 'enemy',
      frames: 4,
      clip: 'attack',
      fps: 12,
      shadow: true,
    });
    assert.equal(res.status, 200, JSON.stringify(data));
    assert.equal(data.name, 'moss_slime');
    assert.equal(data.sheets.length, 2);
    assert.equal(data.sheets[0].width, 256);
    assert.equal(data.sheets[0].height, 256);
    assert.equal(data.sheets[1].width, 256);
    assert.equal(data.sheets[1].height, 128);
    assert.equal(data.preview.clip, 'attack');
    assert.equal(data.preview.fps, 12);
    assert.equal(data.clips.find((c) => c.id === 'hurt').frames.length, 2);
    assert.equal(data.clips.find((c) => c.id === 'death').frames.length, 2);
    assert.deepEqual(data.manifests.actions.deathFrames, [14, 15]);
    assert.ok(fs.existsSync(path.join(outDir, 'anim', 'moss_slime', 'moss_slime-battle.png')));
    const apng = fs.readFileSync(path.join(outDir, 'anim', 'moss_slime', 'preview.apng'));
    assert.equal(parseChunks(apng).filter((c) => c.type === 'fcTL').length, 4);

    // Upload a 64x64 crop of the slime as a single still.
    const still = cell(slimeSheet, 4, 4, 0, 0);
    const png = encodePng(64, 64, still.data);
    const upload = await postJson(url + '/api/anim/build', {
      source: { type: 'upload', data: 'data:image/png;base64,' + png.toString('base64'), filename: 'my slime.png' },
      kind: 'enemy',
      frames: 6,
      name: 'my-slime',
    });
    assert.equal(upload.res.status, 200, JSON.stringify(upload.data));
    assert.equal(upload.data.name, 'my-slime');
    assert.equal(upload.data.sheets[0].width, 64 * 6);
    assert.equal(upload.data.sheets[0].height, 256);
    assert.equal(upload.data.clips.find((c) => c.id === 'hurt').frames.length, 3);
    assert.equal(upload.data.clips.find((c) => c.id === 'death').frames.length, 3);
  });
});

test('studio: POST /api/anim/build returns clear errors for bad input', async () => {
  await withStudio(async ({ url }) => {
    const cases = [
      [{}, /Choose an animation source/],
      [{ source: { type: 'engine', id: 'nope' }, kind: 'character' }, /Unknown engine sprite/],
      [{ source: { type: 'out', name: 'missing' }, kind: 'enemy' }, /No Studio output named/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'dragon' }, /Unknown animation kind/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', frames: 6 }, /4 or 8 frames/],
      [{ source: { type: 'engine', id: 'enemy.moss_slime' }, kind: 'enemy', frames: 5 }, /4, 6 or 8/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', facing: 'sideways' }, /Unknown facing/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', fps: 99 }, /FPS must be a whole number from 1 to 30/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', clip: 'walk-diagonal' }, /Unknown clip/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', sheet: 'four' }, /Sheet grid must look like/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', sheet: { cols: 4, rows: 3 } }, /4 rows/],
      [{ source: { type: 'engine', id: 'enemy.moss_slime' }, kind: 'character' }, /32x48 cells/],
      [{ source: { type: 'upload', data: '', filename: 'x.png' }, kind: 'enemy' }, /uploaded image is empty/],
      [{ source: { type: 'upload', data: 'data:image/png;base64,bm90IGEgcG5n', filename: 'x.png' }, kind: 'enemy' }, /Could not read the uploaded image/],
      [{ source: { type: 'mystery' }, kind: 'enemy' }, /Unknown animation source type/],
      [{ source: { type: 'engine', id: 'sprite.rin' }, kind: 'character', name: '../..' }, /Invalid image name|Choose/],
    ];
    for (const [body, pattern] of cases) {
      const { res, data } = await postJson(url + '/api/anim/build', body);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body).slice(0, 90)}, got ${res.status}: ${data && data.error}`);
      assert.equal(data.ok, false);
      assert.match(data.error, pattern);
    }
    const wrongMethod = await fetch(url + '/api/anim/build');
    assert.equal(wrongMethod.status, 405);
    const wrongGet = await fetch(url + '/api/anim/sources', { method: 'POST' });
    assert.equal(wrongGet.status, 405);
    const badJson = await postJson(url + '/api/anim/build', '{oops');
    assert.equal(badJson.res.status, 400);
    assert.match(badJson.data.error, /not valid JSON/);
  });
});

test('CLI: anim.mjs builds an enemy sheet, preview and anim.json from an existing sheet', () => {
  const outDir = tempOut();
  try {
    const stdout = execFileSync(
      process.execPath,
      [path.join(TOOL_DIR, 'anim.mjs'), '--source', path.join(REPO_ROOT, 'public', 'assets', 'sprites', 'enemies-anim', 'moss_slime.png'), '--sheet', '4x4', '--kind', 'enemy', '--frames', '4', '--out', outDir, '--name', 'cli-slime', '--clip', 'attack', '--fps', '12'],
      { encoding: 'utf8' },
    );
    assert.match(stdout, /cli-slime \(enemy, 4 frames per row\)/);
    const dir = path.join(outDir, 'anim', 'cli-slime');
    for (const f of ['cli-slime-actions.png', 'cli-slime-battle.png', 'preview.gif', 'preview.apng', 'contact-sheet.png', 'anim.json']) {
      assert.ok(fs.existsSync(path.join(dir, f)), `CLI did not write ${f}`);
    }
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'anim.json'), 'utf8'));
    assert.equal(meta.preview.clip, 'attack');
    assert.equal(meta.preview.fps, 12);
    assert.equal(meta.palette.onlyPaletteColours.length, 0);
    const sheet = decodePng(fs.readFileSync(path.join(dir, 'cli-slime-actions.png')));
    assert.equal(sheet.width, 256);
    assert.equal(sheet.height, 256);
    // Bad input exits non-zero with a clear message.
    let failed = false;
    try {
      execFileSync(process.execPath, [path.join(TOOL_DIR, 'anim.mjs'), '--source', '/no/such/file.png', '--out', outDir], { encoding: 'utf8', stdio: 'pipe' });
    } catch (err) {
      failed = true;
      assert.match(String(err.stderr), /Cannot read source image/);
    }
    assert.ok(failed, 'missing source should exit non-zero');
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
