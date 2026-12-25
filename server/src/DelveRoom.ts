/**
 * DelveRoom — one room is one live delve instance.
 *
 * The server owns the run: seed, theme, size, timer, generated map, loot rolls,
 * monster spawns, movement validation, player fights (challenges, turn settling, loot bags)
 * and who extracted. Clients only send inputs (`move`, `open`, `extract`, `challenge`,
 * `challengeRespond`, `duelAction`); they never send a position, a loot roll, a timer value,
 * a damage number or a fight result.
 */
import { randomBytes } from 'node:crypto';
import { getServerCombatInfo } from './combat-runtime.ts';
import { Room, type Client } from 'colyseus';
import { DIR_VECTORS, type Dir } from '../../src/engine/types.ts';
import { hashSeed, makeRng } from '../../src/engine/rng.ts';
import {
  settleDuelRound,
  validateDuelAction,
  type DuelAction,
  type DuelEvent,
  type DuelFighter,
  type DuelState as EngineDuelState,
} from '../../src/engine/duel.ts';
import {
  checkMoveRate,
  delveMetaFromSeed,
  generateDelveMap,
  isDelveSize,
  isDelveWalkable,
  trimMoveHistory,
  type DelveChallengePromptMessage,
  type DelveChallengeResolvedMessage,
  type DelveCreateOptions,
  type DelveDuelErrorMessage,
  type DelveDuelStartMessage,
  type DelveDuelUpdateMessage,
  type DelveGeneratedMap,
  type DelveHurtMessage,
  type DelveJoinOptions,
  type DelveLootMessage,
  type DelveNoticeMessage,
  type DelveRejectedMessage,
  type DelveResult,
  type DelveResultMessage,
  type DelveWelcomeMessage,
  type DuelFighterView,
  type GearSummary,
  type LootEntry,
  DELVE_MAX_PLAYERS,
  DELVE_ROOM_NAME,
  DUEL_CHALLENGE_SECONDS,
  DUEL_DISCONNECT_SECONDS,
  DUEL_FLEE_IMMUNITY_MS,
  LOOT_SPOT_RANGE,
  MONSTER_BASE_DAMAGE,
  MONSTER_LEVEL_DAMAGE,
  MOVE_RATE,
  PLAYER_SPRITES,
} from '../../shared/delve.ts';
import {
  DelveState,
  DuelState as DuelSchemaState,
  LootBagState as LootBagSchemaState,
  LootSpotState,
  MonsterState,
  PlayerState,
} from './state.ts';
import { lootCount, rollLoot } from './loot.ts';
import { delveSpawnEnemies, loadDelveContent, withLootNames, type DelveContent } from './data.ts';
import { buildLeader, loadDuelDb, type LeaderKit } from './combat.ts';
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
  maxHp: number;
  pp: number;
  maxPp: number;
  weapon: string;
  armor: string;
  accessory: string;
  gear: string;
  /** Leader stats/abilities from data/*.json (server computed). */
  kit: LeaderKit;
  /** Battle consumables this delver can use in duels (id -> count). */
  pack: Record<string, number>;
  recentMoves: number[];
  runLoot: LootEntry[];
  resolved: boolean;
  connected: boolean;
  result?: DelveResult;
  /** Duel id while a challenge is pending or a fight is active. */
  duelId: string;
  /** No challenges allowed to start or target this player before this time (after a flee). */
  noChallengeUntil: number;
}

interface InternalDuel {
  id: string;
  phase: 'pending' | 'active';
  challenger: string;
  target: string;
  challengerName: string;
  targetName: string;
  expiresAt: number;
  round: number;
  engine?: EngineDuelState;
  rng?: () => number;
  actions: Record<string, DuelAction | undefined>;
  /** Session ids that still have to choose an action for the current round. */
  missing: Set<string>;
  resolving: boolean;
  /** Active duel: a fighter dropped and the fight waits this long before a forfeit. */
  disconnect?: { key: string; at: number };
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

function cloneFighter(f: DuelFighter): DuelFighterView {
  return {
    ...f,
    abilities: [...f.abilities],
    items: { ...f.items },
    buffs: JSON.parse(JSON.stringify(f.buffs || {})) as DuelFighterView['buffs'],
  };
}

export class DelveRoom extends Room<{ state: DelveState }> {
  private content: DelveContent = loadDelveContent();
  private generated!: DelveGeneratedMap;
  private lootRng: () => number = makeRng(1);
  private players = new Map<string, InternalPlayer>();
  private pendingReconnects = 0;
  private ended = false;
  private disposing = false;

