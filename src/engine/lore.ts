/** Lore / world-wiki helpers: links, backlinks and search. No DOM dependencies. */
import type { Dialogues, LoreEntry } from './types';
import { tokenizeRichText } from './dialogue';

export const LORE_CATEGORIES = ['Places', 'Factions', 'Elements & Gods', 'History', 'Items', 'Magic'] as const;

/** Return the unique lore ids linked from rich text as [[label|lore_id]] or [[lore_id]]. */
export function extractLoreLinks(text: string | undefined | null): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const token of tokenizeRichText(String(text))) {
    if (token.type === 'lore' && !out.includes(token.id)) out.push(token.id);
  }
  return out;
}

export function findLoreEntry(entries: LoreEntry[], id: string): LoreEntry | undefined {
  return entries.find((e) => e.id === id);
}

/** Entries whose body or summary links to targetId. */
export function loreBacklinks(entries: LoreEntry[], targetId: string): LoreEntry[] {
  return entries.filter((e) => e.id !== targetId && [...extractLoreLinks(e.body), ...extractLoreLinks(e.summary)].includes(targetId));
}

/** Dialogue nodes that link to targetId in a page or choice label. */
export function dialogueLoreBacklinks(dialogues: Dialogues, targetId: string): string[] {
  const out: string[] = [];
  for (const [id, node] of Object.entries(dialogues || {})) {
    const texts = [...(node.pages || []), ...((node.choices || []).map((c) => c.text || ''))];
    if (texts.some((t) => extractLoreLinks(t).includes(targetId))) out.push(id);
  }
  return out.sort();
}

/** Broken [[label|lore_id]] targets across entries and optional dialogue nodes. */
export function findBrokenLoreLinks(entries: LoreEntry[], dialogues?: Dialogues): { source: string; target: string }[] {
  const ids = new Set(entries.map((e) => e.id));
  const broken: { source: string; target: string }[] = [];
  for (const e of entries) {
    for (const target of [...extractLoreLinks(e.body), ...extractLoreLinks(e.summary)]) {
      if (!ids.has(target)) broken.push({ source: e.id, target });
    }
  }
  if (dialogues) {
    for (const [id, node] of Object.entries(dialogues)) {
      const texts = [...(node.pages || []), ...((node.choices || []).map((c) => c.text || ''))];
      for (const target of texts.flatMap((t) => extractLoreLinks(t))) {
        if (!ids.has(target)) broken.push({ source: `dialogue:${id}`, target });
      }
    }
  }
  return broken;
}

/** Case-insensitive search across id, title, category, tags, summary and body. */
export function searchLore(entries: LoreEntry[], query: string, category?: string): LoreEntry[] {
  const q = (query || '').trim().toLowerCase();
  return entries.filter((e) => {
    if (category && category !== 'All' && e.category !== category) return false;
    if (!q) return true;
    return [e.id, e.title, e.category, e.summary || '', e.body || '', ...(e.tags || [])]
      .join(' ')
      .toLowerCase()
      .includes(q);
  });
}

/** All unique tags in use, sorted. */
export function collectLoreTags(entries: LoreEntry[]): string[] {
  const tags = new Set<string>();
  for (const e of entries) for (const t of e.tags || []) if (t) tags.add(t);
  return [...tags].sort();
}
