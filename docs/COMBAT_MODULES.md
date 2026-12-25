# Combat modules

Emberfall's battle rules are **swappable modules**. The single-player game and the
online delve server both load the same active module at runtime from one place:
`public/combat/<id>/`. The engine keeps turn loops, menus, maps, saves and UI; the
module owns the rules.

- Contract (types, validation, probe): `shared/combat.ts`
- Active module id: `data/combat.json` → `{ "active": "sun" }`
- Installed modules: `public/combat/sun/` (original rules), `public/combat/plain/`
  (tiny test ruleset), `public/combat/_template/` (commented starter)
- Editor page: **Combat** (`/editor.html#/combat`) — list, validity, set active, import
- Runtime loaders:
  - Browser: `src/engine/combat.ts` (`initCombat()` at boot: fetch active id, dynamic
    `import()` of `/combat/<id>/module.js`, validate, fall back to `sun`)
  - Online server: `server/src/combat-runtime.ts` (same shared loader
    `scripts/lib/combat-modules.mjs` reads `public/combat/<id>/module.js` from disk)
  - Shared catalog/import/zip helpers: `scripts/lib/combat-modules.mjs`, `scripts/lib/zip.mjs`

> **Both the game and the online server must accept the module.** They run the same
> contract and the same probe checks. The delve server reads `data/combat.json` when it
> starts; restart it after changing the active module. A module that fails validation is
> refused on import, and a missing/invalid active module falls back to `sun` with a clear
> message on boot (and in the server's `welcome` message).

## Folder layout

Every module folder contains exactly these three required files:

```
public/combat/<id>/
  manifest.json   id, name, version (x.y.z), description
  rules.json      all tunable numbers
  module.js       standalone ES module, default export with the rule functions
```

The loader merges manifest + rules + default export into one `CombatModule` object:
`{ id, name, version, description, rules, turnOrder, resolveAction, damage, heal,
affinity, spirit, chooseTarget, checkOutcome }`.

### Rules for module code

- Plain ES module with **no imports** (`import`/`require` refused).
- No DOM, no fetch/network, no save file, no map, no browser storage, no Node globals.
- No `Math.random`; every random roll comes from the `random` argument (returns a
  number in `[0, 1)`). Same input must give the same output so the server can run it.
- All tunable numbers live in `rules.json`, not in `module.js`.
- `module.js` may optionally declare `id`/`version`; if present they must match
  `manifest.json`.
- Validation runs static source checks, manifest/rules checks and safe probe inputs
  (attack, ability, item, defend, spirit, summon, flee, duel attack). A function that
  throws or returns the wrong shape is refused with the reason. The probe also runs one
  action twice and refuses non-deterministic output.

## `manifest.json`

| Key | Type | Rules |
| --- | --- | --- |
| `id` | string | Lowercase letters, numbers, `-`, `_`; starts with a letter or number; 1–32 chars. Must match the folder name. |
| `name` | string | Non-empty display name. |
| `version` | string | Semantic version `x.y.z` (for example `"1.0.0"`). A bad version is refused. |
| `description` | string | Non-empty description shown in the editor. |

## `rules.json` keys

All keys are required. Missing or out-of-range values are refused with the JSON path.

| Key | Meaning |
| --- | --- |
| `version` | Rules schema number (currently `1`). |
| `crit.chance` | Critical hit chance `0..1`. `0` disables crit rolls (no extra `random()` call). |
| `crit.multiplier` | Damage multiplier on a critical hit (`>= 1`). |
| `elements` | Element chart: `elements[attackElement][targetElement] = multiplier` (numbers `> 0`). Empty `{}` means no elemental weakness. |
| `spirit.enabled` | `true`/`false`. `false` disables Aetherling charge, Set/Standby toggles and summons. |
| `spirit.chargePerStrike` | Charge added to each Standby spirit on a strike (`>= 0`, rule value; see `spirit()`). |
| `spirit.summonCost` | Default Standby spirit count a summon needs when its def has no `cost` (integer `>= 0`). |
| `spirit.recoveryTurns` | Default turns a consumed spirit stays in Recovery (integer `>= 0`). |
| `turnOrder.tiebreak` | Tiebreak rule name (non-empty string). `"index"` = side/seat order; module code decides how to use it. |
| `damage.atkWeight` | Attack weight in the damage formula (`>= 0`). |
| `damage.powerDivisor` | Power divisor (`> 0`; `100` means power is a percentage). |
| `damage.defWeight` | Defence weight subtracted from the base (`>= 0`). |
| `damage.varianceMin` / `damage.varianceMax` | Damage variance range (`> 0`, min `<=` max). Sun uses `0.9..1.1`; plain uses `1..1`. |
| `damage.defendMultiplier` | Damage multiplier when the target defends (`> 0`; sun `0.5`). |
| `damage.wardMultiplier` | Damage multiplier against an active enemy ward (`> 0`; sun `0.1`). |
| `damage.minDamage` | Minimum damage per hit (integer `>= 1`). |
| `heal.levelScale` | Added per caster level when healing (`>= 0`; sun `2`). |
| `heal.minHeal` | Minimum heal value (`>= 0`; sun `1`). |
| `heal.buffPct` | Stat boost per buff stack (`>= 0`; sun `0.25` = +25%). Used by both battles and duels. |
| `heal.maxBuffStacks` | Maximum buff stacks (integer `>= 0`; sun `2`). |
| `heal.defaultBuffTurns` | Buff duration when an ability has no `duration` (integer `>= 1`). |
| `flee.base` | Base flee chance `0..1` (sun `0.5`). |
| `flee.speedStep` | Chance change per speed point (`>= 0`; sun `0.04`). |
| `flee.min` / `flee.max` | Flee chance clamp (`0..1`, min `<=` max). |

Rules in the installed modules:

- **sun** (`public/combat/sun/`): original Emberfall/Golden Sun style — speed order
  with buffs, element chart `ember > moss > tide > ember` ×1.25, variance `0.9..1.1`,
  defend ×0.5, ward ×0.1, crit chance `0` (same as before), spirits enabled with
  Set/Standby/Summon/Recovery, flee formula `0.5 + Δspeed × 0.04` clamped `0.15..0.95`.
- **plain** (`public/combat/plain/`): fixed raw-speed turn order (ignores speed buffs),
  plain damage (no variance, no elements, no crit, no ward), spirits disabled (no
  Aetherling actions or summons), same target/win checks and heal formula.

## Contract: every function

All inputs are plain state and data. Unless noted, the function is pure (does not
mutate its input). TypeScript types are in `shared/combat.ts`.

### `turnOrder(input) → string[]`

Turn order for one round, first actor first.

| Input field | Type | Meaning |
| --- | --- | --- |
| `rules` | `CombatRules` | Rules config. |
| `units` | `TurnOrderUnit[]` | `{ key, side?, spd, baseSpd?, tie, alive }`. `spd` is effective speed (buffs included), `baseSpd` is raw speed, `tie` is side/seat order (party indices, enemy `100 + index`, duel seat `0/1`). |
| Output | `string[]` | Living unit keys; every living unit exactly once. |

Sun sorts by `spd` desc then `tie` asc. Plain sorts by `baseSpd` desc then `tie` asc.

### `damage(input) → number`

Damage maths for one hit. Integer `>= rules.damage.minDamage`.

Input: `{ rules, atk, power, def, variance?, affinity?, defend?, ward?, crit? }`.
`variance` is already a multiplier (caller rolls `varianceMin + random() * (varianceMax - varianceMin)`),
`affinity` comes from `affinity()`, `defend`/`ward`/`crit` are booleans.

Sun order: `max(min, floor(atk * power * atkWeight / powerDivisor - def * defWeight))`,
then `floor(value * variance * affinity)`, then crit multiplier, then defend multiplier,
then ward multiplier, each clamped to `minDamage`. Plain ignores variance, affinity,
crit and ward.

### `heal(input) → number`

Healing before the max HP cap: `max(minHeal, floor(power + level * levelScale))`.

Input: `{ rules, power, level }`. Output: integer `>= rules.heal.minHeal`.
Ability heals use the caster's level; item heals pass level `0` and use the fixed
item amount separately.

### `affinity(input) → number`

Element multiplier `>= 0`.

Input: `{ rules, attackElement?, targetElement?, targetAffinities? }`.
`attackElement` undefined means `1`. If `targetAffinities` is present (enemy data),
use `targetAffinities[attackElement]` if valid, else `1` (enemy data overrides the
chart). Otherwise look up `rules.elements[attackElement][targetElement]`, default `1`.
Plain always returns `1`.

### `spirit(input) → { ok, slots, affected, reason? }`

Spirit charge change, Set/Standby toggle and summon release on plain spirit slots.
Does not mutate the input slots; returns updated copies.

| Input field | Type | Meaning |
| --- | --- | --- |
| `rules` | `CombatRules` | Uses `rules.spirit`. |
| `op` | `'charge' \| 'release' \| 'toggle'` | Operation. |
| `slots` | `CombatSpiritSlot[]` | `{ id, element, mode: 'set'\|'standby'\|'recovery', recoveryTurns?, charge?, owner? }`. |
| `spiritId?` | string | Toggle target id. |
| `element?` | string | Element for charge/release. |
| `amount?` | number | Charge to add (default `rules.spirit.chargePerStrike`). |
| `cost?` | number | Standby count needed for release (default `rules.spirit.summonCost`). |
| `recoveryTurns?` | number | Turns in Recovery after release (default `rules.spirit.recoveryTurns`). |

Output: `{ ok: boolean, slots: CombatSpiritSlot[], affected: string[], reason?: string }`.

- `charge`: adds `amount` to the `charge` counter of matching Standby slots.
- `toggle`: flips one slot between `set` and `standby`; refuses `recovery` and unknown ids.
- `release`: consumes the first `cost` Standby slots of `element`, sets them to
  `recovery` with `recoveryTurns`, resets their `charge`, and lists consumed ids in
  `affected`. Refuses when there are not enough Standby spirits.
- With `rules.spirit.enabled === false`, every operation returns `ok: false` and leaves
  slots unchanged (plain module).

### `chooseTarget(input) → string | null`

Enemy target choice.

Input: `{ rules, actorKey, candidates: [{ key, hp, maxHp, alive }], targeting?: 'random' | 'lowest' | 'first', random }`.
Output: a candidate key or `null` when no candidate is alive. Sun: `lowest` picks the
lowest `hp / maxHp` ratio, `first` picks the first alive, otherwise a random alive
candidate using `random()` (one call). Plain: `lowest` as above, everything else first
alive (no random call).

### `checkOutcome(input) → { status, winnerKeys, loserKeys }`

Win/lose check.

Input: `{ rules, mode: 'battle' | 'duel', units, order }`.
Output: `{ status: 'ongoing' | 'victory' | 'defeat', winnerKeys: string[], loserKeys: string[] }`.

Battle: all party units down (`hp <= 0` or `alive === false`) → `defeat`; else all enemy
units down → `victory`; else `ongoing`. Duel: any fallen leader → `victory` with the
living keys as `winnerKeys` and fallen ones as `loserKeys`; all fallen → `defeat`.

### `resolveAction(input) → { events, outcome? }`

Resolve **one action** into events. This is the function that changes combat state.

| Input field | Type | Meaning |
| --- | --- | --- |
| `rules` | `CombatRules` | Rules config. |
| `actorKey` | string | Key of the acting unit in `state.units`. |
| `action` | `CombatAction` | `{ type, target?, abilityId?, itemId?, toolId?, spiritId?, summonId?, moveId? }`. Types: `attack`, `ability`, `item`, `tool`, `defend`, `flee`, `spirit`, `summon`, `move` (enemy AI action), `invalid` (failed duel validation → lose the turn). |
| `state` | `CombatState` | Plain combat state: `{ units, order, mode, round?, inventory?, tools?, spirits?, canFlee? }`. `units` maps key → `CombatUnit` (`key, name, side, hp, maxHp, pp, maxPp, atk, def, spd, baseSpd, level, element, affinities?, defending?, alive?, ward?, abilities?, items?, buffs?`). `order` lists keys in side/seat order. |
| `defs` | `CombatDefs` | Plain definitions: `abilities`, `items`, `tools`, `moves`, `spirits`, `summons` maps by id. |
| `random` | `() => number` | Deterministic roll source in `[0, 1)`. Consume it in a fixed order. |

The module may mutate `state.units` (hp, pp, buffs, items, defending, alive),
`state.inventory`, `state.tools`, `state.spirits` and `state.round` in place.

Output: `{ events: CombatEvent[], outcome?: CombatOutcome }`.

- `CombatEvent`: `{ text, type?, big?, target?, source?, amount? }`. Types used by the
  engine: `round`, `info`, `damage`, `heal`, `buff`, `flee`, `system`, `defend`, `item`,
  `tool`, `enemy`, `spirit`, `summon`.
- `outcome` is needed when an action ends the fight directly: a duel knockout
  (`{ status: 'defeat', winnerKey, loserKey }`) or a successful flee
  (`{ status: 'fled', fledKey?, winnerKey?, winnerKeys?, loserKeys? }`). Battles still
  call `checkOutcome()` after every action; duels call `checkOutcome()` too when the
  module did not return an outcome.
- Sun/plain emit the exact battle and duel texts the game expects (for example
  `Rin attacks Moss Slime!`, `Moss Slime takes 16 damage.`, `Rin summons Cinder Burst!
  Cinderling slip into recovery.`, `Rin's Attack rises!`, `Round 1`,
  `Rin recovers 30 HP.`).

Turn order, damage, healing, elemental affinity, spirit charge/release, target choice
and win/lose all go through the functions above. The engine (`src/engine/battle.ts`,
`src/engine/duel.ts`) only builds plain state from the game/database, calls the active
module and applies the results back.

## Adding a module by hand

1. Copy `public/combat/_template/` to `public/combat/<your-id>/`.
2. Edit `manifest.json`: change `id` (must match the folder name), `name`, `version`
   (`x.y.z`) and `description`.
3. Edit `rules.json`: tune crit, elements, spirit charge/summon cost/turns, turn order
   tiebreak, damage weights/variance/defend/ward/min, heal/buff numbers and flee numbers.
4. Edit `module.js`: keep the default export with all functions above. The template is a
   working copy of the sun rules with comments; change formulas and text as you like.
   Keep it standalone (no imports, no DOM/network/storage, no `Math.random`).
5. Run the checks or open the editor **Combat** page to see it validated. Then either set
   `data/combat.json` to `{ "active": "<your-id>" }` or use **Set active** on the page.
6. Reload the game. Restart the delve server (`npm run server`) if it is running.

A module added by hand is picked up on the next page reload/game boot with no code
edit and no rebuild (the production server serves `/combat/...` from `public/combat/`).

## Importing in the editor

Open `/editor.html#/combat` (sidebar **Combat**).

- **Installed modules** lists every folder under `public/combat/` (folders starting
  with `_` or `.` such as `_template` are skipped) with id, name, version, validity and
  the active badge. Invalid modules show the validation errors.
- **Set active** writes `data/combat.json` through `/api/combat/active`. Buttons are
  disabled for invalid modules.
- **Import a module** accepts:
  - a **folder** containing `manifest.json`, `module.js` and `rules.json` (a single
    wrapper folder is fine), or
  - a **.zip** of the same files.
- The server validates before writing: required files, JSON syntax, manifest fields,
  version format, rules keys/ranges, all contract functions, static safety scan and the
  probe inputs. If anything fails, the import is refused with every reason and nothing
  is written. A valid module is written to `public/combat/<id>/`; an existing id is
  refused. Then choose **Set active** to use it.
- API routes (used by the page): `GET /api/combat`, `POST /api/combat/active`
  (`{ "active": "<id>" }`), `POST /api/combat/import` (JSON `{ files: { name: text } }`
  or `?format=zip` with the zip body).

## Fallback and safety

- Boot (browser): `initCombat()` fetches `/api/data/combat`, loads
  `/combat/<id>/{manifest.json,rules.json,module.js}` with a dynamic `import()`,
  validates, and if the module is missing/invalid tries `sun`. The notice is logged and
  shown as a game toast at the title screen (for example `Combat module "x" is missing
  or invalid (...). Using "sun" instead.`). The title screen still opens.
- Server: `server/src/combat-runtime.ts` uses the same loader on disk. On failure it
  installs `sun`, logs the notice and puts `{ id, name, version, fallback, notice }` in
  every `welcome` message. Unit tests and the editor can call `listCombatModules` and
  `resolveActiveCombatModule` directly.
- Import: bad modules are refused before any write (probes run against the module source
  in memory; no game code imports an unvalidated module).

## How the server uses a module

- `server/src/combat-runtime.ts` resolves `data/combat.json` at process start and calls
  `setActiveCombat(module)` from `src/engine/combat.ts`, so `src/engine/duel.ts` (used by
  `server/src/DelveRoom.ts` to settle PvP rounds and validate actions) computes turn
  order, damage, healing, affinity, flee chance and win/lose checks with the active
  module. This is the same file and same folder the browser loads.
- `tests/integration/delve.integration.ts` checks the server on `sun`, then switches
  `data/combat.json` to `plain`, restarts the delve server, and verifies the `welcome`
  message reports `plain` and a PvP exchange uses the plain damage formula.
- Field-only art/UI, map, save, loot and monster-contact hazard numbers are not part of
  the combat module; the module covers player/enemy battles, PvP duels, turn order,
  actions and their results.

## Tests

- `tests/unit/combat-modules.test.ts` — contract validation, probe refusal, loader and
  fallback, folder/zip import, sun parity, plain swap (battle + duel), demo battle with
  both modules.
- `tests/unit/battle.test.ts`, `duel.test.ts`, `spirits.test.ts` — existing behaviour
  unchanged with the sun module (setup loads `public/combat/sun/`).
- `npm run test:online` — online PvP with `sun` then `plain` as the active module.
- `npm run test:editor` — Combat page list, active switch, zip import and refusal.
