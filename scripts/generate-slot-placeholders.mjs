#!/usr/bin/env node
// Draws minimal flat placeholders for the empty art slots (battle background,
// item icons, command icons, battle UI frame). Every pixel is a palette colour.
// Navi replaces these files with finished art; no code change is needed.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { encodePng, hexToRgb } from './lib/png.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const palette = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/palette.json'), 'utf8'));
const PAL = Object.fromEntries(palette.colors.map((c) => [c.hex, c]));

function rgbOf(hex) {
  const { r, g, b } = hexToRgb(hex);
  return [r, g, b];
}

class Flat {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.px = new Uint8Array(w * h * 4);
  }
  set(x, y, hex, alpha = 255) {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    if (hex !== null && !PAL[hex]) throw new Error(`Not a palette colour: ${hex}`);
    const [r, g, b] = rgbOf(hex);
    const i = (y * this.w + x) * 4;
    this.px[i] = r;
    this.px[i + 1] = g;
    this.px[i + 2] = b;
    this.px[i + 3] = alpha;
  }
  rect(x, y, w, h, hex) {
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(xx, yy, hex);
  }
  frame(x, y, w, h, hex, t = 1) {
    this.rect(x, y, w, t, hex);
    this.rect(x, y + h - t, w, t, hex);
    this.rect(x, y, t, h, hex);
    this.rect(x + w - t, y, t, h, hex);
  }
  ellipse(cx, cy, rx, ry, hex) {
    for (let y = Math.floor(cy - ry); y <= Math.ceil(cy + ry); y++) {
      for (let x = Math.floor(cx - rx); x <= Math.ceil(cx + rx); x++) {
        const dx = (x + 0.5 - cx) / rx;
        const dy = (y + 0.5 - cy) / ry;
        if (dx * dx + dy * dy <= 1) this.set(x, y, hex);
      }
    }
  }
  diamond(cx, cy, r, hex) {
    for (let y = cy - r; y <= cy + r; y++) {
      for (let x = cx - r; x <= cx + r; x++) {
        if (Math.abs(x - cx) + Math.abs(y - cy) <= r) this.set(x, y, hex);
      }
    }
  }
  line(x0, y0, x1, y1, hex, t = 1) {
    const dx = Math.abs(x1 - x0);
    const dy = Math.abs(y1 - y0);
    const sx = x0 < x1 ? 1 : -1;
    const sy = y0 < y1 ? 1 : -1;
    let err = dx - dy;
    let x = x0;
    let y = y0;
    for (;;) {
      this.rect(x - Math.floor((t - 1) / 2), y - Math.floor((t - 1) / 2), t, t, hex);
      if (x === x1 && y === y1) break;
      const e2 = 2 * err;
      if (e2 > -dy) { err -= dy; x += sx; }
      if (e2 < dx) { err += dx; y += sy; }
    }
  }
  png() {
    return encodePng(this.w, this.h, this.px);
  }
}

const INK = '#0f1031';
const CREAM = '#f4cc98';
const WHITE = '#fdf6fa';
const STEEL = '#49546a';
const LILAC = '#9f96ac';
const DEEP = '#231d4b';

// Each icon cell: a flat 24x24 plate (ink border, colour fill) with one flat glyph.
function drawPlate(img, ox, oy, colour) {
  img.rect(ox + 3, oy + 3, 26, 26, INK);
  img.rect(ox + 4, oy + 4, 24, 24, colour);
}

