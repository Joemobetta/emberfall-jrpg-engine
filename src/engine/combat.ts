/**
 * Active combat module registry for the browser game (and unit tests).
 *
 * The engine never contains rule math: it reads the active module from here.
 * Boot calls initCombat(): fetch data/combat.json, dynamic-import the module at
 * runtime from /combat/<id>/module.js, validate it against shared/combat.ts and
 * fall back to "sun" with a clear notice if the active module is missing/bad.
 */
import {
  COMBAT_FALLBACK_ID,
  COMBAT_ID_PATTERN,
  checkCombatSource,
  unwrapCombatExport,
  validateCombatPackage,
  type CombatModule,
  type CombatRules,
} from '../../shared/combat';

let activeModule: CombatModule | null = null;
let activeNotice: string | null = null;
let activeSource = '';
let initPromise: Promise<{ module: CombatModule | null; notice: string | null }> | null = null;

/** Install the active module directly (boot loader, server-side tests, unit setup). */
export function setActiveCombat(module: CombatModule | null, source = '', notice: string | null = null): void {
  activeModule = module;
  activeSource = source;
  activeNotice = notice;
}

export function getActiveCombat(): CombatModule {
  if (!activeModule) throw new Error('No combat module is loaded. Call initCombat() at boot or setActiveCombat() in tests.');
  return activeModule;
}

export function getActiveCombatNotice(): string | null {
  return activeNotice;
}

export function getActiveCombatSource(): string {
  return activeSource;
}

export function activeCombatRules(): CombatRules {
  return getActiveCombat().rules;
}

export function combatSpiritsEnabled(): boolean {
  return Boolean(getActiveCombat().rules.spirit?.enabled);
}

async function fetchText(url: string): Promise<string> {
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`${url} returned ${res.status}`);
  return res.text();
}

async function fetchJson(url: string): Promise<any> {
  const text = await fetchText(url);
  return JSON.parse(text);
}

async function loadClientModule(id: string): Promise<{ ok: true; module: CombatModule } | { ok: false; errors: string[] }> {
  if (!COMBAT_ID_PATTERN.test(id)) return { ok: false, errors: [`Invalid combat module id "${id}".`] };
  const base = `/combat/${encodeURIComponent(id)}`;
  try {
    const [manifestText, rulesText, source] = await Promise.all([
      fetchText(`${base}/manifest.json`),
      fetchText(`${base}/rules.json`),
      fetchText(`${base}/module.js`),
    ]);
    let manifest: unknown;
    let rules: unknown;
    try {
      manifest = JSON.parse(manifestText);
    } catch {
      return { ok: false, errors: [`manifest.json is not valid JSON.`] };
    }
    try {
      rules = JSON.parse(rulesText);
    } catch {
      return { ok: false, errors: [`rules.json is not valid JSON.`] };
    }
    const sourceErrors = checkCombatSource(source);
    if (sourceErrors.length) return { ok: false, errors: sourceErrors };
    const url = `${base}/module.js?v=${Date.now()}`;
    const ns = await import(/* @vite-ignore */ url);
    const result = validateCombatPackage(manifest, rules, ns, { source: base });
    if (!result.ok || !result.module) return { ok: false, errors: result.errors };
    return { ok: true, module: result.module };
  } catch (err) {
    return { ok: false, errors: [err instanceof Error ? err.message : String(err)] };
  }
}

/** Fetch data/combat.json, load + validate the active module and fall back to sun with a notice. */
export async function initCombat(): Promise<{ module: CombatModule | null; notice: string | null }> {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    let requestedId: string = COMBAT_FALLBACK_ID;
    let configNotice: string | null = null;
    try {
      const data = await fetchJson('/api/data/combat');
      const active = data && typeof data.active === 'string' ? data.active.trim() : '';
      if (active && COMBAT_ID_PATTERN.test(active)) requestedId = active;
      else configNotice = `data/combat.json has no valid active module id. Using "${COMBAT_FALLBACK_ID}" instead.`;
    } catch {
      configNotice = `Could not read data/combat.json. Using "${COMBAT_FALLBACK_ID}" instead.`;
    }
    const wanted = await loadClientModule(requestedId);
    if (wanted.ok) {
      const notice = configNotice;
      setActiveCombat(wanted.module, `/combat/${requestedId}`, notice);
      if (notice) console.warn('[combat]', notice);
      return { module: wanted.module, notice };
    }
    if (requestedId !== COMBAT_FALLBACK_ID) {
      const fallback = await loadClientModule(COMBAT_FALLBACK_ID);
      const reason = wanted.errors[0] || 'unknown error';
      const notice = `Combat module "${requestedId}" is missing or invalid (${reason}). Using "${COMBAT_FALLBACK_ID}" instead.`;
      if (fallback.ok) {
        setActiveCombat(fallback.module, `/combat/${COMBAT_FALLBACK_ID}`, notice);
        console.warn('[combat]', notice);
        return { module: fallback.module, notice };
      }
      const both = `${notice} The fallback "${COMBAT_FALLBACK_ID}" also failed (${fallback.errors[0] || 'unknown error'}).`;
      setActiveCombat(null, '', both);
      console.error('[combat]', both);
      return { module: null, notice: both };
    }
    const notice = `Combat module "${COMBAT_FALLBACK_ID}" is missing or invalid (${wanted.errors[0] || 'unknown error'}).`;
    setActiveCombat(null, '', notice);
    console.error('[combat]', notice);
    return { module: null, notice };
  })();
  return initPromise;
}

/** Test helper: reset the loader cache between tests. */
export function resetCombatLoaderForTests(): void {
  initPromise = null;
}
