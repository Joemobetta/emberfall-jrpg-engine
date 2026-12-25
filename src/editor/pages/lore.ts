/** Lore page: world wiki entry editor with rich text, [[label|lore_id]] links, backlinks and search. */
import {
  esc, qs, qsa, options, field, showSaveNotice, parseCommaList, extractLoreLinks, uniqueId,
  LORE_CATEGORIES, type EditorContext,
} from '../ui';

let selectedId: string | null = null;
let searchQuery = '';
let categoryFilter = 'All';
let tagFilter = 'All';

function defaultEntry(ctx: EditorContext): any {
  const data = ctx.store.data;
  const id = uniqueId('new_entry', data.lore.map((e: any) => e.id));
  return { id, title: 'New Entry', category: 'Places', summary: '', tags: [], body: '', related: [] };
}

function entryBacklinks(ctx: EditorContext, id: string): any[] {
  return ctx.store.data.lore.filter((e: any) => e.id !== id && extractLoreLinks(e.body).includes(id));
}

function dialogueBacklinks(ctx: EditorContext, id: string): string[] {
  const out: string[] = [];
  for (const [nodeId, node] of Object.entries(ctx.store.data.dialogues || {}) as [string, any][]) {
    const texts = [...(node.pages || []), ...((node.choices || []).map((c: any) => c.text || ''))];
    if (texts.some((t: string) => extractLoreLinks(t).includes(id))) out.push(nodeId);
  }
  return out.sort();
}

function tokenizeLore(text: string): { type: 'text' | 'lore'; text: string; label?: string; id?: string }[] {
  const out: { type: 'text' | 'lore'; text: string; label?: string; id?: string }[] = [];
  const re = /\[\[([^\]]+)\]\]/g;
  let last = 0;
  let m: RegExpExecArray | null;
  const src = String(text || '');
  while ((m = re.exec(src))) {
    if (m.index > last) out.push({ type: 'text', text: src.slice(last, m.index) });
    const inner = m[1];
    const bar = inner.indexOf('|');
    const label = (bar >= 0 ? inner.slice(0, bar) : inner).trim() || inner.trim();
    const id = ((bar >= 0 ? inner.slice(bar + 1) : inner).trim() || label).toLowerCase().replace(/\s+/g, '_');
    out.push({ type: 'lore', text: inner, label, id });
    last = m.index + m[0].length;
  }
  if (last < src.length) out.push({ type: 'text', text: src.slice(last) });
  return out;
}

function richHtml(ctx: EditorContext, text: string): string {
  if (!text || !text.trim()) return `<p class="dim">Nothing written yet. Describe this entry for the in-game wiki.</p>`;
  const re = /\[\[([^\]]+)\]\]/g;
  const src = String(text || '');
  const paragraphsHtml: string[] = [];
  let current: string[] = [];
  const emitText = (chunk: string) => {
    chunk.split('\n').forEach((piece, idx, arr) => {
      if (idx > 0) {
        paragraphsHtml.push(current.join(''));
        current = [];
      }
      if (piece) current.push(esc(piece).replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>'));
    });
  };
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(src))) {
    if (m.index > last) emitText(src.slice(last, m.index));
    const inner = m[1];
    const bar = inner.indexOf('|');
    const label = (bar >= 0 ? inner.slice(0, bar) : inner).trim() || inner.trim();
    const id = ((bar >= 0 ? inner.slice(bar + 1) : inner).trim() || label).toLowerCase().replace(/\s+/g, '_');
    const exists = ctx.store.data.lore.some((e: any) => e.id === id);
    current.push(
      exists
        ? `<button class="lore-link-btn" type="button" data-lore-goto="${esc(id)}" title="Open ${esc(id)}">${esc(label)}</button>`
        : `<span class="lore-link-broken" title="No lore entry with id ${esc(id)}">${esc(label)}</span>`,
    );
    last = m.index + m[0].length;
  }
  if (last < src.length) emitText(src.slice(last));
  paragraphsHtml.push(current.join(''));
  return paragraphsHtml.filter((p) => p.trim().length).map((p) => `<p>${p}</p>`).join('');
}

