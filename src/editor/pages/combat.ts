/** Combat page: installed combat modules, active module switch, folder/zip import with validation. */
import { getJson, sendJson, uploadCombatZip } from '../api';
import { esc, noticeHtml, type EditorContext } from '../ui';

interface CombatModuleInfo {
  id: string;
  folder: string;
  name: string;
  version: string;
  description?: string;
  valid: boolean;
  active: boolean;
  errors: string[];
}

interface CombatList {
  ok?: boolean;
  active: string;
  configured?: boolean;
  notice?: string | null;
  fallbackActive?: boolean;
  modules: CombatModuleInfo[];
  templateDir?: string;
}

interface ImportResult {
  kind: 'ok' | 'error';
  title: string;
  lines: string[];
}

let lastImport: ImportResult | null = null;
let busy = false;

function errorList(errors: string[] | undefined): string {
  const list = (errors || []).filter(Boolean);
  if (!list.length) return '';
  return `<ul class="small" style="margin:6px 0 0 18px; padding:0" data-testid="combat-errors">${list.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`;
}

function moduleRow(m: CombatModuleInfo): string {
  return `<div class="combat-module-card" data-testid="combat-module-${esc(m.id)}" data-valid="${m.valid}" data-active="${m.active}" style="border:1px solid var(--line,#2a3140); border-radius:10px; padding:12px; margin-bottom:10px; background:rgba(255,255,255,0.02)">
    <div style="display:flex; gap:10px; align-items:flex-start; justify-content:space-between; flex-wrap:wrap">
      <div>
        <div style="display:flex; gap:8px; align-items:center; flex-wrap:wrap">
          <strong data-testid="combat-module-name-${esc(m.id)}">${esc(m.name)}</strong>
          <code class="mono">${esc(m.id)}</code>
          <span class="badge">v${esc(m.version)}</span>
          ${m.active ? '<span class="badge badge-green" data-testid="combat-module-active-badge">ACTIVE</span>' : ''}
          ${m.valid ? '<span class="badge badge-green" data-testid="combat-module-valid">valid</span>' : '<span class="badge badge-red" data-testid="combat-module-invalid">invalid</span>'}
        </div>
        ${m.description ? `<div class="small muted" style="margin-top:4px">${esc(m.description)}</div>` : ''}
        <div class="small dim" style="margin-top:4px">folder <span class="mono">public/combat/${esc(m.folder)}</span></div>
        ${m.valid ? '' : errorList(m.errors)}
      </div>
      <div>
        ${
          m.active
            ? '<span class="small muted">In use by the game and server</span>'
            : `<button class="btn" type="button" data-testid="combat-activate-${esc(m.id)}" data-combat-activate="${esc(m.id)}" ${m.valid ? '' : 'disabled'}>Set active</button>`
        }
      </div>
    </div>
  </div>`;
}

