import { beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { encodePng, decodePng, hexToRgb } from '../../scripts/lib/png.mjs';
// @ts-ignore - shared plain-JS helpers used by the server and the CLI.
import { checkStyle, analysePixels, STYLE_THRESHOLDS } from '../../scripts/lib/style-check.mjs';

const ROOT = process.cwd();
const LIVE_ASSETS = path.join(ROOT, 'public', 'assets');
const LIVE_DATA = path.join(ROOT, 'data');
const LIVE_MANIFEST = JSON.parse(fs.readFileSync(path.join(LIVE_DATA, 'art-manifest.json'), 'utf8'));

const INK = '#0f1031';
const VIOLET = '#6340bb';
const WHITE = '#fdf6fa';
const DEEP = '#231d4b';
const AMBER = '#a06733';
const OFF = '#ff00ff';
const PIXEL = { [INK]: [15, 16, 49], [VIOLET]: [99, 64, 187], [WHITE]: [253, 246, 250], [DEEP]: [35, 29, 75], [AMBER]: [160, 103, 51], [OFF]: [255, 0, 255] } as Record<string, number[]>;

const PALETTE = {
  version: 1,
  name: 'Test palette',
  outline: INK,
  colors: [
    { hex: INK, name: 'Ink', role: 'Outline colour' },
    { hex: VIOLET, name: 'Violet', role: 'Magic' },
    { hex: WHITE, name: 'White', role: 'Highlight' },
    { hex: DEEP, name: 'Deep Indigo', role: 'Base shadow' },
    { hex: AMBER, name: 'Amber', role: 'Warm accent' },
  ],
};

type Painter = (img: Image) => void;

class Image {
  w: number;
  h: number;
  data: Uint8Array;
  constructor(w: number, h: number) {
    this.w = w;
    this.h = h;
    this.data = new Uint8Array(w * h * 4);
  }
  set(x: number, y: number, hex: string, alpha = 255): void {
    const tuple = PIXEL[hex] as number[] | undefined;
    const rgb: { r: number; g: number; b: number } = tuple
      ? { r: tuple[0], g: tuple[1], b: tuple[2] }
      : (hexToRgb(hex) as { r: number; g: number; b: number });
    const o = (y * this.w + x) * 4;
    this.data[o] = rgb.r;
    this.data[o + 1] = rgb.g;
    this.data[o + 2] = rgb.b;
    this.data[o + 3] = alpha;
  }
  fill(x0: number, y0: number, x1: number, y1: number, hex: string, alpha = 255): void {
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) this.set(x, y, hex, alpha);
  }
  png(): Buffer {
    return encodePng(this.w, this.h, this.data);
  }
}

function png(w: number, h: number, paint: Painter): Buffer {
  const img = new Image(w, h);
  paint(img);
  return img.png();
}

function def(kind: string, key: string, rel: string, frameWidth: number, frameHeight: number, extra: Record<string, unknown> = {}) {
  const columns = Number(extra.columns ?? 1);
  const rows = Number(extra.rows ?? 1);
  return {
    kind, key, path: `/assets/${rel}`, frameWidth, frameHeight,
    columns, rows, frameCount: Number(extra.frameCount ?? columns * rows),
    anchor: { x: 0, y: 0 }, ...extra,
  };
}

interface FixtureOptions {
  images: Record<string, Buffer>;
  assets: Record<string, any>;
  palette?: any;
}

function fixture(opts: FixtureOptions) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'emberfall-style-'));
  const dataDir = path.join(root, 'data');
  const assetsDir = path.join(root, 'public', 'assets');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(assetsDir, { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'palette.json'), JSON.stringify(opts.palette === undefined ? PALETTE : opts.palette));
  fs.writeFileSync(path.join(dataDir, 'art-manifest.json'), JSON.stringify({ version: 2, tileSize: 32, assets: opts.assets }));
  for (const [rel, buf] of Object.entries(opts.images)) {
    const file = path.join(assetsDir, ...rel.split('/'));
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, buf);
  }
  return { dataDir, assetsDir, cleanup: () => fs.rmSync(root, { recursive: true, force: true }) };
}

