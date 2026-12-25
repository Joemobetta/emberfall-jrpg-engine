/** Shared data and runtime types for the Aurelith Engine. */

export type Dir = 'up' | 'down' | 'left' | 'right';
export type ElementId = 'ember' | 'tide' | 'moss' | 'gale' | string;
export type StatKey = 'maxHp' | 'maxPp' | 'atk' | 'def' | 'spd' | 'luck';
export type EquipSlot = 'weapon' | 'armor' | 'accessory';
export type FlagValue = boolean | number | string;

export interface BaseStats {
  maxHp: number;
  maxPp: number;
  atk: number;
  def: number;
  spd: number;
  luck: number;
}

export interface TileDef {
  index: number;
  solid: boolean;
}

export interface TilesetDef {
  name?: string;
  src: string;
  columns: number;
  /** Source tile cell size in pixels (32 by default). */
  tileSize: number;
  /** Full source cell rectangle; defaults to tileSize x tileSize. */
  frameWidth?: number;
  frameHeight?: number;
  rows?: number;
  tiles: Record<string, TileDef>;
  /** Tile animation groups: kind ('water', 'fire', ...) -> tile ids or tile indices. */
  animations?: Record<string, (string | number)[]>;
}

export interface AnchorPoint {
  x: number;
  y: number;
}

export interface BuildingRuntimeDef {
  src: string;
  label: string;
  width: number;
  height: number;
  region: { x: number; y: number; width: number; height: number };
  scale: number;
  anchor: AnchorPoint;
}

export interface SpriteDef {
  src: string;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  rowOrder: Dir[];
  animFrames?: number[];
  /** Optional idle breathing columns (NPCs). Column 0 is the neutral pose when absent. */
  idleColumns?: number[];
  /** Optional talk columns (NPCs), played while the NPC speaks. */
  talkColumns?: number[];
  anchor?: AnchorPoint;
  frameCount?: number;
  label?: string;
  /** Logical draw multiplier (0.5 for 2x-resolution 32-bit sheets; default 1). */
  scale?: number;
}

export interface PropTilesDef {
  src: string;
  columns: number;
  rows?: number;
  size: number;
  scale?: number;
  tiles: Record<string, { index: number; col?: number; row?: number; frameWidth?: number; frameHeight?: number; anchor?: AnchorPoint; src?: string; scale?: number }>;
}

export interface EnemyFrameCell {
  col: number;
  row: number;
}

export interface EnemySpriteDef {
  src: string;
  columns: number;
  rows?: number;
  cell: number;
  col: number;
  row: number;
  scale?: number;
  anchor?: AnchorPoint;
  frameWidth?: number;
  frameHeight?: number;
  frameCount?: number;
  frames?: EnemyFrameCell[];
  idleFrames?: number[];
  attackFrames?: number[];
  /** Optional enemy move row (hop loop while the engine moves the sprite). */
  moveFrames?: number[];
  /** Optional enemy hurt frames (hit flash and recoil, played once). */
  hurtFrames?: number[];
  /** Optional enemy death frames (collapse and dissolve, played once and held). */
  deathFrames?: number[];
  tier?: string;
  label?: string;
}

export interface TilesetRuntimeDef extends TilesetDef {
  rows?: number;
  frameWidth?: number;
  frameCount?: number;
  anchor?: AnchorPoint;
}

export interface BackgroundRuntimeDef {
  src: string;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  anchor: AnchorPoint;
}

export interface IconSlotDef {
  index: number;
  col: number;
  row: number;
}

export interface IconSheetDef {
  src: string;
  label?: string;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  frameCount: number;
  slots: Record<string, IconSlotDef>;
  slotNames: string[];
}

export interface PaletteColour {
  hex: string;
  name: string;
  role: string;
  family?: string;
}

export interface PaletteSource {
  images?: string[];
  method?: string;
  pixels?: number;
  uniqueSourceColours?: number;
  /** Navi's final unified pack: source label, outline and colour count. */
  pack?: string;
  outline?: string;
  colours?: number;
}

