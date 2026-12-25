/**
 * Battle scene layout and party animation planning (pure, unit-testable).
 *
 * The 480×320 battle canvas is split into two zones above the bottom HUD (y = 206):
 * party on the left, enemies on the right, both standing on the ground line taken from
 * the battle background floor (y = 176). The renderer draws exactly these spots and labels.
 */
import type { BattleState } from './battle';
import type { GameDb, GameState, SpriteDef } from './types';
import { walkFrameColumn } from './animation';
import { computeStats } from './stats';
import { characterName } from './state';

export const BATTLE_WIDTH = 480;
export const BATTLE_HEIGHT = 320;
/** Ground line on bg/battle.png: the grass/path floor above the foreground water and trees. */
export const BATTLE_GROUND_Y = 176;
/** Top of the bottom command/party HUD; all units and their labels stay above it. */
export const BATTLE_HUD_TOP = 206;
export const BATTLE_PARTY_ZONE = { left: 20, right: 182, center: 101 };
export const BATTLE_ENEMY_ZONE = { left: 280, right: 460, center: 370 };
export const PARTY_SPACING = 38;

export interface BattlePartySpot {
  id: string;
  index: number;
  x: number;
  footY: number;
  scale: number;
  dir: 'right';
  labelWidth: number;
}

/** Fixed party slots on the left: all four heroes stand in one row facing right. */
export function battlePartySpots(ids: string[]): BattlePartySpot[] {
  const n = Math.max(0, ids.length);
  if (!n) return [];
  const spacing = n <= 4 ? PARTY_SPACING : Math.max(20, 152 / (n - 1));
  const start = BATTLE_PARTY_ZONE.center - ((n - 1) * spacing) / 2;
  return ids.map((id, index) => ({
    id,
    index,
    x: Math.round(start + index * spacing),
    footY: BATTLE_GROUND_Y,
    scale: 1,
    dir: 'right',
    labelWidth: Math.max(32, Math.min(44, Math.floor(spacing) - 2)),
  }));
}

export interface BattleEnemyInput {
  uid: string;
  /** Manifest draw multiplier: 1.5 for normal enemies, 2.1 for the boss. */
  scale?: number;
  /** Source cell size in pixels (64). */
  cell?: number;
}

export interface BattleEnemySpot {
  uid: string;
  index: number;
  x: number;
  footY: number;
  scale: number;
  /** Drawn cell size in canvas pixels (64 × scale). */
  drawSize: number;
  /** Screen-space sprite width/height used for target boxes and hitboxes. */
  w: number;
  h: number;
  labelWidth: number;
}

/** Shrink the old 96 px monsters (134 px boss) so a full row fits on the right. */
export function battleEnemyScale(defScale: number | undefined, count: number): number {
  const base = (defScale ?? 1.5) > 1.5 ? 1.25 : 0.9;
  const cap = count <= 1 ? 1.25 : count === 2 ? 0.95 : count === 3 ? 0.9 : count === 4 ? 0.8 : count === 5 ? 0.68 : 0.6;
  return Math.min(base, cap);
}

/**
 * Enemy slots on the right, in one row (row or two rows both allowed; one row keeps every
 * name/HP label under its own monster visible without overlapping the monster in front).
 * Uses the full enemy count so surviving enemies keep their slot when a neighbour falls.
 */
export function battleEnemySpots(enemies: BattleEnemyInput[]): BattleEnemySpot[] {
  const n = enemies.length;
  if (!n) return [];
  const width = BATTLE_ENEMY_ZONE.right - BATTLE_ENEMY_ZONE.left;
  const slot = width / n;
  // A solo boss gets room for its full name; crowded rows get compact labels.
  const labelCap = n === 1 ? 110 : 76;
  const labelWidth = Math.max(28, Math.min(labelCap, Math.floor(slot) - 4));
  return enemies.map((enemy, index) => {
    // The 480x320 layout always uses the 64px logical cell, whatever the source cell size
    // (32-bit sheets use 128px source cells and draw into the same on-screen slot).
    const cell = 64;
    // Also cap by slot width so neighbouring sprite boxes never overlap in a full row.
    const maxBySlot = Math.max(0.4, (slot - 6) / cell);
    const scale = Math.min(battleEnemyScale(enemy.scale, n), maxBySlot);
    const drawSize = cell * scale;
    return {
      uid: enemy.uid,
      index,
      x: Math.round(BATTLE_ENEMY_ZONE.left + slot * (index + 0.5)),
      footY: BATTLE_GROUND_Y,
      scale,
      drawSize,
      w: drawSize * 0.74,
      h: drawSize * 0.86,
      labelWidth,
    };
  });
}