const flatBg = () => png(8, 8, (img) => img.fill(0, 0, 8, 8, VIOLET));
const cleanAssets = () => ({ 'bg.battle': def('bg', 'battle', 'bg/battle.png', 8, 8) });

function findImage(result: any, rel: string) {
  return result.images.find((i: any) => i.rel === rel);
}

describe('PNG encode / decode', () => {
  it('round-trips RGBA pixels', () => {
    const src = png(4, 3, (img) => {
      img.fill(0, 0, 4, 3, VIOLET);
      img.set(1, 1, INK);
      img.set(3, 2, OFF, 128);
    });
    const out = decodePng(src);
    expect(out.width).toBe(4);
    expect(out.height).toBe(3);
    expect(Array.from(out.data.subarray(0, 4))).toEqual([99, 64, 187, 255]);
    const o = (1 * 4 + 1) * 4;
    expect(Array.from(out.data.subarray(o, o + 4))).toEqual([15, 16, 49, 255]);
    const t = (2 * 4 + 3) * 4;
    expect(out.data[t + 3]).toBe(128);
  });
});

describe('style check rules', () => {
  it('passes a clean palette-only image with no errors and no warnings', () => {
    const fx = fixture({ images: { 'bg/battle.png': flatBg() }, assets: cleanAssets() });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(true);
      expect(res.errors).toEqual([]);
      expect(res.warnings).toEqual([]);
      const img = findImage(res, 'bg/battle.png');
      expect(img.kind).toBe('bg');
      expect(img.decodable).toBe(true);
      expect(img.offPalettePixels).toBe(0);
      expect(img.paletteSharePct).toBe(100);
      expect(img.uniqueColours).toBe(1);
      expect(img.smoothGradient).toBe(false);
      expect(img.mixedDensity).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('warns on off-palette colours without failing', () => {
    const buf = png(8, 8, (img) => {
      img.fill(0, 0, 8, 8, VIOLET);
      img.fill(0, 0, 2, 2, OFF);
    });
    const fx = fixture({ images: { 'bg/battle.png': buf }, assets: cleanAssets() });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(true);
      expect(res.errors).toEqual([]);
      const img = findImage(res, 'bg/battle.png');
      expect(img.offPalettePixels).toBe(4);
      expect(img.offPalettePct).toBe(6.3);
      expect(img.paletteSharePct).toBe(93.8);
      expect(img.topOffPalette[0]).toEqual({ hex: OFF, px: 4 });
      const warn = res.warnings.find((w: any) => w.code === 'off-palette');
      expect(warn.file).toBe('assets/bg/battle.png');
      expect(warn.message).toContain('4 off-palette pixels');
      expect(warn.message).toContain(OFF);
    } finally {
      fx.cleanup();
    }
  });

  it('fails on an image that is not referenced by the manifest', () => {
    const fx = fixture({
      images: { 'bg/battle.png': flatBg(), 'portraits/extra.png': flatBg() },
      assets: cleanAssets(),
    });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(false);
      expect(res.summary.images).toBe(2);
      expect(res.summary.tracked).toBe(1);
      const err = res.errors.find((e: any) => e.code === 'untracked');
      expect(err).toBeTruthy();
      expect(err.field).toBe('assets.portraits/extra.png');
      expect(err.message).toContain('not referenced by the art manifest');
      expect(err.message).toContain('public/assets/portraits/extra.png');
    } finally {
      fx.cleanup();
    }
  });

  it('fails on a wrong image size, a bad icon grid and a bad icon slot list', () => {
    const fx = fixture({
      images: {
        'bg/battle.png': flatBg(), // 8x8, manifest says 16x8
        'icons/items.png': png(16, 8, (img) => img.fill(0, 0, 16, 8, VIOLET)), // 4x2 of 4px cells = ok
      },
      assets: {
        'bg.battle': def('bg', 'battle', 'bg/battle.png', 16, 8),
        'icons.items': def('icons', 'items', 'icons/items.png', 4, 4, { columns: 4, rows: 2, frameCount: 8, slots: ['a', 'b', 'c', 'd', 'a'] }),
      },
    });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(false);
      const sizeErr = res.errors.find((e: any) => e.file === 'assets/bg/battle.png' && e.code === 'size');
      expect(sizeErr.message).toContain('Wrong size: 8x8');
      expect(sizeErr.message).toContain('16x8');
      expect(res.errors.some((e: any) => e.field === 'assets.icons.items.slots[4]' && /Duplicate/.test(e.message))).toBe(true);
      // a grid that does not match the manifest cell layout fails too
      const bad = fixture({
        images: { 'icons/items.png': png(16, 8, (img) => img.fill(0, 0, 16, 8, VIOLET)) },
        assets: { 'icons.items': def('icons', 'items', 'icons/items.png', 4, 4, { columns: 3, rows: 2, frameCount: 6, slots: ['a'] }) },
      });
      try {
        const badRes = checkStyle({ assetsDir: bad.assetsDir, dataDir: bad.dataDir });
        expect(badRes.ok).toBe(false);
        expect(badRes.errors.some((e: any) => e.code === 'size' && /12x8/.test(e.message))).toBe(true);
      } finally {
        bad.cleanup();
      }
    } finally {
      fx.cleanup();
    }
  });

  it('warns on smooth gradients and too many colours', () => {
    const buf = png(16, 16, (img) => {
      for (let y = 0; y < 16; y++) {
        for (let x = 0; x < 16; x++) {
          // 256 unique colours, each one a small step from its neighbour
          const r = 35 + x * 10;
          const g = 29 + y * 10;
          const b = 75 + ((x + y) % 16) * 9;
          img.set(x, y, '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join(''));
        }
      }
    });
    const fx = fixture({ images: { 'bg/battle.png': buf }, assets: { 'bg.battle': def('bg', 'battle', 'bg/battle.png', 16, 16) } });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(true);
      const img = findImage(res, 'bg/battle.png');
      expect(img.uniqueRatio).toBeGreaterThan(STYLE_THRESHOLDS.uniqueRatio);
      expect(img.smoothGradient).toBe(true);
      expect(res.warnings.some((w: any) => w.code === 'smooth-gradient')).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  it('warns when flat and painted blocks are mixed in one image', () => {
    const buf = png(16, 16, (img) => {
      img.fill(0, 0, 8, 16, VIOLET);
      let n = 0;
      for (let y = 0; y < 16; y++) {
        for (let x = 8; x < 16; x++) {
          const hex = '#' + [n * 2, 255 - n, (n * 3) % 256].map((v) => Math.max(0, Math.min(255, v)).toString(16).padStart(2, '0')).join('');
          img.set(x, y, hex);
          n++;
        }
      }
    });
    const fx = fixture({ images: { 'bg/battle.png': buf }, assets: { 'bg.battle': def('bg', 'battle', 'bg/battle.png', 16, 16) } });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      const img = findImage(res, 'bg/battle.png');
      expect(img.mixedDensity).toBe(true);
      expect(img.flatBlockPct).toBe(50);
      expect(img.paintedBlockPct).toBe(50);
      expect(res.warnings.some((w: any) => w.code === 'mixed-density')).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  it('reports the outline colour, accepts dark palette shades and warns only on off-palette outlines', () => {
    const outlined = (edge: string) =>
      png(8, 16, (img) => {
        // transparent border, 1px outline, flat fill
        img.fill(1, 1, 7, 15, edge);
        img.fill(2, 2, 6, 14, VIOLET);
      });
    const fx = fixture({
      images: {
        'bg/battle.png': flatBg(),
        'portraits/good.png': outlined(INK),
        'portraits/shade.png': outlined(DEEP),
        'portraits/bad.png': outlined(OFF),
      },
      assets: {
        'bg.battle': def('bg', 'battle', 'bg/battle.png', 8, 8),
        'portrait.good': def('portrait', 'good', 'portraits/good.png', 8, 16),
        'portrait.shade': def('portrait', 'shade', 'portraits/shade.png', 8, 16),
        'portrait.bad': def('portrait', 'bad', 'portraits/bad.png', 8, 16),
      },
    });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(true);
      const good = findImage(res, 'portraits/good.png');
      expect(good.outlineHex).toBe(INK);
      expect(good.darkEdgeShare).toBe(100);
      expect(good.outlineMatches).toBe(true);
      expect(good.outlineInPalette).toBe(true);
      // Navi's final pack outlines some sheets with dark palette shades (Deep Indigo, Dark Bark).
      const shade = findImage(res, 'portraits/shade.png');
      expect(shade.outlineHex).toBe(DEEP);
      expect(shade.outlineMatches).toBe(false);
      expect(shade.outlineInPalette).toBe(true);
      expect(shade.offPalettePixels).toBe(0);
      const bad = findImage(res, 'portraits/bad.png');
      expect(bad.outlineHex).toBe(OFF);
      expect(bad.outlineInPalette).toBe(false);
      const warn = res.warnings.find((w: any) => w.code === 'outline');
      expect(warn.file).toBe('assets/portraits/bad.png');
      expect(warn.message).toContain(OFF);
      expect(warn.message).toContain(INK);
      expect(res.warnings.some((w: any) => w.code === 'outline' && w.file === 'assets/portraits/shade.png')).toBe(false);
    } finally {
      fx.cleanup();
    }
  });

  it('warns on soft semi-transparent edges', () => {
    const buf = png(8, 8, (img) => {
      img.fill(0, 0, 8, 8, VIOLET);
      img.fill(0, 0, 2, 2, VIOLET, 128);
    });
    const fx = fixture({ images: { 'bg/battle.png': buf }, assets: cleanAssets() });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      const img = findImage(res, 'bg/battle.png');
      expect(img.partialAlphaPixels).toBe(4);
      expect(img.semiAlphaPct).toBe(6.25);
      expect(res.warnings.some((w: any) => w.code === 'soft-edges')).toBe(true);
    } finally {
      fx.cleanup();
    }
  });

  it('fails when the palette is missing or invalid', () => {
    const missing = fixture({ images: { 'bg/battle.png': flatBg() }, assets: cleanAssets(), palette: null });
    try {
      const res = checkStyle({ assetsDir: missing.assetsDir, dataDir: missing.dataDir });
      expect(res.ok).toBe(false);
      expect(res.errors.some((e: any) => e.file === 'palette.json' && /missing/.test(e.message))).toBe(true);
    } finally {
      missing.cleanup();
    }
    const bad = fixture({
      images: { 'bg/battle.png': flatBg() },
      assets: cleanAssets(),
      palette: { outline: '#123456', colors: [{ hex: INK, name: 'Ink', role: 'outline' }, { hex: INK, name: 'Dup', role: 'duplicate' }, { hex: 'zzz', name: 'Bad', role: 'bad hex' }] },
    });
    try {
      const res = checkStyle({ assetsDir: bad.assetsDir, dataDir: bad.dataDir });
      expect(res.ok).toBe(false);
      expect(res.errors.every((e: any) => e.file === 'palette.json')).toBe(true);
      expect(res.errors.some((e: any) => e.field === 'outline')).toBe(true);
      expect(res.errors.some((e: any) => /Duplicate/.test(e.message))).toBe(true);
      expect(res.errors.some((e: any) => /Hex colour must look like/.test(e.message))).toBe(true);
    } finally {
      bad.cleanup();
    }
  });

  it('analysePixels flags mixed density only when flat and painted blocks meet the threshold', () => {
    // 8x8 flat image: too few blocks to call mixed.
    const data = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < 64; i++) data.set([99, 64, 187, 255], i * 4);
    const res = analysePixels({ width: 8, height: 8, data }, { paletteSet: new Set([VIOLET]) });
    expect(res.blocks).toBe(1);
    expect(res.mixedDensity).toBe(false);
  });
});

describe('style check 32bit mode', () => {
  // A textured 32-bit image: many smooth colours, a dark outer edge that is not the palette ink,
  // and textured shading inside. Strict pixel mode warns on it; 32bit mode allows it.
  const richBg = () => png(32, 32, (img) => {
    for (let y = 1; y < 31; y++) for (let x = 1; x < 31; x++) {
      const edge = x === 1 || y === 1 || x === 30 || y === 30;
      const hex = edge ? '#000000' : '#' + [30 + x * 5, 40 + y * 5, 80 + ((x + y) % 40)].map((v) => v.toString(16).padStart(2, '0')).join('');
      img.set(x, y, hex);
    }
  });

  it('strict pixel mode still warns about smooth shading, off-palette colours and the outline', () => {
    const fx = fixture({ images: { 'bg/battle.png': richBg() }, assets: { 'bg.battle': def('bg', 'battle', 'bg/battle.png', 32, 32) } });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(true);
      expect(res.mode).toBe('pixel');
      const codes = res.warnings.map((w: any) => w.code);
      expect(codes).toEqual(expect.arrayContaining(['off-palette', 'smooth-gradient', 'outline']));
    } finally {
      fx.cleanup();
    }
  });

  it('32bit mode allows more colours, textured shading and no palette outline', () => {
    const fx = fixture({ images: { 'bg/battle.png': richBg() }, assets: { 'bg.battle': def('bg', 'battle', 'bg/battle.png', 32, 32) } });
    try {
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir, mode: '32bit' });
      expect(res.ok).toBe(true);
      expect(res.mode).toBe('32bit');
      expect(res.errors).toEqual([]);
      expect(res.warnings).toEqual([]);
      const img = findImage(res, 'bg/battle.png');
      expect(img.findings).toEqual([]);
      expect(img.smoothGradient).toBe(false);
      expect(img.offPalettePixels).toBe(0);
    } finally {
      fx.cleanup();
    }
  });

  it('32bit mode can be enabled by art-manifest styleMode and still fails structural errors', () => {
    const fx = fixture({ images: { 'bg/battle.png': richBg() }, assets: { 'bg.battle': def('bg', 'battle', 'bg/battle.png', 32, 32) } });
    try {
      const manifest = JSON.parse(fs.readFileSync(path.join(fx.dataDir, 'art-manifest.json'), 'utf8'));
      manifest.styleMode = '32bit';
      fs.writeFileSync(path.join(fx.dataDir, 'art-manifest.json'), JSON.stringify(manifest));
      const res = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir });
      expect(res.ok).toBe(true);
      expect(res.mode).toBe('32bit');
      expect(res.warnings).toEqual([]);
      // Explicit pixel mode still overrides the manifest setting.
      expect(checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir, mode: 'pixel' }).warnings.length).toBeGreaterThan(0);
      // A wrong image size is still an error in 32bit mode.
      const bad = structuredClone(manifest);
      bad.assets['bg.battle'].frameWidth = 32;
      bad.assets['bg.battle'].frameHeight = 16;
      const fail = checkStyle({ assetsDir: fx.assetsDir, dataDir: fx.dataDir, artManifest: bad, mode: '32bit' });
      expect(fail.ok).toBe(false);
      expect(fail.errors.some((e: any) => e.code === 'size')).toBe(true);
    } finally {
      fx.cleanup();
    }
  });
});

