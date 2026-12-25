import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startStudio } from '../studio.mjs';
import { encodePng } from '../lib/png.mjs';

/** Start a studio server on an ephemeral port with a temp output folder and env file. */
async function withStudio(options, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sprite-studio-test-'));
  const outDir = path.join(dir, 'out');
  const envFile = path.join(dir, '.env');
  fs.writeFileSync(envFile, '');
  const savedAccount = process.env.CF_ACCOUNT_ID;
  const savedToken = process.env.CF_API_TOKEN;
  delete process.env.CF_ACCOUNT_ID;
  delete process.env.CF_API_TOKEN;
  const studio = await startStudio({ port: 0, quiet: true, outDir, envFile, ...options });
  try {
    await fn({ url: studio.url, outDir, envFile, dir });
  } finally {
    await studio.close();
    if (savedAccount === undefined) delete process.env.CF_ACCOUNT_ID; else process.env.CF_ACCOUNT_ID = savedAccount;
    if (savedToken === undefined) delete process.env.CF_API_TOKEN; else process.env.CF_API_TOKEN = savedToken;
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

async function postJson(url, body) {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  let data = null;
  try { data = await res.json(); } catch { data = null; }
  return { res, data };
}

/** A 64x64 generated PNG: pale background with a 32x32 green square in the middle. */
function samplePng() {
  const width = 64, height = 64;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const o = (y * width + x) * 4;
      const inside = x >= 16 && x < 48 && y >= 16 && y < 48;
      data[o] = inside ? 75 : 240;
      data[o + 1] = inside ? 109 : 240;
      data[o + 2] = inside ? 46 : 240;
      data[o + 3] = 255;
    }
  }
  return encodePng(width, height, data);
}

test('GET / serves the Sprite Studio page', async () => {
  await withStudio({}, async ({ url }) => {
    const res = await fetch(url + '/');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /text\/html/);
    const html = await res.text();
    assert.match(html, /Sprite Studio/);
    assert.match(html, /id="prompt"/);
    assert.match(html, /id="batch"/);
    assert.match(html, /id="dryRunBtn"/);
    assert.match(html, /id="generateBtn"/);
    assert.match(html, /id="openFolderBtn"/);
  });
});

test('GET /icon.png serves the PNG icon', async () => {
  await withStudio({}, async ({ url }) => {
    const res = await fetch(url + '/icon.png');
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /image\/png/);
    const buf = Buffer.from(await res.arrayBuffer());
    assert.equal(buf.readUInt32BE(0), 0x89504e47);
    assert.ok(buf.length > 1000);
  });
});

test('GET /api/status lists models and reports missing credentials', async () => {
  await withStudio({}, async ({ url, envFile }) => {
    const res = await fetch(url + '/api/status');
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.equal(data.ok, true);
    assert.equal(data.hasCredentials, false);
    assert.deepEqual(data.missing, ['CF_ACCOUNT_ID', 'CF_API_TOKEN']);
    assert.equal(data.envFile, envFile);
    const ids = data.models.map((m) => m.id);
    assert.ok(ids.includes('@cf/black-forest-labs/flux-1-schnell'));
    assert.ok(ids.includes('@cf/leonardo/lucid-origin'));
    assert.ok(ids.includes('@cf/leonardo/phoenix-1.0'));
    assert.equal(data.defaults.model, '@cf/black-forest-labs/flux-1-schnell');
    assert.deepEqual(data.kinds, ['monster', 'item', 'portrait', 'tile', 'character']);
  });
});

test('POST /api/generate dry-run needs no token, plans the request and writes no files', async () => {
  let fetched = false;
  const fetchImpl = async () => { fetched = true; throw new Error('must not be called in dry-run'); };
  await withStudio({ fetchImpl }, async ({ url, outDir }) => {
    const { res, data } = await postJson(url + '/api/generate', {
      prompt: 'a moss slime',
      kind: 'monster',
      model: '@cf/black-forest-labs/flux-1-schnell',
      steps: 4,
      pixel: 64,
      palette: true,
      cutout: true,
      sheet: { cols: 4, rows: 4 },
      dryRun: true,
    });
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.dryRun, true);
    assert.equal(data.entries.length, 1);
    assert.equal(data.entries[0].name, 'sprite');
    assert.match(data.entries[0].prompt, /^top-down 16-bit snes-style JRPG pixel art/);
    assert.ok(data.entries[0].prompt.endsWith('a moss slime'));
    assert.deepEqual(data.entries[0].payload, { prompt: data.entries[0].prompt, steps: 4 });
    assert.equal(data.cleanup.pixel, 64);
    assert.equal(data.cleanup.palette, true);
    assert.equal(data.cleanup.cutout, 32);
    assert.deepEqual(data.cleanup.sheet, { cols: 4, rows: 4 });
    assert.equal(data.entries[0].outPath, path.join(outDir, 'sprite.png'));
    assert.equal(fetched, false);
    assert.equal(fs.existsSync(outDir), false);
  });
});

