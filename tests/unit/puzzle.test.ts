import { describe, expect, it } from 'vitest';
import { attemptMove, isBlocked, objectRuntime, entityRuntime } from '../../src/engine/maps';
import { interact, triggerAt, useLongbow, useTool } from '../../src/engine/field';
import { getClassFor } from '../../src/engine/stats';
import { freshState, loadDb, putPlayer } from './helpers';

describe('Puzzle Room 1: push block onto floor switch', () => {
  it('opens the vault gate when the block lands on the switch', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    putPlayer(state, 'dungeon', 4, 16, 'down');

    expect(isBlocked(db, state, dungeon, 4, 20)).toBe(true); // gate is shut
    const first = attemptMove(db, state, dungeon, 'down');
    expect(first.moved).toBe(true);
    expect(state).toMatchObject({ x: 4, y: 17 });
    expect(objectRuntime(state, 'dungeon', 'block_vault')).toMatchObject({ x: 4, y: 18 });
    expect(objectRuntime(state, 'dungeon', 'gate_vault').opened).toBeFalsy();
    expect(isBlocked(db, state, dungeon, 4, 20)).toBe(true);

    const second = attemptMove(db, state, dungeon, 'down');
    expect(second.moved).toBe(true);
    expect(state).toMatchObject({ x: 4, y: 18 });
    expect(objectRuntime(state, 'dungeon', 'block_vault')).toMatchObject({ x: 4, y: 19 });
    expect(objectRuntime(state, 'dungeon', 'switch_vault').active).toBe(true);
    expect(objectRuntime(state, 'dungeon', 'gate_vault').opened).toBe(true);
    expect(second.circuit?.opened).toContain('gate_vault');
    expect(isBlocked(db, state, dungeon, 4, 20)).toBe(false);

    // The block now blocks the tile it rests on, and the vault floor is reachable.
    expect(isBlocked(db, state, dungeon, 4, 19)).toBe(true);
    expect(isBlocked(db, state, dungeon, 4, 21)).toBe(false);
    expect(isBlocked(db, state, dungeon, 4, 22)).toBe(false);
    expect(isBlocked(db, state, dungeon, 4, 25)).toBe(true); // spirit chest blocks its own tile
  });
});

describe('Puzzle Room 2: crystal switch and the Longbow', () => {
  it('needs the Longbow, then opens the echo bridge when an arrow hits the crystal', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    putPlayer(state, 'dungeon', 26, 14, 'up');

    const withoutBow = useLongbow(db, state, dungeon, 'up');
    expect(withoutBow.ok).toBe(false);
    expect(withoutBow.messages[0]).toContain('do not have the Longbow');
    expect(objectRuntime(state, 'dungeon', 'crystal_east').active).toBeFalsy();
    expect(isBlocked(db, state, dungeon, 29, 16)).toBe(true);

    state.tools.longbow = true;
    const shot = useTool(db, state, dungeon, 'longbow', 'up');
    expect(shot.ok).toBe(true);
    expect(shot.hitCrystal).toBe('crystal_east');
    expect(shot.messages[0]).toContain('strikes the crystal');
    expect(shot.messages.some((m) => m.includes('echo bridge'))).toBe(true);
    expect(shot.end).toEqual({ x: 26, y: 12 });
    expect(objectRuntime(state, 'dungeon', 'crystal_east').active).toBe(true);
    expect(objectRuntime(state, 'dungeon', 'gate_bow').opened).toBe(true);
    expect(isBlocked(db, state, dungeon, 29, 16)).toBe(false);
    // The canal on either side is still water.
    expect(isBlocked(db, state, dungeon, 29, 15)).toBe(true);
    expect(isBlocked(db, state, dungeon, 29, 17)).toBe(true);

    const again = useLongbow(db, state, dungeon, 'up');
    expect(again.ok).toBe(true);
    expect(again.messages[0]).toContain('already hums');
  });

  it('stops arrows at solid walls and skips non-solid floor switches', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    state.tools.longbow = true;
    putPlayer(state, 'dungeon', 13, 15, 'left'); // open hub looking west at corridor/wall
    const shot = useLongbow(db, state, dungeon, 'left');
    expect(shot.ok).toBe(true);
    expect(shot.hitCrystal).toBeUndefined();
    expect(shot.end).not.toBeNull();
  });
});

