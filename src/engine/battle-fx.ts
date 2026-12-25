/**
 * Battle effect layer planning (pure, unit-testable).
 *
 * Turn a resolved BattleEvent into visible, code-drawn effects: hit sparks, heal sparkles,
 * buff/spirit/summon/guard auras, floating damage/heal numbers and target shake/flash.
 * The renderer draws these specs; adding a new kind only needs a builder case and a draw case.
 */
import type { BattleEvent } from './battle';

export type BattleFxKind = 'hit' | 'heal' | 'item' | 'buff' | 'spirit' | 'summon' | 'defend' | 'ko';
export type BattleFxSide = 'party' | 'enemy';

export interface BattleFxSpec {
  id: string;
  kind: BattleFxKind;
  targetId: string;
  targetSide: BattleFxSide;
  /** Element key (ember, tide, moss, gale, ...) or a style key (heal, steel, neutral). */
  element: string;
  label: string;
  amount?: number;
  start: number;
  duration: number;
}

export interface BattleFxContext {
  time: number;
  partyIds: string[];
  enemyIds: string[];
  nextId: () => string;
}

/** Palette hex used for each element/effect colour (all are in data/palette.json). */
export const FX_ELEMENT_COLORS: Record<string, string> = {
  ember: '#e08a5a',
  tide: '#3fb8af',
  moss: '#7fbf4d',
  gale: '#8fa3d9',
  heal: '#7fbf4d',
  spirit: '#c7d3f2',
  summon: '#ffe08a',
  steel: '#8fa3d9',
  neutral: '#ffe08a',
};

export function fxColorFor(element: string | undefined): string {
  return FX_ELEMENT_COLORS[String(element || 'neutral').toLowerCase()] || FX_ELEMENT_COLORS.neutral;
}

function sideOf(id: string | undefined, ctx: BattleFxContext): BattleFxSide | null {
  if (!id) return null;
  if (ctx.enemyIds.includes(id)) return 'enemy';
  if (ctx.partyIds.includes(id)) return 'party';
  return null;
}

/**
 * Build the visible effect(s) for one resolved event. Event metadata (actorId, actorSide,
 * actionKind, element) is tagged by resolveRound in src/engine/battle.ts.
 */
export function effectsForEvent(ev: BattleEvent, ctx: BattleFxContext): BattleFxSpec[] {
  const out: BattleFxSpec[] = [];
  const add = (
    kind: BattleFxKind,
    targetId: string,
    targetSide: BattleFxSide,
    label: string,
    element: string | undefined,
    duration: number,
    amount?: number,
  ) => {
    out.push({
      id: ctx.nextId(),
      kind,
      targetId,
      targetSide,
      element: element || 'neutral',
      label,
      amount,
      start: ctx.time,
      duration,
    });
  };
  const text = ev.text || '';

  if (ev.type === 'damage') {
    const side = sideOf(ev.target, ctx);
    if (!side || !ev.target) return out;
    if (typeof ev.amount === 'number' && ev.amount > 0) {
      add('hit', ev.target, side, `-${Math.round(ev.amount)}`, ev.element, 780, ev.amount);
    } else if (ev.amount === undefined) {
      add('ko', ev.target, side, 'Down', ev.element, 560);
    }
    return out;
  }

  if (ev.type === 'heal' || ev.type === 'item') {
    const target = ev.target && sideOf(ev.target, ctx) ? ev.target : ev.actorId && sideOf(ev.actorId, ctx) ? ev.actorId : null;
    if (!target) return out;
    const side = sideOf(target, ctx) as BattleFxSide;
    const restores = /recovers (\d+) (HP|PP)/i.exec(text);
    const amount =
      typeof ev.amount === 'number' && ev.amount > 0 ? Math.round(ev.amount) : restores ? Number(restores[1]) : undefined;
    const isItem = ev.actionKind === 'item' || ev.type === 'item';
    let label: string;
    if (/revived/i.test(text)) label = 'Revived';
    else if (restores) label = isItem ? `+${restores[1]} ${restores[2].toUpperCase()}` : restores[2].toUpperCase() === 'HP' ? `+${restores[1]}` : `+${restores[1]} PP`;
    else if (amount != null) label = `+${amount}`;
    else label = isItem ? 'Item' : 'Heal';
    add(isItem ? 'item' : 'heal', target, side, label, isItem ? 'heal' : ev.element || 'heal', 900, amount);
    return out;
  }

  if (ev.type === 'buff') {
    const target = ev.target && sideOf(ev.target, ctx) ? ev.target : ev.actorId && sideOf(ev.actorId, ctx) ? ev.actorId : null;
    if (!target) return out;
    const stat = /\b(ATK|DEF|SPD)\b/i.exec(text);
    add('buff', target, sideOf(target, ctx) as BattleFxSide, stat ? `${stat[1].toUpperCase()}↑` : 'Boost', ev.element, 900);
    return out;
  }

  if (ev.type === 'spirit') {
    // Spirit toggles and recovery messages target the acting party member (self).
    if (ev.actorSide !== 'party' || !ev.actorId || sideOf(ev.actorId, ctx) !== 'party') return out;
    const label = /Standby/i.test(text) ? 'Standby' : /(back to Set|returns to Set)/i.test(text) ? 'Set' : 'Spirit';
    add('spirit', ev.actorId, 'party', label, ev.element || 'spirit', 900);
    return out;
  }

  if (ev.type === 'summon') {
    if (ev.actorSide !== 'party' || !ev.actorId || sideOf(ev.actorId, ctx) !== 'party') return out;
    const name = /summons (.+?)!/i.exec(text)?.[1] || 'Summon';
    add('summon', ev.actorId, 'party', name, ev.element || 'summon', 980);
    return out;
  }

  if (ev.type === 'defend' && ev.actorId && sideOf(ev.actorId, ctx) === 'party') {
    add('defend', ev.actorId, 'party', 'Guard', ev.element || 'steel', 760);
    return out;
  }

  return out;
}

/** Build effects for a whole round of events, in order. */
export function effectsForEvents(events: BattleEvent[], ctx: BattleFxContext): BattleFxSpec[] {
  return events.flatMap((ev) => effectsForEvent(ev, ctx));
}
