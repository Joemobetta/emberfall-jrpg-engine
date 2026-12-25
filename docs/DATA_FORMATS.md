# Data Formats

All game content lives in plain JSON under `data/`. The server loads these files, and `src/engine/types.ts` (`buildDb`) turns the `/api/project` bundle into the typed `GameDb` used by the engine. Art is referenced from `data/manifest.json`.

## Conventions

- Files are UTF-8 JSON with 2-space indentation. Ids are lowercase `snake_case` strings and are the stable references between files.
- Most top-level files are stored as a **keyed envelope**: `{ "<key>": [ ... ] }`. The server strips the envelope before sending `/api/project`; `GET/PUT /api/data/<name>` reads and writes the whole file.
- `dialogues.json` is `{ "dialogues": { "<id>": DialogueNode } }`.
- `story.json` is `{ "story": { chapters, scenes, quests, variables } }`.
- Map files in `data/maps/*.json` are raw map objects (no envelope).
- A top-level reference that points to missing data is not validated in Stage 1; the engine falls back where it can. The Stage 2 editor should add validation.

| File | Stored shape | Loaded into `GameDb` as |
| --- | --- | --- |
| `project.json` | raw object | `project` |
| `manifest.json` | raw object | `manifest` |
| `characters.json` | `{ "characters": [] }` | `characters` |
| `classes.json` | `{ "classes": [] }` | `classes` |
| `abilities.json` | `{ "abilities": [] }` | `abilities` |
| `items.json` | `{ "items": [] }` | `items` |
| `equipment.json` | `{ "equipment": [] }` | `equipment` |
| `tools.json` | `{ "tools": [] }` | `tools` |
| `enemies.json` | `{ "enemies": [] }` | `enemies` |
| `encounters.json` | `{ "encounters": [] }` | `encounters` |
| `shops.json` | `{ "shops": [] }` | `shops` |
| `spirits.json` | `{ "spirits": [] }` | `spirits` |
| `summons.json` | `{ "summons": [] }` | `summons` |
| `lore.json` | `{ "entries": [] }` | `lore` (empty in Stage 1) |
| `npcs.json` | `{ "npcs": [] }` | `npcs` (empty in Stage 1) |
| `dialogues.json` | `{ "dialogues": { id: node } }` | `dialogues` |
| `story.json` | `{ "story": { ... } }` | `story` |
| `maps/<id>.json` | raw map object | `maps[id]` |

## project.json

```json
{
  "id": "emberfall",
  "title": "Emberfall",
  "subtitle": "The Sunken Bell",
  "engine": "Aurelith Engine",
  "version": "0.1.0-stage1",
  "description": "A short original JRPG demo…",
  "start": {
    "mapId": "town", "x": 14, "y": 15, "direction": "up",
    "party": ["rin", "mira", "tobin", "sable"], "level": 1, "gold": 40,
    "inventory": { "herb": 3, "ether_drop": 1 }, "tools": [], "flags": {}
  },
  "elements": [{ "id": "ember", "name": "Ember", "color": "#ff7a45", "description": "…" }],
  "expCurves": { "standard": { "label": "Standard", "base": 16, "power": 1.35, "multiplier": 1, "maxLevel": 30 } },
  "defaultCurve": "standard",
  "inns": [{ "id": "wayfarer_rest", "name": "The Wayfarer's Rest", "price": 10, "restText": "…" }],
  "startLore": []
}
```

- `start.party[0]` is the leader on the map. `start.inventory` holds consumables; `start.tools` lists owned tool ids; `start.flags` are initial flags.
- `elements`: `ember`, `tide`, `moss`, `gale`. The damage cycle (`ELEMENT_BEATS` in `battle.ts`) is Ember → Moss → Tide → Ember; Gale is neutral.
- `inns` are referenced by map `door` entities (`action: "inn"`) and the `openInn` script op.

## characters.json

