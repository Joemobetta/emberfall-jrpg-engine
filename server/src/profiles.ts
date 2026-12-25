/**
 * In-memory guest profiles: extracted loot goes into the player's items.
 * Stage placeholder until real accounts/login exist; profiles reset when the process restarts.
 */
import type { LootEntry } from '../../shared/delve.ts';

const profiles = new Map<string, Record<string, number>>();

export function getProfileItems(guestId: string): Record<string, number> {
  return { ...(profiles.get(guestId) || {}) };
}

/** Add kept loot to the guest's item tally and return the new tally. */
export function addProfileLoot(guestId: string, loot: LootEntry[]): Record<string, number> {
  const next = getProfileItems(guestId);
  for (const entry of loot) {
    if (entry.count <= 0) continue;
    next[entry.id] = (next[entry.id] || 0) + entry.count;
  }
  profiles.set(guestId, next);
  return { ...next };
}

/** Test helper: clear every in-memory profile. */
export function resetProfiles(): void {
  profiles.clear();
}
