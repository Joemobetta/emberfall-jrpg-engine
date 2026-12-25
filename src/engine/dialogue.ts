/** Dialogue text helpers: {placeholders} and [[Lore term|lore_id]] markup for the lore wiki. */
import type { GameDb, GameState } from './types';

export type TextToken = { type: 'text'; text: string } | { type: 'lore'; label: string; id: string };

export function tokenizeRichText(input: string): TextToken[] {
  const tokens: TextToken[] = [];
  const re = /\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(input))) {
    if (m.index > last) tokens.push({ type: 'text', text: input.slice(last, m.index) });
    const label = m[1].trim();
    const id = (m[2] || label).trim().toLowerCase().replace(/\s+/g, '_');
    tokens.push({ type: 'lore', label, id });
    last = re.lastIndex;
  }
  if (last < input.length) tokens.push({ type: 'text', text: input.slice(last) });
  return tokens;
}

/** Replace dynamic placeholders like {leader}, {gold} while keeping [[label|lore_id]] tokens clickable. */
export function formatDialogueTokens(text: string, db?: GameDb, state?: GameState): TextToken[] {
  let out = text || '';
  if (state) {
    const leaderId = state.party[0]?.id;
    const leaderName = leaderId ? db?.characters.find((c) => c.id === leaderId)?.name || leaderId : 'Traveler';
    out = out.replace(/\{leader\}/g, leaderName).replace(/\{gold\}/g, String(state.gold));
  }
  return tokenizeRichText(out);
}

/** Replace dynamic placeholders like {leader}, {gold} and turn lore markup into plain labels. */
export function formatDialogueText(text: string, db?: GameDb, state?: GameState): string {
  return formatDialogueTokens(text, db, state).map((t) => (t.type === 'text' ? t.text : t.label)).join('');
}

export function hasLoreLinks(text: string): boolean {
  return tokenizeRichText(text).some((t) => t.type === 'lore');
}
