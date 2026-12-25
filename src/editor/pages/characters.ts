/** Characters page: heroes and party members with live stat preview. */
import {
  esc, qs, qsa, options, field, showSaveNotice, STAT_KEYS, STAT_LABELS, STAT_SHORT,
  portraitPreview, spritePreview, sidePortraitThumb, elementChip, uniqueId, type EditorContext,
} from '../ui';

let selectedId: string | null = null;
let previewLevel = 1;

function defaultHero(ctx: EditorContext): any {
  const data = ctx.store.data;
  const id = uniqueId('hero', data.characters.map((c: any) => c.id));
  const portraits = ctx.store.listKeys('portrait');
  const sprites = ctx.store.listKeys('sprite');
  return {
    id,
    name: 'New Hero',
    title: 'Wanderer',
    element: ctx.store.project.elements?.[0]?.id || 'gale',
    portrait: portraits[0] || '',
    sprite: sprites[0] || '',
    bio: '',
    base: { maxHp: 48, maxPp: 20, atk: 12, def: 8, spd: 10, luck: 5 },
    growth: { maxHp: 6, maxPp: 2, atk: 2, def: 1, spd: 1, luck: 1 },
    fieldAbilities: [],
    innateAbilities: [],
    learnset: [],
    startingEquipment: { weapon: null, armor: null, accessory: null },
    defaultClass: null,
  };
}

function classForPreview(ctx: EditorContext, char: any): any {
  const classes = ctx.store.data.classes;
  const valid = classes.filter((c: any) => c.character === 'any' || c.character === char.id);
  if (char.defaultClass) {
    const chosen = valid.find((c: any) => c.id === char.defaultClass);
    if (chosen) return chosen;
  }
  return valid.find((c: any) => c.character === char.id) || valid[0] || null;
}

function computePreview(char: any, level: number, cls: any): Record<string, number> {
  const out: Record<string, number> = {};
  for (const key of STAT_KEYS) {
    const base = Number(char.base?.[key]) || 0;
    const growth = Number(char.growth?.[key]) || 0;
    const mult = Number(cls?.multipliers?.[key] ?? 1) || 1;
    const bonus = Number(cls?.bonuses?.[key] ?? 0) || 0;
    const raw = (base + growth * (level - 1)) * mult + bonus;
    const min = key === 'maxPp' || key === 'def' || key === 'luck' ? 0 : 1;
    out[key] = Math.max(min, Math.floor(raw));
  }
  return out;
}

function previewHtml(ctx: EditorContext, char: any, level: number): string {
  const cls = classForPreview(ctx, char);
  const stats = computePreview(char, level, cls);
  return `
    <div class="stat-preview">
      ${STAT_KEYS.map(
        (key) =>
          `<div class="stat-box"><small>${esc(STAT_SHORT[key])}</small><strong data-testid="char-preview-${key}">${stats[key]}</strong></div>`,
      ).join('')}
    </div>
    <div class="preview-note">
      Lv ${level} · Class: <strong>${esc(cls?.name || 'Novice')}</strong>${cls ? ` (${cls.character === 'any' ? 'any hero' : esc(cls.character)})` : ''}.
      Formula: floor((base + growth × (level − 1)) × class multiplier + class bonus). Before equipment and Aetherlings.
    </div>`;
}

