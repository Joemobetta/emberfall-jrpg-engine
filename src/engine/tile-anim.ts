/**
 * Map tile animation data and timing (pure, unit-testable).
 *
 * One small layer for every animated tile: water ripples/glints and lamp fire/glow.
 * Which tiles are water or fire comes from the tileset data (`animations`);
 * lamp positions come from map data (`lamps`), lit torch objects and fire tiles.
 * Add more animated tiles later by data only: list their tile ids/indices under a
 * tileset animation kind, or add `lamps: [{ x, y, kind, radius }]` to a map.
 */
import type { GameMap, MapLampDef, MapObject, TileCell, TilesetRuntimeDef } from './types';

/** Shared water clock: every water tile on screen uses this same cycle. */
export const WATER_CYCLE_MS = 1600;
export const WATER_STEPS = 4;
/** Lamp flicker loop: irregular value steps with smooth in-betweens. */
export const LAMP_FLICKER_CYCLE_MS = 2400;
export const LAMP_FLICKER_STEP_MS = 100;
export const LAMP_FLICKER_STEPS = LAMP_FLICKER_CYCLE_MS / LAMP_FLICKER_STEP_MS;
/** Steady lamp brightness used when reduced motion is requested. */
export const LAMP_REST_FLICKER = 0.86;

export type TileLayerName = 'ground' | 'detail' | 'overlay';
export type TileAnimKind = 'water' | 'fire' | string;

export interface MapWaterTile {
  x: number;
  y: number;
  layer: TileLayerName;
  tileId: string;
}

export interface MapLampSource {
  id: string;
  kind: 'lantern' | 'torch' | 'brazier' | 'fireplace';
  x: number;
  y: number;
  radius: number;
  seed: number;
  source: 'map' | 'object' | 'tile';
  tileId?: string;
}

export interface MapTileAnimData {
  water: MapWaterTile[];
  lamps: MapLampSource[];
}

export interface TileAnimFrame {
  /** Clock time used for drawing (0 under reduced motion, so effects hold still). */
  timeMs: number;
  reducedMotion: boolean;
  /** False when the tile animation overlay must not be drawn. */
  waterActive: boolean;
  /** 0..1 position in the shared water loop. */
  waterPhase: number;
  /** Quantised ripple step 0..WATER_STEPS-1. */
  waterStep: number;
  cycleMs: number;
}

/** Positive modulo clock wrapper: wrapping past a cycle or going negative gives the same phase. */
export function wrapClock(timeMs: number, cycleMs: number): number {
  if (!(cycleMs > 0)) return 0;
  const t = Number.isFinite(timeMs) ? timeMs : 0;
  return ((t % cycleMs) + cycleMs) % cycleMs;
}

export function waterPhaseAt(timeMs: number, reducedMotion = false): number {
  if (reducedMotion) return 0;
  return wrapClock(timeMs, WATER_CYCLE_MS) / WATER_CYCLE_MS;
}

export function waterStepAt(timeMs: number, reducedMotion = false): number {
  if (reducedMotion) return 0;
  return Math.min(WATER_STEPS - 1, Math.floor(waterPhaseAt(timeMs) * WATER_STEPS));
}

/** Browser motion preference; false in Node/tests and when the API is missing. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** One shared clock value per frame for all water and lamp drawing. */
export function makeTileAnimFrame(timeMs: number, reducedMotion = false): TileAnimFrame {
  if (reducedMotion) {
    return { timeMs: 0, reducedMotion: true, waterActive: false, waterPhase: 0, waterStep: 0, cycleMs: WATER_CYCLE_MS };
  }
  const safeTime = Number.isFinite(timeMs) ? timeMs : 0;
  const waterPhase = waterPhaseAt(safeTime);
  return {
    timeMs: safeTime,
    reducedMotion: false,
    waterActive: true,
    waterPhase,
    waterStep: Math.min(WATER_STEPS - 1, Math.floor(waterPhase * WATER_STEPS)),
    cycleMs: WATER_CYCLE_MS,
  };
}

