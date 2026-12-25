# Data Formats

All game content lives in plain JSON under `data/`. The server loads these files, and `src/engine/types.ts` (`buildDb`) turns the `/api/project` bundle into the typed `GameDb` used by the engine. Art is registered in `data/art-manifest.json`; the legacy `data/manifest.json` is kept as a runtime fallback. Game code never hard-codes art paths or frame sizes.

## Conventions

- Files are UTF-8 JSON with 2-space indentation. Ids are lowercase `snake_case` strings and are the stable references between files.
- Most top-level files are stored as a **keyed envelope**: `{ "<key>": [ ... ] }`. The server strips the envelope before sending `/api/project`; `GET/PUT /api/data/<name>` reads and writes the whole file.
- `dialogues.json` is `{ "dialogues": { "<id>": DialogueNode } }`.
- `story.json` is `{ "story": { chapters, scenes, quests, variables } }`.
- Map files in `data/maps/*.json` are raw map objects (no envelope).
- References between files are validated by `scripts/lib/project-checks.mjs` (`validateProject`). The editor shows the errors in its save notices and on the **Project checks** page. Saving through `PUT /api/data/:name` writes the file and returns the validation report for that file.

| File | Stored shape | Loaded into `GameDb` as |
| --- | --- | --- |
| `project.json` | raw object | `project` |
| `art-manifest.json` | raw object (art manifest v2) | `artManifest` (runtime `manifest` is derived from it) |
| `manifest.json` | raw object (legacy runtime manifest) | fallback `manifest` if `art-manifest.json` is absent |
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
| `lore.json` | `{ "entries": [] }` | `lore` (13 entries in the demo) |
| `npcs.json` | `{ "npcs": [] }` | `npcs` (3 NPCs in the demo) |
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
  "version": "0.2.0-stage2",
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
  "startLore": ["larkspur", "sunken_bell", "aetherlings"]
}
```

- `start.party[0]` is the leader on the map. `start.inventory` holds consumables; `start.tools` lists owned tool ids; `start.flags` are initial flags.
- `startLore`: lore entry ids the party knows at the start of a new game. They appear in the pause-menu **Lore** reader immediately. All ids must exist in `lore.json`. Scripts add more with `unlockLore`.
- `elements`: `ember`, `tide`, `moss`, `gale`. The damage cycle (`ELEMENT_BEATS` in `battle.ts`) is Ember → Moss → Tide → Ember; Gale is neutral.
- `inns` are referenced by map `door` entities (`action: "inn"`) and the `openInn` script op.

## characters.json

```json
{
  "id": "rin", "name": "Rin", "title": "Wayfarer of the Gale", "element": "gale",
  "portrait": "rin", "sprite": "rin", "bio": "…", "defaultClass": "wanderer",
  "base":  { "maxHp": 52, "maxPp": 22, "atk": 14, "def": 9, "spd": 13, "luck": 6 },
  "growth":{ "maxHp": 7,  "maxPp": 3,  "atk": 2,  "def": 1, "spd": 2,  "luck": 1 },
  "fieldAbilities": [],
  "innateAbilities": ["gale_slash"],
  "learnset": [{ "level": 2, "abilityId": "rally" }, { "level": 4, "abilityId": "gale_shear" }],
  "startingEquipment": { "weapon": "wanderers_blade", "armor": "cloth_tunic", "accessory": null }
}
```

- `base`/`growth` cover `maxHp, maxPp, atk, def, spd, luck`. A level-`L` hero uses `base + growth * (L - 1)` before class, equipment and spirit modifiers.
- `portrait` and `sprite` keys must exist as `portrait.<key>` and `sprite.<key>` assets in `data/art-manifest.json`.
- `defaultClass` is the class id (`classes.json`) used when the hero has no active spirit-based class requirement. The demo values are `wanderer` (Rin), `tidecaller` (Mira), `stoneward` (Tobin) and `emberkin` (Sable). When an Aetherling Set on the hero satisfies a higher class requirement, that class wins (for example Rin + Set Cinderling → `flame_adept`). If the id is missing or unknown, class resolution falls back to the best matching class or `Novice`.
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
- Resolution picks the matching class with the highest `tier`, then the largest total requirements, then file order. A hero's `defaultClass` is used when no requirement-based class is active; with no match at all the fallback is `Novice`.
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
- Demo data supplies four spirits (`cinderling`, `tidewisp`, `mosscap`, `zephyr`) and four summons (`cinder_burst`, `tidal_embrace`, `verdant_pulse`, `galewing`); only Cinderling is obtainable in the demo.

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

- `sprite` keys must exist as `enemy.<key>` assets in `data/art-manifest.json`. The demo records keep the three keys `moss_slime`, `gloom_bat` and `hollow_bellringer`. The manifest also registers the 96 Bogey pack monsters as `enemy.mon-b*` (`mon-b001-01` … `mon-b108-18`); they are selectable as `sprite` keys in the editor **Enemies** page but are not added to the demo story.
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

- `pages`: one or more pages shown one at a time with `Z`/click. `speaker` and `portrait` are optional (`portrait` keys are `portrait.<key>` assets in the art manifest; `null` hides the portrait).
- `choices`: each has `text`, optional `condition`, and a destination: `next` (another dialogue id or `null` to close) or `scene` (a scene id from `story.scenes`). Empty visible choices are skipped; if all are filtered out, the node behaves as text-only. A node without choices can use `next` or `scene` instead.
- Plain text placeholders: `{leader}` (leader's name) and `{gold}` (current gold). `formatDialogueTokens` replaces the placeholders while keeping lore links clickable.
- Lore markup `[[label|lore_id]]` in pages and choices becomes a gold clickable **lore term** in dialogue. Clicking it opens the in-game lore popup for that entry (with related links and backlinks); **Back · Esc** returns to the dialogue. Validation checks that every `lore_id` exists in `lore.json`. `dialogueLoreBacklinks()` in `src/engine/lore.ts` lists the dialogues that link to an entry, and the editor's Lore page shows them.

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
- `chapters`: id, title, summary, order and status (`complete`, `active`, `draft`). Scenes reference a chapter with `chapterId`.
- `quests` are informational in the game loop: the HUD shows the first step whose `doneFlag` is not set, or the completion text when all steps are done. Quest status lives in `state.quests[questId]` (`"active"` or `"complete"`), set by the `setQuest` script op. The demo marks `bell_below` complete in the boss scene.
- `rewards` (`gold`, `items: [{ itemId, count? }]`, `lore: [loreId]`) is edited and validated for every quest. The demo values are zero/empty, and the current game loop does not auto-grant rewards on `setQuest`; scenes grant their rewards with explicit script steps (`giveItem`, `addGold`, `unlockLore`).
- `scenes` carry metadata (`chapterId`, `order`, `summary`, `status`, `mapId`, `trigger`, `triggerFlag`, `links`, `characters`, `lore`, `prose`) and an executable `event` script.
- `links`: scene ids that this scene leads to. The editor's **Flow graph** tab draws these arrows; every linked id must exist. Demo flow: `opening → enter_depths, bellringer_fight`, `accept_quest → enter_depths`, `enter_depths → bellringer_fight`.
- `trigger`: `newgame` (the opening scene), `step` (map trigger), `interact`, or `custom` (called by another script). Map trigger entities set `sceneId` and usually `triggerFlag`.
- **Test play**: `/index.html?testplay=<sceneId>` starts a fresh new game and runs that scene's `event` first instead of `opening`. The editor's **Test play** button opens this URL in a new tab. `?testplay=opening` behaves like a normal start.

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

## lore.json

The world wiki, stored as `{ "entries": [ ... ] }` and loaded into `db.lore`. The demo has 13 linked entries covering all six categories.

```json
{
  "id": "larkspur",
  "title": "Larkspur",
  "category": "Places",
  "summary": "A quiet town in a green vale, known for its bell and its stubborn morning fog.",
  "tags": ["town", "larkspur vale"],
  "body": "Larkspur sits in a shallow vale where the north road bends toward the hills. Its people measure the day by [[the Sunken Bell|sunken_bell]], an old bronze bell that hangs in the belfry beneath the [[Old Aqueduct|old_aqueduct]].\n\nThe town is led by [[the Larkspur Council|larkspur_council]], though most business is settled over tea at [[the Copper Kettle|copper_kettle]] or a bowl of stew at [[the Wayfarer's Rest|wayfarer_rest]]."
}
```

| Field | Required | Meaning |
| --- | --- | --- |
| `id` | yes | Stable entry id (`snake_case`) used in links, `project.startLore`, `unlockLore` and quest rewards |
| `title` | yes | Shown in the list, entry header, backlinks and lore terms |
| `category` | yes | One of `Places`, `Factions`, `Elements & Gods`, `History`, `Items`, `Magic` |
| `summary` | no | One or two lines shown under the title |
| `tags` | no | String array; shown as chips and matched by search |
| `body` | no | Rich text (see below) |
| `related` | no | Optional extra lore ids shown under "Related" in the reader |

### Rich text

- Blank lines separate paragraphs. Single newlines inside a paragraph become spaces; long text wraps.
- `**text**` becomes **bold**.
- `[[label|lore_id]]` becomes a link: in dialogue a gold clickable term that opens the lore popup; in lore entries and the reader a clickable link that opens that entry. The label may be omitted with `[[lore_id]]` (the id is shown).
- Link ids are validated in lore `summary` and `body`, in dialogue pages and choices, in quest rewards and in NPC branches (`condition.lore`). Unknown ids are reported as errors by `validateProject` / `findBrokenLoreLinks`.

### Runtime behaviour

- Known lore is stored in `state.lore[entryId]`. At new-game setup (`createInitialState` in `src/engine/state.ts`) every id in `project.startLore` is set to `true`; `unlockLore` script steps also set entries in `state.lore`. The pause reader shows the entries in `db.lore` whose id is true in `state.lore`.
- Pause menu → **Lore** lists unlocked entries grouped by category, with a search box over title, category, tags, summary and body, a reader with links/related/backlinks, and "No unlocked entries match that search" when the filter is empty.
- `src/engine/lore.ts` provides `extractLoreLinks`, `loreBacklinks`, `dialogueLoreBacklinks`, `findBrokenLoreLinks`, `searchLore`, `collectLoreTags` and `findLoreEntry`.
- Entries locked in `state` are hidden in the pause reader. `startLore` entries are known from the first new game.

## npcs.json

NPC records, stored as `{ "npcs": [ ... ] }` and loaded into `db.npcs`. The demo has `maren` (Elder Maren), `tilda` (Tilda) and `bram` (Bram). Map entities named `npc_maren`, `npc_tilda` and `npc_bram` carry `npcId` so the game can match them.

```json
{
  "id": "maren",
  "name": "Elder Maren",
  "title": "Keeper of Larkspur",
  "pronouns": "she/her",
  "age": "late sixties",
  "appearance": "White hair under a slate-blue shawl, a lantern warm at her side…",
  "bio": "Elder Maren has kept Larkspur steady for thirty years…",
  "sprite": "elder",
  "portrait": "elder",
  "tags": ["elder", "quest", "council"],
  "home": { "mapId": "town", "x": 14, "y": 12, "facing": "down", "label": "Council Hall steps" },
  "schedule": [
    { "from": "06:00", "to": "12:00", "mapId": "town", "x": 14, "y": 12, "facing": "down", "activity": "Watches the plaza from the council steps" }
  ],
  "dialogue": {
    "default": "maren_offer",
    "branches": [
      { "condition": { "flag": "boss_down" }, "dialogue": "maren_after_boss" },
      { "condition": { "all": [ { "flag": "quest_accepted" }, { "notFlag": "boss_down" } ] }, "dialogue": "maren_waiting" }
    ]
  },
  "relationships": [
    { "npcId": "tilda", "relation": "trusted neighbor", "notes": "Shares tea and town news most mornings." },
    { "factionId": "larkspur_council", "relation": "Keeper and speaker", "notes": "Calls the council and keeps its records." }
  ],
  "shopId": null,
  "activity": { "kind": "quest", "id": "bell_below", "label": "The Sunken Bell", "description": "Maren asks the party to quiet the bell beneath the aqueduct." },
  "likes": ["quiet mornings", "herb tea", "honest answers"],
  "dislikes": ["the wrong bell", "haste"],
  "loreId": "larkspur"
}
```

| Field | Meaning |
| --- | --- |
| `id` | Stable NPC id; map entities link with `npcId`; sync creates entity `npc_<id>` when none exists |
| `name`, `title`, `pronouns`, `age`, `appearance`, `bio`, `tags` | Identity and writing notes |
| `sprite`, `portrait` | Art keys: `sprite` must be a `sprite.<key>` asset (validated); `portrait` is a `portrait.<key>` asset |
| `home` | `{ mapId, x, y, facing?, label? }`: map and tile where the NPC stands, and where it stays outside schedule hours. `mapId` must exist; x/y must be inside the map. |
| `schedule` | Optional rows `{ from, to, mapId, x, y, facing?, activity? }`. Times are `HH:MM` (24-hour). The first row where `from <= time < to` wins; otherwise `home` is used. Map ids must exist and coordinates must be inside the map. |
| `dialogue` | Either a dialogue id string (shorthand, used by Tilda/Bram) or `{ default?, branches?: [{ condition?, dialogue }] }`. Branches are checked in order; the first matching condition wins, then `default`. Dialogue ids must exist in `dialogues.json`. |
| `relationships` | Links to another NPC (`npcId`) or a faction lore entry (`factionId`), with `relation` and `notes`. Ids must resolve. |
| `shopId` | Optional shop id (`shops.json`) linked to the NPC |
| `activity` | Optional `{ kind: "shop" \| "inn" \| "quest" \| "side", id?, label?, description? }`. `shop`/`inn` ids must exist in `shops.json` / `project.inns`; a `quest` id must exist in `story.quests`. |
| `likes`, `dislikes` | String arrays for writing and future use |
| `loreId` | Optional personal lore entry (`lore.json`) |

### Runtime behaviour

- `src/engine/npcs.ts`: `findNpc(db, npcId)`, `npcDialogueFor(db, npc, state, now?)` (evaluates branches with flags, lore, variables and time of day), `scheduleAt(npc, now)`, `timeToMinutes`, `inTimeRange`, `describeNpcDialogue`.
- On the map, an entity with `npcId` uses the NPC record's `sprite` when drawing (`renderer.ts`) and the NPC record's chosen dialogue when the player talks to it (`field.ts`). If no record exists, the entity's own `sprite` and `dialogue` are used.
- Saving an NPC in the editor **syncs the map entity**: it creates/updates `npc_<id>` (or an entity with `npcId === id`) on the home map with the record's name, title, x, y, facing, sprite, portrait and resolved dialogue, and removes that entity from other maps. The save notice reports `Map entity synced on <map>`.
- The demo time of day comes from the game clock/day cycle; the default is `day`.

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

- `width` × `height` tiles of 32 px. `layers.ground`, `layers.detail` and `layers.overlay` are flat arrays in row-major order (`index = y * width + x`). Each cell is either `null` or a tile name from the tileset's `tiles` in the art manifest. `detail` and `overlay` draw over `ground`; overlay may contain decorative luminous tiles.
- `collision`: optional `height` × `width` matrix of `0`/`1` (or `true`/`false`). A `1` blocks walking; collision also comes from solid tile definitions in the manifest, from map objects/entities at runtime, and from gates, blocks, chests, signs, doors, save points and NPCs (see `isSolidAt` in `maps.ts`). `dark` enables the lighting pass with `ambient` opacity.
- `spawn` is the map's default entry point metadata, and `worldNode` is optional overview-map placement metadata. New games start at `project.start` (or at the scene's map when using `?testplay=`); no world map is drawn.
- The NPC editor's map picker reads `width`, `height`, tiles and collision/objects/entities from these files to draw the grid.

### Map object kinds (`objects`)

Objects can be interacted with or change collision when opened/active. Runtime flags live in `state.objects["<mapId>:<objectId>"]` and circuit latches in `state.circuits["<mapId>:<circuit>"]`.

| `kind` | Extra fields | Behaviour |
| --- | --- | --- |
| `torch` | `circuit` | `Z` toggles `lit`. In a circuit, all torches must be lit. Unlit torches do not light the room. |
| `crystal_switch` | `circuit` | Activated when hit by a Longbow arrow; latches `active` in runtime state. |
| `floor_switch` | `circuit` | Pressed while a `block` (or `lockedActive` state) sits on its tile. |
| `pressure_plate` | `circuit` | Like a floor switch, also pressed by the player standing on it. |
| `block` | — | Pushable one tile at a time; position is stored in runtime state. Cannot be pushed into solid tiles, objects, NPCs or other blocks. |
| `gate` | `circuit` or `keyId`, optional `setFlag`, `latch`, `label` | Blocks movement while closed. Circuit gates open when their circuit activates; key gates open with `Z` when the party holds `keyId` (the key is kept, not consumed). `label` is used in messages such as "the vault gate opens". |

Circuit rule (`recomputeCircuits`): all torches in the circuit must be lit; for non-torch controllers any one active controller (block on switch, player on plate, activated crystal) is enough. Gates with `latch` stay open afterward via `state.circuits`. Torches and floor switches in the demo:

- `hall_torches` (two torches → `gate_hall`, reliquary cache with 50 gold),
- `vault_gate` (floor switch with pushed block → `gate_vault`, Vault of Stone),
- `bow_gate` (crystal switch shot with arrow → `gate_bow`, Echo Bridge).

The belfry door is a key gate with `keyId: "belfry_key"`, `setFlag: "belfry_opened"`.

### Map entity kinds (`entities`)

Runtime flags live in `state.entities["<mapId>:<entityId>"]` (e.g. `opened` for chests, `hidden`, moved NPC coordinates). Entities are checked before objects on the facing tile, so an entity standing on a gate/object wins the interaction.

| `kind` | Fields | Interaction |
| --- | --- | --- |
| `npc` | `npcId?`, `name`, `title?`, `sprite`, `portrait?`, `facing?`, `dialogue` | `Z` opens the dialogue chosen by `pickDialogue` (a string id or `{ default, branches: [{ condition, dialogue }] }`). If the entity has an `npcId` that matches a record in `npcs.json`, the record's sprite and resolved dialogue (branches on flags, lore and time of day) take priority over the entity fields. NPCs block movement and are drawn with the sprite sheet. The NPC editor keeps this entity in sync with the NPC record. |
| `chest` | `label?`, `gold?`, `itemId?`, `count?`, `toolId?`, `spiritId?`, `spiritOwner?`, `setFlag?` | `Z` opens once, sets `setFlag`, grants contents and shows toasts. Opened chests draw open and stay empty. |
| `sign` | `label?`, `dialogueId` | `Z` runs the dialogue (multi-page text). |
| `door` | `label?`, `action: "shop" \| "inn"`, `shopId?`, `innId?`, or `dialogueId` | Shop/inn buildings open the corresponding modal; other doors run their dialogue (e.g. the Council Hall door). |
| `building` | `building: "<key>"`, `label?` | Art-only Y-sorted building (`building.shop_tilda`, `building.inn_bram`, `building.elder_hall`). The sprite door point sits on the door tile; walls block through the map `collision` grid and the roof art overlaps walkable tiles behind it. Solid, not interactable: `Z` on the door tile still reaches the `door` entity there. |
| `savepoint` | `label` | `Z` opens the waystone modal with both save slots (Save / Load per slot). Also drawn as a lit landmark. |
| `portal` | `label?`, `name?`, `description?` | Online delve gate (Larkspur hub camp, `portal_delve` at `(19,13)`). `Z` on the facing tile connects to the Colyseus delve server and joins a `DelveRoom`; when the server is off a toast explains how to start it and the single-player game continues. Solid; drawn with the `crystal_on` prop plus a palette ring and chevron (no new art). Generated delve maps use the same kind for their exit portal. |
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
- `flags`, `variables`, `lore` (map of unlocked entry ids), `quests` as described above; `spirits[spiritId]`, `tools[toolId]`, `equipmentBag[equipId]`, `keyItems[itemId]`, `inventory[itemId]`.

## Master palette (`data/palette.json`)

The target palette for Navi's unified art pack: 32 colours extracted from the current tileset and the seven walk sheets, with a note on what each colour is for. Read by the game (attached to the runtime manifest as `manifest.palette`), by `npm run style:check` and by the editor **Assets** page. Full rules and the slot table: [STYLE_GUIDE.md](STYLE_GUIDE.md).

```json
{
  "version": 1,
  "name": "Emberfall Master Palette — Navi art pack",
  "note": "The target palette for the unified Emberfall art pack.",
  "source": { "images": ["tilesets/verdant.png", "sprites/rin.png"], "method": "32-colour k-means clustering", "pixels": 128847, "uniqueSourceColours": 104361 },
  "outline": "#0f1031",
  "colors": [
    { "hex": "#0f1031", "name": "Abyss Ink", "family": "ink", "role": "Outline colour for every sprite, prop and icon; deepest shadow; map void" }
  ]
}
```

- `colors` is a non-empty list of `{ hex, name, family?, role }`. Hex values are lowercase `#rrggbb`, unique, and every colour needs a short `name` and `role` note.
- `outline` is optional, must be a palette hex, and is the single outline colour for all art (`#0f1031`).
- `version`, `name`, `note` and `source` are informational; `source` records where the colours came from (images, method, pixel counts).
- The editor does not save this file (edit it by hand); the Assets page shows the palette strip and per-image off-palette counts. `validateProject` reports palette errors under file `palette.json`; a missing palette is a warning there and an error in `style:check`.
- When the palette changes, every code-drawn colour in the game follows it: the renderer/overlay helpers in `src/engine/palette.ts` resolve shadows, glows, the flat fallbacks and the battle frame fallback through `manifest.palette`.

