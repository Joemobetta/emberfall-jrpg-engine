/** NPC helpers: lookup, schedule by time of day, dialogue resolution. */
import type { GameDb, GameState, NpcDef, NpcScheduleEntry } from './types';
import { pickDialogue, type ConditionContext } from './state';

export function findNpc(db: GameDb, npcId: string | undefined | null): NpcDef | undefined {
  if (!npcId) return undefined;
  return (db.npcs || []).find((n) => n.id === npcId);
}

/** Resolve an NPC's dialogue reference (string or conditional branches). */
export function npcDialogueFor(db: GameDb, npc: NpcDef, state: GameState, extra: ConditionContext = {}): string | null {
  return pickDialogue(npc.dialogue as unknown, state, extra);
}

/** "HH:MM" or "H:MM" to minutes after midnight; invalid returns null. */
export function timeToMinutes(value: string | undefined | null): number | null {
  if (!value) return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(value).trim());
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) return null;
  return h * 60 + min;
}

/** True when clock (minutes) is inside [from, to); ranges crossing midnight are supported. */
export function inTimeRange(clock: number, from: string, to: string): boolean {
  const a = timeToMinutes(from);
  const b = timeToMinutes(to);
  if (a === null || b === null) return false;
  if (a === b) return true;
  if (a < b) return clock >= a && clock < b;
  return clock >= a || clock < b;
}

/**
 * Schedule entry active at the given time of day. Accepts "HH:MM".
 * When nothing matches, returns the home tile as a fallback entry with no time range.
 */
export function scheduleAt(npc: NpcDef, time: string): NpcScheduleEntry | null {
  const clock = timeToMinutes(time);
  if (clock !== null) {
    const rows = npc.schedule || [];
    const active = rows.find((row) => inTimeRange(clock, row.from, row.to));
    if (active) return active;
  }
  if (npc.home) {
    return {
      from: '00:00',
      to: '23:59',
      mapId: npc.home.mapId,
      x: npc.home.x,
      y: npc.home.y,
      facing: npc.home.facing,
      activity: 'At home',
    };
  }
  return null;
}

/** Short label used by editor previews and docs. */
export function describeNpcDialogue(npc: NpcDef): string {
  if (typeof npc.dialogue === 'string') return npc.dialogue;
  const branches = npc.dialogue?.branches?.length || 0;
  return `${npc.dialogue?.default || 'none'}${branches ? ` (+${branches} branch${branches === 1 ? '' : 'es'})` : ''}`;
}