  // Player fights
  private duels = new Map<string, InternalDuel>();
  private bagContents = new Map<string, LootEntry[]>();
  private duelSeq = 0;
  private bagSeq = 0;
  private challengeMs = DUEL_CHALLENGE_SECONDS * 1000;
  private disconnectMs = DUEL_DISCONNECT_SECONDS * 1000;
  private reconnectSeconds = 20;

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
    if (typeof options?.challengeSeconds === 'number' && Number.isFinite(options.challengeSeconds)) {
      this.challengeMs = Math.max(500, Math.min(60000, Math.round(options.challengeSeconds * 1000)));
    }
    if (typeof options?.duelDisconnectSeconds === 'number' && Number.isFinite(options.duelDisconnectSeconds)) {
      this.disconnectMs = Math.max(300, Math.min(30000, Math.round(options.duelDisconnectSeconds * 1000)));
    }
    if (typeof options?.reconnectSeconds === 'number' && Number.isFinite(options.reconnectSeconds)) {
      this.reconnectSeconds = Math.max(1, Math.min(60, Math.round(options.reconnectSeconds)));
    }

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
    this.onMessage('challenge', (client, message) => this.handleChallenge(client, message));
    this.onMessage('challengeRespond', (client, message) => this.handleChallengeRespond(client, message));
    this.onMessage('duelAction', (client, message) => this.handleDuelAction(client, message));

    // Server-owned run timer: a quarter-second tick keeps remainingMs smooth, ends the run at 0
    // and expires unanswered challenges / disconnect waits.
    this.clock.setInterval(() => this.tickTimer(), 250);

    console.log(`[delve] room ${this.roomId} created: ${meta.theme} (${meta.size}, seed ${seed}, ${timerSeconds}s, ${this.generated.lootSpots.length} chests, ${this.generated.monsterSpawns.length} monsters)`);
  }

  async onDispose(): Promise<void> {
    this.disposing = true;
    this.duels.clear();
    this.bagContents.clear();
    this.players.clear();
  }

