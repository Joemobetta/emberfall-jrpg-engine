/**
 * Combat module catalog and loader shared by the local server, the online server
 * and the tests. Reads modules from public/combat/<id>/ and the active id from
 * data/combat.json. A bad module is reported as invalid and never throws into the game.
 */
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import {
  COMBAT_FALLBACK_ID,
  COMBAT_ID_PATTERN,
  COMBAT_REQUIRED_FILES,
  checkCombatSource,
  unwrapCombatExport,
  validateCombatPackage,
} from '../../shared/combat.ts';
import { readZipEntries } from './zip.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const COMBAT_SUBDIR = path.join('public', 'combat');
const MAX_FILE_BYTES = 512 * 1024;

function combatRoot(root = ROOT) {
  return path.join(root, COMBAT_SUBDIR);
}

function combatDataFile(root = ROOT) {
  return path.join(root, 'data', 'combat.json');
}

function isMissing(err) {
  return Boolean(err) && (err.code === 'ENOENT' || err.code === 'ENOTDIR');
}

async function readText(file) {
  try {
    return await fsp.readFile(file, 'utf8');
  } catch (err) {
    if (isMissing(err)) return null;
    throw err;
  }
}

function parseJsonText(text, label) {
  if (text == null) return { value: null, error: `${label} is missing.` };
  try {
    return { value: JSON.parse(text), error: null };
  } catch (err) {
    return { value: null, error: `${label} is not valid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
}

async function writeTextAtomic(file, text) {
  await fsp.mkdir(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  await fsp.writeFile(tmp, text, 'utf8');
  await fsp.rename(tmp, file);
}

/** Read data/combat.json. Missing or malformed file means fall back to "sun" with a notice. */
export async function readActiveCombatId({ root = ROOT } = {}) {
  const text = await readText(combatDataFile(root));
  if (text == null) return { id: COMBAT_FALLBACK_ID, configured: false, notice: `data/combat.json is missing. Using "${COMBAT_FALLBACK_ID}" instead.` };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { id: COMBAT_FALLBACK_ID, configured: false, notice: `data/combat.json is not valid JSON. Using "${COMBAT_FALLBACK_ID}" instead.` };
  }
  const active = raw && typeof raw.active === 'string' ? raw.active.trim() : '';
  if (!active || !COMBAT_ID_PATTERN.test(active)) {
    return { id: COMBAT_FALLBACK_ID, configured: false, notice: `data/combat.json has no valid active module id. Using "${COMBAT_FALLBACK_ID}" instead.` };
  }
  return { id: active, configured: true, notice: null };
}

/**
 * Load one module folder from public/combat/<id>/ and validate it against the
 * contract. Never throws: returns { ok, module?, manifest?, rules?, errors }.
 */
export async function loadCombatModuleFromDisk({ root = ROOT, id } = {}) {
  const errors = [];
  if (typeof id !== 'string' || !COMBAT_ID_PATTERN.test(id)) {
    return { ok: false, errors: [`Invalid combat module id "${String(id)}" (use lowercase letters, numbers, "-" or "_").`] };
  }
  const dir = path.join(combatRoot(root), id);
  let stat = null;
  try {
    stat = await fsp.stat(dir);
  } catch (err) {
    if (isMissing(err)) return { ok: false, errors: [`Combat module "${id}" is missing (folder public/combat/${id}/ not found).`] };
    return { ok: false, errors: [`Combat module "${id}" could not be read: ${err instanceof Error ? err.message : String(err)}`] };
  }
  if (!stat.isDirectory()) return { ok: false, errors: [`public/combat/${id} is not a folder.`] };

  const texts = {};
  for (const name of COMBAT_REQUIRED_FILES) {
    const text = await readText(path.join(dir, name));
    if (text == null) errors.push(`public/combat/${id}/${name} is missing.`);
    texts[name] = text;
  }
  if (errors.length) return { ok: false, errors };

  const manifestParsed = parseJsonText(texts['manifest.json'], `public/combat/${id}/manifest.json`);
  const rulesParsed = parseJsonText(texts['rules.json'], `public/combat/${id}/rules.json`);
  if (manifestParsed.error) errors.push(manifestParsed.error);
  if (rulesParsed.error) errors.push(rulesParsed.error);
  if (errors.length) return { ok: false, errors };

  const sourceErrors = checkCombatSource(texts['module.js']).map((e) => `public/combat/${id}/${e}`);
  if (sourceErrors.length) return { ok: false, manifest: manifestParsed.value, rules: rulesParsed.value, errors: sourceErrors };

  let ns = null;
  try {
    const file = path.join(dir, 'module.js');
    const mstat = await fsp.stat(file);
    const url = `${pathToFileURL(file).href}?v=${Math.floor(mstat.mtimeMs)}-${texts['module.js'].length}`;
    ns = await import(url);
  } catch (err) {
    errors.push(`public/combat/${id}/module.js could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (!ns) return { ok: false, manifest: manifestParsed.value, rules: rulesParsed.value, errors };

  const result = validateCombatPackage(manifestParsed.value, rulesParsed.value, ns, { source: dir });
  const allErrors = [...errors, ...result.errors];
  if (!result.ok) return { ok: false, manifest: manifestParsed.value, rules: rulesParsed.value, errors: [...new Set(allErrors)] };
  const loaded = { ...result.module, source: `public/combat/${id}` };
  return { ok: true, module: loaded, manifest: manifestParsed.value, rules: result.module.rules, errors: [] };
}

/**
 * Resolve the active combat module. Missing/invalid active id falls back to "sun"
 * with a clear notice so a broken module never stops the game or server.
 */
export async function resolveActiveCombatModule({ root = ROOT } = {}) {
  const active = await readActiveCombatId({ root });
  const requestedId = active.id;
  const requested = await loadCombatModuleFromDisk({ root, id: requestedId });
  if (requested.ok) {
    return {
      ok: true,
      requestedId,
      activeId: requested.module.id,
      fallback: false,
      notice: active.notice || null,
      module: requested.module,
      errors: [],
    };
  }
  if (requestedId !== COMBAT_FALLBACK_ID) {
    const fallback = await loadCombatModuleFromDisk({ root, id: COMBAT_FALLBACK_ID });
    const first = requested.errors[0] || 'unknown error';
    if (fallback.ok) {
      return {
        ok: true,
        requestedId,
        activeId: COMBAT_FALLBACK_ID,
        fallback: true,
        notice: `Combat module "${requestedId}" is missing or invalid (${first}). Using "${COMBAT_FALLBACK_ID}" instead.`,
        module: fallback.module,
        errors: requested.errors,
      };
    }
    return {
      ok: false,
      requestedId,
      activeId: COMBAT_FALLBACK_ID,
      fallback: true,
      notice: `Combat module "${requestedId}" is invalid and the fallback "${COMBAT_FALLBACK_ID}" also failed (${fallback.errors[0] || 'unknown error'}).`,
      module: null,
      errors: [...requested.errors, ...fallback.errors],
    };
  }
  return {
    ok: false,
    requestedId,
    activeId: COMBAT_FALLBACK_ID,
    fallback: false,
    notice: `Combat module "${COMBAT_FALLBACK_ID}" is missing or invalid (${requested.errors[0] || 'unknown error'}).`,
    module: null,
    errors: requested.errors,
  };
}

/** List installed modules (folders starting with "_" or "." are templates/scratch and skipped). */
export async function listCombatModules({ root = ROOT } = {}) {
  const active = await readActiveCombatId({ root });
  let names = [];
  try {
    names = (await fsp.readdir(combatRoot(root), { withFileTypes: true }))
      .filter((d) => d.isDirectory() && !d.name.startsWith('_') && !d.name.startsWith('.'))
      .map((d) => d.name)
      .sort();
  } catch (err) {
    if (!isMissing(err)) throw err;
  }
  const modules = [];
  for (const folder of names) {
    const res = await loadCombatModuleFromDisk({ root, id: folder });
    const manifest = res.manifest && typeof res.manifest === 'object' ? res.manifest : null;
    const id = res.ok ? res.module.id : folder;
    modules.push({
      id,
      folder,
      name: manifest && typeof manifest.name === 'string' ? manifest.name : id,
      version: manifest && typeof manifest.version === 'string' ? manifest.version : '—',
      description: manifest && typeof manifest.description === 'string' ? manifest.description : '',
      valid: res.ok,
      active: id === active.id,
      errors: res.errors || [],
    });
  }
  return {
    active: active.id,
    configured: active.configured,
    notice: active.notice || null,
    fallbackActive: !modules.some((m) => m.id === active.id && m.valid),
    modules,
    templateDir: 'public/combat/_template',
  };
}

/** Set the active module in data/combat.json. Refuses unknown or invalid modules. */
export async function setActiveCombatModule({ root = ROOT, id } = {}) {
  if (typeof id !== 'string' || !COMBAT_ID_PATTERN.test(id)) {
    throw Object.assign(new Error(`Invalid combat module id "${String(id)}".`), { status: 400 });
  }
  if (id.startsWith('_')) {
    throw Object.assign(new Error(`"${id}" is a template folder and cannot be the active module.`), { status: 400 });
  }
  const loaded = await loadCombatModuleFromDisk({ root, id });
  if (!loaded.ok) {
    const msg = `Cannot activate "${id}": ${loaded.errors[0] || 'module is invalid.'}`;
    throw Object.assign(new Error(msg), { status: 400, errors: loaded.errors });
  }
  await writeTextAtomic(combatDataFile(root), JSON.stringify({ active: id }, null, 2) + '\n');
  return {
    active: id,
    module: {
      id: loaded.module.id,
      name: loaded.module.name,
      version: loaded.module.version,
      description: loaded.module.description || '',
    },
  };
}

function normalizeEntryName(name) {
  return String(name || '')
    .replace(/\\/g, '/')
    .replace(/^\.?\//, '')
    .replace(/\/+/g, '/');
}

function collectPackageFiles(input) {
  let entries = [];
  for (const [name, value] of Object.entries(input || {})) {
    entries.push({ name, content: typeof value === 'string' ? value : value == null ? '' : String(value) });
  }
  return entries
    .map((e) => ({ ...e, name: normalizeEntryName(e.name) }))
    .filter((e) => e.name && !e.name.startsWith('__MACOSX/') && !e.name.split('/').some((part) => part.startsWith('.')));
}

function pickRequiredFile(entries, baseName) {
  const matches = entries
    .filter((e) => e.name.split('/').pop() === baseName)
    .sort((a, b) => {
      const da = a.name.split('/').length;
      const db = b.name.split('/').length;
      return da !== db ? da - db : a.name.length - b.name.length;
    });
  return matches[0]?.content ?? null;
}

/**
 * Import a module from plain files (folder upload) or a zip Buffer. Validates
 * everything including probes before writing, so a bad module is refused with a
 * reason and never touches public/combat.
 */
export async function importCombatModule({ root = ROOT, files, zipBuffer } = {}) {
  let entries;
  try {
    if (zipBuffer) {
      const zip = readZipEntries(zipBuffer);
      entries = collectPackageFiles(Object.fromEntries(zip.entries.map((e) => [e.name, e.data.toString('utf8')])));
    } else {
      entries = collectPackageFiles(files || {});
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, error: msg, errors: [msg] };
  }
  if (!entries.length) {
    const msg = 'No files found. Select a folder or zip with manifest.json, module.js and rules.json.';
    return { ok: false, error: msg, errors: [msg] };
  }
  const manifestText = pickRequiredFile(entries, 'manifest.json');
  const moduleText = pickRequiredFile(entries, 'module.js');
  const rulesText = pickRequiredFile(entries, 'rules.json');
  const missing = [];
  if (manifestText == null) missing.push('manifest.json');
  if (moduleText == null) missing.push('module.js');
  if (rulesText == null) missing.push('rules.json');
  if (missing.length) {
    const msg = `The import is missing ${missing.join(', ')}. A combat module needs manifest.json, module.js and rules.json.`;
    return { ok: false, error: msg, errors: [msg] };
  }
  for (const [label, text] of [['manifest.json', manifestText], ['module.js', moduleText], ['rules.json', rulesText]]) {
    if (Buffer.byteLength(text, 'utf8') > MAX_FILE_BYTES) {
      const msg = `${label} is too large (limit 512 KB).`;
      return { ok: false, error: msg, errors: [msg] };
    }
  }
  const manifestParsed = parseJsonText(manifestText, 'manifest.json');
  const rulesParsed = parseJsonText(rulesText, 'rules.json');
  const errors = [];
  if (manifestParsed.error) errors.push(manifestParsed.error);
  if (rulesParsed.error) errors.push(rulesParsed.error);
  if (errors.length) return { ok: false, error: errors[0], errors };

  const id = manifestParsed.value && typeof manifestParsed.value.id === 'string' ? manifestParsed.value.id : '';
  if (id && COMBAT_ID_PATTERN.test(id)) {
    const targetDir = path.join(combatRoot(root), id);
    if (fs.existsSync(targetDir)) {
      const msg = `A combat module with id "${id}" already exists. Change the id in manifest.json or remove the old folder first.`;
      return { ok: false, error: msg, errors: [msg] };
    }
  }

  const sourceErrors = checkCombatSource(moduleText).map((e) => `module.js: ${e.replace(/^module\.js (must not use|must be)/, '$1')}`);
  if (sourceErrors.length) return { ok: false, error: sourceErrors[0], errors: sourceErrors };
  let ns = null;
  try {
    const dataUrl = `data:text/javascript;base64,${Buffer.from(moduleText, 'utf8').toString('base64')}`;
    ns = await import(dataUrl);
  } catch (err) {
    errors.push(`module.js could not be loaded: ${err instanceof Error ? err.message : String(err)}`);
  }
  if (ns) {
    const result = validateCombatPackage(manifestParsed.value, rulesParsed.value, ns, { source: id });
    errors.push(...sourceErrors, ...result.errors);
  } else {
    errors.push(...sourceErrors);
  }
  const unique = [...new Set(errors)];
  if (unique.length) return { ok: false, error: unique[0], errors: unique };

  const validId = manifestParsed.value.id;
  const targetDir = path.join(combatRoot(root), validId);
  const tmpDir = path.join(combatRoot(root), `.import-${process.pid}-${Date.now()}`);
  try {
    await fsp.mkdir(tmpDir, { recursive: true });
    await fsp.writeFile(path.join(tmpDir, 'manifest.json'), JSON.stringify(manifestParsed.value, null, 2) + '\n', 'utf8');
    await fsp.writeFile(path.join(tmpDir, 'rules.json'), JSON.stringify(rulesParsed.value, null, 2) + '\n', 'utf8');
    await fsp.writeFile(path.join(tmpDir, 'module.js'), moduleText.endsWith('\n') ? moduleText : moduleText + '\n', 'utf8');
    await fsp.rename(tmpDir, targetDir);
  } catch (err) {
    try {
      await fsp.rm(tmpDir, { recursive: true, force: true });
    } catch {
      /* ignore */
    }
    const msg = err && err.code === 'EEXIST' ? `A combat module with id "${validId}" already exists.` : `Could not save the module: ${err instanceof Error ? err.message : String(err)}`;
    return { ok: false, error: msg, errors: [msg] };
  }
  const loaded = await loadCombatModuleFromDisk({ root, id: validId });
  return {
    ok: loaded.ok,
    id: validId,
    module: loaded.ok
      ? { id: loaded.module.id, name: loaded.module.name, version: loaded.module.version, description: loaded.module.description || '' }
      : null,
    errors: loaded.errors,
    error: loaded.ok ? undefined : loaded.errors[0],
  };
}
