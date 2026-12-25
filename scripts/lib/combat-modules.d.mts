export const ROOT: string;
export const COMBAT_SUBDIR: string;
export function readActiveCombatId(opts?: { root?: string }): Promise<{ id: string; configured: boolean; notice: string | null }>;
export function loadCombatModuleFromDisk(opts: { root?: string; id: string }): Promise<any>;
export function resolveActiveCombatModule(opts?: { root?: string }): Promise<any>;
export function listCombatModules(opts?: { root?: string }): Promise<any>;
export function setActiveCombatModule(opts: { root?: string; id: string }): Promise<any>;
export function importCombatModule(opts: { root?: string; files?: Record<string, string>; zipBuffer?: Buffer }): Promise<any>;
