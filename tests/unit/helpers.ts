import fs from 'node:fs';
import path from 'node:path';
import { buildDb, type Dir, type GameDb, type GameState, type Manifest, type ProjectBundle } from '../../src/engine/types';
import { createNewGame } from '../../src/engine/state';
// @ts-ignore - shared plain-JS helper used by the server and the CLI.
import { buildRuntimeManifest } from '../../scripts/lib/art-manifest.mjs';

const ROOT = process.cwd();

function readJson<T = any>(rel: string): T {
  return JSON.parse(fs.readFileSync(path.join(ROOT, rel), 'utf8')) as T;
}

export function loadDb(): GameDb {
  const project = readJson('data/project.json');
  // The runtime manifest is derived from the swap-friendly art manifest, exactly like the server does.
  const manifest = buildRuntimeManifest(readJson('data/art-manifest.json'), readJson('data/palette.json')) as Manifest;
  const data: any = {
    characters: readJson('data/characters.json').characters,
    classes: readJson('data/classes.json').classes,
    abilities: readJson('data/abilities.json').abilities,
    items: readJson('data/items.json').items,
    equipment: readJson('data/equipment.json').equipment,
    tools: readJson('data/tools.json').tools,
    enemies: readJson('data/enemies.json').enemies,
    encounters: readJson('data/encounters.json').encounters,
    shops: readJson('data/shops.json').shops,
    spirits: readJson('data/spirits.json').spirits,
    summons: readJson('data/summons.json').summons,
    dialogues: readJson('data/dialogues.json').dialogues,
    story: readJson('data/story.json').story,
    lore: readJson('data/lore.json').entries,
    npcs: readJson('data/npcs.json').npcs,
  };
  const maps: ProjectBundle['maps'] = {};
  for (const file of fs.readdirSync(path.join(ROOT, 'data/maps'))) {
    if (!file.endsWith('.json')) continue;
    const map = readJson(`data/maps/${file}`);
    maps[map.id] = map;
  }
  return buildDb({ project, manifest, data, maps });
}

export function freshState(db: GameDb = loadDb(), seed = 123456): GameState {
  return createNewGame(db, seed);
}

export function putPlayer(state: GameState, mapId: string, x: number, y: number, direction: Dir): void {
  state.mapId = mapId;
  state.x = x;
  state.y = y;
  state.direction = direction;
  state.visitedMaps[mapId] = true;
}
