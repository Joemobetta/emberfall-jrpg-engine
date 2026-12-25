/** Game shell: boot, map loop, movement, scripts, battles and browser debug hooks. */
import { DelveClient, type DelveDebugSnapshot, type EnterDelveOptions } from './delve';
import '../style.css';
import {
  buildDb,
  DIR_VECTORS,
  type DialogueNode,
  type Dir,
  type GameDb,
  type GameMap,
  type GameState,
  type ProjectBundle,
} from '../engine/types';
import type { BattleState as EngineBattleState } from '../engine/battle';
import {
  cloneState,
  createNewGame,
  deleteSlot,
  healParty,
  loadFromSlot,
  mostRecentSlot,
  restoreStateInPlace,
  saveToSlot,
  type StorageLike,
} from '../engine/state';
import { syncPartyStats } from '../engine/stats';
import { walkFrameColumn, type EnemyBattleAnimState } from '../engine/animation';
import type { PartyBattleAnimState } from '../engine/battle-layout';
import type { BattleFxSpec } from '../engine/battle-fx';
import {
  attemptMove,
  directionFromDelta,
  ensureEntityRuntime,
  findWarpAt,
  getEffectiveEntities,
  isBlocked,
  recomputeCircuits,
  warpPlayer,
  type MoveResult,
} from '../engine/maps';
import {
  circuitMessages,
  interact,
  triggerAt,
  useTool,
  type ToolResult,
} from '../engine/field';
import { runScene, type EventContext } from '../engine/events';
import { evalCondition } from '../engine/state';
import {
  Renderer,
  TILE,
  VIEW_H,
  VIEW_W,
  type ActorVisual,
  type ArrowVisual,
  type EntityVisualOverride,
} from './renderer';
import { UIManager, esc } from './overlays';
import { BattleUI } from './battle-ui';
import { initCombat, getActiveCombat, getActiveCombatNotice } from '../engine/combat';

type GameMode = 'boot' | 'title' | 'map' | 'battle' | 'delve';

interface HeldKey {
  key: string;
  dir: Dir;
}

interface StepAnim {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  start: number;
  duration: number;
}

interface FollowerAnim {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  start: number;
  duration: number;
}

interface ArrowState extends ArrowVisual {
  start: number;
  duration: number;
  messages: string[];
}

export interface EmberDebug {
  ready: boolean;
  getState(): GameState;
  getMode(): string;
  isBlocked(): boolean;
  teleport(mapId: string, x: number, y: number, dir?: Dir): boolean;
  startBattle(encounterId: string): Promise<'victory' | 'fled' | 'title'>;
  suppressEncounters(value: boolean): void;
  interact(): void;
  pressTool(): void;
  save(slot: number): boolean;
  load(slot: number): boolean;
  /** Online delve hooks: enter via the Colyseus server, leave, and inspect the live run. */
  enterDelve(options?: EnterDelveOptions): Promise<boolean>;
  leaveDelve(): Promise<void>;
  delve(): DelveDebugSnapshot;
  delveStep(dir: Dir): boolean;
  delveWalkTo(x: number, y: number): Promise<boolean>;
  delveOpen(): string | null;
  delveChallenge(guestId?: string): string | null;
  /** Active combat module loaded at runtime from public/combat/. */
  combat(): { id: string; name: string; version: string; rules: any; notice: string | null };
}

declare global {
  interface Window {
    __ember?: EmberDebug;
  }
}

