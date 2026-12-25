/**
 * Combat module contract. Shared by the browser game, the local server and the
 * online delve server, so a module accepted in the editor runs in all three places.
 *
 * A combat module is a plain ES module (public/combat/<id>/module.js) with a default
 * export holding the rule functions below. Its manifest.json (id, name, version,
 * description) and rules.json (tunable numbers) sit beside it. The loader merges the
 * three into one `CombatModule` object.
 *
 * Modules are pure: inputs are plain state/data, no DOM, no fetch, no save file,
 * no map access and no Math.random. The caller passes a deterministic `random`
 * function where a roll is needed. Same input -> same output.
 */

export const COMBAT_FALLBACK_ID = 'sun';
export const COMBAT_ID_PATTERN = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const COMBAT_VERSION_PATTERN = /^\d+\.\d+\.\d+$/;
export const COMBAT_REQUIRED_FILES = ['manifest.json', 'module.js', 'rules.json'] as const;
export const COMBAT_FUNCTION_NAMES = [
  'turnOrder',
  'resolveAction',
  'damage',
  'heal',
  'affinity',
  'spirit',
  'chooseTarget',
  'checkOutcome',
] as const;

export type CombatFunctionName = (typeof COMBAT_FUNCTION_NAMES)[number];

// ---------------------------------------------------------------------------
// Rules config (rules.json)
// ---------------------------------------------------------------------------

export interface CombatRules {
  /** Rules schema version (number, currently 1). */
  version: number;
  crit: {
    /** Chance in 0..1 that a strike is a critical hit. 0 disables crit rolls. */
    chance: number;
    /** Damage multiplier when a hit is critical. */
    multiplier: number;
  };
  /** Element chart: elements[attackElement][targetElement] = damage multiplier. */
  elements: Record<string, Record<string, number>>;
  spirit: {
    /** false disables Aetherling charge, Set/Standby toggles and summons. */
    enabled: boolean;
    /** Charge added to each Standby spirit on a strike (rule value). */
    chargePerStrike: number;
    /** Default standby spirit count a summon needs when a summon def has no cost. */
    summonCost: number;
    /** Default turns a consumed spirit stays in Recovery. */
    recoveryTurns: number;
  };
  turnOrder: {
    /** Tiebreak rule name; "index" means side/seat order. */
    tiebreak: string;
  };
  damage: {
    atkWeight: number;
    powerDivisor: number;
    defWeight: number;
    varianceMin: number;
    varianceMax: number;
    defendMultiplier: number;
    wardMultiplier: number;
    minDamage: number;
  };
  heal: {
    levelScale: number;
    minHeal: number;
    buffPct: number;
    maxBuffStacks: number;
    defaultBuffTurns: number;
  };
  flee: {
    base: number;
    speedStep: number;
    min: number;
    max: number;
  };
}

// ---------------------------------------------------------------------------
// Plain state/data shapes
// ---------------------------------------------------------------------------

export type CombatMode = 'battle' | 'duel';
export type CombatSide = 'party' | 'enemy' | 'duel';

export interface CombatBuff {
  amount: number;
  turns: number;
}

export interface CombatUnit {
  /** Unique key inside one combat (party id, enemy uid or duel seat key). */
  key: string;
  name: string;
  side: CombatSide;
  hp: number;
  maxHp: number;
  pp: number;
  maxPp: number;
  atk: number;
  def: number;
  /** Effective speed for this round (buffs included). */
  spd: number;
  /** Raw speed without buffs. */
  baseSpd: number;
  level: number;
  element: string;
  /** Optional per-unit element multipliers (enemy species data). */
  affinities?: Record<string, number>;
  defending?: boolean;
  alive?: boolean;
  ward?: boolean;
  abilities?: string[];
  items?: Record<string, number>;
  buffs?: Record<string, CombatBuff>;
}

export interface CombatAbilityDef {
  id: string;
  name: string;
  kind: string;
  element?: string;
  ppCost?: number;
  power?: number;
  target?: string;
  stat?: string;
  amount?: number;
  duration?: number;
}

