/** Shared UI helpers for editor pages. */
import type { EditorStore, SaveResponse } from './store';

export interface EditorContext {
  store: EditorStore;
  save(name: string): Promise<SaveResponse>;
  toast(message: string, kind?: 'ok' | 'error' | 'info'): void;
  navigate(route: string): void;
  assetRefreshed(): Promise<void>;
}

export const STAT_KEYS = ['maxHp', 'maxPp', 'atk', 'def', 'spd', 'luck'] as const;
export type StatKey = (typeof STAT_KEYS)[number];
export const STAT_LABELS: Record<StatKey, string> = {
  maxHp: 'Max HP',
  maxPp: 'Max PP',
  atk: 'ATK',
  def: 'DEF',
  spd: 'SPD',
  luck: 'LUCK',
};
export const STAT_SHORT: Record<StatKey, string> = {
  maxHp: 'HP',
  maxPp: 'PP',
  atk: 'ATK',
  def: 'DEF',
  spd: 'SPD',
  luck: 'LUCK',
};
export const LORE_CATEGORIES = ['Places', 'Factions', 'Elements & Gods', 'History', 'Items', 'Magic'];

export function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function qs<T extends Element = HTMLElement>(root: ParentNode, sel: string): T | null {
  return root.querySelector(sel) as T | null;
}

export function qsa<T extends Element = HTMLElement>(root: ParentNode, sel: string): T[] {
  return [...root.querySelectorAll(sel)] as T[];
}

export function slugify(value: string, fallback = 'item'): string {
  const out = String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, '_')
    .replace(/[^a-z0-9_-]/g, '')
    .replace(/^[-_]+/, '');
  return out || fallback;
}

export function uniqueId(prefix: string, existing: Iterable<string>): string {
  const set = new Set(existing);
  let n = 1;
  let id = `${prefix}_${n}`;
  while (set.has(id)) {
    n += 1;
    id = `${prefix}_${n}`;
  }
  return id;
}

