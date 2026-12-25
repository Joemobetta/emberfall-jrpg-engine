/** Project checks page: validates every data file and runs the load/save/reload round-trip test. */
import { getJson, sendJson } from '../api';
import { esc, qs, fmtBytes, noticeHtml, issueListHtml, type EditorContext } from '../ui';

let lastReport: any = null;
let lastRoundTrip: any = null;
let lastCheckedAt: string | null = null;
let roundTripRunning = false;

function timeLabel(iso?: string | null): string {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' });
  } catch {
    return String(iso);
  }
}

function groupedHtml(errors: any[]): string {
  if (!errors.length) return `<div class="notice notice-ok"><strong>No errors or warnings.</strong>Every data file is valid.</div>`;
  const byFile = new Map<string, any[]>();
  for (const e of errors) {
    const key = e.file || '(project)';
    if (!byFile.has(key)) byFile.set(key, []);
    byFile.get(key)!.push(e);
  }
  return [...byFile.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([file, list]) => {
      const errs = list.filter((i) => i.severity === 'error').length;
      const warns = list.length - errs;
      return `<div class="error-file" data-testid="checks-file-${file.replace(/[^a-zA-Z0-9]+/g, '_')}">
        <div class="error-file-head">
          <span>data/${esc(file)}</span>
          <span class="chips">${errs ? `<span class="badge badge-red">${errs} error${errs === 1 ? '' : 's'}</span>` : ''}${warns ? `<span class="badge badge-gold">${warns} warning${warns === 1 ? '' : 's'}</span>` : ''}</span>
        </div>
        <div class="error-file-body">
          ${list
            .map(
              (i) => `<div class="error-row ${i.severity === 'warning' ? 'warning' : ''}">
                <span class="badge ${i.severity === 'error' ? 'badge-red' : 'badge-gold'}">${esc(i.severity)}</span>
                <code>${esc(i.field || '(file)')}</code>
                <span>${esc(i.message)}</span>
              </div>`,
            )
            .join('')}
        </div>
      </div>`;
    })
    .join('');
}

