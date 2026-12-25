#!/usr/bin/env node
/**
 * Demo seed for Stage 1 of the Aurelith Engine.
 * Writes readable JSON files under data/ and data/maps/. Run with `npm run seed`.
 * After stage 2 ships, the editor is the normal way to edit these files.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DATA = path.join(ROOT, 'data');
const MAPS = path.join(DATA, 'maps');
fs.mkdirSync(MAPS, { recursive: true });

function writeJson(name, value) {
  fs.writeFileSync(path.join(DATA, name), JSON.stringify(value, null, 2) + '\n');
}

// ---------------------------------------------------------------------------
// Project + database
// ---------------------------------------------------------------------------
const project = {
  id: 'emberfall',
  title: 'Emberfall',
  subtitle: 'The Sunken Bell',
  engine: 'Aurelith Engine',
  version: '0.2.0-stage2',
  description:
    'A short original JRPG demo: a quiet town, a bell that rings out of tune, and an old aqueduct with two puzzle rooms and a restless spirit.',
  start: {
    mapId: 'town',
    x: 14,
    y: 15,
    direction: 'up',
    party: ['rin', 'mira', 'tobin', 'sable'],
    level: 1,
    gold: 40,
    inventory: { herb: 3, ether_drop: 1 },
    tools: [],
    flags: {},
  },
  elements: [
    { id: 'ember', name: 'Ember', color: '#ff7a45', description: 'Heat, courage and sudden dawn. Strong against Moss.' },
    { id: 'tide', name: 'Tide', color: '#52b7ff', description: 'Memory, healing and patient water. Strong against Ember.' },
    { id: 'moss', name: 'Moss', color: '#7bd36b', description: 'Endurance, root and stone. Strong against Tide.' },
    { id: 'gale', name: 'Gale', color: '#e8d98a', description: 'Motion, luck and the space between notes.' },
  ],
  expCurves: {
    standard: { label: 'Standard', base: 16, power: 1.35, multiplier: 1, maxLevel: 30 },
  },
  defaultCurve: 'standard',
  inns: [
    {
      id: 'wayfarer_rest',
      name: "The Wayfarer's Rest",
      price: 10,
      greeting: 'A warm bed and a hot bowl of stew for 10 gold?',
      restText: 'You wake to the smell of oatcakes and the morning bell. The whole party is refreshed.',
    },
  ],
  startLore: ['larkspur', 'sunken_bell', 'aetherlings'],
};

const characters = [
  {
    id: 'rin',
    name: 'Rin',
    title: 'Wayfarer of the Gale',
    element: 'gale',
    portrait: 'rin',
    sprite: 'rin',
    bio: 'A calm traveler who reads the wind like a map. Rin keeps the party moving when the road turns strange.',
    base: { maxHp: 52, maxPp: 22, atk: 14, def: 9, spd: 13, luck: 6 },
    growth: { maxHp: 7, maxPp: 3, atk: 2, def: 1, spd: 2, luck: 1 },
    fieldAbilities: [],
    innateAbilities: ['gale_slash'],
    learnset: [
      { level: 2, abilityId: 'rally' },
      { level: 4, abilityId: 'gale_shear' },
    ],
    startingEquipment: { weapon: 'wanderers_blade', armor: 'cloth_tunic', accessory: null },
    defaultClass: 'wanderer',
  },
  {
    id: 'mira',
    name: 'Mira',
    title: 'Tidecaller',
    element: 'tide',
    portrait: 'mira',
    sprite: 'mira',
    bio: 'A healer from the coast who came inland chasing a rumor about a singing bell. She worries with her whole heart.',
    base: { maxHp: 44, maxPp: 28, atk: 13, def: 8, spd: 10, luck: 6 },
    growth: { maxHp: 5, maxPp: 4, atk: 1, def: 1, spd: 1, luck: 1 },
    fieldAbilities: [],
    innateAbilities: ['tide_bolt'],
    learnset: [
      { level: 2, abilityId: 'mend' },
      { level: 4, abilityId: 'tide_crash' },
    ],
    startingEquipment: { weapon: 'tide_rod', armor: 'cloth_tunic', accessory: null },
    defaultClass: 'tidecaller',
  },
  {
    id: 'tobin',
    name: 'Tobin',
    title: 'Stoneward',
    element: 'moss',
    portrait: 'tobin',
    sprite: 'tobin',
    bio: 'A quiet mason with a hammer and an unshakable stance. Tobin trusts floors more than promises.',
    base: { maxHp: 60, maxPp: 16, atk: 15, def: 12, spd: 7, luck: 4 },
    growth: { maxHp: 8, maxPp: 2, atk: 2, def: 2, spd: 1, luck: 1 },
    fieldAbilities: [],
    innateAbilities: ['stone_fist'],
    learnset: [
      { level: 2, abilityId: 'bulwark' },
      { level: 4, abilityId: 'earth_spire' },
    ],
    startingEquipment: { weapon: 'stone_maul', armor: 'cloth_tunic', accessory: null },
    defaultClass: 'stoneward',
  },
  {
    id: 'sable',
    name: 'Sable',
    title: 'Emberkin',
    element: 'ember',
    portrait: 'sable',
    sprite: 'sable',
    bio: 'An apprentice lamp-maker with a sharp eye and a sharper temper. Sable collects old keys and older jokes.',
    base: { maxHp: 42, maxPp: 25, atk: 13, def: 8, spd: 11, luck: 7 },
    growth: { maxHp: 5, maxPp: 3, atk: 2, def: 1, spd: 2, luck: 1 },
    fieldAbilities: [],
    innateAbilities: ['ember_dart'],
    learnset: [
      { level: 2, abilityId: 'kindle' },
      { level: 4, abilityId: 'flare_burst' },
    ],
    startingEquipment: { weapon: 'ember_wand', armor: 'cloth_tunic', accessory: null },
    defaultClass: 'emberkin',
  },
];

const classes = [
  {
    id: 'wanderer', name: 'Wanderer', character: 'rin', tier: 0, requirements: {},
    multipliers: { spd: 1.05 }, bonuses: {}, abilityIds: [],
    description: 'Rin at home on the open road. Balanced, quick, and never without a trick up her sleeve.',
  },
  {
    id: 'tidecaller', name: 'Tidecaller', character: 'mira', tier: 0, requirements: {},
    multipliers: { maxPp: 1.05 }, bonuses: {}, abilityIds: [],
    description: 'Mira before any Aetherling chooses her. A steady healer with a deep well of PP.',
  },
  {
    id: 'stoneward', name: 'Stoneward', character: 'tobin', tier: 0, requirements: {},
    multipliers: { maxHp: 1.04 }, bonuses: {}, abilityIds: [],
    description: 'Tobin with both boots on the ground. Sturdy and slow to fall.',
  },
  {
    id: 'emberkin', name: 'Emberkin', character: 'sable', tier: 0, requirements: {},
    multipliers: { atk: 1.03 }, bonuses: {}, abilityIds: [],
    description: 'Sable before the flame answers. A glass cannon with a grin.',
  },
  {
    id: 'flame_adept', name: 'Flame Adept', character: 'any', tier: 1, requirements: { ember: 1 },
    multipliers: { atk: 1.08, maxHp: 1.04 }, bonuses: { maxPp: 3 }, abilityIds: ['flare'],
    description: 'One Ember Aetherling Set. The vessel learns Flare and burns a little brighter.',
  },
  {
    id: 'wave_sage', name: 'Wave Sage', character: 'any', tier: 1, requirements: { tide: 1 },
    multipliers: { maxPp: 1.06, def: 1.06 }, bonuses: { maxPp: 4 }, abilityIds: ['frost_lance'],
    description: 'One Tide Aetherling Set. Deeper PP and the Frost Lance ability.',
  },
  {
    id: 'root_knight', name: 'Root Knight', character: 'any', tier: 1, requirements: { moss: 1 },
    multipliers: { maxHp: 1.08, def: 1.08 }, bonuses: { maxHp: 4 }, abilityIds: ['thorn_rush'],
    description: 'One Moss Aetherling Set. Tougher body, heavier defense, and Thorn Rush.',
  },
  {
    id: 'storm_dancer', name: 'Storm Dancer', character: 'any', tier: 1, requirements: { gale: 1 },
    multipliers: { spd: 1.15, atk: 1.06 }, bonuses: { spd: 1 }, abilityIds: ['thunder_step'],
    description: 'One Gale Aetherling Set. Faster than the eye, with Thunder Step.',
  },
  {
    id: 'sunforged', name: 'Sunforged', character: 'any', tier: 2, requirements: { ember: 1, gale: 1 },
    multipliers: { atk: 1.15, spd: 1.08 }, bonuses: { maxHp: 8 }, abilityIds: ['sunburst'],
    description: 'Ember and Gale Set together. Learns Sunburst, an Ember strike against every foe.',
  },
  {
    id: 'tidebloom', name: 'Tidebloom', character: 'any', tier: 2, requirements: { tide: 1, moss: 1 },
    multipliers: { maxHp: 1.12, maxPp: 1.15, def: 1.08 }, bonuses: { maxHp: 8 }, abilityIds: ['life_bloom'],
    description: 'Tide and Moss Set together. Learns Life Bloom, a healing tide for the whole party.',
  },
  {
    id: 'aetherlord', name: 'Aetherlord', character: 'any', tier: 3, requirements: { ember: 1, tide: 1, moss: 1, gale: 1 },
    multipliers: { maxHp: 1.12, maxPp: 1.12, atk: 1.12, def: 1.1, spd: 1.08 },
    bonuses: { maxHp: 10, maxPp: 6, atk: 2, def: 2, spd: 1 }, abilityIds: ['aether_nova'],
    description: 'All four elements Set on one character. Master of Aether Nova.',
  },
];

const abilities = [
  { id: 'gale_slash', name: 'Gale Slash', element: 'gale', kind: 'damage', ppCost: 4, power: 145, target: 'enemy', description: 'A crescent of wind cuts one enemy.' },
  { id: 'rally', name: 'Rally', element: 'gale', kind: 'buff', ppCost: 4, power: 0, target: 'ally', stat: 'atk', amount: 1, duration: 3, description: 'Raises one ally\'s Attack for three rounds.' },
  { id: 'gale_shear', name: 'Gale Shear', element: 'gale', kind: 'damage', ppCost: 8, power: 180, target: 'enemy', description: 'A focused blade of storm wind.' },
  { id: 'tide_bolt', name: 'Tide Bolt', element: 'tide', kind: 'damage', ppCost: 4, power: 135, target: 'enemy', description: 'A dart of bright water strikes one enemy.' },
  { id: 'mend', name: 'Mend', element: 'tide', kind: 'heal', ppCost: 5, power: 42, target: 'ally', description: 'Restores HP to one ally.' },
  { id: 'tide_crash', name: 'Tide Crash', element: 'tide', kind: 'damage', ppCost: 8, power: 175, target: 'enemy', description: 'A heavy breaker crashes over one enemy.' },
  { id: 'stone_fist', name: 'Stone Fist', element: 'moss', kind: 'damage', ppCost: 5, power: 150, target: 'enemy', description: 'A fist of packed earth slams one enemy.' },
  { id: 'bulwark', name: 'Bulwark', element: 'moss', kind: 'buff', ppCost: 4, power: 0, target: 'ally', stat: 'def', amount: 1, duration: 3, description: 'Raises one ally\'s Defense for three rounds.' },
  { id: 'earth_spire', name: 'Earth Spire', element: 'moss', kind: 'damage', ppCost: 8, power: 185, target: 'enemy', description: 'A stone spire erupts under one enemy.' },
  { id: 'ember_dart', name: 'Ember Dart', element: 'ember', kind: 'damage', ppCost: 4, power: 140, target: 'enemy', description: 'A hot spark streaks toward one enemy.' },
  { id: 'kindle', name: 'Kindle', element: 'ember', kind: 'damage', ppCost: 7, power: 165, target: 'enemy', description: 'A burst of flame wraps one enemy.' },
  { id: 'flare_burst', name: 'Flare Burst', element: 'ember', kind: 'damage', ppCost: 9, power: 190, target: 'enemy', description: 'A blossom of fire bursts on one enemy.' },
  { id: 'flare', name: 'Flare', element: 'ember', kind: 'damage', ppCost: 7, power: 175, target: 'enemy', description: 'Flame Adept ability. A searing lance of fire hits one enemy. Ember damage.' },
  { id: 'frost_lance', name: 'Frost Lance', element: 'tide', kind: 'damage', ppCost: 7, power: 170, target: 'enemy', description: 'Wave Sage ability. A spear of ice pierces one enemy. Tide damage.' },
  { id: 'thorn_rush', name: 'Thorn Rush', element: 'moss', kind: 'damage', ppCost: 7, power: 180, target: 'enemy', description: 'Root Knight ability. Briars surge into one enemy. Moss damage.' },
  { id: 'thunder_step', name: 'Thunder Step', element: 'gale', kind: 'damage', ppCost: 7, power: 175, target: 'enemy', description: 'Storm Dancer ability. A lightning kick strikes one enemy. Gale damage.' },
  { id: 'sunburst', name: 'Sunburst', element: 'ember', kind: 'damage', ppCost: 12, power: 150, target: 'all-enemies', description: 'Sunforged ability. Ember light scorches every enemy.' },
  { id: 'life_bloom', name: 'Life Bloom', element: 'tide', kind: 'heal', ppCost: 12, power: 70, target: 'all-allies', description: 'Tidebloom ability. Restores HP to every living ally.' },
  { id: 'aether_nova', name: 'Aether Nova', element: 'gale', kind: 'damage', ppCost: 18, power: 195, target: 'all-enemies', description: 'Aetherlord ability. A storm of all four elements strikes every enemy.' },
];

const items = [
  { id: 'herb', name: 'Herb', kind: 'consumable', price: 8, sell: 4, usableInField: true, usableInBattle: true, target: 'ally', effect: { healHp: 35 }, description: 'A bitter mountain leaf. Restores 35 HP to one ally.' },
  { id: 'ether_drop', name: 'Ether Drop', kind: 'consumable', price: 18, sell: 9, usableInField: true, usableInBattle: true, target: 'ally', effect: { healPp: 12 }, description: 'Sweet sap that hums faintly. Restores 12 PP to one ally.' },
  { id: 'revive_ember', name: 'Revive Ember', kind: 'consumable', price: 36, sell: 18, usableInField: false, usableInBattle: true, target: 'ally', effect: { revive: 0.4 }, description: 'A coal that remembers its fire. Revives a fallen ally with 40% HP.' },
  { id: 'belfry_key', name: 'Belfry Key', kind: 'key', description: 'An iron key stamped with a bell. It opens the Belfry Door in the aqueduct.' },
];

const equipment = [
  { id: 'wanderers_blade', name: 'Wanderer\'s Blade', slot: 'weapon', price: 40, bonus: { atk: 4 }, description: 'A light saber that has seen a dozen roads.' },
  { id: 'tide_rod', name: 'Tide Rod', slot: 'weapon', price: 40, bonus: { atk: 3, maxPp: 2 }, description: 'A driftwood rod set with a blue pearl. ATK +3, PP +2.' },
  { id: 'stone_maul', name: 'Stone Maul', slot: 'weapon', price: 45, bonus: { atk: 5, spd: -1 }, description: 'Heavy, honest, and slow. ATK +5, SPD -1.' },
  { id: 'ember_wand', name: 'Ember Wand', slot: 'weapon', price: 42, bonus: { atk: 4, maxPp: 1 }, description: 'A brass wand with a coal at its tip. ATK +4, PP +1.' },
  { id: 'gale_fan', name: 'Gale Fan', slot: 'weapon', price: 90, bonus: { atk: 7, spd: 2 }, description: 'An iron fan that whistles when drawn. ATK +7, SPD +2.' },
  { id: 'sunsteel_blade', name: 'Sunsteel Blade', slot: 'weapon', price: 150, bonus: { atk: 11 }, description: 'A bright blade folded from dawn-steel. ATK +11.' },
  { id: 'cloth_tunic', name: 'Cloth Tunic', slot: 'armor', price: 25, bonus: { def: 2 }, description: 'Simple layered cloth. DEF +2.' },
  { id: 'travel_cloak', name: 'Travel Cloak', slot: 'armor', price: 60, bonus: { def: 4, spd: 1 }, description: 'Waxed canvas that turns wind and rain. DEF +4, SPD +1.' },
  { id: 'bulwark_mail', name: 'Bulwark Mail', slot: 'armor', price: 110, bonus: { def: 7 }, description: 'Interlocking rings from the Larkspur forge. DEF +7.' },
  { id: 'lucky_koi', name: 'Lucky Koi Charm', slot: 'accessory', price: 35, bonus: { luck: 3, spd: 1 }, description: 'A painted koi that wriggles in your palm. LUCK +3, SPD +1.' },
  { id: 'ember_charm', name: 'Ember Charm', slot: 'accessory', price: 70, bonus: { atk: 2, def: 2 }, description: 'A warm glass bead on a red cord. ATK +2, DEF +2.' },
];

const tools = [
  {
    id: 'longbow',
    name: 'Larkspur Longbow',
    description: 'A sturdy yew bow left in the vault for someone who might need it. On the map, press F to fire an arrow in the direction you face. It stops at walls and solid objects, but wakes crystal switches. In battle it strikes one foe for heavy damage.',
    mapEffect: 'arrow',
    battle: { kind: 'damage', power: 120, element: 'gale', target: 'enemy', description: 'Loose an arrow at one enemy. No PP cost.' },
  },
];

const enemies = [
  {
    id: 'moss_slime', name: 'Moss Slime', sprite: 'moss_slime', level: 1, exp: 14, gold: 7, element: 'moss',
    affinities: { ember: 1.5, tide: 0.6 },
    stats: { maxHp: 32, atk: 11, def: 5, spd: 7 },
    ai: { pattern: ['attack', 'attack', 'moss_spit', 'attack'], targeting: 'random' },
    moves: [{ id: 'moss_spit', name: 'Moss Spit', kind: 'damage', element: 'moss', power: 110, target: 'single' }],
    description: 'A damp clump of walking moss. It spits when nervous, which is always. Weak to Ember.',
  },
  {
    id: 'gloom_bat', name: 'Gloom Bat', sprite: 'gloom_bat', level: 2, exp: 18, gold: 9, element: 'gale',
    affinities: { gale: 1.3, moss: 0.8 },
    stats: { maxHp: 26, atk: 12, def: 4, spd: 12 },
    ai: { pattern: ['attack', 'sonic_screech', 'attack'], targeting: 'random' },
    moves: [{ id: 'sonic_screech', name: 'Sonic Screech', kind: 'damage', element: 'gale', power: 105, target: 'single' }],
    description: 'A violet cave bat that navigates by complaint. Fast, but thin-skinned.',
  },
  {
    id: 'hollow_bellringer', name: 'The Hollow Bellringer', sprite: 'hollow_bellringer', level: 5, exp: 220, gold: 150, element: 'gale',
    affinities: { ember: 1.25, tide: 0.9, moss: 0.85, gale: 0.6 },
    stats: { maxHp: 210, atk: 16, def: 7, spd: 10 },
    boss: true,
    ai: { pattern: ['attack', 'gloom_wave', 'attack', 'toll_drain'], targeting: 'random' },
    moves: [
      { id: 'gloom_wave', name: 'Gloom Wave', kind: 'damage', element: 'gale', power: 120, target: 'all' },
      { id: 'toll_drain', name: 'Toll Drain', kind: 'damage', element: 'gale', power: 135, target: 'single' },
    ],
    description: 'A lamplighter who listened too long to a cracked bell. Its hood hides a golden bell where a face should be. Ember hurts it most.',
  },
];

const encounters = [
  { id: 'slime_pair', name: 'Moss Slimes', enemies: ['moss_slime', 'moss_slime'], expBonus: 2, goldBonus: 2, background: 'cavern', music: 'battle', canFlee: true },
  { id: 'bat_slime', name: 'Gloom Bat & Moss Slime', enemies: ['gloom_bat', 'moss_slime'], expBonus: 2, goldBonus: 2, background: 'cavern', music: 'battle', canFlee: true },
  { id: 'bellringer', name: 'The Hollow Bellringer', enemies: ['hollow_bellringer'], expBonus: 0, goldBonus: 0, isBoss: true, canFlee: false, background: 'boss', music: 'boss', intro: 'The bell tolls once. Something turns in the dark.' },
];

const shops = [
  {
    id: 'copper_kettle', name: 'The Copper Kettle', keeper: 'Tilda',
    greeting: 'Fresh herbs, sturdy gear, and a pot always on the boil.',
    wares: [
      { id: 'herb', type: 'item' },
      { id: 'ether_drop', type: 'item' },
      { id: 'revive_ember', type: 'item' },
      { id: 'gale_fan', type: 'equipment' },
      { id: 'travel_cloak', type: 'equipment' },
      { id: 'bulwark_mail', type: 'equipment' },
      { id: 'lucky_koi', type: 'equipment' },
      { id: 'ember_charm', type: 'equipment' },
    ],
  },
];

const spirits = [
  { id: 'cinderling', name: 'Cinderling', element: 'ember', bonus: { maxHp: 6, atk: 2 }, description: 'A palm-sized coal with a heartbeat. When Set, it grants HP +6 and ATK +2 and nudges its bearer toward Ember classes. Put it on Standby in battle to summon Cinder Burst.' },
  { id: 'tidewisp', name: 'Tidewisp', element: 'tide', bonus: { maxHp: 4, maxPp: 4, def: 1 }, description: 'A bead of floating seawater that hums old songs. When Set: HP +4, PP +4, DEF +1. Powers Tidal Embrace.' },
  { id: 'mosscap', name: 'Mosscap', element: 'moss', bonus: { maxHp: 8, def: 2 }, description: 'A small stone covered in stubborn green. When Set: HP +8, DEF +2. Powers Verdant Pulse.' },
  { id: 'zephyr', name: 'Zephyr', element: 'gale', bonus: { atk: 1, spd: 2 }, description: 'A ribbon of wind that never quite touches the ground. When Set: ATK +1, SPD +2. Powers Galewing.' },
];

const summons = [
  { id: 'cinder_burst', name: 'Cinder Burst', spiritId: 'cinderling', element: 'ember', cost: 1, power: 260, target: 'all-enemies', recoveryTurns: 3, description: 'Cinderling unfolds into a rolling wave of sparks that strikes every enemy.' },
  { id: 'tidal_embrace', name: 'Tidal Embrace', spiritId: 'tidewisp', element: 'tide', cost: 1, power: 245, target: 'all-enemies', recoveryTurns: 3, description: 'Tidewisp becomes a crushing ring of seawater around every enemy.' },
  { id: 'verdant_pulse', name: 'Verdant Pulse', spiritId: 'mosscap', element: 'moss', cost: 1, power: 250, target: 'all-enemies', recoveryTurns: 3, description: 'Mosscap stamps the ground and sends roots surging through every enemy.' },
  { id: 'galewing', name: 'Galewing', spiritId: 'zephyr', element: 'gale', cost: 1, power: 240, target: 'all-enemies', recoveryTurns: 3, description: 'Zephyr spreads into a razored wind that sweeps across every enemy.' },
];

// ---------------------------------------------------------------------------
// Dialogues + story scenes
// ---------------------------------------------------------------------------
const dialogues = {
  opening_narration: {
    speaker: 'Narrator', portrait: null,
    pages: [
      'Larkspur has always measured its days by [[the Sunken Bell|sunken_bell]] beneath the old aqueduct.',
      'This morning, the bell rang at the wrong hour. Then it rang again. And again.',
      'Four travelers stand in the plaza as the last echo shivers through the cobbles.',
    ],
  },
  maren_opening: {
    speaker: 'Elder Maren', portrait: 'elder',
    pages: [
      'You heard it too, then. [[The Sunken Bell|sunken_bell]] has not rung on its own in forty years.',
      'Something has woken below the north road. I can feel it in my teeth.',
      'Take these herbs and a little coin. Rest at the inn if you must, then come speak with me.',
    ],
  },
  maren_offer: {
    speaker: 'Elder Maren', portrait: 'elder',
    pages: [
      '[[The Old Aqueduct|old_aqueduct]] lies beyond the north road. A stone vault bars the first chamber, and a locked belfry door guards the bell.',
      'Will you go down, quiet whatever waits there, and bring back the morning\'s peace?',
    ],
    choices: [
      { text: 'Yes. We will silence the bell.', scene: 'accept_quest' },
      { text: 'Not yet. We need to prepare.', next: 'maren_encourage' },
    ],
  },
  maren_encourage: {
    speaker: 'Elder Maren', portrait: 'elder',
    pages: ['Of course. Tilda keeps the shop by the west houses, and Bram keeps the inn warm. The road north waits when you are ready.'],
  },
  maren_waiting: {
    speaker: 'Elder Maren', portrait: 'elder',
    pages: [
      'The way down is through the north road. In the first chamber, push the heavy block onto the floor switch to open the vault.',
      'The Longbow is in that vault. Past the second gate, an arrow can wake the crystal switch in the Hall of Echoes.',
      'Light both wall torches in the entrance hall if you want the old lamplighters\' cache. And mind the bell — it bites.',
    ],
  },
  maren_quest_accept: {
    speaker: 'Elder Maren', portrait: 'elder',
    pages: [
      'Thank you. Follow the north road out of town and take the stair down.',
      'The vault gate opens when a heavy block rests on the floor switch. Beyond it, the Hall of Echoes hides a crystal switch. An arrow will wake it.',
      'The key to the belfry lies past that gate. And the Bellringer itself... well. You will know it when you see it.',
    ],
  },
  maren_after_boss: {
    speaker: 'Elder Maren', portrait: 'elder',
    pages: [
      'The bell is silent. [[Larkspur|larkspur]] can breathe again.',
      'You have done more than I could ask. Keep the Longbow. Something tells me you will find more doors worth opening.',
    ],
  },
  tilda_greeting: {
    speaker: 'Tilda', portrait: 'shopkeep',
    pages: ['Welcome to the [[Copper Kettle|copper_kettle]]! Herbs, tonics, and gear that lasts longer than gossip.'],
    choices: [
      { text: 'Show me your wares.', scene: 'shop_copper_kettle' },
      { text: 'What do you hear about the bell?', next: 'tilda_rumor' },
      { text: 'Just passing through.', next: null },
    ],
  },
  tilda_rumor: {
    speaker: 'Tilda', portrait: 'shopkeep',
    pages: [
      'That hum? My copper pots have been singing since dawn. Bram says it is only the wind.',
      'Bram also thinks his stew is a secret recipe. Between us, the secret is salt.',
    ],
  },
  bram_greeting: {
    speaker: 'Bram', portrait: 'innkeep',
    pages: ['Welcome to the [[Wayfarer\'s Rest|wayfarer_rest]]. You look like people who walked uphill through a bell tower\'s bad mood.'],
    choices: [
      { text: 'A room for the party? (10 gold)', next: 'bram_rest_offer' },
      { text: 'Any advice for the aqueduct?', next: 'bram_advice' },
      { text: 'We are fine, thanks.', next: null },
    ],
  },
  bram_rest_offer: {
    speaker: 'Bram', portrait: 'innkeep',
    pages: ['Ten gold, beds for four, and breakfast besides. Shall I warm the rooms?'],
    choices: [
      { text: 'Yes, please.', scene: 'rest_wayfarer' },
      { text: 'Maybe later.', next: null },
    ],
  },
  bram_advice: {
    speaker: 'Bram', portrait: 'innkeep',
    pages: [
      'Two puzzle rooms before the belfry. In the west vault, push the block onto the floor switch. In the east hall, shoot the crystal across the water with a bow.',
      'And mind the torches in the entrance hall. Light both and a hidden cache opens. Old lamplighters loved their little secrets.',
    ],
  },
  hall_door: {
    speaker: 'Council Hall', portrait: null,
    pages: ['The council hall is dark. A note pinned to the door reads: "Out inspecting the bell. Back before the second ringing. — Maren"'],
  },
  sign_town: {
    speaker: 'Signpost', portrait: null,
    pages: ['LARKSPUR — South: Larkspur Plaza. North: Old Aqueduct Road.', 'Copper Kettle: west. The Wayfarer\'s Rest: east.'],
  },
  sign_dungeon: {
    speaker: 'Rusted Plaque', portrait: null,
    pages: ['"VAULT OF STONE — west. HALL OF ECHOES — east. BELFRY — north, key required."', 'Someone has scratched underneath: "Do not feed the bell."'],
  },
  boss_intro: {
    speaker: '???', portrait: null,
    pages: [
      'The bell hanging where its head should be cracks open with a sound like breaking ice.',
      '"TOLL... FOR... ME..."',
      'The Hollow Bellringer lifts one pale hand. The dark answers.',
    ],
  },
  boss_after: {
    speaker: 'The Hollow Bellringer', portrait: null,
    pages: [
      'The golden bell splits. For a moment, a tired old lamplighter\'s face looks back at you. Then there is only dust, drifting toward the ceiling.',
      'Far above, in Larkspur, the morning bell rings once. Clear. True.',
    ],
  },
};

const story = {
  chapters: [
    { id: 'ch1', title: 'The Sunken Bell', summary: 'A wrong note rings beneath Larkspur, and four travelers go down to answer it.', order: 1, status: 'active' },
  ],
  scenes: [
    {
      id: 'opening', title: 'A Bell Out of Tune', chapterId: 'ch1', order: 1, status: 'complete',
      summary: 'Maren meets the party in the plaza, explains the wrong bell, and offers supplies.',
      mapId: 'town', trigger: 'newgame', links: ['enter_depths', 'bellringer_fight'], characters: ['rin', 'mira', 'tobin', 'sable', 'maren'], lore: [],
      prose: 'Morning comes to Larkspur with a sound no one expects: the Sunken Bell, ringing on its own. Elder Maren feels the note in her teeth. She gives the party herbs and a handful of gold, and asks them to follow the north road down into the old aqueduct.',
      event: [
        { op: 'wait', ms: 350 },
        { op: 'say', dialogue: 'opening_narration' },
        { op: 'move', entity: 'npc_maren', dx: 0, dy: 2, wait: true },
        { op: 'say', dialogue: 'maren_opening' },
        { op: 'move', entity: 'npc_maren', dx: 0, dy: -2, wait: true },
        { op: 'giveItem', itemId: 'herb', count: 1 },
        { op: 'addGold', amount: 15 },
        { op: 'setVar', variable: 'bells_answered', value: 1 },
        { op: 'setFlag', flag: 'opening_done' },
        { op: 'setQuest', questId: 'bell_below', status: 'active' },
        { op: 'end' },
      ],
    },
    {
      id: 'accept_quest', title: 'The Elder\'s Request', chapterId: 'ch1', order: 2, status: 'complete',
      summary: 'Choosing "Yes" at Maren\'s offer accepts the quest and gives directions.',
      mapId: 'town', links: ['enter_depths'], characters: ['maren'], lore: [],
      prose: 'Maren explains the two seals: a block on a switch in the west vault, and a crystal eye in the east hall. The key to the belfry lies beyond the second seal.',
      event: [
        { op: 'setFlag', flag: 'quest_accepted' },
        { op: 'say', dialogue: 'maren_quest_accept' },
        { op: 'end' },
      ],
    },
    {
      id: 'enter_depths', title: 'The Stair Below', chapterId: 'ch1', order: 3, status: 'complete',
      summary: 'First step into the aqueduct: marks the quest step and warns the player.',
      mapId: 'dungeon', trigger: 'step', triggerFlag: 'entered_dungeon', links: ['bellringer_fight'], characters: ['rin'], lore: [],
      prose: 'Cold air rises from the stair. Somewhere below, a bell rope creaks without a hand to pull it.',
      event: [
        { op: 'setFlag', flag: 'entered_dungeon' },
        { op: 'toast', text: 'The air grows cold. The bell tolls somewhere below.' },
        { op: 'end' },
      ],
    },
    {
      id: 'bellringer_fight', title: 'The Hollow Bellringer', chapterId: 'ch1', order: 4, status: 'complete',
      summary: 'Boss battle in the Belfry. Victory sets boss_down, completes the quest and plays the ending dialogue.',
      mapId: 'dungeon', trigger: 'step', triggerFlag: 'boss_down', links: [], characters: ['rin', 'mira', 'tobin', 'sable'], lore: [],
      prose: 'The thing in the belfry wears a cracked bell for a face. When it falls, the real bell above Larkspur rings true for the first time in forty years.',
      event: [
        { op: 'say', dialogue: 'boss_intro' },
        { op: 'startBattle', encounterId: 'bellringer' },
        { op: 'setFlag', flag: 'boss_down' },
        { op: 'setVar', variable: 'bells_answered', value: 2 },
        { op: 'setQuest', questId: 'bell_below', status: 'complete' },
        { op: 'say', dialogue: 'boss_after' },
        { op: 'end' },
      ],
    },
    {
      id: 'shop_copper_kettle', title: 'The Copper Kettle', chapterId: 'ch1', order: 5, status: 'complete',
      summary: 'Tilda opens her shop. Also used by the shop door.',
      mapId: 'town', links: [], characters: ['tilda'], lore: [],
      prose: 'Copper pots hang from every beam. Tilda sells herbs, tonics and a few pieces of gear she insists are "practically heirlooms".',
      event: [{ op: 'openShop', shopId: 'copper_kettle' }, { op: 'end' }],
    },
    {
      id: 'rest_wayfarer', title: 'Rest at the Wayfarer\'s Rest', chapterId: 'ch1', order: 6, status: 'complete',
      summary: 'Bram rents a room. Resting heals the whole party for 10 gold.',
      mapId: 'town', links: [], characters: ['bram'], lore: [],
      prose: 'Ten gold buys four warm beds and a breakfast that is mostly salt. The party wakes whole.',
      event: [{ op: 'openInn', innId: 'wayfarer_rest' }, { op: 'end' }],
    },
  ],
  quests: [
    {
      id: 'bell_below', title: 'The Sunken Bell',
      summary: 'Elder Maren asked you to quiet the bell beneath the old aqueduct.',
      steps: [
        { id: 'speak_maren', text: 'Accept Elder Maren\'s request', doneFlag: 'quest_accepted' },
        { id: 'enter_depths', text: 'Enter the aqueduct beneath the north road', doneFlag: 'entered_dungeon' },
        { id: 'find_bow', text: 'Claim the Larkspur Longbow from the Vault of Stone', doneFlag: 'found_longbow' },
        { id: 'find_key', text: 'Open the Hall of Echoes and take the Belfry Key', doneFlag: 'found_key' },
        { id: 'open_belfry', text: 'Unlock the Belfry Door', doneFlag: 'belfry_opened' },
        { id: 'silence_bell', text: 'Defeat the Hollow Bellringer', doneFlag: 'boss_down' },
      ],
      rewards: { gold: 0, items: [], lore: [] },
      status: 'active',
    },
  ],
  variables: [
    { id: 'bells_answered', type: 'number', initial: 0, label: 'Bells Answered', description: '0 before the opening, 1 after Maren\'s plea, 2 after the Hollow Bellringer falls.' },
  ],
};

// ---------------------------------------------------------------------------
// Maps
// ---------------------------------------------------------------------------
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

class MapGrid {
  constructor(id, name, width, height, fill, extra = {}) {
    this.id = id;
    this.name = name;
    this.width = width;
    this.height = height;
    this.tileset = 'verdant';
    this.layers = {
      ground: Array(width * height).fill(fill),
      detail: Array(width * height).fill(null),
      overlay: Array(width * height).fill(null),
    };
    this.collision = Array.from({ length: height }, () => Array(width).fill(0));
    this.objects = [];
    this.entities = [];
    this.warps = [];
    this.extra = extra;
    this._rand = rng(id === 'town' ? 1234 : 5678);
  }
  i(x, y) { return y * this.width + x; }
  inb(x, y) { return x >= 0 && y >= 0 && x < this.width && y < this.height; }
  set(layer, x, y, tile) { if (this.inb(x, y)) this.layers[layer][this.i(x, y)] = tile; }
  get(layer, x, y) { return this.inb(x, y) ? this.layers[layer][this.i(x, y)] : null; }
  rect(layer, x, y, w, h, tile) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) this.set(layer, xx, yy, tile); }
  fillNull(layer, x, y, w, h, tile) { for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) if (!this.get(layer, xx, yy)) this.set(layer, xx, yy, tile); }
  scatterOverlay(seedExtra = 0) {
    const r = rng(9000 + seedExtra);
    for (let y = 0; y < this.height; y++) for (let x = 0; x < this.width; x++) {
      if (this.get('detail', x, y) || this.get('overlay', x, y)) continue;
      const g = this.get('ground', x, y);
      if (g !== 'grass' && g !== 'grass_alt') continue;
      const v = r();
      if (v < 0.055) this.set('overlay', x, y, 'grass_tuft');
      else if (v < 0.075) this.set('overlay', x, y, 'flower_pink');
      else if (v < 0.093) this.set('overlay', x, y, 'flower_blue');
    }
  }
  toJSON() {
    return {
      id: this.id, name: this.name, ...this.extra,
      tileset: this.tileset, width: this.width, height: this.height,
      layers: this.layers, collision: this.collision,
      objects: this.objects, entities: this.entities, warps: this.warps,
    };
  }
}

function buildTown() {
  const w = 30, h = 22;
  const map = new MapGrid('town', 'Larkspur', w, h, 'grass', {
    region: 'Larkspur Vale', music: 'town', dark: false,
    spawn: { x: 14, y: 15, direction: 'up' },
    worldNode: { x: 32, y: 62, label: 'Larkspur' },
  });
  // ground variation
  const r = rng(101);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) map.layers.ground[map.i(x, y)] = r() < 0.28 ? 'grass_alt' : 'grass';

  // border trees
  map.rect('detail', 0, 0, w, 1, 'tree');
  map.rect('detail', 0, h - 1, w, 1, 'tree');
  map.rect('detail', 0, 0, 1, h, 'tree');
  map.rect('detail', w - 1, 0, 1, h, 'tree');
  // north exit (two tiles)
  map.set('detail', 26, 0, 'path'); map.set('detail', 27, 0, 'path');

  // plaza
  for (let y = 10; y <= 18; y++) for (let x = 11; x <= 18; x++) map.set('detail', x, y, (x + y) % 5 === 0 ? 'cobble_alt' : 'cobble');

  // hall path
  for (let y = 6; y <= 9; y++) for (let x = 13; x <= 16; x++) map.set('detail', x, y, (x + y) % 4 === 0 ? 'cobble_alt' : 'cobble');

  // shop road
  map.rect('detail', 6, 8, 4, 3, 'path');
  map.rect('detail', 8, 10, 3, 1, 'cobble');
  // inn road + north road
  map.rect('detail', 22, 8, 3, 3, 'path');
  map.rect('detail', 19, 10, 9, 1, 'cobble');
  for (let y = 1; y <= 9; y++) { map.set('detail', 26, y, 'path'); map.set('detail', 27, y, 'path'); }
  map.set('detail', 26, 10, 'cobble'); map.set('detail', 27, 10, 'cobble');

  // helper: simple exterior house
  const house = (x, y, width, roofRows, wallRows, roof, doorX, windows) => {
    for (let row = 0; row < roofRows; row++) for (let c = 0; c < width; c++) map.set('detail', x + c, y + row, roof);
    for (let row = 0; row < wallRows; row++) for (let c = 0; c < width; c++) map.set('detail', x + c, y + roofRows + row, 'wall_stone');
    // roof ridge highlight row
    for (let c = 1; c < width - 1; c++) map.set('overlay', x + c, y + roofRows - 1, null);
    for (const [wx, wy] of windows) map.set('detail', wx, wy, 'wall_window');
    map.set('detail', doorX, y + roofRows + wallRows - 1, 'door_wood');
  };
  // hall
  for (let c = 0; c < 7; c++) { map.set('detail', 11 + c, 3, 'roof_red'); map.set('detail', 11 + c, 4, 'roof_red'); map.set('detail', 11 + c, 5, 'wall_stone'); }
  map.set('detail', 12, 5, 'wall_window'); map.set('detail', 16, 5, 'wall_window'); map.set('detail', 14, 5, 'door_wood');
  map.set('detail', 14, 2, 'roof_slate'); // small bell dormer behind hall roof
  map.set('overlay', 14, 2, null);
  // shop
  house(3, 4, 7, 2, 2, 'roof_red', 6, [[4, 6], [8, 6]]);
  // inn
  house(19, 4, 7, 2, 2, 'roof_slate', 22, [[20, 6], [24, 6]]);

  // pond
  for (let y = 16; y <= 19; y++) for (let x = 2; x <= 6; x++) map.set('detail', x, y, 'water');
  map.set('detail', 2, 16, 'water_deep'); map.set('detail', 3, 16, 'water_deep'); map.set('detail', 6, 19, 'water_deep');

  // interior trees
  for (const [x, y, tile] of [
    [2, 2, 'tree'], [28, 2, 'tree'], [28, 3, 'pine'], [1, 13, 'tree'], [1, 14, 'pine'], [28, 13, 'tree'],
    [28, 16, 'pine'], [28, 17, 'tree'], [2, 14, 'tree'], [3, 15, 'bush'], [8, 2, 'tree'], [18, 2, 'tree'],
    [19, 2, 'pine'], [10, 20, 'tree'], [20, 20, 'tree'], [24, 19, 'bush'], [1, 9, 'tree'], [10, 3, 'tree'],
  ]) map.set('detail', x, y, tile);

  // town entities
  map.entities.push(
    {
      id: 'npc_maren', kind: 'npc', npcId: 'maren', name: 'Elder Maren', title: 'Keeper of Larkspur', x: 14, y: 12, facing: 'down',
      sprite: 'elder', portrait: 'elder',
      dialogue: {
        default: 'maren_offer',
        branches: [
          { condition: { flag: 'boss_down' }, dialogue: 'maren_after_boss' },
          { condition: { all: [{ flag: 'quest_accepted' }, { notFlag: 'boss_down' }] }, dialogue: 'maren_waiting' },
        ],
      },
    },
    {
      id: 'npc_tilda', kind: 'npc', npcId: 'tilda', name: 'Tilda', title: 'Proprietor of the Copper Kettle', x: 8, y: 9, facing: 'down',
      sprite: 'shopkeep', portrait: 'shopkeep', dialogue: 'tilda_greeting',
    },
    {
      id: 'npc_bram', kind: 'npc', npcId: 'bram', name: 'Bram', title: 'Innkeeper of the Wayfarer\'s Rest', x: 22, y: 9, facing: 'down',
      sprite: 'innkeep', portrait: 'innkeep', dialogue: 'bram_greeting',
    },
    { id: 'door_shop', kind: 'door', x: 6, y: 7, action: 'shop', shopId: 'copper_kettle', label: 'The Copper Kettle' },
    { id: 'door_inn', kind: 'door', x: 22, y: 7, action: 'inn', innId: 'wayfarer_rest', label: 'The Wayfarer\'s Rest' },
    { id: 'door_hall', kind: 'door', x: 14, y: 5, dialogueId: 'hall_door', label: 'Council Hall' },
    { id: 'sign_town', kind: 'sign', x: 16, y: 18, dialogueId: 'sign_town', label: 'Town Signpost' },
    { id: 'save_town', kind: 'savepoint', x: 17, y: 12, label: 'Plaza Waystone' },
    {
      id: 'portal_delve', kind: 'portal', x: 19, y: 13, solid: true, label: 'Delve Portal', name: 'The Unwritten Gate',
      description: 'A shimmering gate to a place out of time. It opens a two-player delve when the online server is running.',
    },
  );
  map.warps.push({ id: 'town_to_dungeon', x: 26, y: 0, w: 2, h: 1, toMap: 'dungeon', toX: 17, toY: 26, toDir: 'up' });

  map.scatterOverlay(1);
  return map.toJSON();
}

function buildDungeon() {
  const w = 36, h = 28;
  const map = new MapGrid('dungeon', 'Old Aqueduct', w, h, 'dungeon_wall', {
    region: 'Below Larkspur', music: 'dungeon', dark: true, ambient: 0.52,
    spawn: { x: 17, y: 26, direction: 'up' },
    worldNode: { x: 54, y: 26, label: 'Old Aqueduct' },
    encounters: { rate: 0.035, groups: ['slime_pair', 'bat_slime'] },
  });
  const r = rng(202);
  const carve = (x, y, ww, hh, moss = 0.07) => {
    for (let yy = y; yy < y + hh; yy++) for (let xx = x; xx < x + ww; xx++) {
      map.set('detail', xx, yy, r() < 0.24 ? 'dungeon_floor_alt' : 'dungeon_floor');
      if (r() < moss) map.set('overlay', xx, yy, 'moss_floor');
    }
  };
  // Entrance hall + entry steps
  carve(13, 21, 10, 6, 0.09);
  carve(17, 27, 2, 1, 0);
  // Reliquary niche (opens from both entrance torches). Only the gate tile at (12,23) connects it to the hall.
  carve(11, 22, 1, 2, 0);
  carve(12, 23, 1, 1, 0);
  // Corridor hall -> hub, hub
  carve(17, 20, 1, 1, 0);
  carve(13, 14, 10, 6, 0.06);
  // Boss corridor + boss room
  carve(17, 10, 1, 4, 0);
  carve(12, 3, 11, 7, 0.08);
  // West corridor + Room 1 (Vault of Stone)
  carve(11, 16, 2, 2, 0);
  carve(2, 11, 9, 10, 0.08);
  // Room 1 gate corridor + vault
  carve(4, 21, 1, 1, 0);
  carve(2, 22, 5, 4, 0.07);
  // East corridor + Room 2
  carve(23, 16, 2, 2, 0);
  carve(25, 11, 9, 10, 0.08);

  // Water canal down the middle of Room 2 (x = 29), with a floor tile at the gate position
  for (let y = 11; y <= 20; y++) { map.set('detail', 29, y, 'water'); map.set('overlay', 29, y, null); }
  map.set('detail', 29, 16, 'dungeon_floor'); map.set('overlay', 29, 16, null);

  // ---- Objects ----
  map.objects.push(
    // Entrance hall torches + reliquary gate
    { id: 'torch_a', kind: 'torch', x: 14, y: 22, circuit: 'hall_torches', label: 'West Hall Torch' },
    { id: 'torch_b', kind: 'torch', x: 21, y: 22, circuit: 'hall_torches', label: 'East Hall Torch' },
    { id: 'gate_hall', kind: 'gate', x: 12, y: 23, circuit: 'hall_torches', label: 'the reliquary gate' },
    // Vault of Stone block/switch/gate
    { id: 'block_vault', kind: 'block', x: 4, y: 17, label: 'Carved Stone Block' },
    { id: 'switch_vault', kind: 'floor_switch', x: 4, y: 19, circuit: 'vault_gate', label: 'Vault Floor Switch' },
    { id: 'gate_vault', kind: 'gate', x: 4, y: 20, circuit: 'vault_gate', label: 'the vault gate' },
    // Hall of Echoes crystal + bridge gate
    { id: 'crystal_east', kind: 'crystal_switch', x: 26, y: 12, circuit: 'bow_gate', label: 'Echo Crystal' },
    { id: 'gate_bow', kind: 'gate', x: 29, y: 16, circuit: 'bow_gate', label: 'the echo bridge' },
    // Belfry door (locked, needs key)
    { id: 'gate_boss', kind: 'gate', x: 17, y: 14, keyId: 'belfry_key', label: 'the Belfry Door', setFlag: 'belfry_opened' },
  );

  // ---- Entities ----
  map.entities.push(
    { id: 'save_dungeon', kind: 'savepoint', x: 20, y: 24, label: 'Aqueduct Waystone' },
    { id: 'sign_dungeon', kind: 'sign', x: 14, y: 24, dialogueId: 'sign_dungeon', label: 'Rusted Plaque' },
    { id: 'chest_hall_gold', kind: 'chest', x: 11, y: 22, gold: 50, setFlag: 'hall_cache_open', label: 'Lamplighter\'s Cache' },
    { id: 'chest_bow', kind: 'chest', x: 3, y: 24, toolId: 'longbow', setFlag: 'found_longbow', label: 'Vault Chest (Longbow)' },
    { id: 'chest_spirit', kind: 'chest', x: 4, y: 25, spiritId: 'cinderling', setFlag: 'found_cinderling', label: 'Vault Chest (Cinderling)' },
    { id: 'chest_key', kind: 'chest', x: 32, y: 15, itemId: 'belfry_key', setFlag: 'found_key', label: 'Echo Chest (Belfry Key)' },
    { id: 'trigger_enter_depths', kind: 'trigger', trigger: 'step', x: 17, y: 25, w: 2, h: 1, sceneId: 'enter_depths', triggerFlag: 'entered_dungeon' },
    { id: 'trigger_bellringer', kind: 'trigger', trigger: 'step', x: 15, y: 6, w: 5, h: 3, sceneId: 'bellringer_fight', triggerFlag: 'boss_down', marker: 'hollow_bellringer', label: 'The Hollow Bellringer' },
  );

  map.warps.push({ id: 'dungeon_to_town', x: 17, y: 27, w: 2, h: 1, toMap: 'town', toX: 26, toY: 1, toDir: 'down' });
  return map.toJSON();
}

// ---------------------------------------------------------------------------
// World wiki (lore) and NPC records (Stage 2)
// ---------------------------------------------------------------------------
const loreEntries = [
  {
    id: 'larkspur', title: 'Larkspur', category: 'Places',
    summary: 'A quiet town in a green vale, known for its bell and its stubborn morning fog.',
    tags: ['town', 'larkspur vale'],
    body: 'Larkspur sits in a shallow vale where the north road bends toward the hills. Its people measure the day by [[the Sunken Bell|sunken_bell]], an old bronze bell that hangs in the belfry beneath the [[Old Aqueduct|old_aqueduct]].\n\nThe town is led by [[the Larkspur Council|larkspur_council]], though most business is settled over tea at [[the Copper Kettle|copper_kettle]] or a bowl of stew at [[the Wayfarer\'s Rest|wayfarer_rest]].',
  },
  {
    id: 'old_aqueduct', title: 'The Old Aqueduct', category: 'Places',
    summary: 'A cold stone waterway beneath Larkspur, sealed for forty years.',
    tags: ['dungeon', 'stone', 'ruin'],
    body: 'The Old Aqueduct once carried spring water from the hills into [[Larkspur|larkspur]]. Its halls now hold old lamps, [[the Bell Wardens|bell_wardens]] carvings, and a vault that no one has opened since [[the Sunken Bell|sunken_bell]] first fell silent.\n\nThe locals divide it into the Entrance Hall, the Vault of Stone, the Hall of Echoes and the Belfry. The Vault of Stone shelters [[the Larkspur Longbow|larkspur_longbow]], and the Hall of Echoes hides [[the Belfry Key|belfry_key]] beyond the canal bridge. The aqueduct is also the resting place of [[the Hollow Bellringer|hollow_bellringer]].',
  },
  {
    id: 'larkspur_council', title: 'The Larkspur Council', category: 'Factions',
    summary: 'The town elders and guild keepers who settle disputes in Larkspur.',
    tags: ['town', 'politics'],
    body: 'The Council is a small circle of elders, merchants and keepers drawn from [[Larkspur|larkspur]]. Elder Maren speaks for the town, while Tilda of [[the Copper Kettle|copper_kettle]] and Bram of [[the Wayfarer\'s Rest|wayfarer_rest]] hold seats as licensed keepers.\n\nThe Council keeps the peace, collects the market tithe, and quietly keeps the history of [[the Bell Wardens|bell_wardens]] alive in its records.',
  },
  {
    id: 'bell_wardens', title: 'The Bell Wardens', category: 'Factions',
    summary: 'An old order that tended the Sunken Bell and sealed the aqueduct.',
    tags: ['order', 'history', 'lamplighters'],
    body: 'The Bell Wardens were lamplighters and stone-masons who kept [[the Old Aqueduct|old_aqueduct]] lit and maintained [[the Sunken Bell|sunken_bell]]. They held that [[Aetherlings|aetherlings]] were not tools but guests, and that a bell should only be rung by a willing hand.\n\nWhen the Bellringer woke, the Wardens sealed the aqueduct and scattered. Only fragments of their lamps and carvings remain.',
  },
  {
    id: 'four_elements', title: 'The Four Elements', category: 'Elements & Gods',
    summary: 'Ember, Tide, Moss and Gale: the four forces that shape the world.',
    tags: ['ember', 'tide', 'moss', 'gale', 'gods'],
    body: 'The people of the vale name four elemental powers. **Ember** is heat, courage and sudden dawn. **Tide** is memory, healing and patient water. **Moss** is endurance, root and stone. **Gale** is motion, luck and the space between notes.\n\nEmber burns through Moss, Moss drinks Tide, and Tide quenches Ember. Gale belongs to no cycle. Each element gathers into living spirits called [[Aetherlings|aetherlings]].',
  },
  {
    id: 'aetherlings', title: 'Aetherlings', category: 'Magic',
    summary: 'Elemental spirits that bind to a hero, change their class, and answer summons.',
    tags: ['spirits', 'magic', 'classes'],
    body: 'Aetherlings are elemental spirits born where an element gathers with a memory. When one is **Set** on a hero it lends a passive bonus and shapes the hero\'s class. When put on **Standby** it gives up that bonus so it can be called as a summon in battle.\n\nAfter a summon the spirit falls into **Recovery** for a few rounds, then returns to Set. The four elements of [[the Four Elements|four_elements]] each have their own Aetherlings; the demo vault shelters [[Cinderling|cinderling]], a spark of Ember.',
  },
  {
    id: 'sunken_bell', title: 'The Sunken Bell', category: 'History',
    summary: 'The bronze bell beneath Larkspur that rang out of tune forty years ago.',
    tags: ['bell', 'history', 'belfry'],
    body: 'The Sunken Bell hangs in the belfry beneath [[the Old Aqueduct|old_aqueduct]]. It was cast for [[Larkspur|larkspur]] by [[the Bell Wardens|bell_wardens]] and rang each dawn to mark the day.\n\nForty years ago it rang at the wrong hour and would not stop. The Wardens sealed the aqueduct. Now the bell rings again, and the old story says a **Hollow Bellringer** walks when a bell rings without a hand to pull it.',
  },
  {
    id: 'hollow_bellringer', title: 'The Hollow Bellringer', category: 'History',
    summary: 'A restless guardian wearing a cracked bell for a face.',
    tags: ['boss', 'spirit', 'belfry'],
    body: 'The Hollow Bellringer is what remains of a Bell Warden who could not let go of [[the Sunken Bell|sunken_bell]]. It waits in the belfry of [[the Old Aqueduct|old_aqueduct]], wrapped in a cracked bronze bell.\n\nIt strikes with **Gloom Wave** and **Toll Drain**, and shrugs off wind and root. Ember and fire hurt it most. When it falls, the real bell rings true again.',
  },
  {
    id: 'copper_kettle', title: 'The Copper Kettle', category: 'Places',
    summary: 'Tilda\'s shop near the west houses of Larkspur.',
    tags: ['shop', 'market'],
    body: 'The Copper Kettle is a small shop and kitchen in [[Larkspur|larkspur]], run by Tilda. Copper pots hang from every beam and, according to Tilda, hum whenever the bell is restless. She sells herbs, tonics, and sturdy travel gear.\n\nTravelers often compare it with [[the Wayfarer\'s Rest|wayfarer_rest]] across the plaza: Tilda says the pots are older, and Bram says the stew is better.',
  },
  {
    id: 'wayfarer_rest', title: 'The Wayfarer\'s Rest', category: 'Places',
    summary: 'Bram\'s inn on the east side of Larkspur plaza.',
    tags: ['inn', 'rest'],
    body: 'The Wayfarer\'s Rest is an inn in [[Larkspur|larkspur]] kept by Bram. Ten gold buys four warm beds and a breakfast that is mostly salt. Adventurers stop here before taking the north road toward [[the Old Aqueduct|old_aqueduct]].\n\nBram claims his stew recipe is a secret passed down from [[the Bell Wardens|bell_wardens]]. Tilda of [[the Copper Kettle|copper_kettle]] says the secret is salt.',
  },
  {
    id: 'larkspur_longbow', title: 'The Larkspur Longbow', category: 'Items',
    summary: 'A yew bow kept in the Vault of Stone for whoever might need it.',
    tags: ['tool', 'weapon', 'bow'],
    body: 'The Larkspur Longbow is a sturdy yew bow left in the Vault of Stone of [[the Old Aqueduct|old_aqueduct]]. [[the Bell Wardens|bell_wardens]] made it to wake crystal switches from a distance.\n\nOn the map, press **F** to loose an arrow in the direction the leader faces. In battle it strikes one foe for heavy Gale damage and costs no PP.',
  },
  {
    id: 'belfry_key', title: 'The Belfry Key', category: 'Items',
    summary: 'An iron key stamped with a bell, kept beyond the Echo Bridge.',
    tags: ['key', 'belfry'],
    body: 'The Belfry Key is an old iron key stamped with a bell. It lies in a chest in the Hall of Echoes, across the canal bridge in [[the Old Aqueduct|old_aqueduct]].\n\nThe key opens the Belfry Door, the last seal before [[the Sunken Bell|sunken_bell]]. The lock was cut by the same Wardens who built the aqueduct.',
  },
  {
    id: 'cinderling', title: 'Cinderling', category: 'Magic',
    summary: 'A palm-sized coal with a heartbeat and an Ember Aetherling.',
    tags: ['aetherling', 'ember', 'spirit'],
    body: 'Cinderling is an Ember Aetherling: a palm-sized coal with a heartbeat. When **Set** it grants HP +6 and ATK +2, and it pushes its bearer toward Ember classes such as **Flame Adept**.\n\nOn **Standby** it powers the summon **Cinder Burst**, a wave of sparks that strikes every enemy. It is one of the [[Aetherlings|aetherlings]] tied to [[the Four Elements|four_elements]] and rests in the vault of [[the Old Aqueduct|old_aqueduct]].',
  },
];

const npcs = [
  {
    id: 'maren', name: 'Elder Maren', title: 'Keeper of Larkspur', pronouns: 'she/her', age: 'late sixties',
    appearance: 'White hair under a slate-blue shawl, a lantern warm at her side, and eyes that miss nothing in the plaza.',
    bio: 'Elder Maren has kept Larkspur steady for thirty years. She hears the wrong bell in her teeth and knows more about the old aqueduct than she usually says.',
    sprite: 'elder', portrait: 'elder', tags: ['elder', 'quest', 'council'],
    home: { mapId: 'town', x: 14, y: 12, facing: 'down', label: 'Council Hall steps' },
    schedule: [
      { from: '06:00', to: '12:00', mapId: 'town', x: 14, y: 12, facing: 'down', activity: 'Watches the plaza from the council steps' },
      { from: '12:00', to: '18:00', mapId: 'town', x: 14, y: 12, facing: 'down', activity: 'Receives townsfolk and hears petitions' },
      { from: '18:00', to: '23:00', mapId: 'town', x: 14, y: 12, facing: 'down', activity: 'Inspects the council hall door before dusk' },
    ],
    dialogue: {
      default: 'maren_offer',
      branches: [
        { condition: { flag: 'boss_down' }, dialogue: 'maren_after_boss' },
        { condition: { all: [{ flag: 'quest_accepted' }, { notFlag: 'boss_down' }] }, dialogue: 'maren_waiting' },
      ],
    },
    relationships: [
      { npcId: 'tilda', relation: 'trusted neighbor', notes: 'Shares tea and town news most mornings.' },
      { npcId: 'bram', relation: 'old friend', notes: 'Argues with him about the weather and the bell.' },
      { factionId: 'larkspur_council', relation: 'Keeper and speaker', notes: 'Calls the council and keeps its records.' },
    ],
    shopId: null,
    activity: { kind: 'quest', id: 'bell_below', label: 'The Sunken Bell', description: 'Maren asks the party to quiet the bell beneath the aqueduct.' },
    likes: ['quiet mornings', 'herb tea', 'honest answers'],
    dislikes: ['the wrong bell', 'haste'],
    loreId: 'larkspur',
  },
  {
    id: 'tilda', name: 'Tilda', title: 'Proprietor of the Copper Kettle', pronouns: 'she/her', age: 'forties',
    appearance: 'Copper-brown apron, rolled sleeves and a scarf bright as a kettle flame. Flour on one cheek, a wooden spoon in her belt.',
    bio: 'Tilda runs the Copper Kettle shop and kitchen. She knows the price of every herb in the vale and the rumor behind every copper pot.',
    sprite: 'shopkeep', portrait: 'shopkeep', tags: ['merchant', 'shop'],
    home: { mapId: 'town', x: 8, y: 9, facing: 'down', label: 'Copper Kettle stall' },
    schedule: [
      { from: '07:00', to: '19:00', mapId: 'town', x: 8, y: 9, facing: 'down', activity: 'Tends the Copper Kettle stall' },
      { from: '19:00', to: '22:00', mapId: 'town', x: 8, y: 9, facing: 'down', activity: 'Counts the day\'s coins and polishes pots' },
    ],
    dialogue: 'tilda_greeting',
    relationships: [
      { npcId: 'maren', relation: 'trusted neighbor', notes: 'Saves the first herbs of the day for her.' },
      { npcId: 'bram', relation: 'friendly rival', notes: 'Claims her pots sing better than his stew.' },
      { factionId: 'larkspur_council', relation: 'licensed merchant', notes: 'Holds a market seat for the west quarter.' },
    ],
    shopId: 'copper_kettle',
    activity: { kind: 'shop', id: 'copper_kettle', label: 'The Copper Kettle', description: 'Sells herbs, tonics and travel gear.' },
    likes: ['copper pots', 'salt', 'fair trade'],
    dislikes: ['rust', 'haggling'],
    loreId: 'copper_kettle',
  },
  {
    id: 'bram', name: 'Bram', title: 'Innkeeper of the Wayfarer\'s Rest', pronouns: 'he/him', age: 'fifties',
    appearance: 'Broad shoulders, a well-worn vest and a towel over one arm. Grey at the temples and always halfway to a story.',
    bio: 'Bram keeps the Wayfarer\'s Rest and knows every road out of Larkspur. He claims his stew recipe comes from the Bell Wardens and will not hear otherwise.',
    sprite: 'innkeep', portrait: 'innkeep', tags: ['innkeeper', 'inn', 'stories'],
    home: { mapId: 'town', x: 22, y: 9, facing: 'down', label: 'Wayfarer\'s Rest doorstep' },
    schedule: [
      { from: '06:00', to: '11:00', mapId: 'town', x: 22, y: 9, facing: 'down', activity: 'Air out the rooms and starts the morning stew' },
      { from: '11:00', to: '23:00', mapId: 'town', x: 22, y: 9, facing: 'down', activity: 'Keeps the inn and trades road stories' },
    ],
    dialogue: 'bram_greeting',
    relationships: [
      { npcId: 'tilda', relation: 'friendly rival', notes: 'Trades jabs about pots and stew.' },
      { npcId: 'maren', relation: 'old friend', notes: 'Keeps a warm room ready for council guests.' },
      { factionId: 'larkspur_council', relation: 'innkeeper', notes: 'Lodges travelers and reports road news.' },
    ],
    shopId: null,
    activity: { kind: 'inn', id: 'wayfarer_rest', label: 'The Wayfarer\'s Rest', description: 'Rest and restore the whole party for 10 gold.' },
    likes: ['salt', 'travelers\' stories', 'rainy evenings'],
    dislikes: ['empty bowls', 'the wrong bell'],
    loreId: 'wayfarer_rest',
  },
];

// ---------------------------------------------------------------------------
// Write files
// ---------------------------------------------------------------------------
writeJson('project.json', project);
writeJson('characters.json', { characters });
writeJson('classes.json', { classes });
writeJson('abilities.json', { abilities });
writeJson('items.json', { items });
writeJson('equipment.json', { equipment });
writeJson('tools.json', { tools });
writeJson('enemies.json', { enemies });
writeJson('encounters.json', { encounters });
writeJson('shops.json', { shops });
writeJson('spirits.json', { spirits });
writeJson('summons.json', { summons });
writeJson('dialogues.json', { dialogues });
writeJson('story.json', { story });
writeJson('lore.json', { entries: loreEntries });
writeJson('npcs.json', { npcs });
writeJson('maps/town.json', buildTown());
writeJson('maps/dungeon.json', buildDungeon());

console.log('Seeded Emberfall Stage 2 demo data:');
console.log('  data/project.json, characters.json, classes.json, abilities.json, items.json, equipment.json, tools.json');
console.log('  data/enemies.json, encounters.json, shops.json, spirits.json, summons.json, dialogues.json, story.json');
console.log('  data/lore.json, data/npcs.json, data/maps/town.json, data/maps/dungeon.json');
console.log('  (data/manifest.json is generated by npm run assets and was not touched)');
