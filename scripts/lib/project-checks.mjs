/**
 * Project checks: data validation and round-trip testing for the editor.
 * Used by the Node server (/api/checks, /api/checks/roundtrip) and unit tests.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { checkArtManifest, readImageSize } from './art-manifest.mjs';
import { validatePalette } from './palette.mjs';

export const BATTLE_COMMANDS = ['attack', 'ability', 'item', 'tool', 'spirit', 'summon', 'defend', 'flee'];

export const LORE_CATEGORY_LIST = ['Places', 'Factions', 'Elements & Gods', 'History', 'Items', 'Magic'];
export const STAT_KEYS = ['maxHp', 'maxPp', 'atk', 'def', 'spd', 'luck'];
export const SCRIPT_OPS = [
  'say', 'wait', 'move', 'giveItem', 'removeItem', 'addGold', 'setFlag', 'setVar', 'unlockLore',
  'setQuest', 'startBattle', 'openShop', 'openInn', 'healParty', 'warp', 'if', 'choice', 'toast', 'end',
];

const isObj = (v) => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const isStr = (v) => typeof v === 'string' && v.trim().length > 0;
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isInt = (v) => Number.isInteger(v);
const arr = (v) => (Array.isArray(v) ? v : []);

function readJsonFile(file) {
  try {
    return { ok: true, value: JSON.parse(fs.readFileSync(file, 'utf8')) };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** List every JSON file under data/ as paths relative to data/ (forward slashes). */
export function listDataJsonFiles(dataDir) {
  const out = [];
  function walk(dir, rel = '') {
    let entries = [];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const ent of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const r = rel ? `${rel}/${ent.name}` : ent.name;
      if (ent.isDirectory()) walk(path.join(dir, ent.name), r);
      else if (ent.name.endsWith('.json')) out.push(r);
    }
  }
  walk(dataDir);
  return out;
}

/** Load every data file (raw file shape, including envelopes). */
export function loadRawData(dataDir) {
  const files = {};
  const errors = [];
  for (const rel of listDataJsonFiles(dataDir)) {
    const res = readJsonFile(path.join(dataDir, ...rel.split('/')));
    if (res.ok) files[rel] = res.value;
    else errors.push({ severity: 'error', file: rel, field: '', message: `Invalid JSON: ${res.error}` });
  }
  const raw = {};
  const pick = (name, key) => {
    const v = files[`${name}.json`];
    if (v == null) return [];
    if (Array.isArray(v)) return v;
    if (key && Array.isArray(v[key])) return v[key];
    return [];
  };
  raw.project = isObj(files['project.json']) ? files['project.json'] : {};
  raw.artManifest = isObj(files['art-manifest.json']) ? files['art-manifest.json'] : null;
  raw.palette = isObj(files['palette.json']) ? files['palette.json'] : null;
  raw.combat = isObj(files['combat.json']) ? files['combat.json'] : null;
  raw.characters = pick('characters', 'characters');
  raw.classes = pick('classes', 'classes');
  raw.abilities = pick('abilities', 'abilities');
  raw.items = pick('items', 'items');
  raw.equipment = pick('equipment', 'equipment');
  raw.tools = pick('tools', 'tools');
  raw.enemies = pick('enemies', 'enemies');
  raw.encounters = pick('encounters', 'encounters');
  raw.shops = pick('shops', 'shops');
  raw.spirits = pick('spirits', 'spirits');
  raw.summons = pick('summons', 'summons');
  raw.lore = pick('lore', 'entries');
  raw.npcs = pick('npcs', 'npcs');
  raw.story = isObj(files['story.json']) && isObj(files['story.json'].story) ? files['story.json'].story : {};
  const dlg = files['dialogues.json'];
  raw.dialogues = isObj(dlg) && isObj(dlg.dialogues) ? dlg.dialogues : isObj(dlg) ? dlg : {};
  raw.maps = {};
  for (const [rel, value] of Object.entries(files)) {
    if (rel.startsWith('maps/') && isObj(value)) raw.maps[value.id || rel.slice(5, -5)] = value;
  }
  return { raw, files, errors };
}

/**
 * Validate the whole project. Returns { ok, errors, filesChecked, errorsByFile }.
 * Each error: { severity: 'error' | 'warning', file, field, message }.
 */
