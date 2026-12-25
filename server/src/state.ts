/** Colyseus schema (v5 builder style) for one delve instance. */
import { schema, t, type SchemaType } from '@colyseus/schema';

export const PlayerState = schema(
  {
    guestId: t.string(),
    name: t.string(),
    sprite: t.string(),
    x: t.number(),
    y: t.number(),
    dir: t.string(),
    step: t.number(),
    hp: t.number(),
    maxHp: t.number(),
    weapon: t.string(),
    armor: t.string(),
    accessory: t.string(),
    gear: t.string(),
    connected: t.boolean(),
    extracted: t.boolean(),
    dead: t.boolean(),
    resolved: t.boolean(),
    lootCount: t.number(),
    pp: t.number(),
    maxPp: t.number(),
    inFight: t.boolean(),
  },
  'PlayerState',
);
export type PlayerState = SchemaType<typeof PlayerState>;

export const LootSpotState = schema(
  {
    id: t.string(),
    x: t.number(),
    y: t.number(),
    opened: t.boolean(),
    openedBy: t.string(),
  },
  'LootSpotState',
);
export type LootSpotState = SchemaType<typeof LootSpotState>;

export const MonsterState = schema(
  {
    id: t.string(),
    enemy: t.string(),
    name: t.string(),
    level: t.number(),
    x: t.number(),
    y: t.number(),
    damage: t.number(),
  },
  'MonsterState',
);
export type MonsterState = SchemaType<typeof MonsterState>;

export const DuelState = schema(
  {
    id: t.string(),
    phase: t.string(),
    challenger: t.string(),
    target: t.string(),
    challengerName: t.string(),
    targetName: t.string(),
    expiresAt: t.number(),
    round: t.number(),
    awaiting: t.string(),
  },
  'DuelState',
);
export type DuelState = SchemaType<typeof DuelState>;

export const LootBagState = schema(
  {
    id: t.string(),
    x: t.number(),
    y: t.number(),
    ownerName: t.string(),
    count: t.number(),
    opened: t.boolean(),
    openedBy: t.string(),
  },
  'LootBagState',
);
export type LootBagState = SchemaType<typeof LootBagState>;
export const DelveState = schema(
  {
    seed: t.string(),
    size: t.string(),
    place: t.string(),
    era: t.string(),
    theme: t.string(),
    width: t.number(),
    height: t.number(),
    durationMs: t.number(),
    remainingMs: t.number(),
    endsAt: t.number(),
    phase: t.string(),
    exitX: t.number(),
    exitY: t.number(),
    players: t.map(PlayerState),
    spots: t.map(LootSpotState),
    monsters: t.map(MonsterState),
    duels: t.map(DuelState),
    bags: t.map(LootBagState),
  },
  'DelveState',
);
export type DelveState = SchemaType<typeof DelveState>;
