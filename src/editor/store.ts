/** In-memory editor store backed by /api/project and /api/data/<name>. */
import { getJson, sendJson } from './api';

export interface ValidationIssue {
  severity: 'error' | 'warning';
  file: string;
  field: string;
  message: string;
}

export interface ValidationReport {
  ok: boolean;
  errors: ValidationIssue[];
  filesChecked?: number;
  summary?: { errors: number; warnings: number; files: number };
}

export interface SaveResponse {
  ok: boolean;
  saved: string;
  validation?: ValidationReport;
}

export class EditorStore {
  bundle: any = null;
  project: any = {};
  art: any = { version: 2, tileSize: 32, assets: {} };
  data: any = {};
  maps: Record<string, any> = {};
  dirty = new Set<string>();
  assetRev = Date.now();
  private listeners = new Set<(event: string, payload?: any) => void>();

  async load(): Promise<void> {
    const bundle = await getJson('/api/project');
    this.bundle = bundle;
    this.project = bundle.project || {};
    this.maps = bundle.maps || {};
    this.art = bundle.artManifest || { version: 2, tileSize: 32, assets: {} };
    if (!this.art.assets) this.art.assets = {};
    const d = bundle.data || {};
    this.data = {
      ...d,
      characters: Array.isArray(d.characters) ? d.characters : [],
      classes: Array.isArray(d.classes) ? d.classes : [],
      abilities: Array.isArray(d.abilities) ? d.abilities : [],
      items: Array.isArray(d.items) ? d.items : [],
      equipment: Array.isArray(d.equipment) ? d.equipment : [],
      tools: Array.isArray(d.tools) ? d.tools : [],
      enemies: Array.isArray(d.enemies) ? d.enemies : [],
      encounters: Array.isArray(d.encounters) ? d.encounters : [],
      shops: Array.isArray(d.shops) ? d.shops : [],
      spirits: Array.isArray(d.spirits) ? d.spirits : [],
      summons: Array.isArray(d.summons) ? d.summons : [],
      lore: Array.isArray(d.lore) ? d.lore : [],
      npcs: Array.isArray(d.npcs) ? d.npcs : [],
      story: d.story || { chapters: [], scenes: [], quests: [], variables: [] },
      dialogues: d.dialogues || {},
    };
    const story = this.data.story;
    for (const key of ['chapters', 'scenes', 'quests', 'variables']) {
      if (!Array.isArray(story[key])) story[key] = [];
    }
    this.dirty.clear();
    this.emit('load');
  }

  on(listener: (event: string, payload?: any) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(event: string, payload?: any): void {
    for (const listener of this.listeners) listener(event, payload);
  }

  touch(name: string): void {
    this.dirty.add(name);
    this.emit('dirty');
  }

  payloadFor(name: string): any {
    if (name === 'characters') return { characters: this.data.characters };
    if (name === 'classes') return { classes: this.data.classes };
    if (name === 'story') return { story: this.data.story };
    if (name === 'lore') return { entries: this.data.lore };
    if (name === 'npcs') return { npcs: this.data.npcs };
    if (name === 'enemies') return { enemies: this.data.enemies };
    if (name === 'dialogues') return { dialogues: this.data.dialogues };
    if (name === 'art-manifest') return this.art;
    if (name.startsWith('maps/')) return this.maps[name.slice('maps/'.length)];
    throw new Error(`No save mapping for ${name}`);
  }

  async save(name: string): Promise<SaveResponse> {
    const payload = this.payloadFor(name);
    if (payload === undefined) throw new Error(`Unknown data file: ${name}`);
    const res = await sendJson<SaveResponse>(`/api/data/${encodeURIComponent(name)}`, 'PUT', payload);
    if (res.ok) {
      this.dirty.delete(name);
      this.emit('saved', name);
      this.emit('dirty');
    }
    return res;
  }

  async saveAll(): Promise<{ saved: string[]; errors: string[] }> {
    const names = [...this.dirty];
    const saved: string[] = [];
    const errors: string[] = [];
    for (const name of names) {
      try {
        const res = await this.save(name);
        if (res.ok) saved.push(name);
        else errors.push(name);
      } catch (err) {
        errors.push(name);
        console.error('[editor] save failed', name, err);
      }
    }
    return { saved, errors };
  }

  bumpAssets(): void {
    this.assetRev = Date.now();
    this.emit('assets');
  }

  /** Find an art manifest asset by kind + short key (e.g. "sprite", "rin"). */
  asset(kind: string, key: string | undefined | null): any | undefined {
    if (!key) return undefined;
    const direct = this.art.assets?.[`${kind}.${key}`];
    if (direct) return direct;
    return Object.values(this.art.assets || {}).find((a: any) => a && a.kind === kind && a.key === key) as any;
  }

  assetUrl(path: string | undefined | null): string {
    if (!path) return '';
    return `${path}${path.includes('?') ? '&' : '?'}v=${this.assetRev}`;
  }

  listKeys(kind: string): string[] {
    return Object.values(this.art.assets || {})
      .filter((a: any) => a && a.kind === kind)
      .map((a: any) => a.key)
      .sort();
  }
}