export function validateProject({ dataDir, assetsDir }) {
  const { raw, files, errors } = loadRawData(dataDir);
  const add = (severity, file, field, message) => errors.push({ severity, file, field, message });
  const err = (file, field, message) => add('error', file, field, message);
  const warn = (file, field, message) => add('warning', file, field, message);

  const project = raw.project;
  const elements = new Set(arr(project.elements).map((e) => e.id));
  const loreIds = new Set(arr(raw.lore).map((e) => e.id));
  const sceneIds = new Set(arr(raw.story.scenes).map((s) => s.id));
  const dialogueIds = new Set(Object.keys(raw.dialogues || {}));
  const characterIds = new Set(arr(raw.characters).map((c) => c.id));
  const classIds = new Set(arr(raw.classes).map((c) => c.id));
  const abilityIds = new Set(arr(raw.abilities).map((a) => a.id));
  const itemIds = new Set(arr(raw.items).map((i) => i.id));
  const equipmentIds = new Set(arr(raw.equipment).map((e) => e.id));
  const toolIds = new Set(arr(raw.tools).map((t) => t.id));
  const spiritIds = new Set(arr(raw.spirits).map((s) => s.id));
  const enemyIds = new Set(arr(raw.enemies).map((e) => e.id));
  const encounterIds = new Set(arr(raw.encounters).map((e) => e.id));
  const shopIds = new Set(arr(raw.shops).map((s) => s.id));
  const innIds = new Set(arr(project.inns).map((i) => i.id));
  const questIds = new Set(arr(raw.story.quests).map((q) => q.id));
  const npcIds = new Set(arr(raw.npcs).map((n) => n.id));
  const mapIds = new Set(Object.keys(raw.maps));
  const portraitIds = new Set(Object.values(raw.artManifest?.assets || {}).filter((a) => a.kind === 'portrait').map((a) => a.key));
  const spriteIds = new Set(Object.values(raw.artManifest?.assets || {}).filter((a) => a.kind === 'sprite').map((a) => a.key));
  const enemySpriteIds = new Set(Object.values(raw.artManifest?.assets || {}).filter((a) => a.kind === 'enemy').map((a) => a.key));
  const mapOf = (id) => raw.maps[id];
  const inBounds = (map, x, y) => isObj(map) && isInt(x) && isInt(y) && x >= 0 && y >= 0 && x < map.width && y < map.height;

  const checkElement = (file, field, value, required = true) => {
    if (required && !isStr(value)) { err(file, field, 'Missing element.'); return; }
    if (isStr(value) && elements.size && !elements.has(value)) err(file, field, `Unknown element "${value}".`);
  };
  const checkLoreId = (file, field, id) => {
    if (isStr(id) && !loreIds.has(id)) err(file, field, `Unknown lore entry "${id}".`);
  };
  const checkLoreLinks = (file, field, text) => {
    if (typeof text !== 'string') return;
    const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
    let m;
    while ((m = re.exec(text))) {
      const id = (m[2] || m[1]).trim().toLowerCase().replace(/\s+/g, '_');
      if (!loreIds.has(id)) err(file, `${field}.${id}`, `Broken lore link [[${m[1].trim()}${m[2] ? `|${m[2]}` : ''}]]: no lore entry "${id}".`);
    }
  };
  const checkCondition = (file, field, cond) => {
    if (!cond) return;
    if (!isObj(cond)) { err(file, field, 'Condition must be an object.'); return; }
    if (isStr(cond.lore)) checkLoreId(file, `${field}.lore`, cond.lore);
    if (Array.isArray(cond.all)) cond.all.forEach((c, i) => checkCondition(file, `${field}.all[${i}]`, c));
    if (Array.isArray(cond.any)) cond.any.forEach((c, i) => checkCondition(file, `${field}.any[${i}]`, c));
  };
  const checkDialogueRef = (file, field, id, allowNull = false) => {
    if (id == null && allowNull) return;
    if (!isStr(id)) { err(file, field, 'Dialogue id must be a non-empty string.'); return; }
    if (!dialogueIds.has(id)) err(file, field, `Unknown dialogue "${id}".`);
  };
  const checkSceneRef = (file, field, id) => {
    if (id == null) return;
    if (!isStr(id) || !sceneIds.has(id)) err(file, field, `Unknown scene "${id}".`);
  };
  const checkAbility = (file, field, id) => {
    if (!isStr(id) || !abilityIds.has(id)) err(file, field, `Unknown ability "${id}".`);
  };
  const checkItemLike = (file, field, id) => {
    if (!isStr(id) || !(itemIds.has(id) || equipmentIds.has(id) || toolIds.has(id) || spiritIds.has(id))) {
      err(file, field, `Unknown item/tool/spirit "${id}".`);
    }
  };

  // ---- project.json -------------------------------------------------------
  if (!isStr(project.id)) err('project.json', 'id', 'Project id is required.');
  if (!isStr(project.title)) err('project.json', 'title', 'Project title is required.');
  if (!Array.isArray(project.elements) || !project.elements.length) err('project.json', 'elements', 'At least one element is required.');
  arr(project.elements).forEach((el, i) => {
    if (!isStr(el.id)) err('project.json', `elements[${i}].id`, 'Element id is required.');
  });
  const start = isObj(project.start) ? project.start : {};
  if (!isObj(project.start)) err('project.json', 'start', 'start object is required.');
  arr(start.party).forEach((id, i) => {
    if (!characterIds.has(id)) err('project.json', `start.party[${i}]`, `Unknown character "${id}".`);
  });
  if (isStr(start.mapId) && !mapIds.has(start.mapId)) err('project.json', 'start.mapId', `Unknown map "${start.mapId}".`);
  else if (mapOf(start.mapId) && !inBounds(mapOf(start.mapId), start.x, start.y)) err('project.json', 'start.x', 'Start position is outside the map.');
  for (const id of Object.keys(start.inventory || {})) if (!itemIds.has(id)) err('project.json', `start.inventory.${id}`, `Unknown item "${id}".`);
  arr(start.tools).forEach((id, i) => { if (!toolIds.has(id)) err('project.json', `start.tools[${i}]`, `Unknown tool "${id}".`); });
  arr(project.startLore).forEach((id, i) => checkLoreId('project.json', `startLore[${i}]`, id));
  arr(project.inns).forEach((inn, i) => {
    if (!isStr(inn.id)) err('project.json', `inns[${i}].id`, 'Inn id is required.');
    if (!isStr(inn.name)) err('project.json', `inns[${i}].name`, 'Inn name is required.');
    if (!isNum(inn.price)) err('project.json', `inns[${i}].price`, 'Inn price must be a number.');
  });
  const curves = isObj(project.expCurves) ? project.expCurves : {};
  if (project.defaultCurve && !curves[project.defaultCurve]) err('project.json', 'defaultCurve', `Unknown exp curve "${project.defaultCurve}".`);

  // ---- characters.json ----------------------------------------------------
  arr(raw.characters).forEach((c, i) => {
    const f = `characters[${i}]`;
    if (!isStr(c.id)) err('characters.json', `${f}.id`, 'Character id is required.');
    if (!isStr(c.name)) err('characters.json', `${f}.name`, 'Character name is required.');
    checkElement('characters.json', `${f}.element`, c.element);
    if (!isStr(c.portrait) || (portraitIds.size && !portraitIds.has(c.portrait))) err('characters.json', `${f}.portrait`, `Portrait "${c.portrait}" is not in the art manifest.`);
    if (!isStr(c.sprite) || (spriteIds.size && !spriteIds.has(c.sprite))) err('characters.json', `${f}.sprite`, `Sprite "${c.sprite}" is not in the art manifest.`);
    for (const key of STAT_KEYS) {
      if (!isNum(c.base?.[key])) err('characters.json', `${f}.base.${key}`, `Base ${key} must be a number.`);
      if (!isNum(c.growth?.[key])) err('characters.json', `${f}.growth.${key}`, `Growth ${key} must be a number.`);
    }
    arr(c.innateAbilities).forEach((id, j) => checkAbility('characters.json', `${f}.innateAbilities[${j}]`, id));
    arr(c.learnset).forEach((l, j) => {
      if (!isInt(l.level) || l.level < 1) err('characters.json', `${f}.learnset[${j}].level`, 'Learn level must be a positive integer.');
      checkAbility('characters.json', `${f}.learnset[${j}].abilityId`, l.abilityId);
    });
    for (const [slot, id] of Object.entries(c.startingEquipment || {})) {
      if (id == null) continue;
      const eq = arr(raw.equipment).find((e) => e.id === id);
      if (!eq) err('characters.json', `${f}.startingEquipment.${slot}`, `Unknown equipment "${id}".`);
      else if (eq.slot !== slot) err('characters.json', `${f}.startingEquipment.${slot}`, `"${id}" is ${eq.slot} gear, not ${slot}.`);
    }
    if (c.defaultClass) {
      const cls = arr(raw.classes).find((x) => x.id === c.defaultClass);
      if (!cls) err('characters.json', `${f}.defaultClass`, `Unknown default class "${c.defaultClass}".`);
      else if (cls.character !== 'any' && cls.character !== c.id) err('characters.json', `${f}.defaultClass`, `Class "${c.defaultClass}" belongs to ${cls.character}, not ${c.id}.`);
    }
  });
  const dupCheck = (list, file, keyName = 'id') => {
    const seen = new Set();
    list.forEach((item, i) => {
      const id = item?.[keyName];
      if (!isStr(id)) return;
      if (seen.has(id)) err(file, `[${i}].${keyName}`, `Duplicate id "${id}".`);
      seen.add(id);
    });
  };
  dupCheck(raw.characters, 'characters.json');

  // ---- classes / abilities / items / gear / tools / spirits / summons ------
  dupCheck(raw.classes, 'classes.json');
  arr(raw.classes).forEach((c, i) => {
    const f = `classes[${i}]`;
    if (!isStr(c.id)) err('classes.json', `${f}.id`, 'Class id is required.');
    if (!isStr(c.name)) err('classes.json', `${f}.name`, 'Class name is required.');
    if (!isStr(c.character) || (c.character !== 'any' && !characterIds.has(c.character))) err('classes.json', `${f}.character`, `Class owner "${c.character}" must be "any" or a hero id.`);
    if (!isInt(c.tier) || c.tier < 0) err('classes.json', `${f}.tier`, 'Tier must be a non-negative integer.');
    for (const [el, n] of Object.entries(c.requirements || {})) {
      checkElement('classes.json', `${f}.requirements.${el}`, el);
      if (!isInt(n) || n < 1) err('classes.json', `${f}.requirements.${el}`, 'Spirit requirement must be a positive integer.');
    }
    for (const [k, v] of Object.entries(c.multipliers || {})) if (!STAT_KEYS.includes(k) || !isNum(v)) err('classes.json', `${f}.multipliers.${k}`, 'Multipliers must be numbers on HP/PP/ATK/DEF/SPD/LUCK.');
    for (const [k, v] of Object.entries(c.bonuses || {})) if (!STAT_KEYS.includes(k) || !isNum(v)) err('classes.json', `${f}.bonuses.${k}`, 'Bonuses must be numbers on HP/PP/ATK/DEF/SPD/LUCK.');
    arr(c.abilityIds).forEach((id, j) => checkAbility('classes.json', `${f}.abilityIds[${j}]`, id));
  });
  dupCheck(raw.abilities, 'abilities.json');
  arr(raw.abilities).forEach((a, i) => {
    const f = `abilities[${i}]`;
    if (!isStr(a.id)) err('abilities.json', `${f}.id`, 'Ability id is required.');
    if (!isStr(a.name)) err('abilities.json', `${f}.name`, 'Ability name is required.');
    if (!['damage', 'heal', 'buff', 'field', 'revive'].includes(a.kind)) err('abilities.json', `${f}.kind`, `Unknown ability kind "${a.kind}".`);
    if (!isNum(a.ppCost) || a.ppCost < 0) err('abilities.json', `${f}.ppCost`, 'PP cost must be zero or more.');
    if (!isNum(a.power)) err('abilities.json', `${f}.power`, 'Power must be a number.');
    if (!['enemy', 'all-enemies', 'ally', 'all-allies', 'self', 'tile'].includes(a.target)) err('abilities.json', `${f}.target`, `Unknown target "${a.target}".`);
    checkElement('abilities.json', `${f}.element`, a.element);
  });
  dupCheck(raw.items, 'items.json');
  arr(raw.items).forEach((it, i) => {
    const f = `items[${i}]`;
    if (!isStr(it.id) || !isStr(it.name)) err('items.json', `${f}.id`, 'Item id and name are required.');
    if (!['consumable', 'key'].includes(it.kind)) err('items.json', `${f}.kind`, 'Item kind must be "consumable" or "key".');
    if (it.price !== undefined && !isNum(it.price)) err('items.json', `${f}.price`, 'Price must be a number.');
  });
  dupCheck(raw.equipment, 'equipment.json');
  arr(raw.equipment).forEach((eq, i) => {
    const f = `equipment[${i}]`;
    if (!isStr(eq.id) || !isStr(eq.name)) err('equipment.json', `${f}.id`, 'Equipment id and name are required.');
    if (!['weapon', 'armor', 'accessory'].includes(eq.slot)) err('equipment.json', `${f}.slot`, `Unknown slot "${eq.slot}".`);
    if (!isNum(eq.price)) err('equipment.json', `${f}.price`, 'Price must be a number.');
    for (const [k, v] of Object.entries(eq.bonus || {})) if (!STAT_KEYS.includes(k) || !isNum(v)) err('equipment.json', `${f}.bonus.${k}`, 'Bonuses must be numbers on HP/PP/ATK/DEF/SPD/LUCK.');
  });
  dupCheck(raw.tools, 'tools.json');
  arr(raw.tools).forEach((t, i) => {
    if (!isStr(t.id) || !isStr(t.name)) err('tools.json', `tools[${i}].id`, 'Tool id and name are required.');
    if (t.mapEffect && t.mapEffect !== 'arrow') warn('tools.json', `tools[${i}].mapEffect`, `Unknown map effect "${t.mapEffect}".`);
  });
  dupCheck(raw.spirits, 'spirits.json');
  arr(raw.spirits).forEach((s, i) => {
    if (!isStr(s.id) || !isStr(s.name)) err('spirits.json', `spirits[${i}].id`, 'Spirit id and name are required.');
    checkElement('spirits.json', `spirits[${i}].element`, s.element);
  });
  dupCheck(raw.summons, 'summons.json');
  arr(raw.summons).forEach((s, i) => {
    const f = `summons[${i}]`;
    if (!isStr(s.id) || !isStr(s.name)) err('summons.json', `${f}.id`, 'Summon id and name are required.');
    if (s.spiritId && !spiritIds.has(s.spiritId)) err('summons.json', `${f}.spiritId`, `Unknown spirit "${s.spiritId}".`);
    checkElement('summons.json', `${f}.element`, s.element);
    if (!isNum(s.cost) || !isNum(s.power)) err('summons.json', `${f}.power`, 'Summon cost and power must be numbers.');
  });

  // ---- enemies / encounters / shops ---------------------------------------
  dupCheck(raw.enemies, 'enemies.json');
  arr(raw.enemies).forEach((e, i) => {
    const f = `enemies[${i}]`;
    if (!isStr(e.id) || !isStr(e.name)) err('enemies.json', `${f}.id`, 'Enemy id and name are required.');
    if (!isStr(e.sprite)) err('enemies.json', `${f}.sprite`, 'Enemy sprite key is required.');
    else if (enemySpriteIds.size && !enemySpriteIds.has(e.sprite)) err('enemies.json', `${f}.sprite`, `Enemy sprite "${e.sprite}" is not in the art manifest. Pick a registered enemy key in the editor Enemies page.`);
    checkElement('enemies.json', `${f}.element`, e.element);
    for (const k of ['maxHp', 'atk', 'def', 'spd']) if (!isNum(e.stats?.[k])) err('enemies.json', `${f}.stats.${k}`, 'Enemy stat must be a number.');
    if (!isNum(e.exp) || !isNum(e.gold)) err('enemies.json', `${f}.exp`, 'EXP and gold must be numbers.');
    if (!isObj(e.ai) || !Array.isArray(e.ai.pattern)) err('enemies.json', `${f}.ai.pattern`, 'AI pattern must be an array.');
  });
  dupCheck(raw.encounters, 'encounters.json');
  arr(raw.encounters).forEach((en, i) => {
    const f = `encounters[${i}]`;
    if (!isStr(en.id) || !isStr(en.name)) err('encounters.json', `${f}.id`, 'Encounter id and name are required.');
    if (!Array.isArray(en.enemies) || !en.enemies.length) err('encounters.json', `${f}.enemies`, 'Encounter needs at least one enemy.');
    arr(en.enemies).forEach((id, j) => { if (!enemyIds.has(id)) err('encounters.json', `${f}.enemies[${j}]`, `Unknown enemy "${id}".`); });
  });
  dupCheck(raw.shops, 'shops.json');
  arr(raw.shops).forEach((s, i) => {
    const f = `shops[${i}]`;
    if (!isStr(s.id) || !isStr(s.name)) err('shops.json', `${f}.id`, 'Shop id and name are required.');
    arr(s.wares).forEach((w, j) => {
      if (w.type === 'equipment') { if (!equipmentIds.has(w.id)) err('shops.json', `${f}.wares[${j}].id`, `Unknown equipment "${w.id}".`); }
      else if (!itemIds.has(w.id)) err('shops.json', `${f}.wares[${j}].id`, `Unknown item "${w.id}".`);
    });
  });

  // ---- lore.json ----------------------------------------------------------
  dupCheck(raw.lore, 'lore.json');
  arr(raw.lore).forEach((e, i) => {
    const f = `entries[${i}]`;
    if (!isStr(e.id) || !/^[a-z0-9][a-z0-9_-]*$/.test(e.id)) err('lore.json', `${f}.id`, 'Lore id must be lowercase letters, digits, "_" or "-".');
    if (!isStr(e.title)) err('lore.json', `${f}.title`, 'Lore title is required.');
    if (!isStr(e.category) || !LORE_CATEGORY_LIST.includes(e.category)) err('lore.json', `${f}.category`, `Category must be one of: ${LORE_CATEGORY_LIST.join(', ')}.`);
    if (e.tags !== undefined && !Array.isArray(e.tags)) err('lore.json', `${f}.tags`, 'Tags must be a list of strings.');
    checkLoreLinks('lore.json', `${f}.body`, e.body);
    checkLoreLinks('lore.json', `${f}.summary`, e.summary);
    arr(e.related).forEach((id, j) => checkLoreId('lore.json', `${f}.related[${j}]`, id));
  });

  // ---- dialogues.json -----------------------------------------------------
  for (const [id, node] of Object.entries(raw.dialogues || {})) {
    const f = `dialogues.${id}`;
    if (!isObj(node)) { err('dialogues.json', f, 'Dialogue node must be an object.'); continue; }
    if (!Array.isArray(node.pages) || !node.pages.length) err('dialogues.json', `${f}.pages`, 'Dialogue needs at least one page.');
    arr(node.pages).forEach((p, i) => checkLoreLinks('dialogues.json', `${f}.pages[${i}]`, p));
    if (node.portrait != null && (!isStr(node.portrait) || (portraitIds.size && !portraitIds.has(node.portrait)))) err('dialogues.json', `${f}.portrait`, `Portrait "${node.portrait}" is not in the art manifest.`);
    if (node.next != null) checkDialogueRef('dialogues.json', `${f}.next`, node.next);
    checkSceneRef('dialogues.json', `${f}.scene`, node.scene);
    arr(node.choices).forEach((c, j) => {
      if (!isStr(c.text)) err('dialogues.json', `${f}.choices[${j}].text`, 'Choice text is required.');
      checkLoreLinks('dialogues.json', `${f}.choices[${j}].text`, c.text);
      checkCondition('dialogues.json', `${f}.choices[${j}].condition`, c.condition);
      if (c.next != null) checkDialogueRef('dialogues.json', `${f}.choices[${j}].next`, c.next);
      checkSceneRef('dialogues.json', `${f}.choices[${j}].scene`, c.scene);
    });
  }

  // ---- story.json ---------------------------------------------------------
  const story = raw.story || {};
  dupCheck(arr(story.chapters), 'story.json');
  const chapterIds = new Set(arr(story.chapters).map((c) => c.id));
  dupCheck(arr(story.scenes), 'story.json');
  dupCheck(arr(story.quests), 'story.json');
  dupCheck(arr(story.variables), 'story.json');
  const checkSteps = (steps, file, field) => {
    arr(steps).forEach((step, i) => {
      const base = `${field}[${i}]`;
      if (!isObj(step) || !isStr(step.op)) { err(file, `${base}.op`, 'Script step needs an op.'); return; }
      if (!SCRIPT_OPS.includes(step.op)) { err(file, `${base}.op`, `Unknown script op "${step.op}".`); return; }
      switch (step.op) {
        case 'say': checkDialogueRef(file, `${base}.dialogue`, step.dialogue); break;
        case 'move':
          if (!isStr(step.entity)) err(file, `${base}.entity`, 'Move needs an entity id.');
          if (!isNum(step.dx) && !isNum(step.dy)) err(file, `${base}.dx`, 'Move needs dx or dy.');
          break;
        case 'wait': if (!isNum(step.ms)) err(file, `${base}.ms`, 'Wait needs ms.'); break;
        case 'giveItem': case 'removeItem': checkItemLike(file, `${base}.itemId`, step.itemId); break;
        case 'addGold': if (!isNum(step.amount)) err(file, `${base}.amount`, 'addGold needs amount.'); break;
        case 'setFlag': if (!isStr(step.flag)) err(file, `${base}.flag`, 'setFlag needs flag.'); break;
        case 'setVar': if (!isStr(step.variable)) err(file, `${base}.variable`, 'setVar needs variable.'); if (!isNum(step.value)) err(file, `${base}.value`, 'setVar needs a number.'); break;
        case 'unlockLore':
          for (const [j, id] of (Array.isArray(step.loreId) ? step.loreId : [step.loreId]).entries()) checkLoreId(file, `${base}.loreId[${j}]`, id);
          break;
        case 'setQuest':
          if (!questIds.has(step.questId)) err(file, `${base}.questId`, `Unknown quest "${step.questId}".`);
          break;
        case 'startBattle': if (!encounterIds.has(step.encounterId)) err(file, `${base}.encounterId`, `Unknown encounter "${step.encounterId}".`); break;
        case 'openShop': if (!shopIds.has(step.shopId)) err(file, `${base}.shopId`, `Unknown shop "${step.shopId}".`); break;
        case 'openInn': if (!innIds.has(step.innId)) err(file, `${base}.innId`, `Unknown inn "${step.innId}".`); break;
        case 'warp':
          if (!mapIds.has(step.mapId)) err(file, `${base}.mapId`, `Unknown map "${step.mapId}".`);
          else if (!inBounds(mapOf(step.mapId), step.x, step.y)) err(file, `${base}.x`, 'Warp target is outside the map.');
          break;
        case 'if': checkCondition(file, `${base}.cond`, step.cond); checkSteps(step.then, file, `${base}.then`); checkSteps(step.else, file, `${base}.else`); break;
        case 'choice':
          arr(step.options).forEach((o, j) => { checkCondition(file, `${base}.options[${j}].condition`, o.condition); checkSteps(o.then, file, `${base}.options[${j}].then`); });
          break;
        default: break;
      }
    });
  };
  arr(story.scenes).forEach((s, i) => {
    const f = `scenes[${i}]`;
    if (!isStr(s.id) || !isStr(s.title)) err('story.json', `${f}.id`, 'Scene id and title are required.');
    if (s.chapterId && !chapterIds.has(s.chapterId)) err('story.json', `${f}.chapterId`, `Unknown chapter "${s.chapterId}".`);
    if (s.mapId && !mapIds.has(s.mapId)) err('story.json', `${f}.mapId`, `Unknown map "${s.mapId}".`);
    arr(s.links).forEach((id, j) => { if (!sceneIds.has(id)) err('story.json', `${f}.links[${j}]`, `Scene links to unknown scene "${id}".`); });
    arr(s.characters).forEach((id, j) => { if (!characterIds.has(id) && !npcIds.has(id)) err('story.json', `${f}.characters[${j}]`, `Unknown character or NPC "${id}".`); });
    arr(s.lore).forEach((id, j) => checkLoreId('story.json', `${f}.lore[${j}]`, id));
    checkSteps(s.event, 'story.json', `${f}.event`);
  });
  arr(story.quests).forEach((q, i) => {
    const f = `quests[${i}]`;
    if (!isStr(q.id) || !isStr(q.title)) err('story.json', `${f}.id`, 'Quest id and title are required.');
    if (!Array.isArray(q.steps)) err('story.json', `${f}.steps`, 'Quest needs a steps list.');
    arr(q.steps).forEach((st, j) => {
      if (!isStr(st.text)) err('story.json', `${f}.steps[${j}].text`, 'Quest step text is required.');
    });
    const rewards = isObj(q.rewards) ? q.rewards : {};
    if (rewards.gold !== undefined && !isNum(rewards.gold)) err('story.json', `${f}.rewards.gold`, 'Reward gold must be a number.');
    arr(rewards.items).forEach((it, j) => { if (!itemIds.has(it.itemId)) err('story.json', `${f}.rewards.items[${j}].itemId`, `Unknown item "${it.itemId}".`); });
    arr(rewards.lore).forEach((id, j) => checkLoreId('story.json', `${f}.rewards.lore[${j}]`, id));
  });

  // ---- npcs.json ----------------------------------------------------------
  dupCheck(raw.npcs, 'npcs.json');
  arr(raw.npcs).forEach((n, i) => {
    const f = `npcs[${i}]`;
    if (!isStr(n.id) || !isStr(n.name)) err('npcs.json', `${f}.id`, 'NPC id and name are required.');
    if (!isStr(n.sprite) || (spriteIds.size && !spriteIds.has(n.sprite))) err('npcs.json', `${f}.sprite`, `Sprite "${n.sprite}" is not in the art manifest.`);
    if (n.portrait != null && (!isStr(n.portrait) || (portraitIds.size && !portraitIds.has(n.portrait)))) err('npcs.json', `${f}.portrait`, `Portrait "${n.portrait}" is not in the art manifest.`);
    if (n.home) {
      const hm = mapOf(n.home.mapId);
      if (!hm) err('npcs.json', `${f}.home.mapId`, `Unknown map "${n.home.mapId}".`);
      else if (!inBounds(hm, n.home.x, n.home.y)) err('npcs.json', `${f}.home.x`, 'Home tile is outside the map.');
    } else err('npcs.json', `${f}.home`, 'NPC home is required.');
    arr(n.schedule).forEach((row, j) => {
      const rf = `${f}.schedule[${j}]`;
      const timeRe = /^([01]?\d|2[0-3]):[0-5]\d$/;
      if (!timeRe.test(String(row.from || ''))) err('npcs.json', `${rf}.from`, 'Use HH:MM (24h), e.g. 08:00.');
      if (!timeRe.test(String(row.to || ''))) err('npcs.json', `${rf}.to`, 'Use HH:MM (24h), e.g. 18:00.');
      const sm = mapOf(row.mapId);
      if (!sm) err('npcs.json', `${rf}.mapId`, `Unknown map "${row.mapId}".`);
      else if (!inBounds(sm, row.x, row.y)) err('npcs.json', `${rf}.x`, 'Schedule tile is outside the map.');
    });
    const checkDialogue = (ref, field) => {
      if (typeof ref === 'string') checkDialogueRef('npcs.json', field, ref);
      else if (isObj(ref)) {
        if (ref.default != null) checkDialogueRef('npcs.json', `${field}.default`, ref.default);
        arr(ref.branches).forEach((b, j) => {
          checkCondition('npcs.json', `${field}.branches[${j}].condition`, b.condition);
          checkDialogueRef('npcs.json', `${field}.branches[${j}].dialogue`, b.dialogue);
        });
      } else err('npcs.json', field, 'Dialogue must be a dialogue id or { default, branches }.');
    };
    checkDialogue(n.dialogue, `${f}.dialogue`);
    arr(n.relationships).forEach((rel, j) => {
      const rf = `${f}.relationships[${j}]`;
      if (rel.npcId) { if (!npcIds.has(rel.npcId)) err('npcs.json', `${rf}.npcId`, `Unknown NPC "${rel.npcId}".`); if (rel.npcId === n.id) warn('npcs.json', rf, 'NPC relates to itself.'); }
      if (rel.factionId) {
        if (!loreIds.has(rel.factionId)) err('npcs.json', `${rf}.factionId`, `Unknown faction/lore entry "${rel.factionId}".`);
        else if (arr(raw.lore).find((e) => e.id === rel.factionId)?.category !== 'Factions') warn('npcs.json', `${rf}.factionId`, `"${rel.factionId}" is not in the Factions category.`);
      }
      if (!rel.npcId && !rel.factionId) err('npcs.json', rf, 'Relationship needs npcId or factionId.');
    });
    if (n.shopId && !shopIds.has(n.shopId)) err('npcs.json', `${f}.shopId`, `Unknown shop "${n.shopId}".`);
    if (n.activity && n.activity.kind && n.activity.kind !== 'none') {
      if (!['shop', 'inn', 'quest', 'side'].includes(n.activity.kind)) err('npcs.json', `${f}.activity.kind`, `Unknown activity kind "${n.activity.kind}".`);
      if (n.activity.kind === 'shop' && n.activity.id && !shopIds.has(n.activity.id)) err('npcs.json', `${f}.activity.id`, `Unknown shop "${n.activity.id}".`);
      if (n.activity.kind === 'inn' && n.activity.id && !innIds.has(n.activity.id)) err('npcs.json', `${f}.activity.id`, `Unknown inn "${n.activity.id}".`);
      if (n.activity.kind === 'quest' && n.activity.id && !questIds.has(n.activity.id)) err('npcs.json', `${f}.activity.id`, `Unknown quest "${n.activity.id}".`);
    }
    if (n.loreId) checkLoreId('npcs.json', `${f}.loreId`, n.loreId);
  });

  // ---- maps ---------------------------------------------------------------
  for (const [mapId, map] of Object.entries(raw.maps)) {
    const file = `maps/${mapId}.json`;
    if (!isStr(map.id)) err(file, 'id', 'Map id is required.');
    if (!isStr(map.name)) err(file, 'name', 'Map name is required.');
    if (!isInt(map.width) || !isInt(map.height) || map.width < 1 || map.height < 1) { err(file, 'width', 'Map width and height must be positive integers.'); continue; }
    const area = map.width * map.height;
    const ts = Object.values(files['art-manifest.json']?.assets || {}).find((a) => a.kind === 'tileset' && a.key === map.tileset);
    if (!ts) err(file, 'tileset', `Tileset "${map.tileset}" is not in the art manifest.`);
    for (const layerName of ['ground', 'detail', 'overlay']) {
      const layer = map.layers?.[layerName];
      if (!Array.isArray(layer) || layer.length !== area) { err(file, `layers.${layerName}`, `Layer must have ${area} cells (${map.width}x${map.height}).`); continue; }
      layer.forEach((cell, i) => {
        if (cell == null) return;
        if (!ts?.tiles?.[cell]) err(file, `layers.${layerName}[${i}]`, `Unknown tile "${cell}" for tileset "${map.tileset}".`);
      });
    }
    if (map.collision !== undefined) {
      if (!Array.isArray(map.collision) || map.collision.length !== map.height || map.collision.some((row) => !Array.isArray(row) || row.length !== map.width)) {
        err(file, 'collision', `Collision must be ${map.height} rows of ${map.width} cells.`);
      }
    }
    if (!inBounds(map, map.spawn?.x, map.spawn?.y)) err(file, 'spawn', 'Spawn must be inside the map.');
    arr(map.encounters?.groups).forEach((g, i) => { if (!encounterIds.has(g)) err(file, `encounters.groups[${i}]`, `Unknown encounter "${g}".`); });
    dupCheck(arr(map.objects), file, 'id');
    dupCheck(arr(map.entities), file, 'id');
    arr(map.objects).forEach((o, i) => {
      const f = `objects[${i}]`;
      if (!isStr(o.id) || !isStr(o.kind)) { err(file, `${f}.id`, 'Object id and kind are required.'); return; }
      if (!inBounds(map, o.x, o.y)) err(file, `${f}.x`, 'Object is outside the map.');
      if (o.kind === 'gate' && o.keyId && !itemIds.has(o.keyId)) err(file, `${f}.keyId`, `Unknown key item "${o.keyId}".`);
    });
    arr(map.entities).forEach((e, i) => {
      const f = `entities[${i}]`;
      if (!isStr(e.id) || !isStr(e.kind)) { err(file, `${f}.id`, 'Entity id and kind are required.'); return; }
      if (!inBounds(map, e.x, e.y)) err(file, `${f}.x`, 'Entity is outside the map.');
      if (e.kind === 'npc') {
        if (e.npcId && !npcIds.has(e.npcId)) err(file, `${f}.npcId`, `Unknown NPC record "${e.npcId}".`);
        if (e.sprite && spriteIds.size && !spriteIds.has(e.sprite)) err(file, `${f}.sprite`, `Sprite "${e.sprite}" is not in the art manifest.`);
        if (e.dialogue) {
          if (typeof e.dialogue === 'string') checkDialogueRef(file, `${f}.dialogue`, e.dialogue);
          else arr(e.dialogue?.branches).forEach((b, j) => checkDialogueRef(file, `${f}.dialogue.branches[${j}].dialogue`, b.dialogue));
        }
      } else if (e.kind === 'chest') {
        if (e.itemId && !itemIds.has(e.itemId)) err(file, `${f}.itemId`, `Unknown item "${e.itemId}".`);
        if (e.toolId && !toolIds.has(e.toolId)) err(file, `${f}.toolId`, `Unknown tool "${e.toolId}".`);
        if (e.spiritId && !spiritIds.has(e.spiritId)) err(file, `${f}.spiritId`, `Unknown spirit "${e.spiritId}".`);
      } else if (e.kind === 'sign' || e.kind === 'door' || e.kind === 'trigger') {
        if (e.dialogueId && !dialogueIds.has(e.dialogueId)) err(file, `${f}.dialogueId`, `Unknown dialogue "${e.dialogueId}".`);
        if (e.action === 'shop' && e.shopId && !shopIds.has(e.shopId)) err(file, `${f}.shopId`, `Unknown shop "${e.shopId}".`);
        if (e.action === 'inn' && e.innId && !innIds.has(e.innId)) err(file, `${f}.innId`, `Unknown inn "${e.innId}".`);
        if (e.sceneId && !sceneIds.has(e.sceneId)) err(file, `${f}.sceneId`, `Unknown scene "${e.sceneId}".`);
        if (e.marker && enemySpriteIds.size && !enemySpriteIds.has(e.marker)) err(file, `${f}.marker`, `Enemy marker "${e.marker}" is not in the art manifest.`);
      } else if (e.kind === 'building') {
        if (!isStr(e.building)) err(file, `${f}.building`, 'Building entity needs a building key (for example "shop_tilda").');
        else if (raw.artManifest && !Object.values(raw.artManifest.assets || {}).some((a) => a && a.kind === 'building' && a.key === e.building)) {
          err(file, `${f}.building`, `Building "${e.building}" is not in the art manifest.`);
        }
      } else if (!['savepoint', 'sign', 'door', 'trigger', 'chest', 'npc', 'portal', 'building'].includes(e.kind)) {
        warn(file, `${f}.kind`, `Unknown entity kind "${e.kind}".`);
      }
    });
    arr(map.warps).forEach((w, i) => {
      const f = `warps[${i}]`;
      if (!mapIds.has(w.toMap)) err(file, `${f}.toMap`, `Unknown map "${w.toMap}".`);
      else if (!inBounds(mapOf(w.toMap), w.toX, w.toY)) err(file, `${f}.toX`, 'Warp target is outside the destination map.');
      if (!inBounds(map, w.x, w.y)) err(file, `${f}.x`, 'Warp source is outside the map.');
    });
  }

  // ---- NPC placement on maps ---------------------------------------------
  const tileSolidRaw = (map, x, y) => {
    if (!inBounds(map, x, y)) return true;
    if (map.collision && map.collision[y] && map.collision[y][x] === 1) return true;
    const ts = Object.values(raw.artManifest?.assets || {}).find((a) => a && a.kind === 'tileset' && a.key === map.tileset);
    const i = y * map.width + x;
    for (const layerName of ['overlay', 'detail', 'ground']) {
      const tileId = map.layers?.[layerName]?.[i];
      if (!tileId) continue;
      return Boolean(ts?.tiles?.[tileId]?.solid);
    }
    return false;
  };
  const FACING_DELTA = { down: [0, 1], up: [0, -1], left: [-1, 0], right: [1, 0] };
  arr(raw.npcs).forEach((n, i) => {
    const f = `npcs[${i}]`;
    const homeMap = mapOf(n.home?.mapId);
    if (!homeMap || !inBounds(homeMap, n.home.x, n.home.y)) return;
    const ent = arr(homeMap.entities).find((e) => e && e.kind === 'npc' && (e.npcId === n.id || e.id === `npc_${n.id}`));
    if (!ent) {
      err('npcs.json', `${f}.home`, `NPC "${n.id}" is not placed on map "${n.home.mapId}". Use the map placement picker to place it.`);
      return;
    }
    if (ent.x !== n.home.x || ent.y !== n.home.y) {
      warn('npcs.json', `${f}.home`, `NPC "${n.id}" map entity is at (${ent.x}, ${ent.y}), not at home (${n.home.x}, ${n.home.y}). Save the NPC in the editor to sync the entity.`);
    }
    const checkSpot = (map, x, y, facing, field, label) => {
      if (tileSolidRaw(map, x, y)) {
        err('npcs.json', field.replace(/\.facing$/, ''), `${label} tile (${x}, ${y}) on "${map.id}" is solid; pick a free tile.`);
        return;
      }
      const d = FACING_DELTA[facing || 'down'];
      if (!d) { err('npcs.json', field, `Facing "${facing}" must be down, left, right or up.`); return; }
      const fx = x + d[0], fy = y + d[1];
      if (!inBounds(map, fx, fy) || tileSolidRaw(map, fx, fy)) {
        warn('npcs.json', field, `${label} tile in front (${fx}, ${fy}) is blocked; the player cannot stand there to talk.`);
      }
    };
    checkSpot(homeMap, n.home.x, n.home.y, n.home.facing || 'down', `${f}.home.facing`, 'Home');
    arr(n.schedule).forEach((row, j) => {
      const sm = mapOf(row.mapId);
      if (!sm || !inBounds(sm, row.x, row.y)) return;
      checkSpot(sm, row.x, row.y, row.facing || 'down', `${f}.schedule[${j}].facing`, 'Schedule');
    });
  });

  // ---- art manifest -------------------------------------------------------
  if (raw.artManifest) {
    const art = checkArtManifest(raw.artManifest, { assetsDir, file: 'art-manifest.json' });
    for (const e of art.errors) errors.push(e);
  } else {
    err('art-manifest.json', '', 'Art manifest is missing. Run "npm run art:sync" or "node scripts/art-manifest.mjs --init".');
  }

  // ---- master palette ------------------------------------------------------
  if (files['palette.json'] != null) {
    for (const e of validatePalette(raw.palette)) err('palette.json', e.field, e.message);
  } else {
    warn('palette.json', '', 'Master palette data/palette.json is missing. Run "npm run style:check" to create or check it.');
  }

  // ---- combat module config ------------------------------------------------
  if (files['combat.json'] != null) {
    const combat = raw.combat;
    if (!isObj(combat) || !isStr(combat.active)) {
      err('combat.json', 'active', 'data/combat.json needs { "active": "<module id>" }.');
    } else {
      const active = combat.active.trim();
      if (!/^[a-z0-9][a-z0-9_-]{0,31}$/.test(active)) {
        err('combat.json', 'active', `"${combat.active}" is not a valid combat module id (use lowercase letters, numbers, "-" or "_").`);
      } else {
        const publicDir = path.dirname(assetsDir);
        const moduleDir = path.join(publicDir, 'combat', active);
        if (!fs.existsSync(path.join(moduleDir, 'manifest.json')) || !fs.existsSync(path.join(moduleDir, 'module.js')) || !fs.existsSync(path.join(moduleDir, 'rules.json'))) {
          warn('combat.json', 'active', `Combat module "${active}" is missing under public/combat/${active}/. The game falls back to "sun".`);
        }
      }
    }
  } else {
    warn('combat.json', '', 'data/combat.json is missing. The game will use "sun".');
  }

  // ---- icon slots: every item, gear, tool and battle command has a cell -----
  const artAssets = raw.artManifest?.assets || {};
  const itemSlots = new Set(Array.isArray(artAssets['icons.items']?.slots) ? artAssets['icons.items'].slots : []);
  const commandSlots = new Set(Array.isArray(artAssets['icons.commands']?.slots) ? artAssets['icons.commands'].slots : []);
  if (artAssets['icons.items']) {
    for (const [list, file] of [[raw.items, 'items.json'], [raw.equipment, 'equipment.json'], [raw.tools, 'tools.json']]) {
      arr(list).forEach((it, i) => {
        if (isStr(it?.id) && !itemSlots.has(it.id)) {
          warn(file, `[${i}].id`, `No icon slot "${it.id}" in icons.items. Add "${it.id}" to the slots list in data/art-manifest.json so it gets an icon cell.`);
        }
      });
    }
  }
  if (artAssets['icons.commands']) {
    for (const cmd of BATTLE_COMMANDS) {
      if (!commandSlots.has(cmd)) warn('art-manifest.json', 'assets.icons.commands.slots', `Battle command "${cmd}" has no icon slot in icons.commands.`);
    }
  }

  const errorsByFile = {};
  for (const e of errors) {
    if (!errorsByFile[e.file]) errorsByFile[e.file] = [];
    errorsByFile[e.file].push(e);
  }
  return {
    ok: errors.every((e) => e.severity !== 'error'),
    errors,
    errorsByFile,
    filesChecked: Object.keys(files).length,
    summary: {
      errors: errors.filter((e) => e.severity === 'error').length,
      warnings: errors.filter((e) => e.severity === 'warning').length,
      files: Object.keys(errorsByFile).length,
    },
  };
}

