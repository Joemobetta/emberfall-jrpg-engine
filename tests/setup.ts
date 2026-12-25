import { beforeAll } from 'vitest';
// @ts-ignore - plain JS helper shared with the server.
import { loadCombatModuleFromDisk } from '../scripts/lib/combat-modules.mjs';
import { setActiveCombat } from '../src/engine/combat';

// Every unit test starts with the real sun module loaded from public/combat/sun/.
beforeAll(async () => {
  const res = await loadCombatModuleFromDisk({ id: 'sun' });
  if (!res.ok) throw new Error(`Could not load sun combat module: ${(res.errors || []).join('; ')}`);
  setActiveCombat(res.module);
});
