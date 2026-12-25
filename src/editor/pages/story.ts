/** Story page: chapters, scenes with event-script builder, quests, and a scene flow graph. */
import { esc, qs, qsa, options, field, showSaveNotice, uniqueId, type EditorContext } from '../ui';

type StoryTab = 'scenes' | 'chapters' | 'quests' | 'flow';
let storyTab: StoryTab = 'scenes';
let selectedSceneId: string | null = null;
let selectedChapterId: string | null = null;
let selectedQuestId: string | null = null;

const OP_LABELS: Record<string, string> = {
  say: 'Dialogue · say',
  move: 'Move entity',
  wait: 'Wait',
  giveItem: 'Give item',
  setFlag: 'Set flag',
  startBattle: 'Start battle',
  openShop: 'Open shop',
  openInn: 'Open inn',
  addGold: 'Add gold',
  removeItem: 'Remove item',
  setVar: 'Set variable',
  setQuest: 'Set quest',
  unlockLore: 'Unlock lore',
  healParty: 'Heal party',
  warp: 'Warp party',
  toast: 'Toast message',
  if: 'If branch (JSON)',
  choice: 'Choice branch (JSON)',
  end: 'End scene',
};
const OP_ORDER = ['say', 'move', 'wait', 'giveItem', 'setFlag', 'startBattle', 'openShop', 'openInn', 'addGold', 'removeItem', 'setVar', 'setQuest', 'unlockLore', 'healParty', 'warp', 'toast', 'if', 'choice', 'end'];
const TRIGGER_OPTIONS = [
  { value: '', label: '— None —' },
  { value: 'newgame', label: 'newgame (opening scene)' },
  { value: 'step', label: 'step (step on trigger tile)' },
  { value: 'interact', label: 'interact (talk to trigger)' },
  { value: 'custom', label: 'custom (called by another script)' },
];
const STATUS_OPTIONS = ['complete', 'active', 'draft'];

function itemLikeOptions(ctx: EditorContext): { value: string; label: string }[] {
  const d = ctx.store.data;
  return [
    ...d.items.map((i: any) => ({ value: i.id, label: `${i.name} — item` })),
    ...d.equipment.map((e: any) => ({ value: e.id, label: `${e.name} — equipment (${e.slot})` })),
    ...d.tools.map((t: any) => ({ value: t.id, label: `${t.name} — tool` })),
  ];
}

function entityIds(ctx: EditorContext): string[] {
  const out: string[] = [];
  for (const map of Object.values(ctx.store.maps) as any[]) {
    for (const ent of map?.entities || []) if (ent?.id && !out.includes(ent.id)) out.push(ent.id);
  }
  return out;
}

function defaultStep(op: string, ctx: EditorContext, story: any): any {
  const d = ctx.store.data;
  const first = (list: any[], key = 'id') => list?.[0]?.[key] ?? '';
  switch (op) {
    case 'say': return { op, dialogue: Object.keys(d.dialogues)[0] || '' };
    case 'move': return { op, entity: entityIds(ctx)[0] || 'npc_maren', dx: 0, dy: 1, wait: true };
    case 'wait': return { op, ms: 300 };
    case 'giveItem': return { op, itemId: itemLikeOptions(ctx)[0]?.value || '', count: 1 };
    case 'removeItem': return { op, itemId: itemLikeOptions(ctx)[0]?.value || '', count: 1 };
    case 'setFlag': return { op, flag: 'new_flag' };
    case 'startBattle': return { op, encounterId: first(d.encounters) };
    case 'openShop': return { op, shopId: first(d.shops) };
    case 'openInn': return { op, innId: first(ctx.store.project.inns || []) };
    case 'addGold': return { op, amount: 10 };
    case 'setVar': return { op, variable: first(story.variables) || 'counter', value: 0 };
    case 'setQuest': return { op, questId: first(story.quests), status: 'active' };
    case 'unlockLore': return { op, loreId: first(d.lore) };
    case 'healParty': return { op };
    case 'warp': return { op, mapId: Object.keys(ctx.store.maps)[0] || 'town', x: 0, y: 0, direction: 'down' };
    case 'toast': return { op, text: 'Message for the player' };
    case 'if': return { op, cond: { flag: 'flag_name' }, then: [{ op: 'toast', text: 'Then…' }], else: [] };
    case 'choice': return { op, prompt: 'Choose', options: [{ text: 'Option A', then: [] }, { text: 'Option B', then: [] }] };
    case 'end': return { op: 'end' };
    default: return { op };
  }
}

function defaultScene(ctx: EditorContext, story: any): any {
  const id = uniqueId('scene', story.scenes.map((s: any) => s.id));
  const order = story.scenes.reduce((m: number, s: any) => Math.max(m, Number(s.order) || 0), 0) + 1;
  return {
    id, title: 'New Scene', chapterId: story.chapters[0]?.id || '', order, status: 'draft', summary: '',
    mapId: Object.keys(ctx.store.maps)[0] || '', trigger: '', triggerFlag: '', links: [], characters: [], lore: [], prose: '',
    event: [{ op: 'say', dialogue: Object.keys(ctx.store.data.dialogues)[0] || '' }, { op: 'end' }],
  };
}

function defaultQuest(): any {
  return { id: 'quest_1', title: 'New Quest', summary: '', steps: [{ id: 'step_1', text: 'First step', doneFlag: 'new_flag' }], rewards: { gold: 0, items: [], lore: [] }, status: 'active' };
}

function conditionSummary(cond: any): string {
  if (!cond) return 'always';
  if (cond.all) return cond.all.map(conditionSummary).join(' AND ');
  if (cond.any) return cond.any.map(conditionSummary).join(' OR ');
  const parts: string[] = [];
  if (cond.flag) parts.push(`flag.${cond.flag}`);
  if (cond.notFlag) parts.push(`!flag.${cond.notFlag}`);
  if (cond.lore) parts.push(`lore.${cond.lore}`);
  if (cond.timeOfDay) parts.push(`time=${cond.timeOfDay}`);
  if (cond.variable) parts.push(`var.${cond.variable}${cond.eq !== undefined ? ` == ${cond.eq}` : ''}${cond.gte !== undefined ? ` >= ${cond.gte}` : ''}${cond.lte !== undefined ? ` <= ${cond.lte}` : ''}`);
  return parts.length ? parts.join(' AND ') : 'custom';
}

