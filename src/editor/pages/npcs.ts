/** NPCs page: appearance, home + schedule, dialogue branches/conditions, relationships, activity and map placement picker. */
import {
  esc, qs, qsa, options, field, showSaveNotice, parseCommaList, uniqueId, portraitPreview, spritePreview, frameStyle,
  extractLoreLinks, type EditorContext,
} from '../ui';

let selectedId: string | null = null;

const TIME_OPTIONS = [
  { value: '', label: 'any time' },
  { value: 'day', label: 'day' },
  { value: 'dusk', label: 'dusk' },
  { value: 'night', label: 'night' },
];
const FACINGS = ['down', 'left', 'right', 'up'];

function defaultNpc(ctx: EditorContext): any {
  const data = ctx.store.data;
  const id = uniqueId('npc', data.npcs.map((n: any) => n.id));
  const mapIds = Object.keys(ctx.store.maps);
  const mapId = mapIds[0] || 'town';
  const map = ctx.store.maps[mapId];
  const x = Math.max(0, Math.min((map?.width || 20) - 1, (map?.spawn?.x ?? 2) + 1));
  const y = Math.max(0, Math.min((map?.height || 20) - 1, map?.spawn?.y ?? 2));
  return {
    id, name: 'New NPC', title: '', pronouns: '', age: '', appearance: '', bio: '',
    sprite: ctx.store.listKeys('sprite')[0] || 'elder', portrait: ctx.store.listKeys('portrait')[0] || '',
    tags: [],
    home: { mapId, x, y, facing: 'down', label: 'Home' },
    schedule: [],
    dialogue: { default: Object.keys(data.dialogues)[0] || '', branches: [] },
    relationships: [],
    shopId: null,
    activity: { kind: 'none', id: '', label: '', description: '' },
    likes: [], dislikes: [], loreId: '',
  };
}

function dialogueObj(npc: any): { default: string; branches: any[] } {
  if (typeof npc.dialogue === 'string') npc.dialogue = { default: npc.dialogue, branches: [] };
  if (!npc.dialogue || typeof npc.dialogue !== 'object') npc.dialogue = { default: '', branches: [] };
  if (!Array.isArray(npc.dialogue.branches)) npc.dialogue.branches = [];
  return npc.dialogue;
}

function parseCondition(cond: any): { flag: string; notFlag: string; lore: string; timeOfDay: string } {
  const out = { flag: '', notFlag: '', lore: '', timeOfDay: '' };
  const visit = (c: any) => {
    if (!c || typeof c !== 'object') return;
    if (Array.isArray(c.all)) c.all.forEach(visit);
    if (Array.isArray(c.any)) c.any.forEach(visit);
    for (const key of ['flag', 'notFlag', 'lore', 'timeOfDay'] as const) {
      if (typeof c[key] === 'string' && c[key] && !out[key]) out[key] = c[key];
    }
  };
  visit(cond);
  return out;
}

function conditionSummary(cond: any): string {
  if (!cond) return 'always';
  if (Array.isArray(cond.all)) return cond.all.map(conditionSummary).join(' AND ');
  if (Array.isArray(cond.any)) return cond.any.map(conditionSummary).join(' OR ');
  const parts: string[] = [];
  if (cond.flag) parts.push(`flag ${cond.flag}`);
  if (cond.notFlag) parts.push(`no flag ${cond.notFlag}`);
  if (cond.lore) parts.push(`lore ${cond.lore}`);
  if (cond.timeOfDay) parts.push(`time ${cond.timeOfDay}`);
  if (cond.variable) parts.push(`var ${cond.variable}`);
  return parts.length ? parts.join(' AND ') : 'custom';
}

function buildCondition(row: HTMLElement): any {
  const get = (key: string) => (qs<HTMLInputElement>(row, `[data-branch-field="${key}"]`)?.value || '').trim();
  const parts: any[] = [];
  if (get('flag')) parts.push({ flag: get('flag') });
  if (get('notFlag')) parts.push({ notFlag: get('notFlag') });
  if (get('lore')) parts.push({ lore: get('lore') });
  if (get('timeOfDay')) parts.push({ timeOfDay: get('timeOfDay') });
  if (!parts.length) return undefined;
  return parts.length === 1 ? parts[0] : { all: parts };
}

function stripLore(text: string): string {
  return String(text || '').replace(/\[\[([^\]]+)\]\]/g, (_m, inner: string) => {
    const bar = inner.indexOf('|');
    return (bar >= 0 ? inner.slice(0, bar) : inner).trim() || inner;
  });
}

function entityIds(ctx: EditorContext): string[] {
  const out: string[] = [];
  for (const map of Object.values(ctx.store.maps) as any[]) for (const ent of map?.entities || []) if (ent?.id && !out.includes(ent.id)) out.push(ent.id);
  return out;
}