const GLYPHS = {
  herb(c, ox, oy) {
    c.ellipse(ox + 16, oy + 13, 7, 4, '#4b6d2e');
    c.ellipse(ox + 16, oy + 15, 5, 3, '#787a4d');
    c.line(ox + 16, oy + 15, ox + 16, oy + 25, '#0f1031', 2);
    c.line(ox + 13, oy + 13, ox + 16, oy + 21, '#36572e', 1);
  },
  drop(c, ox, oy) {
    c.diamond(ox + 16, oy + 16, 7, '#509ae1');
    c.ellipse(ox + 16, oy + 16, 5, 5, '#509ae1');
    c.diamond(ox + 16, oy + 13, 4, '#b1bdde');
    c.rect(ox + 11, oy + 22, 10, 2, '#1d5977');
  },
  ember(c, ox, oy) {
    c.diamond(ox + 16, oy + 17, 8, '#c85b42');
    c.diamond(ox + 16, oy + 19, 5, '#ed9e6e');
    c.diamond(ox + 16, oy + 21, 2, '#f4cc98');
  },
  key(c, ox, oy) {
    c.frame(ox + 8, oy + 9, 10, 10, CREAM, 3);
    c.rect(ox + 18, oy + 13, 6, 3, CREAM);
    c.rect(ox + 21, oy + 16, 2, 3, CREAM);
    c.rect(ox + 17, oy + 16, 2, 2, CREAM);
    c.rect(ox + 16, oy + 9, 4, 3, '#7e442c');
  },
  blade(c, ox, oy, blade = '#b1bdde', hilt = '#a06733') {
    c.line(ox + 9, oy + 23, ox + 21, oy + 9, INK, 5);
    c.line(ox + 9, oy + 23, ox + 21, oy + 9, blade, 3);
    c.line(ox + 9, oy + 21, ox + 13, oy + 25, INK, 3);
    c.line(ox + 9, oy + 21, ox + 13, oy + 25, hilt, 2);
    c.rect(ox + 7, oy + 23, 3, 3, INK);
  },
  sunsteel(c, ox, oy) {
    GLYPHS.blade(c, ox, oy, '#f4cc98', '#6340bb');
  },
  rod(c, ox, oy) {
    c.line(ox + 8, oy + 24, ox + 22, oy + 10, INK, 3);
    c.line(ox + 8, oy + 24, ox + 22, oy + 10, CREAM, 1);
    c.ellipse(ox + 22, oy + 9, 4, 4, INK);
    c.ellipse(ox + 22, oy + 9, 3, 3, '#509ae1');
    c.line(ox + 10, oy + 22, ox + 12, oy + 20, '#a06733', 2);
  },
  maul(c, ox, oy) {
    c.line(ox + 9, oy + 24, ox + 18, oy + 14, INK, 3);
    c.line(ox + 9, oy + 24, ox + 18, oy + 14, '#7e442c', 1);
    c.rect(ox + 14, oy + 7, 11, 9, INK);
    c.rect(ox + 15, oy + 8, 9, 7, LILAC);
    c.rect(ox + 15, oy + 13, 9, 2, STEEL);
  },
  wand(c, ox, oy) {
    GLYPHS.rod(c, ox, oy);
    c.diamond(ox + 22, oy + 9, 1, '#fdf6fa');
  },
  fan(c, ox, oy) {
    c.ellipse(ox + 16, oy + 18, 9, 7, '#0f1031');
    for (let i = 0; i < 3; i++) c.ellipse(ox + 16, oy + 18, 8 - i * 2, 6 - i * 2, i === 1 ? '#b1bdde' : '#6f6e88');
    c.rect(ox + 9, oy + 22, 14, 2, '#0f1031');
    c.rect(ox + 14, oy + 16, 4, 4, '#0f1031');
  },
  tunic(c, ox, oy) {
    c.rect(ox + 11, oy + 8, 10, 6, INK);
    c.rect(ox + 7, oy + 11, 18, 12, INK);
    c.rect(ox + 12, oy + 9, 8, 4, '#b48468');
    c.rect(ox + 8, oy + 12, 16, 10, '#b48468');
    c.rect(ox + 15, oy + 12, 2, 10, '#7e442c');
  },
  cloak(c, ox, oy) {
    c.ellipse(ox + 16, oy + 10, 4, 4, INK);
    c.rect(ox + 9, oy + 10, 14, 15, INK);
    c.ellipse(ox + 16, oy + 10, 3, 3, '#6f6e88');
    c.rect(ox + 10, oy + 11, 12, 13, '#36572e');
    c.rect(ox + 15, oy + 11, 2, 13, '#203839');
  },
  mail(c, ox, oy) {
    c.rect(ox + 10, oy + 8, 12, 6, INK);
    c.rect(ox + 8, oy + 11, 16, 13, INK);
    c.rect(ox + 11, oy + 9, 10, 4, LILAC);
    c.rect(ox + 9, oy + 12, 14, 11, '#6f6e88');
    c.rect(ox + 11, oy + 14, 10, 2, STEEL);
    c.rect(ox + 11, oy + 18, 10, 2, STEEL);
  },
  koi(c, ox, oy) {
    c.ellipse(ox + 16, oy + 16, 9, 5, INK);
    c.ellipse(ox + 16, oy + 16, 8, 4, '#ed9e6e');
    c.ellipse(ox + 13, oy + 15, 2, 2, '#964342');
    c.rect(ox + 23, oy + 13, 3, 6, '#c85b42');
    c.rect(ox + 9, oy + 15, 2, 2, INK);
  },
  charm(c, ox, oy) {
    c.line(ox + 16, oy + 8, ox + 16, oy + 12, '#a06733', 1);
    c.diamond(ox + 16, oy + 18, 7, INK);
    c.diamond(ox + 16, oy + 18, 5, '#c85b42');
    c.diamond(ox + 16, oy + 18, 2, '#f4cc98');
  },
  bow(c, ox, oy) {
    // flat bow: curved stave, string and arrow
    c.rect(ox + 10, oy + 8, 3, 16, INK);
    c.rect(ox + 12, oy + 10, 2, 12, INK);
    c.rect(ox + 14, oy + 12, 2, 8, '#b1bdde');
    c.rect(ox + 16, oy + 14, 2, 4, '#b1bdde');
    c.line(ox + 10, oy + 8, ox + 10, oy + 23, CREAM, 1);
    c.rect(ox + 8, oy + 15, 14, 2, '#fdf6fa');
    c.diamond(ox + 23, oy + 16, 3, '#fdf6fa');
  },
  sword(c, ox, oy) { GLYPHS.blade(c, ox, oy); },
  spark(c, ox, oy) {
    c.diamond(ox + 16, oy + 16, 8, '#ea73f5');
    c.diamond(ox + 16, oy + 16, 5, '#b1bdde');
    c.diamond(ox + 16, oy + 16, 2, WHITE);
  },
  pouch(c, ox, oy) {
    c.rect(ox + 9, oy + 14, 14, 12, '#a06733');
    c.rect(ox + 11, oy + 11, 10, 5, '#7e442c');
    c.rect(ox + 11, oy + 18, 10, 2, '#f4cc98');
  },
  spirit(c, ox, oy) {
    c.diamond(ox + 16, oy + 16, 9, '#6340bb');
    c.diamond(ox + 16, oy + 16, 6, '#509ae1');
    c.ellipse(ox + 14, oy + 14, 2, 2, WHITE);
  },
  summon(c, ox, oy) {
    c.ellipse(ox + 16, oy + 16, 9, 9, '#633a7c');
    c.ellipse(ox + 16, oy + 16, 5, 5, '#231d4b');
    c.ellipse(ox + 16, oy + 16, 2, 2, '#ea73f5');
  },
  shield(c, ox, oy) {
    c.rect(ox + 9, oy + 8, 14, 10, '#6f6e88');
    c.diamond(ox + 16, oy + 22, 6, '#6f6e88');
    c.rect(ox + 15, oy + 9, 2, 16, '#49546a');
    c.rect(ox + 12, oy + 13, 8, 2, '#49546a');
  },
  flee(c, ox, oy) {
    c.rect(ox + 8, oy + 14, 14, 4, '#b1bdde');
    c.diamond(ox + 22, oy + 16, 5, '#b1bdde');
    c.rect(ox + 17, oy + 12, 3, 8, DEEP);
  },
};