export function options(values: { value: string; label: string }[], selected: string | null | undefined, placeholder?: string): string {
  const list = placeholder !== undefined ? [{ value: '', label: placeholder }, ...values] : values;
  return list.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(selected ?? '') ? 'selected' : ''}>${esc(o.label)}</option>`).join('');
}

export function stringOptions(values: string[], selected: string | null | undefined, placeholder?: string): string {
  return options(values.map((v) => ({ value: v, label: v })), selected, placeholder);
}

export function field(label: string, control: string, hint?: string, cls = ''): string {
  return `<label class="field ${cls}"><span class="field-label">${esc(label)}</span>${control}${hint ? `<span class="field-hint">${esc(hint)}</span>` : ''}</label>`;
}

export function parseCommaList(value: string): string[] {
  return String(value || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

export function fmtBytes(n: number): string {
  if (!Number.isFinite(n)) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

/** Inline sprite-sheet frame style (pixel art, no smoothing). */
export function frameStyle(asset: any, url: string, col = 0, row = 0, width = 64, height = 80): string {
  if (!asset) return '';
  const cols = Math.max(1, Number(asset.columns) || 1);
  const rows = Math.max(1, Number(asset.rows) || 1);
  const c = Math.max(0, Math.min(cols - 1, col));
  const r = Math.max(0, Math.min(rows - 1, row));
  const posX = cols > 1 ? (c / (cols - 1)) * 100 : 0;
  const posY = rows > 1 ? (r / (rows - 1)) * 100 : 0;
  const ratio = (asset.frameWidth || 32) / (asset.frameHeight || 48);
  let w = width;
  let h = height;
  if (w / h > ratio) w = h * ratio;
  else h = w / ratio;
  return `width:${Math.round(w)}px;height:${Math.round(h)}px;background-image:url('${esc(url)}');background-size:${cols * 100}% ${rows * 100}%;background-position:${posX}% ${posY}%;`;
}

export function portraitPreview(store: EditorStore, key: string | undefined | null, size = 96): string {
  const asset = store.asset('portrait', key);
  if (!asset) {
    return `<div class="portrait-preview empty" style="width:${size}px;height:${size}px">No portrait</div>`;
  }
  return `<img class="portrait-preview" data-testid="portrait-preview" style="width:${size}px;height:${size}px" src="${esc(store.assetUrl(asset.path))}" alt="${esc(key)} portrait">`;
}

export function spritePreview(store: EditorStore, key: string | undefined | null, width = 64, height = 80, dirRow = 0): string {
  const asset = store.asset('sprite', key);
  if (!asset) {
    return `<div class="sprite-preview-box" data-testid="sprite-preview" style="width:${width + 24}px;height:${height + 24}px"><span class="dim small">No sprite</span></div>`;
  }
  const url = store.assetUrl(asset.path);
  return `<div class="sprite-preview-box" data-testid="sprite-preview"><div class="sprite-frame" style="${frameStyle(asset, url, 0, dirRow, width, height)}"></div></div>`;
}

export function sidePortraitThumb(store: EditorStore, key: string | undefined | null, label: string): string {
  const asset = store.asset('portrait', key);
  if (asset) {
    return `<span class="side-thumb"><img src="${esc(store.assetUrl(asset.path))}" alt=""></span>`;
  }
  const sprite = store.asset('sprite', key);
  if (sprite) {
    return `<span class="side-thumb"><span class="sprite-frame" style="${frameStyle(sprite, store.assetUrl(sprite.path), 0, 0, 34, 34)}"></span></span>`;
  }
  return `<span class="side-thumb">${esc(String(label || '?').slice(0, 1).toUpperCase())}</span>`;
}

export function elementChip(store: EditorStore, elementId: string): string {
  const el = store.project.elements?.find((e: any) => e.id === elementId);
  const color = el?.color || '#b9a8e8';
  return `<span class="chip"><span class="el-dot" style="background:${esc(color)}"></span>${esc(el?.name || elementId)}</span>`;
}

/** Render validation + save feedback into a notice element. Returns true when no errors for this file. */
export function showSaveNotice(el: HTMLElement | null, res: SaveResponse, dataFile: string, extraMessage?: string): boolean {
  if (!el) return true;
  const issues = res.validation?.errors || [];
  const errors = issues.filter((i) => i.severity === 'error');
  const warnings = issues.filter((i) => i.severity === 'warning');
  const listHtml = (items: typeof issues) =>
    `<div class="issue-list">${items
      .map(
        (i) =>
          `<div class="issue"><span class="badge ${i.severity === 'error' ? 'badge-red' : 'badge-gold'}">${esc(i.severity)}</span>${i.field ? `<code>${esc(i.field)}</code>` : ''}<span>${esc(i.message)}</span></div>`,
      )
      .join('')}</div>`;
  if (errors.length) {
    el.innerHTML = `<div class="notice notice-error"><strong>Saved data/${esc(dataFile)}, but validation found ${errors.length} error${errors.length === 1 ? '' : 's'}.</strong>${listHtml(errors)}${warnings.length ? listHtml(warnings) : ''}</div>`;
    return false;
  }
  el.innerHTML = `<div class="notice notice-ok"><strong>Saved data/${esc(dataFile)}${extraMessage ? ` · ${esc(extraMessage)}` : ''}.</strong>Validation passed${warnings.length ? ` with ${warnings.length} warning${warnings.length === 1 ? '' : 's'}` : ''}.${warnings.length ? listHtml(warnings) : ''}</div>`;
  return true;
}

export function noticeHtml(kind: 'ok' | 'error' | 'warn' | 'info', title: string, body = ''): string {
  return `<div class="notice notice-${kind}"><strong>${esc(title)}</strong>${body}</div>`;
}

export function issueListHtml(items: { severity?: string; file?: string; field?: string; message: string }[]): string {
  return `<div class="issue-list">${items
    .map(
      (i) =>
        `<div class="issue">${i.severity ? `<span class="badge ${i.severity === 'error' ? 'badge-red' : 'badge-gold'}">${esc(i.severity)}</span>` : ''}${i.file ? `<code>${esc(i.file)}</code>` : ''}${i.field ? `<code>${esc(i.field)}</code>` : ''}<span>${esc(i.message)}</span></div>`,
    )
    .join('')}</div>`;
}

export function debounce<A extends any[]>(fn: (...args: A) => void, ms = 160): (...args: A) => void {
  let timer: number | undefined;
  return (...args: A) => {
    if (timer !== undefined) window.clearTimeout(timer);
    timer = window.setTimeout(() => fn(...args), ms);
  };
}

/** Client-side lore link parser matching the engine's tokenizer. */
export function extractLoreLinks(text: string | undefined | null): string[] {
  if (!text) return [];
  const out: string[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(String(text)))) {
    const inner = m[1];
    const bar = inner.indexOf('|');
    const target = (bar >= 0 ? inner.slice(bar + 1) : inner).trim().toLowerCase().replace(/\s+/g, '_');
    if (target && !out.includes(target)) out.push(target);
  }
  return out;
}
