/**
 * Enemies page: data/enemies.json records and the enemy sprite picker.
 * The picker lists every `enemy.*` asset in data/art-manifest.json (the demo enemies plus the
 * 96 monsters from the Bogey pack) with a live preview of its cell, so any registered enemy
 * key can be assigned to an enemy record.
 */
import { esc, qs, qsa, options, field, showSaveNotice, frameStyle, type EditorContext } from '../ui';

let selectedId: string | null = null;
let pickerSearch = '';
let pickerTier = '';

function enemyAssets(ctx: EditorContext): any[] {
  return Object.values(ctx.store.art.assets || {})
    .filter((a: any) => a && a.kind === 'enemy')
    .sort((a: any, b: any) => String(a.key).localeCompare(String(b.key))) as any[];
}

function enemyCell(asset: any): { col: number; row: number } {
  if (Array.isArray(asset?.frames) && asset.frames.length) return { col: asset.frames[0].col ?? 0, row: asset.frames[0].row ?? 0 };
  return { col: Number(asset?.col) || 0, row: Number(asset?.row) || 0 };
}

function enemyThumb(ctx: EditorContext, asset: any, size = 56): string {
  if (!asset) return `<span class="enemy-thumb empty">?</span>`;
  const cell = enemyCell(asset);
  return `<span class="enemy-thumb"><span class="sprite-frame" style="${frameStyle(asset, ctx.store.assetUrl(asset.path), cell.col, cell.row, size, size)}"></span></span>`;
}

function defaultEnemy(ctx: EditorContext): any {
  const data = ctx.store.data;
  const ids = new Set((data.enemies || []).map((e: any) => e.id));
  let n = 1;
  while (ids.has(`enemy_${n}`)) n += 1;
  const template = (data.enemies || [])[0] || {};
  const used = new Set((data.enemies || []).map((e: any) => e.sprite));
  const assets = enemyAssets(ctx);
  const fresh = assets.find((a) => !used.has(a.key)) || assets[0];
  const stats = template.stats || { maxHp: 24, atk: 8, def: 3, spd: 6 };
  const ai = template.ai || { pattern: ['attack'], targeting: 'random' };
  return {
    id: `enemy_${n}`,
    name: 'New Enemy',
    sprite: fresh?.key || 'moss_slime',
    level: 1,
    exp: 10,
    gold: 5,
    element: (ctx.store.project.elements || [])[0]?.id || 'moss',
    affinities: {},
    stats: { maxHp: Number(stats.maxHp) || 24, atk: Number(stats.atk) || 8, def: Number(stats.def) || 3, spd: Number(stats.spd) || 6 },
    ai: { pattern: [...(Array.isArray(ai.pattern) ? ai.pattern : ['attack'])], targeting: ai.targeting || 'random' },
    moves: [],
    description: '',
  };
}

function pickerShown(ctx: EditorContext): { all: any[]; shown: any[] } {
  const q = pickerSearch.trim().toLowerCase();
  const all = enemyAssets(ctx);
  const shown = all.filter((a) => {
    if (pickerTier && String(a.tier || 'Untiered') !== pickerTier) return false;
    if (!q) return true;
    const hay = `${a.key} ${a.label || ''} ${a.tier || ''} ${a.path || ''}`.toLowerCase();
    return hay.includes(q);
  });
  return { all, shown };
}

function pickerBarHtml(ctx: EditorContext): string {
  const all = enemyAssets(ctx);
  const tiers = [...new Set(all.map((a) => String(a.tier || 'Untiered')))].sort();
  const { shown } = pickerShown(ctx);
  return `<div class="enemy-picker-bar">
      <div class="search-box"><input type="search" id="enemy-picker-search" data-testid="enemy-picker-search" placeholder="Search name, key, tier or sheet…" value="${esc(pickerSearch)}"></div>
      <select id="enemy-picker-tier" data-testid="enemy-picker-tier" aria-label="Filter by tier">
        ${options([{ value: '', label: 'All tiers' }, ...tiers.map((t) => ({ value: t, label: t }))], pickerTier)}
      </select>
      <span class="badge" data-testid="enemy-picker-count">${shown.length} of ${all.length} registered enemies</span>
    </div>`;
}