// ---------------------------------------------------------------------------
// Scene editor
// ---------------------------------------------------------------------------
function stepParamsHtml(ctx: EditorContext, story: any, step: any, i: number): string {
  const d = ctx.store.data;
  const dialogueIds = Object.keys(d.dialogues);
  const abilitiesNote = 'Uses the same fields the engine reads from data/story.json.';
  const fid = (key: string) => `data-step-field="${key}" data-step-index="${i}" data-testid="step-${i}-${key}"`;
  switch (step.op) {
    case 'say':
      return field('Dialogue node', `<select ${fid('dialogue')}>${options(dialogueIds.map((id) => ({ value: id, label: `${id} — ${d.dialogues[id]?.speaker || 'Narrator'}` })), step.dialogue, dialogueIds.length ? undefined : 'No dialogue nodes' )}</select>`, abilitiesNote);
    case 'move': {
      const ids = entityIds(ctx);
      return `${field('Entity id', `<input type="text" list="step-entity-list" value="${esc(step.entity || '')}" ${fid('entity')}>`)}
        ${field('dx', `<input type="number" step="1" value="${esc(step.dx ?? 0)}" ${fid('dx')}>`, '', 'narrow')}
        ${field('dy', `<input type="number" step="1" value="${esc(step.dy ?? 0)}" ${fid('dy')}>`, '', 'narrow')}
        <label class="check-row" style="padding-bottom:7px"><input type="checkbox" ${step.wait ? 'checked' : ''} ${fid('wait')}> Wait for the move to finish</label>
        <datalist id="step-entity-list">${ids.map((id) => `<option value="${esc(id)}"></option>`).join('')}</datalist>`;
    }
    case 'wait':
      return field('Milliseconds', `<input type="number" min="0" step="50" value="${esc(step.ms ?? 0)}" ${fid('ms')}>`);
    case 'giveItem':
    case 'removeItem': {
      const opts = itemLikeOptions(ctx);
      const selected = step.itemId || '';
      const exists = opts.some((o) => o.value === selected);
      return `${field('Item / tool / equipment', `<select ${fid('itemId')}>${options(opts, selected, exists ? undefined : selected ? `Unknown: ${selected}` : '— Pick one —')}</select>`)}
        ${field('Count', `<input type="number" min="1" step="1" value="${esc(step.count ?? 1)}" ${fid('count')}>`, '', 'narrow')}`;
    }
    case 'setFlag':
      return field('Flag', `<input type="text" value="${esc(step.flag || '')}" ${fid('flag')} placeholder="e.g. quest_accepted">`);
    case 'startBattle':
      return field('Encounter', `<select ${fid('encounterId')}>${options(d.encounters.map((e: any) => ({ value: e.id, label: `${e.name || e.id} (${(e.enemies || []).join(', ')})` })), step.encounterId, '— Pick an encounter —')}</select>`);
    case 'openShop':
      return field('Shop', `<select ${fid('shopId')}>${options(d.shops.map((s: any) => ({ value: s.id, label: `${s.name || s.id}` })), step.shopId, '— Pick a shop —')}</select>`);
    case 'openInn':
      return field('Inn', `<select ${fid('innId')}>${options((ctx.store.project.inns || []).map((x: any) => ({ value: x.id, label: `${x.name || x.id} (${x.price} G)` })), step.innId, '— Pick an inn —')}</select>`);
    case 'addGold':
      return field('Amount', `<input type="number" step="1" value="${esc(step.amount ?? 0)}" ${fid('amount')}>`);
    case 'setVar': {
      const varOpts = (story.variables || []).map((v: any) => ({ value: v.id, label: `${v.label || v.id} (${v.id})` }));
      const exists = varOpts.some((o: any) => o.value === step.variable);
      return `${field('Variable', `<select ${fid('variable')}>${options(varOpts, step.variable, exists ? undefined : step.variable ? `Custom: ${step.variable}` : '— Pick a variable —')}</select>`)}
        ${field('Value', `<input type="number" step="1" value="${esc(step.value ?? 0)}" ${fid('value')}>`, '', 'narrow')}`;
    }
    case 'setQuest':
      return `${field('Quest', `<select ${fid('questId')}>${options((story.quests || []).map((q: any) => ({ value: q.id, label: `${q.title || q.id}` })), step.questId, '— Pick a quest —')}</select>`)}
        ${field('Status', `<select ${fid('status')}>${options([{ value: 'active', label: 'active' }, { value: 'complete', label: 'complete' }], step.status || 'active')}</select>`, '', 'narrow')}`;
    case 'unlockLore':
      return field('Lore entry', `<select ${fid('loreId')}>${options((d.lore || []).map((l: any) => ({ value: l.id, label: `${l.title || l.id} (${l.category || 'Lore'})` })), Array.isArray(step.loreId) ? step.loreId[0] : step.loreId, '— Pick a lore entry —')}</select>`);
    case 'healParty':
      return `<span class="dim small" style="padding-bottom:8px">Restores HP and PP for the whole party. No parameters.</span>`;
    case 'warp':
      return `${field('Map', `<select ${fid('mapId')}>${options(Object.entries(ctx.store.maps).map(([id, m]: [string, any]) => ({ value: id, label: m?.name || id })), step.mapId)}</select>`)}
        ${field('x', `<input type="number" min="0" step="1" value="${esc(step.x ?? 0)}" ${fid('x')}>`, '', 'narrow')}
        ${field('y', `<input type="number" min="0" step="1" value="${esc(step.y ?? 0)}" ${fid('y')}>`, '', 'narrow')}
        ${field('Facing', `<select ${fid('direction')}>${options(['down', 'left', 'right', 'up'].map((v) => ({ value: v, label: v })), step.direction || 'down')}</select>`, '', 'narrow')}`;
    case 'toast':
      return field('Message', `<input type="text" value="${esc(step.text || '')}" ${fid('text')}>`);
    case 'if':
    case 'choice': {
      const rest: Record<string, any> = {};
      for (const [k, v] of Object.entries(step)) if (k !== 'op') rest[k] = v;
      return `<div class="json-edit">${field('Advanced structure (JSON)', `<textarea rows="4" data-step-json="${i}" data-testid="step-${i}-json">${esc(JSON.stringify(rest, null, 2))}</textarea>`, 'Edit the condition / branches as JSON. Invalid JSON is not applied.')}<span class="field-hint" data-step-error="${i}"></span></div>`;
    }
    case 'end':
      return `<span class="dim small" style="padding-bottom:8px">Stops the scene script.</span>`;
    default:
      return '';
  }
}