export interface PaletteDef {
  version?: number;
  name?: string;
  note?: string;
  outline?: string;
  source?: PaletteSource;
  colors: PaletteColour[];
}

export interface Manifest {
  version: number;
  tileSize: number;
  styleMode?: string;
  tilesets: Record<string, TilesetRuntimeDef>;
  backgrounds?: Record<string, BackgroundRuntimeDef>;
  sprites: Record<string, SpriteDef>;
  portraits: Record<string, string>;
  props: PropTilesDef;
  icons?: Record<string, IconSheetDef>;
  enemies: Record<string, EnemySpriteDef>;
  buildings?: Record<string, BuildingRuntimeDef>;
  ui?: Record<string, string>;
  palette?: PaletteDef;
  audio?: { music: Record<string, string>; sfx: Record<string, string> };
}

// Art manifest v2 (data/art-manifest.json). The server turns this into Manifest at runtime.
export interface ArtAssetDef {
  kind: 'tileset' | 'bg' | 'sprite' | 'portrait' | 'prop' | 'building' | 'icons' | 'enemy' | 'ui' | 'image';
  key: string;
  label?: string;
  name?: string;
  path: string;
  frameWidth: number;
  frameHeight: number;
  columns: number;
  rows: number;
  frameCount: number;
  anchor: AnchorPoint;
  col?: number;
  row?: number;
  scale?: number;
  tier?: string;
  frames?: EnemyFrameCell[];
  idleFrames?: number[];
  attackFrames?: number[];
  moveFrames?: number[];
  hurtFrames?: number[];
  deathFrames?: number[];
  rowOrder?: Dir[];
  animFrames?: number[];
  idleColumns?: number[];
  talkColumns?: number[];
  tiles?: Record<string, TileDef>;
  animations?: Record<string, (string | number)[]>;
  art?: { x: number; y: number; width: number; height: number };
  slots?: string[];
}

export interface ArtManifest {
  version: number;
  tileSize: number;
  assets: Record<string, ArtAssetDef>;
}

// ---------------------------------------------------------------------------
// Database definitions
// ---------------------------------------------------------------------------
export interface CharacterDef {
  id: string;
  name: string;
  title?: string;
  element: ElementId;
  portrait: string;
  sprite: string;
  bio?: string;
  base: BaseStats;
  growth: BaseStats;
  fieldAbilities?: string[];
  innateAbilities: string[];
  learnset?: { level: number; abilityId: string }[];
  startingEquipment?: Partial<Record<EquipSlot, string>>;
  defaultClass?: string;
}

export interface ClassDef {
  id: string;
  name: string;
  character: string; // character id, or "any"
  tier: number;
  requirements: Record<string, number>;
  multipliers?: Partial<Record<StatKey, number>>;
  bonuses?: Partial<BaseStats>;
  abilityIds: string[];
  description?: string;
}

export type AbilityKind = 'damage' | 'heal' | 'buff' | 'field' | 'revive';
export type AbilityTarget = 'enemy' | 'all-enemies' | 'ally' | 'all-allies' | 'self' | 'tile';

export interface AbilityDef {
  id: string;
  name: string;
  description: string;
  element: ElementId;
  kind: AbilityKind;
  ppCost: number;
  power: number;
  target: AbilityTarget;
  stat?: 'atk' | 'def' | 'spd';
  amount?: number;
  duration?: number;
  fieldEffect?: string;
}

export interface ItemEffect {
  healHp?: number;
  healPp?: number;
  revive?: number;
  damage?: number;
  element?: string;
  power?: number;
}

export interface ItemDef {
  id: string;
  name: string;
  description: string;
  kind: 'consumable' | 'key';
  price?: number;
  sell?: number;
  usableInField?: boolean;
  usableInBattle?: boolean;
  target?: 'ally' | 'enemy' | 'all-enemies';
  effect?: ItemEffect;
}

