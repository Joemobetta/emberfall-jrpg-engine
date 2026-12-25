import { describe, expect, it } from 'vitest';
import { MOVE_RATE, checkMoveRate, trimMoveHistory } from '../../shared/delve';
import { hashSeed, makeRng } from '../../src/engine/rng';
// Server-side rule modules are plain TypeScript and can be tested directly.
import { rollLoot, lootCount } from '../../server/src/loot';
import { delveSpawnEnemies, loadDelveContent, withLootNames } from '../../server/src/data';

describe('movement rate check', () => {
  it('accepts the first step and steps spaced at the client walk speed', () => {
    expect(checkMoveRate([], 1000)).toEqual({ ok: true });
    expect(checkMoveRate([1000], 1170)).toEqual({ ok: true });
    // Three steps in the 400 ms window are allowed (client steps every 170 ms).
    expect(checkMoveRate([1000, 1170], 1340)).toEqual({ ok: true });
    // After the window slides, the next step is fine again.
    expect(checkMoveRate([1000, 1170, 1340], 1510)).toEqual({ ok: true });
    expect(checkMoveRate([1000, 1170, 1340], 1600)).toEqual({ ok: true });
  });

  it('rejects a step that comes faster than the minimum interval', () => {
    expect(checkMoveRate([1000], 1040)).toEqual({ ok: false, reason: 'too-fast' });
    expect(checkMoveRate([1000], 1069)).toEqual({ ok: false, reason: 'too-fast' });
    expect(checkMoveRate([1000], 1070)).toEqual({ ok: true });
    // A teleport burst (4 messages in one millisecond) is cut off after the first.
    const burst = checkMoveRate([1000], 1000);
    expect(burst.ok).toBe(false);
  });

  it('rejects a fourth step inside the sliding window (speed hack)', () => {
    // 4 steps at 80 ms spacing: each gap passes the minimum interval, but the 4th is too many.
    const history = [1000, 1080, 1160];
    expect(checkMoveRate(history, 1240)).toEqual({ ok: false, reason: 'too-many' });
    // Once the oldest step leaves the window, the step is allowed again.
    expect(checkMoveRate(history, 1401)).toEqual({ ok: true });
  });

  it('uses the documented defaults', () => {
    expect(MOVE_RATE.windowMs).toBe(400);
    expect(MOVE_RATE.maxSteps).toBe(3);
    expect(MOVE_RATE.minIntervalMs).toBe(70);
  });

  it('trimMoveHistory keeps only steps inside the window', () => {
    expect(trimMoveHistory([1000, 1100, 1200, 1300, 1400], 1410)).toEqual([1100, 1200, 1300, 1400]);
    expect(trimMoveHistory([1000, 1100, 1200], 1300)).toEqual([1000, 1100, 1200]);
    expect(trimMoveHistory([0, 100, 200, 300], 550)).toEqual([200, 300]);
    // Entries exactly windowMs old are no longer relevant for the next check.
    expect(trimMoveHistory([100, 200, 500, 600], 900)).toEqual([600]);
    expect(trimMoveHistory([100, 200, 500, 600], 1010)).toEqual([]);
  });
});

describe('server loot roll', () => {
  const content = loadDelveContent();

  it('is deterministic for a seed and stream name', () => {
    const a = rollLoot(makeRng(hashSeed('loot:seed-a')), content.lootPool);
    const b = rollLoot(makeRng(hashSeed('loot:seed-a')), content.lootPool);
    expect(a).toEqual(b);
    const c = rollLoot(makeRng(hashSeed('loot:seed-b')), content.lootPool);
    expect(JSON.stringify(c)).not.toBe(JSON.stringify(a));
  });

  it('only rolls ids that exist in data/items, data/equipment or data/tools', () => {
    const items = new Set(content.items.map((i) => i.id));
    const equipment = new Set(content.equipment.map((e) => e.id));
    const tools = new Set(content.tools.map((t) => t.id));
    const seenKinds = new Set<string>();
    const seenIds = new Set<string>();
    for (let i = 0; i < 160; i++) {
      const entries = rollLoot(makeRng(hashSeed(`roll-${i}`)), content.lootPool);
      expect(entries.length).toBeGreaterThanOrEqual(1);
      expect(entries.length).toBeLessThanOrEqual(2);
      const keys = new Set<string>();
      for (const e of entries) {
        seenKinds.add(e.kind);
        seenIds.add(e.id);
        if (e.kind === 'item') expect(items.has(e.id)).toBe(true);
        else if (e.kind === 'equipment') expect(equipment.has(e.id)).toBe(true);
        else expect(tools.has(e.id)).toBe(true);
        expect(Number.isInteger(e.count)).toBe(true);
        expect(e.count).toBeGreaterThanOrEqual(1);
        const k = `${e.kind}:${e.id}`;
        expect(keys.has(k), 'duplicate entries must be merged').toBe(false);
        keys.add(k);
      }
    }
    // Over many rolls all three loot kinds appear and rolls are varied.
    expect(seenKinds.has('item')).toBe(true);
    expect(seenKinds.has('equipment')).toBe(true);
    expect(seenKinds.has('tool')).toBe(true);
    expect(seenIds.size).toBeGreaterThan(4);
  });

  it('merges duplicate picks into one stack (double chest roll)', () => {
    const pool = {
      items: [{ id: 'herb', name: 'Herb', price: 8 }],
      equipment: [],
      tools: [],
    };
    const entries = rollLoot(makeRng(hashSeed('merge-test')), pool as any, { doubleChance: 1 });
    // Two draws of the only item become one entry with a combined count (each draw is 1 or 2).
    expect(entries.length).toBe(1);
    expect(entries[0].kind).toBe('item');
    expect(entries[0].id).toBe('herb');
    expect(entries[0].count).toBeGreaterThanOrEqual(2);
    expect(entries[0].count).toBeLessThanOrEqual(4);
  });

  it('returns nothing when the pool is empty and counts stacks with lootCount', () => {
    expect(rollLoot(makeRng(1), { items: [], equipment: [], tools: [] } as any)).toEqual([]);
    expect(lootCount([])).toBe(0);
    expect(
      lootCount([
        { id: 'herb', kind: 'item', count: 2 },
        { id: 'longbow', kind: 'tool', count: 1 },
      ]),
    ).toBe(3);
  });

  it('adds display names from the game data', () => {
    const named = withLootNames(
      [
        { id: 'herb', kind: 'item', count: 2 },
        { id: 'longbow', kind: 'tool', count: 1 },
      ],
      content,
    );
    expect(named[0].name).toBe(content.names['herb']);
    expect(named[1].name).toBe(content.names['longbow']);
    expect(named.every((e) => typeof e.name === 'string' && e.name!.length > 0)).toBe(true);
    const equipment = withLootNames([{ id: content.equipment[0].id, kind: 'equipment', count: 1 }], content);
    expect(equipment[0].name).toBe(content.equipment[0].name);
  });

  it('monster spawns use non-boss enemies from data/enemies.json', () => {
    const enemies = delveSpawnEnemies(content);
    expect(enemies.length).toBeGreaterThan(0);
    for (const enemy of enemies) {
      expect(content.enemies.some((e) => e.id === enemy.id)).toBe(true);
      expect(enemy.boss).not.toBe(true);
      expect(enemy.level).toBeGreaterThanOrEqual(1);
    }
  });
});
