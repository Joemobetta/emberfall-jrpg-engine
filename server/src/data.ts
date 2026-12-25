/** Read-only game data the delve server needs (existing items, equipment, tools, enemies). */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { LootEntry } from '../../shared/delve.ts';
import type { LootPool } from './loot.ts';

const DATA_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../data');

export interface DelveEnemy {
  id: string;
  name: string;
  sprite: string;
  level: number;
  boss?: boolean;
}

export interface DelveContent {
  items: { id: string; name: string; price?: number }[];
  equipment: { id: string; name: string; price?: number; slot: string }[];
  tools: { id: string; name: string }[];
  enemies: DelveEnemy[];
  names: Record<string, string>;
  lootPool: LootPool;
  gearBySlot: Record<'weapon' | 'armor' | 'accessory', Set<string>>;
}

let cached: DelveContent | null = null;

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(path.join(DATA_DIR, file), 'utf8')) as T;
}

/** Load the content lists once from data/*.json (the same files the single-player game uses). */
export function loadDelveContent(): DelveContent {
  if (cached) return cached;
  const itemsRaw = readJson<{ items?: { id: string; name: string; kind?: string; price?: number }[] }>('items.json');
  const equipRaw = readJson<{ equipment?: { id: string; name: string; price?: number; slot: string }[] }>('equipment.json');
  const toolsRaw = readJson<{ tools?: { id: string; name: string }[] }>('tools.json');
  const enemiesRaw = readJson<{ enemies?: { id: string; name: string; sprite?: string; level: number; boss?: boolean }[] }>('enemies.json');

  const consumables = (itemsRaw.items || []).filter((it) => it.kind !== 'key');
  const equipment = equipRaw.equipment || [];
  const tools = toolsRaw.tools || [];
  const enemies = (enemiesRaw.enemies || []).map((e) => ({
    id: e.id,
    name: e.name,
    sprite: e.sprite || e.id,
    level: e.level,
    boss: Boolean(e.boss),
  }));

  const names: Record<string, string> = {};
  for (const it of itemsRaw.items || []) names[it.id] = it.name;
  for (const eq of equipment) names[eq.id] = eq.name;
  for (const t of tools) names[t.id] = t.name;
  for (const e of enemies) names[e.id] = e.name;

  const gearBySlot = {
    weapon: new Set(equipment.filter((e) => e.slot === 'weapon').map((e) => e.id)),
    armor: new Set(equipment.filter((e) => e.slot === 'armor').map((e) => e.id)),
    accessory: new Set(equipment.filter((e) => e.slot === 'accessory').map((e) => e.id)),
  };

  cached = {
    items: consumables.map((it) => ({ id: it.id, name: it.name, price: it.price })),
    equipment: equipment.map((eq) => ({ id: eq.id, name: eq.name, price: eq.price, slot: eq.slot })),
    tools: tools.map((t) => ({ id: t.id, name: t.name })),
    enemies,
    names,
    lootPool: {
      items: consumables.map((it) => ({ id: it.id, price: it.price })),
      equipment: equipment.map((eq) => ({ id: eq.id, price: eq.price })),
      tools: tools.map((t) => t.id),
    },
    gearBySlot,
  };
  return cached;
}

/** Attach display names from data/*.json to rolled loot entries (server-side only). */
export function withLootNames(entries: LootEntry[], content: DelveContent = loadDelveContent()): LootEntry[] {
  return entries.map((e) => ({ ...e, name: content.names[e.id] || e.id }));
}

/** Enemies that can appear on delve spawns (bosses are saved for a later stage). */
export function delveSpawnEnemies(content: DelveContent = loadDelveContent()): DelveEnemy[] {
  const normal = content.enemies.filter((e) => !e.boss);
  return normal.length ? normal : content.enemies;
}
