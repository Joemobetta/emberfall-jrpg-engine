import { describe, expect, it } from 'vitest';
import {
  collectLoreTags,
  dialogueLoreBacklinks,
  extractLoreLinks,
  findBrokenLoreLinks,
  loreBacklinks,
  searchLore,
} from '../../src/engine/lore';
import { findNpc, npcDialogueFor, scheduleAt, timeToMinutes } from '../../src/engine/npcs';
import { formatDialogueTokens, formatDialogueText } from '../../src/engine/dialogue';
import { setFlag } from '../../src/engine/state';
import { collectSpirit, setSpiritMode } from '../../src/engine/spirits';
import { getClassFor } from '../../src/engine/stats';
import { freshState, loadDb } from './helpers';

describe('lore wiki helpers', () => {
  it('extracts links in both [[label|id]] and [[id]] form', () => {
    expect(extractLoreLinks('See [[The Sunken Bell|sunken_bell]] and [[Larkspur]].')).toEqual(['sunken_bell', 'larkspur']);
    expect(extractLoreLinks('No links here.')).toEqual([]);
    expect(extractLoreLinks(undefined)).toEqual([]);
  });

  it('has linked demo entries across all six categories', () => {
    const db = loadDb();
    expect(db.lore.length).toBeGreaterThanOrEqual(10);
    const categories = new Set(db.lore.map((e) => e.category));
    for (const cat of ['Places', 'Factions', 'Elements & Gods', 'History', 'Items', 'Magic']) {
      expect(categories.has(cat)).toBe(true);
    }
    // Every entry is linked from at least one other entry or from dialogue.
    const linked = new Set<string>();
    for (const e of db.lore) {
      for (const id of extractLoreLinks(e.body)) linked.add(id);
    }
    for (const back of Object.values(db.dialogues).flatMap((node: any) => [...(node.pages || []), ...(node.choices || []).map((c: any) => c.text || '')]).flatMap((t: string) => extractLoreLinks(t))) linked.add(back);
    for (const e of db.lore) expect(linked.has(e.id), `${e.id} should be linked`).toBe(true);
    expect(findBrokenLoreLinks(db.lore, db.dialogues)).toEqual([]);
  });

  it('computes backlinks, dialogue backlinks, tags and search', () => {
    const db = loadDb();
    const back = loreBacklinks(db.lore, 'sunken_bell').map((e) => e.id);
    expect(back).toContain('larkspur');
    expect(back).toContain('old_aqueduct');
    expect(back).not.toContain('sunken_bell');
    expect(dialogueLoreBacklinks(db.dialogues, 'copper_kettle')).toContain('tilda_greeting');
    expect(dialogueLoreBacklinks(db.dialogues, 'sunken_bell')).toEqual(expect.arrayContaining(['opening_narration', 'maren_opening']));
    expect(collectLoreTags(db.lore)).toEqual(expect.arrayContaining(['town', 'bell', 'shop', 'spirits']));
    expect(searchLore(db.lore, 'aetherling', 'Magic').map((e) => e.id)).toEqual(expect.arrayContaining(['aetherlings', 'cinderling']));
    expect(searchLore(db.lore, 'bell', 'Places').every((e) => e.category === 'Places')).toBe(true);
    expect(searchLore(db.lore, 'zzzznothing')).toEqual([]);
  });

  it('keeps lore links clickable after dialogue formatting', () => {
    const db = loadDb();
    const state = freshState(db);
    const raw = 'Welcome to the [[Copper Kettle|copper_kettle]], {leader}!';
    const tokens = formatDialogueTokens(raw, db, state);
    expect(tokens.find((t) => t.type === 'lore')).toMatchObject({ label: 'Copper Kettle', id: 'copper_kettle' });
    expect(tokens.some((t) => t.type === 'text' && t.text.includes('Rin'))).toBe(true);
    expect(formatDialogueText(raw, db, state)).toBe('Welcome to the Copper Kettle, Rin!');
    const opening = formatDialogueTokens(db.dialogues.opening_narration.pages[0], db, state);
    expect(opening.some((t) => t.type === 'lore' && t.id === 'sunken_bell')).toBe(true);
    const text = formatDialogueTokens(db.dialogues.tilda_greeting.pages[0], db, state);
    expect(text.some((t) => t.type === 'lore' && t.id === 'copper_kettle')).toBe(true);
  });
});