// ---------------------------------------------------------------------------
// Dialogue tree preview
// ---------------------------------------------------------------------------
function nodeCard(ctx: EditorContext, id: string, depth: number, seen: Set<string>): string {
  const dialogues = ctx.store.data.dialogues;
  if (!id) return `<div class="dlg-node"><span class="dim small">No dialogue set.</span></div>`;
  const node = dialogues[id];
  if (!node) return `<div class="dlg-node" data-testid="dlg-tree-missing"><span class="badge badge-red">missing</span> <span class="mono">${esc(id)}</span></div>`;
  if (seen.has(id)) return `<div class="dlg-node"><span class="mono">${esc(id)}</span> <span class="dim small">(loops back here)</span></div>`;
  const nextSeen = new Set(seen);
  nextSeen.add(id);
  const choices = (node.choices || []).map((c: any) => {
    const cond = c.condition ? ` <span class="badge badge-gold">if ${esc(conditionSummary(c.condition))}</span>` : '';
    const target = c.scene ? `<span class="badge badge-violet">runs scene ${esc(c.scene)}</span>` : c.next ? `<span class="mono">${esc(c.next)}</span>` : '<span class="dim">closes</span>';
    const child = c.next && depth < 3 && !c.scene ? nodeCard(ctx, c.next, depth + 1, nextSeen) : '';
    return `<div class="dlg-edge"><b>“${esc(stripLore(c.text || ''))}”</b>${cond} → ${target}${child}</div>`;
  }).join('');
  const nextHtml = node.next && !(node.choices || []).length && depth < 3
    ? `<div class="dlg-edge">continues → ${nodeCard(ctx, node.next, depth + 1, nextSeen)}</div>`
    : '';
  const sceneHtml = node.scene ? `<div class="dlg-edge">on close → <span class="badge badge-violet">runs scene ${esc(node.scene)}</span></div>` : '';
  return `<div class="dlg-node" data-testid="dlg-node-${esc(id)}">
    <div class="dlg-node-head"><span class="dlg-node-id">${esc(id)}</span>${node.speaker ? `<span class="badge">${esc(node.speaker)}</span>` : ''}${node.portrait ? `<span class="badge">${esc(node.portrait)}</span>` : ''}</div>
    ${(node.pages || []).map((p: string) => `<p>${esc(stripLore(p))}</p>`).join('')}
    ${choices}${nextHtml}${sceneHtml}
  </div>`;
}

function dialogueTreeHtml(ctx: EditorContext, npc: any): string {
  const obj = dialogueObj(npc);
  const roots: { label: string; when: string; id: string }[] = [];
  if (obj.default) roots.push({ label: 'Default', when: 'always', id: obj.default });
  obj.branches.forEach((b, i) => {
    if (b?.dialogue) roots.push({ label: `Branch ${i + 1}`, when: conditionSummary(b.condition), id: b.dialogue });
  });
  if (!roots.length) return `<div class="empty-state"><strong>No dialogue selected.</strong>Pick a default dialogue above.</div>`;
  return roots
    .map(
      (r) => `<div class="dlg-node root" style="padding:10px">
        <div class="dlg-node-head"><span class="badge badge-gold">${esc(r.label)}</span><span class="badge badge-blue">when ${esc(r.when)}</span><span class="dim small">checked top to bottom; first match wins</span></div>
        ${nodeCard(ctx, r.id, 0, new Set())}
      </div>`,
    )
    .join('');
}

// ---------------------------------------------------------------------------
// Map picker
// ---------------------------------------------------------------------------
function mapPickerHtml(ctx: EditorContext, npc: any): string {
  const map = ctx.store.maps[npc.home?.mapId];
  if (!map) return `<div class="map-picker-empty">Choose a home map to place this NPC.</div>`;
  const C = 22;
  const ts = ctx.store.asset('tileset', map.tileset);
  const tsUrl = ts ? ctx.store.assetUrl(ts.path) : '';
  const cols = ts ? Math.max(1, Number(ts.columns) || 1) : 1;
  const rows = ts ? Math.max(1, Number(ts.rows) || 1) : 1;
  const layer = map.layers?.ground || [];
  const detail = map.layers?.detail || [];
  const overlay = map.layers?.overlay || [];
  const tileStyle = (tileId: string | null | undefined): string => {
    if (!ts || !tileId) return '';
    const def = ts.tiles?.[tileId];
    if (!def) return '';
    const col = def.index % cols;
    const row = Math.floor(def.index / cols);
    const posX = cols > 1 ? (col / (cols - 1)) * 100 : 0;
    const posY = rows > 1 ? (row / (rows - 1)) * 100 : 0;
    return `background-image:url('${tsUrl}');background-size:${cols * 100}% ${rows * 100}%;background-position:${posX}% ${posY}%;`;
  };
  const cells: string[] = [];
  const hits: string[] = [];
  for (let y = 0; y < map.height; y++) {
    for (let x = 0; x < map.width; x++) {
      const i = y * map.width + x;
      const tileId = overlay[i] || detail[i] || layer[i] || null;
      if (tileId) cells.push(`<div class="map-picker-cell" style="left:${x * C}px;top:${y * C}px;width:${C}px;height:${C}px;${tileStyle(tileId)}"></div>`);
      hits.push(`<button class="map-picker-hit" type="button" data-map-pick="${x},${y}" data-testid="map-pick-${x}-${y}" title="Place at (${x}, ${y})" style="left:${x * C}px;top:${y * C}px;width:${C}px;height:${C}px"></button>`);
    }
  }
  const pins = ctx.store.data.npcs
    .filter((n: any) => n.id !== npc.id && n.home?.mapId === npc.home.mapId && n.home)
    .map(
      (n: any) => `<div class="map-pin other" style="left:${n.home.x * C + C / 2}px;top:${n.home.y * C + C}px"><span class="pin-body"></span><span class="pin-label">${esc(n.name || n.id)}</span></div>`,
    )
    .join('');
  const selectedPin = `<div class="map-pin selected" data-testid="map-pin-home" style="left:${(npc.home.x || 0) * C + C / 2}px;top:${(npc.home.y || 0) * C + C}px"><span class="pin-body"></span><span class="pin-label">${esc(npc.name || npc.id)}</span></div>`;
  return `<div class="map-picker" data-map-id="${esc(map.id)}" style="width:${map.width * C}px;height:${map.height * C}px" data-testid="map-picker">
    ${cells.join('')}${hits.join('')}${pins}${selectedPin}
  </div>`;
}

