/**
 * Server-side loot roll for a delve chest. Pure function: the caller passes the run RNG,
 * so the same RNG stream always produces the same rolls (unit tested).
 */
import type { LootEntry, LootKind } from '../../shared/delve.ts';

export interface LootPoolEntry {
  id: string;
  price?: number;
}

export interface LootPool {
  items: LootPoolEntry[];
  equipment: LootPoolEntry[];
  tools: string[];
}

export interface LootRollOptions {
  /** Chance that a chest rolls two entries instead of one. Default 0.45. */
  doubleChance?: number;
}

function weightedPick<T>(rng: () => number, entries: T[], weight: (entry: T) => number): T {
  let total = 0;
  for (const e of entries) total += Math.max(0.0001, weight(e));
  let roll = Math.max(0, Math.min(0.999999, rng())) * total;
  for (const e of entries) {
    roll -= Math.max(0.0001, weight(e));
    if (roll <= 0) return e;
  }
  return entries[entries.length - 1];
}

/**
 * Roll the contents of one loot spot.
 * - 1 entry normally, 2 entries with `doubleChance`.
 * - Kind weights among the kinds available: consumable item 50, equipment 42, tool 8.
 * - Cheap items and equipment are more common: weight = max(1, base - price).
 * - Consumables can come in pairs; equipment and tools are always 1.
 * - Duplicate ids merge into one entry with a summed count.
 * Names are added by the room from data/*.json; entries never leave the data pools.
 */
export function rollLoot(rng: () => number, pool: LootPool, opts: LootRollOptions = {}): LootEntry[] {
  const out: LootEntry[] = [];
  const add = (kind: LootKind, id: string, count: number) => {
    const existing = out.find((e) => e.kind === kind && e.id === id);
    if (existing) existing.count += count;
    else out.push({ id, kind, count });
  };
  const kinds: LootKind[] = [];
  const kindWeight: Record<LootKind, number> = { item: 50, equipment: 42, tool: 8 };
  if (pool.items.length) kinds.push('item');
  if (pool.equipment.length) kinds.push('equipment');
  if (pool.tools.length) kinds.push('tool');
  if (!kinds.length) return out;

  const doubleChance = opts.doubleChance ?? 0.45;
  const entryCount = rng() < doubleChance ? 2 : 1;
  for (let i = 0; i < entryCount; i++) {
    const kind = weightedPick(rng, kinds, (k) => kindWeight[k]);
    if (kind === 'item') {
      const item = weightedPick(rng, pool.items, (it) => Math.max(1, 44 - (it.price ?? 10)));
      add('item', item.id, rng() < 0.35 ? 2 : 1);
    } else if (kind === 'equipment') {
      const equip = weightedPick(rng, pool.equipment, (it) => Math.max(1, 124 - (it.price ?? 40)));
      add('equipment', equip.id, 1);
    } else {
      const id = pool.tools[Math.min(pool.tools.length - 1, Math.floor(Math.max(0, Math.min(0.999999, rng())) * pool.tools.length))];
      add('tool', id, 1);
    }
  }
  return out;
}

/** Add up the total item count in a loot list. */
export function lootCount(loot: LootEntry[]): number {
  return loot.reduce((n, e) => n + e.count, 0);
}
