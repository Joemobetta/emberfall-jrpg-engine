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
import {
  battleEnemySpotsForBattle,
  partyBattleRenderList,
  type PartyBattleAnimState,
} from '../engine/battle-layout';
import { fxColorFor, type BattleFxSpec } from '../engine/battle-fx';
import {
  animatedTileIdSet,
  collectMapTileAnimData,
  lampFlicker,
  lampSway,
  makeTileAnimFrame,
  prefersReducedMotion,
  type MapLampSource,
  type TileAnimFrame,
} from '../engine/tile-anim';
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
/** Internal canvas scale: the logical 480x320 layout is drawn to a 960x640 backing store. */
export const PIXEL_SCALE = 2;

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
  /** Lazy opaque-content bounds per enemy sheet cell, so feet touch the ground line. */
  private enemyBoundsCache = new Map<string, { left: number; right: number; top: number; bottom: number } | null>();
  private boundsCanvas: HTMLCanvasElement | null = null;
  images = new Map<string, HTMLImageElement>();
  private lightCanvas: HTMLCanvasElement;
  private lightCtx: CanvasRenderingContext2D;

  constructor(canvas: HTMLCanvasElement) {
    this.canvas = canvas;
    this.canvas.width = VIEW_W * PIXEL_SCALE;
    this.canvas.height = VIEW_H * PIXEL_SCALE;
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
    const sc = def.scale ?? m.props.scale ?? 1;
    const dw = fw * sc;
    const dh = fh * sc;
    const sx = (def.col ?? def.index % cols) * fw;
    const sy = (def.row ?? Math.floor(def.index / cols)) * fh;
    const anchor = def.anchor || { x: 0.5, y: 1 };
    const destX = dx + 16 - anchor.x * dw;
    const destY = dy + TILE - anchor.y * dh;
    this.ctx.drawImage(img, sx, sy, fw, fh, Math.round(destX), Math.round(destY), dw, dh);
  }

  private drawCharacter(spriteId: string, dir: Dir, frame: number, px: number, py: number, alpha = 1): void {
    const m = this.manifest;
    const def: SpriteDef | undefined = m?.sprites?.[spriteId];
    if (!m || !def) return;
    const img = this.image(def.src);
    if (!img) return;
    const frameRect = characterFrame(def, dir, frame);
    // Source cell * scale = logical draw size (32x48 for both old 32x48 sheets and new 64x96 sheets).
    const sc = def.scale ?? 1;
    const fw = frameRect.sw * sc;
    const fh = frameRect.sh * sc;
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
    const cellNorm = cell > 64 ? 64 / cell : 1;
    const size = cell * (def.scale ?? 1.5) * scaleMul * cellNorm;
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
    ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, 0, 0);
    ctx.imageSmoothingEnabled = false;
    ctx.clearRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = paletteOutline(m.palette);
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    const camX = Math.round(camera.x);
    const camY = Math.round(camera.y);
    const ts = m.tilesets[map.tileset];
    const tileImg = ts ? this.image(ts.src) : null;
    const cols = ts?.columns || 8;
    // Source cell size comes from the tileset manifest (32 by default); tall/wide cells
    // and a larger cell grid work without code changes. The map stays on 32px world cells.
    const srcTileW = ts?.frameWidth || ts?.tileSize || TILE;
    const srcTileH = ts?.frameHeight || ts?.tileSize || TILE;
    const objects = getEffectiveObjects(state, map);
    // One shared clock and one data read for this frame: water tiles and lamps.
    const tileAnimData = collectMapTileAnimData(map, ts, objects);
    const tileFrame = makeTileAnimFrame(time, prefersReducedMotion());
    const waterTileIds = animatedTileIdSet(ts, 'water');
    const activeLamps = tileFrame.reducedMotion ? [] : tileAnimData.lamps;
    interface TallTile { x: number; y: number; def: { index: number }; id: string; }
    const tallTiles: TallTile[] = [];
    const drawTile = (def: { index: number }, x: number, y: number, tileId?: string) => {
      if (!tileImg) return;
      const sx = (def.index % cols) * srcTileW;
      const sy = Math.floor(def.index / cols) * srcTileH;
      const dx = x * TILE - camX;
      const dy = y * TILE - camY;
      ctx.drawImage(tileImg, sx, sy, srcTileW, srcTileH, dx, dy, TILE, TILE);
      // Code-drawn water overlay on top of the swappable base tile (never edits the png).
      if (tileId && tileFrame.waterActive && waterTileIds.has(tileId)) {
        this.drawWaterOverlay(ctx, dx, dy, x, y, tileId, tileFrame, m.palette);
      }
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
            drawTile(def, x, y, id);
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
            if (def) tallTiles.push({ x, y, def, id });
          }
        }
      }
    }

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
      drawables.push({ sortY: t.y * TILE + 30, draw: () => drawTile(t.def, t.x, t.y, t.id) });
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

    // Lamp structures and flickering flames share the Y-sorted pass with actors/props.
    for (const lamp of activeLamps) {
      const px = lamp.x * TILE - camX;
      const py = lamp.y * TILE - camY;
      if (px < -TILE * 3 || py < -TILE * 4 || px > VIEW_W + TILE * 2 || py > VIEW_H + TILE * 3) continue;
      drawables.push({
        sortY: lamp.y * TILE + (lamp.source === 'map' ? 30 : 31),
        draw: () => this.drawMapLamp(lamp, px, py, tileFrame, m.palette),
      });
    }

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

    if (map.dark) this.drawLighting(input, objects, cxLight(actors[0], camX, camY), activeLamps, tileFrame, camX, camY);
    // Flat palette lamp glow on the ground and walls near every lamp (all maps).
    if (activeLamps.length) this.drawLampGlows(activeLamps, tileFrame, camX, camY, m.palette);
  }

  /** Small code-drawn water overlay: slow drifting ripples and gentle moving glints. */
  private drawWaterOverlay(
    ctx: CanvasRenderingContext2D,
    px: number,
    py: number,
    tileX: number,
    tileY: number,
    tileId: string,
    frame: TileAnimFrame,
    pal: Manifest['palette'],
  ): void {
    const phase = frame.waterPhase;
    const ang = phase * Math.PI * 2;
    const seed = (((tileX * 73 + tileY * 131) % 17) + 1) * 0.37;
    const deep = tileId === 'water_deep';
    const aqua = paletteAt(pal, '#8fe3d9', 26);
    const teal = paletteAt(pal, '#3fb8af', 25);
    const ice = paletteAt(pal, '#c7d3f2', 6);
    const cream = paletteAt(pal, '#f4ead2', 7);
    const ink = paletteAt(pal, '#1e4638', 23);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    // Two dashed ripple lines drift slowly in opposite directions (same shared phase on every tile).
    const y1 = 7 + ((tileX + tileY) % 3) * 2;
    const off1 = (tileX * 5 + tileY * 7) % 22;
    const dx1 = 3 + Math.round((phase * 22 + off1) % 22);
    ctx.globalAlpha = deep ? 0.4 : 0.55;
    ctx.fillStyle = ink;
    ctx.fillRect(px + dx1, py + y1 + 1, 6, 1);
    ctx.fillRect(px + ((dx1 + 11) % 24) + 2, py + y1 + 1, 4, 1);
    ctx.fillStyle = teal;
    ctx.fillRect(px + dx1 + 1, py + y1, 5, 1);
    ctx.fillRect(px + ((dx1 + 11) % 24) + 3, py + y1, 3, 1);
    const y2 = 21 + ((tileX + tileY) % 2) * 2;
    const off2 = (tileX * 3 + tileY * 5) % 22;
    const dx2 = 3 + Math.round((((1 - phase) * 22 + off2) % 22));
    ctx.fillStyle = ink;
    ctx.fillRect(px + dx2, py + y2 + 1, 6, 1);
    ctx.fillStyle = teal;
    ctx.fillRect(px + dx2 + 1, py + y2, 5, 1);
    // Two small glints circle slowly on opposite phases; steady low alpha, no flashing.
    const g1x = Math.round(15 + Math.sin(ang + seed) * 8);
    const g1y = Math.round(13 + Math.cos(ang + seed * 1.3) * 5);
    const g2x = Math.round(15 + Math.sin(ang + Math.PI + seed * 2.1) * 7);
    const g2y = Math.round(20 + Math.cos(ang + Math.PI + seed * 0.7) * 4);
    ctx.globalAlpha = deep ? 0.62 : 0.82;
    ctx.fillStyle = ink;
    ctx.fillRect(px + g1x - 1, py + g1y + 1, 6, 1);
    ctx.fillRect(px + g2x - 1, py + g2y + 1, 5, 1);
    ctx.fillStyle = aqua;
    ctx.fillRect(px + g1x, py + g1y, 4, 1);
    ctx.fillRect(px + g1x + 1, py + g1y - 1, 1, 3);
    ctx.fillRect(px + g2x, py + g2y, 3, 1);
    ctx.fillRect(px + g2x + 1, py + g2y - 1, 1, 3);
    ctx.fillStyle = ice;
    ctx.fillRect(px + g1x + 1, py + g1y, 2, 1);
    ctx.fillStyle = cream;
    ctx.globalAlpha = deep ? 0.4 : 0.58;
    ctx.fillRect(px + g1x + 1, py + g1y, 1, 1);
    ctx.fillRect(px + g2x + 1, py + g2y, 1, 1);
    ctx.restore();
  }

  /** Screen-space point near a lamp's flame, shared by lighting and glow. */
  private lampFlamePoint(lamp: MapLampSource, camX: number, camY: number): { x: number; y: number } {
    const bx = lamp.x * TILE + 16 - camX;
    const by = lamp.y * TILE - camY;
    if (lamp.kind === 'lantern') return { x: bx, y: by + 25 - 34 };
    if (lamp.kind === 'brazier' || lamp.kind === 'fireplace') {
      return { x: bx, y: by + (lamp.source === 'tile' ? 11 : 27 - 28) };
    }
    if (lamp.source === 'object') return { x: bx + 2, y: by + 8 };
    return { x: bx, y: by + (lamp.source === 'tile' ? 8 : 26 - 30) };
  }

  /** Flat palette glow rings around lamps: warm light on the nearby ground and walls. */
  private drawLampGlows(
    lamps: MapLampSource[],
    frame: TileAnimFrame,
    camX: number,
    camY: number,
    pal: Manifest['palette'],
  ): void {
    const ctx = this.ctx;
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    ctx.globalCompositeOperation = 'lighter';
    for (const lamp of lamps) {
      const pt = this.lampFlamePoint(lamp, camX, camY);
      const flick = lampFlicker(frame.timeMs, lamp.seed, frame.reducedMotion);
      const sway = lampSway(frame.timeMs, lamp.seed, frame.reducedMotion);
      const r = lamp.radius * 0.82;
      const cx = Math.round(pt.x + sway * 2.5);
      const cy = Math.round(pt.y + 8);
      if (cx < -r - 20 || cx > VIEW_W + r + 20 || cy < -r - 20 || cy > VIEW_H + r + 20) continue;
      // Four flat palette ellipses step the glow down to the edge (no gradients/blur).
      const rings: Array<[number, string, number]> = [
        [0.82 + 0.03 * flick, '#e08a5a', 0.032 + 0.016 * flick],
        [0.66, '#e08a5a', 0.04 + 0.02 * flick],
        [0.5, '#f2c14e', 0.05 + 0.024 * flick],
        [0.32, '#ffe08a', 0.065 + 0.03 * flick],
      ];
      for (const [scale, hex, alpha] of rings) {
        const rx = Math.round(r * scale);
        ctx.fillStyle = paletteRgba(pal, hex, alpha);
        ctx.beginPath();
        ctx.ellipse(cx, cy, rx, Math.round(rx * 0.8), 0, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
  }

  /** One lamp from the tile-animation layer: structure (if new) plus its moving flame. */
  private drawMapLamp(lamp: MapLampSource, px: number, py: number, frame: TileAnimFrame, pal: Manifest['palette']): void {
    const ctx = this.ctx;
    const flick = lampFlicker(frame.timeMs, lamp.seed, frame.reducedMotion);
    const sway = lampSway(frame.timeMs, lamp.seed, frame.reducedMotion);
    ctx.save();
    ctx.imageSmoothingEnabled = false;
    if (lamp.source === 'object') {
      // Existing torch prop already contains the bowl/stick; add the animated flame over its fire.
      this.drawPixelFlame(ctx, px + 18, py + 13, 8 + flick * 4, 3, sway * 1.4, pal);
    } else if (lamp.source === 'tile') {
      if (/brazier/i.test(lamp.tileId || '')) this.drawPixelFlame(ctx, px + 16, py + 19, 9 + flick * 4, 4, sway * 1.5, pal);
      else this.drawPixelFlame(ctx, px + 16, py + 13, 8 + flick * 4, 4, sway * 1.5, pal);
    } else if (lamp.kind === 'lantern') {
      this.drawLanternPost(ctx, px + 16, py + 28, flick, sway, pal);
    } else {
      this.drawBrazier(ctx, px + 16, py + 27, flick, sway, pal);
    }
    ctx.restore();
  }

  /** Pixel-stepped flame in palette colours: ink silhouette, ember, lantern gold, cream core. */
  private drawPixelFlame(
    ctx: CanvasRenderingContext2D,
    x: number,
    y: number,
    height: number,
    half: number,
    lean: number,
    pal: Manifest['palette'],
  ): void {
    const ink = paletteOutline(pal);
    const ember = paletteAt(pal, '#e08a5a', 14);
    const gold = paletteAt(pal, '#f2c14e', 16);
    const cream = paletteAt(pal, '#fff3b0', 17);
    const h = Math.max(5, Math.round(height));
    const rows = (hh: number, hw: number, color: string, leanScale = 1): void => {
      ctx.fillStyle = color;
      for (let row = 0; row < hh; row++) {
        const t = hh <= 1 ? 0 : row / (hh - 1);
        const shape = Math.sin(Math.min(1, 0.2 + t * 0.86) * Math.PI);
        const w = Math.max(0, Math.round(hw * shape * (1 - t * 0.32)));
        const dx = Math.round(lean * leanScale * t * t);
        ctx.fillRect(Math.round(x - w + dx), Math.round(y - row - 1), w * 2 + 1, 1);
      }
    };
    rows(h + 2, Math.max(2, half + 1), ink, 1);
    rows(h, Math.max(2, half), ember, 1);
    rows(Math.round(h * 0.68), Math.max(1, half - 1), gold, 2);
    rows(Math.max(2, Math.round(h * 0.38)), Math.max(1, Math.round(half * 0.5)), cream, 2.4);
    // One detached ember pixel drifts up with the flicker.
    const sparkRow = h + 1 + (h % 2);
    ctx.fillStyle = ember;
    ctx.fillRect(Math.round(x + lean * 1.7), Math.round(y - sparkRow), 1, 1);
  }

  /** Wood-and-brass street lantern post with a flickering flame inside warm glass. */
  private drawLanternPost(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    flick: number,
    sway: number,
    pal: Manifest['palette'],
  ): void {
    const ink = paletteOutline(pal);
    const bark = paletteAt(pal, '#6b4a2a', 11);
    const umber = paletteAt(pal, '#3f2a1a', 12);
    const brass = paletteAt(pal, '#c9a86a', 9);
    const amber = paletteAt(pal, '#9a743f', 10);
    const gray = paletteAt(pal, '#6b7280', 31);
    // Contact shadow on the grass.
    ctx.fillStyle = paletteRgba(pal, '#0f1031', 0.4);
    ctx.beginPath();
    ctx.ellipse(cx, baseY, 9, 3.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Plinth and pole.
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 6, baseY - 4, 13, 5);
    ctx.fillStyle = amber;
    ctx.fillRect(cx - 4, baseY - 3, 9, 2);
    const poleTop = baseY - 30;
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 2, poleTop, 5, 27);
    ctx.fillStyle = gray;
    ctx.fillRect(cx - 1, poleTop + 2, 2, 24);
    ctx.fillStyle = brass;
    ctx.fillRect(cx - 1, baseY - 13, 3, 2);
    // Lantern housing with roof cap and base rim.
    const bodyBottom = poleTop + 2;
    const bodyTop = bodyBottom - 13;
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 6, bodyTop, 13, bodyBottom - bodyTop + 1);
    ctx.fillStyle = umber;
    ctx.fillRect(cx - 5, bodyTop + 1, 11, bodyBottom - bodyTop - 2);
    // Warm glass pane (steady gentle warmth, the flame inside supplies the motion).
    ctx.fillStyle = paletteRgba(pal, '#f2c14e', 0.32 + flick * 0.24);
    ctx.fillRect(cx - 4, bodyTop + 2, 9, bodyBottom - bodyTop - 4);
    ctx.fillStyle = paletteRgba(pal, '#ffe08a', 0.22 + flick * 0.2);
    ctx.fillRect(cx - 3, bodyTop + 3, 7, 4);
    // Cap and bottom rim.
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 7, bodyTop - 4, 15, 5);
    ctx.fillStyle = amber;
    ctx.fillRect(cx - 5, bodyTop - 3, 11, 2);
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 5, bodyTop - 6, 11, 3);
    ctx.fillStyle = brass;
    ctx.fillRect(cx - 3, bodyTop - 5, 7, 1);
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 1, bodyTop - 8, 3, 3);
    ctx.fillStyle = brass;
    ctx.fillRect(cx, bodyTop - 8, 1, 2);
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 7, bodyBottom + 1, 15, 3);
    ctx.fillStyle = brass;
    ctx.fillRect(cx - 5, bodyBottom + 2, 11, 1);
    // Flame inside the glass; stays inside the light radius.
    this.drawPixelFlame(ctx, cx + Math.round(sway * 0.6), bodyBottom - 1, 7 + flick * 4, 3, sway * 1.2, pal);
    // Tiny hanging ring sparkle.
    ctx.fillStyle = paletteAt(pal, '#ffe08a', 17);
    ctx.fillRect(cx - 7, bodyTop + 1, 1, 1);
    ctx.fillRect(cx + 7, bodyTop + 1, 1, 1);
  }

  /** Stone-and-brass brazier with a flickering flame above the coals. */
  private drawBrazier(
    ctx: CanvasRenderingContext2D,
    cx: number,
    baseY: number,
    flick: number,
    sway: number,
    pal: Manifest['palette'],
  ): void {
    const ink = paletteOutline(pal);
    const stone = paletteAt(pal, '#6b7280', 31);
    const steel = paletteAt(pal, '#3d4a8a', 3);
    const indigo = paletteAt(pal, '#1b1e4b', 1);
    const brass = paletteAt(pal, '#c9a86a', 9);
    const amber = paletteAt(pal, '#9a743f', 10);
    const umber = paletteAt(pal, '#3f2a1a', 12);
    // Ground shadow and pedestal.
    ctx.fillStyle = paletteRgba(pal, '#0f1031', 0.46);
    ctx.beginPath();
    ctx.ellipse(cx, baseY, 12, 4.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 8, baseY - 4, 17, 5);
    ctx.fillStyle = steel;
    ctx.fillRect(cx - 6, baseY - 3, 13, 3);
    ctx.fillStyle = stone;
    ctx.fillRect(cx - 5, baseY - 3, 10, 1);
    // Stem.
    ctx.fillStyle = ink;
    ctx.fillRect(cx - 3, baseY - 13, 7, 10);
    ctx.fillStyle = umber;
    ctx.fillRect(cx - 2, baseY - 12, 3, 8);
    ctx.fillStyle = amber;
    ctx.fillRect(cx - 2, baseY - 8, 4, 1);
    // Shallow bowl: stepped pixel trapezoid.
    const bowlTop = baseY - 21;
    ctx.fillStyle = ink;
    for (let row = 0; row < 6; row++) {
      const w = 8 - Math.floor(row * 0.7);
      ctx.fillRect(cx - w - 1, bowlTop + row, w * 2 + 3, 1);
    }
    ctx.fillStyle = amber;
    for (let row = 0; row < 5; row++) {
      const w = 7 - Math.floor(row * 0.7);
      ctx.fillRect(cx - w, bowlTop + row, w * 2 + 1, 1);
    }
    ctx.fillStyle = brass;
    ctx.fillRect(cx - 7, bowlTop, 15, 2);
    ctx.fillStyle = indigo;
    ctx.fillRect(cx - 5, bowlTop + 2, 11, 2);
    ctx.fillStyle = paletteAt(pal, '#e08a5a', 14);
    ctx.fillRect(cx - 4, bowlTop + 2, 3, 1);
    ctx.fillRect(cx + 2, bowlTop + 3, 3, 1);
    // Flame rises from the coals.
    this.drawPixelFlame(ctx, cx + Math.round(sway * 0.8), bowlTop + 3, 11 + flick * 5, 5, sway * 1.8, pal);
    // Warm rim glint.
    ctx.fillStyle = paletteAt(pal, '#ffe08a', 17);
    ctx.fillRect(cx - 5, bowlTop, 2, 1);
  }

  private drawLighting(
    input: MapRenderInput,
    objects: MapObject[],
    playerLight: { x: number; y: number },
    lamps: MapLampSource[] = [],
    frame?: TileAnimFrame,
    camX = Math.round(input.camera.x),
    camY = Math.round(input.camera.y),
  ): void {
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

    const reduced = Boolean(frame?.reducedMotion);
    const flicker = reduced ? 1 : 1 + 0.03 * Math.sin(time / 110);
    // The leader's lantern-like presence keeps a generous circle around the party.
    punchLight(playerLight.x, playerLight.y, 138 * flicker, 0.98);
    punchLight(playerLight.x, playerLight.y, 70, 0.55);
    for (const actor of actors.slice(1)) {
      punchLight(actor.x * TILE + 16 - Math.round(camera.x), actor.y * TILE + 12 - Math.round(camera.y), 74, 0.6);
    }

    // Lamps (map lamps, fire tiles, lit torch objects) flicker irregularly inside their radius.
    for (const lamp of lamps) {
      const pt = this.lampFlamePoint(lamp, camX, camY);
      const strength = reduced ? 1 : 0.88 + 0.12 * lampFlicker(frame?.timeMs ?? time, lamp.seed, false);
      punchLight(pt.x, pt.y, lamp.radius * strength, 0.95);
    }
    const warm: { x: number; y: number; r: number }[] = [];
    const cool: { x: number; y: number; r: number }[] = [];
    for (const obj of objects) {
      const px = obj.x * TILE + 16 - Math.round(camera.x);
      const py = obj.y * TILE + 14 - Math.round(camera.y);
      if (obj.kind === 'torch' && obj.lit && reduced) {
        // Reduced motion: keep the old steady torch light, without animation.
        punchLight(px, py, 92, 0.95);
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
    partyAnim?: PartyBattleAnimState | null,
    effects?: BattleFxSpec[] | null,
  ): Array<{ uid: string; x: number; y: number; w: number; h: number }> {
    const ctx = this.ctx;
    ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, 0, 0);
    ctx.imageSmoothingEnabled = false;
    const W = VIEW_W, H = VIEW_H;
    const m = db.manifest;
    const pal = m.palette;
    const boss = battle.background === 'boss';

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

    // Stable slots: party on the left facing right, enemies on the right on the ground line.
    const party = partyBattleRenderList(db, state, time, partyAnim || null);
    const spots = battleEnemySpotsForBattle(db, battle);
    const spotByUid = new Map(spots.map((s) => [s.uid, s]));
    const hitboxes: Array<{ uid: string; x: number; y: number; w: number; h: number }> = [];
    const anchors = new Map<string, { x: number; y: number; w: number; h: number; side: 'party' | 'enemy' }>();

    // 1) Party sprites: all four heroes, always drawn, facing right.
    for (const p of party) {
      const footX = Math.round(p.x + p.advanceX + p.shakeX);
      const footY = p.footY;
      if (p.active) {
        ctx.save();
        ctx.strokeStyle = paletteAt(pal, '#ffe08a', 4);
        ctx.globalAlpha = 0.85;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(footX, footY - 1, 12, 4.5, 0, 0, Math.PI * 2);
        ctx.stroke();
        ctx.restore();
      }
      // Contact shadow under the feet (palette ink).
      ctx.save();
      ctx.globalAlpha = 0.5 * p.alpha;
      ctx.fillStyle = paletteOutline(pal);
      ctx.beginPath();
      ctx.ellipse(footX, footY - 1, 10.5, 3.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      const sdef = m.sprites?.[p.spriteKey];
      const img = sdef ? this.image(sdef.src) : null;
      if (sdef && img) {
        const fr = characterFrame(sdef, p.dir, p.frame);
        const sc = sdef.scale ?? 1;
        const dw = fr.sw * sc;
        const dh = fr.sh * sc;
        const destX = footX - dw / 2;
        const destY = footY - dh + 2 + p.bobY;
        ctx.save();
        ctx.globalAlpha = p.alpha;
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(img, fr.sx, fr.sy, fr.sw, fr.sh, Math.round(destX), Math.round(destY), dw, dh);
        ctx.restore();
      }
      anchors.set(p.id, { x: footX, y: footY - 24 + p.bobY, w: 32, h: 48, side: 'party' });
    }

    // 2) Enemies: fixed right-side slots, grounded with contact shadows, shrunken sprites.
    for (const enemy of visible) {
      const spot = spotByUid.get(enemy.uid);
      if (!spot) continue;
      const species = db.enemies.find((s) => s.id === enemy.speciesId);
      const spriteKey = species?.sprite || enemy.speciesId;
      const cx = spot.x;
      const footY = spot.footY;
      const cy = footY - spot.drawSize * 0.5;
      if (enemy.ward && enemy.alive) {
        const pulse = 0.5 + 0.5 * Math.sin(time / 300);
        ctx.save();
        ctx.globalAlpha = 0.18 + pulse * 0.14;
        ctx.fillStyle = paletteAt(pal, '#8a4a7f', 3);
        ctx.beginPath();
        ctx.arc(cx, cy, spot.drawSize * 0.68, 0, Math.PI * 2);
        ctx.fill();
        ctx.globalAlpha = 0.5 + pulse * 0.3;
        ctx.strokeStyle = paletteAt(pal, '#c7d3f2', 7);
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, spot.drawSize * 0.56, time / 900, time / 900 + Math.PI * 1.3);
        ctx.stroke();
        ctx.restore();
      }
      if (targetUid === enemy.uid && enemy.alive) {
        ctx.save();
        ctx.strokeStyle = paletteAt(pal, '#ffe08a', 4);
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(Math.round(cx - spot.w / 2), Math.round(footY - spot.drawSize + 3), Math.round(spot.w), Math.round(spot.h));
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
      this.drawGroundedEnemySprite(spriteKey, cx, footY, spot.drawSize, time, enemy.alive ? 1 : 0.85, attack ? attack.start : null, options);
      anchors.set(enemy.uid, { x: cx, y: footY - spot.drawSize * 0.55, w: spot.drawSize, h: spot.drawSize, side: 'enemy' });
      if (enemy.alive) {
        hitboxes.push({
          uid: enemy.uid,
          x: Math.round(cx - spot.w / 2),
          y: Math.round(footY - spot.drawSize + 3),
          w: Math.round(spot.w),
          h: Math.round(spot.h),
        });
      }
    }

    // 3) Name + HP under every unit.
    for (const p of party) {
      this.drawBattleLabel(p.x + p.advanceX, p.footY + 2, p.labelWidth, p.name, p.hp, p.maxHp, p.hpPct, {
        active: p.active,
        fallen: p.fallen,
      });
    }
    for (const enemy of visible) {
      const spot = spotByUid.get(enemy.uid);
      if (!spot) continue;
      const hp = Math.max(0, enemy.hp);
      const maxHp = Math.max(1, enemy.maxHp);
      this.drawBattleLabel(spot.x, spot.footY + 2, spot.labelWidth, enemy.name, hp, maxHp, (hp / maxHp) * 100, {
        fallen: !enemy.alive,
      });
    }

    // 4) Code-drawn effect layer: hit sparks, flashes, floating numbers and auras.
    if (effects && effects.length) this.drawBattleEffects(effects, time, anchors, pal);

    return hitboxes;
  }

  /** Bottom-aligned enemy sprite with a contact shadow at the ground line (battle scene). */
  private drawGroundedEnemySprite(
    spriteKey: string,
    cx: number,
    footY: number,
    drawSize: number,
    time: number,
    alpha = 1,
    attackStart: number | null = null,
    animOptions: EnemyAnimOptions = {},
  ): void {
    const ctx = this.ctx;
    const m = this.manifest;
    const def = m?.enemies?.[spriteKey];
    const img = def ? this.image(def.src) : null;
    if (!m || !def || !img) return;
    const cell = def.cell || 64;
    const rect = enemyFrameRect(def, time, attackStart, animOptions);
    const drawW = drawSize * (rect.sw / cell);
    const drawH = drawSize * (rect.sh / cell);
    // Opaque bounds of this frame: the art's lowest pixel (not the cell edge) meets the ground.
    const bounds = this.enemyCellBounds(spriteKey, rect, img) || { left: 0.1, right: 0.9, top: 0.1, bottom: 0.92 };
    const shadowW = Math.max(7, Math.min(drawW * 0.3, (bounds.right - bounds.left) * drawW * 0.42));
    // Contact shadow on the ground line, centred under the visible body.
    ctx.save();
    ctx.globalAlpha = 0.46 * alpha;
    ctx.fillStyle = paletteOutline(m.palette);
    ctx.beginPath();
    ctx.ellipse(Math.round(cx + (bounds.left + bounds.right - 1) * 0.5 * drawW), Math.round(footY), shadowW, Math.max(2.5, shadowW * 0.32), 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    let ox = 0;
    if (enemyHasPhaseClips(def)) {
      if (rect.phase === 'move') ox = -4;
      else if (rect.phase === 'attack' && attackStart != null) {
        const p = Math.max(0, Math.min(1, (time - attackStart) / 300));
        ox = -Math.sin(p * Math.PI) * 12;
      } else if (rect.phase === 'hurt' && animOptions.hurtStartMs != null) {
        ox = Math.sin((time - animOptions.hurtStartMs) / 26) * 2.5;
      }
    }
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      img,
      rect.sx,
      rect.sy,
      rect.sw,
      rect.sh,
      Math.round(cx + ox - (bounds.left + bounds.right) * 0.5 * drawW),
      Math.round(footY + 1 - bounds.bottom * drawH),
      drawW,
      drawH,
    );
    ctx.restore();
  }

  /** Scan one enemy sheet cell once and cache its opaque content bounds as 0..1 fractions. */
  private enemyCellBounds(
    spriteKey: string,
    rect: { col: number; row: number; sx: number; sy: number; sw: number; sh: number },
    img: HTMLImageElement,
  ): { left: number; right: number; top: number; bottom: number } | null {
    const key = `${spriteKey}:${rect.col}:${rect.row}:${rect.sw}x${rect.sh}`;
    if (this.enemyBoundsCache.has(key)) return this.enemyBoundsCache.get(key) ?? null;
    let result: { left: number; right: number; top: number; bottom: number } | null = null;
    try {
      if (!this.boundsCanvas) this.boundsCanvas = document.createElement('canvas');
      const size = 64;
      this.boundsCanvas.width = size;
      this.boundsCanvas.height = size;
      const octx = this.boundsCanvas.getContext('2d', { willReadFrequently: true });
      if (octx) {
        octx.clearRect(0, 0, size, size);
        octx.imageSmoothingEnabled = false;
        octx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, 0, 0, size, size);
        const data = octx.getImageData(0, 0, size, size).data;
        let minX = size, maxX = -1, minY = size, maxY = -1;
        for (let y = 0; y < size; y++) {
          for (let x = 0; x < size; x++) {
            if (data[(y * size + x) * 4 + 3] > 16) {
              if (x < minX) minX = x;
              if (x > maxX) maxX = x;
              if (y < minY) minY = y;
              if (y > maxY) maxY = y;
            }
          }
        }
        if (maxX >= 0) {
          result = { left: minX / size, right: (maxX + 1) / size, top: minY / size, bottom: (maxY + 1) / size };
        }
      }
    } catch {
      result = null;
    }
    this.enemyBoundsCache.set(key, result);
    return result;
  }

  /** Name field + HP bar + HP numbers drawn under a battle unit. */
  private drawBattleLabel(
    cx: number,
    top: number,
    width: number,
    name: string,
    hp: number,
    maxHp: number,
    pct: number,
    opts: { active?: boolean; fallen?: boolean } = {},
  ): void {
    const ctx = this.ctx;
    const pal = this.manifest?.palette;
    const w = Math.max(26, Math.round(width));
    const x = Math.round(cx - w / 2);
    const y = Math.round(top);
    const h = 23;
    ctx.save();
    ctx.fillStyle = paletteRgba(pal, '#0f1031', 0.68);
    ctx.fillRect(x, y, w, h);
    ctx.strokeStyle = opts.active ? paletteAt(pal, '#ffe08a', 4) : paletteRgba(pal, '#c7d3f2', 0.24);
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const nameSize = w < 40 ? 6 : 7;
    ctx.font = `bold ${nameSize}px "Trebuchet MS", "Segoe UI", sans-serif`;
    let shown = name;
    while (shown.length > 1 && ctx.measureText(shown).width > w - 4) shown = shown.slice(0, -1);
    if (shown !== name && shown.length > 1) shown = shown.slice(0, -1) + '…';
    ctx.fillStyle = opts.fallen ? paletteAt(pal, '#6b7280', 31) : opts.active ? paletteAt(pal, '#ffe08a', 4) : paletteAt(pal, '#f4ead2', 7);
    ctx.fillText(shown, cx, y + 6);
    const bw = Math.max(18, w - 6);
    const bx = Math.round(cx - bw / 2);
    const by = y + 10.5;
    ctx.fillStyle = paletteAt(pal, '#0f1031', 0);
    ctx.fillRect(bx, Math.round(by), bw, 4);
    const ratio = Math.max(0, Math.min(1, pct / 100));
    ctx.fillStyle = opts.fallen
      ? paletteAt(pal, '#6b7280', 31)
      : ratio > 0.5
        ? paletteAt(pal, '#7fbf4d', 20)
        : ratio > 0.25
          ? paletteAt(pal, '#f2c14e', 16)
          : paletteAt(pal, '#e08a5a', 14);
    ctx.fillRect(bx, Math.round(by), Math.round(bw * ratio), 4);
    ctx.strokeStyle = paletteRgba(pal, '#f4ead2', 0.45);
    ctx.strokeRect(bx + 0.5, Math.round(by) + 0.5, bw - 1, 3);
    ctx.font = `${w < 38 ? 5 : 5.5}px "Courier New", monospace`;
    ctx.fillStyle = paletteAt(pal, '#e8e8f0', 30);
    ctx.fillText(w < 36 ? `${Math.round(hp)}/${Math.round(maxHp)}` : `HP ${Math.round(hp)}/${Math.round(maxHp)}`, cx, y + 19);
    ctx.restore();
  }

  /** Code-drawn effect layer: every kind uses flat palette shapes and text (no image files). */
  private drawBattleEffects(
    effects: BattleFxSpec[],
    time: number,
    anchors: Map<string, { x: number; y: number; w: number; h: number; side: 'party' | 'enemy' }>,
    pal: Manifest['palette'],
  ): void {
    const ctx = this.ctx;
    const ink = paletteOutline(pal);
    const bright = paletteAt(pal, '#fff3b0', 17);
    for (const fx of effects) {
      const elapsed = time - fx.start;
      if (elapsed < 0 || elapsed > fx.duration) continue;
      const target = anchors.get(fx.targetId);
      if (!target) continue;
      const p = Math.max(0, Math.min(1, elapsed / fx.duration));
      const fade = 1 - p;
      const cx = Math.round(target.x);
      const cy = Math.round(target.y);
      const color = paletteAt(pal, fxColorFor(fx.element), 4);
      ctx.save();
      ctx.imageSmoothingEnabled = false;
      // Coloured flash on the target (short, fades in the first 45% of the effect).
      if (p < 0.45) {
        ctx.globalAlpha = (1 - p / 0.45) * 0.42;
        ctx.fillStyle = color;
        ctx.beginPath();
        ctx.ellipse(cx, cy, target.w * 0.46, target.h * 0.48, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (fx.kind === 'hit') {
        // Expanding element-coloured ring + starburst + hit spark lines.
        ctx.globalAlpha = Math.max(0, fade * 0.9);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 7 + p * 22, 0, Math.PI * 2);
        ctx.stroke();
        const rays = 8;
        const radius = 10 + p * 26;
        ctx.strokeStyle = p < 0.5 ? bright : color;
        ctx.lineWidth = p < 0.35 ? 2.5 : 2;
        ctx.globalAlpha = Math.max(0, fade * 1.4);
        for (let i = 0; i < rays; i++) {
          const a = (i / rays) * Math.PI * 2 + 0.35;
          const r0 = radius * 0.45;
          const r1 = radius * (i % 2 === 0 ? 1 : 0.76);
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
        if (p < 0.45) {
          ctx.fillStyle = bright;
          const r = 10 * (1 - p / 0.45) + 2.5;
          ctx.beginPath();
          ctx.moveTo(cx, cy - r);
          ctx.lineTo(cx + r * 0.55, cy);
          ctx.lineTo(cx, cy + r);
          ctx.lineTo(cx - r * 0.55, cy);
          ctx.closePath();
          ctx.fill();
        }
      } else if (fx.kind === 'heal' || fx.kind === 'item') {
        // Rising plus signs and a soft ring.
        ctx.globalAlpha = Math.max(0, fade * 0.9);
        ctx.strokeStyle = fx.kind === 'item' ? bright : color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy + 4, 10 + p * 16, 0, Math.PI * 2);
        ctx.stroke();
        for (let i = 0; i < 4; i++) {
          const ox = [-15, 12, -6, 17][i];
          const oy = -target.h * 0.25 - p * (12 + i * 3) - i * 2;
          const s = 3.5 - p * 1.5;
          const px = cx + ox;
          const py = cy + oy;
          ctx.fillStyle = i % 2 === 0 ? (fx.kind === 'item' ? bright : '#a8d86e') : color;
          ctx.fillRect(Math.round(px - s), Math.round(py - 1), Math.round(s * 2), 2);
          ctx.fillRect(Math.round(px - 1), Math.round(py - s), 2, Math.round(s * 2));
        }
      } else if (fx.kind === 'buff') {
        // Upward chevrons in the action element colour.
        ctx.globalAlpha = Math.max(0, fade * 1.1);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        for (let i = 0; i < 3; i++) {
          const yy = cy - 8 - p * 22 - i * 7;
          ctx.beginPath();
          ctx.moveTo(cx - 8, yy + 6);
          ctx.lineTo(cx, yy);
          ctx.lineTo(cx + 8, yy + 6);
          ctx.stroke();
        }
        ctx.globalAlpha = Math.max(0, fade * 0.55);
        ctx.beginPath();
        ctx.arc(cx, cy, 12 + p * 14, 0, Math.PI * 2);
        ctx.stroke();
      } else if (fx.kind === 'spirit') {
        // Element-coloured aura: two expanding rings and four orbiting pips.
        ctx.globalAlpha = Math.max(0, fade * 1.1);
        ctx.strokeStyle = color;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, 14 + p * 18, 0, Math.PI * 2);
        ctx.stroke();
        ctx.globalAlpha = Math.max(0, fade * 0.7);
        ctx.strokeStyle = bright;
        ctx.beginPath();
        ctx.arc(cx, cy, 8 + p * 10, 0, Math.PI * 2);
        ctx.stroke();
        ctx.fillStyle = bright;
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + p * 2.4;
          const r = 16 + p * 12;
          ctx.fillRect(Math.round(cx + Math.cos(a) * r - 1.5), Math.round(cy + Math.sin(a) * r - 1.5), 3, 3);
        }
      } else if (fx.kind === 'summon') {
        // Large element-coloured burst around the summoner and a brief full-stage tint.
        ctx.globalAlpha = Math.max(0, fade * 0.12);
        ctx.fillStyle = color;
        ctx.fillRect(0, 0, VIEW_W, VIEW_H);
        ctx.globalAlpha = Math.max(0, fade * 1.2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx, cy, 16 + p * 38, 0, Math.PI * 2);
        ctx.stroke();
        ctx.strokeStyle = bright;
        ctx.lineWidth = 2;
        for (let i = 0; i < 10; i++) {
          const a = (i / 10) * Math.PI * 2;
          const r0 = 20 + p * 12;
          const r1 = r0 + 10 + p * 10;
          ctx.beginPath();
          ctx.moveTo(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0);
          ctx.lineTo(cx + Math.cos(a) * r1, cy + Math.sin(a) * r1);
          ctx.stroke();
        }
      } else if (fx.kind === 'defend') {
        // Blue guard arc in front of the target.
        ctx.globalAlpha = Math.max(0, fade * 1.2);
        ctx.strokeStyle = color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(cx + 4, cy, 16 + p * 4, -Math.PI * 0.55, Math.PI * 0.55);
        ctx.stroke();
        ctx.strokeStyle = bright;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.arc(cx + 4, cy, 11 + p * 4, -Math.PI * 0.5, Math.PI * 0.5);
        ctx.stroke();
      } else if (fx.kind === 'ko') {
        // Dark puff where a fallen unit sinks.
        ctx.globalAlpha = Math.max(0, fade * 0.55);
        ctx.fillStyle = ink;
        for (let i = 0; i < 4; i++) {
          const a = (i / 4) * Math.PI * 2 + 0.6;
          const r = 6 + p * 13;
          ctx.beginPath();
          ctx.arc(cx + Math.cos(a) * r, cy + Math.sin(a) * r, 5 * fade + 1, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      // Floating damage / heal / action text.
      ctx.globalAlpha = p < 0.7 ? 1 : Math.max(0, (1 - p) / 0.3);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const fontPx = fx.kind === 'hit' ? 14 : fx.kind === 'item' || fx.kind === 'heal' ? 12 : 10.5;
      ctx.font = `bold ${fontPx}px "Trebuchet MS", "Segoe UI", sans-serif`;
      const ty = Math.round(cy - 20 - p * 20);
      const tx = cx;
      ctx.lineWidth = fx.kind === 'hit' ? 3.5 : 3;
      ctx.strokeStyle = ink;
      ctx.strokeText(fx.label, tx, ty);
      ctx.fillStyle = fx.kind === 'heal' || fx.kind === 'item' ? bright : fx.kind === 'hit' ? bright : color;
      if (fx.kind === 'spirit' || fx.kind === 'buff' || fx.kind === 'summon') ctx.fillStyle = bright;
      ctx.fillText(fx.label, tx, ty);
      ctx.restore();
    }
  }

  /**
   * Player duel scene: the normal battle background with the two party leaders facing each other.
   * Left = opponent (facing right), right = local player (facing left). Uses existing walk sheets only.
   */
  renderDuel(db: GameDb, scene: DuelRenderScene, time: number): void {
    const ctx = this.ctx;
    ctx.setTransform(PIXEL_SCALE, 0, 0, PIXEL_SCALE, 0, 0);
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