export interface EquipmentDef {
  id: string;
  name: string;
  description: string;
  slot: EquipSlot;
  price: number;
  sell?: number;
  bonus: Partial<BaseStats>;
}

export interface ToolDef {
  id: string;
  name: string;
  description: string;
  mapEffect?: string;
  battle?: {
    kind: 'damage' | 'none';
    power?: number;
    element?: string;
    target?: 'enemy' | 'all-enemies' | 'none';
    description?: string;
  };
}

export interface SpiritDef {
  id: string;
  name: string;
  element: ElementId;
  description: string;
  bonus?: Partial<BaseStats>;
  loreId?: string;
}

export interface SummonDef {
  id: string;
  name: string;
  spiritId?: string;
  element: ElementId;
  cost: number;
  power: number;
  target: 'all-enemies' | 'enemy';
  recoveryTurns?: number;
  description: string;
}

export interface EnemyMoveDef {
  id: string;
  name: string;
  kind: 'damage' | 'heal';
  element?: string;
  power: number;
  target?: 'single' | 'all' | 'self';
}

export interface EnemySpeciesDef {
  id: string;
  name: string;
  sprite: string;
  level: number;
  exp: number;
  gold: number;
  element: ElementId;
  affinities?: Record<string, number>;
  stats: { maxHp: number; atk: number; def: number; spd: number };
  boss?: boolean;
  ward?: boolean;
  ai: { pattern: string[]; targeting?: 'random' | 'lowest' | 'first'; wardRegen?: boolean };
  moves?: EnemyMoveDef[];
  description?: string;
}

export interface EncounterDef {
  id: string;
  name: string;
  enemies: string[];
  expBonus?: number;
  goldBonus?: number;
  isBoss?: boolean;
  canFlee?: boolean;
  background?: string;
  music?: string;
  intro?: string;
}

export interface ShopDef {
  id: string;
  name: string;
  keeper?: string;
  greeting?: string;
  wares: { id: string; type: 'item' | 'equipment' }[];
}

export interface InnDef {
  id: string;
  name: string;
  price: number;
  greeting: string;
  restText: string;
}

export interface ExpCurveDef {
  label: string;
  base: number;
  power: number;
  multiplier?: number;
  maxLevel?: number;
}

export interface ProjectStart {
  mapId: string;
  x: number;
  y: number;
  direction: Dir;
  party: string[];
  level?: number;
  gold?: number;
  inventory?: Record<string, number>;
  tools?: string[];
  flags?: Record<string, FlagValue>;
}

export interface ProjectDef {
  id: string;
  title: string;
  subtitle?: string;
  engine?: string;
  version?: string;
  description?: string;
  start: ProjectStart;
  elements: { id: string; name: string; color: string; description?: string }[];
  expCurves: Record<string, ExpCurveDef>;
  defaultCurve?: string;
  inns: InnDef[];
  [key: string]: unknown;
}

// ---------------------------------------------------------------------------
// Dialogue + conditions + scripts
// ---------------------------------------------------------------------------
export interface Condition {
  flag?: string;
  notFlag?: string;
  lore?: string;
  variable?: string;
  eq?: FlagValue;
  neq?: FlagValue;
  gte?: number;
  lte?: number;
  gt?: number;
  lt?: number;
  battleResult?: string;
  timeOfDay?: string;
  all?: Condition[];
  any?: Condition[];
}

export interface DialogueChoice {
  text: string;
  condition?: Condition;
  next?: string;
  scene?: string;
}

export interface DialogueNode {
  speaker?: string;
  portrait?: string | null;
  pages: string[];
  choices?: DialogueChoice[];
  next?: string;
  scene?: string;
}

export type Dialogues = Record<string, DialogueNode>;

export interface ScriptStep {
  op: string;
  [key: string]: any;
}