test('POST /api/generate dry-run maps batch lines to names and builds phoenix payload', async () => {
  await withStudio({}, async ({ url, outDir }) => {
    const { res, data } = await postJson(url + '/api/generate', {
      batch: ['a moss slime', 'a gloom bat with violet wings'],
      model: '@cf/leonardo/phoenix-1.0',
      steps: 25,
      dryRun: true,
    });
    assert.equal(res.status, 200);
    assert.equal(data.entries.length, 2);
    assert.equal(data.entries[0].name, '01-a-moss-slime');
    assert.equal(data.entries[1].name, '02-a-gloom-bat-with');
    assert.deepEqual(data.entries[0].payload, { prompt: 'a moss slime', num_steps: 25 });
    assert.equal(data.contactSheet, path.join(outDir, 'contact-sheet.png'));
  });
});

test('POST /api/generate returns clear errors for bad input', async () => {
  await withStudio({}, async ({ url }) => {
    const cases = [
      [{ prompt: '' }, /Enter a prompt/],
      [{}, /Enter a prompt/],
      [{ prompt: 'x', batch: ['y'] }, /not both/],
      [{ batch: [] }, /at least one prompt/],
      [{ prompt: 'x', kind: 'dragon' }, /Unknown kind/],
      [{ prompt: 'x', model: '@cf/nope/model' }, /Unknown model/],
      [{ prompt: 'x', steps: 9 }, /Steps for flux-1-schnell/],
      [{ prompt: 'x', steps: 0 }, /Steps must be/],
      [{ prompt: 'x', pixel: 99999 }, /Pixel size/],
      [{ prompt: 'x', sheet: 'four' }, /Sheet grid/],
      [{ prompt: 'x', sheet: { cols: 0, rows: 4 } }, /Sheet columns/],
      [{ batch: ['ok', '   '] }, /Batch line 2/],
    ];
    for (const [body, pattern] of cases) {
      const { res, data } = await postJson(url + '/api/generate', body);
      assert.equal(res.status, 400, `expected 400 for ${JSON.stringify(body)}, got ${res.status}`);
      assert.equal(data.ok, false);
      assert.match(data.error, pattern);
    }
    const badJson = await postJson(url + '/api/generate', '{not json');
    assert.equal(badJson.res.status, 400);
    assert.match(badJson.data.error, /not valid JSON/);
  });
});

test('POST /api/generate with real run and missing credentials fails before any network call', async () => {
  let fetched = false;
  const fetchImpl = async () => { fetched = true; throw new Error('must not be called without credentials'); };
  await withStudio({ fetchImpl }, async ({ url }) => {
    const { res, data } = await postJson(url + '/api/generate', { prompt: 'a moss slime' });
    assert.equal(res.status, 400);
    assert.equal(data.ok, false);
    assert.deepEqual(data.missing, ['CF_ACCOUNT_ID', 'CF_API_TOKEN']);
    assert.match(data.error, /Missing CF_ACCOUNT_ID and CF_API_TOKEN/);
    assert.equal(fetched, false);
  });
});

test('unknown routes and wrong methods return 404 / 405', async () => {
  await withStudio({}, async ({ url }) => {
    const missing = await fetch(url + '/nope');
    assert.equal(missing.status, 404);
    const missData = await missing.json();
    assert.equal(missData.ok, false);
    assert.match(missData.error, /Not found/);

    const wrongMethod = await fetch(url + '/api/generate');
    assert.equal(wrongMethod.status, 405);
    const wrongData = await wrongMethod.json();
    assert.match(wrongData.error, /Use POST/);
  });
});