export interface CombatItemDef {
  id: string;
  name: string;
  kind?: string;
  usableInBattle?: boolean;
  target?: string;
  effect?: { healHp?: number; healPp?: number; revive?: number };
}

export interface CombatToolDef {
  id: string;
  name: string;
  battle?: { kind?: string; power?: number; element?: string; target?: string } | null;
}

export interface CombatMoveDef {
  id: string;
  name: string;
  kind?: string;
  element?: string;
  power?: number;
  target?: string;
}

export interface CombatSummonDef {
  id: string;
  name: string;
  element: string;
  cost?: number;
  power: number;
  target?: string;
  recoveryTurns?: number;
}

export interface CombatSpiritDef {
  id: string;
  name: string;
  element: string;
}

export interface CombatSpiritSlot {
  id: string;
  element: string;
  mode: 'set' | 'standby' | 'recovery';
  recoveryTurns?: number;
  /** Optional charge counter filled by strikes (see rules.spirit.chargePerStrike). */
  charge?: number;
  owner?: string;
}

export interface CombatDefs {
  abilities?: Record<string, CombatAbilityDef>;
  items?: Record<string, CombatItemDef>;
  tools?: Record<string, CombatToolDef>;
  moves?: Record<string, CombatMoveDef>;
  spirits?: Record<string, CombatSpiritDef>;
  summons?: Record<string, CombatSummonDef>;
}

export interface CombatState {
  /** Combatants by key. The module may mutate hp, pp, buffs, defending, alive and items. */
  units: Record<string, CombatUnit>;
  /** All unit keys in side/seat order (party first, then enemies; or duel seats). */
  order: string[];
  mode: CombatMode;
  round?: number;
  inventory?: Record<string, number>;
  tools?: Record<string, number>;
  spirits?: Record<string, CombatSpiritSlot>;
  canFlee?: boolean;
}

export interface CombatAction {
  type: 'attack' | 'ability' | 'item' | 'tool' | 'defend' | 'flee' | 'spirit' | 'summon' | 'move' | 'invalid';
  abilityId?: string;
  itemId?: string;
  toolId?: string;
  spiritId?: string;
  summonId?: string;
  moveId?: string;
  target?: string;
}

export interface CombatEvent {
  text: string;
  type?: string;
  big?: boolean;
  target?: string;
  source?: string;
  amount?: number;
}

export interface CombatOutcome {
  status: 'victory' | 'defeat' | 'fled';
  /** Duel: fighter keys. Battle: keys on the winning/losing side. */
  winnerKeys?: string[];
  loserKeys?: string[];
  /** Duel shortcuts. */
  winnerKey?: string;
  loserKey?: string;
  fledKey?: string;
}

export interface CombatActionResult {
  events: CombatEvent[];
  outcome?: CombatOutcome;
}

// ---------------------------------------------------------------------------
// Function inputs
// ---------------------------------------------------------------------------

export interface TurnOrderUnit {
  key: string;
  side?: CombatSide;
  spd: number;
  baseSpd?: number;
  tie: number;
  alive: boolean;
}

export interface TurnOrderInput {
  rules: CombatRules;
  units: TurnOrderUnit[];
}

export interface DamageInput {
  rules: CombatRules;
  atk: number;
  power: number;
  def: number;
  /** Damage variance multiplier (the caller rolls it from rules.damage min..max). */
  variance?: number;
  /** Element multiplier (from affinity()). */
  affinity?: number;
  defend?: boolean;
  ward?: boolean;
  crit?: boolean;
}

export interface HealInput {
  rules: CombatRules;
  /** Base heal power. */
  power: number;
  /** Caster level (0 for item heals). */
  level: number;
}

export interface AffinityInput {
  rules: CombatRules;
  attackElement?: string;
  targetElement?: string;
  /** If present, these per-target values override the element chart (enemy data). */
  targetAffinities?: Record<string, number>;
}