```json
{
  "id": "rin", "name": "Rin", "title": "Wayfarer of the Gale", "element": "gale",
  "portrait": "rin", "sprite": "rin", "bio": "…",
  "base":  { "maxHp": 52, "maxPp": 22, "atk": 14, "def": 9, "spd": 13, "luck": 6 },
  "growth":{ "maxHp": 7,  "maxPp": 3,  "atk": 2,  "def": 1, "spd": 2,  "luck": 1 },
  "fieldAbilities": [],
  "innateAbilities": ["gale_slash"],
  "learnset": [{ "level": 2, "abilityId": "rally" }, { "level": 4, "abilityId": "gale_shear" }],
  "startingEquipment": { "weapon": "wanderers_blade", "armor": "cloth_tunic", "accessory": null }
}
```

- `base`/`growth` cover `maxHp, maxPp, atk, def, spd, luck`. A level-`L` hero uses `base + growth * (L - 1)` before class, equipment and spirit modifiers.
- `portrait` and `sprite` keys must exist in `manifest.portraits` and `manifest.sprites`.
- `learnset` entries are learned when the hero reaches `level`; battle abilities are innate + learned + current class abilities.

## classes.json

```json
{
  "id": "flame_adept", "name": "Flame Adept", "character": "any", "tier": 1,
  "requirements": { "ember": 1 },
  "multipliers": { "maxHp": 1.04 },
  "bonuses": { "atk": 2 },
  "abilityIds": ["flare"],
  "description": "…"
}
```

- `character`: a hero id (base class) or `"any"` (shared class).
- `requirements`: map of element → number of **Set** spirits of that element the hero needs. An empty map always matches.
- `multipliers` and `bonuses` apply to stats after the level formula; `abilityIds` are granted while the class is active.
- Resolution picks the matching class with the highest `tier`, then the largest total requirements, then file order. No match falls back to `Novice`.
- Demo data: base classes (tier 0) for each hero, tier 1 element classes (`flame_adept`, `wave_sage`, `root_knight`, `storm_dancer`), tier 2 dual-element classes (`sunforged`, `tidebloom`) and tier 3 `aetherlord`.

## abilities.json

```json
{ "id": "gale_slash", "name": "Gale Slash", "element": "gale", "kind": "damage", "ppCost": 4, "power": 145, "target": "enemy", "description": "…" }
{ "id": "rally", "name": "Rally", "element": "gale", "kind": "buff", "ppCost": 4, "target": "ally", "stat": "atk", "amount": 1, "duration": 3, "description": "…" }
{ "id": "life_bloom", "name": "Life Bloom", "element": "tide", "kind": "heal", "ppCost": 12, "power": 70, "target": "all-allies", "description": "…" }
```

- `kind`: `damage`, `heal`, or `buff`.
- `target`: `enemy`, `all-enemies`, `ally`, or `all-allies` (the battle UI picks a target when needed).
- `power` is the damage/heal power in the battle formulas. Buff abilities use `stat` (`atk`, `def` or `spd`), `amount` (number of +25% stacks) and `duration` (rounds). Buffs also accept a negative `amount` for debuffs.

## items.json

```json
{ "id": "herb", "name": "Herb", "kind": "consumable", "price": 8, "sell": 4, "usableInField": true, "usableInBattle": true, "target": "ally", "effect": { "healHp": 35 }, "description": "…" }
{ "id": "revive_ember", "name": "Revive Ember", "kind": "consumable", "price": 36, "sell": 18, "usableInField": false, "usableInBattle": true, "target": "ally", "effect": { "revive": 0.4 }, "description": "…" }
{ "id": "belfry_key", "name": "Belfry Key", "kind": "key", "description": "…" }
```

- `kind`: `consumable` (stored in `state.inventory`) or `key` (stored in `state.keyItems`).
- `effect`: `healHp`, `healPp`, `revive` (fraction of max HP restored).

## equipment.json

```json
{ "id": "travel_cloak", "name": "Travel Cloak", "slot": "armor", "price": 60, "bonus": { "def": 4, "spd": 1 }, "description": "…" }
```

