import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-ignore - plain JS helper shared with the server and editor.
import {
  loadCombatModuleFromDisk,
  resolveActiveCombatModule,
  listCombatModules,
  setActiveCombatModule,
  importCombatModule,
  readActiveCombatId,
  ROOT,
} from '../../scripts/lib/combat-modules.mjs';
import {
  checkCombatSource,
  validateCombatPackage,
  probeCombatModule,
  type CombatModule,
} from '../../shared/combat';
import { setActiveCombat } from '../../src/engine/combat';
import {
  autoActionFor,
  computeDamage,
  effectiveStat,
  getTurnOrder,
  resolveRound,
  startBattle,
  type BattleAction,
  type BattleState,
} from '../../src/engine/battle';
import { settleDuelRound, type DuelFighter, type DuelRulesDb, type DuelState } from '../../src/engine/duel';
import { getSummonAvailability } from '../../src/engine/spirits';
import { freshState, loadDb } from './helpers';

const COMBAT_DIR = path.join(ROOT, 'public', 'combat');
const TEMPLATE_DIR = path.join(COMBAT_DIR, '_template');

function readTemplateFiles(): { manifest: any; rules: any; source: string } {
  return {
    manifest: JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, 'manifest.json'), 'utf8')),
    rules: JSON.parse(fs.readFileSync(path.join(TEMPLATE_DIR, 'rules.json'), 'utf8')),
    source: fs.readFileSync(path.join(TEMPLATE_DIR, 'module.js'), 'utf8'),
  };
}

function tempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aurelith-combat-'));
  fs.mkdirSync(path.join(root, 'public', 'combat'), { recursive: true });
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.cpSync(path.join(COMBAT_DIR, 'sun'), path.join(root, 'public', 'combat', 'sun'), { recursive: true });
  fs.cpSync(path.join(COMBAT_DIR, 'plain'), path.join(root, 'public', 'combat', 'plain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'combat.json'), JSON.stringify({ active: 'sun' }, null, 2) + '\n');
  return root;
}

function crc32(buf: Buffer): number {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc ^= buf[i];
    for (let k = 0; k < 8; k++) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}

/** Minimal stored (uncompressed) zip writer for testing the zip import path. */
function makeZip(files: Record<string, string>): Buffer {
  const names = Object.keys(files);
  const local: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  for (const name of names) {
    const nameBuf = Buffer.from(name, 'utf8');
    const data = Buffer.from(files[name], 'utf8');
    const crc = crc32(data);
    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0, 6);
    lh.writeUInt16LE(0, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(data.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    local.push(lh, nameBuf, data);
    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(data.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    central.push(ch, nameBuf);
    offset += lh.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(central);
  const body = Buffer.concat(local);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(names.length, 8);
  eocd.writeUInt16LE(names.length, 10);
  eocd.writeUInt32LE(cd.length, 12);
  eocd.writeUInt32LE(body.length, 16);
  return Buffer.concat([body, cd, eocd]);
}

let sunModule: CombatModule;
let plainModule: CombatModule;

beforeAll(async () => {
  const sun = await loadCombatModuleFromDisk({ id: 'sun' });
  const plain = await loadCombatModuleFromDisk({ id: 'plain' });
  if (!sun.ok || !plain.ok) throw new Error('sun/plain modules must load');
  sunModule = sun.module;
  plainModule = plain.module;
});

afterEach(() => {
  setActiveCombat(sunModule);
});

// ---------------------------------------------------------------------------
describe('combat contract validation', () => {
  it('loads sun and plain from public/combat with manifest, rules and every function', async () => {
    expect(sunModule.id).toBe('sun');
    expect(sunModule.name).toContain('Sun');
    expect(sunModule.version).toBe('1.0.0');
    expect(sunModule.rules.elements.ember.moss).toBe(1.25);
    expect(sunModule.rules.spirit.chargePerStrike).toBe(1);
    expect(plainModule.id).toBe('plain');
    expect(plainModule.rules.spirit.enabled).toBe(false);
    for (const name of ['turnOrder', 'resolveAction', 'damage', 'heal', 'affinity', 'spirit', 'chooseTarget', 'checkOutcome'] as const) {
      expect(typeof sunModule[name]).toBe('function');
      expect(typeof plainModule[name]).toBe('function');
    }
  });

  it('accepts the commented _template folder when copied to a valid module id', async () => {
    const tpl = readTemplateFiles();
    const root = tempRoot();
    try {
      fs.cpSync(TEMPLATE_DIR, path.join(root, 'public', 'combat', 'my-system'), { recursive: true });
      const res = await loadCombatModuleFromDisk({ root, id: 'my-system' });
      expect(res.ok, res.errors?.join('; ')).toBe(true);
      expect(res.module.id).toBe('my-system');
      expect(res.module.version).toBe('0.1.0');
      expect(tpl.source).toContain('turnOrder(input)');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses missing functions with the function name', () => {
    const tpl = readTemplateFiles();
    const loaded = { id: tpl.manifest.id, name: tpl.manifest.name, version: tpl.manifest.version, rules: tpl.rules };
    const res = validateCombatPackage(tpl.manifest, tpl.rules, {
      default: {
        turnOrder: () => [],
        resolveAction: () => ({ events: [] }),
        damage: () => 1,
        heal: () => 1,
        affinity: () => 1,
        spirit: () => ({ ok: false, slots: [], affected: [] }),
        chooseTarget: () => null,
        // checkOutcome is missing
      },
    });
    expect(res.ok).toBe(false);
    expect(res.errors.some((e) => /missing function checkOutcome/.test(e))).toBe(true);
    expect(loaded.id).toBe('my-system');
  });

  it('refuses a bad version, a missing manifest field and missing rules keys', () => {
    const tpl = readTemplateFiles();
    const badVersion = { ...tpl.manifest, version: '1.0' };
    const resVersion = validateCombatPackage(badVersion, tpl.rules, { default: {} });
    expect(resVersion.ok).toBe(false);
    expect(resVersion.errors.some((e) => /version .* is not a valid version/.test(e))).toBe(true);

    const noName = { ...tpl.manifest, name: '' };
    const resName = validateCombatPackage(noName, tpl.rules, { default: {} });
    expect(resName.errors.some((e) => /manifest\.json: name is required/.test(e))).toBe(true);

    const { crit, ...rulesNoCrit } = tpl.rules;
    const resRules = validateCombatPackage(tpl.manifest, rulesNoCrit, { default: {} });
    expect(resRules.ok).toBe(false);
    expect(resRules.errors.some((e) => /rules\.json: crit is missing/.test(e))).toBe(true);
    void crit;
  });

  it('refuses functions that throw on a probe input and non-deterministic output', () => {
    const clone = { ...sunModule } as any;
    clone.turnOrder = () => {
      throw new Error('boom probe');
    };
    const errors = probeCombatModule(clone as CombatModule);
    expect(errors.some((e) => /turnOrder threw on the probe input: boom probe/.test(e))).toBe(true);

    const lucky = { ...sunModule } as any;
    lucky.resolveAction = function (this: any, input: any) {
      const res = (sunModule.resolveAction as any).call(this, input);
      res.events.push({ text: `roll ${Math.random()}`, type: 'info' });
      return res;
    };
    const detErrors = probeCombatModule(lucky as CombatModule);
    expect(detErrors.some((e) => /different events|not deterministic/.test(e))).toBe(true);
  });

  it('refuses DOM, network, storage, imports and Math.random in module.js', () => {
    expect(checkCombatSource('export default { x() { return document.title; } };').some((e) => /must not use document/.test(e))).toBe(true);
    expect(checkCombatSource('export default { x() { return fetch("/x"); } };').some((e) => /must not use network/.test(e))).toBe(true);
    expect(checkCombatSource('export default { x() { return Math.random(); } };').some((e) => /must not use Math\.random/.test(e))).toBe(true);
    expect(checkCombatSource('import fs from "node:fs"; export default {};').some((e) => /no imports/.test(e))).toBe(true);
    // Comments that mention those words are allowed.
    expect(checkCombatSource('/** no fetch, no DOM, no Math.random here */\nexport default { x() { return 1; } };')).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
describe('combat module loader and fallback', () => {
  it('lists installed modules with validity and marks the active one', async () => {
    const list = await listCombatModules({ root: ROOT });
    const ids = list.modules.map((m: any) => m.id);
    expect(ids).toContain('sun');
    expect(ids).toContain('plain');
    expect(ids).not.toContain('_template');
    expect(list.modules.find((m: any) => m.id === 'sun')).toMatchObject({ valid: true, active: true, version: '1.0.0' });
    expect(list.modules.find((m: any) => m.id === 'plain')).toMatchObject({ valid: true, active: false });
  });

  it('reflects data/combat.json in the active id', async () => {
    const root = tempRoot();
    try {
      fs.writeFileSync(path.join(root, 'data', 'combat.json'), JSON.stringify({ active: 'plain' }, null, 2) + '\n');
      const active = await resolveActiveCombatModule({ root });
      expect(active.ok).toBe(true);
      expect(active.activeId).toBe('plain');
      expect(active.fallback).toBe(false);
      expect(active.notice).toBeNull();
      expect(active.module.rules.spirit.enabled).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('falls back to sun with a clear notice when the active module is missing or invalid', async () => {
    const root = tempRoot();
    try {
      // Missing module folder.
      fs.writeFileSync(path.join(root, 'data', 'combat.json'), JSON.stringify({ active: 'does-not-exist' }) + '\n');
      const missing = await resolveActiveCombatModule({ root });
      expect(missing.ok).toBe(true);
      expect(missing.activeId).toBe('sun');
      expect(missing.fallback).toBe(true);
      expect(missing.notice).toContain('does-not-exist');
      expect(missing.notice).toContain('sun');

      // Present folder, but module.js throws on the probe.
      const brokenDir = path.join(root, 'public', 'combat', 'broken');
      fs.mkdirSync(brokenDir, { recursive: true });
      fs.writeFileSync(path.join(brokenDir, 'manifest.json'), JSON.stringify({ id: 'broken', name: 'Broken', version: '1.0.0', description: 'bad' }));
      fs.copyFileSync(path.join(COMBAT_DIR, 'plain', 'rules.json'), path.join(brokenDir, 'rules.json'));
      const plainSource = fs.readFileSync(path.join(COMBAT_DIR, 'plain', 'module.js'), 'utf8');
      fs.writeFileSync(path.join(brokenDir, 'module.js'), plainSource.replace('turnOrder(input) {', 'turnOrder(input) { throw new Error("broken module");'));
      fs.writeFileSync(path.join(root, 'data', 'combat.json'), JSON.stringify({ active: 'broken' }) + '\n');
      const invalid = await resolveActiveCombatModule({ root });
      expect(invalid.activeId).toBe('sun');
      expect(invalid.fallback).toBe(true);
      expect(invalid.notice).toContain('broken');
      expect(invalid.notice).toContain('sun');

      const list = await listCombatModules({ root });
      const entry = list.modules.find((m: any) => m.id === 'broken');
      expect(entry.valid).toBe(false);
      expect(entry.errors.join(' ')).toContain('turnOrder');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('reports a missing data/combat.json and uses sun', async () => {
    const root = tempRoot();
    try {
      fs.rmSync(path.join(root, 'data', 'combat.json'));
      const id = await readActiveCombatId({ root });
      expect(id.id).toBe('sun');
      expect(id.notice).toContain('data/combat.json is missing');
      const active = await resolveActiveCombatModule({ root });
      expect(active.activeId).toBe('sun');
      expect(active.notice).toContain('data/combat.json is missing');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('sets the active module only when it exists and is valid', async () => {
    const root = tempRoot();
    try {
      const saved = await setActiveCombatModule({ root, id: 'plain' });
      expect(saved.active).toBe('plain');
      expect(JSON.parse(fs.readFileSync(path.join(root, 'data', 'combat.json'), 'utf8')).active).toBe('plain');
      await expect(setActiveCombatModule({ root, id: 'nope' })).rejects.toThrow(/Cannot activate "nope"/);
      await expect(setActiveCombatModule({ root, id: 'Bad Id!' })).rejects.toThrow(/Invalid combat module id/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
describe('combat module import (folder and zip)', () => {
  async function templateFiles(id: string): Promise<Record<string, string>> {
    const tpl = readTemplateFiles();
    return {
      'my-mod/manifest.json': JSON.stringify({ ...tpl.manifest, id }, null, 2),
      'my-mod/module.js': tpl.source,
      'my-mod/rules.json': JSON.stringify(tpl.rules, null, 2),
    };
  }

  it('imports a valid folder, writes the three files, then refuses a duplicate id', async () => {
    const root = tempRoot();
    try {
      const files = await templateFiles('imported-one');
      const res = await importCombatModule({ root, files });
      expect(res.ok, res.error).toBe(true);
      expect(res.id).toBe('imported-one');
      const dir = path.join(root, 'public', 'combat', 'imported-one');
      expect(fs.existsSync(path.join(dir, 'manifest.json'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'module.js'))).toBe(true);
      expect(fs.existsSync(path.join(dir, 'rules.json'))).toBe(true);
      const list = await listCombatModules({ root });
      expect(list.modules.find((m: any) => m.id === 'imported-one')).toMatchObject({ valid: true, name: 'My Combat System', version: '0.1.0' });

      const again = await importCombatModule({ root, files });
      expect(again.ok).toBe(false);
      expect(again.error).toMatch(/already exists/);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('imports a valid zip', async () => {
    const root = tempRoot();
    try {
      const files = await templateFiles('zip-module');
      const zip = makeZip(files);
      const res = await importCombatModule({ root, zipBuffer: zip });
      expect(res.ok, res.error).toBe(true);
      expect(res.id).toBe('zip-module');
      const loaded = await loadCombatModuleFromDisk({ root, id: 'zip-module' });
      expect(loaded.ok).toBe(true);
      expect(loaded.module.version).toBe('0.1.0');
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses a zip without the three files and an invalid zip', async () => {
    const root = tempRoot();
    try {
      const zip = makeZip({ 'manifest.json': '{"id":"x","name":"X","version":"1.0.0","description":"d"}' });
      const missing = await importCombatModule({ root, zipBuffer: zip });
      expect(missing.ok).toBe(false);
      expect(missing.error).toMatch(/missing module\.js, rules\.json/);

      const badZip = await importCombatModule({ root, zipBuffer: Buffer.from('not a zip') });
      expect(badZip.ok).toBe(false);
      expect(badZip.error).toMatch(/zip/i);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('refuses bad versions, throwing functions and forbidden APIs before writing anything', async () => {
    const root = tempRoot();
    try {
      const tpl = readTemplateFiles();
      const base = {
        'manifest.json': JSON.stringify({ ...tpl.manifest, id: 'bad-version', version: '1.0' }),
        'module.js': tpl.source,
        'rules.json': JSON.stringify(tpl.rules),
      };
      const version = await importCombatModule({ root, files: base });
      expect(version.ok).toBe(false);
      expect(version.errors.join(' ')).toMatch(/not a valid version/);
      expect(fs.existsSync(path.join(root, 'public', 'combat', 'bad-version'))).toBe(false);

      const throwing = await importCombatModule({
        root,
        files: {
          'manifest.json': JSON.stringify({ ...tpl.manifest, id: 'bad-throw' }),
          'module.js': tpl.source.replace('turnOrder(input) {', 'turnOrder(input) { throw new Error("probe exploded");'),
          'rules.json': JSON.stringify(tpl.rules),
        },
      });
      expect(throwing.ok).toBe(false);
      expect(throwing.errors.join(' ')).toContain('probe exploded');
      expect(fs.existsSync(path.join(root, 'public', 'combat', 'bad-throw'))).toBe(false);

      const forbidden = await importCombatModule({
        root,
        files: {
          'manifest.json': JSON.stringify({ ...tpl.manifest, id: 'bad-api' }),
          'module.js': tpl.source.replace('function clamp(value, lo, hi) {', 'const leak = fetch("/api/project");\nfunction clamp(value, lo, hi) {'),
          'rules.json': JSON.stringify(tpl.rules),
        },
      });
      expect(forbidden.ok).toBe(false);
      expect(forbidden.errors.join(' ')).toMatch(/must not use network/);
      expect(fs.existsSync(path.join(root, 'public', 'combat', 'bad-api'))).toBe(false);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

// ---------------------------------------------------------------------------
describe('sun module parity', () => {
  it('gives the same turn order, damage, healing and spirit results as before', () => {
    // Damage cases from tests/unit/battle.test.ts on the old formula.
    const base = { rules: sunModule.rules, atk: 20, power: 100, def: 10, variance: 1 };
    expect(sunModule.damage(base)).toBe(16);
    expect(sunModule.damage({ ...base, affinity: 1.5 })).toBe(24);
    expect(sunModule.damage({ ...base, affinity: 1.5, defend: true })).toBe(12);
    expect(sunModule.damage({ ...base, affinity: 1.5, ward: true })).toBe(2);
    expect(sunModule.damage({ ...base, variance: 1.1 })).toBe(17);
    expect(sunModule.damage({ ...base, atk: 1, power: 50, def: 99 })).toBe(1);

    // Element chart: ember > moss > tide > ember, x1.25; enemies can override.
    expect(sunModule.affinity({ rules: sunModule.rules, attackElement: 'ember', targetElement: 'moss' })).toBe(1.25);
    expect(sunModule.affinity({ rules: sunModule.rules, attackElement: 'moss', targetElement: 'ember' })).toBe(1);
    expect(sunModule.affinity({ rules: sunModule.rules, attackElement: 'ember', targetElement: 'moss', targetAffinities: { ember: 1.5 } })).toBe(1.5);
    expect(sunModule.affinity({ rules: sunModule.rules, attackElement: 'tide', targetElement: 'moss', targetAffinities: { ember: 1.5 } })).toBe(1);

    // Heal: power + level * 2, minimum 1.
    expect(sunModule.heal({ rules: sunModule.rules, power: 42, level: 2 })).toBe(46);
    expect(sunModule.heal({ rules: sunModule.rules, power: 0, level: 0 })).toBe(1);

    // Turn order: speed first, ties by index; sorted result matches the old engine order.
    const order = sunModule.turnOrder({
      rules: sunModule.rules,
      units: [
        { key: 'e0', side: 'enemy', spd: 99, baseSpd: 99, tie: 100, alive: true },
        { key: 'rin', side: 'party', spd: 13, baseSpd: 13, tie: 0, alive: true },
        { key: 'sable', side: 'party', spd: 11, baseSpd: 11, tie: 3, alive: true },
        { key: 'mira', side: 'party', spd: 10, baseSpd: 10, tie: 2, alive: true },
        { key: 'e1', side: 'enemy', spd: 7, baseSpd: 7, tie: 101, alive: true },
      ],
    });
    expect(order).toEqual(['e0', 'rin', 'sable', 'mira', 'e1']);

    // Spirit release: consumes Standby spirits of the element into Recovery.
    const slots = [
      { id: 'cinderling', element: 'ember', mode: 'standby' as const },
      { id: 'tidewisp', element: 'tide', mode: 'set' as const },
    ];
    const released = sunModule.spirit({ rules: sunModule.rules, op: 'release', slots, element: 'ember', cost: 1, recoveryTurns: 3 });
    expect(released.ok).toBe(true);
    expect(released.affected).toEqual(['cinderling']);
    expect(released.slots[0]).toMatchObject({ mode: 'recovery', recoveryTurns: 3 });
    expect(released.slots[1].mode).toBe('set');
    const toggled = sunModule.spirit({ rules: sunModule.rules, op: 'toggle', slots: released.slots, spiritId: 'tidewisp' });
    expect(toggled.slots[1].mode).toBe('standby');
    const charged = sunModule.spirit({ rules: sunModule.rules, op: 'charge', slots: toggled.slots, element: 'tide', amount: 1 });
    expect(charged.affected).toEqual(['tidewisp']);
    expect(charged.slots[1].charge).toBe(1);
  });

  it('matches the engine bridge computeDamage and affinity on the same inputs', () => {
    setActiveCombat(sunModule);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1 })).toBe(sunModule.damage({ rules: sunModule.rules, atk: 20, power: 100, def: 10, variance: 1 }));
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, affinity: 1.5, defend: true })).toBe(12);
  });
});

// ---------------------------------------------------------------------------
describe('plain module swap', () => {
  const PL_DB = {
    abilities: [
      { id: 'ember_dart', name: 'Ember Dart', description: '', element: 'ember', kind: 'damage', ppCost: 4, power: 140, target: 'enemy' },
      { id: 'mend', name: 'Mend', description: '', element: 'tide', kind: 'heal', ppCost: 5, power: 42, target: 'ally' },
    ],
    items: [{ id: 'herb', name: 'Herb', description: '', kind: 'consumable', price: 10, sell: 5, usableInBattle: true, target: 'ally', effect: { healHp: 35 } }],
  } as unknown as DuelRulesDb;

  function duelFighter(key: string, overrides: Partial<DuelFighter> = {}): DuelFighter {
    return {
      key, guestId: `guest_${key}`, playerName: key.toUpperCase(), charId: 'rin', name: `Hero ${key}`, className: 'Wanderer',
      level: 1, element: 'ember', hp: 60, maxHp: 60, pp: 20, maxPp: 20, atk: 20, def: 10, spd: 12, luck: 5, gear: 'No gear',
      abilities: ['ember_dart'], items: {}, defending: false, buffs: {}, ...overrides,
    };
  }
  function duelState(a: DuelFighter, b: DuelFighter): DuelState {
    return { round: 0, phase: 'active', fighters: { [a.key]: a, [b.key]: b }, seats: [a.key, b.key] };
  }

  it('changes damage maths with no code edits: plain ignores variance, affinity and crit', () => {
    setActiveCombat(plainModule);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1.1, affinity: 1.5 })).toBe(16);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, defend: true })).toBe(8);
    setActiveCombat(sunModule);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1.1, affinity: 1.5 })).toBe(26);
    expect(computeDamage({ atk: 20, power: 100, def: 10, variance: 1, defend: true })).toBe(8);
  });

  it('uses fixed raw-speed turn order, ignoring speed buffs', () => {
    const db = loadDb();
    const state = freshState(db);
    const battle = startBattle(db, state, 'slime_pair', { seed: 1 });
    // Sable (base speed 11) gets a +2 SPD buff -> effective 16, faster than Rin (13) under sun.
    battle.buffs.sable = { spd: { amount: 2, turns: 3 } };
    setActiveCombat(sunModule);
    const sunOrder = getTurnOrder(db, state, battle).map((a) => (a.side === 'party' ? a.id : a.uid));
    expect(sunOrder.indexOf('sable')).toBeLessThan(sunOrder.indexOf('rin'));
    setActiveCombat(plainModule);
    const plainOrder = getTurnOrder(db, state, battle).map((a) => (a.side === 'party' ? a.id : a.uid));
    expect(plainOrder.indexOf('rin')).toBeLessThan(plainOrder.indexOf('sable'));
    // Raw speed order: Rin 13, Sable 11, Mira 10, e0 7, Tobin 6, e1 7 -> e0 (tie 100) before Tobin? e0 spd 7 > tobin 6.
    expect(plainOrder).toEqual(['rin', 'sable', 'mira', 'e0', 'e1', 'tobin']);
  });

  it('resolves a battle with plain damage and no spirits or summons', () => {
    const db = loadDb();
    const state = freshState(db);
    const battle = startBattle(db, state, 'slime_pair', { seed: 42 });
    const [e0] = battle.enemies;
    setActiveCombat(plainModule);
    const expectedPlain = Math.max(1, Math.floor(effectiveStat(db, state, battle, 'rin', 'atk') - e0.def * 0.4));
    const events = resolveRound(db, state, battle, {
      rin: { type: 'attack', target: e0.uid },
      mira: { type: 'attack', target: e0.uid },
      tobin: { type: 'defend' },
      sable: { type: 'defend' },
    });
    const hits = events.filter((e) => e.type === 'damage' && e.amount);
    expect(hits.length).toBeGreaterThanOrEqual(2);
    // Rin is the first actor under plain raw speed: plain hit = floor(ATK - DEF * 0.4), no variance.
    const rinHit = hits[0];
    expect(rinHit.amount).toBe(expectedPlain);
    expect(rinHit.text).toContain(`Moss Slime takes ${expectedPlain} damage.`);
    // Elemental weakness text and variance do not exist in plain.
    expect(events.some((e) => /elemental weakness/i.test(e.text))).toBe(false);

    // Summons and Aetherling actions are refused by the module.
    state.spirits.cinderling = { owner: 'rin', mode: 'standby' };
    const refused = resolveRound(db, state, battle, {
      rin: { type: 'summon', summonId: 'cinder_burst' },
      mira: { type: 'spirit', spiritId: 'cinderling' },
      tobin: { type: 'defend' },
      sable: { type: 'defend' },
    });
    expect(refused.some((e) => e.text.includes('no Aetherlings'))).toBe(true);
    expect(getSummonAvailability(db, state).every((s) => !s.available)).toBe(true);
  });

  it('gives the same battle result on different seeds (no variance) and plays the demo battle to victory', () => {
    const db = loadDb();
    const play = (seed: number): { phase: string; hp: Record<string, number>; rounds: number } => {
      setActiveCombat(plainModule);
      const state = freshState(db, seed);
      const battle: BattleState = startBattle(db, state, 'bellringer', { seed });
      let rounds = 0;
      while (battle.phase === 'input' && rounds < 40) {
        const actions: Record<string, BattleAction> = {};
        for (const m of state.party) if (m.hp > 0) actions[m.id] = autoActionFor(db, state, battle, m);
        resolveRound(db, state, battle, actions);
        rounds++;
      }
      return {
        phase: battle.phase,
        hp: Object.fromEntries(battle.enemies.map((e) => [e.uid, e.hp])),
        rounds,
      };
    };
    const a = play(11);
    const b = play(13);
    expect(a.phase).toBe('victory');
    expect(b.phase).toBe('victory');
    expect(a.hp).toEqual(b.hp);
  });

  it('plays the demo battle with sun and plain and both reach victory', () => {
    const db = loadDb();
    for (const mod of [sunModule, plainModule]) {
      setActiveCombat(mod);
      const state = freshState(db, 7);
      const battle = startBattle(db, state, 'slime_pair', { seed: 7 });
      let rounds = 0;
      while (battle.phase === 'input' && rounds < 30) {
        const actions: Record<string, BattleAction> = {};
        for (const m of state.party) if (m.hp > 0) actions[m.id] = autoActionFor(db, state, battle, m);
        resolveRound(db, state, battle, actions);
        rounds++;
      }
      expect(battle.phase, `${mod.id} should win slime_pair`).toBe('victory');
      expect(rounds).toBeLessThan(20);
    }
  });

  it('the duel settle step uses plain maths when plain is active and sun maths when sun is active', () => {
    const a = duelFighter('a');
    const b = duelFighter('b', { element: 'moss', hp: 200, maxHp: 200, spd: 5 });
    setActiveCombat(plainModule);
    const plainState = duelState(a, b);
    const plainEvents = settleDuelRound(plainState, { a: { type: 'ability', abilityId: 'ember_dart' }, b: { type: 'defend' } }, PL_DB, () => 0.5);
    const plainHit = plainEvents.find((e) => e.type === 'damage')!;
    // plain: floor(20 * 1.4 - 10 * 0.4) = 24, then defend halves: 12.
    expect(plainHit.amount).toBe(12);

    setActiveCombat(sunModule);
    const a2 = duelFighter('a');
    const b2 = duelFighter('b', { element: 'moss', hp: 200, maxHp: 200, spd: 5 });
    const sunState = duelState(a2, b2);
    const sunEvents = settleDuelRound(sunState, { a: { type: 'ability', abilityId: 'ember_dart' }, b: { type: 'defend' } }, PL_DB, () => 0.5);
    const sunHit = sunEvents.find((e) => e.type === 'damage')!;
    // sun: floor(28 - 4) = 24, variance 1.0, affinity 1.25 -> 30, defend halves -> 15.
    expect(sunHit.amount).toBe(15);
  });
});