function syncNpcEntities(ctx: EditorContext, npc: any): string[] {
  const touched: string[] = [];
  const store = ctx.store;
  for (const [mapId, map] of Object.entries(store.maps) as [string, any][]) {
    if (!Array.isArray(map.entities)) map.entities = [];
    const ents: any[] = map.entities;
    const idx = ents.findIndex((e) => e && (e.npcId === npc.id || e.id === `npc_${npc.id}`));
    if (mapId === npc.home?.mapId) {
      let ent = idx >= 0 ? ents[idx] : null;
      if (!ent) {
        ent = { id: `npc_${npc.id}`, kind: 'npc', npcId: npc.id };
        ents.push(ent);
      }
      const before = JSON.stringify(ent);
      Object.assign(ent, {
        id: ent.id || `npc_${npc.id}`,
        kind: 'npc',
        npcId: npc.id,
        name: npc.name || npc.id,
        title: npc.title || '',
        x: Number(npc.home.x) || 0,
        y: Number(npc.home.y) || 0,
        facing: npc.home.facing || 'down',
        sprite: npc.sprite,
        portrait: npc.portrait || undefined,
        dialogue: npc.dialogue,
      });
      if (!ent.portrait) delete ent.portrait;
      if (JSON.stringify(ent) !== before) {
        store.touch(`maps/${mapId}`);
        if (!touched.includes(mapId)) touched.push(mapId);
      }
    } else if (idx >= 0) {
      ents.splice(idx, 1);
      store.touch(`maps/${mapId}`);
      if (!touched.includes(mapId)) touched.push(mapId);
    }
  }
  return touched;
}

