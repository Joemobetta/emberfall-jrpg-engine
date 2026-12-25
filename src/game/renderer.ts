/** Canvas renderer: tile maps, party sprites, map objects, lighting, and battle scenes. */
import type { BattleState } from '../engine/battle';
import type {
  Dir,
  GameDb,
  GameMap,
  GameState,
  Manifest,
  MapEntity,
  MapObject,
  SpriteDef,
} from '../engine/types';
import { getEffectiveEntities, getEffectiveObjects } from '../engine/maps';
import {
  characterAnimColumn,
  characterFrame,
  ENEMY_DEATH_FRAME_MS,
  enemyFrameRect,
  enemyHasPhaseClips,
  walkFrameColumn,
  type CharacterAnimState,
  type EnemyAnimOptions,
  type EnemyBattleAnimState,
} from '../engine/animation';
import { paletteAt, paletteOutline, paletteRgba } from '../engine/palette';
import type { DuelFighterView } from '../../shared/delve';

export interface DuelRenderScene {
  myKey: string;
  oppKey: string;
  my: DuelFighterView;
  opp: DuelFighterView;
  targetKey: string | null;
  attack: { key: string; start: number } | null;
  hit: { key: string; start: number } | null;
}

export const VIEW_W = 480;
export const VIEW_H = 320;
export const TILE = 32;

/**
 * 3/4 top-down object tiles. They are drawn in the Y-sorted pass, not flat with the ground,
 * so a delver north of a tree or wall is covered by its canopy/wall and a delver south of it
 * draws in front. Ground tiles (grass, paths, water, floors) stay flat.
 */
export const TALL_TILE_IDS = new Set([
  'tree', 'pine', 'bush', 'rock', 'fence', 'sign_post',
  'door_wood', 'wall_stone', 'wall_window', 'roof_red', 'roof_slate',
  'pillar', 'bell_pillar', 'brazier', 'statue', 'stump',
  'gate_iron', 'window_stained', 'torch_wall', 'dungeon_wall',
]);

export interface ActorVisual {
  id: string;
  spriteId: string;
  x: number; // fractional tile x
  y: number; // fractional tile y
  dir: Dir;
  frame: number;
}

export interface EntityVisualOverride {
  x: number;
  y: number;
  dir?: Dir;
  frame?: number;
}

export interface ArrowVisual {
  from: { x: number; y: number };
  to: { x: number; y: number };
  t: number; // 0..1
}

export interface MapRenderInput {
  db: GameDb;
  map: GameMap;
  state: GameState;
  actors: ActorVisual[];
  entityOverrides?: Record<string, EntityVisualOverride>;
  arrow?: ArrowVisual | null;
  camera: { x: number; y: number };
  time: number;
  /** NPC entity id whose talk columns should play (while its dialogue is open). */
  talkingEntityId?: string | null;
}

function loadImage(src: string): Promise<[string, HTMLImageElement | null]> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve([src, img]);
    img.onerror = () => {
      console.warn('[renderer] failed to load image', src);
      resolve([src, null]);
    };
    img.src = src;
  });
}

