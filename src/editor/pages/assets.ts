/** Asset browser: every image in public/assets, preview, usage, upload/replace and manifest sync. */
import { uploadAsset, getJson, sendJson } from '../api';
import { esc, qs, fmtBytes, noticeHtml, issueListHtml, type EditorContext } from '../ui';

interface AssetImage {
  rel: string;
  path: string;
  size: { width: number; height: number; type?: string } | null;
  bytes: number;
}

let images: AssetImage[] = [];
let searchQuery = '';
let lastArtCheck: any = null;
let lastStyleCheck: any = null;
let lastPalette: any = null;
let noticeState: { kind: 'ok' | 'error' | 'warn' | 'info'; title: string; body: string } | null = null;

function tid(rel: string): string {
  return rel.replace(/[^a-zA-Z0-9]+/g, '_');
}

/** Human-readable places where an art asset is used by game data. */
function assetUsage(ctx: EditorContext, asset: any): string[] {
  const d = ctx.store.data;
  const lines: string[] = [];
  const key = asset.key;
  switch (asset.kind) {
    case 'tileset': {
      const maps = Object.values(ctx.store.maps).filter((m: any) => m?.tileset === key).map((m: any) => `${m.name || m.id} (${m.id})`);
      lines.push(maps.length ? `Tileset for map${maps.length === 1 ? '' : 's'}: ${maps.join(', ')}` : 'Tileset (not assigned to a map)');
      break;
    }
    case 'sprite': {
      const heroes = d.characters.filter((c: any) => c.sprite === key).map((c: any) => c.name || c.id);
      const npcs = d.npcs.filter((n: any) => n.sprite === key).map((n: any) => n.name || n.id);
      if (heroes.length) lines.push(`Hero sprite: ${heroes.join(', ')}`);
      if (npcs.length) lines.push(`NPC sprite: ${npcs.join(', ')}`);
      if (!heroes.length && !npcs.length) lines.push(`Overworld sprite sheet (4 directions × ${asset.columns || 4} frames per direction)`);
      break;
    }
    case 'portrait': {
      const heroes = d.characters.filter((c: any) => c.portrait === key).map((c: any) => c.name || c.id);
      const npcs = d.npcs.filter((n: any) => n.portrait === key).map((n: any) => n.name || n.id);
      const dlg = Object.entries(d.dialogues || {}).filter(([, node]: [string, any]) => node?.portrait === key).map(([id]) => id);
      if (heroes.length) lines.push(`Hero portrait: ${heroes.join(', ')}`);
      if (npcs.length) lines.push(`NPC portrait: ${npcs.join(', ')}`);
      if (dlg.length) lines.push(`Dialogue portrait: ${dlg.slice(0, 8).join(', ')}${dlg.length > 8 ? ` +${dlg.length - 8} more` : ''}`);
      if (!heroes.length && !npcs.length && !dlg.length) lines.push('Portrait (not referenced yet)');
      break;
    }
    case 'enemy': {
      const enemies = d.enemies.filter((e: any) => e.sprite === key).map((e: any) => e.name || e.id);
      lines.push(enemies.length ? `Battle / map enemy: ${enemies.join(', ')}` : 'Enemy sprite (not assigned)');
      if (asset.tier) lines.push(`Tier: ${asset.tier} · pick it on the Enemies page`);
      break;
    }
    case 'bg': {
      lines.push(key === 'battle' ? 'Battle scene background (behind enemies and party, 480×320)' : `Background image (${key})`);
      break;
    }
    case 'icons': {
      const slots: string[] = Array.isArray(asset.slots) ? asset.slots : [];
      if (key === 'items') {
        const all = [...d.items, ...d.equipment, ...d.tools];
        const mapped = all.filter((it: any) => slots.includes(it.id)).length;
        lines.push(`Item / equipment / tool icons: ${mapped} of ${all.length} entries mapped, ${slots.length} slots${slots.length ? ` (${slots.join(', ')})` : ''}`);
      } else if (key === 'commands') {
        lines.push(`Battle command icons: ${slots.length} slots (${slots.join(', ')})`);
      } else {
        lines.push(`Icon sheet (${key}): ${slots.length} slots`);
      }
      break;
    }
    case 'ui': {
      lines.push(key === 'battle-frame' ? 'Battle UI frame (480×320 overlay, transparent centre)' : key === 'title' ? 'Title screen background' : `UI image (${key})`);
      break;
    }
    case 'building': {
      const used: string[] = [];
      for (const m of Object.values(ctx.store.maps) as any[]) {
        const ents = (m?.entities || []).filter((e: any) => e && e.kind === 'building' && (e.building || e.sprite) === key);
        if (ents.length) used.push(`${m.name || m.id} (${m.id})`);
      }
      lines.push(used.length ? `Map building: ${used.join(', ')}` : 'Map building (not placed yet)');
      break;
    }
    case 'prop': {
      const propUse: Record<string, string> = {
        chest_closed: 'Chests (closed)', chest_open: 'Chests (opened)',
        save_on: 'Waystones / save points (lit)', save_off: 'Waystones / save points (idle)',
        sign: 'Map signs', gate_closed: 'Gates (closed)', gate_open: 'Gates (open)',
        crystal_on: 'Crystal switches (on)', crystal_off: 'Crystal switches (off)',
        torch_on: 'Torches (lit)', torch_off: 'Torches (unlit)',
        switch_on: 'Floor switches / pressure plates (on)', switch_off: 'Floor switches / pressure plates (off)',
        block: 'Pushable blocks', boss_rune: 'Boss rune circle', arrow: 'Longbow arrow projectile',
      };
      lines.push(propUse[key] || `Map prop (${key})`);
      break;
    }
    default:
      lines.push('Image asset (no gameplay reference yet)');
  }
  return lines;
}