// ---------------------------------------------------------------------------
// Editor markup
// ---------------------------------------------------------------------------
function npcEditorHtml(ctx: EditorContext, npc: any): string {
  const d = ctx.store.data;
  const obj = dialogueObj(npc);
  const dialogues = d.dialogues || {};
  const dialogueIds = Object.keys(dialogues);
  const maps = ctx.store.maps;
  const sprites = ctx.store.listKeys('sprite');
  const portraits = ctx.store.listKeys('portrait');
  const mapOpts = Object.entries(maps).map(([id, m]: [string, any]) => ({ value: id, label: `${m?.name || id} (${id})` }));
  const loreOpts = [{ value: '', label: '— None —' }, ...d.lore.map((l: any) => ({ value: l.id, label: `${l.title || l.id} (${l.category || 'Lore'})` }))];
  const factionLore = d.lore.filter((l: any) => l.category === 'Factions');
  const shopOpts = [{ value: '', label: '— None —' }, ...d.shops.map((s: any) => ({ value: s.id, label: `${s.name || s.id} (${s.id})` }))];
  const inns = ctx.store.project.inns || [];
  const quests = d.story?.quests || [];
  if (!npc.home) npc.home = { mapId: Object.keys(maps)[0] || 'town', x: 0, y: 0, facing: 'down', label: '' };
  if (!npc.activity) npc.activity = { kind: 'none', id: '', label: '', description: '' };
  if (!Array.isArray(npc.schedule)) npc.schedule = [];
  if (!Array.isArray(npc.relationships)) npc.relationships = [];

  const scheduleRows = npc.schedule
    .map(
      (row: any, i: number) => `<div class="row-card" data-sched-row="${i}">
        <span class="row-index">${i + 1}</span>
        ${field('From', `<input type="time" value="${esc(row.from || '08:00')}" data-sched-field="from" data-sched-index="${i}" data-testid="npc-sched-from-${i}">`, '', 'narrow')}
        ${field('To', `<input type="time" value="${esc(row.to || '18:00')}" data-sched-field="to" data-sched-index="${i}" data-testid="npc-sched-to-${i}">`, '', 'narrow')}
        ${field('Map', `<select data-sched-field="mapId" data-sched-index="${i}" data-testid="npc-sched-map-${i}">${options(mapOpts, row.mapId || npc.home.mapId)}</select>`)}
        ${field('x', `<input type="number" min="0" step="1" value="${esc(row.x ?? 0)}" data-sched-field="x" data-sched-index="${i}" data-testid="npc-sched-x-${i}">`, '', 'narrow')}
        ${field('y', `<input type="number" min="0" step="1" value="${esc(row.y ?? 0)}" data-sched-field="y" data-sched-index="${i}" data-testid="npc-sched-y-${i}">`, '', 'narrow')}
        ${field('Facing', `<select data-sched-field="facing" data-sched-index="${i}">${options(FACINGS.map((f) => ({ value: f, label: f })), row.facing || 'down')}</select>`, '', 'narrow')}
        ${field('Activity', `<input type="text" value="${esc(row.activity || '')}" data-sched-field="activity" data-sched-index="${i}" data-testid="npc-sched-activity-${i}" placeholder="What is the NPC doing?">`)}
        <div class="row-actions"><button class="btn btn-icon btn-danger" type="button" data-sched-remove="${i}" title="Remove">✕</button></div>
      </div>`,
    )
    .join('');

  const branchRows = obj.branches
    .map((b: any, i: number) => {
      const cond = parseCondition(b.condition);
      return `<div class="row-card" data-branch-row="${i}">
        <span class="row-index">${i + 1}</span>
        ${field('If flag is set', `<input type="text" value="${esc(cond.flag)}" data-branch-field="flag" data-branch-index="${i}" data-testid="npc-branch-flag-${i}" placeholder="e.g. boss_down">`)}
        ${field('If flag is NOT set', `<input type="text" value="${esc(cond.notFlag)}" data-branch-field="notFlag" data-branch-index="${i}" data-testid="npc-branch-notflag-${i}" placeholder="e.g. quest_accepted">`)}
        ${field('If lore is known', `<select data-branch-field="lore" data-branch-index="${i}" data-testid="npc-branch-lore-${i}">${options(loreOpts, cond.lore)}</select>`)}
        ${field('Time of day', `<select data-branch-field="timeOfDay" data-branch-index="${i}" data-testid="npc-branch-time-${i}">${options(TIME_OPTIONS, cond.timeOfDay)}</select>`)}
        ${field('Then play dialogue', `<select data-branch-field="dialogue" data-branch-index="${i}" data-testid="npc-branch-dialogue-${i}">${options(dialogueIds.map((id) => ({ value: id, label: `${id} — ${dialogues[id]?.speaker || 'Narrator'}` })), b.dialogue || '', '— Pick dialogue —')}</select>`)}
        <div class="row-actions">
          <button class="btn btn-icon btn-ghost" type="button" data-branch-up="${i}" title="Higher priority" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn btn-icon btn-ghost" type="button" data-branch-down="${i}" title="Lower priority" ${i === obj.branches.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn btn-icon btn-danger" type="button" data-branch-remove="${i}" title="Remove branch">✕</button>
        </div>
      </div>`;
    })
    .join('');

  const relationshipRows = npc.relationships
    .map((rel: any, i: number) => {
      const kind = rel.npcId ? 'npc' : 'faction';
      const targetOpts = kind === 'npc'
        ? d.npcs.filter((n: any) => n.id !== npc.id).map((n: any) => ({ value: n.id, label: `${n.name || n.id} (${n.id})` }))
        : factionLore.map((l: any) => ({ value: l.id, label: `${l.title || l.id} (${l.id})` }));
      const currentVal = (kind === 'npc' ? rel.npcId : rel.factionId) || '';
      return `<div class="row-card" data-rel-row="${i}">
        <span class="row-index">${i + 1}</span>
        ${field('Relates to', `<select data-rel-field="kind" data-rel-index="${i}" data-testid="npc-rel-kind-${i}">${options([{ value: 'npc', label: 'Another NPC' }, { value: 'faction', label: 'Faction (lore)' }], kind)}</select>`)}
        ${field('Target', `<select data-rel-field="target" data-rel-index="${i}" data-testid="npc-rel-target-${i}">${options(targetOpts, currentVal, targetOpts.length ? undefined : '— None available —')}</select>`)}
        ${field('Relationship', `<input type="text" value="${esc(rel.relation || '')}" data-rel-field="relation" data-rel-index="${i}" data-testid="npc-rel-relation-${i}" placeholder="e.g. old friend">`)}
        ${field('Notes', `<input type="text" value="${esc(rel.notes || '')}" data-rel-field="notes" data-rel-index="${i}" data-testid="npc-rel-notes-${i}" placeholder="Context for the writer">`)}
        <div class="row-actions"><button class="btn btn-icon btn-danger" type="button" data-rel-remove="${i}" title="Remove relationship">✕</button></div>
      </div>`;
    })
    .join('');

  const act = npc.activity || { kind: 'none', id: '', label: '', description: '' };

  return `
    <div class="card-head">
      <div><div class="card-kicker">NPC record</div><h3>${esc(npc.name || npc.id)} <span class="mono dim">${esc(npc.id)}</span></h3></div>
      <div class="chips"><span class="badge badge-gold">${esc(npc.home.mapId || 'no map')} (${esc(npc.home.x ?? '?')}, ${esc(npc.home.y ?? '?')})</span>${npc.title ? `<span class="badge">${esc(npc.title)}</span>` : ''}</div>
    </div>
    <div class="card-pad section-stack">
      <div class="form-grid cols-3">
        ${field('NPC id', `<input type="text" value="${esc(npc.id)}" disabled data-testid="npc-id">`, 'Entity id in maps: npc_' + npc.id)}
        ${field('Name', `<input type="text" value="${esc(npc.name || '')}" data-npc-field="name" data-testid="npc-name">`)}
        ${field('Title', `<input type="text" value="${esc(npc.title || '')}" data-npc-field="title" data-testid="npc-title">`)}
        ${field('Pronouns', `<input type="text" value="${esc(npc.pronouns || '')}" data-npc-field="pronouns" data-testid="npc-pronouns" placeholder="she/her">`)}
        ${field('Age', `<input type="text" value="${esc(npc.age || '')}" data-npc-field="age" data-testid="npc-age" placeholder="forties">`)}
        ${field('Tags', `<input type="text" value="${esc((npc.tags || []).join(', '))}" data-npc-field="tags" data-testid="npc-tags" placeholder="merchant, shop">`)}
        ${field('Appearance', `<textarea rows="2" data-npc-field="appearance" data-testid="npc-appearance">${esc(npc.appearance || '')}</textarea>`, '', 'span-3')}
        ${field('Biography', `<textarea rows="2" data-npc-field="bio" data-testid="npc-bio">${esc(npc.bio || '')}</textarea>`, '', 'span-3')}
        ${field('Personal lore entry', `<select data-npc-field="loreId" data-testid="npc-lore">${options(loreOpts, npc.loreId || '')}</select>`, '', 'span-2')}
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head"><h3>Appearance &amp; sprite</h3><span class="card-note">Sprite keys come from data/art-manifest.json</span></div>
        <div class="card-pad">
          <div class="art-preview-row">
            <div id="npc-portrait-preview">${npc.portrait ? portraitPreview(ctx.store, npc.portrait) : `<div class="portrait-preview empty">No portrait</div>`}</div>
            <div id="npc-sprite-preview">${spritePreview(ctx.store, npc.sprite)}</div>
            <div class="form-grid cols-2" style="flex:1; min-width:260px">
              ${field('Sprite key', `<select data-npc-field="sprite" data-testid="npc-sprite">${options(sprites.map((s) => ({ value: s, label: s })), npc.sprite, '— None —')}</select>`)}
              ${field('Portrait key', `<select data-npc-field="portrait" data-testid="npc-portrait">${options(portraits.map((p) => ({ value: p, label: p })), npc.portrait || '', '— None —')}</select>`)}
            </div>
          </div>
        </div>
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head"><div><div class="card-kicker">Home &amp; schedule</div><h3>Where the NPC lives and stands</h3></div><span class="card-note">Times use 24h HH:MM</span></div>
        <div class="card-pad">
          <div class="form-grid cols-4">
            ${field('Home map', `<select data-home-field="mapId" data-testid="npc-home-map">${options(mapOpts, npc.home.mapId)}</select>`)}
            ${field('Home x', `<input type="number" min="0" step="1" value="${esc(npc.home.x ?? 0)}" data-home-field="x" data-testid="npc-home-x">`)}
            ${field('Home y', `<input type="number" min="0" step="1" value="${esc(npc.home.y ?? 0)}" data-home-field="y" data-testid="npc-home-y">`)}
            ${field('Facing', `<select data-home-field="facing" data-testid="npc-home-facing">${options(FACINGS.map((f) => ({ value: f, label: f })), npc.home.facing || 'down')}</select>`)}
            ${field('Home label', `<input type="text" value="${esc(npc.home.label || '')}" data-home-field="label" data-testid="npc-home-label" placeholder="e.g. Copper Kettle stall">`, '', 'span-2')}
          </div>
          <div class="pick-summary"><strong>Map placement picker</strong><span>Click any tile on the map to set the home position. The pin marks this NPC; blue pins are other NPCs.</span></div>
          <div class="map-picker-wrap" id="npc-map-picker" data-testid="npc-map-picker">${mapPickerHtml(ctx, npc)}</div>

          <div class="card-kicker" style="margin:14px 0 8px">Schedule by time of day</div>
          <div class="row-list" data-testid="npc-schedule">${scheduleRows || '<div class="script-empty">No schedule rows yet. The NPC stays at home all day. Add rows for other times or places.</div>'}</div>
          <button class="btn btn-small" type="button" data-action="sched-add" data-testid="npc-sched-add" style="margin-top:8px">+ Add schedule row</button>
        </div>
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head"><div><div class="card-kicker">Dialogue</div><h3>Dialogue tree &amp; branches</h3></div><span class="card-note">${obj.branches.length} conditional branch${obj.branches.length === 1 ? '' : 'es'}</span></div>
        <div class="card-pad">
          <div class="form-grid cols-2">
            ${field('Default dialogue', `<select data-dialogue-default data-testid="npc-dialogue-default">${options(dialogueIds.map((id) => ({ value: id, label: `${id} — ${dialogues[id]?.speaker || 'Narrator'}` })), obj.default || '', '— None —')}</select>`, 'Played when no branch matches.')}
          </div>
          <div class="card-kicker" style="margin:12px 0 8px">Conditional branches <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(first matching branch wins; conditions combine with AND)</span></div>
          <div class="row-list" data-testid="npc-branches">${branchRows || '<div class="script-empty">No branches yet. Add one to react to flags or known lore.</div>'}</div>
          <button class="btn btn-small" type="button" data-action="branch-add" data-testid="npc-branch-add" style="margin-top:8px">+ Add branch</button>

          <div class="card-kicker" style="margin:14px 0 8px">Dialogue tree preview <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(built from data/dialogues.json)</span></div>
          <div class="dialogue-tree" data-testid="npc-dialogue-tree">${dialogueTreeHtml(ctx, npc)}</div>
        </div>
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head"><div><div class="card-kicker">Relationships</div><h3>NPCs &amp; factions</h3></div><span class="card-note">Factions are lore entries in the Factions category</span></div>
        <div class="card-pad">
          <div class="row-list" data-testid="npc-relationships">${relationshipRows || '<div class="script-empty">No relationships yet.</div>'}</div>
          <button class="btn btn-small" type="button" data-action="rel-add" data-testid="npc-rel-add" style="margin-top:8px">+ Add relationship</button>
        </div>
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head"><div><div class="card-kicker">Shop &amp; side activity</div><h3>What this NPC offers</h3></div></div>
        <div class="card-pad">
          <div class="form-grid cols-3">
            ${field('Shop link', `<select data-npc-field="shopId" data-testid="npc-shop">${options(shopOpts, npc.shopId || '')}</select>`, 'The shop opened by dialogue choices or a door.')}
            ${field('Activity kind', `<select data-activity-field="kind" data-testid="npc-activity-kind">${options([{ value: 'none', label: 'None' }, { value: 'shop', label: 'Shop' }, { value: 'inn', label: 'Inn' }, { value: 'quest', label: 'Quest' }, { value: 'side', label: 'Side activity' }], act.kind || 'none')}</select>`)}
            <div id="npc-activity-id-wrap">${activityIdField(ctx, act, inns, quests, d.shops)}</div>
            ${field('Activity label', `<input type="text" value="${esc(act.label || '')}" data-activity-field="label" data-testid="npc-activity-label" placeholder="Shown in menus and docs">`)}
            ${field('Activity description', `<textarea rows="2" data-activity-field="description" data-testid="npc-activity-description">${esc(act.description || '')}</textarea>`, '', 'span-2')}
          </div>
        </div>
      </div>

      <div class="form-grid cols-2">
        ${field('Likes', `<input type="text" value="${esc((npc.likes || []).join(', '))}" data-npc-field="likes" data-testid="npc-likes" placeholder="quiet mornings, herb tea">`, 'Comma separated.')}
        ${field('Dislikes', `<input type="text" value="${esc((npc.dislikes || []).join(', '))}" data-npc-field="dislikes" data-testid="npc-dislikes" placeholder="the wrong bell, haste">`, 'Comma separated.')}
      </div>
    </div>
    <div class="editor-actions">
      <div class="left"><span class="dim small">Saving writes data/npcs.json and syncs the matching map entity (position, sprite, dialogue).</span></div>
      <div class="right"><button class="btn btn-primary" type="button" id="npc-save" data-testid="npc-save">Save NPC</button></div>
    </div>`;
}