export class Renderer {
  readonly canvas: HTMLCanvasElement;
  readonly ctx: CanvasRenderingContext2D;
  manifest: Manifest | null = null;
  images = new Map<string, HTMLImageElement>();
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = VIEW_W;
    this.canvas.height = VIEW_H;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Canvas 2D is not available');
    this.ctx = ctx;
    this.ctx.imageSmoothingEnabled = false;
    this.lightCanvas = document.createElement('canvas');
    this.lightCanvas.width = VIEW_W;
    this.lightCanvas.height = VIEW_H;
    const lctx = this.lightCanvas.getContext('2d');
    if (!lctx) throw new Error('Canvas 2D is not available');
    this.lightCtx = lctx;
  }

  /** Load every image referenced by the manifest. Rendering waits for this once. */
  async preload(manifest: Manifest): Promise<void> {
    this.manifest = manifest;
    const urls = new Set<string>();
    for (const ts of Object.values(manifest.tilesets || {})) urls.add(ts.src);
    for (const bg of Object.values(manifest.backgrounds || {})) urls.add(bg.src);
    for (const s of Object.values(manifest.sprites || {})) urls.add(s.src);
    if (manifest.props?.src) urls.add(manifest.props.src);
    for (const ic of Object.values(manifest.icons || {})) urls.add(ic.src);
    for (const e of Object.values(manifest.enemies || {})) urls.add(e.src);
    for (const b of Object.values(manifest.buildings || {})) urls.add(b.src);
    for (const u of Object.values(manifest.ui || {})) urls.add(u);
    const loaded = await Promise.all([...urls].map(loadImage));
    for (const [src, img] of loaded) if (img) this.images.set(src, img);
  }

  image(src: string): HTMLImageElement | null {
    return this.images.get(src) || null;
  }

  /** True when the image file loaded; missing files fall back to flat palette placeholders. */
  hasImage(src: string | null | undefined): boolean {
    return Boolean(src && this.images.has(src));
  }

  /** Draw a prop, placing its anchor at the tile's bottom centre. */
  private drawProp(name: string, dx: number, dy: number): void {
    const m = this.manifest;
    if (!m?.props) return;
    const def = m.props.tiles?.[name];
    const img = this.image(def?.src || m.props.src);
    if (!img || !def) return;
    const size = m.props.size || 32;
    const cols = m.props.columns || 8;
    const fw = def.frameWidth || size;
    const fh = def.frameHeight || size;
    const sx = (def.col ?? def.index % cols) * fw;
    const sy = (def.row ?? Math.floor(def.index / cols)) * fh;
    const anchor = def.anchor || { x: 0.5, y: 1 };
    const destX = dx + 16 - anchor.x * fw;
    const destY = dy + TILE - anchor.y * fh;
    this.ctx.drawImage(img, sx, sy, fw, fh, Math.round(destX), Math.round(destY), fw, fh);
  }

  private drawCharacter(spriteId: string, dir: Dir, frame: number, px: number, py: number, alpha = 1): void {
    const m = this.manifest;
    const def: SpriteDef | undefined = m?.sprites?.[spriteId];
    if (!m || !def) return;
    const img = this.image(def.src);
    if (!img) return;
    const frameRect = characterFrame(def, dir, frame);
    const fw = frameRect.sw;
    const fh = frameRect.sh;
    const ctx = this.ctx;
    const anchor = def.anchor || { x: 0.5, y: 1 };
    const footX = px + 16;
    const footY = py + 30;
    const destX = footX - anchor.x * fw;
    const destY = footY - anchor.y * fh;
    ctx.save();
    ctx.globalAlpha = alpha;
    // ground shadow at the anchor point (palette ink)
    ctx.fillStyle = paletteRgba(m.palette, '#0f1031', 0.34);
    ctx.beginPath();
    ctx.ellipse(Math.round(footX), Math.round(footY), 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(img, frameRect.sx, frameRect.sy, frameRect.sw, frameRect.sh, Math.round(destX), Math.round(destY), fw, fh);
    ctx.restore();
  }

  private drawEnemySprite(
    spriteKey: string,
    cx: number,
    cy: number,
    time: number,
    alpha = 1,
    scaleMul = 1,
    attackStart: number | null = null,
    animOptions: EnemyAnimOptions = {},
  ): { w: number; h: number } {
    const m = this.manifest;
    const def = m?.enemies?.[spriteKey];
    if (!m || !def) return { w: 80, h: 80 };
    const img = this.image(def.src);
    if (!img) return { w: 80, h: 80 };
    const cell = def.cell || 64;
    const rect = enemyFrameRect(def, time, attackStart, animOptions);
    const size = cell * (def.scale ?? 1.5) * scaleMul;
    // Old sheets (idle + attack only) keep the exact old bob and pose.
    const bob = rect.phase === 'attack' ? 0 : rect.phase === 'idle' ? Math.sin(time / 520 + cx * 0.05) * 2.2 : 0;
    let ox = 0;
    if (enemyHasPhaseClips(def)) {
      if (rect.phase === 'move') ox = -6;
      else if (rect.phase === 'attack' && attackStart != null) {
        const p = Math.max(0, Math.min(1, (time - attackStart) / 300));
        ox = -Math.sin(p * Math.PI) * 14;
      } else if (rect.phase === 'hurt' && animOptions.hurtStartMs != null) {
        ox = Math.sin((time - animOptions.hurtStartMs) / 28) * 2.5;
      }
    }
    const drawX = cx + ox;
    const anchor = def.anchor || { x: 0.5, y: 0.5 };
    const footY = cy + (0.92 - anchor.y) * size;
    const ctx = this.ctx;
    // shadow under the sprite's anchor (palette ink)
    ctx.save();
    ctx.globalAlpha = 0.4 * alpha;
    ctx.fillStyle = paletteOutline(m.palette);
    ctx.beginPath();
    ctx.ellipse(drawX, footY, size * 0.32, size * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, Math.round(drawX - anchor.x * size), Math.round(cy + bob - anchor.y * size), size * (rect.sw / cell), size * (rect.sh / cell));
    ctx.restore();
    return { w: size * 0.74, h: size * 0.86 };
  }

  // -------------------------------------------------------------------------
  // Map rendering
  // -------------------------------------------------------------------------
  renderMap(input: MapRenderInput): void {
    const { db, map, state, actors, camera, time } = input;
    const ctx = this.ctx;
    const m = db.manifest;
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = paletteOutline(m.palette);
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    const camX = Math.round(camera.x);
    const camY = Math.round(camera.y);
    const ts = m.tilesets[map.tileset];
    const tileImg = ts ? this.image(ts.src) : null;
    const cols = ts?.columns || 8;
    const srcTile = ts?.frameWidth || TILE;
    interface TallTile { x: number; y: number; def: { index: number }; }
    const tallTiles: TallTile[] = [];
    const drawTile = (def: { index: number }, x: number, y: number) => {
      if (!tileImg) return;
      const sx = (def.index % cols) * srcTile;
      const sy = Math.floor(def.index / cols) * srcTile;
      ctx.drawImage(tileImg, sx, sy, srcTile, srcTile, x * TILE - camX, y * TILE - camY, TILE, TILE);
    };
    if (ts && tileImg) {
      const startCol = Math.max(0, Math.floor(camX / TILE));
      const endCol = Math.min(map.width - 1, Math.floor((camX + VIEW_W) / TILE));
      const startRow = Math.max(0, Math.floor(camY / TILE));
      const endRow = Math.min(map.height - 1, Math.floor((camY + VIEW_H) / TILE));
      for (const layerName of ['ground', 'detail', 'overlay'] as const) {
        const layer = map.layers[layerName];
        for (let y = startRow; y <= endRow; y++) {
          for (let x = startCol; x <= endCol; x++) {
            const id = layer[y * map.width + x];
            if (!id) continue;
            const def = ts.tiles[id];
            if (!def) continue;
            if (layerName !== 'ground' && TALL_TILE_IDS.has(id)) continue;
            drawTile(def, x, y);
          }
        }
      }
      // Tall 3/4 tiles are drawn in the Y-sorted pass below; scan a small margin so a tall
      // tile just above or beside the view still overlaps into it.
      const tallMarginX = 3;
      const tallMarginY = 3;
      for (const layerName of ['detail', 'overlay'] as const) {
        const layer = map.layers[layerName];
        for (let y = Math.max(0, startRow - tallMarginY); y <= Math.min(map.height - 1, endRow + 1); y++) {
          for (let x = Math.max(0, startCol - tallMarginX); x <= Math.min(map.width - 1, endCol + tallMarginX); x++) {
            const id = layer[y * map.width + x];
            if (!id || !TALL_TILE_IDS.has(id)) continue;
            const def = ts.tiles[id];
            if (def) tallTiles.push({ x, y, def });
          }
        }
      }
    }

    const objects = getEffectiveObjects(state, map);
    const entities = getEffectiveEntities(state, map);

    // Draw non-sorted flat props (floor switches) first.
    for (const obj of objects) {
      if (obj.kind === 'floor_switch' || obj.kind === 'pressure_plate') {
        const px = obj.x * TILE - camX;
        const py = obj.y * TILE - camY;
        this.drawProp(obj.kind === 'pressure_plate' ? (obj.active ? 'switch_on' : 'switch_off') : obj.active ? 'switch_on' : 'switch_off', px, py);
      }
    }

    interface Drawable {
      sortY: number;
      draw: () => void;
    }
    const drawables: Drawable[] = [];
    for (const t of tallTiles) {
      drawables.push({ sortY: t.y * TILE + 30, draw: () => drawTile(t.def, t.x, t.y) });
    }

    const addObject = (obj: MapObject) => {
      const px = obj.x * TILE - camX;
      const py = obj.y * TILE - camY;
      if (px < -TILE * 3 || py < -TILE * 4 || px > VIEW_W + TILE * 2 || py > VIEW_H + TILE * 3) return;
      let prop: string | null = null;
      switch (obj.kind) {
        case 'block': prop = 'block'; break;
        case 'gate': prop = obj.opened ? 'gate_open' : 'gate_closed'; break;
        case 'crystal_switch': prop = obj.active ? 'crystal_on' : 'crystal_off'; break;
        case 'torch': prop = obj.lit ? 'torch_on' : 'torch_off'; break;
        default: prop = null;
      }
      if (prop) drawables.push({ sortY: obj.y * TILE + 30, draw: () => this.drawProp(prop as string, px, py) });
    };

    const drawNpc = (ent: MapEntity, px: number, py: number) => {
      const ov = input.entityOverrides?.[ent.id];
      const dir: Dir = (ov?.dir as Dir) || (ent.facing as Dir) || 'down';
      const npcDef = ent.npcId ? db.npcs.find((n) => n.id === ent.npcId) : undefined;
      const spriteId = npcDef?.sprite || ent.sprite || 'shopkeep';
      let frame = ov?.frame ?? 0;
      if (ov?.frame === undefined) {
        // Optional idle/talk columns from the manifest; sheets without them stay on column 0.
        const animState: CharacterAnimState = input.talkingEntityId && input.talkingEntityId === ent.id ? 'talk' : 'idle';
        frame = characterAnimColumn(db.manifest.sprites?.[spriteId], time, animState);
      }
      this.drawCharacter(spriteId, dir, frame, px, py);
    };

    const addEntity = (ent: MapEntity) => {
      const ov = input.entityOverrides?.[ent.id];
      const ex = ov ? ov.x : ent.x;
      const ey = ov ? ov.y : ent.y;
      const px = ex * TILE - camX;
      const py = ey * TILE - camY;
      const cullW = ent.kind === 'building' ? TILE * 12 : TILE * 4;
      const cullH = ent.kind === 'building' ? TILE * 11 : TILE * 5;
      if (px < -cullW || py < -cullH || px > VIEW_W + cullW || py > VIEW_H + cullH) return;
      if (ent.kind === 'building') {
        const key = ent.building || ent.sprite;
        const b = key ? m.buildings?.[key] : undefined;
        const img = b ? this.image(b.src) : null;
        if (b && img) {
          const sc = b.scale || 1;
          const r = b.region;
          drawables.push({
            sortY: ey * TILE + 30,
            draw: () => {
              // Anchor the source door point on the bottom centre of the door tile.
              const left = ex * TILE + TILE / 2 - b.anchor.x * b.width * sc - camX;
              const top = (ey + 1) * TILE - b.anchor.y * b.height * sc - camY;
              ctx.imageSmoothingEnabled = false;
              ctx.drawImage(img, r.x, r.y, r.width, r.height, Math.round(left + r.x * sc), Math.round(top + r.y * sc), Math.round(r.width * sc), Math.round(r.height * sc));
            },
          });
        }
        return;
      }
      if (ent.kind === 'npc') {
        drawables.push({ sortY: ey * TILE + 30, draw: () => drawNpc(ent, px, py) });
        return;
      }
      if (ent.kind === 'chest') {
        const opened = Boolean(ent.opened);
        drawables.push({ sortY: ey * TILE + 31, draw: () => this.drawProp(opened ? 'chest_open' : 'chest_closed', px, py) });
        return;
      }
      if (ent.kind === 'savepoint') {
        drawables.push({
          sortY: ey * TILE + 30,
          draw: () => {
            const glow = 0.1 + 0.06 * Math.sin(time / 300);
            const g = ctx.createRadialGradient(px + 16, py + 16, 2, px + 16, py + 16, 26);
            g.addColorStop(0, paletteRgba(m.palette, '#3fb8af', 0.42 + glow));
            g.addColorStop(1, paletteRgba(m.palette, '#3fb8af', 0));
            ctx.fillStyle = g;
            ctx.fillRect(px - 14, py - 14, 60, 60);
            this.drawProp('save_on', px, py);
          },
        });
        return;
      }
      if (ent.kind === 'sign') {
        drawables.push({ sortY: ey * TILE + 31, draw: () => this.drawProp('sign', px, py) });
        return;
      }
      if (ent.kind === 'bag') {
        // Defeated delver's loot bag: palette-only pouch (no new art files).
        const opened = Boolean(ent.opened);
        drawables.push({
          sortY: ey * TILE + 30,
          draw: () => {
            ctx.save();
            ctx.fillStyle = paletteRgba(m.palette, '#0f1031', 0.34);
            ctx.beginPath();
            ctx.ellipse(px + 16, py + 28, 10, 4, 0, 0, Math.PI * 2);
            ctx.fill();
            if (!opened) {
              const pulse = 0.5 + 0.5 * Math.sin(time / 300);
              ctx.fillStyle = paletteAt(m.palette, '#9a743f');
              ctx.beginPath();
              ctx.ellipse(px + 16, py + 21, 8.5, 8.5, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = paletteAt(m.palette, '#0f1031');
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.ellipse(px + 16, py + 21, 8.5, 8.5, 0, 0, Math.PI * 2);
              ctx.stroke();
              // Drawstring tie and a small gold glint mark it as loot.
              ctx.fillStyle = paletteAt(m.palette, '#ffe08a');
              ctx.fillRect(px + 12, py + 12, 8, 3);
              ctx.globalAlpha = 0.45 + pulse * 0.45;
              ctx.fillRect(px + 18, py + 18, 3, 3);
            } else {
              ctx.globalAlpha = 0.72;
              ctx.fillStyle = paletteAt(m.palette, '#6b7280');
              ctx.beginPath();
              ctx.ellipse(px + 16, py + 25, 10, 4.5, 0, 0, Math.PI * 2);
              ctx.fill();
              ctx.strokeStyle = paletteAt(m.palette, '#0f1031');
              ctx.lineWidth = 1;
              ctx.beginPath();
              ctx.ellipse(px + 16, py + 25, 10, 4.5, 0, 0, Math.PI * 2);
              ctx.stroke();
              ctx.fillStyle = paletteAt(m.palette, '#ffe08a');
              ctx.fillRect(px + 13, py + 23, 6, 2);
            }
            ctx.restore();
          },
        });
        return;
      }
      if (ent.kind === 'portal') {
        // Online delve portal: existing crystal prop with a flat palette ring (no new art).
        drawables.push({
          sortY: ey * TILE + 30,
          draw: () => {
            const pulse = 0.5 + 0.5 * Math.sin(time / 360);
            ctx.save();
            ctx.globalAlpha = 0.22 + pulse * 0.14;
            ctx.fillStyle = paletteAt(m.palette, '#8a4a7f');
            ctx.beginPath();
            ctx.ellipse(px + 16, py + 21, 20, 9, 0, 0, Math.PI * 2);
            ctx.fill();
            ctx.globalAlpha = 0.55 + pulse * 0.25;
            ctx.strokeStyle = paletteAt(m.palette, '#3fb8af');
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.ellipse(px + 16, py + 23, 13 + pulse * 2, 5, 0, 0, Math.PI * 2);
            ctx.stroke();
            ctx.restore();
            this.drawProp('crystal_on', px, py);
            // Small palette chevron marks the portal as an entrance.
            ctx.save();
            ctx.fillStyle = paletteAt(m.palette, '#ffe08a');
            ctx.globalAlpha = 0.55 + pulse * 0.35;
            ctx.beginPath();
            ctx.moveTo(px + 16, py - 10 - pulse * 2);
            ctx.lineTo(px + 11, py - 3 - pulse * 2);
            ctx.lineTo(px + 21, py - 3 - pulse * 2);
            ctx.closePath();
            ctx.fill();
            ctx.restore();
          },
        });
        return;
      }
      if (ent.kind === 'trigger' && ent.marker) {
        if (ent.triggerFlag && state.flags[ent.triggerFlag]) return;
        const w = (ent.w || 1) * TILE;
        const h = (ent.h || 1) * TILE;
        const cx = ex * TILE - camX + w / 2;
        const cy = ey * TILE - camY + h / 2;
        drawables.push({
          sortY: ey * TILE + h,
          draw: () => {
            // Rune circle beneath the guardian.
            this.drawProp('boss_rune', cx - 22, cy - 4);
            const pulse = 0.5 + 0.5 * Math.sin(time / 430);
            ctx.save();
            ctx.globalAlpha = 0.22 + pulse * 0.14;
            const g = ctx.createRadialGradient(cx, cy, 4, cx, cy, 58);
            g.addColorStop(0, paletteAt(m.palette, '#8a4a7f'));
            g.addColorStop(1, paletteRgba(m.palette, '#8a4a7f', 0));
            ctx.fillStyle = g;
            ctx.fillRect(cx - 64, cy - 64, 128, 128);
            ctx.restore();
            this.drawEnemySprite(ent.marker, cx, cy - 8, time);
          },
        });
        return;
      }
    };

    for (const obj of objects) addObject(obj);
    for (const ent of entities) addEntity(ent);

    for (const actor of actors) {
      const px = actor.x * TILE - camX;
      const py = actor.y * TILE - camY;
      drawables.push({
        sortY: actor.y * TILE + 33,
        draw: () => this.drawCharacter(actor.spriteId, actor.dir, actor.frame, px, py),
      });
    }

    drawables.sort((a, b) => a.sortY - b.sortY);
    for (const d of drawables) d.draw();

    // Arrow projectile trail
    if (input.arrow) {
      const fx = input.arrow.from.x * TILE + 16 - camX;
      const fy = input.arrow.from.y * TILE + 16 - camY;
      const tx = input.arrow.to.x * TILE + 16 - camX;
      const ty = input.arrow.to.y * TILE + 16 - camY;
      const px = fx + (tx - fx) * input.arrow.t;
      const py = fy + (ty - fy) * input.arrow.t;
      ctx.save();
      ctx.strokeStyle = paletteRgba(m.palette, '#ffe08a', 0.75);
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(fx + (tx - fx) * Math.max(0, input.arrow.t - 0.18), fy + (ty - fy) * Math.max(0, input.arrow.t - 0.18));
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.fillStyle = paletteAt(m.palette, '#e8e8f0');
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    if (map.dark) this.drawLighting(input, objects, cxLight(actors[0], camX, camY));
  }

  private drawLighting(input: MapRenderInput, objects: MapObject[], playerLight: { x: number; y: number }): void {
    const { db, map, state, actors, camera, time } = input;
    const l = this.lightCtx;
    const alpha = Math.min(0.86, Math.max(0.42, (map.ambient ?? 0.5) + 0.12));
    l.globalCompositeOperation = 'source-over';
    l.clearRect(0, 0, VIEW_W, VIEW_H);
    l.fillStyle = paletteRgba(db.manifest.palette, '#0f1031', alpha);
    l.fillRect(0, 0, VIEW_W, VIEW_H);
    l.globalCompositeOperation = 'destination-out';

    const punchLight = (x: number, y: number, radius: number, strength = 1) => {
      const g = l.createRadialGradient(x, y, 0, x, y, radius);
      g.addColorStop(0, `rgba(0, 0, 0, ${strength})`);
      g.addColorStop(0.52, `rgba(0, 0, 0, ${strength * 0.9})`);
      g.addColorStop(0.82, `rgba(0, 0, 0, ${strength * 0.35})`);
      g.addColorStop(1, 'rgba(0, 0, 0, 0)');
      l.fillStyle = g;
      l.beginPath();
      l.arc(x, y, radius, 0, Math.PI * 2);
      l.fill();
    };

    const flicker = 1 + 0.03 * Math.sin(time / 110);
    // The leader's lantern-like presence keeps a generous circle around the party.
    punchLight(playerLight.x, playerLight.y, 138 * flicker, 0.98);
    punchLight(playerLight.x, playerLight.y, 70, 0.55);
    for (const actor of actors.slice(1)) {
      punchLight(actor.x * TILE + 16 - Math.round(camera.x), actor.y * TILE + 12 - Math.round(camera.y), 74, 0.6);
    }

    const warm: { x: number; y: number; r: number }[] = [];
    const cool: { x: number; y: number; r: number }[] = [];
    for (const obj of objects) {
      const px = obj.x * TILE + 16 - Math.round(camera.x);
      const py = obj.y * TILE + 14 - Math.round(camera.y);
      if (obj.kind === 'torch' && obj.lit) {
        punchLight(px, py, 92 * flicker, 0.95);
        warm.push({ x: px, y: py, r: 100 });
      } else if (obj.kind === 'crystal_switch' && obj.active) {
        punchLight(px, py, 70, 0.85);
        cool.push({ x: px, y: py, r: 76 });
      }
    }
    for (const ent of getEffectiveEntities(state, map)) {
      const px = ent.x * TILE + 16 - Math.round(camera.x);
      const py = ent.y * TILE + 14 - Math.round(camera.y);
      if (ent.kind === 'savepoint') {
        punchLight(px, py, 76, 0.85);
        cool.push({ x: px, y: py, r: 80 });
      }
      if (ent.kind === 'portal') {
        punchLight(px, py, 96, 0.9);
        cool.push({ x: px, y: py, r: 100 });
      }
      if (ent.kind === 'bag' && !ent.opened) {
        punchLight(px, py, 64, 0.8);
        warm.push({ x: px, y: py, r: 72 });
      }
      if (ent.kind === 'trigger' && ent.marker && !(ent.triggerFlag && state.flags[ent.triggerFlag])) {
        const cx = (ent.x + (ent.w || 1) / 2) * TILE - Math.round(camera.x);
        const cy = (ent.y + (ent.h || 1) / 2) * TILE - Math.round(camera.y);
        punchLight(cx, cy, 120, 0.86);
        cool.push({ x: cx, y: cy, r: 110 });
      }
    }
    const pal = db.manifest.palette;
    this.ctx.drawImage(this.lightCanvas, 0, 0);
    // Additive colored glows on top (palette colours).
    this.ctx.save();
    this.ctx.globalCompositeOperation = 'lighter';
    for (const w of warm) {
      const g = this.ctx.createRadialGradient(w.x, w.y, 2, w.x, w.y, w.r);
      g.addColorStop(0, paletteRgba(pal, '#e08a5a', 0.2));
      g.addColorStop(1, paletteRgba(pal, '#e08a5a', 0));
      this.ctx.fillStyle = g;
      this.ctx.fillRect(w.x - w.r, w.y - w.r, w.r * 2, w.r * 2);
    }
    for (const c of cool) {
      const g = this.ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, c.r);
      g.addColorStop(0, paletteRgba(pal, '#3fb8af', 0.16));
      g.addColorStop(1, paletteRgba(pal, '#3fb8af', 0));
      this.ctx.fillStyle = g;
      this.ctx.fillRect(c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
    }
    this.ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Battle rendering
  // -------------------------------------------------------------------------
  renderBattle(
    battle: BattleState,
    db: GameDb,
    state: GameState,
    time: number,
    targetUid?: string | null,
    enemyAnim?: EnemyBattleAnimState | { uid: string; start: number } | null,
  ): Array<{ uid: string; x: number; y: number; w: number; h: number }> {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    const W = VIEW_W, H = VIEW_H;
    const m = db.manifest;
    const pal = m.palette;
    const boss = battle.background === 'boss';
    void state;

    // Battle scene background from the manifest (bg.battle).
    // Missing file: flat palette-only bands, never another art style.
    const bg = m.backgrounds?.battle;
    const bgImg = bg ? this.image(bg.src) : null;
    if (bg && bgImg) {
      ctx.drawImage(bgImg, 0, 0, bg.frameWidth || W, bg.frameHeight || H, 0, 0, W, H);
    } else {
      ctx.fillStyle = paletteAt(pal, '#1b1e4b', 1);
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = paletteAt(pal, '#2a2f6b', 10);
      ctx.fillRect(0, 58, W, 148);
      ctx.fillStyle = paletteAt(pal, '#3d4a8a', 6);
      ctx.fillRect(0, 206, W, H - 206);
      ctx.fillStyle = paletteAt(pal, '#6b7280', 8);
      ctx.fillRect(0, 206, W, 8);
    }
    if (boss) {
      // Flat palette wash marks a boss battle without replacing the background art.
      ctx.save();
      ctx.globalAlpha = 0.24;
      ctx.fillStyle = paletteAt(pal, '#5d3a7a', 3);
      ctx.fillRect(0, 0, W, H);
      ctx.restore();
    }

    // Normalize the optional animation state (also accepts the old single attack marker).
    const anim: EnemyBattleAnimState =
      enemyAnim && 'uid' in enemyAnim
        ? { attack: enemyAnim, move: null, hurt: {}, death: {} }
        : {
            attack: enemyAnim?.attack ?? null,
            move: enemyAnim?.move ?? null,
            hurt: enemyAnim?.hurt ?? {},
            death: enemyAnim?.death ?? {},
          };
    // Dead enemies stay on screen only while a manifest `deathFrames` clip is playing
    // (or is still pending in this round). Old sheets without deathFrames vanish at once.
    const visible = battle.enemies.filter((enemy) => {
      if (enemy.alive) return true;
      const species = db.enemies.find((s) => s.id === enemy.speciesId);
      const def = m.enemies?.[species?.sprite || enemy.speciesId];
      if (!def || !Array.isArray(def.deathFrames) || !def.deathFrames.length) return false;
      const start = anim.death?.[enemy.uid];
      if (start == null) return true;
      return time - start <= def.deathFrames.length * ENEMY_DEATH_FRAME_MS + 350;
    });
    const n = visible.length;
    const hitboxes: Array<{ uid: string; x: number; y: number; w: number; h: number }> = [];
    visible.forEach((enemy, i) => {
      const cx = n === 1 ? 322 : 322 + (i - (n - 1) / 2) * 108;
      const cy = n === 1 ? 128 : 134 + (i % 2) * 10;
      const species = db.enemies.find((s) => s.id === enemy.speciesId);
      const spriteKey = species?.sprite || enemy.speciesId;
      const def = m.enemies?.[spriteKey];
      const drawSize = (def?.cell || 64) * (def?.scale ?? 1.5);
      // Ward aura behind the sprite (flat palette ring, no gradient).
      if (enemy.ward && enemy.alive) {
        const pulse = 0.5 + 0.5 * Math.sin(time / 300);
        ctx.save();
        ctx.globalAlpha = 0.18 + pulse * 0.14;
        ctx.fillStyle = paletteAt(pal, '#8a4a7f', 3);
        ctx.beginPath();
        ctx.arc(cx, cy, drawSize * 0.68, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.5 + pulse * 0.3;
        ctx.strokeStyle = paletteAt(pal, '#c7d3f2', 7);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, drawSize * 0.56, time / 900, time / 900 + Math.PI * 1.3);
        ctx.stroke();
        ctx.restore();
      }
      if (targetUid === enemy.uid && enemy.alive) {
        const s = drawSize * 0.6 + 6;
        ctx.save();
        ctx.strokeStyle = paletteAt(pal, '#ffe08a', 4);
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(Math.round(cx - s), Math.round(cy - s), s * 2, s * 2);
        ctx.restore();
      }
      const attack = anim.attack && anim.attack.uid === enemy.uid ? anim.attack : null;
      const move = anim.move && anim.move.uid === enemy.uid ? anim.move : null;
      const moving = Boolean(move && time >= move.start && (!attack || time < attack.start));
      const options: EnemyAnimOptions = {
        moving,
        hurtStartMs: anim.hurt?.[enemy.uid] ?? null,
        deathStartMs: anim.death?.[enemy.uid] ?? null,
      };
      const size = this.drawEnemySprite(spriteKey, cx, cy, time, 1, 1, attack ? attack.start : null, options);
      if (enemy.alive) hitboxes.push({ uid: enemy.uid, x: cx - size.w / 2, y: cy - size.h / 2, w: size.w, h: size.h });
    });
    return hitboxes;
  }

  /**
   * Player duel scene: the normal battle background with the two party leaders facing each other.
   * Left = opponent (facing right), right = local player (facing left). Uses existing walk sheets only.
   */
  renderDuel(db: GameDb, scene: DuelRenderScene, time: number): void {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    const W = VIEW_W;
    const H = VIEW_H;
    const m = db.manifest;
    const pal = m.palette;
    const bg = m.backgrounds?.battle;
    const bgImg = bg ? this.image(bg.src) : null;
    if (bg && bgImg) {
      ctx.drawImage(bgImg, 0, 0, bg.frameWidth || W, bg.frameHeight || H, 0, 0, W, H);
    } else {
      ctx.fillStyle = paletteAt(pal, '#1b1e4b', 1);
      ctx.fillRect(0, 0, W, H);
      ctx.fillStyle = paletteAt(pal, '#2a2f6b', 10);
      ctx.fillRect(0, 58, W, 148);
      ctx.fillStyle = paletteAt(pal, '#3d4a8a', 6);
      ctx.fillRect(0, 206, W, H - 206);
      ctx.fillStyle = paletteAt(pal, '#6b7280', 8);
      ctx.fillRect(0, 206, W, 8);
    }

    const drawSide = (f: DuelFighterView, side: 'left' | 'right'): void => {
      const spriteId = db.characters.find((c) => c.id === f.charId)?.sprite || f.charId || 'rin';
      const def = m.sprites?.[spriteId];
      const baseX = side === 'left' ? 150 : 330;
      const footY = 202;
      // Ground shadow in palette ink.
      ctx.save();
      ctx.fillStyle = paletteRgba(pal, '#0f1031', 0.34);
      ctx.beginPath();
      ctx.ellipse(baseX, footY + 3, 28, 9, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      if (!def) return;

      if (scene.targetKey === f.key) {
        const pulse = 0.5 + 0.5 * Math.sin(time / 260);
        ctx.save();
        ctx.strokeStyle = paletteAt(pal, '#ffe08a', 4);
        ctx.globalAlpha = 0.7 + pulse * 0.3;
        ctx.lineWidth = 2;
        ctx.setLineDash([6, 4]);
        ctx.strokeRect(baseX - 38, footY - 106, 76, 118);
        ctx.restore();
      }

      const atk = scene.attack && scene.attack.key === f.key ? scene.attack.start : null;
      const hit = scene.hit && scene.hit.key === f.key ? scene.hit.start : null;
      let offX = 0;
      if (atk !== null) {
        const p = Math.max(0, Math.min(1, (time - atk) / 300));
        if (p < 1) offX = Math.sin(p * Math.PI) * 26 * (side === 'left' ? 1 : -1);
      }
      let shakeX = 0;
      let alpha = 1;
      if (hit !== null) {
        const p = Math.max(0, Math.min(1, (time - hit) / 320));
        if (p < 1) {
          shakeX = Math.sin(p * 40) * 3 * (1 - p);
          alpha = 0.72 + 0.28 * p;
        }
      }
      const dir: Dir = side === 'left' ? 'right' : 'left';
      const frame = walkFrameColumn(def, time, atk !== null);
      ctx.save();
      ctx.translate(baseX + offX + shakeX, footY);
      ctx.scale(2, 2);
      // drawCharacter anchors the feet at px+16, py+30, so (-16, -30) puts the feet on the origin.
      this.drawCharacter(spriteId, dir, frame, -16, -30, alpha);
      ctx.restore();
    };

    drawSide(scene.opp, 'left');
    drawSide(scene.my, 'right');
  }
}

function cxLight(actor: ActorVisual | undefined, camX: number, camY: number): { x: number; y: number } {
  if (!actor) return { x: VIEW_W / 2, y: VIEW_H / 2 };
  // camX/camY are already rounded by the caller? Use the floats passed in; rounding only shifts by <1px.
  return { x: Math.round(actor.x * TILE + 16 - camX), y: Math.round(actor.y * TILE + 12 - camY) };
}