export function renderLorePage(root: HTMLElement, ctx: EditorContext): void {
  const data = ctx.store.data;
  const entries: any[] = data.lore;
  if (!entries.length) {
    const e = defaultEntry(ctx);
    entries.push(e);
    selectedId = e.id;
    ctx.store.touch('lore');
  }
  if (!selectedId || !entries.some((e: any) => e.id === selectedId)) selectedId = entries[0].id;

  const current = () => entries.find((e: any) => e.id === selectedId);

  root.innerHTML = `
    <div class="page-intro">
      <p>The world wiki. Write entries for places, factions, elements and gods, history, items and magic. Link entries with <span class="mono">[[label|lore_id]]</span>; the same syntax works in dialogue pages.</p>
      <div class="badge badge-gold">data/lore.json</div>
    </div>
    <div class="toolbar-row">
      <div class="search-box"><input type="search" id="lore-search" data-testid="lore-search" placeholder="Search lore by title, id, tag or text…" value="${esc(searchQuery)}"></div>
      <select id="lore-cat" data-testid="lore-cat" style="width:auto; min-width:150px">${options([{ value: 'All', label: 'All categories' }, ...LORE_CATEGORIES.map((c) => ({ value: c, label: c }))], categoryFilter)}</select>
      <select id="lore-tag" data-testid="lore-tag" style="width:auto; min-width:130px"></select>
      <span class="badge" id="lore-count" data-testid="lore-count">${entries.length} entries</span>
      <button class="btn btn-primary" type="button" id="lore-add" data-testid="lore-add">+ New entry</button>
    </div>
    <div id="lore-notice"></div>
    <div class="ed-grid ed-grid-lore">
      <div class="card">
        <div class="card-head"><div><div class="card-kicker">World wiki</div><h3>Entries</h3></div><span class="badge" id="lore-list-count">${entries.length}</span></div>
        <div class="side-list" id="lore-list" data-testid="lore-list"></div>
      </div>
      <div class="section-stack">
        <div class="card" id="lore-editor"></div>
      </div>
      <div class="section-stack lore-preview-col">
        <div class="card" id="lore-preview-card"></div>
        <div class="card card-pad" id="lore-backlinks-card" data-testid="lore-backlinks"></div>
      </div>
    </div>`;

  const listEl = qs<HTMLElement>(root, '#lore-list')!;
  const editorEl = qs<HTMLElement>(root, '#lore-editor')!;
  const previewEl = qs<HTMLElement>(root, '#lore-preview-card')!;
  const backlinksEl = qs<HTMLElement>(root, '#lore-backlinks-card')!;
  const noticeEl = qs<HTMLElement>(root, '#lore-notice')!;
  const tagSelect = qs<HTMLSelectElement>(root, '#lore-tag')!;

  function refreshTagOptions(): void {
    const tags = new Set<string>();
    for (const e of entries) for (const t of e.tags || []) if (t) tags.add(t);
    const list = [...tags].sort();
    if (tagFilter !== 'All' && !list.includes(tagFilter)) tagFilter = 'All';
    tagSelect.innerHTML = options([{ value: 'All', label: 'All tags' }, ...list.map((t) => ({ value: t, label: `#${t}` }))], tagFilter);
  }

  function matches(e: any): boolean {
    if (categoryFilter !== 'All' && e.category !== categoryFilter) return false;
    if (tagFilter !== 'All' && !(e.tags || []).includes(tagFilter)) return false;
    const q = searchQuery.trim().toLowerCase();
    if (!q) return true;
    return [e.id, e.title, e.category, e.summary || '', e.body || '', ...(e.tags || [])].join(' ').toLowerCase().includes(q);
  }

  function refreshList(): void {
    const shown = entries.filter(matches);
    qs(root, '#lore-count')!.textContent = `${shown.length} of ${entries.length} entr${entries.length === 1 ? 'y' : 'ies'}`;
    qs(root, '#lore-list-count')!.textContent = String(shown.length);
    listEl.innerHTML = shown.length
      ? shown
          .map(
            (e) => `<button class="side-item ${e.id === selectedId ? 'active' : ''}" data-lore-select="${esc(e.id)}" data-testid="lore-item-${esc(e.id)}">
              <span class="side-thumb">${esc(String(e.title || e.id).slice(0, 1).toUpperCase())}</span>
              <span style="min-width:0">
                <strong>${esc(e.title || e.id)}</strong>
                <small>${esc(e.category || 'Lore')} · <span class="mono">${esc(e.id)}</span></small>
                ${(e.tags || []).length ? `<small>${(e.tags || []).map((t: string) => `#${esc(t)}`).join(' ')}</small>` : ''}
              </span>
            </button>`,
          )
          .join('')
      : `<div class="empty-state" style="margin:8px"><strong>No entries match.</strong>Clear the search or filters.</div>`;
  }

  function previewHtml(entry: any): string {
    return `
      <div class="card-head"><div><div class="card-kicker">In-game reader preview</div><h3>How it reads</h3></div><span class="badge">${esc(entry.category || 'Lore')}</span></div>
      <div class="card-pad" data-testid="lore-preview">
        <div class="lore-preview-meta">
          <span class="badge badge-violet">${esc(entry.category || 'Lore')}</span>
          ${(entry.tags || []).map((t: string) => `<span class="badge">#${esc(t)}</span>`).join('')}
        </div>
        <div class="lore-preview-title">${esc(entry.title || 'Untitled')}</div>
        ${entry.summary ? `<p class="lore-preview-summary">${esc(entry.summary)}</p>` : ''}
        <div class="lore-preview-body" data-testid="lore-preview-body">${richHtml(ctx, entry.body || '')}</div>
      </div>`;
  }

  function refreshPreview(): void {
    const e = current();
    if (!e) return;
    previewEl.innerHTML = previewHtml(e);
    const entryLinks = entryBacklinks(ctx, e.id);
    const dlgLinks = dialogueBacklinks(ctx, e.id);
    const outgoing = extractLoreLinks(e.body);
    backlinksEl.innerHTML = `
      <div class="card-kicker">Connections</div>
      <div class="small muted" style="margin-bottom:8px">Outgoing links: <strong>${outgoing.length}</strong>${outgoing.length ? ` → ${outgoing.map((id) => `<span class="mono">${esc(id)}</span>`).join(', ')}` : ''}</div>
      <div class="card-kicker" style="margin-bottom:5px">Backlinks from lore</div>
      <div class="backlink-list" data-testid="lore-entry-backlinks">
        ${entryLinks.length
          ? entryLinks.map((b) => `<button class="backlink-btn" type="button" data-lore-select="${esc(b.id)}" data-testid="lore-backlink-${esc(b.id)}">${esc(b.title || b.id)}</button>`).join('')
          : '<span class="dim small">No lore entry links here yet.</span>'}
      </div>
      <div class="card-kicker" style="margin:11px 0 5px">Backlinks from dialogue</div>
      <div class="chips" data-testid="lore-dialogue-backlinks">
        ${dlgLinks.length ? dlgLinks.map((id) => `<span class="chip mono">${esc(id)}</span>`).join('') : '<span class="dim small">No dialogue node links here yet. Use [[label|id]] in a dialogue page.</span>'}
      </div>`;
  }

  function editorHtml(entry: any): string {
    const others = entries.filter((e: any) => e.id !== entry.id);
    return `
      <div class="card-head">
        <div><div class="card-kicker">Entry editor</div><h3>${esc(entry.title || entry.id)} <span class="mono dim">${esc(entry.id)}</span></h3></div>
        <span class="badge badge-gold">${esc(entry.category || 'Lore')}</span>
      </div>
      <div class="card-pad section-stack">
        <div class="form-grid cols-2">
          ${field('Entry id', `<input type="text" value="${esc(entry.id)}" data-lore-field="id" data-testid="lore-id">`, 'Used in [[label|id]] links. Changing an existing id can break links.', 'mono')}
          ${field('Title', `<input type="text" value="${esc(entry.title || '')}" data-lore-field="title" data-testid="lore-title">`)}
          ${field('Category', `<select data-lore-field="category" data-testid="lore-category">${options(LORE_CATEGORIES.map((c) => ({ value: c, label: c })), entry.category || 'Places')}</select>`)}
          ${field('Tags', `<input type="text" value="${esc((entry.tags || []).join(', '))}" data-lore-field="tags" data-testid="lore-tags" placeholder="town, history, bell">`, 'Comma separated. Tags appear in the reader and power search.')}
          ${field('Summary', `<textarea rows="2" data-lore-field="summary" data-testid="lore-summary" placeholder="One or two lines shown under the title.">${esc(entry.summary || '')}</textarea>`, '', 'span-2')}
        </div>
        <div>
          ${field('Body (rich text)', `<textarea rows="12" data-lore-field="body" data-testid="lore-body" placeholder="Write the entry. Use **bold** and link other entries with [[label|lore_id]].">${esc(entry.body || '')}</textarea>`, 'Line breaks become paragraphs. **text** becomes bold. [[label|lore_id]] becomes a clickable term in the game.')}
          <div class="toolbar-row" style="margin-top:8px; margin-bottom:0">
            <select id="lore-link-target" data-testid="lore-link-target" style="width:auto; min-width:170px">${options(others.map((e: any) => ({ value: e.id, label: `${e.title || e.id} (${e.id})` })), '', others.length ? '— Link to entry —' : 'No other entries')}</select>
            <input type="text" id="lore-link-label" data-testid="lore-link-label" placeholder="Label (optional)" style="width:150px">
            <button class="btn btn-small" type="button" id="lore-insert-link" data-testid="lore-insert-link" ${others.length ? '' : 'disabled'}>+ Insert link</button>
            <button class="btn btn-small" type="button" id="lore-bold" data-testid="lore-bold">** Bold **</button>
            <button class="btn btn-small" type="button" id="lore-paragraph" data-testid="lore-paragraph">¶ New paragraph</button>
          </div>
        </div>
      </div>
      <div class="editor-actions">
        <div class="left"><span class="dim small">Plain JSON in data/lore.json. In-game reader: pause menu → Lore, or click a highlighted term in dialogue.</span></div>
        <div class="right"><button class="btn btn-primary" type="button" id="lore-save" data-testid="lore-save">Save entry</button></div>
      </div>`;
  }

  function renderEditor(): void {
    const e = current();
    if (!e) return;
    editorEl.innerHTML = editorHtml(e);
  }

  function selectEntry(id: string): void {
    if (!entries.some((e: any) => e.id === id)) return;
    selectedId = id;
    noticeEl.innerHTML = '';
    refreshList();
    renderEditor();
    refreshPreview();
  }

  refreshTagOptions();
  refreshList();
  renderEditor();
  refreshPreview();

  function updateBodyTextarea(value: string, caretStart?: number, caretEnd?: number): void {
    const ta = qs<HTMLTextAreaElement>(editorEl, '[data-lore-field="body"]');
    if (!ta) return;
    ta.value = value;
    ta.focus();
    if (caretStart !== undefined) ta.setSelectionRange(caretStart, caretEnd ?? caretStart);
  }

  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    const sel = target.closest('[data-lore-select]') as HTMLElement | null;
    if (sel) {
      selectEntry(sel.dataset.loreSelect || '');
      const editorTop = editorEl.getBoundingClientRect().top;
      if (editorTop < 0) editorEl.scrollIntoView({ block: 'start', behavior: 'smooth' });
      return;
    }
    const gotoTarget = target.closest('[data-lore-goto]') as HTMLElement | null;
    if (gotoTarget) {
      const id = gotoTarget.dataset.loreGoto || '';
      if (entries.some((e: any) => e.id === id)) selectEntry(id);
      else ctx.toast(`No lore entry with id "${id}"`, 'error');
      return;
    }
    if (target.closest('#lore-add')) {
      const e = defaultEntry(ctx);
      entries.push(e);
      selectedId = e.id;
      searchQuery = '';
      categoryFilter = 'All';
      tagFilter = 'All';
      const searchEl = qs<HTMLInputElement>(root, '#lore-search');
      if (searchEl) searchEl.value = '';
      qs<HTMLSelectElement>(root, '#lore-cat')!.value = 'All';
      ctx.store.touch('lore');
      noticeEl.innerHTML = '';
      refreshTagOptions();
      refreshList();
      renderEditor();
      refreshPreview();
      qs<HTMLInputElement>(editorEl, '[data-testid="lore-title"]')?.focus();
      return;
    }
    if (target.closest('#lore-insert-link')) {
      const e = current();
      const ta = qs<HTMLTextAreaElement>(editorEl, '[data-lore-field="body"]');
      const linkTarget = qs<HTMLSelectElement>(root, '#lore-link-target')?.value || '';
      if (!e || !ta || !linkTarget) return;
      const labelInput = qs<HTMLInputElement>(root, '#lore-link-label');
      const targetEntry = entries.find((x: any) => x.id === linkTarget);
      const label = (labelInput?.value || '').trim() || targetEntry?.title || linkTarget;
      const markup = `[[${label}|${linkTarget}]]`;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      const next = ta.value.slice(0, start) + markup + ta.value.slice(end);
      e.body = next;
      updateBodyTextarea(next, start + markup.length);
      if (labelInput) labelInput.value = '';
      ctx.store.touch('lore');
      refreshList();
      refreshPreview();
      return;
    }
    if (target.closest('#lore-bold')) {
      const e = current();
      const ta = qs<HTMLTextAreaElement>(editorEl, '[data-lore-field="body"]');
      if (!e || !ta) return;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      const selected = ta.value.slice(start, end) || 'bold text';
      const markup = `**${selected}**`;
      const next = ta.value.slice(0, start) + markup + ta.value.slice(end);
      e.body = next;
      updateBodyTextarea(next, start + 2, start + 2 + selected.length);
      ctx.store.touch('lore');
      refreshList();
      refreshPreview();
      return;
    }
    if (target.closest('#lore-paragraph')) {
      const e = current();
      const ta = qs<HTMLTextAreaElement>(editorEl, '[data-lore-field="body"]');
      if (!e || !ta) return;
      const start = ta.selectionStart ?? ta.value.length;
      const insert = `${ta.value.slice(0, start).endsWith('\n\n') ? '' : ta.value.slice(0, start).endsWith('\n') ? '\n' : '\n\n'}`;
      const next = ta.value.slice(0, start) + insert + ta.value.slice(ta.selectionEnd ?? start);
      e.body = next;
      updateBodyTextarea(next, start + insert.length);
      ctx.store.touch('lore');
      refreshList();
      refreshPreview();
      return;
    }
    if (target.closest('#lore-save')) {
      const e = current();
      const btn = target.closest('#lore-save') as HTMLButtonElement;
      btn.disabled = true;
      try {
        const res = await ctx.save('lore');
        const ok = showSaveNotice(noticeEl, res, 'lore.json');
        ctx.toast(ok ? `Saved “${e?.title || e?.id || 'entry'}” to data/lore.json` : 'Saved with validation issues — see the notice', ok ? 'ok' : 'error');
        if (e) {
          const heading = qs(editorEl, '.card-head h3');
          if (heading) heading.innerHTML = `${esc(e.title || e.id)} <span class="mono dim">${esc(e.id)}</span>`;
        }
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
    }
  });

  root.addEventListener('input', (ev) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const e = current();
    if (!e) return;
    if (target.id === 'lore-search') {
      searchQuery = target.value;
      refreshList();
      return;
    }
    if (target.id === 'lore-cat') {
      categoryFilter = target.value;
      refreshList();
      return;
    }
    if (target.id === 'lore-tag') {
      tagFilter = target.value;
      refreshList();
      return;
    }
    if (target.dataset.loreField) {
      const key = target.dataset.loreField;
      if (key === 'tags') e.tags = parseCommaList(target.value);
      else e[key] = target.value;
      if (key === 'id') {
        if (!e.id.trim()) return;
        selectedId = e.id.trim();
      }
      ctx.store.touch('lore');
      if (key === 'tags') refreshTagOptions();
      refreshList();
      refreshPreview();
      if (key === 'id' || key === 'title' || key === 'category') {
        const heading = qs(editorEl, '.card-head h3');
        if (heading) heading.innerHTML = `${esc(e.title || e.id)} <span class="mono dim">${esc(e.id)}</span>`;
        const badge = qs(editorEl, '.card-head .badge');
        if (badge) badge.textContent = e.category || 'Lore';
      }
    }
  });

  root.addEventListener('change', (ev) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement;
    if (target.id === 'lore-cat') {
      categoryFilter = target.value;
      refreshList();
    } else if (target.id === 'lore-tag') {
      tagFilter = target.value;
      refreshList();
    }
  });
}
