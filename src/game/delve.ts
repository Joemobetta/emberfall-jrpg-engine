/**
 * Online delve client (Colyseus).
 *
 * A thin view over one DelveRoom:
 *  - joins with a guest id, display name, leader sprite and equipped gear summary
 *  - builds the SAME map the server generated from the shared seed (shared/delve.ts)
 *  - draws the generated map with the normal renderer (map art, props, lighting)
 *  - sends only inputs: `move` {dir}, `open` {spotId}, `extract`
 *  - predicts its own steps for a smooth feel and snaps back when the server rejects one
 *
 * The single-player GameState is never touched while inside a delve. Kept loot is added
 * to `game.state` (items / equipment bag / tools) only when the player returns to camp.
 */
import { Client, type Room } from '@colyseus/sdk';
import type { Game } from './main';
import type { Dir, GameMap, GameState, MapEntity } from '../engine/types';
import { DIR_VECTORS } from '../engine/types';
import { walkFrameColumn } from '../engine/animation';
import { cloneState, giveItem, type StorageLike } from '../engine/state';
import { iconHtml } from './icons';
import { TILE, VIEW_H, VIEW_W, type ActorVisual } from './renderer';
import {
  DELVE_PORT,
  DELVE_ROOM_NAME,
  DELVE_STEP_MS,
  generateDelveMap,
  isDelveSize,
  isDelveWalkable,
  PLAYER_MAX_HP,
  type DelveGeneratedMap,
  type DelveHurtMessage,
  type DelveJoinOptions,
  type DelveLootMessage,
  type DelveMonsterView,
  type DelveNoticeMessage,
  type DelveRejectedMessage,
  type DelveResult,
  type DelveResultMessage,
  type DelveSize,
  type DelveSpotView,
  type DelveStateView,
  type DelveWelcomeMessage,
  type GearSummary,
  type LootEntry,
} from '../../shared/delve';

export type DelveClientPhase = 'idle' | 'connecting' | 'active' | 'ended';

export interface EnterDelveOptions {
  guestId?: string;
  name?: string;
}

export interface DelveDebugSnapshot {
  active: boolean;
  phase: DelveClientPhase;
  roomId: string;
  guestId: string;
  name: string;
  error: string | null;
  theme: string;
  seed: string;
  size: DelveSize | '';
  remainingMs: number;
  exit: { x: number; y: number };
  players: { key: string; guestId: string; name: string; x: number; y: number; hp: number; gear: string; extracted: boolean; dead: boolean; resolved: boolean; lootCount: number }[];
  spots: { id: string; x: number; y: number; opened: boolean; openedBy: string }[];
  monsters: { id: string; enemy: string; name: string; x: number; y: number; damage: number }[];
  loot: LootEntry[];
  profileItems: Record<string, number>;
  result: (DelveResult & { banked?: boolean }) | null;
  connectionLost: boolean;
}