describe('Entrance hall torches, reliquary gate and cache chest', () => {
  it('opens the gate only after both torches are lit, then opens the gold chest once', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    const goldStart = state.gold;

    putPlayer(state, 'dungeon', 14, 23, 'up');
    const first = interact(db, state, dungeon);
    expect(first.type).toBe('messages');
    expect(first.messages[0]).toContain('torch catches fire');
    expect(objectRuntime(state, 'dungeon', 'torch_a').lit).toBe(true);
    expect(objectRuntime(state, 'dungeon', 'gate_hall').opened).toBeFalsy();
    expect(isBlocked(db, state, dungeon, 12, 23)).toBe(true);

    // Lighting the same torch again does nothing.
    const repeat = interact(db, state, dungeon);
    expect(repeat.messages[0]).toContain('burns steadily');

    putPlayer(state, 'dungeon', 21, 23, 'up');
    const second = interact(db, state, dungeon);
    expect(second.messages.some((m) => m.includes('reliquary gate'))).toBe(true);
    expect(second.opened).toBe(true);
    expect(objectRuntime(state, 'dungeon', 'gate_hall').opened).toBe(true);
    expect(isBlocked(db, state, dungeon, 12, 23)).toBe(false);

    // Walk into the niche and open the cache from below.
    putPlayer(state, 'dungeon', 11, 23, 'up');
    expect(isBlocked(db, state, dungeon, 11, 22)).toBe(true); // chest
    const chest = interact(db, state, dungeon);
    expect(chest.type).toBe('messages');
    expect(chest.opened).toBe(true);
    expect(chest.messages).toContain('Found 50 gold!');
    expect(state.gold).toBe(goldStart + 50);
    expect(entityRuntime(state, 'dungeon', 'chest_hall_gold').opened).toBe(true);
    expect(state.flags.hall_cache_open).toBe(true);

    const empty = interact(db, state, dungeon);
    expect(empty.messages[0]).toBe('The chest is empty.');
    expect(state.gold).toBe(goldStart + 50);
  });
});

describe('Locked Belfry Door and chests', () => {
  it('refuses the locked gate without a key, then consumes the key and opens it', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    putPlayer(state, 'dungeon', 17, 15, 'up');
    expect(isBlocked(db, state, dungeon, 17, 14)).toBe(true);

    const locked = interact(db, state, dungeon);
    expect(locked.type).toBe('messages');
    expect(locked.messages[0]).toContain('is locked');
    expect(locked.messages[0]).toContain('Belfry Key');
    expect(objectRuntime(state, 'dungeon', 'gate_boss').opened).toBeFalsy();
    expect(isBlocked(db, state, dungeon, 17, 14)).toBe(true);

    state.keyItems.belfry_key = 1;
    const unlocked = interact(db, state, dungeon);
    expect(unlocked.opened).toBe(true);
    expect(unlocked.messages[0]).toContain('unlocks');
    expect(state.keyItems.belfry_key).toBeUndefined();
    expect(objectRuntime(state, 'dungeon', 'gate_boss').opened).toBe(true);
    expect(state.flags.belfry_opened).toBe(true);
    expect(isBlocked(db, state, dungeon, 17, 14)).toBe(false);

    // Walking through the gate is possible now.
    putPlayer(state, 'dungeon', 17, 15, 'up');
    expect(attemptMove(db, state, dungeon, 'up').moved).toBe(true);
    expect(state).toMatchObject({ x: 17, y: 14 });
  });

  it('opens the Longbow chest, then the Cinderling chest, changing the party class', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    state.entities['dungeon:gate_vault'] = { opened: true };

    // Longbow chest at (3,24), approached from below at (3,25).
    putPlayer(state, 'dungeon', 3, 25, 'up');
    const bow = interact(db, state, dungeon);
    expect(bow.opened).toBe(true);
    expect(bow.messages.join(' ')).toContain('Larkspur Longbow');
    expect(state.tools.longbow).toBe(true);
    expect(state.flags.found_longbow).toBe(true);
    expect(interact(db, state, dungeon).messages[0]).toBe('The chest is empty.');

    // Cinderling chest at (4,25), approached from above at (4,24).
    putPlayer(state, 'dungeon', 4, 24, 'down');
    expect(state.spirits.cinderling).toBeUndefined();
    const spirit = interact(db, state, dungeon);
    expect(spirit.opened).toBe(true);
    expect(spirit.messages.join(' ')).toContain('Cinderling awakens and binds to Rin');
    expect(spirit.messages.join(' ')).toContain('Flame Adept');
    expect(state.spirits.cinderling).toMatchObject({ owner: 'rin', mode: 'set' });
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    expect(state.flags.found_cinderling).toBe(true);
    const again = interact(db, state, dungeon);
    expect(again.messages[0]).toBe('The chest is empty.');
    expect(state.spirits.cinderling).toMatchObject({ owner: 'rin', mode: 'set' });
  });

  it('gives the Belfry Key from the Hall of Echoes chest and finds the boss trigger', () => {
    const db = loadDb();
    const state = freshState(db);
    const dungeon = db.maps.dungeon;
    putPlayer(state, 'dungeon', 32, 16, 'up'); // faces chest at (32,15)
    const res = interact(db, state, dungeon);
    expect(res.messages.join(' ')).toContain('Belfry Key');
    expect(state.keyItems.belfry_key).toBe(1);
    expect(state.flags.found_key).toBe(true);

    // Boss room trigger region.
    expect(triggerAt(db, state, dungeon, 17, 8)?.sceneId).toBe('bellringer_fight');
    expect(triggerAt(db, state, dungeon, 14, 8)).toBeNull(); // outside region x 15..19
    state.flags.boss_down = true;
    expect(triggerAt(db, state, dungeon, 17, 8)).toBeNull(); // already defeated
    state.flags.boss_down = false;
    expect(triggerAt(db, state, dungeon, 17, 9)).toBeNull(); // entry tile, outside y 6..8

    // Entrance-depth trigger.
    expect(triggerAt(db, state, dungeon, 17, 25)?.sceneId).toBe('enter_depths');
  });
});
