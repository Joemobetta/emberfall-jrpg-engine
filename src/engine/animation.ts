/**
 * Frame selection for character walk cycles and enemy sprite animation.
 *
 * Everything here is pure: the map renderer, the battle renderer and the game loop all call
 * these helpers, so the frame math follows `data/art-manifest.json` and can be unit-tested
 * without a browser canvas.
 */
import type { Dir, EnemySpriteDef, SpriteDef } from './types';

export interface Cell {
  col: number;
  row: number;
}

/** A full walk cycle takes this long, whatever the number of frames per direction. */
export const WALK_CYCLE_MS = 320;
export const WALK_MIN_COLUMNS = 2;
export const WALK_MAX_COLUMNS = 16;
/** Enemy idle animation speed (per frame) and attack playback speed (per frame). */
export const ENEMY_IDLE_FRAME_MS = 320;
export const ENEMY_ATTACK_FRAME_MS = 90;

type WalkDef = Pick<SpriteDef, 'columns'> & { animFrames?: number[] };

/**
 * Walk-cycle columns. `columns` is the number of frames per direction (2..16). When
 * `animFrames` is given it picks the columns; otherwise every column 0..columns-1 is used.
 */
export function walkColumns(def: WalkDef | null | undefined): number[] {
  if (!def) return [0];
  const columns = Math.max(1, Math.trunc(Number(def.columns) || 1));
  const all = Array.from({ length: columns }, (_, i) => i);
  if (!Array.isArray(def.animFrames) || !def.animFrames.length) return all;
  const valid = def.animFrames
    .map((n) => Math.trunc(Number(n)))
    .filter((n) => Number.isInteger(n) && n >= 0 && n < columns);
  const unique = [...new Set(valid)];
  return unique.length ? unique : all;
}

/**
 * The walk column at `timeMs`. The loop always spans WALK_CYCLE_MS, so a 2-frame, 4-frame,
 * 8-frame or 16-frame sheet plays one full cycle in the same time. Idle returns the first
 * walk column (column 0 on a normal sheet).
 */
export function walkFrameColumn(def: WalkDef | null | undefined, timeMs: number, moving: boolean): number {
  const frames = walkColumns(def);
  if (!moving || frames.length <= 1) return frames[0] ?? 0;
  const t = Number.isFinite(timeMs) ? timeMs : 0;
  const phase = ((t % WALK_CYCLE_MS) + WALK_CYCLE_MS) % WALK_CYCLE_MS;
  const index = Math.min(frames.length - 1, Math.floor((phase / WALK_CYCLE_MS) * frames.length));
  return frames[index];
}