function drawIconCell(sheet, index, ox, oy, plate, glyph) {
  drawPlate(sheet, ox, oy, plate);
  GLYPHS[glyph](sheet, ox, oy);
  // keep the plate border crisp again
  sheet.frame(ox + 3, oy + 3, 26, 26, INK, 1);
  void index;
}

export const ITEM_SLOTS = [
  ['herb', '#36572e', 'herb'],
  ['ether_drop', '#1d5977', 'drop'],
  ['revive_ember', '#964342', 'ember'],
  ['belfry_key', '#633a7c', 'key'],
  ['wanderers_blade', '#49546a', 'blade'],
  ['tide_rod', '#2d7686', 'rod'],
  ['stone_maul', '#6f6e88', 'maul'],
  ['ember_wand', '#934880', 'wand'],
  ['gale_fan', '#1d5977', 'fan'],
  ['sunsteel_blade', '#a06733', 'sunsteel'],
  ['cloth_tunic', '#b48468', 'tunic'],
  ['travel_cloak', '#203839', 'cloak'],
  ['bulwark_mail', '#49546a', 'mail'],
  ['lucky_koi', '#613749', 'koi'],
  ['ember_charm', '#7e442c', 'charm'],
  ['longbow', '#787a4d', 'bow'],
];

export const COMMAND_SLOTS = [
  ['attack', '#964342', 'sword'],
  ['ability', '#633a7c', 'spark'],
  ['item', '#a06733', 'pouch'],
  ['tool', '#787a4d', 'bow'],
  ['spirit', '#3c2d79', 'spirit'],
  ['summon', '#633a7c', 'summon'],
  ['defend', '#49546a', 'shield'],
  ['flee', '#313758', 'flee'],
];