function activityIdField(ctx: EditorContext, act: any, inns: any[], quests: any[], shops: any[]): string {
  const kind = act?.kind || 'none';
  if (kind === 'shop') {
    return field('Shop', `<select data-activity-field="id" data-testid="npc-activity-id">${options(shops.map((s: any) => ({ value: s.id, label: `${s.name || s.id} (${s.id})` })), act.id || '', '— Pick a shop —')}</select>`);
  }
  if (kind === 'inn') {
    return field('Inn', `<select data-activity-field="id" data-testid="npc-activity-id">${options(inns.map((i: any) => ({ value: i.id, label: `${i.name || i.id} (${i.id})` })), act.id || '', '— Pick an inn —')}</select>`);
  }
  if (kind === 'quest') {
    return field('Quest', `<select data-activity-field="id" data-testid="npc-activity-id">${options(quests.map((q: any) => ({ value: q.id, label: `${q.title || q.id} (${q.id})` })), act.id || '', '— Pick a quest —')}</select>`);
  }
  if (kind === 'side') {
    return field('Side activity id', `<input type="text" value="${esc(act.id || '')}" data-activity-field="id" data-testid="npc-activity-id" placeholder="e.g. tea_gossip">`);
  }
  return field('Activity link', `<input type="text" value="" disabled placeholder="Choose a kind first">`, '', '');
}