function importStatusHtml(): string {
  if (!lastImport) return '';
  const cls = lastImport.kind === 'ok' ? 'notice-ok' : 'notice-error';
  return `<div class="${cls}" data-testid="combat-import-status" data-kind="${lastImport.kind}" style="margin-top:10px">
    <strong>${esc(lastImport.title)}</strong>
    ${lastImport.lines.length ? `<ul class="small" style="margin:6px 0 0 18px; padding:0">${lastImport.lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul>` : ''}
  </div>`;
}

export async function renderCombatPage(root: HTMLElement, ctx: EditorContext): Promise<void> {
  let data: CombatList;
  try {
    data = await getJson<CombatList>('/api/combat');
  } catch (err) {
    root.innerHTML = `<div class="notice notice-error"><strong>Could not load combat modules.</strong><div class="small">${esc(err instanceof Error ? err.message : String(err))}</div></div>`;
    return;
  }
  const activeModule = data.modules.find((m) => m.id === data.active) || null;
  const activeValid = Boolean(activeModule && activeModule.valid);
  const activeLabel = activeValid
    ? `${activeModule!.name} (${activeModule!.id} v${activeModule!.version})`
    : `${data.active} — missing or invalid, the game falls back to sun`;

  root.innerHTML = `
    <div class="page-intro">
      <p>Combat rules are swappable modules under <span class="mono">public/combat/&lt;id&gt;/</span>. The game and the online delve server both load the active module from <span class="mono">data/combat.json</span>. Every module needs <span class="mono">manifest.json</span>, <span class="mono">module.js</span> and <span class="mono">rules.json</span>.</p>
      <div class="badge badge-gold">data/combat.json</div>
    </div>

    <div class="card card-pad" style="margin-bottom:14px" data-testid="combat-active-card" data-active="${esc(data.active)}" data-valid="${activeValid}">
      <div class="card-kicker" style="margin-bottom:6px">Active combat module</div>
      <div style="display:flex; gap:10px; align-items:center; flex-wrap:wrap">
        <strong data-testid="combat-active-id" style="font-size:18px">${esc(data.active)}</strong>
        <span class="badge ${activeValid ? 'badge-green' : 'badge-red'}" data-testid="combat-active-valid">${activeValid ? 'valid' : 'invalid'}</span>
      </div>
      <div class="small muted" style="margin-top:4px">${esc(activeLabel)}</div>
      ${data.notice ? `<div class="notice notice-info" style="margin-top:8px" data-testid="combat-active-notice">${esc(data.notice)}</div>` : ''}
      ${data.fallbackActive ? `<div class="notice notice-error" style="margin-top:8px" data-testid="combat-fallback-warning"><strong>Fallback in use.</strong> ${esc(data.active)} is missing or invalid. The game and server use <code>sun</code> until this is fixed.</div>` : ''}
      <div class="small dim" style="margin-top:8px">Both the game and the online delve server must accept the active module. Restart the delve server after changing the active module.</div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head">
        <div><div class="card-kicker">Installed modules</div><h3>Loaded from public/combat/</h3></div>
        <button class="btn" type="button" id="combat-refresh" data-testid="combat-refresh">Refresh</button>
      </div>
      <div class="card-pad" data-testid="combat-modules">
        ${data.modules.length ? data.modules.map(moduleRow).join('') : '<div class="notice notice-info">No combat modules found under public/combat/.</div>'}
      </div>
    </div>

    <div class="card" style="margin-bottom:14px">
      <div class="card-head">
        <div><div class="card-kicker">Import a module</div><h3>Folder or zip with manifest.json, module.js and rules.json</h3></div>
      </div>
      <div class="card-pad">
        <p class="small muted" style="margin:0 0 10px">Choose a folder or a .zip that contains the three files (a single wrapper folder is fine). The module is validated first: missing fields, a bad version, forbidden APIs and functions that throw on a probe input are refused with the reason. A refused module is not written and cannot break the game.</p>
        <div class="upload-panel" style="display:flex; gap:14px; flex-wrap:wrap; align-items:flex-end">
          <label class="field"><span class="field-label">From a folder</span><input type="file" id="combat-import-folder" data-testid="combat-import-folder" webkitdirectory multiple></label>
          <label class="field"><span class="field-label">From a .zip</span><input type="file" id="combat-import-zip" data-testid="combat-import-zip" accept=".zip,application/zip"></label>
        </div>
        ${importStatusHtml()}
        <div class="preview-note" style="margin-top:10px">Starter template: <span class="mono">${esc(data.templateDir || 'public/combat/_template')}/</span> — copy it, change the id in <span class="mono">manifest.json</span>, then import. See <span class="mono">docs/COMBAT_MODULES.md</span>.</div>
      </div>
    </div>`;

  const refresh = async (): Promise<void> => {
    await renderCombatPage(root, ctx);
  };

  root.querySelectorAll<HTMLButtonElement>('[data-combat-activate]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      if (busy) return;
      const id = btn.dataset.combatActivate || '';
      busy = true;
      btn.disabled = true;
      try {
        await sendJson('/api/combat/active', 'POST', { active: id });
        ctx.toast(`Active combat module set to ${id}.`, 'ok');
        await refresh();
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
        btn.disabled = false;
      } finally {
        busy = false;
      }
    });
  });

  root.querySelector<HTMLButtonElement>('#combat-refresh')?.addEventListener('click', () => void refresh());

  const runImport = async (run: () => Promise<any>, label: string): Promise<void> => {
    if (busy) return;
    busy = true;
    lastImport = null;
    try {
      const res = await run();
      lastImport = {
        kind: 'ok',
        title: `Imported combat module "${res.id || res.module?.id}" (${res.module?.name || 'module'} v${res.module?.version || '?'}).`,
        lines: ['It is listed above as valid. Use "Set active" to switch the game to it.'],
      };
      ctx.toast(`Imported combat module ${res.id || ''}.`, 'ok');
    } catch (err: any) {
      const lines = Array.isArray(err?.errors) && err.errors.length ? err.errors : [err instanceof Error ? err.message : String(err)];
      lastImport = { kind: 'error', title: `${label} was refused.`, lines };
      ctx.toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      busy = false;
      await refresh();
    }
  };

  root.querySelector<HTMLInputElement>('#combat-import-folder')?.addEventListener('change', (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const files = Array.from(input.files || []);
    input.value = '';
    if (!files.length) return;
    void runImport(async () => {
      const map: Record<string, string> = {};
      for (const file of files) {
        const rel = (file as any).webkitRelativePath || file.name;
        if (!/\.(json|js|mjs)$/i.test(file.name)) continue;
        if (file.size > 512 * 1024) throw new Error(`${file.name} is too large (limit 512 KB).`);
        map[rel] = await file.text();
      }
      return sendJson('/api/combat/import', 'POST', { files: map });
    }, 'Folder import');
  });

  root.querySelector<HTMLInputElement>('#combat-import-zip')?.addEventListener('change', (ev) => {
    const input = ev.currentTarget as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    void runImport(() => uploadCombatZip(file), 'Zip import');
  });
}
