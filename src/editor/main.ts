/** Aurelith Editor shell: sidebar navigation, hash routes, save bar and shared store. */
import { EditorStore } from './store';
import type { EditorContext } from './ui';
import { esc } from './ui';
import { renderCharactersPage } from './pages/characters';
import { renderClassesPage } from './pages/classes';
import { renderStoryPage } from './pages/story';
import { renderLorePage } from './pages/lore';
import { renderNpcsPage } from './pages/npcs';
import { renderEnemiesPage } from './pages/enemies';
import { renderAssetsPage } from './pages/assets';
import { renderChecksPage } from './pages/checks';
import { renderCombatPage } from './pages/combat';

interface RouteDef {
  id: string;
  label: string;
  icon: string;
  title: string;
  sub: string;
  render: (root: HTMLElement, ctx: EditorContext) => void | Promise<void>;
}

const ROUTES: RouteDef[] = [
  { id: 'characters', label: 'Characters', icon: 'C', title: 'Characters', sub: 'Heroes and party members: portrait, sprite, base stats, growth, learned abilities, starting gear, element affinity and default class.', render: renderCharactersPage },
  { id: 'classes', label: 'Classes', icon: 'K', title: 'Classes', sub: 'Class list with stat multipliers and the elemental spirit that triggers each class change.', render: renderClassesPage },
  { id: 'story', label: 'Story', icon: 'S', title: 'Story', sub: 'Chapters, scenes with the event-script builder, quests and a flow graph of which scene leads to which.', render: renderStoryPage },
  { id: 'lore', label: 'Lore', icon: 'L', title: 'Lore', sub: 'World wiki entries for places, factions, elements and gods, history, items and magic, with rich text, tags, links and backlinks.', render: renderLorePage },
  { id: 'npcs', label: 'NPCs', icon: 'N', title: 'NPCs', sub: 'Appearance, home and schedule by time of day, dialogue trees with flag and lore conditions, relationships, shop or side activity, likes and dislikes.', render: renderNpcsPage },
  { id: 'enemies', label: 'Enemies', icon: 'E', title: 'Enemies', sub: 'Enemy records from data/enemies.json with the enemy sprite picker: every registered enemy (demo enemies, Bogey pack, animated sheets) with a live preview.', render: renderEnemiesPage },
  { id: 'assets', label: 'Assets', icon: 'A', title: 'Assets', sub: 'Every image in public/assets: preview, where it is used, upload, replace and manifest sync.', render: renderAssetsPage },
  { id: 'combat', label: 'Combat', icon: '⚔', title: 'Combat', sub: 'Swappable combat rule modules under public/combat: installed modules, validity, active module, and import from a folder or zip.', render: renderCombatPage },
  { id: 'checks', label: 'Project checks', icon: '✓', title: 'Project checks', sub: 'Validate all data files with errors by file and field, and run the load → save → reload round-trip test.', render: renderChecksPage },
];

const bootRoot = document.getElementById('editor-root');
if (!bootRoot) throw new Error('Missing #editor-root');
const boot: HTMLElement = bootRoot;