function reportHtml(report: any): string {
  const errors: any[] = report.errors || [];
  const errCount = errors.filter((e) => e.severity === 'error').length;
  const warnCount = errors.length - errCount;
  const artCheck = report.artCheck || null;
  const artErrors = artCheck ? (artCheck.errors || []).filter((e: any) => e.severity === 'error').length : 1;
  const artWarnings = artCheck ? (artCheck.errors || []).length - artErrors : 0;
  const sc = report.styleCheck || null;
  return `
    <div class="check-cards">
      <div class="check-card ${errCount ? 'bad' : 'ok'}"><small>Validation errors</small><strong data-testid="checks-error-count">${errCount}</strong><span class="dim small">${warnCount} warning${warnCount === 1 ? '' : 's'}</span></div>
      <div class="check-card ${errCount ? 'bad' : 'ok'}"><small>Overall data status</small><strong data-testid="checks-status">${report.ok ? 'PASS' : 'FAIL'}</strong><span class="dim small">${report.filesChecked ?? '?'} JSON files checked</span></div>
      <div class="check-card ${artErrors ? 'bad' : artWarnings ? 'warn' : 'ok'}"><small>Art manifest</small><strong data-testid="checks-art-status">${!artCheck ? 'MISSING' : artErrors ? `${artErrors} ERR` : artWarnings ? `${artWarnings} WARN` : 'OK'}</strong><span class="dim small">${artCheck ? `${artCheck.assetsChecked} assets · ${artCheck.imagesOnDisk} images on disk` : 'not found'}</span></div>
      <div class="check-card ${!sc ? 'bad' : sc.ok ? (sc.summary.warnings ? 'warn' : 'ok') : 'bad'}"><small>Style check</small><strong data-testid="checks-style-status">${!sc ? 'MISSING' : sc.ok ? (sc.summary.warnings ? `${sc.summary.warnings} WARN` : 'OK') : `${sc.summary.errors} ERR`}</strong><span class="dim small">${sc ? `${sc.summary.images} images · ${sc.summary.imagesWithOffPalette} with off-palette pixels` : 'palette.json missing'}</span></div>
      <div class="check-card ${lastRoundTrip ? (lastRoundTrip.ok ? 'ok' : 'bad') : ''}"><small>Round trip</small><strong data-testid="checks-roundtrip-status">${lastRoundTrip ? (lastRoundTrip.ok ? `${lastRoundTrip.passed}/${lastRoundTrip.files}` : `${lastRoundTrip.failed} FAIL`) : 'NOT RUN'}</strong><span class="dim small">${lastRoundTrip ? `ran ${timeLabel(lastRoundTrip.ranAt)}` : 'load → save → reload → compare'}</span></div>
    </div>
    <div class="card" style="margin-bottom:14px" data-testid="checks-errors">
      <div class="card-head">
        <div><div class="card-kicker">Data validation</div><h3>Errors by file and field</h3></div>
        <span class="card-note">${lastCheckedAt ? `Checked at ${esc(lastCheckedAt)}` : ''}</span>
      </div>
      <div class="card-pad">
        <p class="small muted" style="margin:0 0 10px">Validates characters, classes, abilities, items, equipment, tools, enemies, encounters, shops, spirits, summons, dialogues, story, lore, NPCs, maps, project, the master palette, icon slot mappings and the art manifest.</p>
        ${groupedHtml(errors)}
      </div>
    </div>
    ${artCheck ? `<div class="card" style="margin-bottom:14px">
      <div class="card-head"><div><div class="card-kicker">Art manifest</div><h3>data/art-manifest.json vs public/assets</h3></div><span class="chips">${artErrors ? `<span class="badge badge-red">${artErrors} error${artErrors === 1 ? '' : 's'}</span>` : `<span class="badge badge-green">valid</span>`}${artWarnings ? `<span class="badge badge-gold">${artWarnings} warning${artWarnings === 1 ? '' : 's'}</span>` : ''}</span></div>
      <div class="card-pad">
        <div class="kv-list">
          <div class="kv"><span>Assets in manifest</span><strong>${artCheck.assetsChecked}</strong></div>
          <div class="kv"><span>Images on disk (public/assets)</span><strong>${artCheck.imagesOnDisk}</strong></div>
          <div class="kv"><span>Untracked images</span><strong>${(artCheck.untracked || []).length ? esc((artCheck.untracked || []).join(', ')) : 'none'}</strong></div>
        </div>
        <div class="preview-note">Rebuild or check from a terminal with <span class="mono">npm run art:sync</span> and <span class="mono">npm run art:check</span>.</div>
      </div>
    </div>` : ''}${sc ? `<div class="card" style="margin-bottom:14px" data-testid="checks-style">
      <div class="card-head"><div><div class="card-kicker">Style check</div><h3>Palette, pixel density and outlines</h3></div><span class="chips">${sc.summary.errors ? `<span class="badge badge-red">${sc.summary.errors} error${sc.summary.errors === 1 ? '' : 's'}</span>` : '<span class="badge badge-green">no errors</span>'}${sc.summary.warnings ? `<span class="badge badge-gold">${sc.summary.warnings} warning${sc.summary.warnings === 1 ? '' : 's'}</span>` : ''}</span></div>
      <div class="card-pad">
        <div class="kv-list">
          <div class="kv"><span>Master palette</span><strong>${sc.palette ? `${sc.palette.colours} colours · outline ${esc(sc.palette.outline || 'n/a')}` : 'missing'}</strong></div>
          <div class="kv"><span>Images scanned (PNG analysed)</span><strong>${sc.summary.images} (${sc.summary.pngs})</strong></div>
          <div class="kv"><span>Images with off-palette pixels</span><strong>${sc.summary.imagesWithOffPalette}</strong></div>
          <div class="kv"><span>Smooth shading / gradients</span><strong>${sc.summary.imagesWithSmoothGradient}</strong></div>
          <div class="kv"><span>Mixed pixel density</span><strong>${sc.summary.imagesWithMixedDensity}</strong></div>
          <div class="kv"><span>Soft (semi-transparent) edges</span><strong>${sc.summary.imagesWithSoftEdges}</strong></div>
          <div class="kv"><span>Consistent dark outline</span><strong>${sc.summary.imagesWithOutline}</strong></div>
        </div>
        ${sc.errors.length ? `<div class="issue-list" style="margin-top:10px">${sc.errors.map((e: any) => `<div class="issue"><span class="badge badge-red">error</span>${e.field ? `<code>${esc(e.field)}</code>` : ''}<span>${esc(e.message)}</span></div>`).join('')}</div>` : ''}
        <div class="preview-note">Run <span class="mono">npm run style:check</span> in a terminal for the full per-image report. Off-palette counts and style flags for each image are listed on the Assets page.</div>
      </div>
    </div>` : ''}`;
}

