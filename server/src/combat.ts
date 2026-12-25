/**
 * Server-side duel kits: the same characters, classes, stats, abilities and items that the
 * single-player game uses, loaded from data/*.json. The server computes every leader stat
 * itself; clients only say which leader (character id + level) they bring into the delve.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildDb, type CharacterDef, type ComputedStats, type GameDb, type GameState, type Manifest, type PartyMember, type ProjectDef } from '../../src/engine/types.ts';
import { computeStats, getBattleAbilities, getClassFor, getCurve } from '../../src/engine/stats.ts';
import { isDuelItem } from '../../src/engine/duel.ts';
import type { GearSummary } from '../../shared/delve.ts';

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as T;
}

let cachedDb: GameDb | null = null;

/** Full GameDb subset needed for stats and duels (characters, classes, abilities, items, equipment). */
export function loadDuelDb(): GameDb {
  if (cachedDb) return cachedDb;
  const project = readJson<ProjectDef>('project.json');
  const manifest = readJson<Manifest>('manifest.json');
  const characters = readJson<{ characters?: CharacterDef[] }>('characters.json').characters || [];
  const classes = readJson<{ classes?: GameDb['classes'] }>('classes.json').classes || [];
  const abilities = readJson<{ abilities?: GameDb['abilities'] }>('abilities.json').abilities || [];
  const items = readJson<{ items?: GameDb['items'] }>('items.json').items || [];
  const equipment = readJson<{ equipment?: GameDb['equipment'] }>('equipment.json').equipment || [];
  const tools = readJson<{ tools?: GameDb['tools'] }>('tools.json').tools || [];
  const spirits = readJson<{ spirits?: GameDb['spirits'] }>('spirits.json').spirits || [];
  const summons = readJson<{ summons?: GameDb['summons'] }>('summons.json').summons || [];
  cachedDb = buildDb({
    project,
    manifest,
    data: { characters, classes, abilities, items, equipment, tools, spirits, summons },
    maps: {},
  });
  return cachedDb;
}

export interface LeaderKit {
  charId: string;
  name: string;
  element: string;
  level: number;
  className: string;
  stats: ComputedStats;
  abilityIds: string[];
}

export interface LeaderBuildResult {
  kit: LeaderKit;
  pack: Record<string, number>;
}

/** Build a delver's leader from the join request. Invalid ids fall back to the base character. */
export function buildLeader(
  rawLeader: unknown,
  fallbackCharId: string,
  gear: Pick<GearSummary, 'weapon' | 'armor' | 'accessory'>,
  rawItems: unknown,
): LeaderBuildResult {
  const db = loadDuelDb();
  const raw = (rawLeader && typeof rawLeader === 'object' ? rawLeader : {}) as { id?: unknown; level?: unknown };
  const wantedId = typeof raw.id === 'string' ? raw.id : '';
  const charId = db.characters.some((c) => c.id === wantedId)
    ? wantedId
    : db.characters.find((c) => c.id === fallbackCharId)?.id || db.characters[0]?.id || 'rin';
  const maxLevel = Math.max(1, getCurve(db).maxLevel ?? 30);
  const wantedLevel = typeof raw.level === 'number' && Number.isFinite(raw.level) ? Math.floor(raw.level) : 1;
  const level = Math.max(1, Math.min(maxLevel, wantedLevel));

  const member: PartyMember = {
    id: charId,
    level,
    exp: 0,
    hp: 1,
    pp: 0,
    maxHp: 0,
    maxPp: 0,
    equipment: { weapon: gear.weapon || null, armor: gear.armor || null, accessory: gear.accessory || null },
  };
  const state = { party: [member], spirits: {} } as unknown as GameState;
  const stats = computeStats(db, state, charId);
  const cls = getClassFor(db, state, charId);
  const abilityIds = getBattleAbilities(db, state, charId).map((a) => a.id);
  return {
    kit: {
      charId,
      name: db.characters.find((c) => c.id === charId)?.name || charId,
      element: db.characters.find((c) => c.id === charId)?.element || 'gale',
      level,
      className: cls.name,
      stats,
      abilityIds,
    },
    pack: sanitizeDuelPack(rawItems),
  };
}

/** Keep only battle consumables that heal HP/PP, with sane counts (0..20). */
export function sanitizeDuelPack(raw: unknown): Record<string, number> {
  const db = loadDuelDb();
  const out: Record<string, number> = {};
  if (!raw || typeof raw !== 'object') return out;
  const src = raw as Record<string, unknown>;
  for (const item of db.items) {
    if (!isDuelItem(item)) continue;
    const count = src[item.id];
    if (typeof count !== 'number' || !Number.isFinite(count)) continue;
    const n = Math.max(0, Math.min(20, Math.floor(count)));
    if (n > 0) out[item.id] = n;
  }
  return out;
}