  private tickTimer(): void {
    if (this.ended) return;
    this.tickDuels();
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
    // Leader stats come from the same data/*.json the single-player game uses.
    const built = buildLeader(options?.leader, sprite, gear, options?.items);
    const kit = built.kit;

    const player: InternalPlayer = {
      sessionId: client.sessionId,
      guestId,
      name,
      sprite,
      x: tile.x,
      y: tile.y,
      dir: 'down',
      hp: kit.stats.maxHp,
      maxHp: kit.stats.maxHp,
      pp: kit.stats.maxPp,
      maxPp: kit.stats.maxPp,
      ...gear,
      kit,
      pack: built.pack,
      recentMoves: [],
      runLoot: [],
      resolved: false,
      connected: true,
      duelId: '',
      noChallengeUntil: 0,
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
    ps.hp = player.hp;
    ps.maxHp = player.maxHp;
    ps.pp = player.pp;
    ps.maxPp = player.maxPp;
    ps.weapon = gear.weapon;
    ps.armor = gear.armor;
    ps.accessory = gear.accessory;
    ps.gear = gear.gear;
    ps.connected = true;
    ps.extracted = false;
    ps.dead = false;
    ps.resolved = false;
    ps.lootCount = 0;
    ps.inFight = false;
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

    // A dropped player cancels a pending challenge; an active duel waits a short moment.
    if (player.duelId) {
      const duel = this.duels.get(player.duelId);
      if (duel?.phase === 'pending') this.clearPendingDuel(duel, 'cancelled');
      else if (duel?.phase === 'active') this.suspendDuelForDrop(duel, player.sessionId);
    }

    this.pendingReconnects += 1;
    try {
      await this.allowReconnection(client, this.reconnectSeconds);
      // Reconnected before the grace period ended: keep the run and the loot.
      player.connected = true;
      const ps2 = this.state.players.get(client.sessionId);
      if (ps2) ps2.connected = true;
      if (player.duelId) {
        const duel = this.duels.get(player.duelId);
        if (duel?.disconnect?.key === player.sessionId) {
          duel.disconnect = undefined;
          this.broadcast('notice', { text: `${player.name} reconnected. The duel resumes.` } satisfies DelveNoticeMessage);
        }
      }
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
    if (player.duelId) {
      const duel = this.duels.get(player.duelId);
      if (duel?.phase === 'active' && duel.engine) {
        if (duel.disconnect?.key === player.sessionId) duel.disconnect = undefined;
        client.send('duelStart', this.duelStartMessage(duel) satisfies DelveDuelStartMessage);
      } else if (duel?.phase === 'pending' && duel.target === player.sessionId) {
        client.send('challengePrompt', {
          duelId: duel.id,
          fromKey: duel.challenger,
          fromGuestId: this.players.get(duel.challenger)?.guestId || '',
          fromName: duel.challengerName,
          targetKey: player.sessionId,
          expiresInMs: Math.max(0, duel.expiresAt - Date.now()),
        } satisfies DelveChallengePromptMessage);
      }
    }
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
    // Leaving during a fight forfeits it: the other player wins and the drop rule still applies.
    if (player.duelId) {
      const duel = this.duels.get(player.duelId);
      if (duel?.phase === 'pending') {
        this.clearPendingDuel(duel, 'cancelled');
      } else if (duel?.phase === 'active') {
        const otherKey = duel.challenger === sessionId ? duel.target : duel.challenger;
        this.forfeitDuel(duel, otherKey, sessionId, 'left');
      }
    }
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
      combat: (() => {
        const c = getServerCombatInfo();
        return { id: c.id, name: c.name, version: c.version, fallback: c.fallback, notice: c.notice };
      })(),
    };
    client.send('welcome', welcome);
  }

  private clientOf(sessionId: string): Client | undefined {
    return this.clients.find((c) => c.sessionId === sessionId);
  }

  private sendToClient(key: string, type: string, message: unknown): void {
    this.clientOf(key)?.send(type, message);
  }

  private notice(key: string, text: string): void {
    this.sendToClient(key, 'notice', { text } satisfies DelveNoticeMessage);
  }

  private syncVitals(player: InternalPlayer): void {
    const ps = this.state.players.get(player.sessionId);
    if (!ps) return;
    ps.hp = player.hp;
    ps.pp = player.pp;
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

  private bagAt(x: number, y: number): boolean {
    let found = false;
    this.state.bags.forEach((bag) => {
      if (bag.x === x && bag.y === y) found = true;
    });
    return found;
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

  /** Can a player stand on this tile? Walls, water, chests, loot bags, monster tiles and the map edge are blocked. */
  private canStandOn(x: number, y: number): boolean {
    if (!isDelveWalkable(this.generated.map, x, y)) return false;
    for (const spot of this.generated.lootSpots) if (spot.x === x && spot.y === y) return false;
    for (const monster of this.generated.monsterSpawns) if (monster.x === x && monster.y === y) return false;
    if (this.bagAt(x, y)) return false;
    return true;
  }

  // -------------------------------------------------------------------------
  // Client messages
  // -------------------------------------------------------------------------
  private handleMove(client: Client, message: unknown): void {
    const player = this.players.get(client.sessionId);
    if (!player || player.resolved || this.ended || this.state.phase !== 'active') return;
    if (player.duelId) {
      // Locked in a challenge or a fight: no map movement until it ends.
      this.rejectMove(client, player, 'in-fight');
      return;
    }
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
    if (player.duelId) {
      this.notice(client.sessionId, 'You are locked in a duel. Finish it first.');
      return;
    }
    const msg = (message || {}) as { spotId?: unknown; bagId?: unknown };
    const bagId = typeof msg.bagId === 'string' ? msg.bagId : '';
    if (bagId) {
      this.openBag(client, player, bagId);
      return;
    }
    const spotId = typeof msg.spotId === 'string' ? msg.spotId : '';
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
    this.addRunLoot(player, rolled);
    const ps = this.state.players.get(player.sessionId);
    if (ps) ps.lootCount = lootCount(player.runLoot);

    client.send('loot', { spotId, items: rolled, loot: withLootNames(player.runLoot, this.content) } satisfies DelveLootMessage);
    this.broadcast('notice', { text: `${player.name} opened a chest.` } satisfies DelveNoticeMessage);
  }

  /** Open a defeated delver's loot bag: fixed contents, set by the server when the bag dropped. */
  private openBag(client: Client, player: InternalPlayer, bagId: string): void {
    const bag = this.state.bags.get(bagId);
    if (!bag) {
      client.send('notice', { text: 'That loot bag is not here.' } satisfies DelveNoticeMessage);
      return;
    }
    if (bag.opened) {
      client.send('notice', { text: 'That loot bag is already empty.' } satisfies DelveNoticeMessage);
      return;
    }
    if (Math.abs(bag.x - player.x) + Math.abs(bag.y - player.y) > 1) {
      client.send('notice', { text: 'Move next to the loot bag first.' } satisfies DelveNoticeMessage);
      return;
    }
    const contents = (this.bagContents.get(bagId) || []).map((e) => ({ ...e }));
    bag.opened = true;
    bag.openedBy = player.name;
    this.addRunLoot(player, contents);
    const ps = this.state.players.get(player.sessionId);
    if (ps) ps.lootCount = lootCount(player.runLoot);
    client.send('loot', {
      spotId: bagId,
      bagId,
      items: contents,
      loot: withLootNames(player.runLoot, this.content),
    } satisfies DelveLootMessage);
    this.broadcast('notice', { text: `${player.name} opened ${bag.ownerName}'s loot bag.` } satisfies DelveNoticeMessage);
  }

  private addRunLoot(player: InternalPlayer, entries: LootEntry[]): void {
    for (const entry of entries) {
      const existing = player.runLoot.find((e) => e.kind === entry.kind && e.id === entry.id);
      if (existing) existing.count += entry.count;
      else player.runLoot.push({ ...entry });
    }
  }

  private handleExtractRequest(client: Client): void {
    const player = this.players.get(client.sessionId);
    if (!player || player.resolved || this.ended || this.state.phase !== 'active') return;
    if (player.duelId) {
      this.notice(client.sessionId, 'You are locked in a duel. Finish it first.');
      return;
    }
    if (player.x === this.generated.exit.x && player.y === this.generated.exit.y) {
      this.resolvePlayer(player, 'extracted');
    } else {
      client.send('notice', { text: 'Stand on the exit portal to extract.' } satisfies DelveNoticeMessage);
    }
  }

  // -------------------------------------------------------------------------
  // Player fights: challenge, accept/decline, turn settle, loot bags
  // -------------------------------------------------------------------------
  private handleChallenge(client: Client, message: unknown): void {
    const player = this.players.get(client.sessionId);
    if (!player || player.resolved || this.ended || this.state.phase !== 'active') return;
    const targetKey = typeof (message as { target?: unknown } | null)?.target === 'string' ? (message as { target: string }).target : '';
    const target = this.players.get(targetKey);
    if (!target || target.sessionId === player.sessionId) {
      this.notice(player.sessionId, 'That delver is not in this delve.');
      return;
    }
    if (player.duelId) {
      this.notice(player.sessionId, 'You are already in a duel or a challenge.');
      return;
    }
    if (target.resolved) {
      this.notice(player.sessionId, `${target.name} is out of the run.`);
      return;
    }
    if (target.duelId) {
      this.notice(player.sessionId, `${target.name} is already in a duel or a challenge.`);
      return;
    }
    const now = Date.now();
    if (now < player.noChallengeUntil || now < target.noChallengeUntil) {
      const waitMs = Math.max(player.noChallengeUntil, target.noChallengeUntil) - now;
      this.notice(player.sessionId, `No challenges for ${Math.ceil(waitMs / 1000)} more second${Math.ceil(waitMs / 1000) === 1 ? '' : 's'} after a flee.`);
      return;
    }

    const id = `duel_${++this.duelSeq}`;
    const duel: InternalDuel = {
      id,
      phase: 'pending',
      challenger: player.sessionId,
      target: target.sessionId,
      challengerName: player.name,
      targetName: target.name,
      expiresAt: now + this.challengeMs,
      round: 0,
      actions: {},
      missing: new Set(),
      resolving: false,
    };
    this.duels.set(id, duel);
    const ds = new DuelSchemaState();
    ds.id = id;
    ds.phase = 'pending';
    ds.challenger = player.sessionId;
    ds.target = target.sessionId;
    ds.challengerName = player.name;
    ds.targetName = target.name;
    ds.expiresAt = duel.expiresAt;
    ds.round = 0;
    ds.awaiting = '';
    this.state.duels.set(id, ds);

    // Both players are locked from now until the challenge is answered or expires.
    player.duelId = id;
    target.duelId = id;
    const psP = this.state.players.get(player.sessionId);
    const psT = this.state.players.get(target.sessionId);
    if (psP) psP.inFight = true;
    if (psT) psT.inFight = true;

    this.sendToClient(target.sessionId, 'challengePrompt', {
      duelId: id,
      fromKey: player.sessionId,
      fromGuestId: player.guestId,
      fromName: player.name,
      targetKey: target.sessionId,
      expiresInMs: this.challengeMs,
    } satisfies DelveChallengePromptMessage);
    this.notice(player.sessionId, `Challenged ${target.name}. Waiting for an answer…`);
    this.broadcast('notice', { text: `${player.name} challenged ${target.name} to a duel!` } satisfies DelveNoticeMessage);
  }

  private handleChallengeRespond(client: Client, message: unknown): void {
    const player = this.players.get(client.sessionId);
    if (!player) return;
    const msg = (message || {}) as { duelId?: unknown; accept?: unknown };
    const duelId = typeof msg.duelId === 'string' ? msg.duelId : player.duelId;
    const duel = this.duels.get(duelId);
    if (!duel || duel.phase !== 'pending' || duel.target !== client.sessionId) return;
    if (msg.accept === true) this.startDuel(duel);
    else this.clearPendingDuel(duel, 'declined');
  }

  private clearPendingDuel(duel: InternalDuel, reason: 'declined' | 'expired' | 'cancelled'): void {
    if (!this.duels.has(duel.id)) return;
    const byName = reason === 'declined' ? this.players.get(duel.target)?.name || duel.targetName : undefined;
    this.removeDuelStruct(duel);
    const resolvedMsg: DelveChallengeResolvedMessage = { duelId: duel.id, accepted: false, reason, ...(byName ? { byName } : {}) };
    this.sendToClient(duel.challenger, 'challengeResolved', resolvedMsg);
    this.sendToClient(duel.target, 'challengeResolved', resolvedMsg);
    const text =
      reason === 'declined'
        ? `${byName || duel.targetName} declined ${duel.challengerName}'s challenge.`
        : reason === 'expired'
          ? `${duel.targetName} did not answer ${duel.challengerName}'s challenge in time.`
          : `${duel.challengerName}'s challenge was cancelled.`;
    this.broadcast('notice', { text } satisfies DelveNoticeMessage);
  }

  private removeDuelStruct(duel: InternalDuel): void {
    this.duels.delete(duel.id);
    this.state.duels.delete(duel.id);
    for (const key of [duel.challenger, duel.target]) {
      const p = this.players.get(key);
      if (p && p.duelId === duel.id) p.duelId = '';
      const ps = this.state.players.get(key);
      if (ps) ps.inFight = false;
    }
  }

  private fighterFor(player: InternalPlayer): DuelFighter {
    const kit = player.kit;
    return {
      key: player.sessionId,
      guestId: player.guestId,
      playerName: player.name,
      charId: kit.charId,
      name: kit.name,
      className: kit.className,
      level: kit.level,
      element: kit.element,
      hp: player.hp,
      maxHp: player.maxHp,
      pp: player.pp,
      maxPp: player.maxPp,
      atk: kit.stats.atk,
      def: kit.stats.def,
      spd: kit.stats.spd,
      luck: kit.stats.luck,
      gear: player.gear,
      abilities: [...kit.abilityIds],
      items: { ...player.pack },
      defending: false,
      buffs: {},
    };
  }

  private startDuel(duel: InternalDuel): void {
    const challenger = this.players.get(duel.challenger);
    const target = this.players.get(duel.target);
    if (!challenger || !target || challenger.resolved || target.resolved) {
      this.clearPendingDuel(duel, 'cancelled');
      return;
    }
    const engine: EngineDuelState = {
      round: 0,
      phase: 'active',
      fighters: {
        [challenger.sessionId]: this.fighterFor(challenger),
        [target.sessionId]: this.fighterFor(target),
      },
      seats: [duel.challenger, duel.target],
    };
    duel.phase = 'active';
    duel.engine = engine;
    duel.rng = makeRng(hashSeed(`duel:${this.state.seed}:${duel.id}`));
    duel.round = 0;
    duel.actions = {};
    duel.missing = new Set(engine.seats);
    duel.resolving = false;
    duel.disconnect = undefined;
    duel.expiresAt = 0;
    const ds = this.state.duels.get(duel.id);
    if (ds) {
      ds.phase = 'active';
      ds.round = 0;
      ds.expiresAt = 0;
      ds.awaiting = '';
    }
    const started: DelveDuelStartMessage = this.duelStartMessage(duel);
    this.sendToClient(duel.challenger, 'duelStart', started);
    this.sendToClient(duel.target, 'duelStart', started);
    this.sendToClient(duel.challenger, 'challengeResolved', { duelId: duel.id, accepted: true, reason: 'accepted' } satisfies DelveChallengeResolvedMessage);
    this.sendToClient(duel.target, 'challengeResolved', { duelId: duel.id, accepted: true, reason: 'accepted' } satisfies DelveChallengeResolvedMessage);
    this.broadcast('notice', { text: `${duel.challengerName} and ${duel.targetName} start a duel!` } satisfies DelveNoticeMessage);
  }

  private duelStartMessage(duel: InternalDuel): DelveDuelStartMessage {
    const engine = duel.engine!;
    return {
      duelId: duel.id,
      round: engine.round,
      fighters: engine.seats.map((key) => cloneFighter(engine.fighters[key])),
      awaiting: [...duel.missing],
    };
  }

  private handleDuelAction(client: Client, message: unknown): void {
    const player = this.players.get(client.sessionId);
    if (!player) return;
    const msg = (message || {}) as { duelId?: unknown; action?: unknown };
    const duelId = typeof msg.duelId === 'string' ? msg.duelId : player.duelId;
    const duel = this.duels.get(duelId);
    if (!duel || duel.phase !== 'active' || !duel.engine) {
      this.notice(player.sessionId, 'No duel is active.');
      return;
    }
    if (duel.resolving || duel.engine.phase !== 'active') return;
    const key = player.sessionId;
    if (duel.engine.seats[0] !== key && duel.engine.seats[1] !== key) return;
    if (!duel.missing.has(key)) {
      this.sendToClient(key, 'duelError', { duelId: duel.id, message: 'You already chose an action this round.' } satisfies DelveDuelErrorMessage);
      return;
    }
    const fighter = duel.engine.fighters[key];
    const checked = validateDuelAction(fighter, msg.action, loadDuelDb());
    if (!checked.ok) {
      this.sendToClient(key, 'duelError', { duelId: duel.id, message: checked.reason } satisfies DelveDuelErrorMessage);
      return;
    }
    duel.actions[key] = checked.action;
    duel.missing.delete(key);
    const ds = this.state.duels.get(duel.id);
    if (ds) ds.awaiting = duel.missing.size ? Array.from(duel.missing)[0] : '';
    if (duel.missing.size === 0) this.resolveDuelRound(duel);
  }

  private resolveDuelRound(duel: InternalDuel): void {
    const engine = duel.engine;
    if (!engine || engine.phase !== 'active' || !duel.rng) return;
    duel.resolving = true;
    const actions = { ...duel.actions };
    duel.actions = {};
    const events = settleDuelRound(engine, actions, loadDuelDb(), duel.rng);
    duel.round = engine.round;
    duel.resolving = false;
    this.syncDuelPlayers(duel);
    const active = engine.phase === 'active';
    duel.missing = active ? new Set(engine.seats) : new Set();
    const ds = this.state.duels.get(duel.id);
    if (ds) {
      ds.round = engine.round;
      ds.awaiting = '';
    }
    const update: DelveDuelUpdateMessage = {
      duelId: duel.id,
      round: engine.round,
      events,
      fighters: engine.seats.map((key) => cloneFighter(engine.fighters[key])),
      phase: engine.phase,
      awaiting: active ? [...duel.missing] : [],
      ...(active ? {} : { outcome: engine.outcome, winnerKey: engine.winnerKey, loserKey: engine.loserKey, fledKey: engine.fledKey }),
    };
    this.sendToClient(duel.challenger, 'duelUpdate', update);
    this.sendToClient(duel.target, 'duelUpdate', update);
    if (!active) this.finishDuel(duel);
  }

  private syncDuelPlayers(duel: InternalDuel): void {
    const engine = duel.engine;
    if (!engine) return;
    for (const key of engine.seats) {
      const p = this.players.get(key);
      const f = engine.fighters[key];
      if (!p || !f) continue;
      p.hp = f.hp;
      p.pp = f.pp;
      p.pack = { ...f.items };
      this.syncVitals(p);
      const ps = this.state.players.get(key);
      if (ps && f.hp <= 0) ps.hp = 0;
    }
  }

  /** Defeat or flee: drop the loser's loot bag, end the run for them, unlock both players. */
  private finishDuel(duel: InternalDuel): void {
    if (!this.duels.has(duel.id)) return;
    const engine = duel.engine!;
    const outcome = engine.outcome;
    const winner = engine.winnerKey ? this.players.get(engine.winnerKey) : undefined;
    const loser = engine.loserKey ? this.players.get(engine.loserKey) : undefined;
    if (outcome === 'defeat' && loser) {
      this.dropLootBag(loser);
      this.resolvePlayer(loser, 'death', winner ? `fell to ${winner.name} in a duel` : 'fell in a duel');
    }
    if (outcome === 'fled' && engine.fledKey) {
      const fled = this.players.get(engine.fledKey);
      if (fled) fled.noChallengeUntil = Date.now() + DUEL_FLEE_IMMUNITY_MS;
      this.notice(engine.fledKey, 'You escaped the duel. No challenges for 2 seconds.');
    }
    this.removeDuelStruct(duel);
  }

  private dropLootBag(loser: InternalPlayer): string {
    const bagId = `bag_${++this.bagSeq}`;
    const contents = withLootNames(loser.runLoot, this.content).map((e) => ({ ...e }));
    const bag = new LootBagSchemaState();
    bag.id = bagId;
    bag.x = loser.x;
    bag.y = loser.y;
    bag.ownerName = loser.name;
    bag.count = lootCount(contents);
    bag.opened = false;
    bag.openedBy = '';
    this.state.bags.set(bagId, bag);
    this.bagContents.set(bagId, contents);
    return bagId;
  }

  /** A fighter dropped: wait a short moment for a reconnect, then the other player wins. */
  private suspendDuelForDrop(duel: InternalDuel, key: string): void {
    if (!duel.engine || duel.engine.phase !== 'active') return;
    duel.disconnect = { key, at: Date.now() + this.disconnectMs };
    const name = this.players.get(key)?.name || 'A delver';
    const secs = Math.max(1, Math.round(this.disconnectMs / 1000));
    this.broadcast('notice', { text: `${name} lost connection. The duel waits ${secs}s.` } satisfies DelveNoticeMessage);
  }

  /** Forfeit (disconnect wait over, or a player left mid-fight): the other player wins, drop rule applies. */
  private forfeitDuel(duel: InternalDuel, winnerKey: string, loserKey: string, reason: 'disconnect' | 'left'): void {
    if (duel.phase !== 'active' || !duel.engine) {
      this.removeDuelStruct(duel);
      return;
    }
    const engine = duel.engine;
    const winner = this.players.get(winnerKey);
    const loser = this.players.get(loserKey);
    duel.resolving = true;
    engine.phase = 'over';
    engine.winnerKey = winnerKey;
    engine.loserKey = loserKey;
    delete engine.outcome;
    const events: DuelEvent[] = [
      {
        text:
          reason === 'disconnect'
            ? `${loser?.name || 'A delver'} lost connection. ${winner?.name || 'The other leader'} wins the duel!`
            : `${loser?.name || 'A delver'} left the duel. ${winner?.name || 'The other leader'} wins the duel!`,
        type: 'system',
        big: true,
        source: winnerKey,
        target: loserKey,
      },
    ];
    this.syncDuelPlayers(duel);
    const update: DelveDuelUpdateMessage = {
      duelId: duel.id,
      round: duel.round,
      events,
      fighters: engine.seats.map((key) => cloneFighter(engine.fighters[key])),
      phase: 'over',
      awaiting: [],
      outcome: 'forfeit',
      winnerKey,
      loserKey,
      reason,
    };
    this.sendToClient(duel.challenger, 'duelUpdate', update);
    this.sendToClient(duel.target, 'duelUpdate', update);
    if (loser) {
      this.dropLootBag(loser);
      this.resolvePlayer(loser, 'death', `forfeited the duel to ${winner?.name || 'the winner'}`);
    }
    this.removeDuelStruct(duel);
  }

  private tickDuels(): void {
    if (this.ended) return;
    const now = Date.now();
    for (const duel of Array.from(this.duels.values())) {
      if (duel.phase === 'pending') {
        if (now >= duel.expiresAt) this.clearPendingDuel(duel, 'expired');
        continue;
      }
      if (duel.phase === 'active' && duel.disconnect && now >= duel.disconnect.at) {
        const loserKey = duel.disconnect.key;
        const winnerKey = loserKey === duel.challenger ? duel.target : duel.challenger;
        this.forfeitDuel(duel, winnerKey, loserKey, 'disconnect');
      }
    }
  }

  /** Timer over (or all resolved): end any challenge or fight that is still open. */
  private abortDuel(duel: InternalDuel): void {
    if (!this.duels.has(duel.id)) return;
    if (duel.phase === 'pending') {
      this.removeDuelStruct(duel);
      const msg: DelveChallengeResolvedMessage = { duelId: duel.id, accepted: false, reason: 'cancelled' };
      this.sendToClient(duel.challenger, 'challengeResolved', msg);
      this.sendToClient(duel.target, 'challengeResolved', msg);
      return;
    }
    const engine = duel.engine;
    if (engine) engine.phase = 'over';
    const update: DelveDuelUpdateMessage = {
      duelId: duel.id,
      round: duel.round,
      events: [{ text: 'The delve collapses. The duel is over.', type: 'system', big: true }],
      fighters: engine ? engine.seats.map((key) => cloneFighter(engine.fighters[key])) : [],
      phase: 'over',
      awaiting: [],
      outcome: 'timeout',
    };
    this.sendToClient(duel.challenger, 'duelUpdate', update);
    this.sendToClient(duel.target, 'duelUpdate', update);
    this.removeDuelStruct(duel);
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

    const client = this.clientOf(player.sessionId);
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
    for (const duel of Array.from(this.duels.values())) this.abortDuel(duel);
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