function roundTripHtml(): string {
  if (roundTripRunning) return `<div class="notice notice-info"><strong>Running round-trip test…</strong>Loading, saving to a temporary folder, reloading and comparing each JSON file.</div>`;
  if (!lastRoundTrip) {
    return `<div class="empty-state" data-testid="checks-roundtrip-empty"><strong>Not run yet.</strong><span>Loads every JSON file under data/, saves a canonical copy, reloads it and compares the parsed data and text.</span></div>`;
  }
  const rt = lastRoundTrip;
  const failures = (rt.results || []).filter((r: any) => !r.ok);
  return `
    <div data-testid="checks-roundtrip-result" data-ok="${rt.ok ? 'true' : 'false'}">
      ${noticeHtml(
        rt.ok ? 'ok' : 'error',
        rt.ok
          ? `Round trip passed: ${rt.passed} of ${rt.files} files`
          : `Round trip failed: ${rt.failed} of ${rt.files} files`,
        `<div class="small">Each file was loaded, saved, reloaded and compared. ${rt.ok ? 'Reloaded data matches the saved data.' : 'See the failing files below.'} Ran at ${esc(timeLabel(rt.ranAt))}.</div>`,
      )}
      <div style="overflow-x:auto">
        <table class="file-table">
          <thead><tr><th>File</th><th>Status</th><th>Size</th><th>Result</th></tr></thead>
          <tbody>
            ${(rt.results || [])
              .map(
                (r: any, i: number) => `<tr data-testid="roundtrip-row-${i}">
                  <td class="mono">data/${esc(r.file)}</td>
                  <td><span class="badge ${r.ok ? 'badge-green' : 'badge-red'}">${r.ok ? 'pass' : 'FAIL'}</span></td>
                  <td class="num">${esc(fmtBytes(r.bytes || 0))}</td>
                  <td>${esc(r.message || '')}</td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
      ${failures.length ? `<div class="notice notice-error" style="margin-top:10px"><strong>${failures.length} file${failures.length === 1 ? '' : 's'} failed the round trip</strong>${issueListHtml(failures.map((f: any) => ({ file: `data/${f.file}`, message: f.message || 'Mismatch' })))}</div>` : ''}
    </div>`;
}

export function renderChecksPage(root: HTMLElement, ctx: EditorContext): void {
  root.innerHTML = `
    <div class="page-intro">
      <p>Validate every data file and prove that the editor's data survives a full round trip: load JSON, save it, reload it and compare. Errors show the file and field to fix.</p>
      <div class="badge badge-gold">Project checks</div>
    </div>
    <div class="toolbar-row">
      <button class="btn" type="button" id="checks-refresh" data-testid="checks-refresh">↻ Run validation again</button>
      <button class="btn btn-primary" type="button" id="checks-roundtrip-run" data-testid="checks-roundtrip-run">Run round-trip test</button>
      <span class="dim small" id="checks-stamp">${ctx.store.dirty.size ? `⚠ ${ctx.store.dirty.size} unsaved change${ctx.store.dirty.size === 1 ? '' : 's'} in the editor — saved files are checked.` : 'Checks read the saved files in data/.'}</span>
    </div>
    <div id="checks-summary"></div>
    <div class="card">
      <div class="card-head"><div><div class="card-kicker">Round-trip test</div><h3>Load → save → reload → compare</h3></div><span class="card-note">Uses a temporary folder; data/ is not modified</span></div>
      <div class="card-pad" id="checks-roundtrip-box">${roundTripHtml()}</div>
    </div>`;

  const summaryEl = qs<HTMLElement>(root, '#checks-summary')!;
  const roundTripBox = qs<HTMLElement>(root, '#checks-roundtrip-box')!;

  function renderAll(): void {
    summaryEl.innerHTML = lastReport
      ? reportHtml(lastReport)
      : `<div class="notice notice-info"><strong>Running validation…</strong></div>`;
    roundTripBox.innerHTML = roundTripHtml();
    const refreshBtn = qs<HTMLButtonElement>(root, '#checks-refresh');
    if (refreshBtn) refreshBtn.disabled = false;
    const rtBtn = qs<HTMLButtonElement>(root, '#checks-roundtrip-run');
    if (rtBtn) rtBtn.disabled = roundTripRunning;
  }

  async function loadReport(manual = false): Promise<void> {
    const refreshBtn = qs<HTMLButtonElement>(root, '#checks-refresh');
    if (refreshBtn) refreshBtn.disabled = true;
    try {
      lastReport = await getJson('/api/checks');
      lastCheckedAt = timeLabel(lastReport.checkedAt || new Date().toISOString()) || null;
      renderAll();
      if (manual) ctx.toast(lastReport.ok ? 'Validation passed — all data files are valid' : `Validation found ${lastReport.summary?.errors ?? 0} errors`, lastReport.ok ? 'ok' : 'error');
    } catch (err) {
      summaryEl.innerHTML = noticeHtml('error', 'Could not load project checks', `<div class="small">${esc(err instanceof Error ? err.message : String(err))}</div>`);
      const refreshBtn2 = qs<HTMLButtonElement>(root, '#checks-refresh');
      if (refreshBtn2) refreshBtn2.disabled = false;
      ctx.toast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  async function runRoundTrip(): Promise<void> {
    if (roundTripRunning) return;
    roundTripRunning = true;
    renderAll();
    try {
      lastRoundTrip = await sendJson('/api/checks/roundtrip', 'POST', {});
      ctx.toast(lastRoundTrip.ok ? `Round trip passed (${lastRoundTrip.passed}/${lastRoundTrip.files} files)` : `Round trip failed (${lastRoundTrip.failed} files)`, lastRoundTrip.ok ? 'ok' : 'error');
    } catch (err) {
      ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      lastRoundTrip = { ok: false, files: 0, passed: 0, failed: 1, results: [{ file: '(request)', ok: false, bytes: 0, message: err instanceof Error ? err.message : String(err) }], ranAt: new Date().toISOString() };
    } finally {
      roundTripRunning = false;
      renderAll();
    }
  }

  root.addEventListener('click', (ev) => {
    const target = ev.target as HTMLElement;
    if (target.closest('#checks-refresh')) {
      void loadReport(true);
      return;
    }
    if (target.closest('#checks-roundtrip-run')) {
      void runRoundTrip();
    }
  });

  renderAll();
  void loadReport(false);
}