export interface CharacterFrame {
  col: number;
  row: number;
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

type CharacterDef = Pick<SpriteDef, 'frameWidth' | 'frameHeight' | 'columns'> & { rowOrder?: Dir[] };

/** Source rectangle of one character frame: `frame` is a column index, `dir` picks the row. */
export function characterFrame(def: CharacterDef | null | undefined, dir: Dir, frame: number): CharacterFrame {
  const sw = Number(def?.frameWidth) || 32;
  const sh = Number(def?.frameHeight) || 48;
  const columns = Math.max(1, Math.trunc(Number(def?.columns) || 1));
  const col = ((Math.trunc(Number(frame) || 0) % columns) + columns) % columns;
  const order: Dir[] = Array.isArray(def?.rowOrder) && def!.rowOrder.length ? def!.rowOrder : ['down', 'left', 'right', 'up'];
  const rowIndex = order.indexOf(dir);
  const row = rowIndex >= 0 ? rowIndex : 0;
  return { col, row, sx: col * sw, sy: row * sh, sw, sh };
}

type EnemyDef = Partial<Pick<EnemySpriteDef, 'columns' | 'rows' | 'col' | 'row' | 'frameCount' | 'frames' | 'idleFrames' | 'attackFrames' | 'frameWidth' | 'frameHeight' | 'cell'>>;

/**
 * Cells that belong to one enemy. A single-frame enemy is just `{ col, row }`. With
 * `frameCount > 1` the frames are consecutive cells across the starting row (`col + i`),
 * unless `frames` lists the cells explicitly.
 */
export function enemyFrameCells(def: EnemyDef | null | undefined): Cell[] {
  if (!def) return [{ col: 0, row: 0 }];
  const columns = Math.max(1, Math.trunc(Number(def.columns) || 4));
  const rows = Math.max(1, Math.trunc(Number(def.rows) || 2));
  if (Array.isArray(def.frames) && def.frames.length) {
    const list = def.frames
      .filter((c) => c && Number.isInteger(c.col) && Number.isInteger(c.row) && c.col >= 0 && c.row >= 0 && c.col < columns && c.row < rows)
      .map((c) => ({ col: c.col, row: c.row }));
    if (list.length) return list;
  }
  const count = Math.max(1, Math.trunc(Number(def.frameCount) || 1));
  const startCol = Math.max(0, Math.trunc(Number(def.col) || 0));
  const startRow = Math.min(rows - 1, Math.max(0, Math.trunc(Number(def.row) || 0)));
  const cells: Cell[] = [];
  for (let i = 0; i < count; i++) {
    cells.push({ col: Math.min(columns - 1, startCol + i), row: startRow });
  }
  return cells;
}

function frameSequence(list: number[] | undefined, count: number): number[] {
  const all = Array.from({ length: count }, (_, i) => i);
  if (!Array.isArray(list) || !list.length) return all;
  const valid = [...new Set(list.map((n) => Math.trunc(Number(n))).filter((n) => Number.isInteger(n) && n >= 0 && n < count))];
  return valid.length ? valid : all;
}

export interface EnemyAnimFrame {
  cell: Cell;
  /** Index inside the enemy's frame list (0..frameCount-1). */
  frame: number;
  phase: 'idle' | 'attack';
}

/**
 * The enemy frame at `timeMs`.
 * - Idle: loops through the idle frames (all frames unless `idleFrames` is set), one frame per
 *   ENEMY_IDLE_FRAME_MS.
 * - Attack: when `attackStartMs` is set, the attack frames (all frames unless `attackFrames` is
 *   set) play once, in order, one frame per ENEMY_ATTACK_FRAME_MS. After the last attack frame
 *   the enemy returns to its idle loop.
 * - A single-frame enemy always returns its one cell, exactly like the old fixed frame.
 */
export function enemyFrameAt(def: EnemyDef | null | undefined, timeMs: number, attackStartMs: number | null = null): EnemyAnimFrame {
  const cells = enemyFrameCells(def);
  if (cells.length <= 1) return { cell: cells[0] ?? { col: 0, row: 0 }, frame: 0, phase: 'idle' };
  const t = Number.isFinite(timeMs) ? timeMs : 0;
  if (attackStartMs != null && Number.isFinite(attackStartMs)) {
    const elapsed = t - attackStartMs;
    if (elapsed >= 0) {
      const seq = frameSequence(def?.attackFrames, cells.length);
      const step = Math.floor(elapsed / ENEMY_ATTACK_FRAME_MS);
      if (step < seq.length) {
        const frame = seq[step];
        return { cell: cells[frame], frame, phase: 'attack' };
      }
    }
  }
  const idle = frameSequence(def?.idleFrames, cells.length);
  const pos = ((Math.floor(Math.max(0, t) / ENEMY_IDLE_FRAME_MS) % idle.length) + idle.length) % idle.length;
  const frame = idle[pos];
  return { cell: cells[frame], frame, phase: 'idle' };
}

export interface EnemyFrameRect {
  col: number;
  row: number;
  frame: number;
  phase: 'idle' | 'attack';
  sx: number;
  sy: number;
  sw: number;
  sh: number;
}

/** Source rectangle the battle/map renderer draws for an enemy at `timeMs`. */
export function enemyFrameRect(def: EnemyDef | null | undefined, timeMs: number, attackStartMs: number | null = null): EnemyFrameRect {
  const sw = Number(def?.frameWidth) || Number(def?.cell) || 64;
  const sh = Number(def?.frameHeight) || Number(def?.cell) || 64;
  const anim = enemyFrameAt(def, timeMs, attackStartMs);
  return { col: anim.cell.col, row: anim.cell.row, frame: anim.frame, phase: anim.phase, sx: anim.cell.col * sw, sy: anim.cell.row * sh, sw, sh };
}
