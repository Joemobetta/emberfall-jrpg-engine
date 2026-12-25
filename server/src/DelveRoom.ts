/**
 * DelveRoom — one room is one live delve instance.
 *
 * The server owns the run: seed, theme, size, timer, generated map, loot rolls,
 * monster spawns, movement validation and who extracted. Clients only send
 * `move` (a direction), `open` (a spot id) and `extract`; they never send a position,
 * a loot roll or a timer value.
 */
import { randomBytes } from 'node:crypto';
import { Room, type Client } from 'colyseus';
import { DIR_VECTORS, type Dir } from '../../src/engine/types.ts';
import { hashSeed, makeRng } from '../../src/engine/rng.ts';
import {
  checkMoveRate,
  delveMetaFromSeed,
  generateDelveMap,
  isDelveSize,
  isDelveWalkable,
  trimMoveHistory,
  type DelveCreateOptions,
  type DelveGeneratedMap,
  type DelveHurtMessage,
  type DelveJoinOptions,
  type DelveLootMessage,
  type DelveNoticeMessage,
  type DelveRejectedMessage,
  type DelveResult,
  type DelveResultMessage,
  type DelveWelcomeMessage,
  type GearSummary,
  type LootEntry,
  DELVE_MAX_PLAYERS,
  DELVE_RECONNECT_SECONDS,
  DELVE_ROOM_NAME,
  LOOT_SPOT_RANGE,
  MONSTER_BASE_DAMAGE,
  MONSTER_LEVEL_DAMAGE,
  MOVE_RATE,
  PLAYER_MAX_HP,
  PLAYER_SPRITES,
} from '../../shared/delve.ts';
import { DelveState, LootSpotState, MonsterState, PlayerState } from './state.ts';
import { lootCount, rollLoot } from './loot.ts';
import { delveSpawnEnemies, loadDelveContent, withLootNames, type DelveContent } from './data.ts';
import { addProfileLoot, getProfileItems } from './profiles.ts';

interface InternalPlayer {
  sessionId: string;
  guestId: string;
  name: string;
  sprite: string;
  x: number;
  y: number;
  dir: Dir;
  hp: number;
  weapon: string;
  armor: string;
  accessory: string;
  gear: string;
  recentMoves: number[];
  runLoot: LootEntry[];
  resolved: boolean;
  connected: boolean;
  result?: DelveResult;
}

function shuffle<T>(rng: () => number, items: T[]): T[] {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function sanitizeSeed(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const seed = value.trim();
  return /^[a-zA-Z0-9_-]{1,32}$/.test(seed) ? seed : null;
}

function sanitizeGuestId(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const id = value.trim();
  return /^[a-zA-Z0-9_-]{3,40}$/.test(id) ? id : null;
}

function sanitizeName(value: unknown, guestId: string): string {
  const raw = typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\s+/g, ' ').trim() : '';
  const clean = raw.slice(0, 20);
  return clean || `Wanderer-${guestId.slice(-4)}`;
}

export class DelveRoom extends Room<{ state: DelveState }> {
  private content: DelveContent = loadDelveContent();
  private generated!: DelveGeneratedMap;
  private lootRng: () => number = makeRng(1);
  private players = new Map<string, InternalPlayer>();
  private pendingReconnects = 0;
  private ended = false;
  private disposing = false;