export interface SceneDef {
  id: string;
  title: string;
  chapterId?: string;
  summary?: string;
  status?: string;
  order?: number;
  mapId?: string;
  trigger?: string;
  triggerFlag?: string;
  event: ScriptStep[];
  links?: string[];
  characters?: string[];
  lore?: string[];
  prose?: string;
}

export interface QuestDef {
  id: string;
  title: string;
  summary?: string;
  steps: { id: string; text: string; doneFlag?: string }[];
  rewards?: { gold?: number; items?: { itemId: string; count: number }[]; lore?: string[] };
  status?: string;
}

export interface StoryDef {
  chapters: { id: string; title: string; summary?: string; order?: number; status?: string }[];
  scenes: SceneDef[];
  quests: QuestDef[];
  variables?: { id: string; type: string; initial?: FlagValue; label?: string; description?: string }[];
}

// ---------------------------------------------------------------------------
// Maps
// ---------------------------------------------------------------------------
export type TileCell = string | null;

export interface MapObject {
  id: string;
  kind: string;
  x: number;
  y: number;
  [key: string]: any;
}

export interface MapEntity {
  id: string;
  kind: string;
  x: number;
  y: number;
  [key: string]: any;
}

export interface MapWarp {
  id?: string;
  x: number;
  y: number;
  toMap: string;
  toX: number;
  toY: number;
  toDir?: Dir;
  [key: string]: any;
}

export interface EncounterTable {
  rate: number;
  groups: string[];
}

export type LampKind = 'lantern' | 'torch' | 'brazier' | 'fireplace';

/** Visual-only lamp placement on a map (no collision). Flames and glow are drawn by tile-anim. */
export interface MapLampDef {
  id?: string;
  kind?: LampKind;
  x: number;
  y: number;
  /** Light/glow radius in canvas pixels. */
  radius?: number;
  seed?: number;
  lit?: boolean;
}

export interface GameMap {
  id: string;
  name: string;
  region?: string;
  tileset: string;
  width: number;
  height: number;
  layers: { ground: TileCell[]; detail: TileCell[]; overlay: TileCell[] };
  collision?: number[][];
  dark?: boolean;
  ambient?: number;
  music?: string;
  spawn: { x: number; y: number; direction: Dir };
  objects: MapObject[];
  entities: MapEntity[];
  warps: MapWarp[];
  /** Visual-only lamps/torches/braziers; animates by data only. */
  lamps?: MapLampDef[];
  encounters?: EncounterTable;
  worldNode?: { x: number; y: number; label?: string };
}

// ---------------------------------------------------------------------------
// Runtime state
// ---------------------------------------------------------------------------
export interface PartyMember {
  id: string;
  level: number;
  exp: number;
  hp: number;
  pp: number;
  maxHp: number;
  maxPp: number;
  equipment: Record<EquipSlot, string | null>;
}

export interface SpiritState {
  owner: string | null;
  mode: 'set' | 'standby' | 'recovery';
  recoveryTurns?: number;
}

export interface ObjectRuntime {
  x?: number;
  y?: number;
  opened?: boolean;
  lit?: boolean;
  active?: boolean;
  broken?: boolean;
  frozen?: boolean;
  grown?: boolean;
  revealed?: boolean;
  removed?: boolean;
  [key: string]: unknown;
}

export interface EntityRuntime {
  opened?: boolean;
  hidden?: boolean;
  [key: string]: unknown;
}

export interface GameState {
  version: 1;
  rngState: number;
  mapId: string;
  x: number;
  y: number;
  direction: Dir;
  party: PartyMember[];
  gold: number;
  inventory: Record<string, number>;
  equipmentBag: Record<string, number>;
  keyItems: Record<string, number>;
  tools: Record<string, boolean>;
  flags: Record<string, FlagValue>;
  variables: Record<string, number>;
  lore: Record<string, boolean>;
  quests: Record<string, { status: 'active' | 'complete' }>;
  spirits: Record<string, SpiritState>;
  objects: Record<string, ObjectRuntime>;
  entities: Record<string, EntityRuntime>;
  circuits: Record<string, boolean>;
  visitedMaps: Record<string, boolean>;
  playSteps: number;
}

