/**
 * Online server combat runtime: loads the active module from the same shared
 * folder as the game (public/combat/<id>/, active id from data/combat.json) and
 * installs it into the engine registry used by src/engine/duel.ts.
 *
 * A missing/invalid active module falls back to "sun" with a notice so a bad
 * module never stops the delve server.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
// @ts-ignore - plain JS helper shared with server.mjs and the tests.
import { resolveActiveCombatModule } from '../../scripts/lib/combat-modules.mjs';
import { setActiveCombat } from '../../src/engine/combat.ts';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

export interface ServerCombatInfo {
  id: string;
  name: string;
  version: string;
  requestedId: string;
  fallback: boolean;
  notice: string | null;
  ok: boolean;
}

let info: ServerCombatInfo = { id: 'sun', name: 'Sun', version: '', requestedId: 'sun', fallback: false, notice: null, ok: false };

export async function reloadServerCombat(): Promise<ServerCombatInfo> {
  const res = await resolveActiveCombatModule({ root: ROOT });
  if (res.ok && res.module) {
    setActiveCombat(res.module, `public/combat/${res.activeId}`, res.notice);
    info = {
      id: res.module.id,
      name: res.module.name,
      version: res.module.version,
      requestedId: res.requestedId,
      fallback: Boolean(res.fallback),
      notice: res.notice || null,
      ok: true,
    };
  } else {
    info = {
      id: res.activeId || 'sun',
      name: res.activeId || 'sun',
      version: '',
      requestedId: res.requestedId,
      fallback: Boolean(res.fallback),
      notice: res.notice || 'No combat module could be loaded.',
      ok: false,
    };
    console.error('[combat]', info.notice);
  }
  return info;
}

/** Load the active module once at server start (top-level await). */
await reloadServerCombat();

export function getServerCombatInfo(): ServerCombatInfo {
  return info;
}