function sceneEditorHtml(ctx: EditorContext, story: any, scene: any): string {
  const d = ctx.store.data;
  const dialogueIds = Object.keys(d.dialogues);
  const chapterOpts = [{ value: '', label: '— No chapter —' }, ...story.chapters.map((c: any) => ({ value: c.id, label: `${c.title || c.id} (${c.id})` }))];
  const mapOpts = [{ value: '', label: '— None —' }, ...Object.entries(ctx.store.maps).map(([id, m]: [string, any]) => ({ value: id, label: `${m?.name || id} (${id})` }))];
  const linkIds: string[] = scene.links || [];
  const charIds: string[] = scene.characters || [];
  const loreIds: string[] = scene.lore || [];
  const charChoices = [
    ...d.characters.map((c: any) => ({ id: c.id, label: c.name || c.id, kind: 'hero' })),
    ...d.npcs.map((n: any) => ({ id: n.id, label: n.name || n.id, kind: 'npc' })),
  ];
  const steps: any[] = Array.isArray(scene.event) ? scene.event : [];
  const stepsHtml = steps.length
    ? steps
        .map(
          (step, i) => `<div class="script-step" data-step-row="${i}" data-testid="step-row-${i}">
            <div class="script-step-head">
              <span class="row-index">${i + 1}</span>
              <select class="step-op-select" data-step-op="${i}" data-testid="step-${i}-op">${options(OP_ORDER.map((op) => ({ value: op, label: OP_LABELS[op] || op })), step.op)}</select>
              <span class="step-spacer"></span>
              <button class="btn btn-icon btn-ghost" type="button" data-step-up="${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
              <button class="btn btn-icon btn-ghost" type="button" data-step-down="${i}" title="Move down" ${i === steps.length - 1 ? 'disabled' : ''}>↓</button>
              <button class="btn btn-icon btn-danger" type="button" data-step-remove="${i}" title="Remove step">✕</button>
            </div>
            <div class="script-step-params">${stepParamsHtml(ctx, story, step, i)}</div>
          </div>`,
        )
        .join('')
    : `<div class="script-empty">No steps yet. Add a command below — the scene starts at step 1.</div>`;

  return `
    <div class="card-head">
      <div><div class="card-kicker">Scene</div><h3>${esc(scene.title || scene.id)} <span class="mono dim">${esc(scene.id)}</span></h3></div>
      <div class="chips"><span class="badge badge-gold">${esc(scene.chapterId || 'no chapter')}</span>${scene.trigger ? `<span class="badge badge-blue">${esc(scene.trigger)}</span>` : ''}<span class="badge">${steps.length} step${steps.length === 1 ? '' : 's'}</span></div>
    </div>
    <div class="card-pad section-stack">
      <div class="form-grid cols-3">
        ${field('Scene id', `<input type="text" value="${esc(scene.id)}" disabled data-testid="scene-id">`)}
        ${field('Title', `<input type="text" value="${esc(scene.title || '')}" data-scene-field="title" data-testid="scene-title">`)}
        ${field('Chapter', `<select data-scene-field="chapterId" data-testid="scene-chapter">${options(chapterOpts, scene.chapterId || '')}</select>`)}
        ${field('Map', `<select data-scene-field="mapId" data-testid="scene-map">${options(mapOpts, scene.mapId || '')}</select>`)}
        ${field('Trigger', `<select data-scene-field="trigger" data-testid="scene-trigger">${options(TRIGGER_OPTIONS, scene.trigger || '')}</select>`)}
        ${field('Trigger flag', `<input type="text" value="${esc(scene.triggerFlag || '')}" data-scene-field="triggerFlag" data-testid="scene-trigger-flag" placeholder="e.g. entered_dungeon">`)}
        ${field('Order', `<input type="number" step="1" value="${esc(scene.order ?? 0)}" data-scene-field="order" data-testid="scene-order">`, '', 'narrow')}
        ${field('Status', `<select data-scene-field="status" data-testid="scene-status">${options(STATUS_OPTIONS.map((s) => ({ value: s, label: s })), scene.status || 'draft')}</select>`, '', 'narrow')}
        ${field('Summary', `<input type="text" value="${esc(scene.summary || '')}" data-scene-field="summary" data-testid="scene-summary">`, '', 'span-full')}
        ${field('Prose / design notes', `<textarea rows="3" data-scene-field="prose" data-testid="scene-prose">${esc(scene.prose || '')}</textarea>`, '', 'span-full')}
      </div>

      <div class="card" style="background:rgba(255,255,255,0.02)">
        <div class="card-head"><div><div class="card-kicker">Scene flow</div><h3>Leads to</h3></div><span class="card-note">Also drawn on the Flow tab</span></div>
        <div class="card-pad">
          <div class="form-grid cols-3" data-testid="scene-links">
            ${story.scenes
              .filter((s: any) => s.id !== scene.id)
              .map(
                (s: any) => `<label class="check-row"><input type="checkbox" data-scene-link="${esc(s.id)}" ${linkIds.includes(s.id) ? 'checked' : ''}><span><strong>${esc(s.title || s.id)}</strong> <small class="dim mono">${esc(s.id)}</small></span></label>`,
              )
              .join('') || '<span class="dim small">Add another scene to link it here.</span>'}
          </div>
        </div>
      </div>

      <details class="card" style="background:rgba(255,255,255,0.02); padding:10px 12px">
        <summary style="cursor:pointer; font-weight:700; color:#fff0d5">Cast &amp; lore in this scene <span class="dim small">(${charIds.length} characters, ${loreIds.length} lore)</span></summary>
        <div class="form-grid cols-2" style="margin-top:10px">
          <div><div class="card-kicker">Characters</div><div data-testid="scene-characters">
            ${charChoices.map((c) => `<label class="check-row"><input type="checkbox" data-scene-character="${esc(c.id)}" ${charIds.includes(c.id) ? 'checked' : ''}><span>${esc(c.label)} <small class="dim">${esc(c.kind)}</small></span></label>`).join('')}
          </div></div>
          <div><div class="card-kicker">Lore entries</div><div data-testid="scene-lore">
            ${(d.lore || []).map((l: any) => `<label class="check-row"><input type="checkbox" data-scene-lore="${esc(l.id)}" ${loreIds.includes(l.id) ? 'checked' : ''}><span>${esc(l.title || l.id)} <small class="dim">${esc(l.category || '')}</small></span></label>`).join('')}
          </div></div>
        </div>
      </details>

      <div>
        <div class="card-kicker" style="margin-bottom:8px">Event script</div>
        <div class="row-list" data-testid="scene-steps">${stepsHtml}</div>
        <div style="display:flex; gap:8px; margin-top:9px; flex-wrap:wrap; align-items:center">
          <select id="scene-step-op-new" data-testid="scene-step-op-new" style="max-width:260px">${options(OP_ORDER.map((op) => ({ value: op, label: OP_LABELS[op] || op })), 'say')}</select>
          <button class="btn btn-small" type="button" data-action="scene-step-add" data-testid="scene-step-add">+ Add step</button>
          <span class="dim small">${dialogueIds.length} dialogue nodes available for “say”.</span>
        </div>
      </div>
    </div>
    <div class="editor-actions">
      <div class="left"><span class="dim small">Saves to data/story.json${scene.trigger === 'newgame' ? ' · Starting scene' : ''}.</span></div>
      <div class="right">
        <button class="btn" type="button" data-action="scene-testplay" data-testid="scene-testplay">▶ Test play scene</button>
        <button class="btn btn-primary" type="button" data-action="scene-save" data-testid="scene-save">Save scene</button>
      </div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Flow graph
// ---------------------------------------------------------------------------
function flowHtml(story: any): string {
  const scenes: any[] = story.scenes || [];
  if (!scenes.length) return `<div class="empty-state"><strong>No scenes to draw.</strong>Add a scene on the Scenes tab first.</div>`;
  const ids = new Set(scenes.map((s) => s.id));
  const levels = new Map<string, number>(scenes.map((s) => [s.id, 0]));
  for (let pass = 0; pass < scenes.length; pass++) {
    let changed = false;
    for (const s of scenes) {
      for (const to of s.links || []) {
        if (!ids.has(to) || to === s.id) continue;
        const cand = Math.min(scenes.length - 1, (levels.get(s.id) || 0) + 1);
        if (cand > (levels.get(to) || 0)) {
          levels.set(to, cand);
          changed = true;
        }
      }
    }
    if (!changed) break;
  }
  const columns = new Map<number, any[]>();
  scenes.forEach((s, idx) => {
    const lvl = levels.get(s.id) || 0;
    if (!columns.has(lvl)) columns.set(lvl, []);
    columns.get(lvl)!.push({ s, idx });
  });
  columns.forEach((list) => list.sort((a, b) => (Number(a.s.order) || 0) - (Number(b.s.order) || 0) || a.idx - b.idx));
  const NODE_W = 198;
  const COL_W = 248;
  const ROW_H = 112;
  const PAD = 18;
  const pos = new Map<string, { x: number; y: number }>();
  let maxRows = 1;
  let maxCol = 0;
  columns.forEach((list, lvl) => {
    maxCol = Math.max(maxCol, lvl);
    maxRows = Math.max(maxRows, list.length);
    list.forEach((item, r) => pos.set(item.s.id, { x: PAD + lvl * COL_W, y: PAD + r * ROW_H }));
  });
  const width = PAD * 2 + maxCol * COL_W + NODE_W;
  const height = PAD * 2 + (maxRows - 1) * ROW_H + 94;
  const edges: string[] = [];
  for (const s of scenes) {
    const a = pos.get(s.id);
    if (!a) continue;
    for (const to of s.links || []) {
      const b = pos.get(to);
      if (!b) continue;
      const x1 = a.x + NODE_W;
      const y1 = a.y + 42;
      const x2 = b.x;
      const y2 = b.y + 42;
      if (x2 > x1) {
        const bend = Math.max(38, (x2 - x1) * 0.45);
        edges.push(`<path d="M ${x1} ${y1} C ${x1 + bend} ${y1}, ${x2 - bend} ${y2}, ${x2 - 6} ${y2}" fill="none" stroke="rgba(240, 199, 126, 0.5)" stroke-width="1.6" marker-end="url(#flow-arrow)"/>`);
      } else {
        // Back edge or same column: route below the nodes.
        const dip = Math.max(y1, y2) + 34;
        edges.push(`<path d="M ${a.x + 42} ${a.y + 86} C ${a.x + 42} ${dip}, ${b.x + 140} ${dip}, ${b.x + 130} ${b.y + 86}" fill="none" stroke="rgba(122, 184, 255, 0.55)" stroke-width="1.6" stroke-dasharray="5 4" marker-end="url(#flow-arrow)"/>`);
      }
    }
  }
  const nodes = scenes
    .map((s) => {
      const p = pos.get(s.id)!;
      const isStart = s.trigger === 'newgame' || s.id === 'opening';
      return `<button class="flow-node ${s.id === selectedSceneId ? 'active' : ''}" type="button" data-flow-scene="${esc(s.id)}" data-testid="flow-node-${esc(s.id)}" style="left:${p.x}px; top:${p.y}px; width:${NODE_W}px; height:86px">
        <span class="flow-id">${esc(s.id)}</span>
        <strong>${esc(s.title || s.id)}</strong>
        <span class="flow-meta">
          ${isStart ? '<span class="badge badge-gold">start</span>' : ''}
          ${s.trigger && s.trigger !== 'newgame' ? `<span class="badge badge-blue">${esc(s.trigger)}</span>` : ''}
          <span class="badge">${(s.links || []).length} link${(s.links || []).length === 1 ? '' : 's'}</span>
          ${s.mapId ? `<span class="badge">${esc(s.mapId)}</span>` : ''}
        </span>
      </button>`;
    })
    .join('');
  return `
    <div class="card card-pad">
      <div class="card-head" style="padding:0 0 10px; border-bottom:none">
        <div><div class="card-kicker">Scene flow</div><h3>Which scene leads to which</h3></div>
        <span class="card-note">${scenes.length} scenes · arrows follow each scene's “Leads to” links</span>
      </div>
      <div class="flow-wrap">
        <div class="flow-canvas" style="width:${width}px; height:${height}px">
          <svg class="flow-lines" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" aria-hidden="true">
            <defs>
              <marker id="flow-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
                <path d="M 0 0 L 10 5 L 0 10 z" fill="rgba(240, 199, 126, 0.8)"></path>
              </marker>
            </defs>
            ${edges.join('')}
          </svg>
          ${nodes}
        </div>
      </div>
      <div class="flow-legend"><span>→ gold arrow: scene link</span><span>⇢ blue dashed: link back or within the same column</span><span>Click a node to edit that scene.</span></div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Chapters + Quests tabs
// ---------------------------------------------------------------------------
function chaptersHtml(story: any): string {
  const chapters: any[] = story.chapters;
  if (!chapters.length) return `<div class="empty-state"><strong>No chapters yet.</strong>Use “+ New chapter” to add one.</div>`;
  if (!selectedChapterId || !chapters.some((c) => c.id === selectedChapterId)) selectedChapterId = chapters[0].id;
  return `<div class="row-list" data-testid="chapter-list">${chapters
    .map(
      (c) => `<div class="chapter-card" data-chapter-card="${esc(c.id)}" data-testid="chapter-${esc(c.id)}">
        <div class="form-grid cols-4">
          ${field('Chapter id', `<input type="text" value="${esc(c.id)}" data-chapter-field="id" data-chapter-index="${chapters.indexOf(c)}" data-testid="chapter-id-${esc(c.id)}">`, 'Lowercase slug; used by scenes.')}
          ${field('Title', `<input type="text" value="${esc(c.title || '')}" data-chapter-field="title" data-chapter-index="${chapters.indexOf(c)}" data-testid="chapter-title-${esc(c.id)}">`, '', 'span-2')}
          ${field('Order', `<input type="number" step="1" value="${esc(c.order ?? 0)}" data-chapter-field="order" data-chapter-index="${chapters.indexOf(c)}">`)}
          ${field('Summary', `<textarea rows="2" data-chapter-field="summary" data-chapter-index="${chapters.indexOf(c)}">${esc(c.summary || '')}</textarea>`, '', 'span-3')}
          ${field('Status', `<select data-chapter-field="status" data-chapter-index="${chapters.indexOf(c)}">${options(['active', 'complete', 'planned'].map((s) => ({ value: s, label: s })), c.status || 'planned')}</select>`)}
        </div>
      </div>`,
    )
    .join('')}</div>`;
}

function questEditorHtml(ctx: EditorContext, story: any, quest: any): string {
  const d = ctx.store.data;
  if (!Array.isArray(quest.steps)) quest.steps = [];
  if (!quest.rewards || typeof quest.rewards !== 'object') quest.rewards = { gold: 0, items: [], lore: [] };
  if (!Array.isArray(quest.rewards.items)) quest.rewards.items = [];
  if (!Array.isArray(quest.rewards.lore)) quest.rewards.lore = [];
  const itemOpts = d.items.map((i: any) => ({ value: i.id, label: `${i.name || i.id} (${i.id})` }));
  const stepsHtml = quest.steps
    .map(
      (st: any, i: number) => `<div class="row-card" data-qstep-row="${i}">
        <span class="row-index">${i + 1}</span>
        ${field('Step id', `<input type="text" value="${esc(st.id || '')}" data-qstep-field="id" data-qstep-index="${i}" data-testid="quest-step-id-${i}">`)}
        ${field('Text', `<input type="text" value="${esc(st.text || '')}" data-qstep-field="text" data-qstep-index="${i}" data-testid="quest-step-text-${i}">`, '', 'span-2')}
        ${field('Done flag', `<input type="text" value="${esc(st.doneFlag || '')}" data-qstep-field="doneFlag" data-qstep-index="${i}" data-testid="quest-step-flag-${i}" placeholder="flag name">`)}
        <div class="row-actions">
          <button class="btn btn-icon btn-ghost" type="button" data-qstep-up="${i}" title="Move up" ${i === 0 ? 'disabled' : ''}>↑</button>
          <button class="btn btn-icon btn-ghost" type="button" data-qstep-down="${i}" title="Move down" ${i === quest.steps.length - 1 ? 'disabled' : ''}>↓</button>
          <button class="btn btn-icon btn-danger" type="button" data-qstep-remove="${i}" title="Remove step">✕</button>
        </div>
      </div>`,
    )
    .join('');
  const rewardItems = quest.rewards.items
    .map(
      (it: any, i: number) => `<div class="row-card">
        <span class="row-index">${i + 1}</span>
        ${field('Item', `<select data-qreward-item="${i}" data-testid="quest-reward-item-${i}">${options(itemOpts, it.itemId, '— Pick an item —')}</select>`)}
        ${field('Count', `<input type="number" min="1" step="1" value="${esc(it.count ?? 1)}" data-qreward-count="${i}">`, '', 'narrow')}
        <div class="row-actions"><button class="btn btn-icon btn-danger" type="button" data-qreward-remove="${i}" title="Remove reward">✕</button></div>
      </div>`,
    )
    .join('');
  const loreRewards = (d.lore || [])
    .map(
      (l: any) => `<label class="check-row"><input type="checkbox" data-qreward-lore="${esc(l.id)}" ${quest.rewards.lore.includes(l.id) ? 'checked' : ''}><span>${esc(l.title || l.id)} <small class="dim">${esc(l.category || '')}</small></span></label>`,
    )
    .join('');
  return `
    <div class="card-head">
      <div><div class="card-kicker">Quest</div><h3>${esc(quest.title || quest.id)} <span class="mono dim">${esc(quest.id)}</span></h3></div>
      <div class="chips"><span class="badge badge-gold">${esc(quest.status || 'active')}</span><span class="badge">${quest.steps.length} steps</span></div>
    </div>
    <div class="card-pad section-stack">
      <div class="form-grid cols-2">
        ${field('Quest id', `<input type="text" value="${esc(quest.id)}" disabled data-testid="quest-id">`)}
        ${field('Title', `<input type="text" value="${esc(quest.title || '')}" data-quest-field="title" data-testid="quest-title">`)}
        ${field('Status', `<select data-quest-field="status" data-testid="quest-status">${options(['active', 'complete', 'draft'].map((s) => ({ value: s, label: s })), quest.status || 'active')}</select>`)}
        ${field('Summary', `<textarea rows="2" data-quest-field="summary" data-testid="quest-summary">${esc(quest.summary || '')}</textarea>`, '', 'span-full')}
      </div>
      <div>
        <div class="card-kicker" style="margin-bottom:8px">Steps <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(complete when the done flag is set)</span></div>
        <div class="row-list" data-testid="quest-steps">${stepsHtml || '<div class="script-empty">No steps yet.</div>'}</div>
        <button class="btn btn-small" type="button" data-action="quest-step-add" data-testid="quest-step-add" style="margin-top:8px">+ Add step</button>
      </div>
      <div>
        <div class="card-kicker" style="margin-bottom:8px">Rewards</div>
        <div class="form-grid cols-3">
          ${field('Gold', `<input type="number" min="0" step="1" value="${esc(quest.rewards.gold ?? 0)}" data-quest-reward-gold data-testid="quest-reward-gold">`)}
        </div>
        <div class="row-list" style="margin-top:8px" data-testid="quest-reward-items">${rewardItems || '<span class="dim small">No item rewards.</span>'}</div>
        <button class="btn btn-small" type="button" data-action="quest-reward-item-add" data-testid="quest-reward-item-add" style="margin-top:8px">+ Add item reward</button>
        <div class="card-kicker" style="margin:12px 0 4px">Lore rewards <span class="dim" style="text-transform:none; letter-spacing:0; font-weight:400">(unlocked on completion)</span></div>
        <div class="form-grid cols-3" data-testid="quest-reward-lore">${loreRewards || '<span class="dim small">No lore entries yet.</span>'}</div>
      </div>
    </div>
    <div class="editor-actions">
      <div class="left"><span class="dim small">Saves to data/story.json (quests).</span></div>
      <div class="right"><button class="btn btn-primary" type="button" data-action="story-save" data-testid="quest-save">Save quest</button></div>
    </div>`;
}

// ---------------------------------------------------------------------------
// Page renderer
// ---------------------------------------------------------------------------
export function renderStoryPage(root: HTMLElement, ctx: EditorContext): void {
  const story = ctx.store.data.story;
  const d = ctx.store.data;
  if (!story.scenes.length) {
    const s = defaultScene(ctx, story);
    story.scenes.push(s);
    selectedSceneId = s.id;
    ctx.store.touch('story');
  }
  if (!story.chapters.length) {
    story.chapters.push({ id: 'ch1', title: 'Chapter 1', summary: '', order: 1, status: 'active' });
    ctx.store.touch('story');
  }
  if (!story.quests.length) {
    story.quests.push(defaultQuest());
    ctx.store.touch('story');
  }
  if (!selectedSceneId || !story.scenes.some((s: any) => s.id === selectedSceneId)) selectedSceneId = story.scenes[0].id;
  if (!selectedQuestId || !story.quests.some((q: any) => q.id === selectedQuestId)) selectedQuestId = story.quests[0].id;

  root.innerHTML = `
    <div class="page-intro">
      <p>Write chapters, build scenes with the same event commands the engine runs, track quests, and see how scenes connect. Test play opens the game with that scene.</p>
      <div class="badge badge-gold">data/story.json</div>
    </div>
    <div class="tabs" role="tablist" data-testid="story-tabs">
      ${([
        ['scenes', `Scenes (${story.scenes.length})`],
        ['chapters', `Chapters (${story.chapters.length})`],
        ['quests', `Quests (${story.quests.length})`],
        ['flow', 'Flow graph'],
      ] as [StoryTab, string][])
        .map(([id, label]) => `<button class="tab ${storyTab === id ? 'active' : ''}" type="button" data-story-tab="${id}" data-testid="story-tab-${id}">${esc(label)}</button>`)
        .join('')}
    </div>
    <div id="story-notice"></div>
    <div id="story-tab"></div>`;
  const tabEl = qs<HTMLElement>(root, '#story-tab')!;
  const noticeEl = qs<HTMLElement>(root, '#story-notice')!;

  function refreshList(): void {
    const sceneList = qs(root, '[data-testid="scene-list"]');
    if (sceneList) sceneList.innerHTML = sceneListHtml();
    const questList = qs(root, '[data-testid="quest-list"]');
    if (questList) questList.innerHTML = questListHtml();
    const mapping = qs(root, '[data-testid="class-mapping"]');
    if (mapping) {
      /* not on this page */
    }
  }

  function sceneListHtml(): string {
    return story.scenes
      .map((s: any) => {
        const ch = story.chapters.find((c: any) => c.id === s.chapterId);
        return `<button class="side-item ${s.id === selectedSceneId ? 'active' : ''}" data-scene-select="${esc(s.id)}" data-testid="scene-item-${esc(s.id)}">
          <span class="side-thumb">${esc((s.order ?? '·').toString())}</span>
          <span style="min-width:0"><strong>${esc(s.title || s.id)}</strong><small>${esc(s.id)} · ${esc(ch?.title || s.chapterId || 'no chapter')} · ${(s.links || []).length} link${(s.links || []).length === 1 ? '' : 's'}</small></span>
        </button>`;
      })
      .join('');
  }

  function questListHtml(): string {
    return story.quests
      .map(
        (q: any) => `<button class="side-item ${q.id === selectedQuestId ? 'active' : ''}" data-quest-select="${esc(q.id)}" data-testid="quest-list-item-${esc(q.id)}">
          <span class="side-thumb">${esc((q.title || q.id).slice(0, 1).toUpperCase())}</span>
          <span style="min-width:0"><strong>${esc(q.title || q.id)}</strong><small>${esc(q.id)} · ${(q.steps || []).length} steps</small></span>
        </button>`,
      )
      .join('');
  }

  function renderSceneEditor(): void {
    const scene = story.scenes.find((s: any) => s.id === selectedSceneId);
    const box = qs<HTMLElement>(root, '#scene-editor');
    if (!box || !scene) return;
    box.innerHTML = sceneEditorHtml(ctx, story, scene);
  }

  function renderTab(): void {
    qsa(root, '[data-story-tab]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.storyTab === storyTab));
    if (storyTab === 'scenes') {
      tabEl.innerHTML = `
        <div class="ed-grid">
          <div class="card">
            <div class="card-head"><div><div class="card-kicker">Scenes</div><h3>Story scenes</h3></div><span class="badge">${story.scenes.length}</span></div>
            <div class="side-list" data-testid="scene-list">${sceneListHtml()}</div>
            <button class="btn btn-small side-add" type="button" data-action="scene-new" data-testid="scene-add">+ New scene</button>
          </div>
          <div class="section-stack"><div class="card" id="scene-editor"></div></div>
        </div>`;
      renderSceneEditor();
    } else if (storyTab === 'chapters') {
      tabEl.innerHTML = `
        <div class="toolbar-row"><button class="btn btn-small" type="button" data-action="chapter-new" data-testid="chapter-add">+ New chapter</button><span class="dim small">Chapters group scenes and set their reading order.</span></div>
        <div class="card card-pad">${chaptersHtml(story)}</div>
        <div class="editor-actions" style="margin-top:12px; border-radius:10px; border:1px solid var(--ed-line-soft)">
          <div class="left"><span class="dim small">Saves to data/story.json (chapters).</span></div>
          <div class="right"><button class="btn btn-primary" type="button" data-action="story-save" data-testid="chapters-save">Save chapters</button></div>
        </div>`;
    } else if (storyTab === 'quests') {
      tabEl.innerHTML = `
        <div class="ed-grid">
          <div class="card">
            <div class="card-head"><div><div class="card-kicker">Quests</div><h3>Quest list</h3></div><span class="badge">${story.quests.length}</span></div>
            <div class="side-list" data-testid="quest-list">${questListHtml()}</div>
            <button class="btn btn-small side-add" type="button" data-action="quest-new" data-testid="quest-add">+ New quest</button>
          </div>
          <div class="section-stack"><div class="card" id="quest-editor">${questEditorHtml(ctx, story, story.quests.find((q: any) => q.id === selectedQuestId))}</div></div>
        </div>`;
    } else {
      tabEl.innerHTML = flowHtml(story);
    }
  }

  function selectScene(id: string): void {
    selectedSceneId = id;
    storyTab = 'scenes';
    noticeEl.innerHTML = '';
    renderTab();
  }

  renderTab();

  // -------------------------------------------------------------------------
  // Delegated events
  // -------------------------------------------------------------------------
  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;

    const tabBtn = target.closest('[data-story-tab]') as HTMLElement | null;
    if (tabBtn) {
      storyTab = tabBtn.dataset.storyTab as StoryTab;
      noticeEl.innerHTML = '';
      renderTab();
      return;
    }
    const flowNode = target.closest('[data-flow-scene]') as HTMLElement | null;
    if (flowNode) {
      selectScene(flowNode.dataset.flowScene || '');
      return;
    }
    const sceneSel = target.closest('[data-scene-select]') as HTMLElement | null;
    if (sceneSel) {
      selectedSceneId = sceneSel.dataset.sceneSelect || selectedSceneId;
      qsa(root, '[data-scene-select]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.sceneSelect === selectedSceneId));
      noticeEl.innerHTML = '';
      renderSceneEditor();
      return;
    }
    const questSel = target.closest('[data-quest-select]') as HTMLElement | null;
    if (questSel) {
      selectedQuestId = questSel.dataset.questSelect || selectedQuestId;
      qsa(root, '[data-quest-select]').forEach((b) => b.classList.toggle('active', (b as HTMLElement).dataset.questSelect === selectedQuestId));
      noticeEl.innerHTML = '';
      const qe = qs<HTMLElement>(root, '#quest-editor');
      const q = story.quests.find((x: any) => x.id === selectedQuestId);
      if (qe && q) qe.innerHTML = questEditorHtml(ctx, story, q);
      return;
    }

    // ---- scene actions ----
    if (target.closest('[data-action="scene-new"]')) {
      const scene = defaultScene(ctx, story);
      story.scenes.push(scene);
      selectedSceneId = scene.id;
      ctx.store.touch('story');
      noticeEl.innerHTML = '';
      renderTab();
      return;
    }
    const scene = story.scenes.find((s: any) => s.id === selectedSceneId);
    const actionEl = target.closest('[data-action]') as HTMLElement | null;
    const action = actionEl?.dataset.action || '';
    if (action === 'scene-step-add' && scene) {
      const opSel = qs<HTMLSelectElement>(root, '#scene-step-op-new');
      const op = opSel?.value || 'say';
      if (!Array.isArray(scene.event)) scene.event = [];
      const endIdx = scene.event.findIndex((st: any) => st?.op === 'end');
      const step = defaultStep(op, ctx, story);
      if (endIdx >= 0 && op !== 'end') scene.event.splice(endIdx, 0, step);
      else scene.event.push(step);
      ctx.store.touch('story');
      renderSceneEditor();
      return;
    }
    if (action === 'scene-save' && scene) {
      const btn = actionEl as HTMLButtonElement;
      btn.disabled = true;
      try {
        const res = await ctx.save('story');
        const ok = showSaveNotice(noticeEl, res, 'story.json');
        ctx.toast(ok ? `Saved scene "${scene.title || scene.id}" to data/story.json` : 'Saved with validation issues — see the notice', ok ? 'ok' : 'error');
        if (ok) {
          const list = qs(root, '[data-testid="scene-list"]');
          if (list) list.innerHTML = sceneListHtml();
          const header = qs(root, '#scene-editor .card-head .chips');
          if (header) header.innerHTML = `<span class="badge badge-gold">${esc(scene.chapterId || 'no chapter')}</span>${scene.trigger ? `<span class="badge badge-blue">${esc(scene.trigger)}</span>` : ''}<span class="badge">${(scene.event || []).length} step${(scene.event || []).length === 1 ? '' : 's'}</span>`;
          const heading = qs(root, '#scene-editor .card-head h3');
          if (heading) heading.innerHTML = `${esc(scene.title || scene.id)} <span class="mono dim">${esc(scene.id)}</span>`;
        }
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }
    if (action === 'scene-testplay' && scene) {
      const btn = actionEl as HTMLButtonElement;
      const win = window.open('about:blank', '_blank');
      btn.disabled = true;
      try {
        if (ctx.store.dirty.has('story')) {
          const res = await ctx.save('story');
          const ok = showSaveNotice(noticeEl, res, 'story.json');
          const errs = (res.validation?.errors || []).filter((i) => i.severity === 'error');
          if (!ok && errs.length) {
            win?.close();
            ctx.toast('Fix the story validation errors before test play.', 'error');
            return;
          }
        }
        const url = `/index.html?testplay=${encodeURIComponent(scene.id)}`;
        if (win) win.location.href = url;
        else window.location.href = url;
        ctx.toast(`Test play opened scene "${scene.title || scene.id}"`, 'ok');
      } catch (err) {
        win?.close();
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }

    if (scene) {
      const up = target.closest('[data-step-up]') as HTMLElement | null;
      const down = target.closest('[data-step-down]') as HTMLElement | null;
      const remove = target.closest('[data-step-remove]') as HTMLElement | null;
      if (up || down || remove) {
        const events: any[] = scene.event || [];
        const i = Number((up || down || remove)!.dataset[up ? 'stepUp' : down ? 'stepDown' : 'stepRemove']);
        if (up && i > 0) [events[i - 1], events[i]] = [events[i], events[i - 1]];
        else if (down && i < events.length - 1) [events[i + 1], events[i]] = [events[i], events[i + 1]];
        else if (remove && Number.isInteger(i)) events.splice(i, 1);
        scene.event = events;
        ctx.store.touch('story');
        renderSceneEditor();
        return;
      }
    }

    // ---- chapters ----
    if (action === 'chapter-new') {
      const id = uniqueId('chapter', story.chapters.map((c: any) => c.id));
      story.chapters.push({ id, title: 'New Chapter', summary: '', order: story.chapters.reduce((m: number, c: any) => Math.max(m, Number(c.order) || 0), 0) + 1, status: 'planned' });
      selectedChapterId = id;
      ctx.store.touch('story');
      renderTab();
      return;
    }
    // ---- quests ----
    if (action === 'quest-new') {
      const id = uniqueId('quest', story.quests.map((q: any) => q.id));
      const q = { ...defaultQuest(), id };
      story.quests.push(q);
      selectedQuestId = id;
      ctx.store.touch('story');
      noticeEl.innerHTML = '';
      renderTab();
      return;
    }
    const q = story.quests.find((x: any) => x.id === selectedQuestId);
    if (q) {
      if (action === 'quest-step-add') {
        if (!Array.isArray(q.steps)) q.steps = [];
        q.steps.push({ id: uniqueId('step', q.steps.map((s: any) => s.id)), text: 'New step', doneFlag: '' });
        ctx.store.touch('story');
        const box = qs(root, '#quest-editor');
        if (box) box.innerHTML = questEditorHtml(ctx, story, q);
        return;
      }
      if (action === 'quest-reward-item-add') {
        if (!q.rewards || !Array.isArray(q.rewards.items)) q.rewards = { ...(q.rewards || {}), items: [] };
        q.rewards.items.push({ itemId: d.items[0]?.id || '', count: 1 });
        ctx.store.touch('story');
        const box = qs(root, '#quest-editor');
        if (box) box.innerHTML = questEditorHtml(ctx, story, q);
        return;
      }
      const qUp = target.closest('[data-qstep-up]') as HTMLElement | null;
      const qDown = target.closest('[data-qstep-down]') as HTMLElement | null;
      const qRem = target.closest('[data-qstep-remove]') as HTMLElement | null;
      if (qUp || qDown || qRem) {
        const stepsArr: any[] = q.steps || [];
        const i = Number((qUp || qDown || qRem)!.dataset[qUp ? 'qstepUp' : qDown ? 'qstepDown' : 'qstepRemove']);
        if (qUp && i > 0) [stepsArr[i - 1], stepsArr[i]] = [stepsArr[i], stepsArr[i - 1]];
        else if (qDown && i < stepsArr.length - 1) [stepsArr[i + 1], stepsArr[i]] = [stepsArr[i], stepsArr[i + 1]];
        else if (qRem) stepsArr.splice(i, 1);
        q.steps = stepsArr;
        ctx.store.touch('story');
        const box = qs(root, '#quest-editor');
        if (box) box.innerHTML = questEditorHtml(ctx, story, q);
        return;
      }
      const rRem = target.closest('[data-qreward-remove]') as HTMLElement | null;
      if (rRem) {
        q.rewards.items.splice(Number(rRem.dataset.qrewardRemove), 1);
        ctx.store.touch('story');
        const box = qs(root, '#quest-editor');
        if (box) box.innerHTML = questEditorHtml(ctx, story, q);
        return;
      }
    }

    if (action === 'story-save') {
      const btn = actionEl as HTMLButtonElement;
      btn.disabled = true;
      try {
        const res = await ctx.save('story');
        const ok = showSaveNotice(noticeEl, res, 'story.json');
        ctx.toast(ok ? 'Saved story to data/story.json' : 'Saved with validation issues — see the notice', ok ? 'ok' : 'error');
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
    }
  });

  // -------------------------------------------------------------------------
  // Input / change delegation
  // -------------------------------------------------------------------------
  const onEdit = (ev: Event) => {
    const target = ev.target as HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
    const toggle = target.tagName === 'SELECT' || (target instanceof HTMLInputElement && (target.type === 'checkbox' || target.type === 'file'));
    if ((toggle && ev.type !== 'change') || (!toggle && ev.type !== 'input')) return;
    const scene = story.scenes.find((s: any) => s.id === selectedSceneId);
    const q = story.quests.find((x: any) => x.id === selectedQuestId);

    if (target.dataset.storyTab !== undefined) return;

    // Scene fields
    if (scene && target.dataset.sceneField) {
      const key = target.dataset.sceneField;
      if (key === 'order') scene.order = Math.round(Number(target.value) || 0);
      else scene[key] = target.value;
      if (key === 'links' || key === 'characters' || key === 'lore') return;
      ctx.store.touch('story');
      // keep list + flow up to date when names/triggers change
      if (['title', 'chapterId', 'order', 'trigger', 'status', 'mapId'].includes(key)) {
        const list = qs(root, '[data-testid="scene-list"]');
        if (list) list.innerHTML = sceneListHtml();
      }
      if (key === 'trigger') {
        const chips = qs(root, '#scene-editor .chips');
        if (chips) chips.innerHTML = `<span class="badge badge-gold">${esc(scene.chapterId || 'no chapter')}</span>${scene.trigger ? `<span class="badge badge-blue">${esc(scene.trigger)}</span>` : ''}<span class="badge">${(scene.event || []).length} step${(scene.event || []).length === 1 ? '' : 's'}</span>`;
      }
      if (key === 'chapterId') {
        const chips = qs(root, '#scene-editor .chips');
        if (chips) chips.innerHTML = `<span class="badge badge-gold">${esc(scene.chapterId || 'no chapter')}</span>${scene.trigger ? `<span class="badge badge-blue">${esc(scene.trigger)}</span>` : ''}<span class="badge">${(scene.event || []).length} step${(scene.event || []).length === 1 ? '' : 's'}</span>`;
      }
      return;
    }
    if (scene && target.dataset.sceneLink !== undefined && target.type === 'checkbox') {
      const id = target.dataset.sceneLink;
      const set = new Set<string>(scene.links || []);
      if ((target as HTMLInputElement).checked) set.add(id);
      else set.delete(id);
      scene.links = story.scenes.map((s: any) => s.id).filter((sid: string) => set.has(sid));
      ctx.store.touch('story');
      const list = qs(root, '[data-testid="scene-list"]');
      if (list) list.innerHTML = sceneListHtml();
      return;
    }
    if (scene && target.dataset.sceneCharacter !== undefined && target.type === 'checkbox') {
      const id = target.dataset.sceneCharacter;
      const set = new Set<string>(scene.characters || []);
      if ((target as HTMLInputElement).checked) set.add(id);
      else set.delete(id);
      scene.characters = [...set];
      ctx.store.touch('story');
      return;
    }
    if (scene && target.dataset.sceneLore !== undefined && target.type === 'checkbox') {
      const id = target.dataset.sceneLore;
      const set = new Set<string>(scene.lore || []);
      if ((target as HTMLInputElement).checked) set.add(id);
      else set.delete(id);
      scene.lore = [...set];
      ctx.store.touch('story');
      return;
    }

    // Script steps
    if (scene && target.dataset.stepOp !== undefined) {
      const i = Number(target.dataset.stepOp);
      const events: any[] = scene.event || [];
      if (events[i] && events[i].op !== target.value) {
        events[i] = defaultStep(target.value, ctx, story);
        ctx.store.touch('story');
        renderSceneEditor();
      }
      return;
    }
    if (scene && target.dataset.stepIndex !== undefined && target.dataset.stepField) {
      const i = Number(target.dataset.stepIndex);
      const key = target.dataset.stepField;
      const step = (scene.event || [])[i];
      if (!step) return;
      if (target.type === 'checkbox') step[key] = (target as HTMLInputElement).checked;
      else if (['dx', 'dy', 'ms', 'count', 'amount', 'value', 'x', 'y'].includes(key)) step[key] = Number(target.value) || 0;
      else step[key] = target.value;
      ctx.store.touch('story');
      return;
    }
    if (scene && target.dataset.stepJson !== undefined) {
      const i = Number(target.dataset.stepJson);
      const step = (scene.event || [])[i];
      const errEl = qs(root, `[data-step-error="${i}"]`);
      if (!step) return;
      try {
        const parsed = JSON.parse(target.value);
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Expected a JSON object.');
        for (const k of Object.keys(step)) if (k !== 'op') delete step[k];
        Object.assign(step, parsed);
        if (errEl) { errEl.textContent = ''; errEl.style.color = ''; }
        ctx.store.touch('story');
      } catch (err) {
        if (errEl) {
          errEl.textContent = `Not applied: ${err instanceof Error ? err.message : String(err)}`;
          errEl.style.color = 'var(--ed-red)';
        }
      }
      return;
    }

    // Chapters
    if (target.dataset.chapterField) {
      const idx = Number(target.dataset.chapterIndex);
      const ch = story.chapters[idx];
      if (!ch) return;
      const key = target.dataset.chapterField;
      ch[key] = key === 'order' ? Math.round(Number(target.value) || 0) : target.value;
      ctx.store.touch('story');
      return;
    }

    // Quests
    if (q && target.dataset.questField) {
      const key = target.dataset.questField;
      q[key] = target.value;
      ctx.store.touch('story');
      const list = qs(root, '[data-testid="quest-list"]');
      if (list) list.innerHTML = questListHtml();
      return;
    }
    if (q && target.dataset.qstepField && target.dataset.qstepIndex !== undefined) {
      const i = Number(target.dataset.qstepIndex);
      if (q.steps[i]) q.steps[i][target.dataset.qstepField] = target.value;
      ctx.store.touch('story');
      return;
    }
    if (q && target.dataset.questRewardGold !== undefined) {
      q.rewards.gold = Math.max(0, Math.round(Number(target.value) || 0));
      ctx.store.touch('story');
      return;
    }
    if (q && target.dataset.qrewardItem !== undefined) {
      q.rewards.items[Number(target.dataset.qrewardItem)].itemId = target.value;
      ctx.store.touch('story');
      return;
    }
    if (q && target.dataset.qrewardCount !== undefined) {
      q.rewards.items[Number(target.dataset.qrewardCount)].count = Math.max(1, Math.round(Number(target.value) || 1));
      ctx.store.touch('story');
      return;
    }
    if (q && target.dataset.qrewardLore !== undefined && target.type === 'checkbox') {
      const id = target.dataset.qrewardLore;
      const set = new Set<string>(q.rewards.lore || []);
      if ((target as HTMLInputElement).checked) set.add(id);
      else set.delete(id);
      q.rewards.lore = d.lore.map((l: any) => l.id).filter((lid: string) => set.has(lid));
      ctx.store.touch('story');
      return;
    }
  };
  root.addEventListener('input', onEdit);
  root.addEventListener('change', onEdit);
}
