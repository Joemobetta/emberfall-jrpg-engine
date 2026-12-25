/** Classes page: class list, stat multipliers, ability grants and spirit -> class mapping. */
import {
  esc, qs, qsa, options, field, showSaveNotice, STAT_KEYS, STAT_LABELS, STAT_SHORT, uniqueId,
  elementChip, type EditorContext,
} from '../ui';

let selectedId: string | null = null;

function defaultClass(ctx: EditorContext): any {
  const data = ctx.store.data;
  return {
    id: uniqueId('class', data.classes.map((c: any) => c.id)),
    name: 'New Class',
    description: '',
    character: 'any',
    tier: 1,
    requirements: {},
    multipliers: {},
    bonuses: {},
    abilityIds: [],
  };
}

function spiritNames(ctx: EditorContext, elementId: string): string[] {
  return (ctx.store.data.spirits || []).filter((s: any) => s.element === elementId).map((s: any) => s.name || s.id);
}

function mappingHtml(ctx: EditorContext): string {
  const classes: any[] = ctx.store.data.classes;
  const chars: any[] = ctx.store.data.characters;
  const elements: any[] = ctx.store.project.elements || [];
  const cards: string[] = [];
  for (const el of elements) {
    const spirits = (ctx.store.data.spirits || []).filter((s: any) => s.element === el.id);
    const targets = classes.filter((c: any) => (Number(c.requirements?.[el.id]) || 0) > 0);
    cards.push(`<div class="mapping-card" data-testid="spirit-map-${esc(el.id)}">
      <div style="display:flex; align-items:center; gap:7px; margin-bottom:5px">
        <span class="el-dot" style="background:${esc(el.color || '#ccc')}"></span>
        <strong>${esc(el.name || el.id)}</strong>
        <span class="badge badge-blue">${spirits.length ? esc(spirits.map((s: any) => s.name || s.id).join(', ')) : 'no spirit yet'}</span>
      </div>
      <div class="small muted">Set a ${esc(el.name || el.id)} Aetherling to trigger:</div>
      <div class="chips" style="margin-top:6px">
        ${targets.length
          ? targets
              .map((c: any) => {
                const need = Number(c.requirements?.[el.id]) || 1;
                return `<span class="chip" data-testid="spirit-map-${esc(el.id)}-${esc(c.id)}"><strong>${esc(c.name)}</strong>${need > 1 ? ` ×${need}` : ''} <small class="dim">T${c.tier}${c.character !== 'any' ? ` · ${esc(c.character)}` : ''}</small></span>`;
              })
              .join('')
          : '<span class="dim small">No class requires this spirit yet.</span>'}
      </div>
    </div>`);
  }
  const defaultRows = chars
    .filter((c: any) => c.defaultClass)
    .map((c: any) => {
      const cls = classes.find((x: any) => x.id === c.defaultClass);
      return `<span class="chip" data-testid="default-class-map-${esc(c.id)}">${esc(c.name || c.id)} <span class="mapping-arrow">→</span> <strong>${esc(cls?.name || c.defaultClass)}</strong></span>`;
    })
    .join('');
  const multi = classes
    .filter((c: any) => Object.values(c.requirements || {}).filter((n: any) => Number(n) > 0).length > 1)
    .map((c: any) => {
      const req = Object.entries(c.requirements || {})
        .filter(([, n]) => Number(n) > 0)
        .map(([el, n]) => `${el}${Number(n) > 1 ? ` ×${n}` : ''}`)
        .join(' + ');
      return `<span class="chip"><strong>${esc(c.name)}</strong> <span class="dim small">needs ${esc(req)}</span></span>`;
    })
    .join('');
  return `
    <div class="card card-pad" style="margin-bottom:14px" data-testid="class-mapping">
      <div class="card-kicker">Class change map</div>
      <div class="mapping-grid">${cards.join('')}</div>
      <div style="margin-top:12px">
        <div class="card-kicker">Hero default classes <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(used when no spirit is Set)</span></div>
        <div class="chips" data-testid="default-class-map">${defaultRows || '<span class="dim small">No hero has a default class yet.</span>'}</div>
      </div>
      ${multi ? `<div style="margin-top:10px"><div class="card-kicker">Spirit combinations</div><div class="chips">${multi}</div></div>` : ''}
      <div class="preview-note">The highest-tier satisfied class wins. Ties go to the class needing more spirits, then to the order in data/classes.json.</div>
    </div>`;
}