- `slot`: `weapon`, `armor` or `accessory`.
- `bonus` adds directly to stats (can be negative). Unequipped and bought gear goes to `state.equipmentBag`.

## tools.json

```json
{
  "id": "longbow", "name": "Larkspur Longbow", "mapEffect": "arrow", "description": "…",
  "battle": { "kind": "damage", "power": 120, "element": "gale", "target": "enemy", "description": "…" }
}
```

- Tools are owned as booleans in `state.tools`; they are found in chests (`toolId`) or granted by `giveItem`.
- `mapEffect: "arrow"` lets `F` / `pressTool` / the HUD button fire in the facing direction. The arrow stops at solid tiles and solid objects, and activates a `crystal_switch` before stopping.
- `battle` describes the battle command (no PP cost).

## spirits.json and summons.json

```json
{ "id": "cinderling", "name": "Cinderling", "element": "ember", "bonus": { "maxHp": 6, "atk": 2 }, "description": "…" }
{ "id": "cinder_burst", "name": "Cinder Burst", "spiritId": "cinderling", "element": "ember", "cost": 1, "power": 260, "target": "all-enemies", "recoveryTurns": 3, "description": "…" }
```

- Runtime spirit state (`state.spirits[spiritId]`) is `{ "owner": charId, "mode": "set" | "standby" | "recovery", "recoveryTurns": number }`. A spirit becomes owned when collected (demo: chest `spiritId: "cinderling"`, optional `spiritOwner`; default owner is the party leader).
- `bonus` is added only while the mode is `set`, and set spirits count for class requirements. Summons require `cost` standby spirits of the summon's element; they are spent into `recovery` for `recoveryTurns` rounds.
- Demo data supplies four spirits (`cinderling`, `tidewisp`, `mosscap`, `zephyr`) and four summons (`cinder_burst`, `tidal_embrace`, `verdant_pulse`, `galewing`); only Cinderling is obtainable in the Stage 1 demo.

## enemies.json and encounters.json

```json
{
  "id": "moss_slime", "name": "Moss Slime", "sprite": "moss_slime", "level": 1, "exp": 14, "gold": 7,
  "element": "moss", "affinities": { "ember": 1.5, "tide": 0.6 },
  "stats": { "maxHp": 32, "atk": 11, "def": 5, "spd": 7 },
  "ai": { "pattern": ["attack", "attack", "moss_spit", "attack"], "targeting": "random" },
  "moves": [{ "id": "moss_spit", "name": "Moss Spit", "kind": "damage", "element": "moss", "power": 110, "target": "single" }],
  "description": "…"
}
```

- `sprite` keys must exist in `manifest.enemies`.
- `affinities` multiply **outgoing** damage against this enemy per element (1.5 = weak, 0.6 = resistant). The boss `hollow_bellringer` has `"boss": true`, 210 HP, and Ember 1.25 / Gale 0.6.
- `ai.pattern` is a repeating list of move ids or `"attack"`; `targeting` is `"random"`, `"lowest"` (lowest current HP) or `"first"` (first living party member). The pattern advances once per enemy turn. Optional `ai.wardRegen` and species/instance `ward` reduce incoming damage to 10% until broken.
- `encounters.json` entries: `{ id, name, enemies: [speciesId…], expBonus, goldBonus, canFlee, isBoss?, intro?, background: "cavern" | "boss", music }`. EXP and gold are the sum of the enemies' values plus bonuses.

## shops.json

```json
{
  "id": "copper_kettle", "name": "The Copper Kettle", "keeper": "Tilda", "greeting": "Fresh herbs, sturdy gear, and a pot always on the boil.",
  "wares": [
    { "id": "herb", "type": "item" },
    { "id": "gale_fan", "type": "equipment" }
  ]
}
```

- `type: "item"` sells consumables (price from `items[].price`); `type: "equipment"` sells gear (price from `equipment[].price`). Only consumables can be bought; key items and tools are not sold.

## dialogues.json