  // -------------------------------------------------------------------------
  // Room lifecycle
  // -------------------------------------------------------------------------
  onCreate(options: DelveCreateOptions = {}): void {
    const seed = sanitizeSeed(options?.seed) ?? randomBytes(4).toString('hex');
    const sizeOverride = isDelveSize(options?.size) ? options.size : undefined;
    const meta = delveMetaFromSeed(seed, sizeOverride);
    const timerOverride =
      typeof options?.timerSeconds === 'number' && Number.isFinite(options.timerSeconds)
        ? Math.max(5, Math.min(3600, Math.floor(options.timerSeconds)))
        : null;
    const timerSeconds = timerOverride ?? meta.timerSeconds;

    this.generated = generateDelveMap(seed, meta.size);
    this.lootRng = makeRng(hashSeed(`loot:${seed}`));
    this.maxClients = DELVE_MAX_PLAYERS;
    // We dispose the room ourselves when the last player (and any pending reconnect) is gone.
    this.autoDispose = false;

    const state = new DelveState();
    this.state = state;
    const now = Date.now();
    state.seed = seed;
    state.size = meta.size;
    state.place = meta.place;
    state.era = meta.era;
    state.theme = meta.theme;
    state.width = meta.width;
    state.height = meta.height;
    state.durationMs = timerSeconds * 1000;
    state.remainingMs = timerSeconds * 1000;
    state.endsAt = now + timerSeconds * 1000;
    state.phase = 'active';
    state.exitX = this.generated.exit.x;
    state.exitY = this.generated.exit.y;

    for (const spot of this.generated.lootSpots) {
      const spotState = new LootSpotState();
      spotState.id = spot.id;
      spotState.x = spot.x;
      spotState.y = spot.y;
      spotState.opened = false;
      spotState.openedBy = '';
      state.spots.set(spot.id, spotState);
    }

    // Monster spawns get a monster key from the existing enemy list (data/enemies.json).
    const enemies = shuffle(makeRng(hashSeed(`monsters:${seed}`)), delveSpawnEnemies(this.content));
    this.generated.monsterSpawns.forEach((spawn, i) => {
      const enemy = enemies[i % enemies.length];
      const monster = new MonsterState();
      monster.id = spawn.id;
      monster.enemy = enemy.id;
      monster.name = enemy.name;
      monster.level = enemy.level;
      monster.x = spawn.x;
      monster.y = spawn.y;
      monster.damage = MONSTER_BASE_DAMAGE + enemy.level * MONSTER_LEVEL_DAMAGE;
      state.monsters.set(spawn.id, monster);
    });

    this.onMessage('move', (client, message) => this.handleMove(client, message));
    this.onMessage('open', (client, message) => this.handleOpen(client, message));
    this.onMessage('extract', (client) => this.handleExtractRequest(client));

    // Server-owned run timer: a quarter-second tick keeps remainingMs smooth and ends the run at 0.
    this.clock.setInterval(() => this.tickTimer(), 250);

    console.log(`[delve] room ${this.roomId} created: ${meta.theme} (${meta.size}, seed ${seed}, ${timerSeconds}s, ${this.generated.lootSpots.length} chests, ${this.generated.monsterSpawns.length} monsters)`);
  }

  async onDispose(): Promise<void> {
    this.disposing = true;
    this.players.clear();
  }

  private tickTimer(): void {
    if (this.ended) return;
    const remaining = Math.max(0, this.state.endsAt - Date.now());
    if (this.state.remainingMs !== remaining) this.state.remainingMs = remaining;
    if (remaining <= 0) void this.endRun('timeout');
  }

  // -------------------------------------------------------------------------
  // Join / leave / reconnect
  // -------------------------------------------------------------------------
  onJoin(client: Client, options?: Partial<DelveJoinOptions>): void {
    if (this.ended || this.state.phase !== 'active') throw new Error('DELVE_ENDED');
    const guestId = sanitizeGuestId(options?.guestId);
    if (!guestId) throw new Error('GUEST_ID_REQUIRED');
    const name = sanitizeName(options?.name, guestId);
    for (const other of this.players.values()) {
      if (other.guestId === guestId) throw new Error('ALREADY_IN_DELVE');
    }
    const sprite = typeof options?.sprite === 'string' && PLAYER_SPRITES.includes(options.sprite) ? options.sprite : 'rin';
    const gear = this.resolveGear(options?.gear);
    const tile = this.findSpawnTile();

    const player: InternalPlayer = {
      sessionId: client.sessionId,
      guestId,
      name,
      sprite,
      x: tile.x,
      y: tile.y,
      dir: 'down',
      hp: PLAYER_MAX_HP,
      ...gear,
      recentMoves: [],
      runLoot: [],
      resolved: false,
      connected: true,
    };
    this.players.set(client.sessionId, player);

    const ps = new PlayerState();
    ps.guestId = guestId;
    ps.name = name;
    ps.sprite = sprite;
    ps.x = tile.x;
    ps.y = tile.y;
    ps.dir = 'down';
    ps.step = 0;
    ps.hp = PLAYER_MAX_HP;
    ps.maxHp = PLAYER_MAX_HP;
    ps.weapon = gear.weapon;
    ps.armor = gear.armor;
    ps.accessory = gear.accessory;
    ps.gear = gear.gear;
    ps.connected = true;
    ps.extracted = false;
    ps.dead = false;
    ps.resolved = false;
    ps.lootCount = 0;
    this.state.players.set(client.sessionId, ps);

    this.sendWelcome(client, player);
    this.broadcast('notice', { text: `${name} entered the delve.` } satisfies DelveNoticeMessage, { except: client });
  }