describe('NPC records and schedules', () => {
  it('migrates Maren, Tilda and Bram with linked map entities', () => {
    const db = loadDb();
    expect(db.npcs.map((n) => n.id)).toEqual(['maren', 'tilda', 'bram', 'hesper', 'orrin', 'maud', 'fen']);
    for (const id of ['maren', 'tilda', 'bram']) {
      const npc = findNpc(db, id)!;
      expect(npc).toBeTruthy();
      expect(npc.home.mapId).toBe('town');
      expect(npc.sprite).toBeTruthy();
      expect(npc.schedule?.length).toBeGreaterThan(0);
      expect(npc.likes?.length).toBeGreaterThan(0);
      expect(npc.dislikes?.length).toBeGreaterThan(0);
      expect(npc.relationships?.length).toBeGreaterThan(0);
      const ent = db.maps.town.entities.find((e) => e.npcId === id);
      expect(ent).toBeTruthy();
      expect([ent!.x, ent!.y]).toEqual([npc.home.x, npc.home.y]);
    }
    expect(findNpc(db, 'tilda')!.shopId).toBe('copper_kettle');
    expect(findNpc(db, 'maren')!.activity?.kind).toBe('quest');
    expect(findNpc(db, 'bram')!.activity?.kind).toBe('inn');
  });

  it('selects schedule rows by time of day', () => {
    const db = loadDb();
    const maren = findNpc(db, 'maren')!;
    expect(timeToMinutes('06:30')).toBe(390);
    expect(timeToMinutes('bad')).toBeNull();
    expect(scheduleAt(maren, '08:00')?.activity).toContain('Watches the plaza');
    expect(scheduleAt(maren, '13:00')?.activity).toContain('Receives townsfolk');
    expect(scheduleAt(maren, '20:00')?.activity).toContain('council hall door');
    // Outside the schedule, home is the fallback.
    expect(scheduleAt(maren, '03:00')).toMatchObject({ mapId: 'town', x: 14, y: 12 });
    const tilda = findNpc(db, 'tilda')!;
    expect(scheduleAt(tilda, '23:30')).toMatchObject({ mapId: 'town', x: 8, y: 9 });
  });

  it('picks NPC dialogue branches from flags and lore', () => {
    const db = loadDb();
    const state = freshState(db);
    const maren = findNpc(db, 'maren')!;
    expect(npcDialogueFor(db, maren, state)).toBe('maren_offer');
    setFlag(state, 'quest_accepted');
    expect(npcDialogueFor(db, maren, state)).toBe('maren_waiting');
    setFlag(state, 'boss_down');
    expect(npcDialogueFor(db, maren, state)).toBe('maren_after_boss');
    // Lore condition on a custom NPC ref.
    state.lore.sunken_bell = true;
    expect(npcDialogueFor(db, { ...maren, dialogue: { default: 'maren_offer', branches: [{ condition: { lore: 'sunken_bell' }, dialogue: 'bram_advice' }] } }, state)).toBe('bram_advice');
  });

  it('keeps the authored default class when no spirit is Set and upgrades with Cinderling', () => {
    const db = loadDb();
    const state = freshState(db);
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');
    expect(getClassFor(db, state, 'mira').id).toBe('tidecaller');
    expect(getClassFor(db, state, 'tobin').id).toBe('stoneward');
    expect(getClassFor(db, state, 'sable').id).toBe('emberkin');
    collectSpirit(db, state, 'cinderling', 'rin');
    expect(state.spirits.cinderling.mode).toBe('set');
    expect(getClassFor(db, state, 'rin').id).toBe('flame_adept');
    setSpiritMode(db, state, 'cinderling', 'standby');
    expect(getClassFor(db, state, 'rin').id).toBe('wanderer');
  });
});
