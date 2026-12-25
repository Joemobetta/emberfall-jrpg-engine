/** Character stats, classes, abilities, EXP curves and level-ups. */
import type {
  AbilityDef,
  BaseStats,
  CharacterDef,
  ClassDef,
  ComputedStats,
  ElementId,
  EquipSlot,
  ExpCurveDef,
  GameDb,
  GameState,
  PartyMember,
  StatKey,
} from './types';
import { EQUIP_SLOTS } from './types';

export const STAT_KEYS: StatKey[] = ['maxHp', 'maxPp', 'atk', 'def', 'spd', 'luck'];

export function getCurve(db: GameDb): ExpCurveDef {
  const curves = db.project.expCurves || {};
  return curves[db.project.defaultCurve || 'standard'] || Object.values(curves)[0] || { label: 'Standard', base: 16, power: 1.35, maxLevel: 30 };
}

/** EXP needed to go from `level` to `level + 1`. */
export function expToNext(level: number, curve: ExpCurveDef): number {
  return Math.max(1, Math.floor((curve.base || 16) * Math.pow(level, curve.power ?? 1.35) * (curve.multiplier ?? 1)));
}

/** Total accumulated EXP needed to reach `level`. */
export function totalExpForLevel(level: number, curve: ExpCurveDef): number {
  let total = 0;
  for (let l = 1; l < level; l++) total += expToNext(l, curve);
  return total;
}

export function levelForExp(exp: number, curve: ExpCurveDef): number {
  const maxLevel = curve.maxLevel ?? 30;
  let level = 1;
  while (level < maxLevel && exp >= totalExpForLevel(level + 1, curve)) level++;
  return level;
}

export function expProgress(member: PartyMember, curve: ExpCurveDef): { current: number; needed: number; ratio: number } {
  const floorExp = totalExpForLevel(member.level, curve);
  const ceilExp = totalExpForLevel(member.level + 1, curve);
  const current = Math.max(0, member.exp - floorExp);
  const needed = Math.max(1, ceilExp - floorExp);
  return { current, needed, ratio: Math.min(1, current / needed) };
}

export function getSetSpiritCounts(db: GameDb, state: GameState, charId: string): Record<ElementId, number> {
  const counts: Record<ElementId, number> = {};
  for (const [spiritId, sp] of Object.entries(state.spirits)) {
    if (sp.owner !== charId || sp.mode !== 'set') continue;
    const def = db.spirits.find((s) => s.id === spiritId);
    if (!def) continue;
    counts[def.element] = (counts[def.element] || 0) + 1;
  }
  return counts;
}

export function resolveClass(db: GameDb, charId: string, counts: Record<string, number>): ClassDef {
  const candidates = db.classes.filter((c) => {
    if (c.character !== 'any' && c.character !== charId) return false;
    return Object.entries(c.requirements || {}).every(([el, n]) => (counts[el] || 0) >= n);
  });
  if (candidates.length === 0) {
    return { id: 'novice', name: 'Novice', character: charId, tier: 0, requirements: {}, abilityIds: [] };
  }
  const withRequirements = candidates.filter((c) => Object.keys(c.requirements || {}).length > 0);
  if (withRequirements.length === 0) {
    // No specialised class is active: honour the hero's authored default class when it is valid.
    const char = db.characters.find((c) => c.id === charId);
    const defaultCls = char?.defaultClass
      ? candidates.find((c) => c.id === char.defaultClass)
      : undefined;
    if (defaultCls) return defaultCls;
  }
  const pool = withRequirements.length > 0 ? withRequirements : candidates;
  const sorted = [...pool].sort((a, b) => {
    if (b.tier !== a.tier) return b.tier - a.tier;
    const sumA = Object.values(a.requirements || {}).reduce((s, n) => s + n, 0);
    const sumB = Object.values(b.requirements || {}).reduce((s, n) => s + n, 0);
    if (sumB !== sumA) return sumB - sumA;
    return db.classes.indexOf(a) - db.classes.indexOf(b);
  });
  return sorted[0];
}