  /** Drop (network loss): hold the player's seat for a reconnect, then remove them. */
  async onDrop(client: Client): Promise<void> {
    const player = this.players.get(client.sessionId);
    if (!player) {
      this.maybeDispose();
      return;
    }
    player.connected = false;
    const ps = this.state.players.get(client.sessionId);
    if (ps) ps.connected = false;
    this.pendingReconnects += 1;
    try {
      await this.allowReconnection(client, DELVE_RECONNECT_SECONDS);
      // Reconnected before the grace period ended: keep the run and the loot.
      player.connected = true;
      const ps2 = this.state.players.get(client.sessionId);
      if (ps2) ps2.connected = true;
    } catch {
      this.finalizeLeave(client.sessionId);
    } finally {
      this.pendingReconnects = Math.max(0, this.pendingReconnects - 1);
      this.maybeDispose();
    }
  }

  /** Successful reconnect (SDK auto-reconnects with its token inside the grace period). */
  onReconnect(client: Client): void {
    const player = this.players.get(client.sessionId);
    if (!player) return;
    player.connected = true;
    const ps = this.state.players.get(client.sessionId);
    if (ps) ps.connected = true;
    this.sendWelcome(client, player);
    if (player.result) client.send('result', { ...player.result, guestId: player.guestId } satisfies DelveResultMessage);
  }

  /** Consented leave, and also called by Colyseus after a drop that did not reconnect. */
  async onLeave(client: Client): Promise<void> {
    if (this.players.has(client.sessionId)) this.finalizeLeave(client.sessionId);
    this.maybeDispose();
  }

  private finalizeLeave(sessionId: string): void {
    const player = this.players.get(sessionId);
    if (!player) return;
    this.players.delete(sessionId);
    this.state.players.delete(sessionId);
    // An unresolved player who leaves drops the run loot (nothing is added to the profile).
    if (this.players.size > 0) {
      this.broadcast('notice', { text: `${player.name} left the delve.` } satisfies DelveNoticeMessage);
    }
    if (this.players.size > 0 && !this.ended) {
      const allResolved = Array.from(this.players.values()).every((p) => p.resolved);
      if (allResolved) void this.endRun('all-resolved');
    }
  }

  private maybeDispose(): void {
    if (this.disposing) return;
    if (this.players.size === 0 && this.pendingReconnects === 0) {
      this.disposing = true;
      void this.disconnect().catch(() => undefined);
    }
  }

  // -------------------------------------------------------------------------
  // Helpers
  // -------------------------------------------------------------------------
  private sendWelcome(client: Client, player: InternalPlayer): void {
    const welcome: DelveWelcomeMessage = {
      guestId: player.guestId,
      roomId: this.roomId,
      seed: this.state.seed,
      size: this.state.size as DelveWelcomeMessage['size'],
      theme: this.state.theme,
      loot: withLootNames(player.runLoot, this.content),
      profileItems: getProfileItems(player.guestId),
      result: player.result,
    };
    client.send('welcome', welcome);
  }

  private resolveGear(input: Partial<GearSummary> | undefined): Pick<GearSummary, 'weapon' | 'armor' | 'accessory' | 'gear'> {
    const pick = (slot: 'weapon' | 'armor' | 'accessory'): string => {
      const raw = input?.[slot];
      return typeof raw === 'string' && this.content.gearBySlot[slot].has(raw) ? raw : '';
    };
    const weapon = pick('weapon');
    const armor = pick('armor');
    const accessory = pick('accessory');
    const parts = [weapon, armor, accessory].filter(Boolean).map((id) => this.content.names[id] || id);
    return { weapon, armor, accessory, gear: parts.length ? parts.join(' · ') : 'No gear' };
  }

  private tileOccupiedByPlayer(x: number, y: number): boolean {
    for (const p of this.players.values()) if (p.x === x && p.y === y) return true;
    return false;
  }