// ---------------------------------------------------------------------------
// Page renderer
// ---------------------------------------------------------------------------
export function renderNpcsPage(root: HTMLElement, ctx: EditorContext): void {
  const data = ctx.store.data;
  const npcs: any[] = data.npcs;
  if (!npcs.length) {
    const n = defaultNpc(ctx);
    npcs.push(n);
    selectedId = n.id;
    ctx.store.touch('npcs');
  }
  if (!selectedId || !npcs.some((n: any) => n.id === selectedId)) selectedId = npcs[0].id;

  const current = () => npcs.find((n: any) => n.id === selectedId);

  const listHtml = () => {
    const sorted = [...npcs];
    return sorted
      .map((n: any) => {
        const sprite = ctx.store.asset('sprite', n.sprite);
        const thumb = sprite
          ? `<span class="side-thumb"><span class="sprite-frame" style="${frameStyle(sprite, ctx.store.assetUrl(sprite.path), 0, 0, 34, 34)}"></span></span>`
          : `<span class="side-thumb">${esc(String(n.name || n.id).slice(0, 1).toUpperCase())}</span>`;
        return `<button class="side-item ${n.id === selectedId ? 'active' : ''}" data-npc-select="${esc(n.id)}" data-testid="npc-item-${esc(n.id)}">
          ${thumb}
          <span style="min-width:0"><strong data-npc-list-name="${esc(n.id)}">${esc(n.name || n.id)}</strong><small>${esc(n.id)} · ${esc(n.title || n.home?.mapId || '')}</small></span>
        </button>`;
      })
      .join('');
  };

  root.innerHTML = `
    <div class="page-intro">
      <p>Create villagers, merchants and quest givers. Each NPC has a sprite, a home on the map, a time-of-day schedule, dialogue branches on flags and lore, relationships, an activity link, likes and dislikes.</p>
      <div class="badge badge-gold">data/npcs.json</div>
    </div>
    <div class="ed-grid ed-grid-wide">
      <div class="card">
        <div class="card-head"><div><div class="card-kicker">Cast</div><h3>NPCs</h3></div><span class="badge">${npcs.length}</span></div>
        <div class="side-list" data-testid="npc-list">${listHtml()}</div>
        <button class="btn btn-small side-add" id="npc-add" data-testid="npc-add">+ New NPC</button>
      </div>
      <div class="section-stack">
        <div id="npc-notice"></div>
        <div class="card" id="npc-editor"></div>
      </div>
    </div>`;

  const editorEl = qs<HTMLElement>(root, '#npc-editor')!;
  const noticeEl = qs<HTMLElement>(root, '#npc-notice')!;

  function refreshList(): void {
    const list = qs(root, '[data-testid="npc-list"]');
    if (list) list.innerHTML = listHtml();
    const n = current();
    if (n) {
      const nameEl = qs(root, `[data-npc-list-name="${CSS.escape(n.id)}"]`);
      if (nameEl) nameEl.textContent = n.name || n.id;
    }
  }

  function renderEditor(): void {
    const n = current();
    if (!n) return;
    editorEl.innerHTML = npcEditorHtml(ctx, n);
  }

  function refreshMapPicker(): void {
    const n = current();
    const wrap = qs<HTMLElement>(root, '#npc-map-picker');
    if (n && wrap) wrap.innerHTML = mapPickerHtml(ctx, n);
  }

  function updateHeader(): void {
    const n = current();
    if (!n) return;
    const heading = qs(editorEl, '.card-head h3');
    if (heading) heading.innerHTML = `${esc(n.name || n.id)} <span class="mono dim">${esc(n.id)}</span>`;
    const chips = qs(editorEl, '.card-head .chips');
    if (chips) chips.innerHTML = `<span class="badge badge-gold">${esc(n.home?.mapId || 'no map')} (${esc(n.home?.x ?? '?')}, ${esc(n.home?.y ?? '?')})</span>${n.title ? `<span class="badge">${esc(n.title)}</span>` : ''}`;
  }

  function refreshTree(): void {
    const n = current();
    const box = qs(editorEl, '[data-testid="npc-dialogue-tree"]');
    if (n && box) box.innerHTML = dialogueTreeHtml(ctx, n);
  }

  renderEditor();

  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    const sel = target.closest('[data-npc-select]') as HTMLElement | null;
    if (sel) {
      selectedId = sel.dataset.npcSelect || selectedId;
      qsa(root, '[data-npc-select]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.npcSelect === selectedId));
      noticeEl.innerHTML = '';
      renderEditor();
      return;
    }
    if (target.closest('#npc-add')) {
      const n = defaultNpc(ctx);
      npcs.push(n);
      selectedId = n.id;
      ctx.store.touch('npcs');
      noticeEl.innerHTML = '';
      refreshList();
      renderEditor();
      return;
    }
    const n = current();
    if (!n) return;

    const pick = target.closest('[data-map-pick]') as HTMLElement | null;
    if (pick) {
      const [px, py] = (pick.dataset.mapPick || '').split(',').map(Number);
      if (Number.isFinite(px) && Number.isFinite(py)) {
        n.home.x = px;
        n.home.y = py;
        const xi = qs<HTMLInputElement>(editorEl, '[data-testid="npc-home-x"]');
        const yi = qs<HTMLInputElement>(editorEl, '[data-testid="npc-home-y"]');
        if (xi) xi.value = String(px);
        if (yi) yi.value = String(py);
        ctx.store.touch('npcs');
        refreshMapPicker();
        updateHeader();
      }
      return;
    }

    const actionEl = target.closest('[data-action]') as HTMLElement | null;
    const action = actionEl?.dataset.action || '';
    if (action === 'sched-add') {
      n.schedule.push({ from: '08:00', to: '18:00', mapId: n.home.mapId, x: n.home.x, y: n.home.y, facing: n.home.facing || 'down', activity: 'Daily routine' });
      ctx.store.touch('npcs');
      renderEditor();
      return;
    }
    const schedRem = target.closest('[data-sched-remove]') as HTMLElement | null;
    if (schedRem) {
      n.schedule.splice(Number(schedRem.dataset.schedRemove), 1);
      ctx.store.touch('npcs');
      renderEditor();
      return;
    }
    if (action === 'branch-add') {
      const obj = dialogueObj(n);
      obj.branches.push({ condition: { flag: 'new_flag' }, dialogue: Object.keys(data.dialogues)[0] || '' });
      ctx.store.touch('npcs');
      renderEditor();
      return;
    }
    const brUp = target.closest('[data-branch-up]') as HTMLElement | null;
    const brDown = target.closest('[data-branch-down]') as HTMLElement | null;
    const brRem = target.closest('[data-branch-remove]') as HTMLElement | null;
    if (brUp || brDown || brRem) {
      const obj = dialogueObj(n);
      const i = Number((brUp || brDown || brRem)!.dataset[brUp ? 'branchUp' : brDown ? 'branchDown' : 'branchRemove']);
      if (brUp && i > 0) [obj.branches[i - 1], obj.branches[i]] = [obj.branches[i], obj.branches[i - 1]];
      else if (brDown && i < obj.branches.length - 1) [obj.branches[i + 1], obj.branches[i]] = [obj.branches[i], obj.branches[i + 1]];
      else if (brRem) obj.branches.splice(i, 1);
      ctx.store.touch('npcs');
      renderEditor();
      return;
    }
    if (action === 'rel-add') {
      const other = data.npcs.find((x: any) => x.id !== n.id);
      n.relationships.push({ npcId: other?.id || '', relation: '', notes: '' });
      ctx.store.touch('npcs');
      renderEditor();
      return;
    }
    const relRem = target.closest('[data-rel-remove]') as HTMLElement | null;
    if (relRem) {
      n.relationships.splice(Number(relRem.dataset.relRemove), 1);
      ctx.store.touch('npcs');
      renderEditor();
      return;
    }

    if (target.closest('#npc-save')) {
      const btn = target.closest('#npc-save') as HTMLButtonElement;
      btn.disabled = true;
      try {
        syncNpcEntities(ctx, n);
        ctx.store.touch('npcs');
        const res = await ctx.save('npcs');
        const touchedMaps = [...ctx.store.dirty].filter((name) => name.startsWith('maps/'));
        const mapResults: { id: string; res: any }[] = [];
        for (const name of touchedMaps) {
          const mapRes = await ctx.save(name);
          mapResults.push({ id: name, res: mapRes });
        }
        const mapLabel = touchedMaps.map((m) => m.slice(5)).join(', ');
        const ok = showSaveNotice(noticeEl, res, 'npcs.json', mapLabel ? `Map entity synced on ${mapLabel}` : undefined);
        const mapErrors: any[] = mapResults.flatMap((m) => (m.res.validation?.errors || []).filter((i: any) => i.severity === 'error'));
        if (mapErrors.length) {
          noticeEl.innerHTML += `<div class="notice notice-error"><strong>Map entity saved, but the map file has validation errors.</strong><div class="issue-list">${mapErrors.map((i: any) => `<div class="issue"><span class="badge badge-red">error</span><code>${esc(i.file)}</code><code>${esc(i.field)}</code><span>${esc(i.message)}</span></div>`).join('')}</div></div>`;
        }
        ctx.toast(ok && !mapErrors.length ? `Saved ${n.name || n.id} to data/npcs.json and synced the map` : 'Saved with validation issues — see the notice', ok && !mapErrors.length ? 'ok' : 'error');
        updateHeader();
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
    }
  });

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------
  const onEdit = (ev: Event) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    // Text/number/time fields use input events; selects and checkboxes use change events.
    // This avoids duplicate handling and re-rendering a list on blur before a click lands.
    const toggle = target.tagName === 'SELECT' || (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'file'));
    if ((toggle && ev.type !== 'change') || (!toggle && ev.type !== 'input')) return;
    const n = current();
    if (!n) return;
    const isCheckbox = target.type === 'checkbox';

    if (target.dataset.npcField) {
      const key = target.dataset.npcField;
      if (key === 'tags' || key === 'likes' || key === 'dislikes') n[key] = parseCommaList(target.value);
      else if (key === 'shopId' || key === 'loreId') n[key] = target.value || null;
      else n[key] = target.value;
      if (key === 'sprite' || key === 'portrait') {
        const sp = qs(editorEl, '#npc-sprite-preview');
        const pp = qs(editorEl, '#npc-portrait-preview');
        if (sp) sp.innerHTML = spritePreview(ctx.store, n.sprite);
        if (pp) pp.innerHTML = n.portrait ? portraitPreview(ctx.store, n.portrait) : `<div class="portrait-preview empty">No portrait</div>`;
        refreshList();
      }
      if (key === 'name' || key === 'title') {
        refreshList();
        updateHeader();
        const pinLabel = qs(editorEl, '[data-testid="map-pin-home"] .pin-label');
        if (pinLabel) pinLabel.textContent = n.name || n.id;
      }
      ctx.store.touch('npcs');
      return;
    }

    if (target.dataset.dialogueDefault !== undefined) {
      dialogueObj(n).default = target.value;
      ctx.store.touch('npcs');
      refreshTree();
      const count = qs(editorEl, '.card-head .card-note');
      // only the dialogue section card-note mentions branches; update via render-safe query
      qsa(editorEl, '.card-head .card-note').forEach((el) => {
        if (el.textContent?.includes('conditional branch')) el.textContent = `${dialogueObj(n).branches.length} conditional branch${dialogueObj(n).branches.length === 1 ? '' : 'es'}`;
      });
      void count;
      return;
    }

    if (target.dataset.homeField) {
      const key = target.dataset.homeField;
      if (key === 'mapId') {
        const prevMap = ctx.store.maps[n.home.mapId];
        n.home.mapId = target.value;
        const nextMap = ctx.store.maps[n.home.mapId];
        const inside = nextMap && n.home.x >= 0 && n.home.y >= 0 && n.home.x < nextMap.width && n.home.y < nextMap.height;
        if (!inside && nextMap) {
          n.home.x = Math.max(0, Math.min(nextMap.width - 1, nextMap.spawn?.x ?? 0));
          n.home.y = Math.max(0, Math.min(nextMap.height - 1, (nextMap.spawn?.y ?? 0) + 1));
          const xi = qs<HTMLInputElement>(editorEl, '[data-testid="npc-home-x"]');
          const yi = qs<HTMLInputElement>(editorEl, '[data-testid="npc-home-y"]');
          if (xi) xi.value = String(n.home.x);
          if (yi) yi.value = String(n.home.y);
        }
        void prevMap;
        refreshMapPicker();
      } else if (key === 'x' || key === 'y') {
        const map = ctx.store.maps[n.home.mapId];
        const max = key === 'x' ? (map?.width ?? 99) - 1 : (map?.height ?? 99) - 1;
        n.home[key] = Math.max(0, Math.min(max, Math.round(Number(target.value) || 0)));
        refreshMapPicker();
      } else {
        n.home[key] = target.value;
      }
      ctx.store.touch('npcs');
      updateHeader();
      return;
    }

    if (target.dataset.schedIndex !== undefined && target.dataset.schedField) {
      const row = n.schedule[Number(target.dataset.schedIndex)];
      if (!row) return;
      const key = target.dataset.schedField;
      if (key === 'x' || key === 'y') row[key] = Math.max(0, Math.round(Number(target.value) || 0));
      else row[key] = target.value;
      ctx.store.touch('npcs');
      return;
    }

    if (target.dataset.branchIndex !== undefined && target.dataset.branchField) {
      const obj = dialogueObj(n);
      const i = Number(target.dataset.branchIndex);
      const branch = obj.branches[i];
      if (!branch) return;
      const fieldKey = target.dataset.branchField;
      if (fieldKey === 'dialogue') {
        branch.dialogue = target.value;
      } else {
        const rowEl = target.closest('[data-branch-row]') as HTMLElement | null;
        if (rowEl) {
          const cond = buildCondition(rowEl);
          if (cond) branch.condition = cond;
          else delete branch.condition;
        }
      }
      ctx.store.touch('npcs');
      refreshTree();
      return;
    }

    if (target.dataset.relIndex !== undefined && target.dataset.relField) {
      const i = Number(target.dataset.relIndex);
      const rel = n.relationships[i];
      if (!rel) return;
      const fieldKey = target.dataset.relField;
      const rowEl = target.closest('[data-rel-row]') as HTMLElement | null;
      if (!rowEl) return;
      if (fieldKey === 'kind') {
        const kind = target.value;
        const targetEl = qs<HTMLSelectElement>(rowEl, '[data-rel-field="target"]');
        if (targetEl) {
          const factionLore = data.lore.filter((l: any) => l.category === 'Factions');
          const opts = kind === 'npc'
            ? data.npcs.filter((x: any) => x.id !== n.id).map((x: any) => ({ value: x.id, label: `${x.name || x.id} (${x.id})` }))
            : factionLore.map((l: any) => ({ value: l.id, label: `${l.title || l.id} (${l.id})` }));
          targetEl.innerHTML = options(opts, opts[0]?.value || '', opts.length ? undefined : '— None available —');
          if (kind === 'npc') {
            rel.npcId = targetEl.value;
            delete rel.factionId;
          } else {
            rel.factionId = targetEl.value;
            delete rel.npcId;
          }
        }
        ctx.store.touch('npcs');
        return;
      }
      if (fieldKey === 'target') {
        const kindEl = qs<HTMLSelectElement>(rowEl, '[data-rel-field="kind"]');
        if (kindEl?.value === 'npc') {
          rel.npcId = target.value;
          delete rel.factionId;
        } else {
          rel.factionId = target.value;
          delete rel.npcId;
        }
        ctx.store.touch('npcs');
        return;
      }
      rel[fieldKey] = target.value;
      ctx.store.touch('npcs');
      return;
    }

    if (target.dataset.activityField) {
      const key = target.dataset.activityField;
      n.activity = n.activity || { kind: 'none', id: '', label: '', description: '' };
      if (key === 'kind') {
        n.activity.kind = target.value;
        const wrap = qs(editorEl, '#npc-activity-id-wrap');
        if (wrap) wrap.innerHTML = activityIdField(ctx, n.activity, ctx.store.project.inns || [], data.story?.quests || [], data.shops);
        if (target.value === 'shop' && !n.activity.id && data.shops[0]) n.activity.id = data.shops[0].id;
        if (target.value === 'inn' && !n.activity.id && (ctx.store.project.inns || [])[0]) n.activity.id = ctx.store.project.inns[0].id;
        if (target.value === 'quest' && !n.activity.id && data.story?.quests?.[0]) n.activity.id = data.story.quests[0].id;
        if (target.value === 'none') n.activity.id = '';
      } else {
        n.activity[key] = target.value;
      }
      ctx.store.touch('npcs');
      return;
    }
    void isCheckbox;
    void entityIds;
  };
  root.addEventListener('input', onEdit);
  root.addEventListener('change', onEdit);
}