export async function renderAssetsPage(root: HTMLElement, ctx: EditorContext): Promise<void> {
  root.innerHTML = `
    <div class="page-intro">
      <p>Every image under <span class="mono">public/assets</span>. Replace a file with the same pixel size to keep the art manifest valid, or upload a new image and sync the manifest to register it. The game loads art only through <span class="mono">data/art-manifest.json</span>.</p>
      <div class="badge badge-gold">data/art-manifest.json</div>
    </div>
    <div class="card card-pad" style="margin-bottom:14px">
      <div class="card-kicker" style="margin-bottom:8px">Upload a new image</div>
      <div class="upload-panel">
        <label class="field"><span class="field-label">Path under public/assets</span><input type="text" id="asset-upload-path" data-testid="asset-upload-path" value="portraits/" placeholder="portraits/navi_rin.png" spellcheck="false"></label>
        <label class="field"><span class="field-label">Image file (PNG, GIF, JPG, WebP, SVG)</span><input type="file" id="asset-upload-file" data-testid="asset-upload-file" accept=".png,.gif,.jpg,.jpeg,.webp,.svg,image/*"></label>
        <button class="btn btn-primary" type="button" id="asset-upload-btn" data-testid="asset-upload-btn">Upload</button>
        <button class="btn" type="button" id="asset-sync" data-testid="asset-sync">Sync manifest</button>
      </div>
      <div class="preview-note">New files are added to data/art-manifest.json automatically. Replacing an image keeps its asset id, so the game uses it with no code changes. Run <span class="mono">npm run art:check</span> and <span class="mono">npm run style:check</span> after swapping art by hand. Each card shows its off-palette share, outline colour and style flags from <span class="mono">data/palette.json</span>.</div>
    </div>
    <div class="card card-pad palette-card" id="asset-palette" data-testid="asset-palette" style="margin-bottom:14px"></div>
    <div id="asset-notice"></div>
    <div class="toolbar-row">
      <div class="search-box"><input type="search" id="asset-search" data-testid="asset-search" placeholder="Filter by file, asset id or where it is used…" value="${esc(searchQuery)}"></div>
      <span class="badge" id="asset-count" data-testid="asset-count"></span>
      <span class="badge" id="asset-art-status" data-testid="asset-art-status"></span>
    </div>
    <div class="asset-grid" id="asset-grid" data-testid="asset-grid"></div>`;

  const grid = qs<HTMLElement>(root, '#asset-grid')!;
  const paletteEl = qs<HTMLElement>(root, '#asset-palette')!;
  const noticeEl = qs<HTMLElement>(root, '#asset-notice')!;
  const statusEl = qs<HTMLElement>(root, '#asset-art-status')!;

  function renderPalette(): void {
    const pal = lastPalette;
    const colors: any[] = Array.isArray(pal?.colors) ? pal.colors : [];
    const sc = lastStyleCheck;
    const sum = sc?.summary;
    paletteEl.innerHTML = `
      <div class="card-kicker">Master palette · <span class="mono">data/palette.json</span></div>
      ${colors.length
        ? `<div class="palette-strip" data-testid="palette-strip">${colors
            .map((c, i) => `<span class="palette-swatch" data-testid="palette-swatch-${i}" data-hex="${esc(c.hex)}" style="background:${esc(c.hex)}" title="${esc(c.hex)} · ${esc(c.name || '')} — ${esc(c.role || '')}"></span>`)
            .join('')}</div>`
        : '<div class="dim small">Palette data/palette.json is missing or unreadable.</div>'}
      <div class="palette-note" data-testid="palette-summary">${colors.length ? `${colors.length} colours · outline <span class="mono">${esc(pal?.outline || 'n/a')}</span>` : ''}${
        sum ? ` · style check: <strong data-testid="palette-style-errors">${sum.errors}</strong> error${sum.errors === 1 ? '' : 's'}, <strong data-testid="palette-style-warnings">${sum.warnings}</strong> warning${sum.warnings === 1 ? '' : 's'} · ${sum.imagesWithOffPalette} image${sum.imagesWithOffPalette === 1 ? '' : 's'} with off-palette colours` : ''
      }</div>`;
  }

  function styleBadgesHtml(img: AssetImage): string {
    const sc = (lastStyleCheck?.images || []).find((i: any) => i.rel === img.rel);
    if (!sc) return '';
    if (sc.decodable === false) return '<span class="badge">Not analysed</span>';
    const badges: string[] = [];
    const offCls = sc.offPalettePixels > 0 ? 'badge-gold' : 'badge-green';
    badges.push(`<span class="badge ${offCls}" data-testid="asset-offpalette-${tid(img.rel)}" title="Opaque pixels that are not in data/palette.json">${sc.offPalettePct}% off-palette</span>`);
    if (sc.outlineHex) {
      const ok = sc.outlineInPalette === true || sc.outlineMatches === true;
      badges.push(`<span class="badge ${ok ? 'badge-green' : 'badge-gold'}" data-testid="asset-outline-${tid(img.rel)}" title="Most common dark colour on the border of transparency (must be a palette colour)">outline ${esc(sc.outlineHex)}</span>`);
    }
    if (sc.smoothGradient) badges.push(`<span class="badge badge-gold" data-testid="asset-smooth-${tid(img.rel)}" title="Smooth shading or gradients: ${sc.gradientPct}% gradient, ${sc.uniqueColours} colours">gradient</span>`);
    if (sc.mixedDensity) badges.push(`<span class="badge badge-gold" data-testid="asset-mixed-${tid(img.rel)}" title="${sc.paintedBlockPct}% painted blocks, ${sc.flatBlockPct}% flat blocks">mixed density</span>`);
    if (sc.semiAlphaPct > 2) badges.push(`<span class="badge badge-gold" data-testid="asset-soft-${tid(img.rel)}" title="${sc.partialAlphaPixels} semi-transparent pixels">soft edges</span>`);
    return badges.join('');
  }

  function refreshNotice(): void {
    if (!noticeState) {
      noticeEl.innerHTML = '';
      return;
    }
    noticeEl.innerHTML = noticeHtml(noticeState.kind, noticeState.title, noticeState.body);
  }

  async function loadImages(): Promise<void> {
    const res = await getJson('/api/assets');
    images = (res.images || []) as AssetImage[];
  }

  async function checkArt(): Promise<void> {
    try {
      const res = await getJson('/api/checks');
      lastArtCheck = res.artCheck || null;
      lastStyleCheck = res.styleCheck || null;
      lastPalette = res.palette || (ctx.store.data as any)?.palette || null;
      (ctx.store as any).bundle; // store reference kept for usage lookups
      const errs = (lastArtCheck?.errors || []) as any[];
      const real = errs.filter((e) => e.severity === 'error').length;
      const warns = errs.length - real;
      if (!lastArtCheck) {
        statusEl.className = 'badge badge-red';
        statusEl.textContent = 'Art manifest missing';
      } else if (real) {
        statusEl.className = 'badge badge-red';
        statusEl.textContent = `${real} manifest error${real === 1 ? '' : 's'} · ${warns} warning${warns === 1 ? '' : 's'}`;
      } else if (warns) {
        statusEl.className = 'badge badge-gold';
        statusEl.textContent = `Manifest OK · ${warns} warning${warns === 1 ? '' : 's'}`;
      } else {
        statusEl.className = 'badge badge-green';
        statusEl.textContent = `Manifest OK · ${lastArtCheck.assetsChecked} assets`;
      }
    } catch {
      statusEl.className = 'badge';
      statusEl.textContent = 'Manifest check unavailable';
    }
  }

  function cardHtml(img: AssetImage): string {
    const path = img.path;
    const assets = Object.values(ctx.store.art.assets || {}).filter((a: any) => a && a.path === path) as any[];
    const tracked = assets.length > 0;
    const sizeText = img.size ? `${img.size.width}×${img.size.height} px` : 'size unknown';
    const typeText = img.size?.type ? String(img.size.type).toUpperCase() : (img.rel.split('.').pop() || '').toUpperCase();
    const assetLines = assets
      .map((a) => {
        const frame = a.kind === 'tileset' || a.kind === 'sprite' || a.kind === 'enemy' || a.kind === 'prop' || a.kind === 'icons'
          ? `${a.frameWidth}×${a.frameHeight} · grid ${a.columns}×${a.rows}${a.kind === 'prop' ? ` · cell (${a.col ?? 0}, ${a.row ?? 0})` : ''}${a.kind === 'enemy' ? ` · ${a.frameCount || 1} frame${Number(a.frameCount) === 1 ? '' : 's'} · cell (${a.col ?? 0}, ${a.row ?? 0})` : ''}${a.kind === 'sprite' ? ` · ${a.columns} frame${Number(a.columns) === 1 ? '' : 's'}/direction` : ''}${a.kind === 'icons' ? ` · ${(a.slots || []).length} slots` : ''} · anchor ${a.anchor?.x ?? '?'},${a.anchor?.y ?? '?'}`
          : a.kind === 'building'
            ? `${a.frameWidth}×${a.frameHeight} · art ${a.art?.width ?? a.frameWidth}×${a.art?.height ?? a.frameHeight} · anchor ${a.anchor?.x ?? '?'},${a.anchor?.y ?? '?'}`
            : `${a.frameWidth}×${a.frameHeight} · anchor ${a.anchor?.x ?? '?'},${a.anchor?.y ?? '?'}`;
        const uses = assetUsage(ctx, a);
        return `<div style="margin-bottom:5px"><span class="badge badge-blue">${esc(a.kind)}.${esc(a.key)}</span> <span class="dim small">${esc(frame)}</span><div>${uses.map((u) => esc(u)).join('<br>')}</div></div>`;
      })
      .join('');
    const searchText = [img.rel, ...assets.map((a) => `${a.kind}.${a.key}`), ...assets.flatMap((a) => assetUsage(ctx, a))].join(' ').toLowerCase();
    return `<article class="asset-card" data-asset-card="${esc(img.rel)}" data-asset-search="${esc(searchText)}" data-testid="asset-card-${tid(img.rel)}">
      <div class="asset-thumb"><img src="${esc(ctx.store.assetUrl(path))}" alt="${esc(img.rel)}" loading="lazy"></div>
      <div class="asset-card-body">
        <div class="asset-path">${esc(img.rel)}</div>
        <div class="asset-meta">
          <span class="badge">${esc(sizeText)}</span>
          <span class="badge">${esc(typeText)}</span>
          <span class="badge">${esc(fmtBytes(img.bytes))}</span>
          ${tracked ? '' : '<span class="badge badge-red">Not in manifest</span>'}
          ${styleBadgesHtml(img)}
        </div>
        <div class="asset-usage" data-testid="asset-usage-${tid(img.rel)}">
          ${tracked ? assetLines : '<strong>Untracked image.</strong> Not listed in data/art-manifest.json yet. Use “Sync manifest” to register it.'}
        </div>
        <div class="asset-actions">
          <label class="btn btn-small">Replace image
            <input type="file" accept=".png,.gif,.jpg,.jpeg,.webp,.svg,image/*" data-replace-file="${esc(img.rel)}" data-testid="asset-replace-${tid(img.rel)}" style="display:none">
          </label>
          <span class="dim small">Same asset id, new pixels</span>
        </div>
      </div>
    </article>`;
  }

  function renderGrid(): void {
    const q = searchQuery.trim().toLowerCase();
    const shown = images.filter((img) => {
      if (!q) return true;
      const assets = Object.values(ctx.store.art.assets || {}).filter((a: any) => a && a.path === img.path) as any[];
      const hay = [img.rel, ...assets.map((a) => `${a.kind}.${a.key}`), ...assets.flatMap((a) => assetUsage(ctx, a))].join(' ').toLowerCase();
      return hay.includes(q);
    });
    const trackedImages = images.filter((img) => Object.values(ctx.store.art.assets || {}).some((a: any) => a && a.path === img.path)).length;
    const totalBytes = images.reduce((s, i) => s + (i.bytes || 0), 0);
    qs(root, '#asset-count')!.textContent = `${shown.length} of ${images.length} images · ${trackedImages} tracked · ${fmtBytes(totalBytes)}`;
    grid.innerHTML = shown.length
      ? shown.map(cardHtml).join('')
      : `<div class="empty-state" style="grid-column:1/-1"><strong>No images match.</strong><span>Clear the filter to see all ${images.length} images.</span></div>`;
  }

  async function refreshAll(): Promise<void> {
    await loadImages();
    await checkArt();
    renderPalette();
    renderGrid();
  }

  async function afterUpload(saved: any, added: string[], replaced: boolean): Promise<void> {
    ctx.store.bumpAssets();
    if (added.length) {
      noticeState = {
        kind: 'ok',
        title: replaced ? `Replaced public/assets/${saved.rel}` : `Uploaded public/assets/${saved.rel}`,
        body: `<div class="small">Added to the art manifest: ${added.map((id) => `<span class="badge badge-blue">${esc(id)}</span>`).join(' ')}. The game can use it now — no code changes.</div>`,
      };
    } else {
      noticeState = {
        kind: 'ok',
        title: replaced ? `Replaced public/assets/${saved.rel}` : `Uploaded public/assets/${saved.rel}`,
        body: `<div class="small">${saved.size ? `${saved.size.width}×${saved.size.height} px · ` : ''}${fmtBytes(saved.bytes)}. Existing asset ids still point at this file. If the pixel size changed, update its frame settings in data/art-manifest.json.</div>`,
      };
    }
    refreshNotice();
    await refreshAll();
  }

  async function uploadNew(): Promise<void> {
    const pathInput = qs<HTMLInputElement>(root, '#asset-upload-path')!;
    const fileInput = qs<HTMLInputElement>(root, '#asset-upload-file')!;
    const file = fileInput.files?.[0];
    if (!file) {
      ctx.toast('Choose an image file first.', 'error');
      return;
    }
    let rel = pathInput.value.trim();
    if (!rel) {
      ctx.toast('Enter a path under public/assets, e.g. portraits/navi_rin.png', 'error');
      return;
    }
    if (rel.endsWith('/')) rel += file.name.replace(/\s+/g, '_').toLowerCase();
    const btn = qs<HTMLButtonElement>(root, '#asset-upload-btn')!;
    btn.disabled = true;
    try {
      const saved = await uploadAsset(rel, file);
      const sync = await sendJson('/api/assets/sync', 'POST', { addMissing: true });
      if (sync.manifest) ctx.store.art = sync.manifest;
      fileInput.value = '';
      pathInput.value = rel.replace(/[^/]+$/, '');
      ctx.toast(`Uploaded ${saved.rel}`, 'ok');
      await afterUpload(saved, sync.added || [], false);
    } catch (err) {
      noticeState = { kind: 'error', title: 'Upload failed', body: `<div class="small">${esc(err instanceof Error ? err.message : String(err))}</div>` };
      refreshNotice();
      ctx.toast(err instanceof Error ? err.message : String(err), 'error');
    } finally {
      btn.disabled = false;
    }
  }

  async function replaceImage(rel: string, file: File): Promise<void> {
    try {
      const saved = await uploadAsset(rel, file);
      const sync = await sendJson('/api/assets/sync', 'POST', { addMissing: true });
      if (sync.manifest) ctx.store.art = sync.manifest;
      ctx.toast(`Replaced ${rel}`, 'ok');
      await afterUpload(saved, sync.added || [], true);
    } catch (err) {
      noticeState = { kind: 'error', title: `Could not replace ${rel}`, body: `<div class="small">${esc(err instanceof Error ? err.message : String(err))}</div>` };
      refreshNotice();
      ctx.toast(err instanceof Error ? err.message : String(err), 'error');
    }
  }

  root.addEventListener('click', async (ev) => {
    const target = ev.target as HTMLElement;
    if (target.closest('#asset-upload-btn')) {
      await uploadNew();
      return;
    }
    if (target.closest('#asset-sync')) {
      const btn = target.closest('#asset-sync') as HTMLButtonElement;
      btn.disabled = true;
      try {
        const res = await sendJson('/api/assets/sync', 'POST', { addMissing: true });
        if (res.manifest) ctx.store.art = res.manifest;
        ctx.store.bumpAssets();
        const added = res.added || [];
        const check = res.check || {};
        const issues = (check.errors || []) as any[];
        noticeState = issues.length
          ? {
              kind: added.length ? 'warn' : 'warn',
              title: added.length ? `Manifest synced · added ${added.length} image${added.length === 1 ? '' : 's'}` : 'Manifest synced · no new images found',
              body: `${added.length ? `<div class="small">New assets: ${added.map((id: string) => `<span class="badge badge-blue">${esc(id)}</span>`).join(' ')}</div>` : ''}${issueListHtml(issues)}`,
            }
          : { kind: 'ok', title: added.length ? `Manifest synced · added ${added.length} image${added.length === 1 ? '' : 's'}` : 'Manifest synced · every image is tracked', body: added.length ? `<div class="small">${added.map((id: string) => `<span class="badge badge-blue">${esc(id)}</span>`).join(' ')}</div>` : '' };
        refreshNotice();
        await refreshAll();
        ctx.toast(added.length ? `Added ${added.length} asset${added.length === 1 ? '' : 's'} to data/art-manifest.json` : 'Art manifest is up to date', 'ok');
      } catch (err) {
        ctx.toast(err instanceof Error ? err.message : String(err), 'error');
      } finally {
        btn.disabled = false;
      }
      return;
    }
  });

  root.addEventListener('input', (ev) => {
    const target = ev.target as HTMLInputElement;
    if (target.id === 'asset-search') {
      searchQuery = target.value;
      renderGrid();
    }
  });

  root.addEventListener('change', async (ev) => {
    const target = ev.target as HTMLInputElement;
    if (target.dataset.replaceFile && target.files?.[0]) {
      const rel = target.dataset.replaceFile;
      const file = target.files[0];
      target.value = '';
      await replaceImage(rel, file);
    }
  });

  await refreshAll();
}