function hash32(n: number): number {
  let x = Math.imul(n ^ (n >>> 16), 0x45d9f3b);
  x = Math.imul(x ^ (x >>> 16), 0x45d9f3b);
  return (x ^ (x >>> 16)) >>> 0;
}

function hash01(seed: number, step: number): number {
  return hash32((Math.imul(seed | 0, 374761393) + Math.imul(step | 0, 668265263)) | 0) / 4294967295;
}

/** Deterministic seed from a lamp id or tile position. */
export function lampSeed(idOrX: string | number, y = 0): number {
  if (typeof idOrX === 'string') {
    let h = 2166136261;
    for (let i = 0; i < idOrX.length; i++) {
      h ^= idOrX.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h ^ Math.imul(y + 1, 2654435761)) >>> 0;
  }
  return (Math.imul(idOrX | 0, 73856093) ^ Math.imul(y | 0, 19349663)) >>> 0;
}

/**
 * Irregular, looping lamp brightness in [0.62, 1.0].
 * Deterministic by seed; loops exactly every LAMP_FLICKER_CYCLE_MS and holds still
 * at LAMP_REST_FLICKER when reduced motion is on.
 */
export function lampFlicker(timeMs: number, seed = 0, reducedMotion = false): number {
  if (reducedMotion) return LAMP_REST_FLICKER;
  const wrapped = wrapClock(timeMs, LAMP_FLICKER_CYCLE_MS);
  const pos = (wrapped / LAMP_FLICKER_CYCLE_MS) * LAMP_FLICKER_STEPS;
  const step = Math.floor(pos);
  const f = pos - step;
  const a = hash01(seed, step % LAMP_FLICKER_STEPS);
  const b = hash01(seed, (step + 1) % LAMP_FLICKER_STEPS);
  const smooth = f * f * (3 - 2 * f);
  const noisy = a + (b - a) * smooth; // 0..1, new target every 100 ms
  const slow = 0.5 + 0.5 * Math.sin((wrapped / LAMP_FLICKER_CYCLE_MS) * Math.PI * 2 * 2 + (seed % 29) * 0.41);
  return 0.62 + noisy * 0.24 + slow * 0.14;
}

/** Sideways flame lean and glow drift in [-1, 1]; same loop/period as the flicker. */
export function lampSway(timeMs: number, seed = 0, reducedMotion = false): number {
  if (reducedMotion) return 0;
  const wrapped = wrapClock(timeMs, LAMP_FLICKER_CYCLE_MS);
  const pos = (wrapped / LAMP_FLICKER_CYCLE_MS) * LAMP_FLICKER_STEPS;
  const step = Math.floor(pos);
  const f = pos - step;
  const a = hash01((seed + 7919) | 0, step % LAMP_FLICKER_STEPS) * 2 - 1;
  const b = hash01((seed + 7919) | 0, (step + 1) % LAMP_FLICKER_STEPS) * 2 - 1;
  const smooth = f * f * (3 - 2 * f);
  return a + (b - a) * smooth;
}

/** Tile ids listed for one animation kind in tileset data (accepts ids or tile indices). */
export function animationTileIds(
  tileset: Pick<TilesetRuntimeDef, 'animations' | 'tiles'> | null | undefined,
  kind: TileAnimKind,
): string[] {
  const raw = tileset?.animations?.[kind];
  if (!Array.isArray(raw)) return [];
  const byIndex = new Map<number, string>();
  for (const [id, def] of Object.entries(tileset?.tiles || {})) {
    if (def && typeof def.index === 'number') byIndex.set(def.index, id);
  }
  const out: string[] = [];
  for (const entry of raw) {
    let id: string | null = null;
    if (typeof entry === 'string') {
      id = tileset?.tiles?.[entry] ? entry : null;
    } else if (typeof entry === 'number') {
      id = byIndex.get(entry) ?? null;
    }
    if (id && !out.includes(id)) out.push(id);
  }
  return out;
}