  private findSpawnTile(): { x: number; y: number } {
    for (const slot of this.generated.spawnSlots) {
      if (this.canStandOn(slot.x, slot.y) && !this.tileOccupiedByPlayer(slot.x, slot.y)) return slot;
    }
    // Fallback: nearest free walkable tile around the spawn room.
    const spawn = this.generated.spawn;
    for (let r = 1; r < 8; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = spawn.x + dx;
          const y = spawn.y + dy;
          if (this.canStandOn(x, y) && !this.tileOccupiedByPlayer(x, y)) return { x, y };
        }
      }
    }
    return { x: spawn.x, y: spawn.y };
  }

  /** Can a player stand on this tile? Walls, water, chests, monster tiles and the map edge are blocked. */
  private canStandOn(x: number, y: number): boolean {
    if (!isDelveWalkable(this.generated.map, x, y)) return false;
    for (const spot of this.generated.lootSpots) if (spot.x === x && spot.y === y) return false;
    for (const monster of this.generated.monsterSpawns) if (monster.x === x && monster.y === y) return false;
    return true;
  }

  // -------------------------------------------------------------------------
  // Client messages
  // -------------------------------------------------------------------------
  private handleMove(client: Client, message: unknown): void {
    const player = this.players.get(client.sessionId);
    if (!player || player.resolved || this.ended || this.state.phase !== 'active') return;
    const dir = (message as { dir?: unknown } | null)?.dir;
    if (dir !== 'up' && dir !== 'down' && dir !== 'left' && dir !== 'right') {
      this.rejectMove(client, player, 'bad-dir');
      return;
    }
    const now = Date.now();
    const rate = checkMoveRate(player.recentMoves, now, MOVE_RATE);
    if (!rate.ok) {
      this.rejectMove(client, player, `rate-${rate.reason}`);
      return;
    }

    // The client never sends coordinates: the next tile is always one orthogonal step from here.
    const vector = DIR_VECTORS[dir];
    player.dir = dir;
    const ps = this.state.players.get(player.sessionId);
    if (ps) ps.dir = dir;
    const nx = player.x + vector.dx;
    const ny = player.y + vector.dy;
    if (!this.canStandOn(nx, ny)) {
      this.rejectMove(client, player, 'blocked');
      return;
    }

    player.recentMoves = [...trimMoveHistory(player.recentMoves, now, MOVE_RATE), now];
    player.x = nx;
    player.y = ny;
    if (ps) {
      ps.x = nx;
      ps.y = ny;
      ps.dir = dir;
      ps.step = (ps.step || 0) + 1;
    }

    if (nx === this.generated.exit.x && ny === this.generated.exit.y) {
      this.resolvePlayer(player, 'extracted');
      return;
    }

    const hit = this.monsterNextTo(nx, ny);
    if (hit) {
      player.hp = Math.max(0, player.hp - hit.damage);
      if (ps) ps.hp = player.hp;
      client.send('hurt', { damage: hit.damage, hp: player.hp, enemy: hit.id, name: hit.name } satisfies DelveHurtMessage);
      if (player.hp <= 0) {
        this.resolvePlayer(player, 'death', `fell to ${hit.name}`);
      }
    }
  }

  private handleOpen(client: Client, message: unknown): void {
    const player = this.players.get(client.sessionId);
    if (!player || player.resolved || this.ended || this.state.phase !== 'active') return;
    const spotId = typeof (message as { spotId?: unknown } | null)?.spotId === 'string' ? (message as { spotId: string }).spotId : '';
    const spot = this.state.spots.get(spotId);
    if (!spot) {
      client.send('notice', { text: 'That chest is not here.' } satisfies DelveNoticeMessage);
      return;
    }
    if (spot.opened) {
      client.send('notice', { text: 'That chest is already empty.' } satisfies DelveNoticeMessage);
      return;
    }
    if (Math.abs(spot.x - player.x) + Math.abs(spot.y - player.y) > LOOT_SPOT_RANGE) {
      client.send('notice', { text: 'Move next to the chest first.' } satisfies DelveNoticeMessage);
      return;
    }

    // Roll once, on the server, and lock the spot for the rest of the run.
    const rolled = withLootNames(rollLoot(this.lootRng, this.content.lootPool), this.content);
    spot.opened = true;
    spot.openedBy = player.name;
    for (const entry of rolled) {
      const existing = player.runLoot.find((e) => e.kind === entry.kind && e.id === entry.id);
      if (existing) existing.count += entry.count;
      else player.runLoot.push({ ...entry });
    }
    const ps = this.state.players.get(player.sessionId);
    if (ps) ps.lootCount = lootCount(player.runLoot);

    client.send('loot', { spotId, items: rolled, loot: withLootNames(player.runLoot, this.content) } satisfies DelveLootMessage);
    this.broadcast('notice', { text: `${player.name} opened a chest.` } satisfies DelveNoticeMessage);
  }

  private handleExtractRequest(client: Client): void {
    const player = this.players.get(client.sessionId);
    if (!player || player.resolved || this.ended || this.state.phase !== 'active') return;
    if (player.x === this.generated.exit.x && player.y === this.generated.exit.y) {
      this.resolvePlayer(player, 'extracted');
    } else {
      client.send('notice', { text: 'Stand on the exit portal to extract.' } satisfies DelveNoticeMessage);
    }
  }

  // -------------------------------------------------------------------------
  // Resolution, timer end, cleanup
  // -------------------------------------------------------------------------
  private monsterNextTo(x: number, y: number): { id: string; name: string; damage: number } | null {
    let hit: { id: string; name: string; damage: number } | null = null;
    this.state.monsters.forEach((monster) => {
      if (Math.abs(monster.x - x) + Math.abs(monster.y - y) === 1) {
        if (!hit || monster.damage > hit.damage) hit = { id: monster.id, name: monster.name, damage: monster.damage };
      }
    });
    return hit;
  }

  private rejectMove(client: Client, player: InternalPlayer, reason: string): void {
    client.send('moveRejected', { reason, x: player.x, y: player.y, dir: player.dir } satisfies DelveRejectedMessage);
  }

  private resolvePlayer(player: InternalPlayer, outcome: 'extracted' | 'death' | 'timeout', detail?: string, announce = true): void {
    if (player.resolved) return;
    player.resolved = true;
    const runLoot = withLootNames(player.runLoot, this.content);
    const kept = outcome === 'extracted' ? runLoot : [];
    const lost = outcome === 'extracted' ? [] : runLoot;
    // Extracted loot goes into the player's items (guest profile); death/timeout drops it.
    const profileItems = outcome === 'extracted' ? addProfileLoot(player.guestId, kept) : getProfileItems(player.guestId);
    const result: DelveResult = { outcome, kept, lost, profileItems };
    if (detail) result.message = detail;
    player.result = result;

    const ps = this.state.players.get(player.sessionId);
    if (ps) {
      ps.resolved = true;
      ps.extracted = outcome === 'extracted';
      ps.dead = outcome === 'death';
      if (outcome === 'death') ps.hp = 0;
    }

    const client = this.clients.find((c) => c.sessionId === player.sessionId);
    if (client) {
      client.send('result', { ...result, guestId: player.guestId } satisfies DelveResultMessage);
      // Also keep the latest result available if the client reconnects later.
      this.sendWelcome(client, player);
    }
    if (announce) {
      const count = lootCount(kept);
      if (outcome === 'extracted') {
        this.broadcast('notice', { text: `${player.name} escaped with ${count} item${count === 1 ? '' : 's'}!` } satisfies DelveNoticeMessage);
      } else if (outcome === 'death') {
        this.broadcast('notice', { text: `${player.name} was lost in the delve.` } satisfies DelveNoticeMessage);
      }
    }
    this.checkAllResolved();
  }

  private checkAllResolved(): void {
    if (this.ended) return;
    if (this.players.size > 0 && Array.from(this.players.values()).every((p) => p.resolved)) {
      void this.endRun('all-resolved');
    }
  }

  private async endRun(reason: 'timeout' | 'all-resolved'): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    this.state.phase = 'ended';
    if (reason === 'timeout') {
      this.state.remainingMs = 0;
      // Everyone still in the run drops their loot when the timer runs out.
      for (const player of this.players.values()) {
        if (!player.resolved) this.resolvePlayer(player, 'timeout', 'The delve collapsed before you escaped.', false);
      }
      this.broadcast('notice', { text: 'The delve collapses. Time is up.' } satisfies DelveNoticeMessage);
    }
    try {
      await this.lock();
    } catch {
      /* room may already be disposing */
    }
  }
}

export { DELVE_ROOM_NAME };