## Art manifest (`data/art-manifest.json`)

The canonical list of every image asset. See [ART_SPEC.md](ART_SPEC.md) for the full schema, sizes, grids, anchors and artwork rules. Summary:

```json
{
  "version": 2,
  "tileSize": 64,
  "assets": {
    "sprite.rin": {
      "kind": "sprite", "key": "rin", "label": "Rin", "path": "/assets/sprites/rin.png",
      "frameWidth": 32, "frameHeight": 48, "columns": 4, "rows": 4, "frameCount": 16,
      "rowOrder": ["down", "left", "right", "up"], "animFrames": [0, 1, 2, 3],
      "anchor": { "x": 0.5, "y": 1 }
    },
    "enemy.ember_wisp": {
      "kind": "enemy", "key": "ember_wisp", "label": "Ember Wisp",
      "path": "/assets/sprites/enemies/ember_wisp.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 4, "rows": 1, "frameCount": 4,
      "col": 0, "row": 0, "scale": 1.5,
      "idleFrames": [0, 1], "attackFrames": [0, 1, 2, 3],
      "anchor": { "x": 0.5, "y": 0.5 }
    },
    "enemy.mon-b001-01": {
      "kind": "enemy", "key": "mon-b001-01", "label": "Cloudmite Pup", "tier": "Common",
      "path": "/assets/sprites/enemies-bogey/enemies-bogey-01.png",
      "frameWidth": 64, "frameHeight": 64, "columns": 4, "rows": 2, "frameCount": 1,
      "col": 0, "row": 0, "scale": 1.5, "anchor": { "x": 0.5, "y": 0.5 }
    }
  }
}
```

