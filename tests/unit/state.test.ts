import { describe, expect, it } from 'vitest';
import {
  buyFromShop,
  createNewGame,
  deleteSlot,
  equipFromBag,
  evalCondition,
  giveItem,
  healParty,
  listSlots,
  loadFromSlot,
  makeMockStorage,
  readSlot,
  removeItem,
  restAtInn,
  saveToSlot,
  setFlag,
  setQuest,
  setVar,
  unlockLore,
  useFieldItem,
} from '../../src/engine/state';
import { collectSpirit, setSpiritMode } from '../../src/engine/spirits';
import { cloneState } from '../../src/engine/state';
import { freshState, loadDb } from './helpers';

describe('new game and progression state', () => {
  it('creates a 4-member party with starting gear, items and full HP/PP', () => {
    const db = loadDb();
    const state = createNewGame(db, 99);
    expect(state.party.map((m) => m.id)).toEqual(['rin', 'mira', 'tobin', 'sable']);
    expect(state.party.every((m) => m.level === 1 && m.hp === m.maxHp && m.pp === m.maxPp && m.hp > 0)).toBe(true);
    expect(state.party[0].equipment).toEqual({ weapon: 'wanderers_blade', armor: 'cloth_tunic', accessory: null });
    expect(state.gold).toBe(40);
    expect(state.inventory).toMatchObject({ herb: 3, ether_drop: 1 });
    expect(state.tools.longbow).toBe(false);
    expect(state.mapId).toBe('town');
    expect(state.visitedMaps.town).toBe(true);
    expect(state.variables.bells_answered).toBe(0);
  });
});

describe('flags, variables, lore and conditions', () => {
  it('sets and reads flags and evaluates simple and combined conditions', () => {
    const db = loadDb();
    const state = freshState(db);
    expect(evalCondition(undefined, state)).toBe(true);
    expect(evalCondition({ flag: 'opening_done' }, state)).toBe(false);
    setFlag(state, 'opening_done');
    expect(evalCondition({ flag: 'opening_done' }, state)).toBe(true);
    expect(evalCondition({ notFlag: 'opening_done' }, state)).toBe(false);
    setVar(state, 'bells_answered', 2);
    expect(evalCondition({ variable: 'bells_answered', gte: 2, lte: 2 }, state)).toBe(true);
    expect(evalCondition({ variable: 'bells_answered', gt: 2 }, state)).toBe(false);
    expect(evalCondition({ variable: 'bells_answered', lt: 3, neq: 1 }, state)).toBe(true);
    unlockLore(state, 'sunken_bell');
    expect(evalCondition({ lore: 'sunken_bell' }, state)).toBe(true);
    expect(evalCondition({ lore: 'missing_lore' }, state)).toBe(false);
    expect(evalCondition({ all: [{ flag: 'opening_done' }, { variable: 'bells_answered', eq: 2 }] }, state)).toBe(true);
    expect(evalCondition({ any: [{ flag: 'nope' }, { lore: 'sunken_bell' }] }, state)).toBe(true);
    expect(evalCondition({ battleResult: 'victory' }, state, { battleResult: 'victory' })).toBe(true);
    expect(evalCondition({ battleResult: 'victory' }, state, { battleResult: 'fled' })).toBe(false);
    setQuest(state, 'bell_below', 'active');
    expect(state.quests.bell_below.status).toBe('active');
  });

  it('gives, counts and removes items of every kind', () => {
    const db = loadDb();
    const state = freshState(db);
    const before = state.inventory.herb;
    expect(giveItem(db, state, 'herb', 2)).toMatchObject({ ok: true, name: 'Herb' });
    expect(state.inventory.herb).toBe(before + 2);
    expect(removeItem(db, state, 'herb', 1)).toBe(true);
    expect(state.inventory.herb).toBe(before + 1);
    giveItem(db, state, 'belfry_key');
    expect(state.keyItems.belfry_key).toBe(1);
    giveItem(db, state, 'longbow');
    expect(state.tools.longbow).toBe(true);
    giveItem(db, state, 'gale_fan');
    expect(state.equipmentBag.gale_fan).toBe(1);
    expect(removeItem(db, state, 'belfry_key', 1)).toBe(true);
    expect(state.keyItems.belfry_key).toBeUndefined();
    expect(removeItem(db, state, 'belfry_key', 1)).toBe(false);
    expect(removeItem(db, state, 'nonsense')).toBe(false);
  });
});