```json
{
  "maren_offer": {
    "speaker": "Elder Maren", "portrait": "elder",
    "pages": ["The old aqueduct lies beyond the north road…", "Will you go down…?"],
    "choices": [
      { "text": "Yes. We will silence the bell.", "scene": "accept_quest" },
      { "text": "Not yet. We need to prepare.", "next": null }
    ]
  },
  "tilda_rumor": { "speaker": "Tilda", "portrait": "shopkeep", "pages": ["…"], "next": "tilda_greeting" },
  "sign_town": { "speaker": null, "portrait": null, "pages": ["Larkspur…", "North road: Old Aqueduct."] }
}
```

- `pages`: one or more pages shown one at a time with `Z`/click. `speaker` and `portrait` are optional (`portrait` keys are in `manifest.portraits`; `null` hides the portrait).
- `choices`: each has `text`, optional `condition`, and a destination: `next` (another dialogue id or `null` to close) or `scene` (a scene id from `story.scenes`). Empty visible choices are skipped; if all are filtered out, the node behaves as text-only. A node without choices can use `next` or `scene` instead.
- Plain text placeholders: `{leader}` (leader's name) and `{gold}` (current gold). Lore markup `[[label|lore_id]]` is parsed by `tokenizeRichText`; Stage 1 dialogue displays the label as plain text, and the clickable lore reader is a Stage 2 feature.

### Conditions

Used by dialogue `choices[].condition`, NPC dialogue branches, event `if`/`choice`, and `pickDialogue`:

```json
{ "all": [ { "flag": "quest_accepted" }, { "notFlag": "boss_down" } ] }
{ "flag": "quest_accepted", "eq": false }
{ "variable": "bells_answered", "gte": 2 }
{ "lore": "sunken_bell" }
{ "battleResult": "victory" }
{ "any": [ { "flag": "a" }, { "flag": "b" } ] }
```

Supported keys: `flag`, `notFlag`, `lore`, `variable` with `eq`/`neq`/`gte`/`lte`/`gt`/`lt`, top-level `eq`/`neq` against a flag when `variable` is absent, `battleResult`, `timeOfDay` (default `"day"`), and logical `all` / `any`. A flag counts as false when missing.

## story.json

```json
{
  "story": {
    "chapters": [{ "id": "ch1", "title": "Chapter 1 — The Bell Below", "order": 1, "status": "complete" }],
    "variables": [{ "id": "bells_answered", "type": "number", "initial": 0, "label": "Bells Answered", "description": "…" }],
    "quests": [{
      "id": "bell_below", "title": "The Sunken Bell", "summary": "…",
      "steps": [
        { "id": "speak_maren", "text": "Accept Elder Maren's request", "doneFlag": "quest_accepted" },
        { "id": "enter_depths", "text": "Enter the aqueduct beneath the north road", "doneFlag": "entered_dungeon" }
      ],
      "rewards": { "gold": 0, "items": [], "lore": [] },
      "status": "active"
    }],
    "scenes": [{
      "id": "bellringer_fight", "title": "The Hollow Bellringer", "chapterId": "ch1", "order": 4,
      "status": "complete", "summary": "…", "mapId": "dungeon", "trigger": "step",
      "triggerFlag": "boss_down", "links": [], "characters": ["rin", "mira", "tobin", "sable"], "lore": [],
      "prose": "…",
      "event": [
        { "op": "say", "dialogue": "boss_intro" },
        { "op": "startBattle", "encounterId": "bellringer" },
        { "op": "setFlag", "flag": "boss_down" },
        { "op": "setQuest", "questId": "bell_below", "status": "complete" },
        { "op": "say", "dialogue": "boss_after" },
        { "op": "end" }
      ]
    }]
  }
}
```

- `variables` initial values seed numeric variables (type `flag` is skipped; use flags instead). `{leader}`/`{gold}` placeholders use state.
- `quests` are informational in Stage 1: the HUD shows the first step whose `doneFlag` is not set, or the completion text when all steps are done. Quest status lives in `state.quests[questId]` (`"active"` or `"complete"`), set by the `setQuest` script op. The demo marks the quest complete in the boss scene and grants no extra quest reward.
- `scenes` carry metadata for future editor use (`chapterId`, `summary`, `status`, `mapId`, `trigger`, `links`, `characters`, `lore`, `prose`) and an executable `event` script.

### Event script operations (`scene.event`)

Scripts run top to bottom with `runScript(steps, ctx)`; `end` stops. A `startBattle` stops the script unless the result is `victory` (fleeing or returning to title does not run later steps).

| `op` | Fields | Effect |
| --- | --- | --- |
| `say` | `dialogue` | Runs a dialogue id (pages, portrait, choices, nested scenes). |
| `wait` | `ms` | Pauses for milliseconds. |
| `move` | `entity`, `dx`, `dy`, `wait?` | Moves a map entity on the current map by tiles (animated by the browser; `wait` defaults to true). `entity` is the entity id from the map file, e.g. `npc_maren`. |
| `giveItem` | `itemId`, `count?` | Grants a consumable, key item, equipment, tool or spirit through the same path as chests; shows a toast. |
| `removeItem` | `itemId`, `count?` | Removes consumables, key items or equipment from the bag (tools cannot be removed). |
| `addGold` | `amount` | Adds (or subtracts) gold; toast. |
| `setFlag` | `flag`, `value?` | Sets a flag (default `true`). |
| `setVar` | `variable`, `value` | Sets a numeric variable. |
| `unlockLore` | `loreId` (string or array) | Marks lore entries as known. |
| `setQuest` | `questId`, `status` | `"active"` or `"complete"`. |
| `startBattle` | `encounterId` | Opens a battle; if the party wins, continues. |
| `openShop` | `shopId` | Opens the shop modal. |
| `openInn` | `innId` | Opens the inn modal (rest heals and charges gold). |
| `healParty` | — | Restores HP/PP of the whole party; toast. |
| `warp` | `mapId`, `x`, `y`, `direction?` | Moves the party to another map/tile. |
| `if` | `cond`, `then`, `else?` | Runs nested steps by condition. |
| `choice` | `prompt`, `options: [{ text, condition?, then }]` | Shows a choice modal, then runs the picked option's steps. |
| `toast` | `text` | Shows a short message on the map. |
| `end` | — | Stops the script. |

The opening scene (`opening` in `story.scenes`) runs `wait`, `say`, `move` (Maren down two tiles), `say`, `move` (Maren back), `giveItem` (one herb), `addGold` (15), `setVar` (`bells_answered = 1`), `setFlag` (`opening_done`), `setQuest` (`bell_below` active) and `end`.

## Maps (`data/maps/<id>.json`)

```json
{
  "id": "dungeon", "name": "Old Aqueduct", "region": "Below Larkspur", "tileset": "verdant",
  "width": 36, "height": 28, "dark": true, "ambient": 0.52, "music": "dungeon",
  "spawn": { "x": 17, "y": 26, "direction": "up" },
  "worldNode": { "x": 54, "y": 26, "label": "Old Aqueduct" },
  "layers": { "ground": ["dungeon_wall", "…"], "detail": [null, "…"], "overlay": [null, "…"] },
  "collision": [[0, 0, "…"]],
  "objects": [],
  "entities": [],
  "warps": [],
  "encounters": { "rate": 0.035, "groups": ["slime_pair", "bat_slime"] }
}
```

- `width` × `height` tiles of 32 px. `layers.ground`, `layers.detail` and `layers.overlay` are flat arrays in row-major order (`index = y * width + x`). Each cell is either `null` or a tile name from `manifest.tilesets[tileset].tiles`. `detail` and `overlay` draw over `ground`; overlay may contain decorative luminous tiles.
- `collision`: optional `height` × `width` matrix of `0`/`1` (or `true`/`false`). A `1` blocks walking; collision also comes from solid tile definitions in the manifest, from map objects/entities at runtime, and from gates, blocks, chests, signs, doors, save points and NPCs (see `isSolidAt` in `maps.ts`). `dark` enables the lighting pass with `ambient` opacity.
- `spawn` is the map's default entry point metadata, and `worldNode` is optional overview-map placement metadata. In Stage 1 new games start at `project.start`, and no world map is drawn; both fields are kept for the editor and later stages.

### Map object kinds (`objects`)

Objects can be interacted with or change collision when opened/active. Runtime flags live in `state.objects["<mapId>:<objectId>"]` and circuit latches in `state.circuits["<mapId>:<circuit>"]`.

| `kind` | Extra fields | Behaviour |
| --- | --- | --- |
| `torch` | `circuit` | `Z` toggles `lit`. In a circuit, all torches must be lit. Unlit torches do not light the room. |
| `crystal_switch` | `circuit` | Activated when hit by a Longbow arrow; latches `active` in runtime state. |
| `floor_switch` | `circuit` | Pressed while a `block` (or `lockedActive` state) sits on its tile. |
| `pressure_plate` | `circuit` | Like a floor switch, also pressed by the player standing on it. |
| `block` | — | Pushable one tile at a time; position is stored in runtime state. Cannot be pushed into solid tiles, objects, NPCs or other blocks. |
| `gate` | `circuit` or `keyId`, optional `setFlag`, `latch`, `label` | Blocks movement while closed. Circuit gates open when their circuit activates; key gates open with `Z` when the party holds `keyId` (the key is kept, not consumed). `label` is used in messages such as “the vault gate opens”. |

Circuit rule (`recomputeCircuits`): all torches in the circuit must be lit; for non-torch controllers any one active controller (block on switch, player on plate, activated crystal) is enough. Gates with `latch` stay open afterward via `state.circuits`. Torches and floor switches in the demo:
- `hall_torches` (two torches → `gate_hall`, reliquary cache with 50 gold),
- `vault_gate` (floor switch with pushed block → `gate_vault`, Vault of Stone),
- `bow_gate` (crystal switch shot with arrow → `gate_bow`, Echo Bridge).
The belfry door is a key gate with `keyId: "belfry_key"`, `setFlag: "belfry_opened"`.

### Map entity kinds (`entities`)

Runtime flags live in `state.entities["<mapId>:<entityId>"]` (e.g. `opened` for chests, `hidden`, moved NPC coordinates). Entities are checked before objects on the facing tile, so an entity standing on a gate/object wins the interaction.

| `kind` | Fields | Interaction |
| --- | --- | --- |
| `npc` | `npcId?`, `name`, `title?`, `sprite`, `portrait?`, `facing?`, `dialogue` | `Z` opens the dialogue chosen by `pickDialogue` (a string id or `{ default, branches: [{ condition, dialogue }] }`). NPCs block movement and are drawn with the sprite sheet. |
| `chest` | `label?`, `gold?`, `itemId?`, `count?`, `toolId?`, `spiritId?`, `spiritOwner?`, `setFlag?` | `Z` opens once, sets `setFlag`, grants contents and shows toasts. Opened chests draw open and stay empty. |
| `sign` | `label?`, `dialogueId` | `Z` runs the dialogue (multi-page text). |
| `door` | `label?`, `action: "shop" \| "inn"`, `shopId?`, `innId?`, or `dialogueId` | Shop/inn buildings open the corresponding modal; other doors run their dialogue (e.g. the Council Hall door). |
| `savepoint` | `label` | `Z` opens the waystone modal with both save slots (Save / Load per slot). Also drawn as a lit landmark. |
| `trigger` | `trigger: "step"` or `"interact"`, `sceneId`, `triggerFlag?`, `marker?`, `label?`, `w`/`h` (step area size, default 1×1), `dialogueId?` | Step triggers fire when the leader steps into the area and `triggerFlag` is not set; they run the scene, then mark `triggerFlag`. Used for `enter_depths` and the boss (`marker: "hollow_bellringer"` draws the boss sprite on the trigger area). |

### Warps

```json
{ "id": "town_to_dungeon", "x": 26, "y": 0, "w": 2, "h": 1, "toMap": "dungeon", "toX": 17, "toY": 26, "toDir": "up" }
```

A warp fires at the end of a step when the leader's tile is inside `x..x+w-1`, `y..y+h-1` (default 1×1). It switches maps, sets position/facing, recomputes circuits, resets the follower, snaps the camera and shows a toast with the new map name. `toX/toY` should be walkable.

### Runtime state keys

In `GameState` (and saves):

- `objects["<mapId>:<objectId>"]`: `{ lit?, active?, opened?, x?, y? }` for torches, crystals/switches, gates and blocks.
- `entities["<mapId>:<entityId>"]`: `{ opened?, hidden?, x?, y? }` for chests, triggers, moved NPCs.
- `circuits["<mapId>:<circuit>"]`: latch flag for latching circuits.
- `visitedMaps[mapId] = true`.
- `flags`, `variables`, `lore`, `quests` as described above; `spirits[spiritId]`, `tools[toolId]`, `equipmentBag[equipId]`, `keyItems[itemId]`, `inventory[itemId]`.

## manifest.json

```json
{
  "version": 1, "tileSize": 32,
  "tilesets": {
    "verdant": {
      "name": "Verdant & Vault", "src": "/assets/tilesets/verdant.png", "columns": 8, "tileSize": 32,
      "tiles": {
        "grass": { "index": 0, "solid": false },
        "water": { "index": 8, "solid": true },
        "dungeon_wall": { "index": 26, "solid": true }
      }
    }
  },
  "sprites": {
    "rin": { "src": "/assets/sprites/rin.png", "frameWidth": 32, "frameHeight": 48, "columns": 4, "rows": 4,
             "rowOrder": ["down", "left", "right", "up"], "animFrames": [0, 1, 2, 3], "label": "Rin" }
  },
  "portraits": { "rin": "/assets/portraits/rin.png" },
  "props": { "src": "/assets/sprites/props.png", "columns": 8, "rows": 2, "size": 32,
             "tiles": { "chest_closed": { "index": 0 }, "chest_open": { "index": 1 }, "save_off": { "index": 2 } } },
  "enemies": { "moss_slime": { "src": "/assets/sprites/enemies.png", "columns": 4, "cell": 64, "col": 0, "row": 0, "scale": 1.5, "label": "Moss Slime" } },
  "ui": { "title": "/assets/ui/title.png" },
  "audio": { "music": {}, "sfx": {} }
}
```

- Tile names in maps must exist in the tileset's `tiles`; `index` is the cell in an 8-column, 6-row sheet (48 tiles). `solid: true` blocks movement.
- Sprite sheets are 4 columns × 4 rows: four walk frames per direction row. `rowOrder` maps rows to `down`, `left`, `right`, `up`.
- `props.tiles` maps the 16 prop keys used by the renderer (`chest_closed`, `chest_open`, `save_off`, `save_on`, `gate_closed`, `gate_open`, `block`, `switch_off`, `switch_on`, `crystal_off`, `crystal_on`, `torch_off`, `torch_on`, `arrow`, `sign`, `boss_rune`) to sheet indices.
- Portraits are 96×96 PNGs; enemy sheets use 64×64 cells with a `col`/`row` position and draw `scale`.
- `audio` is a placeholder map (the demo has no sound).
- Run `npm run assets` to regenerate the art and manifest from `scripts/generate-assets.mjs`; it overwrites `public/assets/*` and `data/manifest.json`.

## Reserved for Stage 2

`data/lore.json` (`{ "entries": [] }`) and `data/npcs.json` (`{ "npcs": [] }`) are present but empty. Their editor schemas, the NPC authoring screen and the lore reader are Stage 2 work. Today's NPCs live directly in map `entities` (see `town.json` for `npc_maren`, `npc_tilda`, `npc_bram`).