/** Validate a single named data file (used for save feedback). */
export function validateDataName({ dataDir, assetsDir, name }) {
  const result = validateProject({ dataDir, assetsDir });
  const file = name === 'story' ? 'story.json' : name === 'dialogues' ? 'dialogues.json' : name === 'art-manifest' ? 'art-manifest.json' : name.startsWith('maps/') ? `${name}.json` : `${name}.json`;
  return {
    ...result,
    errors: result.errors.filter((e) => e.file === file),
  };
}

/**
 * Round-trip test: load each JSON file, save it (canonical pretty JSON) to a temp
 * folder, reload it, and compare the parsed object and text.
 */
export async function roundTripData({ dataDir }) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-roundtrip-'));
  const results = [];
  const files = listDataJsonFiles(dataDir);
  try {
    for (const rel of files) {
      const src = path.join(dataDir, ...rel.split('/'));
      const entry = { file: rel, ok: false, bytes: 0, message: '' };
      try {
        const originalText = fs.readFileSync(src, 'utf8');
        const original = JSON.parse(originalText);
        const savedText = JSON.stringify(original, null, 2) + '\n';
        const dst = path.join(tmp, ...rel.split('/'));
        fs.mkdirSync(path.dirname(dst), { recursive: true });
        fs.writeFileSync(dst, savedText, 'utf8');
        const reloadedText = fs.readFileSync(dst, 'utf8');
        const reloaded = JSON.parse(reloadedText);
        entry.bytes = Buffer.byteLength(savedText, 'utf8');
        if (JSON.stringify(original) !== JSON.stringify(reloaded)) {
          entry.message = 'Reloaded data differs from the saved data.';
        } else if (reloadedText !== savedText) {
          entry.message = 'Reloaded text differs from the saved text.';
        } else {
          entry.ok = true;
          entry.message = originalText === savedText ? 'Unchanged' : 'Normalized formatting (data equal)';
        }
      } catch (err) {
        entry.message = err instanceof Error ? err.message : String(err);
      }
      results.push(entry);
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  const failures = results.filter((r) => !r.ok);
  return {
    ok: failures.length === 0,
    files: results.length,
    passed: results.length - failures.length,
    failed: failures.length,
    results,
    ranAt: new Date().toISOString(),
  };
}

export { readImageSize };