export function computeStats(db: GameDb, state: GameState, charId: string): ComputedStats {
  const member = state.party.find((m) => m.id === charId);
  const char = db.characters.find((c) => c.id === charId);
  if (!member || !char) {
    return { classId: 'none', className: 'Unknown', counts: {}, maxHp: 1, maxPp: 0, atk: 1, def: 1, spd: 1, luck: 0 };
  }
  const counts = getSetSpiritCounts(db, state, charId);
  const cls = resolveClass(db, charId, counts);
  const raw: Record<StatKey, number> = {
    maxHp: 0, maxPp: 0, atk: 0, def: 0, spd: 0, luck: 0,
  };
  for (const key of STAT_KEYS) {
    const base = char.base[key] + char.growth[key] * (member.level - 1);
    const mult = cls.multipliers?.[key] ?? 1;
    raw[key] = base * mult + (cls.bonuses?.[key] ?? 0);
  }
  // Equipment bonuses
  for (const slot of EQUIP_SLOTS) {
    const equipId = member.equipment[slot];
    if (!equipId) continue;
    const def = db.equipment.find((e) => e.id === equipId);
    if (!def) continue;
    for (const key of STAT_KEYS) raw[key] += def.bonus[key] ?? 0;
  }
  // Set Aetherling passive bonuses
  for (const [spiritId, sp] of Object.entries(state.spirits)) {
    if (sp.owner !== charId || sp.mode !== 'set') continue;
    const def = db.spirits.find((s) => s.id === spiritId);
    if (!def?.bonus) continue;
    for (const key of STAT_KEYS) raw[key] += def.bonus[key] ?? 0;
  }
  const out: ComputedStats = {
    classId: cls.id,
    className: cls.name,
    counts,
    maxHp: Math.max(1, Math.floor(raw.maxHp)),
    maxPp: Math.max(0, Math.floor(raw.maxPp)),
    atk: Math.max(1, Math.floor(raw.atk)),
    def: Math.max(0, Math.floor(raw.def)),
    spd: Math.max(1, Math.floor(raw.spd)),
    luck: Math.max(0, Math.floor(raw.luck)),
  };
  return out;
}

/** Recompute one member's max stats and shift current HP/PP by the max change. */
export function syncMemberStats(db: GameDb, state: GameState, member: PartyMember): ComputedStats {
  const stats = computeStats(db, state, member.id);
  const oldMaxHp = member.maxHp ?? 0;
  const oldMaxPp = member.maxPp ?? 0;
  if (oldMaxHp <= 0) {
    member.hp = stats.maxHp;
    member.pp = stats.maxPp;
  } else {
    if (member.hp > 0) member.hp = Math.max(1, Math.min(stats.maxHp, member.hp + (stats.maxHp - oldMaxHp)));
    member.pp = Math.max(0, Math.min(stats.maxPp, member.pp + (stats.maxPp - oldMaxPp)));
  }
  member.maxHp = stats.maxHp;
  member.maxPp = stats.maxPp;
  return stats;
}

export function syncPartyStats(db: GameDb, state: GameState): void {
  for (const member of state.party) syncMemberStats(db, state, member);
  void (null as unknown as AbilityDef | CharacterDef | ClassDef | EquipSlot); // keep type-only imports tree-shake friendly
}

export function getClassFor(db: GameDb, state: GameState, charId: string): ClassDef {
  return resolveClass(db, charId, getSetSpiritCounts(db, state, charId));
}

/** All abilities a character currently knows: class + innate + field + learned by level. */
export function getKnownAbilities(db: GameDb, state: GameState, charId: string): AbilityDef[] {
  const member = state.party.find((m) => m.id === charId);
  const char = db.characters.find((c) => c.id === charId);
  if (!member || !char) return [];
  const cls = getClassFor(db, state, charId);
  const ids = new Set<string>();
  for (const id of char.innateAbilities || []) ids.add(id);
  for (const id of char.fieldAbilities || []) ids.add(id);
  for (const id of cls.abilityIds || []) ids.add(id);
  for (const entry of char.learnset || []) if (entry.level <= member.level) ids.add(entry.abilityId);
  return [...ids].map((id) => db.abilities.find((a) => a.id === id)).filter((a): a is AbilityDef => Boolean(a));
}

export function getBattleAbilities(db: GameDb, state: GameState, charId: string): AbilityDef[] {
  return getKnownAbilities(db, state, charId).filter((a) => a.kind !== 'field');
}

export interface LevelUpResult {
  charId: string;
  name: string;
  levelsGained: number;
  newLevel: number;
  learned: AbilityDef[];
}

/** Add EXP, apply level-ups, sync stats, and report abilities learned along the way. */
export function grantExp(db: GameDb, state: GameState, charId: string, amount: number): LevelUpResult {
  const member = state.party.find((m) => m.id === charId);
  const char = db.characters.find((c) => c.id === charId);
  if (!member || !char) return { charId, name: charId, levelsGained: 0, newLevel: 1, learned: [] };
  const curve = getCurve(db);
  const oldLevel = member.level;
  const before = new Set(getKnownAbilities(db, state, charId).map((a) => a.id));
  member.exp = Math.max(0, member.exp + amount);
  const targetLevel = levelForExp(member.exp, curve);
  if (targetLevel > oldLevel) {
    member.level = targetLevel;
    syncMemberStats(db, state, member);
  }
  const learned = targetLevel > oldLevel
    ? getKnownAbilities(db, state, charId).filter((a) => !before.has(a.id))
    : [];
  return { charId, name: char.name, levelsGained: Math.max(0, targetLevel - oldLevel), newLevel: member.level, learned };
}

export function makeBaseStats(partial: Partial<BaseStats> = {}): BaseStats {
  return { maxHp: 1, maxPp: 0, atk: 1, def: 0, spd: 1, luck: 0, ...partial };
}