export function animatedTileIdSet(
  tileset: Pick<TilesetRuntimeDef, 'animations' | 'tiles'> | null | undefined,
  kind: TileAnimKind,
): Set<string> {
  return new Set(animationTileIds(tileset, kind));
}

const LAYERS: TileLayerName[] = ['ground', 'detail', 'overlay'];

export function defaultLampRadius(kind: MapLampSource['kind']): number {
  switch (kind) {
    case 'brazier':
      return 94;
    case 'fireplace':
      return 104;
    case 'torch':
      return 86;
    default:
      return 78;
  }
}

function lampKindForTile(tileId: string): MapLampSource['kind'] {
  if (/brazier/i.test(tileId)) return 'brazier';
  if (/torch/i.test(tileId)) return 'torch';
  return 'fireplace';
}

/**
 * Read every animated tile and lamp for one map from data:
 * - water tiles from tileset `animations.water` in ground/detail/overlay,
 * - map lamps from `map.lamps` (visual-only entries),
 * - fire tiles from tileset `animations.fire`,
 * - lit torch objects from the effective map objects.
 */
export function collectMapTileAnimData(
  map: Pick<GameMap, 'width' | 'height' | 'layers' | 'lamps' | 'objects'>,
  tileset: Pick<TilesetRuntimeDef, 'animations' | 'tiles'> | null | undefined,
  objects: Array<Pick<MapObject, 'id' | 'kind' | 'x' | 'y'> & { lit?: boolean; radius?: number }> = map.objects || [],
): MapTileAnimData {
  const waterIds = animatedTileIdSet(tileset, 'water');
  const fireIds = animatedTileIdSet(tileset, 'fire');
  const water: MapWaterTile[] = [];
  const lamps: MapLampSource[] = [];
  const seenLamps = new Set<string>();
  const addLamp = (lamp: MapLampSource) => {
    if (seenLamps.has(lamp.id)) return;
    seenLamps.add(lamp.id);
    lamps.push(lamp);
  };

  const width = Math.max(0, Math.floor(map.width || 0));
  if (width > 0) {
    for (const layer of LAYERS) {
      const cells: TileCell[] = map.layers?.[layer] || [];
      for (let i = 0; i < cells.length; i++) {
        const tileId = cells[i];
        if (!tileId) continue;
        const x = i % width;
        const y = Math.floor(i / width);
        if (waterIds.has(tileId)) water.push({ x, y, layer, tileId });
        if (fireIds.has(tileId)) {
          const kind = lampKindForTile(tileId);
          const id = `tile:${layer}:${x}:${y}:${tileId}`;
          addLamp({
            id,
            kind,
            x,
            y,
            radius: defaultLampRadius(kind),
            seed: lampSeed(id, x * 131 + y * 17),
            source: 'tile',
            tileId,
          });
        }
      }
    }
  }

  for (const def of (map.lamps || []) as MapLampDef[]) {
    if (!def || def.lit === false) continue;
    if (!Number.isFinite(def.x) || !Number.isFinite(def.y)) continue;
    const kind: MapLampSource['kind'] = def.kind || 'lantern';
    const id = def.id || `lamp:${def.x}:${def.y}`;
    addLamp({
      id,
      kind,
      x: def.x,
      y: def.y,
      radius: typeof def.radius === 'number' && def.radius > 0 ? def.radius : defaultLampRadius(kind),
      seed: typeof def.seed === 'number' ? def.seed : lampSeed(id, def.x * 131 + def.y * 17),
      source: 'map',
    });
  }

  for (const obj of objects || []) {
    if (!obj || obj.kind !== 'torch' || !obj.lit) continue;
    const id = `object:${obj.id || `${obj.x}:${obj.y}`}`;
    addLamp({
      id,
      kind: 'torch',
      x: obj.x,
      y: obj.y,
      radius: typeof obj.radius === 'number' && obj.radius > 0 ? obj.radius : defaultLampRadius('torch'),
      seed: lampSeed(id, obj.x * 131 + obj.y * 17),
      source: 'object',
    });
  }

  return { water, lamps };
}