async function start(): Promise<void> {
  const store = new EditorStore();
  try {
    await store.load();
  } catch (err) {
    boot.innerHTML = `<div class="ed-boot" style="flex-direction:column; gap:12px"><strong>Could not load the project.</strong><span class="muted">${esc(err instanceof Error ? err.message : String(err))}</span><button class="btn btn-primary" onclick="location.reload()">Retry</button></div>`;
    return;
  }

  boot.innerHTML = `
    <div class="editor-shell">
      <aside class="ed-sidebar">
        <div class="ed-brand">
          <div class="ed-logo">A</div>
          <div><strong>Aurelith Editor</strong><small>${esc(store.project.title || 'Emberfall')} · Stage 2</small></div>
        </div>
        <nav class="ed-nav" aria-label="Editor pages">
          <div class="ed-nav-label">World</div>
          ${ROUTES.map(
            (r) => `<a class="ed-nav-btn" href="#/${r.id}" data-route="${r.id}" data-testid="nav-${r.id}"><span class="ed-nav-icon">${esc(r.icon)}</span><span>${esc(r.label)}</span></a>`,
          ).join('')}
        </nav>
        <div class="ed-sidebar-foot">
          <div class="ed-project-chip"><span class="dot"></span><div><strong>${esc(store.project.title || 'Project')}</strong><br><span class="small">${esc(store.project.subtitle || store.project.id || '')}</span></div></div>
          <div><a href="/index.html" target="_blank" rel="noopener" data-testid="open-game">▶ Open the game</a></div>
          <div class="small dim">Writes plain JSON to data/ through the local server.</div>
        </div>
      </aside>
      <main class="ed-main">
        <header class="ed-topbar">
          <div><h1 id="ed-page-title">Editor</h1><p id="ed-page-sub"></p></div>
          <div class="ed-top-actions">
            <span class="ed-save-status" id="ed-save-status" data-testid="save-status"></span>
            <button class="btn btn-primary" type="button" id="ed-save-all" data-testid="save-all">Save changes</button>
          </div>
        </header>
        <div class="ed-page" id="ed-page"></div>
      </main>
    </div>
    <div class="ed-toast-layer" id="ed-toast-layer" aria-live="polite"></div>`;

  const pageEl = document.getElementById('ed-page')!;
  const titleEl = document.getElementById('ed-page-title')!;
  const subEl = document.getElementById('ed-page-sub')!;
  const statusEl = document.getElementById('ed-save-status')!;
  const saveAllBtn = document.getElementById('ed-save-all') as HTMLButtonElement;
  const toastLayer = document.getElementById('ed-toast-layer')!;

  function toast(message: string, kind: 'ok' | 'error' | 'info' = 'info'): void {
    const el = document.createElement('div');
    el.className = `ed-toast ${kind}`;
    el.dataset.testid = 'editor-toast';
    el.textContent = message;
    toastLayer.appendChild(el);
    while (toastLayer.children.length > 4) toastLayer.firstElementChild?.remove();
    window.setTimeout(() => {
      el.style.opacity = '0';
      el.style.transition = 'opacity 0.2s ease';
      window.setTimeout(() => el.remove(), 220);
    }, 3800);
  }

  const ctx: EditorContext = {
    store,
    save: (name) => store.save(name),
    toast,
    navigate: (route) => {
      window.location.hash = `#/${route}`;
    },
    assetRefreshed: async () => {
      /* Asset page refreshes itself; other pages read the shared store next time they render. */
    },
  };

  function routeIdFromHash(): string {
    const m = /^#\/([a-z-]+)/.exec(window.location.hash || '');
    const id = m?.[1] || 'characters';
    return ROUTES.some((r) => r.id === id) ? id : 'characters';
  }

  let renderToken = 0;

  function renderRoute(): void {
    const token = ++renderToken;
    const id = routeIdFromHash();
    const route = ROUTES.find((r) => r.id === id) || ROUTES[0];
    document.querySelectorAll<HTMLAnchorElement>('.ed-nav-btn').forEach((a) => a.classList.toggle('active', a.dataset.route === route.id));
    titleEl.textContent = route.title;
    subEl.textContent = route.sub;
    document.title = `${route.title} · Aurelith Editor`;
    pageEl.innerHTML = '';
    pageEl.scrollTop = 0;
    const pageRoot = document.createElement('div');
    pageRoot.dataset.route = route.id;
    pageEl.appendChild(pageRoot);
    try {
      const res = route.render(pageRoot, ctx);
      if (res && typeof (res as Promise<void>).catch === 'function') {
        (res as Promise<void>).catch((err) => {
          if (token !== renderToken) return;
          pageRoot.innerHTML = `<div class="notice notice-error"><strong>This page failed to load.</strong><div class="small">${esc(err instanceof Error ? err.message : String(err))}</div></div>`;
          console.error('[editor] page failed', err);
        });
      }
    } catch (err) {
      pageRoot.innerHTML = `<div class="notice notice-error"><strong>This page failed to render.</strong><div class="small">${esc(err instanceof Error ? err.message : String(err))}</div></div>`;
      console.error('[editor] page failed', err);
    }
  }

  function updateSaveBar(): void {
    const dirty = [...store.dirty];
    saveAllBtn.disabled = dirty.length === 0;
    if (dirty.length) {
      statusEl.textContent = `● Unsaved: ${dirty.join(', ')}`;
      statusEl.classList.add('dirty');
      saveAllBtn.textContent = `Save ${dirty.length} file${dirty.length === 1 ? '' : 's'}`;
    } else {
      statusEl.textContent = '✓ All changes saved';
      statusEl.classList.remove('dirty');
      saveAllBtn.textContent = 'Saved';
    }
  }

  store.on((event) => {
    if (event === 'dirty' || event === 'load' || event === 'saved') updateSaveBar();
  });

  saveAllBtn.addEventListener('click', async () => {
    if (!store.dirty.size) return;
    saveAllBtn.disabled = true;
    saveAllBtn.textContent = 'Saving…';
    const { saved, errors } = await store.saveAll();
    updateSaveBar();
    if (errors.length) {
      toast(`Saved ${saved.length} file${saved.length === 1 ? '' : 's'}, ${errors.length} failed. See Project checks.`, 'error');
    } else {
      toast(`Saved ${saved.map((n) => `data/${n}`).join(', ')}`, 'ok');
    }
  });

  window.addEventListener('hashchange', renderRoute);
  window.addEventListener('beforeunload', (ev) => {
    if (store.dirty.size) {
      ev.preventDefault();
      ev.returnValue = '';
    }
  });

  if (!window.location.hash) window.history.replaceState(null, '', '#/characters');
  updateSaveBar();
  renderRoute();
}

void start();