/** Slot inputs for a live battle: every enemy (alive or fallen) keeps its fixed spot. */
export function battleEnemySpotsForBattle(db: GameDb, battle: Pick<BattleState, 'enemies'>): BattleEnemySpot[] {
  return battleEnemySpots(
    battle.enemies.map((enemy) => {
      const species = db.enemies.find((s) => s.id === enemy.speciesId);
      const def = db.manifest.enemies?.[species?.sprite || enemy.speciesId];
      return {
        uid: enemy.uid,
        scale: def?.scale,
        cell: def?.cell || def?.frameWidth || 64,
      };
    }),
  );
}

export interface EnemyBounds {
  left: number;
  right: number;
  top: number;
  bottom: number;
  labelBottom: number;
}

/** Bounding box used by tests to prove enemies stay inside the canvas and above the HUD. */
export function battleEnemyBounds(spot: BattleEnemySpot): EnemyBounds {
  const half = spot.drawSize / 2;
  return {
    left: spot.x - half,
    right: spot.x + half,
    top: spot.footY - spot.drawSize,
    bottom: spot.footY,
    labelBottom: spot.footY + 2 + 23,
  };
}

export interface PartyBattleAnimState {
  /** Party member currently acting (steps forward, cycles the 8-frame walk sheet). */
  active?: { id: string; start: number; kind?: string } | null;
  /** Start time of the hurt reaction per party member id. */
  hurt?: Record<string, number>;
}

/** Party wait animation: a slow breathing walk cycle; acting: the full-speed 8-frame cycle. */
export function partyBattleFrame(def: SpriteDef | null | undefined, timeMs: number, mode: 'idle' | 'act', index = 0): number {
  if (mode === 'act') return walkFrameColumn(def, timeMs + index * 23, true);
  return walkFrameColumn(def, timeMs * 0.25 + index * 73, true);
}

export const PARTY_HURT_SHAKE_MS = 320;

export interface PartyRenderItem {
  id: string;
  name: string;
  spriteKey: string;
  frame: number;
  dir: 'right';
  x: number;
  footY: number;
  scale: number;
  advanceX: number;
  shakeX: number;
  bobY: number;
  hp: number;
  maxHp: number;
  hpPct: number;
  fallen: boolean;
  active: boolean;
  alpha: number;
  labelWidth: number;
}

/**
 * Data the battle renderer draws for the whole party: all party members, always present,
 * facing right on the left side, with resolved walk frames, action/hurt motion and HP.
 */
export function partyBattleRenderList(
  db: GameDb,
  state: GameState,
  timeMs: number,
  anim: PartyBattleAnimState | null = null,
): PartyRenderItem[] {
  const spots = battlePartySpots(state.party.map((m) => m.id));
  return state.party.map((member, index) => {
    const spot = spots[index];
    const def = db.characters.find((c) => c.id === member.id);
    const spriteKey = def?.sprite || member.id;
    const spriteDef = db.manifest.sprites?.[spriteKey];
    const stats = computeStats(db, state, member.id);
    const active = Boolean(anim?.active && anim.active.id === member.id);
    const frame = partyBattleFrame(spriteDef, timeMs, active ? 'act' : 'idle', index);
    const hurtStart = anim?.hurt?.[member.id];
    const hurtElapsed = hurtStart != null ? timeMs - hurtStart : Number.POSITIVE_INFINITY;
    const shakeX = hurtElapsed >= 0 && hurtElapsed < PARTY_HURT_SHAKE_MS ? Math.sin(hurtElapsed / 26) * 2.5 : 0;
    const advanceX = active && anim?.active ? Math.min(10, Math.max(0, (timeMs - anim.active.start) / 110) * 10) : 0;
    const bobY = active ? 0 : Math.round(Math.sin(timeMs / 460 + index * 1.7));
    const maxHp = Math.max(1, stats.maxHp);
    const hp = Math.max(0, Math.min(maxHp, member.hp));
    const fallen = member.hp <= 0;
    return {
      id: member.id,
      name: characterName(db, member.id),
      spriteKey,
      frame,
      dir: 'right',
      x: spot.x,
      footY: spot.footY,
      scale: spot.scale,
      advanceX,
      shakeX,
      bobY,
      hp,
      maxHp,
      hpPct: Math.round((hp / maxHp) * 100),
      fallen,
      active,
      alpha: fallen ? 0.45 : 1,
      labelWidth: spot.labelWidth,
    };
  });
}