function pickerGridHtml(ctx: EditorContext, enemy: any): string {
  const { shown } = pickerShown(ctx);
  const cards = shown
    .map((a) => {
      const selected = a.key === enemy.sprite;
      return `<button class="enemy-pick ${selected ? 'active' : ''}" type="button" data-enemy-pick="${esc(a.key)}" data-testid="enemy-picker-option-${esc(a.key)}" title="${esc(a.key)} · ${esc(a.label || a.key)}" aria-pressed="${selected ? 'true' : 'false'}">
        ${enemyThumb(ctx, a, 56)}
        <span class="enemy-pick-name">${esc(a.label || a.key)}</span>
        <span class="enemy-pick-meta"><span class="badge ${a.tier ? 'badge-gold' : ''}">${esc(a.tier || 'enemy')}</span></span>
        <span class="enemy-pick-key">${esc(a.key)}</span>
      </button>`;
    })
    .join('');
  return cards || '<div class="empty-state" style="grid-column:1/-1"><strong>No enemies match.</strong><span>Clear the search or tier filter.</span></div>';
}

function enemyEditorHtml(ctx: EditorContext, enemy: any): string {
  const data = ctx.store.data;
  const assets = enemyAssets(ctx);
  const current = assets.find((a) => a.key === enemy.sprite);
  const elements = (ctx.store.project.elements || []).map((e: any) => ({ value: e.id, label: e.name || e.id }));
  const assetsUsing = (key: string) => {
    const bySprite = data.enemies.filter((e: any) => e.id !== enemy.id && e.sprite === key).map((e: any) => e.name || e.id);
    const markerMaps = Object.values(ctx.store.maps).filter((m: any) => (m.entities || []).some((en: any) => en?.kind === 'trigger' && en.marker === key)).map((m: any) => m.name || m.id);
    return [...bySprite, ...markerMaps.map((m: string) => `map marker: ${m}`)];
  };
  const usedBy = assetsUsing(enemy.sprite);
  return `
    <div class="card-head">
      <div><div class="card-kicker">Enemy record</div><h3 data-testid="enemy-heading">${esc(enemy.name || enemy.id)} <span class="mono dim">${esc(enemy.id)}</span></h3></div>
      <div class="chips">
        <span class="badge badge-blue" data-testid="enemy-sprite-chip">${esc(enemy.sprite || 'no sprite')}</span>
        ${current?.tier ? `<span class="badge badge-gold">${esc(current.tier)}</span>` : ''}
        ${enemy.boss ? '<span class="badge badge-red">Boss</span>' : ''}
      </div>
    </div>
    <div class="card-pad section-stack">
      <div class="form-grid cols-3">
        ${field('Enemy id', `<input type="text" value="${esc(enemy.id)}" disabled data-testid="enemy-id">`, 'Used by encounters and map triggers.')}
        ${field('Name', `<input type="text" value="${esc(enemy.name || '')}" data-enemy-field="name" data-testid="enemy-name">`)}
        ${field('Element', `<select data-enemy-field="element" data-testid="enemy-element">${options(elements, enemy.element)}</select>`)}
        ${field('Level', `<input type="number" min="1" step="1" value="${esc(enemy.level ?? 1)}" data-enemy-field="level" data-testid="enemy-level">`)}
        ${field('EXP', `<input type="number" min="0" step="1" value="${esc(enemy.exp ?? 0)}" data-enemy-field="exp" data-testid="enemy-exp">`)}
        ${field('Gold', `<input type="number" min="0" step="1" value="${esc(enemy.gold ?? 0)}" data-enemy-field="gold" data-testid="enemy-gold">`)}
        ${field('Max HP', `<input type="number" min="1" step="1" value="${esc(enemy.stats?.maxHp ?? 1)}" data-enemy-stat="maxHp" data-testid="enemy-stat-maxHp">`)}
        ${field('ATK', `<input type="number" step="1" value="${esc(enemy.stats?.atk ?? 0)}" data-enemy-stat="atk" data-testid="enemy-stat-atk">`)}
        ${field('DEF', `<input type="number" step="1" value="${esc(enemy.stats?.def ?? 0)}" data-enemy-stat="def" data-testid="enemy-stat-def">`)}
        ${field('SPD', `<input type="number" step="1" value="${esc(enemy.stats?.spd ?? 0)}" data-enemy-stat="spd" data-testid="enemy-stat-spd">`)}
        ${field('Description', `<textarea rows="2" data-enemy-field="description" data-testid="enemy-description">${esc(enemy.description || '')}</textarea>`, '', 'span-3')}
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head">
          <div><div class="card-kicker">Enemy sprite picker</div><h3>Pick a registered enemy look</h3></div>
          <span class="card-note">${assets.length} enemy assets in data/art-manifest.json</span>
        </div>
        <div class="card-pad">
          <div class="art-preview-row" style="margin-bottom:12px">
            <div id="enemy-preview">${enemyThumb(ctx, current, 84)}</div>
            <div style="flex:1; min-width:220px">
              <div class="mono" data-testid="enemy-sprite-key">${esc(enemy.sprite || '— none —')}</div>
              <div class="dim small" data-testid="enemy-sprite-label">${current ? esc(current.label || current.key) : 'No registered enemy sprite selected.'}</div>
              <div class="dim small" data-testid="enemy-sprite-use">${usedBy.length ? `Also used by: ${esc(usedBy.join(', '))}` : 'Not used by another enemy record or map marker.'}</div>
            </div>
          </div>
          <div id="enemy-picker-wrap">
            ${pickerBarHtml(ctx)}
            <div class="enemy-picker" data-testid="enemy-picker">${pickerGridHtml(ctx, enemy)}</div>
          </div>
        </div>
      </div>
    </div>
    <div class="editor-actions">
      <div class="left"><span class="dim small">Saving writes data/enemies.json. The demo enemies are not changed unless you edit them here.</span></div>
      <div class="right"><button class="btn btn-primary" type="button" id="enemy-save" data-testid="enemy-save">Save enemy</button></div>
    </div>`;
}