const MOVE_KEYS: Record<string, Dir> = {
  arrowup: 'up',
  w: 'up',
  arrowdown: 'down',
  s: 'down',
  arrowleft: 'left',
  a: 'left',
  arrowright: 'right',
  d: 'right',
};

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export class Game {
  db!: GameDb;
  state!: GameState;
  renderer!: Renderer;
  ui!: UIManager;
  delve!: DelveClient;
  mode: GameMode = 'boot';
  busy = false;

  actors: ActorVisual[] = [];
  entityOverrides: Record<string, EntityVisualOverride> = {};
  camera = { x: 0, y: 0 };
  cameraSnap = true;
  private stepAnim: StepAnim | null = null;
  private followerAnim: FollowerAnim | null = null;
  private followerQueue: { x: number; y: number }[] = [];
  private lastStepDuration = 160;
  private arrow: ArrowState | null = null;
  private heldKeys: HeldKey[] = [];
  private inputQueue: Dir[] = [];
  private running = false;
  private warpLockUntil = 0;
  private suppressEncounters = false;
  private stepsSinceBattle = 0;
  private activeBattleView: {
    battle: EngineBattleState;
    targetUid: string | null;
    enemyAnim: EnemyBattleAnimState;
    partyAnim: PartyBattleAnimState;
    effects: BattleFxSpec[];
  } | null = null;
  private talkingEntityId: string | null = null;
  private lastFrame = 0;
  private storageBackend: StorageLike = {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };

  storage(): StorageLike {
    return this.storageBackend;
  }

  currentMap(): GameMap {
    return this.db.maps[this.state.mapId] || this.db.maps[this.db.project.start.mapId];
  }

  /** True when an art file loaded; missing files fall back to flat palette placeholders. */
  assetAvailable(src: string | null | undefined): boolean {
    return this.renderer.hasImage(src);
  }

  // -------------------------------------------------------------------------
  // Boot
  // -------------------------------------------------------------------------
  async boot(): Promise<void> {
    const canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    this.renderer = new Renderer(canvas);
    try {
      const res = await fetch('/api/project', { cache: 'no-store' });
      if (!res.ok) throw new Error(`Project request failed (${res.status})`);
      const bundle = (await res.json()) as ProjectBundle;
      this.db = buildDb(bundle);
      const combatInit = await initCombat();
      await this.renderer.preload(this.db.manifest);
      this.storageBackend = this.resolveStorage();
      this.state = createNewGame(this.db);
      this.ui = new UIManager(this);
      if (combatInit.notice) {
        const notice = combatInit.notice;
        window.setTimeout(() => this.ui.toast(notice, 6500), 450);
      }
      this.delve = new DelveClient(this);
      this.resetActors();
      this.cameraSnap = true;
      window.addEventListener('keydown', this.onKeyDown);
      window.addEventListener('keyup', this.onKeyUp);
      window.addEventListener('blur', this.onBlur);
      this.installDebug();
      this.mode = 'title';
      this.ui.resetForTitle();
      void combatInit;
      this.lastFrame = performance.now();
      requestAnimationFrame(this.frame);
      document.getElementById('loading')?.classList.add('hidden');
      window.setTimeout(() => document.getElementById('loading')?.remove(), 300);
      if (window.__ember) window.__ember.ready = true;
      // Editor test-play: /index.html?testplay=<sceneId> starts a fresh game and runs that scene.
      const params = new URLSearchParams(window.location.search);
      const testScene = params.get('testplay');
      if (testScene && this.db.story.scenes.some((s) => s.id === testScene)) {
        this.ui.hideTitle();
        this.startNewGame(testScene);
      }
    } catch (err) {
      console.error('[boot] failed', err);
      const el = document.getElementById('loading');
      if (el) {
        el.innerHTML = `<div class="loading-inner"><strong>Could not load the demo.</strong><span class="loading-error">${esc(String(err))}</span></div>`;
      }
    }
  }

  private resolveStorage(): StorageLike {
    const mem = new Map<string, string>();
    const fallback: StorageLike = {
      getItem: (k) => (mem.has(k) ? (mem.get(k) as string) : null),
      setItem: (k, v) => { mem.set(k, String(v)); },
      removeItem: (k) => { mem.delete(k); },
    };
    try {
      const s = window.localStorage;
      const probe = 'aurelith.probe';
      s.setItem(probe, '1');
      s.removeItem(probe);
      return s;
    } catch {
      return fallback;
    }
  }

  private installDebug(): void {
    const game = this;
    window.__ember = {
      ready: false,
      getState: () => cloneState(game.state),
      getMode: () => game.mode,
      isBlocked: () => game.busy || game.ui.isBlocking() || game.mode !== 'map',
      teleport: (mapId, x, y, dir) => game.debugTeleport(mapId, x, y, dir),
      startBattle: (encounterId) => game.runBattle(encounterId),
      suppressEncounters: (value) => { game.suppressEncounters = Boolean(value); },
      interact: () => { void game.handleInteract(); },
      pressTool: () => game.pressTool(),
      save: (slot) => game.saveSlot(slot),
      load: (slot) => game.loadSlot(slot),
      enterDelve: (options) => game.delve.enter(options),
      leaveDelve: () => game.delve.abandon(),
      delve: () => game.delve.debugSnapshot(),
      delveStep: (dir) => game.delve.debugStep(dir),
      delveWalkTo: (x, y) => game.delve.debugWalkTo(x, y),
      delveOpen: () => game.delve.debugOpen(),
      delveChallenge: (guestId) => game.delve.debugChallenge(guestId),
      combat: () => {
        const mod = getActiveCombat();
        return { id: mod.id, name: mod.name, version: mod.version, rules: mod.rules, notice: getActiveCombatNotice() };
      },
    };
  }

  // -------------------------------------------------------------------------
  // Actors + camera
  // -------------------------------------------------------------------------
  private charDef(id: string | undefined) {
    return id ? this.db.characters.find((c) => c.id === id) : undefined;
  }

  /** Walk-cycle frame column from the manifest (works for 2..16 frames per direction). */
  private walkFrame(spriteId: string, now: number, moving: boolean): number {
    return walkFrameColumn(this.db?.manifest?.sprites?.[spriteId], now, moving);
  }

  private entityWalkFrame(entityId: string, now: number, moving: boolean): number {
    const ent = getEffectiveEntities(this.state, this.currentMap()).find((e) => e.id === entityId);
    const npc = ent?.npcId ? this.db.npcs.find((n) => n.id === ent.npcId) : undefined;
    const spriteId = npc?.sprite || ent?.sprite || 'shopkeep';
    return this.walkFrame(spriteId, now, moving);
  }

  private trailingTile(map: GameMap, x: number, y: number, dir: Dir): { x: number; y: number } {
    const v = DIR_VECTORS[dir];
    const primary = { x: x - v.dx, y: y - v.dy };
    const candidates = [primary, { x: x + 1, y }, { x: x - 1, y }, { x: x, y: y + 1 }, { x: x, y: y - 1 }];
    for (const c of candidates) {
      if (c.x < 0 || c.y < 0 || c.x >= map.width || c.y >= map.height) continue;
      if (!isBlocked(this.db, this.state, map, c.x, c.y)) return c;
    }
    return { x, y };
  }

  resetActors(): void {
    const map = this.currentMap();
    this.actors = [];
    this.stepAnim = null;
    this.followerAnim = null;
    this.followerQueue = [];
    this.arrow = null;
    this.entityOverrides = {};
    if (!map) return;
    const leader = this.state.party[0];
    const follower = this.state.party[1];
    if (leader) {
      const def = this.charDef(leader.id);
      this.actors.push({
        id: leader.id,
        spriteId: def?.sprite || leader.id,
        x: this.state.x,
        y: this.state.y,
        dir: this.state.direction,
        frame: 0,
      });
    }
    if (follower) {
      const def = this.charDef(follower.id);
      const back = this.trailingTile(map, this.state.x, this.state.y, this.state.direction);
      this.actors.push({
        id: follower.id,
        spriteId: def?.sprite || follower.id,
        x: back.x,
        y: back.y,
        dir: this.state.direction,
        frame: 0,
      });
    }
  }

  private updateCamera(now: number, dt: number): void {
    const map = this.currentMap();
    const a = this.actors[0];
    if (!map || !a) return;
    const maxX = Math.max(0, map.width * TILE - VIEW_W);
    const maxY = Math.max(0, map.height * TILE - VIEW_H);
    const tx = clamp(a.x * TILE + TILE / 2 - VIEW_W / 2, 0, maxX);
    const ty = clamp(a.y * TILE + TILE / 2 - VIEW_H / 2, 0, maxY);
    if (this.cameraSnap) {
      this.camera.x = tx;
      this.camera.y = ty;
      this.cameraSnap = false;
      return;
    }
    const k = 1 - Math.exp(-Math.min(dt, 60) / 62);
    this.camera.x += (tx - this.camera.x) * k;
    this.camera.y += (ty - this.camera.y) * k;
  }

  // -------------------------------------------------------------------------
  // Input
  // -------------------------------------------------------------------------
  private onBlur = (): void => {
    this.heldKeys = [];
    this.running = false;
    this.delve?.clearInput();
  };

  private onKeyDown = (e: KeyboardEvent): void => {
    if (this.mode === 'delve') {
      this.delve.handleKeyDown(e);
      return;
    }
    if (e.key === 'Shift') this.running = true;
    if (this.ui.isBlocking()) {
      this.ui.handleKey(e);
      e.preventDefault();
      return;
    }
    if (this.mode !== 'map') return;
    const k = e.key.toLowerCase();
    const dir = MOVE_KEYS[k];
    if (dir) {
      if (!this.busy && !e.repeat) {
        if (!this.heldKeys.some((h) => h.key === k)) this.heldKeys.push({ key: k, dir });
        this.inputQueue.push(dir);
        if (this.inputQueue.length > 3) this.inputQueue.shift();
      }
      e.preventDefault();
      return;
    }
    if (e.repeat) return;
    if (k === 'z' || k === 'enter' || k === ' ') {
      e.preventDefault();
      void this.handleInteract();
      return;
    }
    if (k === 'x' || k === 'escape') {
      e.preventDefault();
      this.openPauseMenu();
      return;
    }
    if (k === 'f') {
      e.preventDefault();
      this.pressTool();
    }
  };

  private onKeyUp = (e: KeyboardEvent): void => {
    if (this.mode === 'delve') {
      this.delve.handleKeyUp(e);
      return;
    }
    if (e.key === 'Shift') this.running = false;
    const k = e.key.toLowerCase();
    this.heldKeys = this.heldKeys.filter((h) => h.key !== k);
  };

  private clearMovement(): void {
    this.heldKeys = [];
    this.inputQueue = [];
    this.running = false;
  }

  private heldDir(): Dir | null {
    return this.heldKeys.length ? this.heldKeys[this.heldKeys.length - 1].dir : null;
  }

  // -------------------------------------------------------------------------
  // Movement + step completion
  // -------------------------------------------------------------------------
  private tryStep(dir: Dir, now: number): void {
    const map = this.currentMap();
    const leader = this.actors[0];
    if (!map || !leader) return;
    this.state.direction = dir;
    leader.dir = dir;
    const prevX = this.state.x;
    const prevY = this.state.y;
    const res: MoveResult = attemptMove(this.db, this.state, map, dir);
    if (!res.moved) {
      leader.frame = this.walkFrame(leader.spriteId, now, false);
      return;
    }
    const duration = this.running ? 108 : 170;
    this.lastStepDuration = duration;
    this.stepAnim = {
      fromX: prevX,
      fromY: prevY,
      toX: this.state.x,
      toY: this.state.y,
      start: now,
      duration,
    };
    leader.frame = this.walkFrame(leader.spriteId, now, true);
    this.followerQueue.push({ x: prevX, y: prevY });
    if (this.followerQueue.length > 3) this.followerQueue.splice(0, this.followerQueue.length - 3);
    if (res.circuit) {
      const msgs = circuitMessages(res.circuit, map);
      msgs.forEach((m, i) => window.setTimeout(() => this.ui.toast(m, 2000), 160 + i * 160));
    }
  }

  private onStepFinished(now: number): void {
    const map = this.currentMap();
    this.state.playSteps += 1;
    this.stepsSinceBattle += 1;
    this.ui.updateHud();
    const warp = findWarpAt(map, this.state.x, this.state.y);
    if (warp) {
      this.doWarp(warp, now);
      return;
    }
    const trig = triggerAt(this.db, this.state, map, this.state.x, this.state.y);
    if (trig && trig.sceneId) {
      void this.runSceneWithLock(trig.sceneId);
      return;
    }
    this.maybeRandomEncounter();
  }

  private doWarp(warp: ReturnType<typeof findWarpAt> & object, now: number): void {
    if (!warp) return;
    const target = warpPlayer(this.db, this.state, warp.toMap, warp.toX, warp.toY, warp.toDir);
    recomputeCircuits(this.db, this.state, target);
    this.clearMovement();
    this.resetActors();
    this.cameraSnap = true;
    this.warpLockUntil = now + 200;
    this.ui.updateHud();
    this.ui.toast(target.name, 1500);
    const trig = triggerAt(this.db, this.state, target, this.state.x, this.state.y);
    if (trig && trig.sceneId) void this.runSceneWithLock(trig.sceneId);
  }

  private maybeRandomEncounter(): void {
    if (this.suppressEncounters || this.mode !== 'map' || this.busy) return;
    const map = this.currentMap();
    const enc = map.encounters;
    if (!enc || !enc.groups || !enc.groups.length) return;
    if (this.stepsSinceBattle < 3) return;
    if (Math.random() >= enc.rate) return;
    const group = enc.groups[Math.floor(Math.random() * enc.groups.length)];
    this.stepsSinceBattle = 0;
    void this.runBattle(group);
  }

  private updateFollower(now: number): void {
    const f = this.actors[1];
    if (!f) return;
    if (this.followerAnim) {
      const a = this.followerAnim;
      const t = clamp((now - a.start) / a.duration, 0, 1);
      f.x = a.fromX + (a.toX - a.fromX) * t;
      f.y = a.fromY + (a.toY - a.fromY) * t;
      f.frame = this.walkFrame(f.spriteId, now, t < 1);
      if (t >= 1) {
        f.x = a.toX;
        f.y = a.toY;
        f.frame = this.walkFrame(f.spriteId, now, false);
        this.followerAnim = null;
      }
      return;
    }
    while (this.followerQueue.length) {
      const next = this.followerQueue.shift() as { x: number; y: number };
      const dx = next.x - f.x;
      const dy = next.y - f.y;
      if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
      const dir = directionFromDelta(dx, dy, f.dir);
      f.dir = dir;
      this.followerAnim = {
        fromX: f.x,
        fromY: f.y,
        toX: next.x,
        toY: next.y,
        start: now,
        duration: Math.max(70, this.lastStepDuration - 12),
      };
      f.frame = this.walkFrame(f.spriteId, now, true);
      break;
    }
  }

  private updateArrow(now: number): void {
    if (!this.arrow) return;
    const a = this.arrow;
    const t = clamp((now - a.start) / a.duration, 0, 1);
    a.t = t;
    if (t >= 1) {
      const msgs = a.messages;
      this.arrow = null;
      msgs.forEach((m, i) => window.setTimeout(() => this.ui.toast(m, 2200), i * 190));
      this.refreshAfterStateChange();
    }
  }

  private updateMapAnimations(now: number, dt: number): void {
    const map = this.currentMap();
    if (!map) return;
    if (this.stepAnim) {
      const a = this.stepAnim;
      const leader = this.actors[0];
      const t = clamp((now - a.start) / a.duration, 0, 1);
      if (leader) {
        leader.x = a.fromX + (a.toX - a.fromX) * t;
        leader.y = a.fromY + (a.toY - a.fromY) * t;
        leader.dir = this.state.direction;
        leader.frame = this.walkFrame(leader.spriteId, now, t < 1);
      }
      if (t >= 1) {
        this.stepAnim = null;
        if (leader) {
          leader.x = a.toX;
          leader.y = a.toY;
          leader.frame = this.walkFrame(leader.spriteId, now, false);
        }
        this.onStepFinished(now);
      }
    } else if (this.actors[0]) {
      const leader = this.actors[0];
      leader.x = this.state.x;
      leader.y = this.state.y;
      leader.dir = this.state.direction;
      let stepped = false;
      if (this.mode === 'map' && !this.busy && !this.ui.isBlocking() && now >= this.warpLockUntil) {
        const held = this.heldDir();
        // A held key repeats steps. Each fresh key press also queues one tap so quick,
        // frame-length key presses from tests or keyboards still move a full tile.
        let dir: Dir | null = null;
        if (held) {
          if (this.inputQueue.length) this.inputQueue.shift();
          dir = held;
        } else if (this.inputQueue.length) {
          dir = this.inputQueue.shift() as Dir;
        }
        if (dir) {
          this.tryStep(dir, now);
          stepped = Boolean(this.stepAnim);
          if (!stepped) leader.frame = this.walkFrame(leader.spriteId, now, false);
        } else {
          leader.frame = this.walkFrame(leader.spriteId, now, false);
        }
      } else {
        leader.frame = this.walkFrame(leader.spriteId, now, false);
      }
    }
    this.updateFollower(now);
    this.updateArrow(now);
    this.updateCamera(now, dt);
  }

  // -------------------------------------------------------------------------
  // Frame loop
  // -------------------------------------------------------------------------
  private frame = (now: number): void => {
    const dt = Math.min(80, now - (this.lastFrame || now));
    this.lastFrame = now;
    if (this.mode === 'delve') {
      this.delve.update(now, dt);
      this.delve.render(now);
    } else if (this.mode === 'map' || this.mode === 'title' || this.mode === 'boot') {
      this.updateMapAnimations(now, dt);
      const map = this.currentMap();
      if (map && this.db) {
        this.renderer.renderMap({
          db: this.db,
          map,
          state: this.state,
          actors: this.actors,
          entityOverrides: this.entityOverrides,
          arrow: this.arrow ? { from: this.arrow.from, to: this.arrow.to, t: this.arrow.t } : null,
          camera: this.camera,
          time: now,
          talkingEntityId: this.talkingEntityId,
        });
      }
    } else if (this.mode === 'battle' && this.activeBattleView) {
      this.renderer.renderBattle(
        this.activeBattleView.battle,
        this.db,
        this.state,
        now,
        this.activeBattleView.targetUid,
        this.activeBattleView.enemyAnim,
        this.activeBattleView.partyAnim,
        this.activeBattleView.effects,
      );
    }
    requestAnimationFrame(this.frame);
  };

  // -------------------------------------------------------------------------
  // State transitions: title, new game, load/save
  // -------------------------------------------------------------------------
  refreshAfterStateChange(): void {
    if (!this.db || !this.state) return;
    syncPartyStats(this.db, this.state);
    this.ui.updateHud();
  }

  toTitle(): void {
    this.mode = 'title';
    this.busy = false;
    this.clearMovement();
    this.stepAnim = null;
    this.followerAnim = null;
    this.followerQueue = [];
    this.arrow = null;
    this.activeBattleView = null;
    document.getElementById('battle-layer') && (document.getElementById('battle-layer') as HTMLElement).replaceChildren();
    this.ui.resetForTitle();
    window.setTimeout(() => this.ui.updateHud(), 0);
  }

  startNewGame(firstScene = 'opening'): void {
    this.ui.hideToasts();
    this.state = createNewGame(this.db);
    syncPartyStats(this.db, this.state);
    this.mode = 'map';
    this.busy = false;
    this.clearMovement();
    this.stepsSinceBattle = 0;
    this.warpLockUntil = 0;
    this.ui.setHudVisible(true);
    this.resetActors();
    this.cameraSnap = true;
    this.ui.updateHud();
    void this.runSceneWithLock(firstScene);
  }

  saveSlot(slot: number): boolean {
    try {
      saveToSlot(this.storage(), slot, this.state, this.db);
      return true;
    } catch (err) {
      console.error('[save] failed', err);
      this.ui.toast('Could not save in this browser.');
      return false;
    }
  }

  removeSlot(slot: number): void {
    deleteSlot(this.storage(), slot);
  }

  loadSlot(slot: number): boolean {
    const loaded = loadFromSlot(this.storage(), slot);
    if (!loaded) {
      this.ui.toast('That slot is empty.');
      return false;
    }
    restoreStateInPlace(this.state, loaded);
    syncPartyStats(this.db, this.state);
    this.mode = 'map';
    this.busy = false;
    this.clearMovement();
    this.stepsSinceBattle = 0;
    this.warpLockUntil = 0;
    this.entityOverrides = {};
    this.resetActors();
    this.cameraSnap = true;
    recomputeCircuits(this.db, this.state, this.currentMap());
    this.ui.updateHud();
    return true;
  }

  debugTeleport(mapId: string, x: number, y: number, dir?: Dir): boolean {
    if (this.mode !== 'map' || !this.db.maps[mapId]) return false;
    if (dir && !['up', 'down', 'left', 'right'].includes(dir)) return false;
    this.busy = false;
    this.clearMovement();
    this.entityOverrides = {};
    const target = warpPlayer(this.db, this.state, mapId, x, y, dir);
    recomputeCircuits(this.db, this.state, target);
    this.resetActors();
    this.cameraSnap = true;
    this.warpLockUntil = 0;
    this.ui.updateHud();
    return true;
  }

  // -------------------------------------------------------------------------
  // Map interactions, tool and pause
  // -------------------------------------------------------------------------
  openPauseMenu(): void {
    if (this.mode !== 'map' || this.busy || this.ui.isBlocking() || this.stepAnim || this.arrow) return;
    this.clearMovement();
    this.ui.openPause();
  }

  pressTool(): void {
    if (this.mode !== 'map' || this.busy || this.ui.isBlocking() || this.arrow || this.stepAnim) return;
    const map = this.currentMap();
    const res: ToolResult = useTool(this.db, this.state, map, 'longbow', this.state.direction);
    if (!res.ok) {
      this.ui.toast(res.messages[0] || 'Nothing happens.');
      return;
    }
    this.arrow = {
      from: { x: this.state.x, y: this.state.y },
      to: res.end || { x: this.state.x, y: this.state.y },
      t: 0,
      start: performance.now(),
      duration: 300,
      messages: res.messages,
    };
  }

  async handleInteract(): Promise<void> {
    if (this.mode !== 'map' || this.busy || this.ui.isBlocking() || this.stepAnim) return;
    this.busy = true;
    this.clearMovement();
    try {
      const map = this.currentMap();
      const res = interact(this.db, this.state, map);
      switch (res.type) {
        case 'dialogue':
          this.talkingEntityId = res.entityId || null;
          try {
            if (res.dialogueId) await this.runDialogue(res.dialogueId);
          } finally {
            this.talkingEntityId = null;
          }
          break;
        case 'save':
          this.ui.openSavePoint();
          break;
        case 'shop':
          if (res.shopId) this.ui.openShop(res.shopId);
          break;
        case 'inn':
          if (res.innId) this.ui.openInn(res.innId);
          break;
        case 'scene':
          if (res.sceneId) await this.runSceneInternal(res.sceneId);
          break;
        case 'portal':
          // Hub camp portal: connect to the delve server and join a DelveRoom.
          await this.delve.enter();
          break;
        default: {
          const msgs = res.messages || [];
          msgs.forEach((m, i) => window.setTimeout(() => this.ui.toast(m, 2300), i * 140));
          break;
        }
      }
    } catch (err) {
      console.error('[interact] failed', err);
      this.ui.toast('Something went wrong.');
    } finally {
      this.busy = false;
      if (this.mode === 'map') this.refreshAfterStateChange();
    }
  }

  // -------------------------------------------------------------------------
  // Dialogue + scenes
  // -------------------------------------------------------------------------
  async runDialogue(dialogueId: string): Promise<void> {
    let currentId: string | null = dialogueId;
    let guard = 0;
    while (currentId && guard < 20) {
      guard += 1;
      const node: DialogueNode | undefined = this.db.dialogues[currentId];
      if (!node) {
        console.warn('[dialogue] missing node', currentId);
        return;
      }
      const visibleChoices = (node.choices || []).filter((c) => evalCondition(c.condition, this.state));
      const choiceIndex = await this.ui.presentDialogue({
        speaker: node.speaker || '',
        portraitSrc: this.ui.portraitUrl(node.portrait),
        pages: node.pages || ['...'],
        choices: visibleChoices.map((c) => c.text),
      });
      if (choiceIndex === null) {
        if (node.scene) {
          await this.runSceneInternal(node.scene);
          return;
        }
        currentId = node.next || null;
        continue;
      }
      const choice = visibleChoices[choiceIndex];
      if (!choice) return;
      if (choice.scene) {
        await this.runSceneInternal(choice.scene);
        return;
      }
      currentId = choice.next || null;
    }
  }

  private async runSceneWithLock(sceneId: string): Promise<void> {
    if (this.mode !== 'map' || this.busy) return;
    this.busy = true;
    this.clearMovement();
    try {
      await this.runSceneInternal(sceneId);
    } catch (err) {
      console.error('[scene] failed', sceneId, err);
      this.ui.toast('A story script hit an error.');
    } finally {
      this.busy = false;
      if (this.mode === 'map') this.refreshAfterStateChange();
    }
  }

  private async runSceneInternal(sceneId: string): Promise<void> {
    const ok = await runScene(sceneId, this.makeEventContext());
    if (!ok) console.warn('[scene] unknown scene', sceneId);
  }

  private makeEventContext(): EventContext {
    return {
      db: this.db,
      state: this.state,
      say: (id) => this.runDialogue(id),
      wait: (ms) => delay(ms),
      choose: (prompt, options) => this.ui.showChoice(prompt, options),
      moveEntity: (entityId, dx, dy) => this.moveEntity(entityId, dx, dy),
      startBattle: (encounterId) => this.runBattle(encounterId),
      openShop: (shopId) => { this.ui.openShop(shopId); },
      openInn: (innId) => { this.ui.openInn(innId); },
      healParty: () => {
        healParty(this.db, this.state);
        this.ui.toast('The party is fully rested.');
      },
      warp: (mapId, x, y, direction) => {
        const dest = warpPlayer(this.db, this.state, mapId, x, y, direction);
        recomputeCircuits(this.db, this.state, dest);
        this.resetActors();
        this.cameraSnap = true;
        this.ui.updateHud();
      },
      toast: (text) => this.ui.toast(text),
      isAborted: () => this.mode === 'title',
      timeOfDay: 'day',
    };
  }

  private async moveEntity(entityId: string, dx: number, dy: number): Promise<void> {
    const map = this.currentMap();
    const ents = getEffectiveEntities(this.state, map);
    const base = ents.find((e) => e.id === entityId);
    if (!base) return;
    let cx = base.x;
    let cy = base.y;
    const steps: { tx: number; ty: number; dir: Dir }[] = [];
    const sx = Math.sign(dx);
    const sy = Math.sign(dy);
    for (let i = 0; i < Math.abs(dx); i++) steps.push({ tx: cx + sx, ty: cy, dir: sx > 0 ? 'right' : 'left' });
    // Recompute x steps relative to starting cx; build properly below.
    steps.length = 0;
    let tx = cx;
    for (let i = 0; i < Math.abs(dx); i++) {
      tx += sx;
      steps.push({ tx, ty: cy, dir: sx > 0 ? 'right' : 'left' });
    }
    let ty = cy;
    for (let i = 0; i < Math.abs(dy); i++) {
      ty += sy;
      steps.push({ tx, ty, dir: sy > 0 ? 'down' : 'up' });
    }
    for (const st of steps) {
      await this.animateEntityMove(entityId, cx, cy, st.tx, st.ty, st.dir);
      cx = st.tx;
      cy = st.ty;
    }
    const rt = ensureEntityRuntime(this.state, map.id, entityId);
    rt.x = cx;
    rt.y = cy;
    delete this.entityOverrides[entityId];
  }

  private animateEntityMove(entityId: string, fromX: number, fromY: number, toX: number, toY: number, dir: Dir): Promise<void> {
    return new Promise((resolve) => {
      const start = performance.now();
      const duration = 155;
      const tick = (now: number) => {
        const t = clamp((now - start) / duration, 0, 1);
        this.entityOverrides[entityId] = {
          x: fromX + (toX - fromX) * t,
          y: fromY + (toY - fromY) * t,
          dir,
          frame: this.entityWalkFrame(entityId, now, t < 1),
        };
        if (t < 1) requestAnimationFrame(tick);
        else resolve();
      };
      requestAnimationFrame(tick);
    });
  }

  // -------------------------------------------------------------------------
  // Battles
  // -------------------------------------------------------------------------
  setBattleView(
    battle: EngineBattleState | null,
    targetUid: string | null,
    enemyAnim: EnemyBattleAnimState | null = null,
    partyAnim: PartyBattleAnimState | null = null,
    effects: BattleFxSpec[] | null = null,
  ): void {
    this.activeBattleView = battle
      ? { battle, targetUid, enemyAnim: enemyAnim || {}, partyAnim: partyAnim || {}, effects: effects || [] }
      : null;
  }

  async runBattle(encounterId: string): Promise<'victory' | 'fled' | 'title'> {
    if (this.mode === 'title') return 'title';
    const wasBusy = this.busy;
    this.busy = true;
    this.clearMovement();
    this.resetActors();
    this.mode = 'battle';
    this.ui.hideToasts();
    this.ui.setHudVisible(false);
    try {
      const battleUI = new BattleUI(this, encounterId);
      const result = await battleUI.run();
      if (result === 'title') {
        this.busy = false;
        this.toTitle();
        return 'title';
      }
      this.mode = 'map';
      this.busy = wasBusy;
      this.ui.setHudVisible(true);
      this.resetActors();
      this.cameraSnap = true;
      this.refreshAfterStateChange();
      return result;
    } catch (err) {
      console.error('[battle] failed', err);
      this.mode = 'map';
      this.busy = false;
      this.setBattleView(null, null);
      const layer = document.getElementById('battle-layer');
      if (layer) layer.replaceChildren();
      this.ui.setHudVisible(true);
      this.refreshAfterStateChange();
      this.ui.toast('The battle hit an error and was closed.');
      return 'fled';
    }
  }
}

const game = new Game();
void game.boot();