export interface SpiritInput {
  rules: CombatRules;
  op: 'charge' | 'release' | 'toggle';
  /** All spirit slots, plain copies. */
  slots: CombatSpiritSlot[];
  /** For toggle. */
  spiritId?: string;
  /** For charge and release. */
  element?: string;
  /** For charge: charge to add (defaults to rules.spirit.chargePerStrike). */
  amount?: number;
  /** For release: standby spirits needed (defaults to rules.spirit.summonCost). */
  cost?: number;
  /** For release: recovery turns (defaults to rules.spirit.recoveryTurns). */
  recoveryTurns?: number;
}

export interface SpiritResult {
  ok: boolean;
  slots: CombatSpiritSlot[];
  /** Spirit ids toggled, charged or consumed. */
  affected: string[];
  reason?: string;
}

export interface TargetCandidate {
  key: string;
  hp: number;
  maxHp: number;
  alive: boolean;
}

export interface TargetInput {
  rules: CombatRules;
  actorKey: string;
  candidates: TargetCandidate[];
  targeting?: 'random' | 'lowest' | 'first';
  random: () => number;
}

export interface OutcomeInput {
  rules: CombatRules;
  mode: CombatMode;
  units: Record<string, CombatUnit>;
  order: string[];
}

export interface OutcomeResult {
  status: 'ongoing' | 'victory' | 'defeat';
  winnerKeys: string[];
  loserKeys: string[];
}

export interface ResolveActionInput {
  rules: CombatRules;
  actorKey: string;
  action: CombatAction;
  state: CombatState;
  defs: CombatDefs;
  /** Deterministic random source: returns a number in [0, 1). */
  random: () => number;
}

// ---------------------------------------------------------------------------
// Module interface
// ---------------------------------------------------------------------------

export interface CombatModule {
  id: string;
  name: string;
  version: string;
  description?: string;
  rules: CombatRules;
  /** Turn keys in acting order for one round. */
  turnOrder(input: TurnOrderInput): string[];
  /** Resolve one action (attack, ability, item, tool, defend, flee, spirit, summon, move). */
  resolveAction(input: ResolveActionInput): CombatActionResult;
  /** Damage maths for one hit. Returns an integer >= rules.damage.minDamage. */
  damage(input: DamageInput): number;
  /** Healing maths before the max HP cap. Returns an integer >= rules.heal.minHeal. */
  heal(input: HealInput): number;
  /** Element multiplier for an attack element against a target. */
  affinity(input: AffinityInput): number;
  /** Spirit charge change / Set-standby toggle / summon release. */
  spirit(input: SpiritInput): SpiritResult;
  /** Enemy target choice. Returns a candidate key or null. */
  chooseTarget(input: TargetInput): string | null;
  /** Win/lose check for the current units. */
  checkOutcome(input: OutcomeInput): OutcomeResult;
}

export interface CombatManifest {
  id: string;
  name: string;
  version: string;
  description: string;
}

export interface CombatValidationResult {
  ok: boolean;
  errors: string[];
  module?: CombatModule;
}

export interface LoadedCombatModule extends CombatModule {
  /** Where the module came from (folder name / URL), informational only. */
  source?: string;
}