test('GET /out blocks path traversal and serves only PNG/JSON files inside the output folder', async () => {
  await withStudio({}, async ({ url, outDir }) => {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(path.join(outDir, 'ok.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]));
    fs.writeFileSync(path.join(outDir, 'note.txt'), 'not served');
    const ok = await fetch(url + '/out/ok.png');
    assert.equal(ok.status, 200);
    assert.match(ok.headers.get('content-type'), /image\/png/);
    const txt = await fetch(url + '/out/note.txt');
    assert.equal(txt.status, 404);
    const traversal = await fetch(url + '/out/..%2f..%2fpackage.json');
    assert.equal(traversal.status, 404);
    const missing = await fetch(url + '/out/missing.png');
    assert.equal(missing.status, 404);
  });
});

test('mocked generate saves PNG, frames and sheet.json, and a batch writes contact-sheet.png', async () => {
  const png = samplePng();
  const calls = [];
  const fetchImpl = async (apiUrl, options) => {
    calls.push({ apiUrl, body: JSON.parse(options.body), auth: options.headers.Authorization });
    return new Response(png, { status: 200, headers: { 'Content-Type': 'image/png' } });
  };
  await withStudio({ fetchImpl }, async ({ url, outDir, envFile }) => {
    fs.writeFileSync(envFile, 'CF_ACCOUNT_ID=test-account\nCF_API_TOKEN=test-token\n');

    const status = await (await fetch(url + '/api/status')).json();
    assert.equal(status.hasCredentials, true);

    const single = await postJson(url + '/api/generate', {
      prompt: 'a moss slime',
      kind: 'monster',
      pixel: 64,
      palette: true,
      cutout: true,
      sheet: { cols: 4, rows: 4 },
    });
    assert.equal(single.res.status, 200, JSON.stringify(single.data));
    assert.equal(single.data.ok, true);
    assert.equal(single.data.dryRun, false);
    assert.equal(single.data.images.length, 1);
    assert.equal(single.data.images[0].name, 'sprite');
    assert.equal(single.data.images[0].width, 64);
    assert.equal(single.data.images[0].height, 64);
    assert.equal(single.data.images[0].frameCount, 16);
    assert.equal(single.data.contactSheet, null);
    assert.equal(calls.length, 1);
    assert.equal(calls[0].apiUrl, 'https://api.cloudflare.com/client/v4/accounts/test-account/ai/run/@cf/black-forest-labs/flux-1-schnell');
    assert.equal(calls[0].auth, 'Bearer test-token');
    assert.match(calls[0].body.prompt, /Enemy sprite/);

    assert.ok(fs.existsSync(path.join(outDir, 'sprite.png')));
    assert.ok(fs.existsSync(path.join(outDir, 'sprite-frames', 'frame-00.png')));
    assert.ok(fs.existsSync(path.join(outDir, 'sprite-frames', 'frame-15.png')));
    const sheetJson = JSON.parse(fs.readFileSync(path.join(outDir, 'sprite-frames', 'sheet.json'), 'utf8'));
    assert.equal(sheetJson.count, 16);
    assert.equal(sheetJson.cellWidth, 16);
    assert.equal(sheetJson.cellHeight, 16);

    const pngRes = await fetch(url + single.data.images[0].png);
    assert.equal(pngRes.status, 200);
    assert.match(pngRes.headers.get('content-type'), /image\/png/);

    // The cleaned output has a transparent corner (cutout) and uses only palette colours.
    const { decodeImage } = await import('../lib/image.mjs');
    const decoded = decodeImage(Buffer.from(await (await fetch(url + '/out/sprite.png')).arrayBuffer()));
    assert.equal(decoded.width, 64);
    assert.equal(decoded.height, 64);
    assert.equal(decoded.data[3], 0);

    const batch = await postJson(url + '/api/generate', {
      batch: ['a moss slime', 'a gloom bat'],
      pixel: 32,
      cutout: true,
    });
    assert.equal(batch.res.status, 200, JSON.stringify(batch.data));
    assert.equal(batch.data.images.length, 2);
    assert.equal(batch.data.images[0].name, '01-a-moss-slime');
    assert.equal(batch.data.images[1].name, '02-a-gloom-bat');
    assert.ok(batch.data.contactSheet);
    assert.ok(fs.existsSync(path.join(outDir, 'contact-sheet.png')));
    const contact = await fetch(url + batch.data.contactSheet.url);
    assert.equal(contact.status, 200);
    assert.match(contact.headers.get('content-type'), /image\/png/);
  });
});

test('POST /api/open-folder calls the opener with the output folder', async () => {
  const opened = [];
  const openFolder = async (dir) => { opened.push(dir); };
  await withStudio({ openFolder }, async ({ url, outDir }) => {
    const { res, data } = await postJson(url + '/api/open-folder', {});
    assert.equal(res.status, 200);
    assert.equal(data.ok, true);
    assert.equal(data.path, outDir);
    assert.deepEqual(opened, [outDir]);
  });
});

test('POST /api/generate reports a Cloudflare error with the response body', async () => {
  const cloudflareBody = JSON.stringify({ success: false, errors: [{ code: 3036, message: 'Account is not authorized' }] });
  const fetchImpl = async () => new Response(cloudflareBody, { status: 401, headers: { 'Content-Type': 'application/json' } });
  await withStudio({ fetchImpl }, async ({ url, envFile }) => {
    fs.writeFileSync(envFile, 'CF_ACCOUNT_ID=test-account\nCF_API_TOKEN=bad-token\n');
    const { res, data } = await postJson(url + '/api/generate', { prompt: 'a moss slime' });
    assert.equal(res.status, 502);
    assert.equal(data.ok, false);
    assert.match(data.error, /HTTP 401/);
    assert.match(data.error, /Account is not authorized/);
  });
});