- Asset ids are `"<kind>.<key>"` with kinds `tileset`, `bg`, `sprite`, `portrait`, `prop`, `building`, `icons`, `enemy`, `ui`, `image`. Data files use the key only. With Navi's unified art pack the manifest has **139 assets** across **40 images**: 1 tileset (48 tiles), 1 battle background (`bg.battle`), 7 sprites, 7 portraits, 16 props, 3 buildings (`building.*`, with an `art` crop rect and door `anchor`), 2 icon sheets (`icons.items` mapped to Navi's draft icon order, `icons.commands`), 99 enemies (3 animated demo enemies using `sprites/enemies-anim/` + 96 Bogey `mon-b*`), 1 static reference image (`image.enemies-demo` = `sprites/enemies.png`) and 2 UI images (title + battle frame). `data/palette.json` also carries Navi's `items_order_draft` and `commands_order` notes.
- **Backgrounds (`bg`):** one full image per asset (`columns: 1`, `rows: 1`, `frameCount: 1`). `bg.battle` is `/assets/bg/battle.png`, 960×640, drawn behind enemies and party in battle (logical 480×320 stage at `PIXEL_SCALE = 2`).
- **Icon sheets (`icons`):** square cells with `frameCount = columns × rows` and a `slots` list of names in grid order. Cell index = slot position; `col = index % columns`, `row = floor(index / columns)`. `icons.items` (`/assets/icons/items.png`, 512×256, 8×4 of 64×64) maps the 16 item/equipment/tool ids (`herb` … `longbow`) in cells 0–15; `icons.commands` (`/assets/icons/commands.png`, 512×64, 8×1 of 64×64) maps `attack`, `ability`, `item`, `tool`, `spirit`, `summon`, `defend`, `flee`. The game looks icons up **by name** (`src/engine/icons.ts`, `src/game/icons.ts`) and draws a flat palette block when a slot or file is missing.
- **Battle UI frame:** `ui.battle-frame` is `/assets/ui/battle-frame.png`, 960×640, a full-stage overlay with a transparent centre, drawn behind the battle HUD panels. `ui.title` is `/assets/ui/title.png`, 960×640.
- **Walk sheets:** `columns` = frames per direction, **2–16**; `rows` must be **4** (`down`, `left`, `right`, `up`). `frameCount` = `columns × 4`. An 8-frame sheet is 256×192 with `columns: 8`, `frameCount: 32`. `animFrames` is optional; when absent every column is a walk frame. One walk cycle always takes 320 ms (`src/engine/animation.ts`).
- **Single-frame enemies:** `frameCount: 1` with `col` and `row`; the cell is drawn as before in idle and on attack.
- **Animated enemies:** `frameCount > 1` across a row (`col + frameCount <= columns`), or `frames: [{ col, row }, …]` with `frames.length === frameCount`. `idleFrames` and `attackFrames` are optional lists of frame indices (`0 … frameCount-1`); all frames loop while idle (320 ms per frame) and play once on attack (90 ms per frame) when not restricted. `tier` is an optional display string used by the editor's tier filter (Bogey pack: Common, Uncommon, Rare, Epic, Legendary, Mythic). See [ART_SPEC.md](ART_SPEC.md#8-enemy-sheets--spritesenemiespng-and-spritesenemies-bogey).
- The server derives the runtime manifest (`tilesets`, `backgrounds`, `sprites`, `portraits`, `props.tiles`, `icons`, `enemies`, `ui`, and `palette` when `data/palette.json` exists) with `buildRuntimeManifest(art, palette)` in `scripts/lib/art-manifest.mjs`; `/api/project` returns it as `manifest` and also returns the raw `artManifest` and `data.palette`. Sprite `animFrames`, enemy `frames`/`idleFrames`/`attackFrames` and `tier` are passed through for the renderer and editor. Each `icons[key]` runtime entry has `src`, `frameWidth`, `frameHeight`, `columns`, `rows`, `frameCount`, `slotNames` and `slots[name] = { index, col, row }`; `backgrounds[key]` has `src` and frame size.
- `checkArtManifest()` validates files, pixel sizes, grids, anchors, tile indices, prop/enemy cells, sprite columns (2–16) and rows (4), enemy frame layouts (`frames`, `idleFrames`, `attackFrames`, `tier`), `bg` single-image grids (`1×1×1`), `icons` square cells with `frameCount = columns × rows` and a valid `slots` list (unique non-empty names without spaces, at most one per cell; empty is a warning) and untracked images (warning). The editor's **Assets** page edits and syncs this file; `npm run art:check` validates it from the CLI and `npm run art:sync` registers untracked images.
- `styleMode` (top level of `data/art-manifest.json`): `"pixel"` (strict 32-colour palette check) or `"32bit"`. The live manifest uses `"32bit"`: textured shading and richer colours are allowed while structural errors such as size/grid still fail. The CLI flag `--mode pixel` / `--mode 32bit` overrides it for one run.
- The live manifest uses `tileSize: 64`, `frameWidth`/`frameHeight` 64 for the tileset, `scale: 0.5` for 64×96 character sheets and 64px props/buildings, and 128px cells for enemies (`cell`/`frameWidth` 128). The renderer reads `frameWidth`/`frameHeight`, `columns`, `rows`, `scale` and `tileSize`; the runtime default stays 32×32 only when a manifest does not declare a value. For 32-bit art keep frames square to the declared `tileSize`; sprites use 4 rows with `rowOrder` as long as `columns × frameWidth` and `rows × frameHeight` match the PNG.
- `checkStyle({ assetsDir, dataDir, artManifest?, palette?, mode? })` in `scripts/lib/style-check.mjs` (CLI `npm run style:check`, `--json` for JSON) scans every PNG under `public/assets/`. Errors (exit 1): missing/invalid palette, wrong size/grid, unregistered image. Warnings: off-palette colours, smooth gradients, mixed pixel density, soft edges, outline colour not `#0f1031`. In `32bit` mode the colour, texture and outline warnings are suppressed; size/grid/palette-file errors remain. It returns `{ ok, errors, warnings, images: [{ rel, assetId, width, height, opaquePixels, uniqueColours, offPalettePixels, offPalettePct, topOffPalette, gradientPct, flatBlockPct, paintedBlockPct, semiAlphaPct, outlineHex, darkEdgeShare, outlineMatches, findings }], palette, summary }`. Thresholds are exported as `STYLE_THRESHOLDS`; see [STYLE_GUIDE.md](STYLE_GUIDE.md#9-checking-style).
- Icon slot coverage: `validateProject` warns when an id in `items.json`, `equipment.json` or `tools.json` has no slot in `icons.items`, or a battle command has no slot in `icons.commands`.
- The old generated placeholder PNGs live outside the served path in `art-fallback/`; `npm run art:restore-fallback` copies them back to `public/assets/` and checks the manifest.
- If `art-manifest.json` is missing or invalid JSON, the server falls back to `data/manifest.json` (the legacy Stage 1 shape: `tilesets`, `sprites`, `portraits`, `props`, `enemies`, `ui`, `audio`). The legacy file is otherwise unused by the editor.

## Validation, round trip and server API

`scripts/lib/project-checks.mjs` is shared by the server, the editor and the tests.

- `validateProject({ dataDir, assetsDir })` checks every JSON file: JSON syntax, required ids and envelopes, duplicate ids, the master palette (`palette.json` structure), icon slot coverage (`icons.items` for items/equipment/tools, `icons.commands` for the 8 battle commands — warnings), characters (`portrait`/`sprite` in the art manifest, `defaultClass`, `learnset` abilities, `startingEquipment` ids), classes (requirements, multipliers, ability ids), abilities, items, equipment, tools, enemies (each `sprite` must be a registered `enemy.<key>` in the art manifest), encounters, shops, spirits, summons, dialogues (speaker/portrait, `next`/`scene`/choice targets, lore links), story (chapters, scene ids, chapter/character/lore/links targets, quests, steps, rewards, variable names, script op ids and fields), lore (unique ids, categories, link targets), NPCs (sprite/portrait, home map and tile, schedules, dialogue ids, branch conditions, relationships, activity and shop ids, lore ids), `project.json` (`start` map/tile/party/items/tools, `inns`, `startLore`), and all maps (tileset, layer sizes, tile names, collision size, entity/object/warp targets, trigger scenes, and trigger `marker` enemy keys in the art manifest). Results are `{ ok, errors: [{ severity, file, field, message }], errorsByFile, filesChecked, summary: { errors, warnings, files } }`.
- `validateDataName({ dataDir, assetsDir, name })` validates one file and its cross-references; it is returned after each `PUT /api/data/:name`.
- `roundTripData({ dataDir })` loads every JSON file under `data/`, writes it with the same 2-space writer the editor uses, reloads it and deep-compares the value. It returns `{ ok, files, passed, failed, results: [{ file, ok, bytes, message }], ranAt }`. The demo has 22 files (including `palette.json` and `combat.json`) and passes 22/22.

| Endpoint | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok, stage: 2, mode, editor: "/editor.html" }` |
| `GET /api/project` | `{ project, manifest, artManifest, data, maps }` used by the game |
| `GET /api/data/:name` | Raw stored JSON for a top-level data name (`lore`, `npcs`, `art-manifest`, `story`, …, or `maps/<id>`) |
| `PUT`/`POST /api/data/:name` | Validate and write JSON; responds `{ ok, saved, validation }` where `validation` is the report for that file |
| `GET /api/assets` | `{ ok, files, images: [{ rel, path, size, bytes }] }` for every image under `public/assets/` |
| `POST /api/assets/upload?path=<rel>` | Binary image body; writes `public/assets/<rel>` and returns `{ ok, rel, path, bytes, size }` |
| `PUT`/`POST /api/assets/:rel` | Same as upload for an asset-relative path |
| `POST /api/assets/sync` | Register untracked images in `art-manifest.json` and return `{ ok, added, manifest, check }` |
| `GET /api/checks` | `validateProject` report plus `artCheck` (`checkArtManifest`), `styleCheck` (`checkStyle`) and `palette` (`data/palette.json`); `ok` is true when both the data report and the style check pass |
| `POST /api/checks/roundtrip` | Runs `roundTripData` and returns its report |
| `GET /api/meta` | Supported art kinds, image extensions, image list and whether the art manifest loaded |

`?testplay=<sceneId>` on `/index.html` starts a new game and runs that scene first instead of `opening`. This is used by the editor's **Test play** button.

For the editor workflow see [WORLD_BUILDING.md](WORLD_BUILDING.md). For art see [ART_SPEC.md](ART_SPEC.md). For the one style, palette and slot table see [STYLE_GUIDE.md](STYLE_GUIDE.md).