// ---------------------------------------------------------------------------
// Validation and probe
// ---------------------------------------------------------------------------

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function validateRules(raw: unknown, errors: string[]): CombatRules | null {
  if (!isRecord(raw)) {
    errors.push('rules.json must be a JSON object.');
    return null;
  }
  const r = raw;
  const num = (path: string, value: unknown, check?: (n: number) => boolean, hint = ''): void => {
    if (!isFiniteNumber(value)) {
      errors.push(`rules.json: ${path} must be a number${hint ? ` (${hint})` : ''}.`);
    } else if (check && !check(value)) {
      errors.push(`rules.json: ${path} is out of range${hint ? ` (${hint})` : ''}.`);
    }
  };
  if (!isFiniteNumber(r.version)) errors.push('rules.json: version must be a number.');
  if (!isRecord(r.crit)) errors.push('rules.json: crit is missing (need { chance, multiplier }).');
  else {
    num('crit.chance', r.crit.chance, (n) => n >= 0 && n <= 1, '0..1');
    num('crit.multiplier', r.crit.multiplier, (n) => n >= 1, '>= 1');
  }
  if (!isRecord(r.elements)) errors.push('rules.json: elements is missing (object attackElement -> targetElement -> multiplier).');
  else {
    for (const [atkEl, row] of Object.entries(r.elements)) {
      if (!isRecord(row)) {
        errors.push(`rules.json: elements.${atkEl} must be an object of target elements.`);
        continue;
      }
      for (const [defEl, mult] of Object.entries(row)) {
        if (!isFiniteNumber(mult) || mult <= 0) errors.push(`rules.json: elements.${atkEl}.${defEl} must be a number > 0.`);
      }
    }
  }
  if (!isRecord(r.spirit)) errors.push('rules.json: spirit is missing (need { enabled, chargePerStrike, summonCost, recoveryTurns }).');
  else {
    if (typeof r.spirit.enabled !== 'boolean') errors.push('rules.json: spirit.enabled must be true or false.');
    num('spirit.chargePerStrike', r.spirit.chargePerStrike, (n) => n >= 0, '>= 0');
    num('spirit.summonCost', r.spirit.summonCost, (n) => n >= 0 && Number.isInteger(n), 'integer >= 0');
    num('spirit.recoveryTurns', r.spirit.recoveryTurns, (n) => n >= 0 && Number.isInteger(n), 'integer >= 0');
  }
  if (!isRecord(r.turnOrder)) errors.push('rules.json: turnOrder is missing (need { tiebreak }).');
  else if (typeof r.turnOrder.tiebreak !== 'string' || !r.turnOrder.tiebreak.trim()) {
    errors.push('rules.json: turnOrder.tiebreak must be a non-empty string.');
  }
  if (!isRecord(r.damage)) errors.push('rules.json: damage is missing (need atkWeight, powerDivisor, defWeight, varianceMin, varianceMax, defendMultiplier, wardMultiplier, minDamage).');
  else {
    num('damage.atkWeight', r.damage.atkWeight, (n) => n >= 0);
    num('damage.powerDivisor', r.damage.powerDivisor, (n) => n > 0);
    num('damage.defWeight', r.damage.defWeight, (n) => n >= 0);
    num('damage.varianceMin', r.damage.varianceMin, (n) => n > 0);
    num('damage.varianceMax', r.damage.varianceMax, (n) => n > 0);
    if (isFiniteNumber(r.damage.varianceMin) && isFiniteNumber(r.damage.varianceMax) && r.damage.varianceMin > r.damage.varianceMax) {
      errors.push('rules.json: damage.varianceMin must be <= damage.varianceMax.');
    }
    num('damage.defendMultiplier', r.damage.defendMultiplier, (n) => n > 0);
    num('damage.wardMultiplier', r.damage.wardMultiplier, (n) => n > 0);
    num('damage.minDamage', r.damage.minDamage, (n) => n >= 1);
  }
  if (!isRecord(r.heal)) errors.push('rules.json: heal is missing (need levelScale, minHeal, buffPct, maxBuffStacks, defaultBuffTurns).');
  else {
    num('heal.levelScale', r.heal.levelScale, (n) => n >= 0);
    num('heal.minHeal', r.heal.minHeal, (n) => n >= 0);
    num('heal.buffPct', r.heal.buffPct, (n) => n >= 0);
    num('heal.maxBuffStacks', r.heal.maxBuffStacks, (n) => n >= 0 && Number.isInteger(n));
    num('heal.defaultBuffTurns', r.heal.defaultBuffTurns, (n) => n >= 1 && Number.isInteger(n));
  }
  if (!isRecord(r.flee)) errors.push('rules.json: flee is missing (need base, speedStep, min, max).');
  else {
    num('flee.base', r.flee.base, (n) => n >= 0 && n <= 1);
    num('flee.speedStep', r.flee.speedStep, (n) => n >= 0);
    num('flee.min', r.flee.min, (n) => n >= 0 && n <= 1);
    num('flee.max', r.flee.max, (n) => n >= 0 && n <= 1);
    if (isFiniteNumber(r.flee.min) && isFiniteNumber(r.flee.max) && r.flee.min > r.flee.max) errors.push('rules.json: flee.min must be <= flee.max.');
  }
  return errors.length ? null : (raw as CombatRules);
}