export function renderCharactersPage(root: HTMLElement, ctx: EditorContext): void {
  const data = ctx.store.data;
  const chars: any[] = data.characters;
  if (!chars.length) {
    const hero = defaultHero(ctx);
    chars.push(hero);
    selectedId = hero.id;
    ctx.store.touch('characters');
  }
  if (!selectedId || !chars.some((c: any) => c.id === selectedId)) selectedId = chars[0].id;

  const elements = (ctx.store.project.elements || []).map((e: any) => ({ value: e.id, label: e.name || e.id }));
  const portraits = ctx.store.listKeys('portrait');
  const sprites = ctx.store.listKeys('sprite');
  const classes = data.classes;
  const abilities = data.abilities;
  const equipment = data.equipment;

  const listHtml = () =>
    chars
      .map((c: any) => {
        const active = c.id === selectedId ? 'active' : '';
        return `<button class="side-item ${active}" data-char-select="${esc(c.id)}" data-testid="char-item-${esc(c.id)}">
          ${sidePortraitThumb(ctx.store, c.portrait, c.name)}
          <span><strong data-char-list-name="${esc(c.id)}">${esc(c.name || c.id)}</strong><small>${esc(c.title || '')} · Lv 1</small></span>
        </button>`;
      })
      .join('');

  root.innerHTML = `
    <div class="page-intro">
      <p>Heroes and party members. Edit identity, art, base stats, growth, abilities and starting gear. The stat preview updates as you type.</p>
      <div class="badge badge-gold">data/characters.json</div>
    </div>
    <div class="ed-grid">
      <div class="card">
        <div class="card-head"><div><div class="card-kicker">Roster</div><h3>Heroes</h3></div><span class="badge">${chars.length}</span></div>
        <div class="side-list" data-testid="char-list">${listHtml()}</div>
        <button class="btn btn-small side-add" id="char-add" data-testid="char-add">+ New hero</button>
      </div>
      <div class="section-stack">
        <div id="char-notice"></div>
        <div class="card" id="char-editor"></div>
      </div>
    </div>`;

  const editorEl = qs<HTMLElement>(root, '#char-editor')!;
  const noticeEl = qs<HTMLElement>(root, '#char-notice');

  function current(): any {
    return chars.find((c: any) => c.id === selectedId);
  }

  function updatePreview(): void {
    const c = current();
    if (!c) return;
    const level = Math.max(1, Math.min(99, Math.round(Number(previewLevel) || 1)));
    const box = qs<HTMLElement>(editorEl, '#char-preview');
    if (box) box.innerHTML = previewHtml(ctx, c, level);
  }

  function updateArtPreview(): void {
    const c = current();
    if (!c) return;
    const portraitBox = qs<HTMLElement>(editorEl, '#char-portrait-preview');
    const spriteBox = qs<HTMLElement>(editorEl, '#char-sprite-preview');
    if (portraitBox) portraitBox.innerHTML = portraitPreview(ctx.store, c.portrait);
    if (spriteBox) spriteBox.innerHTML = spritePreview(ctx.store, c.sprite);
  }

  function learnsetHtml(c: any): string {
    if (!c.learnset?.length) {
      return `<div class="script-empty">No learned abilities yet. Add one by level.</div>`;
    }
    return c.learnset
      .map(
        (row: any, i: number) => `<div class="row-card" data-learn-row="${i}">
          <span class="row-index">${i + 1}</span>
          ${field('Level', `<input type="number" min="1" max="99" step="1" value="${esc(row.level)}" data-learn-level="${i}" data-testid="char-learn-level-${i}">`, '', 'narrow')}
          ${field('Ability', `<select data-learn-ability="${i}" data-testid="char-learn-ability-${i}">${options(abilities.map((a: any) => ({ value: a.id, label: `${a.name} (${a.id})` })), row.abilityId)}</select>`)}
          <div class="row-actions"><button class="btn btn-icon btn-ghost" type="button" data-learn-remove="${i}" title="Remove">✕</button></div>
        </div>`,
      )
      .join('');
  }

  function innateHtml(c: any): string {
    const list: string[] = c.innateAbilities || [];
    const available = abilities.filter((a: any) => !list.includes(a.id));
    const chips = list.length
      ? list
          .map((id) => {
            const a = abilities.find((x: any) => x.id === id);
            return `<span class="chip">${esc(a?.name || id)} <small class="dim">${esc(id)}</small><button type="button" data-innate-remove="${esc(id)}" title="Remove">✕</button></span>`;
          })
          .join('')
      : `<span class="dim small">No innate abilities.</span>`;
    return `${chips}
      <div style="display:flex; gap:8px; margin-top:8px; max-width:420px">
        <select id="char-innate-select">${options(abilities.map((a: any) => ({ value: a.id, label: `${a.name} (${a.id})` })), '', available.length ? undefined : 'No abilities left')}</select>
        <button class="btn btn-small" type="button" id="char-innate-add" ${available.length ? '' : 'disabled'}>+ Add innate</button>
      </div>`;
  }

  function equipmentSelect(c: any, slot: string, testid: string): string {
    const items = equipment.filter((e: any) => e.slot === slot);
    return `<select data-equip-slot="${slot}" data-testid="${testid}">${options(
      items.map((e: any) => ({ value: e.id, label: `${e.name} (${e.id})` })),
      c.startingEquipment?.[slot] ?? null,
      '— None —',
    )}</select>`;
  }

  function renderEditor(): void {
    const c = current();
    if (!c) return;
    if (!c.startingEquipment) c.startingEquipment = { weapon: null, armor: null, accessory: null };
    const classOpts = classes
      .filter((cl: any) => cl.character === 'any' || cl.character === c.id)
      .map((cl: any) => ({ value: cl.id, label: `${cl.name}${cl.character === 'any' ? ' (any hero)' : ''}` }));
    editorEl.innerHTML = `
      <div class="card-head">
        <div><div class="card-kicker">Hero record</div><h3>${esc(c.name || c.id)} <span class="mono dim">${esc(c.id)}</span></h3></div>
        <div class="chips">${elementChip(ctx.store, c.element)}<span class="badge">Lv 1 start</span></div>
      </div>
      <div class="card-pad section-stack">
        <div class="form-grid cols-2">
          ${field('Hero id', `<input type="text" value="${esc(c.id)}" disabled data-testid="char-id">`, 'Ids are permanent. Used by saves and scenes.')}
          ${field('Name', `<input type="text" value="${esc(c.name || '')}" data-char-field="name" data-testid="char-name">`)}
          ${field('Title', `<input type="text" value="${esc(c.title || '')}" data-char-field="title" data-testid="char-title" placeholder="e.g. Wayfarer of the Gale">`)}
          ${field('Element affinity', `<select data-char-field="element" data-testid="char-element">${options(elements, c.element)}</select>`)}
          ${field('Default class', `<select data-char-field="defaultClass" data-testid="char-default-class">${options(classOpts, c.defaultClass || '', '— None (use base class) —')}</select>`, 'Used when no Aetherling triggers a class change.')}
          ${field('Bio', `<textarea rows="2" data-char-field="bio" data-testid="char-bio">${esc(c.bio || '')}</textarea>`, '', 'span-full')}
        </div>

        <div class="card" style="background:rgba(255,255,255,0.02)">
          <div class="card-head"><h3>Artwork</h3><span class="card-note">From data/art-manifest.json</span></div>
          <div class="card-pad">
            <div class="art-preview-row">
              <div id="char-portrait-preview">${portraitPreview(ctx.store, c.portrait)}</div>
              <div id="char-sprite-preview">${spritePreview(ctx.store, c.sprite)}</div>
              <div class="form-grid cols-2" style="flex:1; min-width:260px">
                ${field('Portrait key', `<select data-char-field="portrait" data-testid="char-portrait">${options(portraits.map((p) => ({ value: p, label: p })), c.portrait, '— None —')}</select>`)}
                ${field('Sprite key', `<select data-char-field="sprite" data-testid="char-sprite">${options(sprites.map((s) => ({ value: s, label: s })), c.sprite, '— None —')}</select>`)}
              </div>
            </div>
            <div class="preview-note">Need new art? Open the <strong>Assets</strong> page to upload or replace an image, then sync the manifest.</div>
          </div>
        </div>

        <div>
          <div class="card-kicker">Base stats</div>
          <div class="form-grid cols-6">
            ${STAT_KEYS.map((key) => field(STAT_LABELS[key], `<input type="number" step="1" value="${esc(c.base?.[key] ?? 0)}" data-stat-group="base" data-stat-key="${key}" data-testid="char-base-${key}">`)).join('')}
          </div>
        </div>
        <div>
          <div class="card-kicker">Growth per level</div>
          <div class="form-grid cols-6">
            ${STAT_KEYS.map((key) => field(`+ ${STAT_SHORT[key]}`, `<input type="number" step="1" value="${esc(c.growth?.[key] ?? 0)}" data-stat-group="growth" data-stat-key="${key}" data-testid="char-growth-${key}">`)).join('')}
          </div>
        </div>

        <div class="card" style="background:rgba(255,255,255,0.02)">
          <div class="card-head">
            <div><div class="card-kicker">Live stat preview</div><h3>Stats at level</h3></div>
            <label class="field" style="width:110px"><span class="field-label">Preview level</span><input type="number" min="1" max="99" step="1" value="${esc(previewLevel)}" id="char-preview-level" data-testid="char-preview-level"></label>
          </div>
          <div class="card-pad"><div id="char-preview" data-testid="char-preview">${previewHtml(ctx, c, previewLevel)}</div></div>
        </div>

        <div>
          <div class="card-kicker">Innate abilities</div>
          <div data-testid="char-innate">${innateHtml(c)}</div>
        </div>

        <div>
          <div class="card-kicker" style="margin-bottom:8px">Learned abilities by level</div>
          <div class="row-list" data-testid="char-learnset">${learnsetHtml(c)}</div>
          <button class="btn btn-small" type="button" id="char-learn-add" style="margin-top:8px" data-testid="char-learn-add" ${abilities.length ? '' : 'disabled'}>+ Add learned ability</button>
        </div>

        <div>
          <div class="card-kicker" style="margin-bottom:8px">Starting equipment</div>
          <div class="form-grid cols-3">
            ${field('Weapon', equipmentSelect(c, 'weapon', 'char-equip-weapon'))}
            ${field('Armor', equipmentSelect(c, 'armor', 'char-equip-armor'))}
            ${field('Accessory', equipmentSelect(c, 'accessory', 'char-equip-accessory'))}
          </div>
        </div>
      </div>
      <div class="editor-actions">
        <div class="left"><span class="dim small">Round-trip safe: plain JSON in data/characters.json.</span></div>
        <div class="right">
          <button class="btn btn-primary" type="button" id="char-save" data-testid="char-save">Save hero</button>
        </div>
      </div>`;
  }

  function markAndRefresh(mutated = false): void {
    ctx.store.touch('characters');
    if (mutated) {
      renderEditor();
      refreshList();
    } else {
      updatePreview();
    }
  }

  function refreshList(): void {
    const c = current();
    if (!c) return;
    const nameEl = qs(root, `[data-char-list-name="${CSS.escape(c.id)}"]`);
    if (nameEl) nameEl.textContent = c.name || c.id;
    const thumbEl = qs(root, `[data-char-select="${CSS.escape(c.id)}"] .side-thumb`);
    if (thumbEl) thumbEl.outerHTML = sidePortraitThumb(ctx.store, c.portrait, c.name);
  }

  renderEditor();

  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    const sel = target.closest('[data-char-select]') as HTMLElement | null;
    if (sel) {
      selectedId = sel.dataset.charSelect || selectedId;
      qsa(root, '[data-char-select]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.charSelect === selectedId));
      qs<HTMLElement>(root, '#char-notice')!.innerHTML = '';
      renderEditor();
      return;
    }
    if (target.closest('#char-add')) {
      const hero = defaultHero(ctx);
      chars.push(hero);
      selectedId = hero.id;
      ctx.store.touch('characters');
      qs(root, '[data-testid="char-list"]')!.innerHTML = listHtml();
      qs(root, '#char-notice')!.innerHTML = '';
      renderEditor();
      return;
    }
    if (target.closest('#char-innate-add')) {
      const c = current();
      const selEl = qs<HTMLSelectElement>(editorEl, '#char-innate-select');
      if (c && selEl?.value) {
        c.innateAbilities = [...(c.innateAbilities || [])];
        if (!c.innateAbilities.includes(selEl.value)) c.innateAbilities.push(selEl.value);
        markAndRefresh(true);
      }
      return;
    }
    const innateRemove = target.closest('[data-innate-remove]') as HTMLElement | null;
    if (innateRemove) {
      const c = current();
      if (c) {
        c.innateAbilities = (c.innateAbilities || []).filter((id: string) => id !== innateRemove.dataset.innateRemove);
        markAndRefresh(true);
      }
      return;
    }
    if (target.closest('#char-learn-add')) {
      const c = current();
      if (c && abilities.length) {
        c.learnset = [...(c.learnset || []), { level: 2, abilityId: abilities[0].id }];
        markAndRefresh(true);
      }
      return;
    }
    const learnRemove = target.closest('[data-learn-remove]') as HTMLElement | null;
    if (learnRemove) {
      const c = current();
      if (c) {
        c.learnset = (c.learnset || []).filter((_: any, i: number) => i !== Number(learnRemove.dataset.learnRemove));
        markAndRefresh(true);
      }
      return;
    }
    if (target.closest('#char-save')) {
      const btn = target.closest('#char-save') as HTMLButtonElement;
      btn.disabled = true;
      try {
        const res = await ctx.save('characters');
        const ok = showSaveNotice(qs(root, '#char-notice'), res, 'characters.json');
        ctx.toast(ok ? `Saved ${current()?.name || 'hero'} to data/characters.json` : 'Saved with validation issues — see the notice', ok ? 'ok' : 'error');
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }
  });

  const onField = (ev: Event) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const toggle = target.tagName === 'SELECT' || (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'file'));
    if ((toggle && ev.type !== 'change') || (!toggle && ev.type !== 'input')) return;
    const c = current();
    if (!c) return;
    if (target.dataset.charField) {
      const key = target.dataset.charField;
      c[key] = target.value === '' && key === 'defaultClass' ? null : target.value;
      if (key === 'portrait' || key === 'sprite') updateArtPreview();
      if (key === 'element') {
        const chips = qs(editorEl, '.card-head .chips');
        if (chips) chips.innerHTML = `${elementChip(ctx.store, c.element)}<span class="badge">Lv 1 start</span>`;
      }
      refreshList();
      markAndRefresh();
      return;
    }
    if (target.dataset.statGroup) {
      const group = target.dataset.statGroup;
      const key = target.dataset.statKey || '';
      const n = Number(target.value);
      c[group] = c[group] || {};
      c[group][key] = Number.isFinite(n) ? n : 0;
      markAndRefresh();
      return;
    }
    if (target.dataset.equipSlot) {
      c.startingEquipment = c.startingEquipment || {};
      c.startingEquipment[target.dataset.equipSlot] = target.value || null;
      ctx.store.touch('characters');
      return;
    }
    if (target.dataset.learnLevel !== undefined) {
      const i = Number(target.dataset.learnLevel);
      c.learnset[i].level = Math.max(1, Math.round(Number(target.value) || 1));
      ctx.store.touch('characters');
      return;
    }
    if (target.dataset.learnAbility !== undefined) {
      c.learnset[Number(target.dataset.learnAbility)].abilityId = target.value;
      ctx.store.touch('characters');
      return;
    }
    if (target.id === 'char-preview-level') {
      previewLevel = Math.max(1, Math.min(99, Math.round(Number(target.value) || 1)));
      updatePreview();
    }
  };
  editorEl.addEventListener('input', onField);
  editorEl.addEventListener('change', onField);
}