function drawItemIcons() {
  const sheet = new Flat(256, 128);
  ITEM_SLOTS.forEach(([name, plate, glyph], i) => {
    drawIconCell(sheet, i, (i % 8) * 32, Math.floor(i / 8) * 32, plate, glyph);
    void name;
  });
  return sheet.png();
}

function drawCommandIcons() {
  const sheet = new Flat(256, 32);
  COMMAND_SLOTS.forEach(([name, plate, glyph], i) => {
    drawIconCell(sheet, i, i * 32, 0, plate, glyph);
    void name;
  });
  return sheet.png();
}

function drawBattleBackground() {
  const img = new Flat(480, 320);
  img.rect(0, 0, 480, 320, DEEP);
  // far wall blocks (flat)
  img.rect(0, 0, 480, 26, INK);
  for (let i = 0; i < 5; i++) {
    const x = 24 + i * 94;
    img.rect(x, 72, 60, 136, '#313758');
    img.ellipse(x + 30, 72, 30, 30, '#313758');
    img.rect(x + 12, 102, 36, 106, DEEP);
    img.ellipse(x + 30, 102, 18, 18, DEEP);
  }
  img.rect(0, 206, 480, 6, INK);
  // floor
  img.rect(0, 212, 480, 108, STEEL);
  img.rect(0, 212, 480, 12, '#6f6e88');
  // flat light pool
  img.ellipse(322, 262, 190, 34, '#6f6e88');
  img.ellipse(322, 258, 150, 22, '#9f96ac');
  // side pillars
  img.rect(0, 0, 18, 320, INK);
  img.rect(462, 0, 18, 320, INK);
  img.rect(18, 0, 6, 206, '#49546a');
  img.rect(456, 0, 6, 206, '#49546a');
  return img.png();
}

function drawBattleFrame() {
  const img = new Flat(480, 320);
  const t = 4;
  img.frame(0, 0, 480, 320, INK, t);
  img.frame(t, t, 480 - t * 2, 320 - t * 2, '#a06733', 2);
  img.frame(t + 2, t + 2, 480 - (t + 2) * 2, 320 - (t + 2) * 2, INK, 1);
  // inner corner brackets
  const c = 26;
  img.frame(t + 3, t + 3, c, c, '#6340bb', 3);
  img.frame(480 - t - 3 - c, t + 3, c, c, '#6340bb', 3);
  img.frame(t + 3, 320 - t - 3 - c, c, c, '#6340bb', 3);
  img.frame(480 - t - 3 - c, 320 - t - 3 - c, c, c, '#6340bb', 3);
  // corner gems
  for (const [x, y] of [[t + 3, t + 3], [480 - t - 3 - c, t + 3], [t + 3, 320 - t - 3 - c], [480 - t - 3 - c, 320 - t - 3 - c]]) {
    img.rect(x, y, 10, 10, INK);
    img.rect(x + 2, y + 2, 6, 6, '#f4cc98');
  }
  // top and bottom centre marks
  img.rect(232, 0, 16, 10, INK);
  img.rect(234, 2, 12, 6, '#f4cc98');
  img.rect(232, 310, 16, 10, INK);
  img.rect(234, 312, 12, 6, '#f4cc98');
  return img.png();
}

function write(rel, bytes) {
  const file = path.join(ROOT, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes);
  console.log(`wrote ${rel} (${bytes.length} bytes)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  write('public/assets/bg/battle.png', drawBattleBackground());
  write('public/assets/icons/items.png', drawItemIcons());
  write('public/assets/icons/commands.png', drawCommandIcons());
  write('public/assets/ui/battle-frame.png', drawBattleFrame());
}