export interface ComputedStats extends BaseStats {
  classId: string;
  className: string;
  counts: Record<string, number>;
}

export interface LoreEntry {
  id: string;
  title: string;
  category: string;
  summary?: string;
  body?: string;
  tags?: string[];
  related?: string[];
}

export interface NpcRelationship {
  npcId?: string;
  factionId?: string;
  relation?: string;
  notes?: string;
}

export interface NpcScheduleEntry {
  from: string;
  to: string;
  mapId: string;
  x: number;
  y: number;
  facing?: Dir;
  activity?: string;
}

export interface NpcActivity {
  kind: 'none' | 'shop' | 'inn' | 'quest' | 'side';
  id?: string;
  label?: string;
  description?: string;
}

export interface NpcHome {
  mapId: string;
  x: number;
  y: number;
  facing?: Dir;
  label?: string;
}

export interface NpcDef {
  id: string;
  name: string;
  title?: string;
  pronouns?: string;
  age?: string;
  appearance?: string;
  bio?: string;
  sprite: string;
  portrait?: string;
  tags?: string[];
  home: NpcHome;
  schedule?: NpcScheduleEntry[];
  dialogue: string | { default?: string; branches?: { condition?: Condition; dialogue: string }[] };
  relationships?: NpcRelationship[];
  shopId?: string | null;
  activity?: NpcActivity | null;
  likes?: string[];
  dislikes?: string[];
  loreId?: string;
}

export interface GameDb {
  project: ProjectDef;
  manifest: Manifest;
  palette: PaletteDef | null;
  characters: CharacterDef[];
  classes: ClassDef[];
  abilities: AbilityDef[];
  items: ItemDef[];
  equipment: EquipmentDef[];
  tools: ToolDef[];
  enemies: EnemySpeciesDef[];
  encounters: EncounterDef[];
  shops: ShopDef[];
  spirits: SpiritDef[];
  summons: SummonDef[];
  dialogues: Dialogues;
  story: StoryDef;
  lore: LoreEntry[];
  npcs: NpcDef[];
  maps: Record<string, GameMap>;
}

export interface ProjectBundle {
  project: ProjectDef;
  manifest: Manifest;
  artManifest?: ArtManifest;
  data: Omit<Partial<GameDb>, 'project' | 'manifest' | 'maps'>;
  maps: Record<string, GameMap>;
}

export function buildDb(bundle: ProjectBundle): GameDb {
  const d = bundle.data || {};
  return {
    project: bundle.project,
    manifest: bundle.manifest,
    palette: d.palette || bundle.manifest.palette || null,
    characters: d.characters || [],
    classes: d.classes || [],
    abilities: d.abilities || [],
    items: d.items || [],
    equipment: d.equipment || [],
    tools: d.tools || [],
    enemies: d.enemies || [],
    encounters: d.encounters || [],
    shops: d.shops || [],
    spirits: d.spirits || [],
    summons: d.summons || [],
    dialogues: d.dialogues || {},
    story: d.story || { chapters: [], scenes: [], quests: [] },
    lore: d.lore || [],
    npcs: d.npcs || [],
    maps: bundle.maps || {},
  };
}

export const EQUIP_SLOTS: EquipSlot[] = ['weapon', 'armor', 'accessory'];
export const DIR_VECTORS: Record<Dir, { dx: number; dy: number }> = {
  up: { dx: 0, dy: -1 },
  down: { dx: 0, dy: 1 },
  left: { dx: -1, dy: 0 },
  right: { dx: 1, dy: 0 },
};
export const OPPOSITE_DIR: Record<Dir, Dir> = { up: 'down', down: 'up', left: 'right', right: 'left' };