export function renderEnemiesPage(root: HTMLElement, ctx: EditorContext): void {
  const data = ctx.store.data;
  const enemies: any[] = data.enemies;
  if (!enemies.length) {
    const e = defaultEnemy(ctx);
    enemies.push(e);
    selectedId = e.id;
    ctx.store.touch('enemies');
  }
  if (!selectedId || !enemies.some((e: any) => e.id === selectedId)) selectedId = enemies[0].id;

  const current = () => enemies.find((e: any) => e.id === selectedId);

  const listHtml = () =>
    enemies
      .map((e: any) => {
        const asset = ctx.store.asset('enemy', e.sprite);
        return `<button class="side-item ${e.id === selectedId ? 'active' : ''}" data-enemy-select="${esc(e.id)}" data-testid="enemy-item-${esc(e.id)}">
          ${enemyThumb(ctx, asset, 34)}
          <span style="min-width:0"><strong>${esc(e.name || e.id)}</strong><small>${esc(e.id)} · Lv ${esc(e.level ?? 1)}${asset?.tier ? ` · ${esc(asset.tier)}` : ''}</small></span>
        </button>`;
      })
      .join('');

  root.innerHTML = `
    <div class="page-intro">
      <p>Battle and map enemies in <span class="mono">data/enemies.json</span>. Use the enemy picker to assign any registered enemy sprite — the three demo enemies, the 96 Bogey pack monsters, or a 4-frame animated enemy sheet — with a preview of its cell. Adding a sprite here does not add an encounter to the story.</p>
      <div class="badge badge-gold">data/enemies.json</div>
    </div>
    <div class="ed-grid ed-grid-wide">
      <div class="card">
        <div class="card-head"><div><div class="card-kicker">Roster</div><h3>Enemies</h3></div><span class="badge">${enemies.length}</span></div>
        <div class="side-list" data-testid="enemy-list">${listHtml()}</div>
        <button class="btn btn-small side-add" id="enemy-add" data-testid="enemy-add">+ New enemy</button>
      </div>
      <div class="section-stack">
        <div id="enemy-notice"></div>
        <div class="card" id="enemy-editor">${current() ? enemyEditorHtml(ctx, current()!) : ''}</div>
      </div>
    </div>`;

  const editorEl = qs<HTMLElement>(root, '#enemy-editor')!;
  const noticeEl = qs<HTMLElement>(root, '#enemy-notice')!;

  function refreshList(): void {
    const list = qs(root, '[data-testid="enemy-list"]');
    if (list) list.innerHTML = listHtml();
  }

  function renderEditor(): void {
    const e = current();
    if (!e) return;
    editorEl.innerHTML = enemyEditorHtml(ctx, e);
  }

  function refreshPickerGrid(): void {
    const e = current();
    if (!e) return;
    const grid = qs<HTMLElement>(root, '[data-testid="enemy-picker"]');
    if (grid) grid.innerHTML = pickerGridHtml(ctx, e);
    const count = qs<HTMLElement>(root, '[data-testid="enemy-picker-count"]');
    if (count) {
      const { all, shown } = pickerShown(ctx);
      count.textContent = `${shown.length} of ${all.length} registered enemies`;
    }
  }

  function refreshPreview(): void {
    const e = current();
    if (!e) return;
    const asset = ctx.store.asset('enemy', e.sprite);
    const preview = qs(editorEl, '#enemy-preview');
    if (preview) preview.innerHTML = enemyThumb(ctx, asset, 84);
    const keyEl = qs(editorEl, '[data-testid="enemy-sprite-key"]');
    if (keyEl) keyEl.textContent = e.sprite || '— none —';
    const labelEl = qs(editorEl, '[data-testid="enemy-sprite-label"]');
    if (labelEl) labelEl.textContent = asset ? asset.label || asset.key : 'No registered enemy sprite selected.';
    const chip = qs(editorEl, '[data-testid="enemy-sprite-chip"]');
    if (chip) chip.textContent = e.sprite || 'no sprite';
    const useEl = qs(editorEl, '[data-testid="enemy-sprite-use"]');
    if (useEl) {
      const usedBy = data.enemies.filter((x: any) => x.id !== e.id && x.sprite === e.sprite).map((x: any) => x.name || x.id);
      useEl.textContent = usedBy.length ? `Also used by: ${usedBy.join(', ')}` : 'Not used by another enemy record or map marker.';
    }
  }

  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    const sel = target.closest('[data-enemy-select]') as HTMLElement | null;
    if (sel) {
      selectedId = sel.dataset.enemySelect || selectedId;
      qsa(root, '[data-enemy-select]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.enemySelect === selectedId));
      noticeEl.innerHTML = '';
      pickerSearch = '';
      pickerTier = '';
      renderEditor();
      return;
    }
    if (target.closest('#enemy-add')) {
      const e = defaultEnemy(ctx);
      enemies.push(e);
      selectedId = e.id;
      ctx.store.touch('enemies');
      noticeEl.innerHTML = '';
      pickerSearch = '';
      pickerTier = '';
      refreshList();
      renderEditor();
      return;
    }
    const e = current();
    if (!e) return;

    const pick = target.closest('[data-enemy-pick]') as HTMLElement | null;
    if (pick) {
      const key = pick.dataset.enemyPick || '';
      if (!key || !ctx.store.asset('enemy', key)) return;
      e.sprite = key;
      ctx.store.touch('enemies');
      qsa(root, '[data-enemy-pick]').forEach((b) => {
        const active = (b as HTMLElement).dataset.enemyPick === key;
        b.classList.toggle('active', active);
        b.setAttribute('aria-pressed', active ? 'true' : 'false');
      });
      refreshPreview();
      refreshList();
      return;
    }

    if (target.closest('#enemy-save')) {
      const btn = target.closest('#enemy-save') as HTMLButtonElement;
      btn.disabled = true;
      try {
        ctx.store.touch('enemies');
        const res = await ctx.save('enemies');
        const ok = showSaveNotice(noticeEl, res, 'enemies.json');
        ctx.toast(ok ? `Saved ${e.name || e.id} to data/enemies.json` : 'Saved with validation issues — see the notice', ok ? 'ok' : 'error');
        refreshList();
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
    }
  });

  const onEdit = (ev: Event) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const toggle = target.tagName === 'SELECT' || (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'file'));
    if ((toggle && ev.type !== 'change') || (!toggle && ev.type !== 'input')) return;
    const e = current();
    if (!e) return;

    if (target.id === 'enemy-picker-search') {
      pickerSearch = target.value;
      refreshPickerGrid();
      return;
    }
    if (target.id === 'enemy-picker-tier') {
      pickerTier = target.value;
      refreshPickerGrid();
      return;
    }
    if (target.dataset.enemyField) {
      const key = target.dataset.enemyField;
      if (key === 'level' || key === 'exp' || key === 'gold') e[key] = Math.round(Number(target.value) || 0);
      else e[key] = target.value;
      ctx.store.touch('enemies');
      if (key === 'name') {
        refreshList();
        const heading = qs(editorEl, '[data-testid="enemy-heading"]');
        if (heading) heading.innerHTML = `${esc(e.name || e.id)} <span class="mono dim">${esc(e.id)}</span>`;
      }
      return;
    }
    if (target.dataset.enemyStat) {
      if (!e.stats || typeof e.stats !== 'object') e.stats = { maxHp: 1, atk: 0, def: 0, spd: 0 };
      e.stats[target.dataset.enemyStat] = Math.round(Number(target.value) || 0);
      ctx.store.touch('enemies');
    }
  };
  root.addEventListener('input', onEdit);
  root.addEventListener('change', onEdit);
}
