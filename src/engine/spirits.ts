/** Aetherlings: collectible elemental spirits with Set, Standby, Summon and Recovery states. */
import type { GameDb, GameState, SpiritState, SummonDef } from './types';
import { syncMemberStats, syncPartyStats, getSetSpiritCounts } from './stats';
import { combatSpiritsEnabled } from './combat';

export const DEFAULT_RECOVERY_TURNS = 3;

export function getSpiritDef(db: GameDb, spiritId: string) {
  return db.spirits.find((s) => s.id === spiritId);
}

/** Give a spirit to the party and bind it to a default owner (first party member with the fewest set spirits). */
export function collectSpirit(db: GameDb, state: GameState, spiritId: string, owner?: string): SpiritState | null {
  const def = getSpiritDef(db, spiritId);
  if (!def) return null;
  if (state.spirits[spiritId]) return state.spirits[spiritId];
  let chosen = owner && state.party.some((m) => m.id === owner) ? owner : null;
  if (!chosen) {
    let best = Number.POSITIVE_INFINITY;
    for (const m of state.party) {
      const setCount = Object.values(state.spirits).filter((s) => s.owner === m.id && s.mode === 'set').length;
      if (setCount < best) {
        best = setCount;
        chosen = m.id;
      }
    }
    chosen = chosen || state.party[0]?.id || null;
  }
  state.spirits[spiritId] = { owner: chosen, mode: 'set' };
  const member = state.party.find((m) => m.id === chosen);
  if (member) syncMemberStats(db, state, member);
  return state.spirits[spiritId];
}

export function setSpiritOwner(db: GameDb, state: GameState, spiritId: string, owner: string): boolean {
  const sp = state.spirits[spiritId];
  const def = getSpiritDef(db, spiritId);
  if (!sp || !def) return false;
  if (!state.party.some((m) => m.id === owner)) return false;
  if (sp.owner === owner) return true;
  const oldOwner = sp.owner;
  sp.owner = owner;
  // Binding to a new owner resets it to Set so passive bonuses and class counts move cleanly.
  sp.mode = 'set';
  sp.recoveryTurns = undefined;
  const touched = new Set<string>([owner, ...(oldOwner ? [oldOwner] : [])]);
  for (const id of touched) {
    const member = state.party.find((m) => m.id === id);
    if (member) syncMemberStats(db, state, member);
  }
  return true;
}

/** Change Set <-> Standby on the field or in battle. Recovery cannot be changed by hand. */
export function setSpiritMode(db: GameDb, state: GameState, spiritId: string, mode: 'set' | 'standby'): boolean {
  const sp = state.spirits[spiritId];
  if (!sp) return false;
  if (sp.mode === 'recovery') return false;
  if (sp.mode === mode) return true;
  sp.mode = mode;
  const member = state.party.find((m) => m.id === sp.owner);
  if (member) syncMemberStats(db, state, member);
  return true;
}

export function getStandbyCount(db: GameDb, state: GameState, element: string): number {
  let count = 0;
  for (const [id, sp] of Object.entries(state.spirits)) {
    if (sp.mode !== 'standby') continue;
    if (getSpiritDef(db, id)?.element === element) count++;
  }
  return count;
}

export function getStandbySpirits(db: GameDb, state: GameState, element: string): string[] {
  const out: string[] = [];
  for (const [id, sp] of Object.entries(state.spirits)) {
    if (sp.mode !== 'standby') continue;
    if (getSpiritDef(db, id)?.element === element) out.push(id);
  }
  return out;
}

export interface SummonAvailability extends SummonDef {
  standby: number;
  available: boolean;
}

export function getSummonAvailability(db: GameDb, state: GameState): SummonAvailability[] {
  const enabled = combatSpiritsEnabled();
  return db.summons.map((s) => {
    const standby = enabled ? getStandbyCount(db, state, s.element) : 0;
    return { ...s, standby, available: enabled && standby >= s.cost };
  });
}

/**
 * Consume Standby spirits of the summon's element and put them on Recovery.
 * Returns the spirit ids that were consumed, or null if there were not enough.
 */
export function consumeSpiritsForSummon(db: GameDb, state: GameState, summon: SummonDef): string[] | null {
  const candidates = getStandbySpirits(db, state, summon.element);
  if (candidates.length < summon.cost) return null;
  const consumed = candidates.slice(0, summon.cost);
  const recoveryTurns = summon.recoveryTurns ?? DEFAULT_RECOVERY_TURNS;
  for (const id of consumed) {
    const sp = state.spirits[id];
    sp.mode = 'recovery';
    sp.recoveryTurns = recoveryTurns;
  }
  syncPartyStats(db, state);
  return consumed;
}

/**
 * Tick recovery at the end of a battle round. Spirits whose timer reaches zero
 * return to Set (and restore their owner's class and passive bonus).
 */
export function tickSpiritRecovery(db: GameDb, state: GameState): { spiritId: string; name: string; owner: string | null }[] {
  const recovered: { spiritId: string; name: string; owner: string | null }[] = [];
  for (const [id, sp] of Object.entries(state.spirits)) {
    if (sp.mode !== 'recovery') continue;
    sp.recoveryTurns = (sp.recoveryTurns ?? 1) - 1;
    if (sp.recoveryTurns <= 0) {
      sp.mode = 'set';
      sp.recoveryTurns = undefined;
      recovered.push({ spiritId: id, name: getSpiritDef(db, id)?.name || id, owner: sp.owner });
    }
  }
  if (recovered.length) syncPartyStats(db, state);
  return recovered;
}

/** After a battle (victory or flee), all recovering spirits return to Set. */
export function settleSpiritsAfterBattle(db: GameDb, state: GameState): void {
  let changed = false;
  for (const sp of Object.values(state.spirits)) {
    if (sp.mode === 'recovery') {
      sp.mode = 'set';
      sp.recoveryTurns = undefined;
      changed = true;
    }
  }
  if (changed) syncPartyStats(db, state);
}

export function describeClassCounts(db: GameDb, state: GameState, charId: string): string {
  const counts = getSetSpiritCounts(db, state, charId);
  const parts = Object.entries(counts).filter(([, n]) => n > 0).map(([el, n]) => `${n} ${el}`);
  return parts.length ? parts.join(', ') : 'no spirits';
}