describe('style check on the live project', () => {
  let live: any;
  beforeAll(() => {
    live = checkStyle({ assetsDir: LIVE_ASSETS, dataDir: LIVE_DATA });
  });

  it('passes with 0 errors, 0 warnings, 155 tracked images and the 32-colour palette', () => {
    const res = live;
    expect(res.errors).toEqual([]);
    expect(res.warnings).toEqual([]);
    expect(res.ok).toBe(true);
    expect(res.palette).toMatchObject({ colours: 32, outline: '#0f1031', valid: true });
    expect(res.mode).toBe('pixel');
    expect(res.summary).toMatchObject({ images: 155, pngs: 155, tracked: 155, errors: 0, warnings: 0, paletteColours: 32 });
    expect(res.summary.imagesWithMixedDensity).toBe(0);
    // Navi's final unified pack: every PNG uses only her 32 colours with hard edges.
    expect(res.summary.imagesWithOffPalette).toBe(0);
    expect(res.summary.imagesWithSmoothGradient).toBe(0);
    expect(res.summary.imagesWithSoftEdges).toBe(0);
  });

  it('every Sprite Animator sheet uses only palette colours and has no style findings', () => {
    const res = live;
    const rels = [
      'sprites/rin8.png', 'sprites/mira8.png', 'sprites/tobin8.png', 'sprites/sable8.png',
      'sprites/elder_npc.png', 'sprites/shopkeep_npc.png', 'sprites/innkeep_npc.png',
      'sprites/hesper_npc.png', 'sprites/orrin_npc.png', 'sprites/maud_npc.png', 'sprites/fen_npc.png',
      'sprites/enemies-anim/moss_slime6-actions.png', 'sprites/enemies-anim/moss_slime6-battle.png',
      'sprites/enemies-anim/gloom_bat6-actions.png', 'sprites/enemies-anim/hollow_bellringer6-actions.png',
    ];
    const bogeyDir = path.join(LIVE_ASSETS, 'sprites', 'enemies-bogey-anim');
    for (const f of fs.readdirSync(bogeyDir)) if (f.endsWith('.png')) rels.push(`sprites/enemies-bogey-anim/${f}`);
    expect(rels.length).toBe(111);
    for (const rel of rels) {
      const img = findImage(res, rel);
      expect(img, rel).toBeTruthy();
      expect(img.offPalettePixels, rel).toBe(0);
      expect(img.findings, rel).toEqual([]);
    }
  });

  it('the four new slot images use only palette colours and match their grid', () => {
    const res = live;
    for (const rel of ['bg/battle.png', 'icons/items.png', 'icons/commands.png', 'ui/battle-frame.png']) {
      const img = findImage(res, rel);
      expect(img, rel).toBeTruthy();
      expect(img.offPalettePixels, rel).toBe(0);
      expect(img.decodable).toBe(true);
      expect(img.findings).toEqual([]);
    }
    expect(findImage(res, 'bg/battle.png')).toMatchObject({ width: 480, height: 320, kind: 'bg' });
    expect(findImage(res, 'icons/items.png')).toMatchObject({ width: 256, height: 128, kind: 'icons' });
    expect(findImage(res, 'icons/commands.png')).toMatchObject({ width: 256, height: 32, kind: 'icons' });
    expect(findImage(res, 'ui/battle-frame.png')).toMatchObject({ width: 480, height: 320, kind: 'ui', outlineHex: INK });
  });

  it('fails when the live manifest grid does not match the files on disk', () => {
    const broken = JSON.parse(JSON.stringify(LIVE_MANIFEST));
    broken.assets['icons.items'].columns = 7;
    broken.assets['icons.items'].rows = 4;
    broken.assets['icons.items'].frameCount = 28;
    const res = checkStyle({ assetsDir: LIVE_ASSETS, dataDir: LIVE_DATA, artManifest: broken });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: any) => e.file === 'assets/icons/items.png' && e.code === 'size')).toBe(true);
    expect(res.errors.some((e: any) => e.file === 'assets/icons/items.png' && /Wrong size/.test(e.message))).toBe(true);
  }, 20000);

  it('fails when a live manifest image is removed (unregistered file)', () => {
    const broken = JSON.parse(JSON.stringify(LIVE_MANIFEST));
    delete broken.assets['bg.battle'];
    const res = checkStyle({ assetsDir: LIVE_ASSETS, dataDir: LIVE_DATA, artManifest: broken });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e: any) => e.code === 'untracked' && e.field === 'assets.bg/battle.png')).toBe(true);
  }, 20000);
});