export function renderClassesPage(root: HTMLElement, ctx: EditorContext): void {
  const data = ctx.store.data;
  const classes: any[] = data.classes;
  if (!classes.length) {
    const cls = defaultClass(ctx);
    classes.push(cls);
    selectedId = cls.id;
    ctx.store.touch('classes');
  }
  if (!selectedId || !classes.some((c: any) => c.id === selectedId)) selectedId = classes[0].id;

  const elements: any[] = ctx.store.project.elements || [];
  const abilities: any[] = data.abilities;
  const chars: any[] = data.characters;

  const listHtml = () =>
    classes
      .map((c: any) => {
        const active = c.id === selectedId ? 'active' : '';
        const triggers = Object.entries(c.requirements || {})
          .filter(([, n]) => Number(n) > 0)
          .map(([el, n]) => `${el}${Number(n) > 1 ? `×${n}` : ''}`)
          .join(', ');
        return `<button class="side-item ${active}" data-class-select="${esc(c.id)}" data-testid="class-item-${esc(c.id)}">
          <span class="side-thumb">${esc(String(c.name || c.id).slice(0, 1))}</span>
          <span style="min-width:0"><strong>${esc(c.name || c.id)}</strong><small>${esc(c.character === 'any' ? 'Any hero' : c.character)} · Tier ${esc(c.tier)}${triggers ? ` · ${esc(triggers)}` : ''}</small></span>
        </button>`;
      })
      .join('');

  root.innerHTML = `
    <div class="page-intro">
      <p>Classes are unlocked by the elemental spirits a hero has <strong>Set</strong>. Each class lists stat multipliers and the spirit triggers that cause the class change.</p>
      <div class="badge badge-gold">data/classes.json</div>
    </div>
    ${mappingHtml(ctx)}
    <div class="ed-grid">
      <div class="card">
        <div class="card-head"><div><div class="card-kicker">Class list</div><h3>Classes</h3></div><span class="badge">${classes.length}</span></div>
        <div class="side-list" data-testid="class-list">${listHtml()}</div>
        <button class="btn btn-small side-add" id="class-add" data-testid="class-add">+ New class</button>
      </div>
      <div class="section-stack">
        <div id="class-notice"></div>
        <div class="card" id="class-editor"></div>
      </div>
    </div>`;

  const editorEl = qs<HTMLElement>(root, '#class-editor')!;
  const current = () => classes.find((c: any) => c.id === selectedId);

  function abilityPickerHtml(c: any): string {
    const selected: string[] = c.abilityIds || [];
    return abilities
      .map(
        (a: any) => `<label class="check-row" style="padding:5px 6px; border-radius:6px; background:rgba(255,255,255,0.025)">
          <input type="checkbox" data-class-ability="${esc(a.id)}" ${selected.includes(a.id) ? 'checked' : ''}>
          <span>${esc(a.name)} <small class="dim mono">${esc(a.id)}</small> <small class="dim">${esc(a.kind)} · ${esc(a.element)} · ${esc(a.ppCost)} PP</small></span>
        </label>`,
      )
      .join('');
  }

  function renderEditor(): void {
    const c = current();
    if (!c) return;
    if (!c.requirements) c.requirements = {};
    if (!c.multipliers) c.multipliers = {};
    if (!c.bonuses) c.bonuses = {};
    const ownerVal = c.character || 'any';
    const reqHtml = elements
      .map((el: any) => {
        const n = Number(c.requirements?.[el.id]) || 0;
        const spirits = spiritNames(ctx, el.id);
        return field(
          `${el.name || el.id} spirits`,
          `<input type="number" min="0" step="1" value="${n}" data-req-element="${esc(el.id)}" data-testid="class-req-${esc(el.id)}">`,
          `0 = no requirement · Triggered by: ${spirits.length ? spirits.join(', ') : 'no spirit defined'}`,
        );
      })
      .join('');
    editorEl.innerHTML = `
      <div class="card-head">
        <div><div class="card-kicker">Class record</div><h3>${esc(c.name || c.id)} <span class="mono dim">${esc(c.id)}</span></h3></div>
        <div class="chips">${c.character && c.character !== 'any' ? elementChip(ctx.store, chars.find((x: any) => x.id === c.character)?.element || '') : '<span class="badge badge-violet">Any hero</span>'}<span class="badge">Tier ${esc(c.tier)}</span></div>
      </div>
      <div class="card-pad section-stack">
        <div class="form-grid cols-2">
          ${field('Class id', `<input type="text" value="${esc(c.id)}" disabled data-testid="class-id">`, 'Ids are permanent. Used by characters and saves.')}
          ${field('Name', `<input type="text" value="${esc(c.name || '')}" data-class-field="name" data-testid="class-name">`)}
          ${field('For hero', `<select data-class-field="character" data-testid="class-character">${options([{ value: 'any', label: 'Any hero' }, ...chars.map((ch: any) => ({ value: ch.id, label: `${ch.name || ch.id} only` }))], ownerVal)}</select>`, 'Base classes belong to one hero; advanced classes usually apply to any hero.')}
          ${field('Tier', `<input type="number" min="0" step="1" value="${esc(c.tier ?? 0)}" data-class-field="tier" data-testid="class-tier">`, 'Higher tiers win when several classes are satisfied.')}
          ${field('Description', `<textarea rows="2" data-class-field="description" data-testid="class-description">${esc(c.description || '')}</textarea>`, '', 'span-full')}
        </div>

        <div>
          <div class="card-kicker">Spirit triggers <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(how many Set spirits of each element are needed)</span></div>
          <div class="form-grid cols-4" data-testid="class-requirements">${reqHtml}</div>
        </div>

        <div>
          <div class="card-kicker">Stat multipliers <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(1 = unchanged)</span></div>
          <div class="form-grid cols-6">
            ${STAT_KEYS.map((key) => field(STAT_LABELS[key], `<input type="number" step="0.01" value="${c.multipliers?.[key] ?? 1}" data-class-mult="${key}" data-testid="class-mult-${key}">`)).join('')}
          </div>
        </div>
        <div>
          <div class="card-kicker">Flat stat bonuses <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(added after the multiplier)</span></div>
          <div class="form-grid cols-6">
            ${STAT_KEYS.map((key) => field(`+ ${STAT_SHORT[key]}`, `<input type="number" step="1" value="${c.bonuses?.[key] ?? 0}" data-class-bonus="${key}" data-testid="class-bonus-${key}">`)).join('')}
          </div>
        </div>

        <div>
          <div class="card-kicker" style="margin-bottom:7px">Abilities granted by this class <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(${(c.abilityIds || []).length} selected)</span></div>
          <div class="form-grid cols-2" data-testid="class-abilities" style="max-height:260px; overflow:auto">${abilityPickerHtml(c)}</div>
        </div>
      </div>
      <div class="editor-actions">
        <div class="left"><span class="dim small">Multipliers and bonuses apply after base + growth.</span></div>
        <div class="right"><button class="btn btn-primary" type="button" id="class-save" data-testid="class-save">Save class</button></div>
      </div>`;
  }

  function refreshList(): void {
    qs(root, '[data-testid="class-list"]')!.innerHTML = listHtml();
    const mapping = qs(root, '[data-testid="class-mapping"]');
    if (mapping) {
      const temp = document.createElement('div');
      temp.innerHTML = mappingHtml(ctx);
      mapping.replaceWith(temp.firstElementChild as Element);
    }
  }

  renderEditor();

  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    const sel = target.closest('[data-class-select]') as HTMLElement | null;
    if (sel) {
      selectedId = sel.dataset.classSelect || selectedId;
      qsa(root, '[data-class-select]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.classSelect === selectedId));
      qs(root, '#class-notice')!.innerHTML = '';
      renderEditor();
      return;
    }
    if (target.closest('#class-add')) {
      const cls = defaultClass(ctx);
      classes.push(cls);
      selectedId = cls.id;
      ctx.store.touch('classes');
      qs(root, '[data-testid="class-list"]')!.innerHTML = listHtml();
      qs(root, '#class-notice')!.innerHTML = '';
      renderEditor();
      return;
    }
    if (target.closest('#class-save')) {
      const btn = target.closest('#class-save') as HTMLButtonElement;
      btn.disabled = true;
      try {
        const res = await ctx.save('classes');
        const ok = showSaveNotice(qs(root, '#class-notice'), res, 'classes.json');
        ctx.toast(ok ? `Saved ${current()?.name || 'class'} to data/classes.json` : 'Saved with validation issues — see the notice', ok ? 'ok' : 'error');
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
    }
  });

  const onField = (ev: Event) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const toggle = target.tagName === 'SELECT' || (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'file'));
    if ((toggle && ev.type !== 'change') || (!toggle && ev.type !== 'input')) return;
    const c = current();
    if (!c) return;
    if (target.dataset.classField) {
      const key = target.dataset.classField;
      c[key] = key === 'tier' ? Math.max(0, Math.round(Number(target.value) || 0)) : target.value;
      ctx.store.touch('classes');
      refreshList();
      return;
    }
    if (target.dataset.classMult) {
      const n = Number(target.value);
      c.multipliers[target.dataset.classMult] = Number.isFinite(n) && target.value !== '' ? n : 1;
      ctx.store.touch('classes');
      return;
    }
    if (target.dataset.classBonus) {
      const n = Number(target.value);
      c.bonuses[target.dataset.classBonus] = Number.isFinite(n) && target.value !== '' ? n : 0;
      ctx.store.touch('classes');
      return;
    }
    if (target.dataset.reqElement) {
      const el = target.dataset.reqElement;
      const n = Math.max(0, Math.round(Number(target.value) || 0));
      if (n > 0) c.requirements[el] = n;
      else delete c.requirements[el];
      ctx.store.touch('classes');
      refreshList();
      return;
    }
  };
  editorEl.addEventListener('input', onField);
  editorEl.addEventListener('change', (ev) => {
    const target = ev.target as HTMLInputElement;
    if (target.dataset.classAbility) {
      const c = current();
      if (!c) return;
      const set = new Set<string>(c.abilityIds || []);
      if (target.checked) set.add(target.dataset.classAbility);
      else set.delete(target.dataset.classAbility);
      c.abilityIds = abilities.map((a: any) => a.id).filter((id: string) => set.has(id));
      ctx.store.touch('classes');
      refreshList();
      return;
    }
    onField(ev);
  });
}