describe('items, equipment, shops and inns', () => {
  it('uses field items, equips from the bag and blocks waste', () => {
    const db = loadDb();
    const state = freshState(db);
    const rin = state.party[0];
    rin.hp = 10;
    const herbs = state.inventory.herb;
    expect(useFieldItem(db, state, 'herb', 'rin')).toMatchObject({ ok: true });
    expect(rin.hp).toBe(45);
    expect(state.inventory.herb).toBe(herbs - 1);
    expect(useFieldItem(db, state, 'revive_ember', 'rin').ok).toBe(false);
    expect(useFieldItem(db, state, 'ether_drop', 'mira').ok).toBe(false); // full PP
    state.party[1].pp = 0;
    expect(useFieldItem(db, state, 'ether_drop', 'mira').ok).toBe(true);
    expect(state.party[1].pp).toBe(12);

    giveItem(db, state, 'gale_fan');
    const atkBefore = rin.maxHp;
    const res = equipFromBag(db, state, 'rin', 'gale_fan');
    expect(res.ok).toBe(true);
    expect(state.party[0].equipment.weapon).toBe('gale_fan');
    expect(state.equipmentBag.wanderers_blade).toBe(1);
    expect(state.equipmentBag.gale_fan).toBeUndefined();
    expect(state.party[0].maxHp).toBe(atkBefore);
    expect(equipFromBag(db, state, 'rin', 'gale_fan').ok).toBe(false); // no second copy in the bag
  });

  it('buys from the shop when there is enough gold and rests at the inn', () => {
    const db = loadDb();
    const state = freshState(db);
    const shop = db.shops.find((s) => s.id === 'copper_kettle')!;
    const herbWare = shop.wares.find((w) => w.id === 'herb')!;
    const goldBefore = state.gold;
    const herbsBefore = state.inventory.herb || 0;
    expect(buyFromShop(db, state, herbWare)).toMatchObject({ ok: true, price: 8 });
    expect(state.gold).toBe(goldBefore - 8);
    expect(state.inventory.herb).toBe(herbsBefore + 1);

    const fanWare = shop.wares.find((w) => w.id === 'gale_fan')!;
    state.gold = 5;
    expect(buyFromShop(db, state, fanWare)).toMatchObject({ ok: false, price: 90 });
    expect(state.gold).toBe(5);
    state.gold = 100;
    expect(buyFromShop(db, state, fanWare).ok).toBe(true);
    expect(state.gold).toBe(10);
    expect(state.equipmentBag.gale_fan).toBe(1);

    // Inn heals the whole party for 10 gold.
    for (const m of state.party) { m.hp = 1; m.pp = 0; }
    state.gold = 30;
    const rest = restAtInn(db, state, 'wayfarer_rest');
    expect(rest.ok).toBe(true);
    expect(state.gold).toBe(20);
    expect(state.party.every((m) => m.hp === m.maxHp && m.pp === m.maxPp)).toBe(true);
    state.gold = 2;
    expect(restAtInn(db, state, 'wayfarer_rest').ok).toBe(false);
    expect(healParty).toBeTypeOf('function');
    state.party[0].hp = 3;
    healParty(db, state);
    expect(state.party[0].hp).toBe(state.party[0].maxHp);
  });
});

describe('2-slot save and load round trip', () => {
  it('round-trips party, flags, items, spirits, objects, map and position through local storage', () => {
    const db = loadDb();
    const storage = makeMockStorage();
    const state = freshState(db, 31415);
    state.rngState = 424242;
    setFlag(state, 'opening_done');
    setFlag(state, 'quest_accepted');
    setVar(state, 'bells_answered', 2);
    unlockLore(state, 'sunken_bell');
    setQuest(state, 'bell_below', 'active');
    giveItem(db, state, 'longbow');
    giveItem(db, state, 'belfry_key');
    giveItem(db, state, 'herb', 2);
    state.gold = 73;
    collectSpirit(db, state, 'cinderling');
    setSpiritMode(db, state, 'cinderling', 'standby');
    state.mapId = 'dungeon';
    state.x = 4;
    state.y = 18;
    state.direction = 'down';
    state.visitedMaps.dungeon = true;
    state.objects['dungeon:block_vault'] = { x: 4, y: 19 };
    state.objects['dungeon:gate_vault'] = { opened: true };
    state.objects['dungeon:switch_vault'] = { active: true };
    state.entities['dungeon:chest_bow'] = { opened: true };
    state.party[0].hp = 31;
    state.party[0].pp = 7;
    state.party[0].exp = 18;
    state.playSteps = 144;

    const snapshot = cloneState(state);
    saveToSlot(storage, 1, state, db);
    // Mutate after saving; the saved copy must stay intact.
    state.gold = 1;
    setFlag(state, 'boss_down');
    state.x = 17;
    saveToSlot(storage, 2, state, db);

    const loaded1 = loadFromSlot(storage, 1);
    expect(loaded1).not.toBeNull();
    expect(loaded1).toEqual(snapshot);
    expect(loaded1!.spirits.cinderling).toEqual({ owner: 'rin', mode: 'standby' });
    expect(loaded1!.flags.boss_down).toBeUndefined();
    expect(loaded1!.flags.quest_accepted).toBe(true);
    expect(loaded1!.mapId).toBe('dungeon');
    expect(loaded1!.x).toBe(4);
    expect(loaded1!.y).toBe(18);
    expect(loaded1!.tools.longbow).toBe(true);
    expect(loaded1!.keyItems.belfry_key).toBe(1);

    const loaded2 = loadFromSlot(storage, 2);
    expect(loaded2!.gold).toBe(1);
    expect(loaded2!.flags.boss_down).toBe(true);
    expect(loaded2!.x).toBe(17);

    // Loaded state is a fresh copy, not shared with the stored JSON.
    loaded1!.gold = 999;
    expect(loadFromSlot(storage, 1)!.gold).toBe(73);

    const slots = listSlots(storage);
    expect(slots).toHaveLength(2);
    expect(slots.every((s) => !s.empty)).toBe(true);
    expect(slots[0].summary?.mapId).toBe('dungeon');
    expect(slots[0].summary?.leaderLevel).toBe(1);
    const raw = readSlot(storage, 1);
    expect(raw?.version).toBe(1);
    expect(raw?.summary.flags.quest_accepted).toBe(true);

    deleteSlot(storage, 2);
    expect(listSlots(storage)[1].empty).toBe(true);
    expect(loadFromSlot(storage, 2)).toBeNull();
    expect(() => saveToSlot(storage, 3, state)).toThrow();
    expect(loadFromSlot(storage, 0)).toBeNull();
  });

  it('rejects corrupt save data safely', () => {
    const storage = makeMockStorage();
    storage.setItem('aurelith.save.1', '{not valid json');
    expect(loadFromSlot(storage, 1)).toBeNull();
    storage.setItem('aurelith.save.2', JSON.stringify({ version: 1, state: { mapId: 'town' } }));
    expect(loadFromSlot(storage, 2)).toBeNull();
  });
});