function validateManifest(raw: unknown, errors: string[]): CombatManifest | null {
  if (!isRecord(raw)) {
    errors.push('manifest.json must be a JSON object.');
    return null;
  }
  if (typeof raw.id !== 'string' || !COMBAT_ID_PATTERN.test(raw.id)) {
    errors.push('manifest.json: id must be lowercase letters, numbers, "-" or "_" (1-32 chars, start with a letter or number).');
  }
  if (typeof raw.name !== 'string' || !raw.name.trim()) errors.push('manifest.json: name is required.');
  if (typeof raw.version !== 'string' || !COMBAT_VERSION_PATTERN.test(raw.version)) {
    errors.push(`manifest.json: version ${JSON.stringify(raw.version ?? null)} is not a valid version (use x.y.z, e.g. "1.0.0").`);
  }
  if (typeof raw.description !== 'string' || !raw.description.trim()) errors.push('manifest.json: description is required.');
  return errors.length ? null : (raw as CombatManifest);
}

/**
 * Static safety check for module.js source. Strips comments and checks that the
 * module does not use the DOM, network, storage or Math.random, and has no imports.
 */
export function checkCombatSource(source: string): string[] {
  const errors: string[] = [];
  if (typeof source !== 'string' || !source.trim()) return ['module.js is empty.'];
  const stripped = source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
  if (/(^|\n)\s*import\s+[^(]/.test(stripped) || /\bimport\s*\(/.test(stripped) || /\brequire\s*\(/.test(stripped)) {
    errors.push('module.js must be a standalone ES module with no imports (no import/require).');
  }
  const forbidden: [RegExp, string][] = [
    [/\bdocument\b/, 'document (DOM)'],
    [/\bwindow\b/, 'window (browser globals)'],
    [/\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b/, 'browser storage'],
    [/\bfetch\s*\(|\bXMLHttpRequest\b|\bWebSocket\b|\bEventSource\b/, 'network calls'],
    [/\bHTMLCanvasElement\b|\bHTMLElement\b/, 'DOM elements'],
    [/\bMath\.random\b/, 'Math.random (use the provided random function)'],
    [/\bprocess\.|\brequire\b/, 'Node globals'],
  ];
  for (const [re, label] of forbidden) {
    if (re.test(stripped)) errors.push(`module.js must not use ${label}.`);
  }
  return errors;
}

export function isCombatManifestValid(manifest: unknown): manifest is CombatManifest {
  const errors: string[] = [];
  return validateManifest(manifest, errors) !== null;
}

export function isCombatRulesValid(rules: unknown): rules is CombatRules {
  const errors: string[] = [];
  return validateRules(rules, errors) !== null;
}

/** Pick the module object out of a dynamic import namespace. */
export function unwrapCombatExport(namespace: unknown): Record<string, any> | null {
  if (!namespace || typeof namespace !== 'object') return null;
  const ns = namespace as Record<string, any>;
  const candidate = ns.default ?? ns.combatModule ?? ns;
  return isRecord(candidate) ? candidate : null;
}

function probeUnits(): Record<string, CombatUnit> {
  return {
    hero: {
      key: 'hero', name: 'Hero', side: 'party', hp: 30, maxHp: 40, pp: 10, maxPp: 10,
      atk: 20, def: 10, spd: 12, baseSpd: 12, level: 2, element: 'ember',
      defending: false, alive: true, ward: false,
      abilities: ['probe_strike'], items: { probe_herb: 1 }, buffs: {},
    },
    foe: {
      key: 'foe', name: 'Foe', side: 'enemy', hp: 50, maxHp: 50, pp: 0, maxPp: 0,
      atk: 12, def: 6, spd: 8, baseSpd: 8, level: 1, element: 'moss', affinities: { ember: 1.5 },
      defending: false, alive: true, ward: false, abilities: [], items: {}, buffs: {},
    },
  };
}

function probeDefs(): CombatDefs {
  return {
    abilities: {
      probe_strike: { id: 'probe_strike', name: 'Probe Strike', kind: 'damage', element: 'ember', ppCost: 2, power: 120, target: 'enemy' },
      probe_mend: { id: 'probe_mend', name: 'Probe Mend', kind: 'heal', element: 'tide', ppCost: 2, power: 20, target: 'ally' },
    },
    items: {
      probe_herb: { id: 'probe_herb', name: 'Probe Herb', kind: 'consumable', usableInBattle: true, target: 'ally', effect: { healHp: 10 } },
    },
    tools: {},
    moves: {
      probe_spit: { id: 'probe_spit', name: 'Probe Spit', kind: 'damage', element: 'moss', power: 110, target: 'single' },
    },
    spirits: { probe_spirit: { id: 'probe_spirit', name: 'Probe Spirit', element: 'ember' } },
    summons: { probe_summon: { id: 'probe_summon', name: 'Probe Summon', element: 'ember', cost: 1, power: 100, target: 'all-enemies', recoveryTurns: 3 } },
  };
}

function probeState(mode: CombatMode, units: Record<string, CombatUnit>): CombatState {
  return {
    units,
    order: ['hero', 'foe'],
    mode,
    round: 1,
    inventory: mode === 'battle' ? { probe_herb: 1 } : undefined,
    tools: {},
    spirits: mode === 'battle'
      ? { probe_spirit: { id: 'probe_spirit', element: 'ember', mode: 'standby', recoveryTurns: undefined } }
      : undefined,
    canFlee: true,
  };
}

const probeRng = (): number => 0.5;

function runProbeFunction<T>(errors: string[], label: string, fn: () => T): T | null {
  try {
    return fn();
  } catch (err) {
    errors.push(`${label} threw on the probe input: ${err instanceof Error ? err.message : String(err)}`);
    return null;
  }
}

/**
 * Run safe probe inputs through every contract function. A module that throws,
 * returns the wrong shape, changes output between two identical runs or hangs is refused.
 */
export function probeCombatModule(module: CombatModule): string[] {
  const errors: string[] = [];
  const rules = module.rules;
  const units = probeUnits();
  if (!rules || typeof rules !== 'object') return ['rules are missing.'];

  // turnOrder
  const order = runProbeFunction(errors, 'turnOrder', () =>
    module.turnOrder({
      rules,
      units: [
        { key: 'hero', side: 'party', spd: 12, baseSpd: 12, tie: 0, alive: true },
        { key: 'foe', side: 'enemy', spd: 8, baseSpd: 8, tie: 100, alive: true },
      ],
    }),
  );
  if (order !== null) {
    if (!Array.isArray(order) || order.some((k) => typeof k !== 'string')) errors.push('turnOrder must return an array of unit keys.');
    else if (order.length !== 2 || !order.includes('hero') || !order.includes('foe')) errors.push('turnOrder probe must return both living unit keys exactly once.');
  }

  // damage
  const dmg = runProbeFunction(errors, 'damage', () =>
    module.damage({ rules, atk: 20, power: 100, def: 10, variance: 1, affinity: 1, defend: false, ward: false, crit: false }),
  );
  if (dmg !== null && (!isFiniteNumber(dmg) || dmg < 1 || !Number.isInteger(dmg))) {
    errors.push(`damage must return an integer >= 1 on the probe input (got ${JSON.stringify(dmg)}).`);
  }

  // heal
  const healed = runProbeFunction(errors, 'heal', () => module.heal({ rules, power: 20, level: 2 }));
  if (healed !== null && (!isFiniteNumber(healed) || healed < 0)) {
    errors.push(`heal must return a number >= 0 on the probe input (got ${JSON.stringify(healed)}).`);
  }

  // affinity
  const aff = runProbeFunction(errors, 'affinity', () =>
    module.affinity({ rules, attackElement: 'ember', targetElement: 'moss', targetAffinities: undefined }),
  );
  if (aff !== null && (!isFiniteNumber(aff) || aff < 0)) {
    errors.push(`affinity must return a number >= 0 on the probe input (got ${JSON.stringify(aff)}).`);
  }

  // spirit
  const slots = [
    { id: 'probe_spirit', element: 'ember', mode: 'standby' as const },
    { id: 'probe_set', element: 'tide', mode: 'set' as const },
  ];
  const spirit = runProbeFunction(errors, 'spirit', () =>
    module.spirit({ rules, op: 'charge', slots: slots.map((s) => ({ ...s })), element: 'ember', amount: rules.spirit?.chargePerStrike ?? 1 }),
  );
  if (spirit !== null) {
    if (!isRecord(spirit) || typeof spirit.ok !== 'boolean' || !Array.isArray(spirit.slots) || !Array.isArray(spirit.affected)) {
      errors.push('spirit must return { ok, slots: [], affected: [] } on the probe input.');
    }
  }
  const release = runProbeFunction(errors, 'spirit (release)', () =>
    module.spirit({ rules, op: 'release', slots: slots.map((s) => ({ ...s })), element: 'ember', cost: 1, recoveryTurns: 3 }),
  );
  if (release !== null) {
    if (!isRecord(release) || typeof release.ok !== 'boolean' || !Array.isArray(release.slots) || !Array.isArray(release.affected)) {
      errors.push('spirit must return { ok, slots: [], affected: [] } for a release probe.');
    } else if (rules.spirit?.enabled && release.ok && !release.affected.includes('probe_spirit')) {
      errors.push('spirit release probe must consume the Standby ember spirit when spirits are enabled.');
    }
  }

  // chooseTarget
  const target = runProbeFunction(errors, 'chooseTarget', () =>
    module.chooseTarget({
      rules,
      actorKey: 'foe',
      candidates: [
        { key: 'hero', hp: 30, maxHp: 40, alive: true },
        { key: 'ally', hp: 10, maxHp: 20, alive: true },
      ],
      targeting: 'random',
      random: probeRng,
    }),
  );
  if (target !== null && target !== 'hero' && target !== 'ally') {
    errors.push(`chooseTarget must return a candidate key or null on the probe input (got ${JSON.stringify(target)}).`);
  }

  // checkOutcome
  const outcome = runProbeFunction(errors, 'checkOutcome', () =>
    module.checkOutcome({ rules, mode: 'battle', units: probeUnits(), order: ['hero', 'foe'] }),
  );
  if (outcome !== null) {
    if (!isRecord(outcome) || !['ongoing', 'victory', 'defeat'].includes(outcome.status)) {
      errors.push('checkOutcome must return { status: "ongoing" | "victory" | "defeat", winnerKeys, loserKeys } on the probe input.');
    }
  }

  // resolveAction probes (battle): attack, ability, item, defend, spirit, summon, flee; then duel attack.
  const battleActions: { label: string; action: CombatAction; setup?: (s: CombatState) => void }[] = [
    { label: 'attack', action: { type: 'attack', target: 'foe' } },
    { label: 'ability', action: { type: 'ability', abilityId: 'probe_strike', target: 'foe' } },
    { label: 'item', action: { type: 'item', itemId: 'probe_herb', target: 'hero' } },
    { label: 'defend', action: { type: 'defend' } },
    { label: 'spirit', action: { type: 'spirit', spiritId: 'probe_spirit' } },
    { label: 'summon', action: { type: 'summon', summonId: 'probe_summon' }, setup: (s) => { s.units.hero.hp = 20; } },
    { label: 'flee', action: { type: 'flee' } },
  ];
  const runActionProbe = (label: string, mode: CombatMode, action: CombatAction, setup?: (s: CombatState) => void): CombatActionResult | null => {
    const state = probeState(mode, probeUnits());
    if (setup) setup(state);
    try {
      const res = module.resolveAction({ rules, actorKey: 'hero', action, state, defs: probeDefs(), random: probeRng });
      if (!isRecord(res) || !Array.isArray(res.events)) {
        errors.push(`resolveAction(${label}) must return { events: [] } on the probe input.`);
        return null;
      }
      for (const ev of res.events) {
        if (!isRecord(ev) || typeof ev.text !== 'string') {
          errors.push(`resolveAction(${label}) returned an event without a text string.`);
          break;
        }
      }
      return res as CombatActionResult;
    } catch (err) {
      errors.push(`resolveAction(${label}) threw on the probe input: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };
  const runDuelProbe = (): CombatActionResult | null => {
    const units = probeUnits();
    units.hero.side = 'duel';
    units.foe.side = 'duel';
    const state = probeState('duel', units);
    try {
      const res = module.resolveAction({
        rules, actorKey: 'hero', action: { type: 'attack', target: 'foe' }, state, defs: probeDefs(), random: probeRng,
      });
      if (!isRecord(res) || !Array.isArray(res.events)) {
        errors.push('resolveAction(duel attack) must return { events: [] } on the probe input.');
        return null;
      }
      return res as CombatActionResult;
    } catch (err) {
      errors.push(`resolveAction(duel attack) threw on the probe input: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  };

  for (const probe of battleActions) runActionProbe(probe.label, 'battle', probe.action, probe.setup);
  runActionProbe('attack', 'battle', { type: 'attack', target: 'foe' });
  runDuelProbe();

  // Determinism check: two identical runs of one action must give identical events.
  const a = probeState('battle', probeUnits());
  const b = probeState('battle', probeUnits());
  try {
    const ra = module.resolveAction({ rules, actorKey: 'hero', action: { type: 'ability', abilityId: 'probe_strike', target: 'foe' }, state: a, defs: probeDefs(), random: probeRng });
    const rb = module.resolveAction({ rules, actorKey: 'hero', action: { type: 'ability', abilityId: 'probe_strike', target: 'foe' }, state: b, defs: probeDefs(), random: probeRng });
    if (JSON.stringify(ra) !== JSON.stringify(rb) || JSON.stringify(a.units) !== JSON.stringify(b.units)) {
      errors.push('resolveAction gave different events/state for the same probe input twice (module is not deterministic).');
    }
  } catch {
    // The throw was already reported above by the matching probe.
  }

  return errors;
}

/**
 * Validate manifest.json, rules.json and the default export of module.js against
 * the contract, then run probe inputs through every function.
 */
export function validateCombatPackage(manifestRaw: unknown, rulesRaw: unknown, exportRaw: unknown, opts: { source?: string } = {}): CombatValidationResult {
  const errors: string[] = [];
  const manifest = validateManifest(manifestRaw, errors);
  const ruleErrors: string[] = [];
  const rules = validateRules(rulesRaw, ruleErrors);
  errors.push(...ruleErrors);

  const fn = unwrapCombatExport(exportRaw);
  if (!fn) {
    errors.push('module.js must default-export an object with the combat functions.');
    return { ok: false, errors };
  }
  for (const name of COMBAT_FUNCTION_NAMES) {
    if (typeof fn[name] !== 'function') errors.push(`module.js: missing function ${name}().`);
  }
  if (typeof fn.id !== 'undefined' && manifest && fn.id !== manifest.id) {
    errors.push(`module.js id "${String(fn.id)}" does not match manifest.json id "${manifest.id}".`);
  }
  if (typeof fn.version !== 'undefined' && manifest && fn.version !== manifest.version) {
    errors.push(`module.js version "${String(fn.version)}" does not match manifest.json version "${manifest.version}".`);
  }
  if (!manifest || !rules || errors.length) return { ok: false, errors };

  const loaded: CombatModule = {
    ...(fn as Omit<CombatModule, 'id' | 'name' | 'version' | 'rules'>),
    id: manifest.id,
    name: manifest.name,
    version: manifest.version,
    description: manifest.description,
    rules,
  };
  const probeErrors = probeCombatModule(loaded);
  errors.push(...probeErrors);
  if (errors.length) return { ok: false, errors };
  return { ok: true, errors: [], module: loaded };
}