interface DelveActor {
  key: string;
  guestId: string;
  name: string;
  sprite: string;
  tileX: number;
  tileY: number;
  px: number;
  py: number;
  dir: Dir;
  anim: { fromX: number; fromY: number; toX: number; toY: number; start: number; duration: number } | null;
  serverX: number;
  serverY: number;
  predictedTiles: string[];
  lastStepAt: number;
  hp: number;
  maxHp: number;
  gear: string;
  connected: boolean;
  extracted: boolean;
  dead: boolean;
  resolved: boolean;
  lootCount: number;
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

const PATH_DIRS: { dx: number; dy: number }[] = [
  { dx: 1, dy: 0 },
  { dx: -1, dy: 0 },
  { dx: 0, dy: 1 },
  { dx: 0, dy: -1 },
];

const GUEST_ID_KEY = 'emberfall.guestId';
const GUEST_NAME_KEY = 'emberfall.guestName';

function isDirName(value: unknown): value is Dir {
  return value === 'up' || value === 'down' || value === 'left' || value === 'right';
}

function esc(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export class DelveClient {
  private game: Game;
  private layer: HTMLElement;
  private hudEl: HTMLElement | null = null;
  private tagsEl: HTMLElement | null = null;
  private endHost: HTMLElement | null = null;
  private connectingEl: HTMLElement | null = null;

  private client: Client | null = null;
  private room: Room<any, DelveStateView> | null = null;
  private roomId = '';
  private myKey = '';
  private myGuestId = '';
  private myName = '';
  private leavingIntentionally = false;
  private pendingAbandon = false;

  phase: DelveClientPhase = 'idle';
  error: string | null = null;

  private generated: DelveGeneratedMap | null = null;
  private viewMap: GameMap | null = null;
  private viewRuntime: GameState | null = null;
  private viewSig = '';
  private theme = '';
  private seed = '';
  private size: DelveSize = 'medium';
  private remainingMs = 0;
  private statePhase = 'active';
  private exit = { x: 0, y: 0 };
  private spots: DelveSpotView[] = [];
  private monsters: DelveMonsterView[] = [];
  private spotTiles = new Set<string>();
  private monsterTiles = new Set<string>();
  private actors = new Map<string, DelveActor>();

  private camX = 0;
  private camY = 0;
  private camSnap = true;

  private myLoot: LootEntry[] = [];
  private result: DelveResult | null = null;
  private banked = false;
  private profileItems: Record<string, number> = {};
  private notice: { text: string; until: number } | null = null;
  private connectionLost = false;
  private hudSig = '';
  private heldKeys: { key: string; dir: Dir }[] = [];
  private inputQueue: Dir[] = [];
  private abandonArmedUntil = 0;

  constructor(game: Game) {
    this.game = game;
    this.layer = document.getElementById('delve-layer') as HTMLElement;
  }

  // -------------------------------------------------------------------------
  // Public: enter / abandon / return to camp
  // -------------------------------------------------------------------------
  private serverUrl(): string {
    const envUrl = import.meta.env?.VITE_DELVE_URL;
    if (typeof envUrl === 'string' && envUrl.trim()) return envUrl.trim();
    const proto = window.location.protocol === 'https:' ? 'wss' : 'ws';
    return `${proto}://${window.location.hostname || 'localhost'}:${DELVE_PORT}`;
  }

  private resolveIdentity(storage: StorageLike, options: EnterDelveOptions): { guestId: string; name: string } {
    let guestId = (options.guestId || storage.getItem(GUEST_ID_KEY) || '').trim();
    if (!/^[a-zA-Z0-9_-]{3,40}$/.test(guestId)) {
      const rand = Math.floor(Math.random() * 0xffffffff).toString(16).padStart(8, '0');
      guestId = `guest-${rand}`;
    }
    storage.setItem(GUEST_ID_KEY, guestId);
    const stored = (storage.getItem(GUEST_NAME_KEY) || '').trim();
    let name = (options.name || stored || `Wanderer-${guestId.slice(-4).toUpperCase()}`).replace(/\s+/g, ' ').trim().slice(0, 20);
    if (!name) name = `Wanderer-${guestId.slice(-4).toUpperCase()}`;
    if (options.name) storage.setItem(GUEST_NAME_KEY, name);
    return { guestId, name };
  }

  private leaderGear(): Partial<Pick<GearSummary, 'weapon' | 'armor' | 'accessory'>> {
    const leader = this.game.state.party[0];
    const eq = leader?.equipment;
    const clean = (v: string | null | undefined): string | undefined => (typeof v === 'string' && v ? v : undefined);
    return { weapon: clean(eq?.weapon), armor: clean(eq?.armor), accessory: clean(eq?.accessory) };
  }

  private leaderSprite(): string {
    const leader = this.game.state.party[0];
    const def = this.game.db.characters.find((c) => c.id === leader?.id);
    return def?.sprite || 'rin';
  }

  async enter(options: EnterDelveOptions = {}): Promise<boolean> {
    if (this.phase === 'connecting' || this.phase === 'active') return false;
    const identity = this.resolveIdentity(this.game.storage(), options);
    this.teardown();
    this.myGuestId = identity.guestId;
    this.myName = identity.name;
    this.error = null;
    this.phase = 'connecting';
    this.game.ui.hideToasts();
    this.buildLayer();
    this.showConnecting(true);

    const joinOptions: DelveJoinOptions = {
      guestId: identity.guestId,
      name: identity.name,
      sprite: this.leaderSprite(),
      gear: this.leaderGear(),
    };
    try {
      const client = new Client(this.serverUrl());
      const room = await this.joinWithTimeout(client.joinOrCreate<DelveStateView>(DELVE_ROOM_NAME, joinOptions), 5000);
      if (this.phase !== 'connecting') {
        void room.leave();
        return false;
      }
      this.client = client;
      this.room = room;
      this.roomId = room.roomId;
      this.myKey = room.sessionId;
      this.attachRoom(room);
      // joinOrCreate resolves before the first state patch is decoded; wait for it.
      const state = await this.waitForState(room);
      if (!state || !state.seed) throw new Error('BAD_STATE');
      this.applyInitialState(state);
      this.phase = 'active';
      this.showConnecting(false);
      this.game.mode = 'delve';
      this.game.busy = false;
      this.game.ui.setHudVisible(false);
      if (this.pendingAbandon) {
        this.pendingAbandon = false;
        await this.abandon();
        return false;
      }
      return true;
    } catch (err) {
      this.phase = 'idle';
      const raw = err instanceof Error ? err.message : String(err);
      if (raw === 'ABANDONED') {
        this.showConnecting(false);
        this.teardown();
        return false;
      }
      this.error = raw;
      let msg = 'The portal is dark. Start the delve server with: npm run server';
      if (/ALREADY_IN_DELVE/i.test(raw)) msg = 'This guest is already inside a delve.';
      else if (/DELVE_ENDED/i.test(raw)) msg = 'That delve already ended. Step in again.';
      else if (/GUEST_ID/i.test(raw)) msg = 'Could not create a guest id.';
      this.showConnecting(false);
      this.teardown();
      this.game.ui.toast(msg, 3400);
      return false;
    }
  }

  /** Wait until the room sends its first state (seed + at least the local player). */
  private waitForState(room: Room<any, DelveStateView>, timeoutMs = 5000): Promise<DelveStateView> {
    return new Promise<DelveStateView>((resolve, reject) => {
      const start = performance.now();
      const tick = (): void => {
        if (this.phase !== 'connecting') {
          reject(new Error('ABANDONED'));
          return;
        }
        const st = room.state;
        if (st && st.seed && (st.players as unknown as { size?: number })?.size && (st.players as unknown as { size: number }).size >= 1) {
          resolve(st);
          return;
        }
        if (performance.now() - start > timeoutMs) {
          reject(new Error('BAD_STATE'));
          return;
        }
        window.setTimeout(tick, 16);
      };
      tick();
    });
  }

  private joinWithTimeout<T extends { leave(consented?: boolean): Promise<number> }>(promise: Promise<T>, ms: number): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      let settled = false;
      const timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        reject(new Error('TIMEOUT'));
      }, ms);
      promise.then(
        (room) => {
          window.clearTimeout(timer);
          if (settled) {
            void room.leave().catch(() => undefined);
            return;
          }
          settled = true;
          resolve(room);
        },
        (err) => {
          window.clearTimeout(timer);
          if (settled) return;
          settled = true;
          reject(err);
        },
      );
    });
  }

  /** Esc (twice) or debug hook: leave the delve now. Unresolved runs drop their loot on the server. */
  async abandon(): Promise<void> {
    if (this.phase === 'idle') return;
    this.clearInput();
    if (this.phase === 'connecting') {
      this.pendingAbandon = true;
      return;
    }
    if (this.result) {
      await this.returnToCamp(true);
      return;
    }
    await this.leaveRoom();
    this.resetToCamp();
    this.game.ui.toast('You left the delve. Your run loot was lost.', 3000);
  }

  /** End screen button: leave the room, bank kept loot (extracted only), and go back to camp. */
  async returnToCamp(bank: boolean): Promise<void> {
    const result = this.result;
    const wasBanked = this.banked;
    await this.leaveRoom();
    const parts: string[] = [];
    if (bank && !wasBanked && result && result.outcome === 'extracted' && result.kept.length) {
      this.banked = true;
      for (const entry of result.kept) {
        const got = giveItem(this.game.db, this.game.state, entry.id, entry.count);
        if (got.ok) parts.push(`${got.name}${entry.count > 1 ? ` x${entry.count}` : ''}`);
      }
    }
    this.resetToCamp();
    if (parts.length) this.game.ui.toast(`Banked: ${parts.join(', ')}`, 3400);
  }

  private async leaveRoom(): Promise<void> {
    const room = this.room;
    this.leavingIntentionally = true;
    this.room = null;
    this.client = null;
    if (room) {
      try {
        await room.leave();
      } catch {
        /* room may already be closed */
      }
    }
    this.leavingIntentionally = false;
  }

  private resetToCamp(): void {
    this.teardown();
    this.phase = 'idle';
    this.error = null;
    this.pendingAbandon = false;
    if (this.game.mode === 'delve') {
      this.game.mode = 'map';
      this.game.busy = false;
      this.game.ui.setHudVisible(true);
      this.game.resetActors();
      this.game.cameraSnap = true;
      this.game.refreshAfterStateChange();
    }
  }

  private teardown(): void {
    this.room = null;
    this.client = null;
    this.roomId = '';
    this.myKey = '';
    this.generated = null;
    this.viewMap = null;
    this.viewRuntime = null;
    this.viewSig = '';
    this.theme = '';
    this.seed = '';
    this.size = 'medium';
    this.remainingMs = 0;
    this.statePhase = 'active';
    this.exit = { x: 0, y: 0 };
    this.spots = [];
    this.monsters = [];
    this.spotTiles.clear();
    this.monsterTiles.clear();
    this.actors.clear();
    this.camX = 0;
    this.camY = 0;
    this.camSnap = true;
    this.myLoot = [];
    this.result = null;
    this.banked = false;
    this.profileItems = {};
    this.notice = null;
    this.connectionLost = false;
    this.hudSig = '';
    this.heldKeys = [];
    this.inputQueue = [];
    this.abandonArmedUntil = 0;
    this.hudEl = null;
    this.tagsEl = null;
    this.endHost = null;
    this.connectingEl = null;
    this.layer.classList.remove('active');
    this.layer.innerHTML = '';
  }

  // -------------------------------------------------------------------------
  // Layer / DOM shell
  // -------------------------------------------------------------------------
  private buildLayer(): void {
    this.layer.innerHTML = `
      <div class="delve-hud" data-testid="delve-hud"></div>
      <div class="delve-tags" data-testid="delve-tags"></div>
      <div class="delve-end-host"></div>
      <div class="delve-connecting" data-testid="delve-connecting">
        <div class="delve-connecting-card">
          <span class="delve-spinner"></span>
          <strong>Opening the portal…</strong>
          <small>Asking the delve server for a place out of time.</small>
        </div>
      </div>`;
    this.layer.classList.add('active');
    this.hudEl = this.layer.querySelector<HTMLElement>('.delve-hud');
    this.tagsEl = this.layer.querySelector<HTMLElement>('.delve-tags');
    this.endHost = this.layer.querySelector<HTMLElement>('.delve-end-host');
    this.connectingEl = this.layer.querySelector<HTMLElement>('.delve-connecting');
  }

  private showConnecting(on: boolean): void {
    this.connectingEl?.classList.toggle('hidden', !on);
    this.hudEl?.classList.toggle('hidden', on);
    this.tagsEl?.classList.toggle('hidden', on);
  }

  // -------------------------------------------------------------------------
  // Room events
  // -------------------------------------------------------------------------
  private attachRoom(room: Room<any, DelveStateView>): void {
    room.onMessage('welcome', (msg: DelveWelcomeMessage) => {
      if (msg.guestId) this.myGuestId = msg.guestId;
      if (Array.isArray(msg.loot)) this.myLoot = msg.loot;
      if (msg.profileItems) this.profileItems = msg.profileItems;
      if (msg.result && !this.result) this.onResult({ ...msg.result, guestId: msg.guestId });
      this.hudSig = '';
    });
    room.onMessage('loot', (msg: DelveLootMessage) => {
      this.myLoot = msg.loot || [];
      const names = (msg.items || []).map((e) => `${this.lootName(e)}${e.count > 1 ? ` x${e.count}` : ''}`);
      this.game.ui.toast(names.length ? `Found: ${names.join(', ')}` : 'The chest is empty.', 2600);
      this.hudSig = '';
    });
    room.onMessage('hurt', (msg: DelveHurtMessage) => {
      this.hurtFlashUntil = performance.now() + 380;
      this.game.ui.toast(`${msg.name} hits you for ${msg.damage}!`, 2200);
      this.hudSig = '';
    });
    room.onMessage('notice', (msg: DelveNoticeMessage) => {
      if (msg?.text) this.notice = { text: msg.text, until: performance.now() + 2800 };
      this.hudSig = '';
    });
    room.onMessage('moveRejected', (msg: DelveRejectedMessage) => this.onMoveRejected(msg));
    room.onMessage('result', (msg: DelveResultMessage) => this.onResult(msg));
    room.onLeave(() => this.onRoomLeave());
    room.onDrop(() => {
      this.connectionLost = true;
      this.notice = { text: 'Connection lost. Reconnecting…', until: performance.now() + 60000 };
      this.hudSig = '';
    });
    room.onReconnect(() => {
      this.connectionLost = false;
      if (this.notice?.text.startsWith('Connection lost')) this.notice = null;
      this.game.ui.toast('Reconnected to the delve.', 2200);
      this.hudSig = '';
    });
  }

  private hurtFlashUntil = 0;

  private onWelcome(msg: DelveWelcomeMessage): void {
    if (msg.guestId) this.myGuestId = msg.guestId;
    if (Array.isArray(msg.loot)) this.myLoot = msg.loot;
    if (msg.profileItems) this.profileItems = msg.profileItems;
    if (msg.result && !this.result) this.onResult({ ...msg.result, guestId: msg.guestId });
  }

  private onResult(msg: DelveResultMessage): void {
    if (this.result) return;
    this.result = {
      outcome: msg.outcome,
      kept: msg.kept || [],
      lost: msg.lost || [],
      profileItems: msg.profileItems || {},
      ...(msg.message ? { message: msg.message } : {}),
    };
    this.profileItems = msg.profileItems || this.profileItems;
    if (msg.outcome === 'extracted') this.myLoot = this.result.kept;
    else this.myLoot = [];
    this.clearInput();
    this.phase = 'ended';
    this.renderEnd();
    this.hudSig = '';
  }

  private onMoveRejected(msg: DelveRejectedMessage): void {
    const a = this.actors.get(this.myKey);
    if (!a) return;
    const dir: Dir | null = isDirName(msg.dir) ? msg.dir : null;
    if (msg.reason === 'blocked' || msg.reason === 'bad-dir') {
      // Turn-only refusal: keep our predicted tile unless the server is somewhere else.
      if (a.tileX !== msg.x || a.tileY !== msg.y) {
        a.tileX = msg.x;
        a.tileY = msg.y;
        a.px = msg.x;
        a.py = msg.y;
        a.anim = null;
        a.predictedTiles = [];
      }
      a.serverX = msg.x;
      a.serverY = msg.y;
      if (dir) a.dir = dir;
      return;
    }
    // Rate-limited or unknown reason: trust the server position and facing.
    a.tileX = msg.x;
    a.tileY = msg.y;
    a.px = msg.x;
    a.py = msg.y;
    a.serverX = msg.x;
    a.serverY = msg.y;
    a.anim = null;
    a.predictedTiles = [];
    if (dir) a.dir = dir;
  }

  private onRoomLeave(): void {
    if (this.leavingIntentionally) return;
    this.room = null;
    this.client = null;
    this.connectionLost = false;
    if (this.result) {
      // Keep the end screen usable; the "Return to camp" button works without a room.
      this.notice = null;
      this.hudSig = '';
      return;
    }
    this.game.ui.toast('The delve connection closed. Your run loot was lost.', 3200);
    this.resetToCamp();
  }

  private applyInitialState(state: DelveStateView): void {
    this.seed = state.seed;
    this.size = isDelveSize(state.size) ? state.size : 'medium';
    this.theme = state.theme;
    this.generated = generateDelveMap(this.seed, this.size);
    this.exit = { x: this.generated.exit.x, y: this.generated.exit.y };
    this.camSnap = true;
    this.remainingMs = state.remainingMs;
    this.actors.clear();
    this.syncState(state, performance.now());
    this.camSnap = true;
  }

  // -------------------------------------------------------------------------
  // State sync
  // -------------------------------------------------------------------------
  private syncState(state: DelveStateView, now: number): void {
    if (!this.generated) return;
    if (state.theme) this.theme = state.theme;
    this.remainingMs = state.remainingMs;
    this.statePhase = state.phase;

    // Players: self is reconciled against predicted tiles, others animate across each step.
    const seen = new Set<string>();
    state.players.forEach((p, key) => {
      seen.add(key);
      const tx = p.x;
      const ty = p.y;
      const dir: Dir = isDirName(p.dir) ? p.dir : 'down';
      let a = this.actors.get(key);
      if (!a) {
        a = {
          key,
          guestId: p.guestId,
          name: p.name,
          sprite: p.sprite || 'rin',
          tileX: tx,
          tileY: ty,
          px: tx,
          py: ty,
          dir,
          anim: null,
          serverX: tx,
          serverY: ty,
          predictedTiles: [],
          lastStepAt: 0,
          hp: p.hp,
          maxHp: p.maxHp || PLAYER_MAX_HP,
          gear: p.gear,
          connected: p.connected,
          extracted: p.extracted,
          dead: p.dead,
          resolved: p.resolved,
          lootCount: p.lootCount,
        };
        this.actors.set(key, a);
        return;
      }
      a.guestId = p.guestId;
      a.name = p.name;
      a.sprite = p.sprite || a.sprite;
      a.hp = p.hp;
      a.maxHp = p.maxHp || a.maxHp;
      a.gear = p.gear;
      a.connected = p.connected;
      a.extracted = p.extracted;
      a.dead = p.dead;
      a.resolved = p.resolved;
      a.lootCount = p.lootCount;
      if (a.serverX !== tx || a.serverY !== ty) {
        a.serverX = tx;
        a.serverY = ty;
        if (key === this.myKey) {
          const tileKey = `${tx},${ty}`;
          const idx = a.predictedTiles.indexOf(tileKey);
          if (idx >= 0) {
            a.predictedTiles.splice(0, idx + 1);
          } else if (a.tileX !== tx || a.tileY !== ty) {
            // Server correction: snap to the tile the server owns.
            a.tileX = tx;
            a.tileY = ty;
            a.px = tx;
            a.py = ty;
            a.anim = null;
            a.predictedTiles = [];
          }
        } else {
          // Another player stepped: animate them from where they were drawn.
          a.tileX = tx;
          a.tileY = ty;
          a.anim = { fromX: a.px, fromY: a.py, toX: tx, toY: ty, start: now, duration: DELVE_STEP_MS };
        }
      }
      if (dir !== a.dir) a.dir = dir;
    });
    for (const key of Array.from(this.actors.keys())) {
      if (!seen.has(key)) this.actors.delete(key);
    }

    // Loot spots + monsters (blocked tiles and per-frame views).
    const spots: DelveSpotView[] = [];
    const spotTiles = new Set<string>();
    let spotSig = '';
    state.spots.forEach((s, key) => {
      spots.push({ id: key, x: s.x, y: s.y, opened: s.opened, openedBy: s.openedBy });
      spotTiles.add(`${s.x},${s.y}`);
      spotSig += `${key}${s.opened ? '1' : '0'};`;
    });
    this.spots = spots;
    this.spotTiles = spotTiles;

    const monsters: DelveMonsterView[] = [];
    const monsterTiles = new Set<string>();
    let monsterSig = '';
    state.monsters.forEach((m, key) => {
      monsters.push({ id: key, enemy: m.enemy, name: m.name, level: m.level, x: m.x, y: m.y, damage: m.damage });
      monsterTiles.add(`${m.x},${m.y}`);
      monsterSig += `${key}${m.x},${m.y};`;
    });
    this.monsters = monsters;
    this.monsterTiles = monsterTiles;
    if (monsters.length) this.exit = { x: state.exitX, y: state.exitY };

    // Rebuild the render input only when a chest opens (or the monster set changes).
    const sig = `${spotSig}|${monsterSig}`;
    if (sig !== this.viewSig) {
      this.viewSig = sig;
      const baseMap = this.generated.map;
      const monsterEntities = monsters.map(
        (m) => ({ id: m.id, kind: 'trigger', x: m.x, y: m.y, marker: m.enemy, label: m.name }) as MapEntity,
      );
      this.viewMap = { ...baseMap, entities: [...baseMap.entities, ...monsterEntities] };
      const runtime = cloneState(this.game.state);
      runtime.mapId = baseMap.id;
      runtime.objects = {};
      runtime.entities = {};
      for (const s of spots) runtime.entities[`${baseMap.id}:${s.id}`] = { opened: s.opened };
      runtime.flags = {};
      this.viewRuntime = runtime;
    }
  }

  // -------------------------------------------------------------------------
  // Frame update
  // -------------------------------------------------------------------------
  update(now: number, dt: number): void {
    if (this.phase === 'connecting' || this.phase === 'idle') return;
    if (this.room?.state) this.syncState(this.room.state, now);

    for (const a of this.actors.values()) {
      if (a.anim) {
        const t = Math.max(0, Math.min(1, (now - a.anim.start) / Math.max(1, a.anim.duration)));
        a.px = a.anim.fromX + (a.anim.toX - a.anim.fromX) * t;
        a.py = a.anim.fromY + (a.anim.toY - a.anim.fromY) * t;
        if (t >= 1) {
          a.px = a.anim.toX;
          a.py = a.anim.toY;
          a.anim = null;
        }
      } else {
        a.px = a.tileX;
        a.py = a.tileY;
      }
    }

    const my = this.actors.get(this.myKey);
    if (my && this.phase === 'active' && !this.result && this.statePhase === 'active') {
      if (!my.anim && now - my.lastStepAt >= DELVE_STEP_MS - 12) {
        const held = this.heldDir();
        let dir: Dir | null = null;
        if (held) {
          if (this.inputQueue.length) this.inputQueue.shift();
          dir = held;
        } else if (this.inputQueue.length) {
          dir = this.inputQueue.shift() || null;
        }
        if (dir) this.attemptStep(dir, now);
      }
    }

    if (my && this.generated) {
      const map = this.generated.map;
      const maxX = Math.max(0, map.width * TILE - VIEW_W);
      const maxY = Math.max(0, map.height * TILE - VIEW_H);
      const tx = Math.max(0, Math.min(maxX, my.px * TILE + TILE / 2 - VIEW_W / 2));
      const ty = Math.max(0, Math.min(maxY, my.py * TILE + TILE / 2 - VIEW_H / 2));
      if (this.camSnap) {
        this.camX = tx;
        this.camY = ty;
        this.camSnap = false;
      } else {
        const k = 1 - Math.exp(-Math.min(dt, 60) / 62);
        this.camX += (tx - this.camX) * k;
        this.camY += (ty - this.camY) * k;
      }
    }

    if (this.notice && now > this.notice.until) this.notice = null;
    if (this.abandonArmedUntil && now > this.abandonArmedUntil) {
      this.abandonArmedUntil = 0;
      this.hudSig = '';
    }
    this.updateHud(now);
  }

  render(now: number): void {
    if (!this.generated || !this.viewMap || !this.viewRuntime) return;
    const actors: ActorVisual[] = [];
    for (const a of this.actors.values()) {
      if (a.dead || a.extracted) continue;
      const moving = !!a.anim;
      const frame = walkFrameColumn(this.game.db.manifest?.sprites?.[a.sprite], now, moving);
      actors.push({ id: a.key, spriteId: a.sprite, x: a.px, y: a.py, dir: a.dir, frame });
    }
    // Draw the local player last so it sits above others when tiles overlap.
    actors.sort((x, y) => (x.id === this.myKey ? 1 : 0) - (y.id === this.myKey ? 1 : 0));
    this.game.renderer.renderMap({
      db: this.game.db,
      map: this.viewMap,
      state: this.viewRuntime,
      actors,
      entityOverrides: {},
      arrow: null,
      camera: { x: this.camX, y: this.camY },
      time: now,
    });
    this.updateTags();
  }

  // -------------------------------------------------------------------------
  // Movement + input
  // -------------------------------------------------------------------------
  private isFreeTile(x: number, y: number): boolean {
    const map = this.generated?.map;
    if (!map) return false;
    if (!isDelveWalkable(map, x, y)) return false;
    if (this.spotTiles.has(`${x},${y}`)) return false;
    if (this.monsterTiles.has(`${x},${y}`)) return false;
    return true;
  }

  /** One local step: any tile is sent as {dir}; the server checks speed, walls, chests and monsters. */
  private attemptStep(dir: Dir, now: number): boolean {
    const a = this.actors.get(this.myKey);
    if (!a || !this.room || this.phase !== 'active' || this.result || this.statePhase !== 'active') return false;
    a.dir = dir;
    a.lastStepAt = now;
    this.room.send('move', { dir });
    const v = DIR_VECTORS[dir];
    const nx = a.tileX + v.dx;
    const ny = a.tileY + v.dy;
    if (!this.isFreeTile(nx, ny)) return false; // server answers with moveRejected {reason:'blocked'}
    a.tileX = nx;
    a.tileY = ny;
    a.predictedTiles.push(`${nx},${ny}`);
    if (a.predictedTiles.length > 6) a.predictedTiles.shift();
    a.anim = { fromX: a.px, fromY: a.py, toX: nx, toY: ny, start: now, duration: DELVE_STEP_MS };
    return true;
  }

  handleKeyDown(e: KeyboardEvent): void {
    const k = e.key.toLowerCase();
    if (this.result) {
      if (k === 'enter' || k === 'z' || k === ' ' || k === 'escape') {
        e.preventDefault();
        void this.returnToCamp(true);
      }
      return;
    }
    if (k === 'escape' || k === 'x') {
      e.preventDefault();
      const now = performance.now();
      if (now < this.abandonArmedUntil) {
        this.abandonArmedUntil = 0;
        void this.abandon();
      } else {
        this.abandonArmedUntil = now + 2400;
        this.hudSig = '';
      }
      return;
    }
    if (this.phase !== 'active' || this.statePhase !== 'active') return;
    const dir = MOVE_KEYS[k];
    if (dir) {
      e.preventDefault();
      if (!e.repeat) {
        if (!this.heldKeys.some((h) => h.key === k)) this.heldKeys.push({ key: k, dir });
        this.inputQueue.push(dir);
        if (this.inputQueue.length > 3) this.inputQueue.shift();
      }
      return;
    }
    if (e.repeat) return;
    if (k === 'z' || k === 'enter' || k === ' ') {
      e.preventDefault();
      this.interact();
    }
  }

  handleKeyUp(e: KeyboardEvent): void {
    const k = e.key.toLowerCase();
    this.heldKeys = this.heldKeys.filter((h) => h.key !== k);
  }

  clearInput(): void {
    this.heldKeys = [];
    this.inputQueue = [];
  }

  private heldDir(): Dir | null {
    return this.heldKeys.length ? this.heldKeys[this.heldKeys.length - 1].dir : null;
  }

  private interact(): void {
    const my = this.actors.get(this.myKey);
    if (!my || !this.room || this.phase !== 'active' || this.result) return;
    if (my.tileX === this.exit.x && my.tileY === this.exit.y) {
      this.room.send('extract', {});
      return;
    }
    const spot = this.spots.find((s) => !s.opened && Math.abs(s.x - my.tileX) + Math.abs(s.y - my.tileY) === 1);
    if (spot) {
      this.room.send('open', { spotId: spot.id });
      return;
    }
    this.game.ui.toast('Nothing to open here. Stand next to a chest, or step on the exit portal.', 2000);
  }

  private hintText(my: DelveActor | undefined): string {
    if (!my) return 'WASD / Arrows · Move';
    const spot = this.spots.find((s) => !s.opened && Math.abs(s.x - my.tileX) + Math.abs(s.y - my.tileY) === 1);
    if (spot) return 'Z · Open chest';
    if (my.tileX === this.exit.x && my.tileY === this.exit.y) return 'Z · Step through the exit portal';
    if (this.statePhase !== 'active') return 'The delve is closing…';
    return 'WASD / Arrows · Move · Z · Open a chest next to you · Step on the exit portal to extract · Esc Esc · Leave';
  }

  // -------------------------------------------------------------------------
  // HUD, name tags, end screen
  // -------------------------------------------------------------------------
  private lootName(entry: LootEntry): string {
    if (entry.name) return entry.name;
    const db = this.game.db;
    return (
      db.items.find((i) => i.id === entry.id)?.name ||
      db.equipment.find((e) => e.id === entry.id)?.name ||
      db.tools.find((t) => t.id === entry.id)?.name ||
      entry.id
    );
  }

  private lootInline(): string {
    if (!this.myLoot.length) return 'empty';
    return this.myLoot.map((e) => `${esc(this.lootName(e))}${e.count > 1 ? ` x${e.count}` : ''}`).join(', ');
  }

  private lootRows(entries: LootEntry[], emptyText: string): string {
    if (!entries.length) return `<p class="delve-empty-row">${esc(emptyText)}</p>`;
    return entries
      .map(
        (e) =>
          `<div class="delve-loot-row" data-testid="delve-loot-${esc(e.kind)}-${esc(e.id)}">${iconHtml(this.game, 'items', e.id, { sizeEm: 1.5 })}<span class="delve-loot-name">${esc(this.lootName(e))}</span><span class="delve-loot-count">x${e.count}</span></div>`,
      )
      .join('');
  }

  private profileLine(items: Record<string, number>): string {
    const parts = Object.entries(items || {})
      .filter(([, count]) => count > 0)
      .map(([id, count]) => `${this.lootName({ id, kind: 'item', count })} x${count}`);
    return parts.length ? `Delve profile bank: ${parts.join(', ')}` : 'Delve profile bank: no items banked yet.';
  }

  private updateHud(now: number): void {
    const hud = this.hudEl;
    if (!hud) return;
    const my = this.actors.get(this.myKey);
    const players = Array.from(this.actors.entries()).map(([key, p]) => ({ key, p }));
    players.sort((x, y) => (x.key === this.myKey ? -1 : 0) - (y.key === this.myKey ? -1 : 0) || x.p.name.localeCompare(y.p.name));

    const secs = Math.max(0, Math.ceil(this.remainingMs / 1000));
    const timer = `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;
    const hp = Math.max(0, my?.hp ?? 0);
    const maxHp = Math.max(1, my?.maxHp ?? PLAYER_MAX_HP);
    const hpPct = Math.max(0, Math.min(100, (hp / maxHp) * 100));
    const opened = this.spots.filter((s) => s.opened).length;
    const armed = now < this.abandonArmedUntil;
    const hint = this.result ? '' : armed ? 'Press Esc again to leave now · your run loot will be lost' : this.hintText(my);

    const sig = [
      timer,
      this.statePhase,
      this.connectionLost ? 1 : 0,
      this.notice?.text || '',
      this.theme,
      this.size,
      `${opened}/${this.spots.length}`,
      this.spots.filter((s) => s.opened).map((s) => `${s.id}:${s.openedBy}`).join(','),
      players.map(({ key, p }) => `${key}:${p.name}:${p.hp}:${p.lootCount}:${p.gear}:${p.connected ? 1 : 0}:${p.extracted ? 1 : 0}:${p.dead ? 1 : 0}:${p.resolved ? 1 : 0}`).join('|'),
      my ? `${my.guestId}:${my.name}:${my.gear}:${my.hp}` : '',
      this.myLoot.map((e) => `${e.id}x${e.count}`).join(','),
      hint,
    ].join('~');
    if (sig === this.hudSig) return;
    this.hudSig = sig;

    const rows = players
      .filter(({ key }) => key !== this.myKey)
      .map(({ key, p }) => {
        const status = !p.connected ? 'Offline' : p.extracted ? 'Escaped' : p.dead ? 'Lost' : p.resolved ? 'Out' : `HP ${Math.max(0, p.hp)}`;
        const cls = `delve-person${p.extracted ? ' is-out' : ''}${p.dead ? ' is-dead' : ''}${p.connected ? '' : ' is-offline'}`;
        return `<div class="${cls}" data-testid="delve-player-${esc(p.guestId)}" data-player-key="${esc(key)}">
          <span class="delve-person-dot" aria-hidden="true"></span>
          <span class="delve-person-main"><strong>${esc(p.name)}</strong><small>${esc(p.gear || 'No gear')}</small></span>
          <span class="delve-person-side"><span class="delve-person-status">${esc(status)}</span><small>${p.lootCount} loot</small></span>
        </div>`;
      })
      .join('');

    hud.innerHTML = `
      <div class="delve-top">
        <div class="delve-headline">
          <span class="delve-kicker">Online delve · ${esc(this.size)} · ${opened}/${this.spots.length} chests opened</span>
          <strong class="delve-theme" data-testid="delve-theme">${esc(this.theme)}</strong>
        </div>
        <div class="delve-timer${secs <= 30 ? ' is-low' : ''}" data-testid="delve-timer"><small>Time left</small><strong>${timer}</strong></div>
      </div>
      <div class="delve-left">
        <div class="delve-panel delve-people" data-testid="delve-players">
          <div class="delve-panel-title">Delvers <span>${players.length}</span></div>
          ${rows || '<div class="delve-empty">No other delvers yet. A second player can step into the same portal.</div>'}
        </div>
        <div class="delve-panel delve-self" data-testid="delve-self">
          <div class="delve-self-head"><strong>${esc(my?.name || this.myName)}</strong><span data-testid="delve-hp">HP ${hp}/${maxHp}</span></div>
          <div class="delve-bar"><i style="width:${hpPct.toFixed(1)}%"></i></div>
          <div class="delve-gear" data-testid="delve-gear">${esc(my?.gear || 'No gear')}</div>
          <div class="delve-loot" data-testid="delve-loot"><span>Run loot</span> ${this.lootInline()}</div>
        </div>
      </div>
      ${this.notice ? `<div class="delve-notice" data-testid="delve-notice-text">${esc(this.notice.text)}</div>` : ''}
      ${hint ? `<div class="delve-hint" data-testid="delve-hint">${esc(hint)}</div>` : ''}
    `;
    hud.classList.toggle('is-hurt', performance.now() < this.hurtFlashUntil);
  }

  private updateTags(): void {
    const host = this.tagsEl;
    if (!host) return;
    const active = new Map<string, DelveActor>();
    for (const a of this.actors.values()) {
      if (!a.dead && !a.extracted) active.set(a.key, a);
    }
    for (const el of Array.from(host.children)) {
      const key = (el as HTMLElement).dataset.actorKey || '';
      if (!active.has(key)) el.remove();
    }
    for (const [key, a] of active) {
      let el = host.querySelector<HTMLElement>(`[data-actor-key="${CSS.escape(key)}"]`);
      if (!el) {
        el = document.createElement('div');
        el.className = 'delve-tag';
        el.dataset.actorKey = key;
        el.dataset.testid = `delve-tag-${a.guestId}`;
        el.innerHTML = '<span class="delve-tag-name"></span><span class="delve-tag-hp"><i></i></span>';
        host.appendChild(el);
      }
      el.classList.toggle('is-me', key === this.myKey);
      const nameEl = el.querySelector<HTMLElement>('.delve-tag-name');
      if (nameEl && nameEl.textContent !== a.name) nameEl.textContent = a.name;
      const bar = el.querySelector<HTMLElement>('.delve-tag-hp > i');
      if (bar) bar.style.width = `${Math.max(0, Math.min(100, (a.hp / Math.max(1, a.maxHp)) * 100)).toFixed(1)}%`;
      const x = ((a.px * TILE + TILE / 2 - this.camX) / VIEW_W) * 100;
      const y = ((a.py * TILE - this.camY - 14) / VIEW_H) * 100;
      el.style.left = `${x.toFixed(2)}%`;
      el.style.top = `${y.toFixed(2)}%`;
      const visible = x > -12 && x < 112 && y > -12 && y < 112;
      el.style.visibility = visible ? 'visible' : 'hidden';
    }
  }

  private renderEnd(): void {
    const host = this.endHost;
    if (!host) return;
    const r = this.result;
    if (!r) {
      host.innerHTML = '';
      return;
    }
    const keptCount = r.kept.reduce((sum, e) => sum + e.count, 0);
    const lostCount = r.lost.reduce((sum, e) => sum + e.count, 0);
    let title = 'You escaped the delve';
    let kicker = 'Run complete';
    let sub = `You kept ${keptCount} item${keptCount === 1 ? '' : 's'}. They go into your items when you return to camp.`;
    if (r.outcome === 'death') {
      title = 'You fell in the delve';
      kicker = 'Run lost';
      const why = r.message ? `${r.message.charAt(0).toUpperCase()}${r.message.slice(1)}. ` : '';
      sub = `${why}Your run loot dropped in the dark.`;
    } else if (r.outcome === 'timeout') {
      title = 'The delve collapsed';
      kicker = 'Out of time';
      sub = 'The timer ran out before you reached the exit. Your run loot is lost.';
    } else if (r.outcome === 'left') {
      title = 'You left the delve';
      kicker = 'Run abandoned';
      sub = 'You stepped out before reaching the exit. Your run loot is lost.';
    }
    host.innerHTML = `
      <div class="delve-end" data-testid="delve-end" data-outcome="${esc(r.outcome)}">
        <div class="delve-end-card" role="dialog" aria-modal="true" aria-label="Delve results">
          <div class="delve-end-kicker">${esc(kicker)} · ${esc(this.theme)}</div>
          <h2 data-testid="delve-end-title">${esc(title)}</h2>
          <p class="delve-end-sub">${esc(sub)}</p>
          <div class="delve-end-grid">
            <div class="delve-end-col delve-end-kept">
              <h3>Kept ${keptCount ? `<span>${keptCount}</span>` : ''}</h3>
              <div data-testid="delve-end-kept">${this.lootRows(r.kept, 'Nothing kept this run.')}</div>
            </div>
            <div class="delve-end-col delve-end-lost">
              <h3>Lost ${lostCount ? `<span>${lostCount}</span>` : ''}</h3>
              <div data-testid="delve-end-lost">${this.lootRows(r.lost, 'Nothing lost.')}</div>
            </div>
          </div>
          <div class="delve-end-profile" data-testid="delve-end-profile">${esc(this.profileLine(r.profileItems))}</div>
          <div class="delve-end-actions">
            <button class="btn btn-primary" data-testid="delve-end-return" type="button">Return to camp</button>
          </div>
        </div>
      </div>`;
    host.querySelector<HTMLButtonElement>('[data-testid="delve-end-return"]')?.addEventListener('click', () => {
      void this.returnToCamp(true);
    });
  }

  // -------------------------------------------------------------------------
  // Debug hooks (window.__ember) for tests and screenshots
  // -------------------------------------------------------------------------
  debugSnapshot(): DelveDebugSnapshot {
    return {
      active: this.phase !== 'idle',
      phase: this.phase,
      roomId: this.roomId,
      guestId: this.myGuestId,
      name: this.myName,
      error: this.error,
      theme: this.theme,
      seed: this.seed,
      size: this.generated ? this.size : '',
      remainingMs: this.remainingMs,
      exit: { ...this.exit },
      players: Array.from(this.actors.values()).map((a) => ({
        key: a.key,
        guestId: a.guestId,
        name: a.name,
        x: a.tileX,
        y: a.tileY,
        hp: a.hp,
        gear: a.gear,
        extracted: a.extracted,
        dead: a.dead,
        resolved: a.resolved,
        lootCount: a.lootCount,
      })),
      spots: this.spots.map((s) => ({ ...s })),
      monsters: this.monsters.map((m) => ({ id: m.id, enemy: m.enemy, name: m.name, x: m.x, y: m.y, damage: m.damage })),
      loot: this.myLoot.map((e) => ({ ...e })),
      profileItems: { ...this.profileItems },
      result: this.result ? { ...this.result, banked: this.banked } : null,
      connectionLost: this.connectionLost,
    };
  }

  debugStep(dir: Dir): boolean {
    const my = this.actors.get(this.myKey);
    if (!my || this.phase !== 'active' || this.result || my.anim) return false;
    return this.attemptStep(dir, performance.now());
  }

  debugOpen(): string | null {
    const my = this.actors.get(this.myKey);
    if (!my || !this.room || this.phase !== 'active' || this.result) return null;
    const spot = this.spots.find((s) => !s.opened && Math.abs(s.x - my.tileX) + Math.abs(s.y - my.tileY) === 1);
    if (!spot) return null;
    this.room.send('open', { spotId: spot.id });
    return spot.id;
  }

  private findPath(sx: number, sy: number, tx: number, ty: number): { x: number; y: number }[] | null {
    if (!this.generated) return null;
    const map = this.generated.map;
    const blocked = (x: number, y: number): boolean =>
      !isDelveWalkable(map, x, y) || this.spotTiles.has(`${x},${y}`) || this.monsterTiles.has(`${x},${y}`);
    const nearMonster = (x: number, y: number): boolean => {
      if (!this.monsterTiles.size) return false;
      for (const d of PATH_DIRS) if (this.monsterTiles.has(`${x + d.dx},${y + d.dy}`)) return true;
      return false;
    };
    const run = (avoidMonsters: boolean): { x: number; y: number }[] | null => {
      const startKey = `${sx},${sy}`;
      const prev = new Map<string, string | null>();
      prev.set(startKey, null);
      const queue: { x: number; y: number }[] = [{ x: sx, y: sy }];
      let head = 0;
      while (head < queue.length) {
        const cur = queue[head++];
        if (cur.x === tx && cur.y === ty) {
          const out: { x: number; y: number }[] = [];
          let k: string | null = `${tx},${ty}`;
          while (k) {
            const [px, py] = k.split(',').map(Number);
            out.push({ x: px, y: py });
            const parent = prev.get(k);
            k = parent === undefined ? null : parent;
          }
          out.reverse();
          return out.slice(1);
        }
        for (const d of PATH_DIRS) {
          const nx = cur.x + d.dx;
          const ny = cur.y + d.dy;
          const nk = `${nx},${ny}`;
          if (prev.has(nk)) continue;
          if (blocked(nx, ny)) continue;
          if (avoidMonsters && nearMonster(nx, ny) && !(nx === tx && ny === ty)) continue;
          prev.set(nk, `${cur.x},${cur.y}`);
          queue.push({ x: nx, y: ny });
        }
      }
      return null;
    };
    return run(true) ?? run(false);
  }

  /** Walk the local player to a tile with normal client steps (for tests and screenshots). */
  async debugWalkTo(x: number, y: number): Promise<boolean> {
    if (this.phase !== 'active' || this.result) return false;
    const first = this.actors.get(this.myKey);
    if (!first) return false;
    const path = this.findPath(first.tileX, first.tileY, x, y);
    if (!path) return false;
    for (const step of path) {
      for (let i = 0; i < 120; i++) {
        const a = this.actors.get(this.myKey);
        if (!a || this.phase !== 'active' || this.result || this.statePhase !== 'active') return false;
        if (!a.anim && performance.now() - a.lastStepAt >= DELVE_STEP_MS) break;
        await sleep(15);
      }
      const a = this.actors.get(this.myKey);
      if (!a) return false;
      const dx = step.x - a.tileX;
      const dy = step.y - a.tileY;
      let dir: Dir | null = null;
      if (dx === 1 && dy === 0) dir = 'right';
      else if (dx === -1 && dy === 0) dir = 'left';
      else if (dx === 0 && dy === 1) dir = 'down';
      else if (dx === 0 && dy === -1) dir = 'up';
      if (!dir) return false;
      if (!this.attemptStep(dir, performance.now())) return false;
      await sleep(DELVE_STEP_MS + 30);
      const b = this.actors.get(this.myKey);
      if (!b) return this.result !== null && step.x === x && step.y === y;
      if (b.tileX !== step.x || b.tileY !== step.y) return false;
      if (this.result) return step.x === x && step.y === y;
    }
    const end = this.actors.get(this.myKey);
    return !!end && end.tileX === x && end.tileY === y;
  }
}
