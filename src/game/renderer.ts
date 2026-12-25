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
import { characterFrame, enemyFrameRect } from '../engine/animation';

export const VIEW_W = 480;
export const VIEW_H = 320;
export const TILE = 32;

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
    for (const s of Object.values(manifest.sprites || {})) urls.add(s.src);
    if (manifest.props?.src) urls.add(manifest.props.src);
    for (const e of Object.values(manifest.enemies || {})) urls.add(e.src);
    for (const u of Object.values(manifest.ui || {})) urls.add(u);
    const loaded = await Promise.all([...urls].map(loadImage));
    for (const [src, img] of loaded) if (img) this.images.set(src, img);
  }

  image(src: string): HTMLImageElement | null {
    return this.images.get(src) || null;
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
    // ground shadow at the anchor point
    ctx.fillStyle = 'rgba(4, 8, 18, 0.34)';
    ctx.beginPath();
    ctx.ellipse(Math.round(footX), Math.round(footY), 10, 4, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.drawImage(img, frameRect.sx, frameRect.sy, frameRect.sw, frameRect.sh, Math.round(destX), Math.round(destY), fw, fh);
    ctx.restore();
  }

  private drawEnemySprite(spriteKey: string, cx: number, cy: number, time: number, alpha = 1, scaleMul = 1, attackStart: number | null = null): { w: number; h: number } {
    const m = this.manifest;
    const def = m?.enemies?.[spriteKey];
    if (!m || !def) return { w: 80, h: 80 };
    const img = this.image(def.src);
    if (!img) return { w: 80, h: 80 };
    const cell = def.cell || 64;
    const rect = enemyFrameRect(def, time, attackStart);
    const size = cell * (def.scale ?? 1.5) * scaleMul;
    const bob = rect.phase === 'attack' ? 0 : Math.sin(time / 520 + cx * 0.05) * 2.2;
    const anchor = def.anchor || { x: 0.5, y: 0.5 };
    const footY = cy + (0.92 - anchor.y) * size;
    const ctx = this.ctx;
    // shadow under the sprite's anchor
    ctx.save();
    ctx.globalAlpha = 0.4 * alpha;
    ctx.fillStyle = '#04060f';
    ctx.beginPath();
    ctx.ellipse(cx, footY, size * 0.32, size * 0.09, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(img, rect.sx, rect.sy, rect.sw, rect.sh, Math.round(cx - anchor.x * size), Math.round(cy + bob - anchor.y * size), size * (rect.sw / cell), size * (rect.sh / cell));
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
    ctx.fillStyle = '#0a0e18';
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);

    const camX = Math.round(camera.x);
    const camY = Math.round(camera.y);
    const ts = m.tilesets[map.tileset];
    const tileImg = ts ? this.image(ts.src) : null;
    const cols = ts?.columns || 8;
    const srcTile = ts?.frameWidth || TILE;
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
            const sx = (def.index % cols) * srcTile;
            const sy = Math.floor(def.index / cols) * srcTile;
            ctx.drawImage(tileImg, sx, sy, srcTile, srcTile, x * TILE - camX, y * TILE - camY, TILE, TILE);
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
      const frame = ov?.frame ?? 0;
      const npcDef = ent.npcId ? db.npcs.find((n) => n.id === ent.npcId) : undefined;
      this.drawCharacter(npcDef?.sprite || ent.sprite || 'shopkeep', dir, frame, px, py);
    };

    const addEntity = (ent: MapEntity) => {
      const ov = input.entityOverrides?.[ent.id];
      const ex = ov ? ov.x : ent.x;
      const ey = ov ? ov.y : ent.y;
      const px = ex * TILE - camX;
      const py = ey * TILE - camY;
      if (px < -TILE * 4 || py < -TILE * 5 || px > VIEW_W + TILE * 3 || py > VIEW_H + TILE * 4) return;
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
            g.addColorStop(0, `rgba(120, 232, 255, ${0.42 + glow})`);
            g.addColorStop(1, 'rgba(120, 232, 255, 0)');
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
            g.addColorStop(0, '#b06be0');
            g.addColorStop(1, 'rgba(80, 30, 130, 0)');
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
      ctx.strokeStyle = 'rgba(255, 238, 180, 0.75)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(fx + (tx - fx) * Math.max(0, input.arrow.t - 0.18), fy + (ty - fy) * Math.max(0, input.arrow.t - 0.18));
      ctx.lineTo(px, py);
      ctx.stroke();
      ctx.fillStyle = '#fff6d8';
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
    l.fillStyle = `rgba(4, 7, 22, ${alpha})`;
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
      if (ent.kind === 'trigger' && ent.marker && !(ent.triggerFlag && state.flags[ent.triggerFlag])) {
        const cx = (ent.x + (ent.w || 1) / 2) * TILE - Math.round(camera.x);
        const cy = (ent.y + (ent.h || 1) / 2) * TILE - Math.round(camera.y);
        punchLight(cx, cy, 120, 0.86);
        cool.push({ x: cx, y: cy, r: 110 });
      }
    }
    void db;

    this.ctx.drawImage(this.lightCanvas, 0, 0);
    // Additive colored glows on top.
    this.ctx.save();
    this.ctx.globalCompositeOperation = 'lighter';
    for (const w of warm) {
      const g = this.ctx.createRadialGradient(w.x, w.y, 2, w.x, w.y, w.r);
      g.addColorStop(0, 'rgba(255, 160, 70, 0.20)');
      g.addColorStop(1, 'rgba(255, 140, 50, 0)');
      this.ctx.fillStyle = g;
      this.ctx.fillRect(w.x - w.r, w.y - w.r, w.r * 2, w.r * 2);
    }
    for (const c of cool) {
      const g = this.ctx.createRadialGradient(c.x, c.y, 2, c.x, c.y, c.r);
      g.addColorStop(0, 'rgba(120, 210, 255, 0.16)');
      g.addColorStop(1, 'rgba(120, 210, 255, 0)');
      this.ctx.fillStyle = g;
      this.ctx.fillRect(c.x - c.r, c.y - c.r, c.r * 2, c.r * 2);
    }
    this.ctx.restore();
  }

  // -------------------------------------------------------------------------
  // Battle rendering
  // -------------------------------------------------------------------------
  renderBattle(battle: BattleState, db: GameDb, state: GameState, time: number, targetUid?: string | null, enemyAttack?: { uid: string; start: number } | null): Array<{ uid: string; x: number; y: number; w: number; h: number }> {
    const ctx = this.ctx;
    ctx.imageSmoothingEnabled = false;
    const W = VIEW_W, H = VIEW_H;
    const boss = battle.background === 'boss';
    void state;

    const grad = ctx.createLinearGradient(0, 0, 0, H);
    if (boss) {
      grad.addColorStop(0, '#0c0a1f');
      grad.addColorStop(0.55, '#211539');
      grad.addColorStop(1, '#0b0a17');
    } else {
      grad.addColorStop(0, '#0c1626');
      grad.addColorStop(0.55, '#1a3040');
      grad.addColorStop(1, '#0c131c');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);

    // Distant arches / pillars for a dungeon chamber feel.
    for (let i = 0; i < 5; i++) {
      const x = 24 + i * 100;
      ctx.fillStyle = boss ? 'rgba(74, 44, 112, 0.35)' : 'rgba(56, 94, 110, 0.35)';
      ctx.beginPath();
      ctx.moveTo(x, 196);
      ctx.lineTo(x, 78);
      ctx.quadraticCurveTo(x + 40, 20, x + 80, 78);
      ctx.lineTo(x + 80, 196);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = boss ? 'rgba(140, 96, 200, 0.18)' : 'rgba(118, 172, 190, 0.16)';
      ctx.beginPath();
      ctx.arc(x + 40, 78, 34, Math.PI, 0);
      ctx.lineTo(x + 74, 84);
      ctx.lineTo(x + 6, 84);
      ctx.closePath();
      ctx.fill();
    }
    // Floor
    ctx.fillStyle = boss ? '#19142b' : '#14232c';
    ctx.fillRect(0, 186, W, H - 186);
    ctx.fillStyle = boss ? '#241b3c' : '#1b313d';
    ctx.beginPath();
    ctx.ellipse(322, 190, 250, 40, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = boss ? 'rgba(190, 140, 255, 0.2)' : 'rgba(140, 220, 230, 0.14)';
    ctx.lineWidth = 2;
    for (let i = 0; i < 4; i++) {
      ctx.beginPath();
      ctx.ellipse(322, 190, 230 - i * 42, 36 - i * 7, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    // Motes
    for (let i = 0; i < 18; i++) {
      const px = (i * 73 + Math.sin(time / 1400 + i) * 22 + 480) % 480;
      const py = 40 + ((i * 47 + Math.cos(time / 1700 + i * 2) * 14 + 900) % 170);
      ctx.fillStyle = boss ? 'rgba(207, 160, 255, 0.35)' : 'rgba(160, 230, 240, 0.28)';
      ctx.fillRect(Math.round(px), Math.round(py), 2, 2);
    }

    const alive = battle.enemies.filter((e) => e.alive);
    const n = alive.length;
    const hitboxes: Array<{ uid: string; x: number; y: number; w: number; h: number }> = [];
    alive.forEach((enemy, i) => {
      const cx = n === 1 ? 322 : 322 + (i - (n - 1) / 2) * 108;
      const cy = n === 1 ? 128 : 134 + (i % 2) * 10;
      const species = db.enemies.find((s) => s.id === enemy.speciesId);
      const spriteKey = species?.sprite || enemy.speciesId;
      const def = db.manifest.enemies?.[spriteKey];
      const drawSize = (def?.cell || 64) * (def?.scale ?? 1.5);
      // Ward or broken-state aura behind the sprite.
      if (enemy.ward) {
        const pulse = 0.5 + 0.5 * Math.sin(time / 300);
        ctx.save();
        const g = ctx.createRadialGradient(cx, cy, 8, cx, cy, drawSize * 0.72);
        g.addColorStop(0, 'rgba(170, 90, 255, 0.0)');
        g.addColorStop(0.62, `rgba(153, 84, 240, ${0.2 + pulse * 0.12})`);
        g.addColorStop(0.82, `rgba(92, 40, 180, ${0.32 + pulse * 0.12})`);
        g.addColorStop(1, 'rgba(60, 20, 120, 0)');
        ctx.fillStyle = g;
        ctx.beginPath();
        ctx.arc(cx, cy, drawSize * 0.74, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = `rgba(200, 150, 255, ${0.35 + pulse * 0.25})`;
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(cx, cy, drawSize * 0.56, time / 900, time / 900 + Math.PI * 1.3);
        ctx.stroke();
        ctx.restore();
      }
      if (targetUid === enemy.uid) {
        const s = drawSize * 0.6 + 6;
        ctx.save();
        ctx.strokeStyle = '#ffe08a';
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 4]);
        ctx.strokeRect(Math.round(cx - s), Math.round(cy - s), s * 2, s * 2);
        ctx.restore();
      }
      const attackStart = enemyAttack && enemyAttack.uid === enemy.uid ? enemyAttack.start : null;
      const size = this.drawEnemySprite(spriteKey, cx, cy, time, 1, 1, attackStart);
      hitboxes.push({ uid: enemy.uid, x: cx - size.w / 2, y: cy - size.h / 2, w: size.w, h: size.h });
    });
    // subtle vignette
    const vg = ctx.createRadialGradient(W / 2, H / 2, H * 0.45, W / 2, H / 2, H * 0.85);
    vg.addColorStop(0, 'rgba(0,0,0,0)');
    vg.addColorStop(1, 'rgba(0,0,0,0.45)');
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, W, H);
    return hitboxes;
  }
}

function cxLight(actor: ActorVisual | undefined, camX: number, camY: number): { x: number; y: number } {
  if (!actor) return { x: VIEW_W / 2, y: VIEW_H / 2 };
  // camX/camY are already rounded by the caller? Use the floats passed in; rounding only shifts by <1px.
  return { x: Math.round(actor.x * TILE + 16 - camX), y: Math.round(actor.y * TILE + 12 - camY) };
}
