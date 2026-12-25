# World Building Guide — Aurelith Editor (Stage 2)

This guide shows how to build the world of **Emberfall** with the desktop editor: heroes and classes,
story scenes, lore, NPCs, enemies, and art. The editor writes plain JSON files under `data/`. The game
reads those files directly, so a change saved in the editor is live on the next page load or test play.

No coding is needed. The same server hosts the game and the editor.

![Characters page](screenshots/editor-characters.jpg)

## 1. Open the editor

```bash
npm install
npm run editor       # builds when needed, starts the server, opens /editor.html
```

If you already ran `npm start`, open **<http://localhost:4173/editor.html>** directly. The server prints
both URLs at startup:

```
  Game:    http://localhost:4173
  Editor:  http://localhost:4173/editor.html
```

On the title screen of the game there is also an **Open Editor** link. The editor works in the same
browser URL as the game, with hash routes:

| Page | URL |
| --- | --- |
| Characters | `/editor.html#/characters` |
| Classes | `/editor.html#/classes` |
| Story | `/editor.html#/story` |
| Lore | `/editor.html#/lore` |
| NPCs | `/editor.html#/npcs` |
| Enemies | `/editor.html#/enemies` |
| Assets | `/editor.html#/assets` |
| Project checks | `/editor.html#/checks` |

For development with hot reload use `npm run dev` and open `http://localhost:3000/editor.html`.

### Saving model

- Each page edits the shared in-memory project. The top bar shows **✓ All changes saved** or
  **● Unsaved: characters, npcs** and the **Save changes** button saves every changed file.
- A page **Save** button saves only that page's file (for example **Save character** writes
  `data/characters.json`). The green notice under the button shows the saved path, the validation
  result, and any error with its field (for example `base.atk: must be a number`).
- Saving writes readable, 2-space JSON. If validation finds a problem in that file, the file is still
  written (so work is not lost) and the notice lists the errors to fix. **Project checks** shows all
  errors across the project.
- The browser warns you before closing a tab with unsaved changes.
- Every saved file keeps its id references. Renaming an id (for example a character id) can break links;
  use **Project checks** after renaming.

## 2. Characters

The **Characters** page lists the party roster and edits one hero at a time.

![Characters page](screenshots/editor-characters.jpg)

What you can edit:

- **Hero ID** — permanent id used by saves and scenes (set it when the hero is new).
- **Name**, **Title**, **Bio** — shown in dialogue, menus and class lists.
- **Element affinity** — `ember`, `tide`, `moss` or `gale`.
- **Default class** — the class the hero uses when no Aetherling spirit requirement is active.
  (In the demo, Rin is `wanderer`, Mira `tidecaller`, Tobin `stoneward`, Sable `emberkin`.)
- **Portrait key / Sprite key** — chosen from the art manifest keys. New art keys appear here after
  they are uploaded or synced in **Assets**.
- **Base stats** and **Growth per level** for Max HP, Max PP, ATK, DEF, SPD and LUCK.
- **Starting equipment** — weapon, armor and accessory by id, plus field abilities and innate
  abilities if present on the record.
- **Learned abilities by level** — add rows with the level and ability id.
- **Stat preview** — pick a level (1–30) to see the computed stats before class, equipment and spirit
  bonuses. The preview updates as you type. For example, Rin with base ATK 30 shows ATK 30 at level 1
  and ATK 38 at level 5 (growth +2 per level).
- **New hero** creates a draft character so you can fill in the fields.

Press **Save character**. The notice confirms `Saved data/characters.json` and the JSON file is updated.
The game uses the new values the next time a new game starts (old saves keep the party state they stored).

## 3. Classes

The **Classes** page shows every class and how elemental spirits change a hero's class.

![Classes page](screenshots/editor-classes.jpg)

- The **Spirit → class mapping** card at the top lists each class with the elemental spirits (Aetherlings)
  that trigger it, the hero it belongs to (`any` or a hero id), and the tier.
- Select a class in the list to edit its **id**, **name**, **character**, **tier**, **requirements**
  (for example Ember 1 for Flame Adept, Tide 1 for Wave Sage, Moss 1 for Root Knight, Gale 1 for
  Storm Dancer, or two elements for the tier 2 classes), **stat multipliers**, **flat bonuses**,
  **granted abilities** and **description**.
- A class triggers when the hero has enough **Set** Aetherling spirits of each required element. With no
  active requirements, the hero's **Default class** from the Characters page is used. For example, Rin
  starts as **Wanderer**; when **Cinderling** (ember) is Set on her, she becomes **Flame Adept** and gains
  **Flare**.
- Press **Save class** to write `data/classes.json`.

## 4. Story

The **Story** page has four tabs: **Scenes**, **Chapters**, **Quests** and **Flow graph**.

![Story page](screenshots/editor-story.jpg)

### Scenes and the event-script builder

Pick a scene on the left (the demo has `opening`, `enter_depths`, `bellringer_fight`, `accept_quest`,
`shop_copper_kettle`, `rest_wayfarer`). The editor shows:

- **Scene record** — id, title, chapter, order, status (`complete`, `active`, `draft`), map, trigger
  (`newgame`, `step`, `interact`, `custom`), trigger flag, characters, lore and prose notes.
  **Leads to** checkboxes link this scene to later scenes; these links draw the flow graph and are
  validated.
- **Event script** — an ordered list of steps. **Add step** appends a step, the up/down/remove buttons
  reorder or delete it, and the fields change with the chosen command.

| Command | Fields | What it does in the game |
| --- | --- | --- |
| `say` | dialogue id | Plays a dialogue (pages, choices, portrait) |
| `move` | entity id, dx, dy, wait | Moves a map entity (e.g. `npc_maren`) by tiles |
| `wait` | ms | Pauses the script |
| `giveItem` | item / equipment / tool id, count | Gives an item, piece of gear, tool or spirit |
| `setFlag` | flag | Sets a story flag to true |
| `startBattle` | encounter id | Starts a battle; the script continues only on victory |
| `openShop` | shop id | Opens a shop |
| `openInn` | inn id | Opens an inn rest |
| `addGold` | amount | Adds or removes gold |
| `removeItem` | item id, count | Takes items away |
| `setVar` | variable, value | Sets a numeric story variable |
| `setQuest` | quest id, status (`active` / `complete`) | Starts or completes a quest |
| `unlockLore` | lore entry id | Adds a lore entry to the journal |
| `healParty` | — | Restores the whole party |
| `warp` | map id, x, y, direction | Moves the party to a tile on another map |
| `toast` | text | Shows a short message on the map |
| `if` | condition JSON, then steps, else steps | Runs steps conditionally |
| `choice` | prompt, options (JSON) | Asks the player and runs the chosen branch |
| `end` | — | Stops the script |

Press **Save scene**. **Test play** saves the story file and opens the game in a new tab at
`/index.html?testplay=<sceneId>`. The game starts a fresh party and runs that scene first instead of
the opening scene, so you can test a scene without walking through the whole demo. For example,
`?testplay=enter_depths` runs the step scene script (sets `entered_dungeon`, shows the toast and ends)
and then lets you play normally. `?testplay=opening` plays the normal opening.

### Chapters

**Chapters** lists the story chapters with id, title, order, status and summary. Chapters group scenes;
scene `chapterId` references a chapter.

### Quests

**Quests** edits a quest's id, title, summary, status, steps (each with a label and a **done flag**)
and rewards (gold, items, lore). The HUD shows the first step whose `doneFlag` is not set, or the
completion text when every flag is set. `setQuest` marks the quest complete. Rewards are saved and
validated; the demo scenes grant their actual rewards with script steps (`giveItem`, `addGold`,
`unlockLore`), so add those steps to a scene if the quest should grant items when it finishes.

### Flow graph

**Flow graph** draws every scene as a card with its trigger type, map and outgoing links. Gold arrows
follow **Leads to** links; blue dashed lines show a link back or within the same column. Click a node
to jump to that scene in the **Scenes** tab.

## 5. Lore (the in-game world wiki)

The **Lore** page has three columns: the entry list, the entry editor, and the **In-game reader preview**.

![Lore page](screenshots/editor-lore.jpg)

### Write entries

- **Entry ID** — used in links (for example `sunken_bell`). Keep it stable once linked.
- **Title**, **Category** (one of **Places**, **Factions**, **Elements & Gods**, **History**, **Items**,
  **Magic**), **Tags** (comma separated) and **Summary**.
- **Body** — rich text with:
  - blank lines for paragraphs,
  - `**text**` for **bold**,
  - `[[label|lore_id]]` for a link to another lore entry. In the editor preview this is a clickable
    chip; click it to jump to the target entry.
- The **Insert link** helper at the bottom of the editor inserts a link for a chosen entry into the body.
- **Backlinks** under the preview show which lore entries and which dialogues link to this entry.
- **New entry** creates `new_entry` (or `new_entry_1`, etc.) so you can write a fresh page.

The demo data has 13 linked entries covering all six categories: `larkspur`, `old_aqueduct`,
`larkspur_council`, `bell_wardens`, `four_elements`, `aetherlings`, `sunken_bell`, `hollow_bellringer`,
`copper_kettle`, `wayfarer_rest`, `larkspur_longbow`, `belfry_key`, `cinderling`.

Press **Save entry**. The notice confirms `Saved data/lore.json`. Unknown link targets and unknown
categories are reported by validation.

### Links in dialogue

The same `[[label|lore_id]]` markup works in dialogue pages and choices. Examples in the demo:
`opening_narration`, `maren_opening`, `maren_offer`, `maren_after_boss`, `tilda_greeting`,
`bram_greeting`. The dialogue box shows the label as a gold clickable term.

### In the game

![In-game lore reader](screenshots/editor-game-lore.jpg)

- **Start lore** — `project.startLore` lists entries the party knows at the start of a new game
  (`larkspur`, `sunken_bell`, `aetherlings` in the demo). Scripts can unlock more with `unlockLore`.
- **Clickable terms** — in dialogue, click a gold term to open the lore popup. It shows the entry,
  its linked entries and its backlinks. **Back · Esc** closes the popup and returns to the dialogue.
- **Pause menu → Lore** — the World Wiki tab shows unlocked entries, a search box (title, category,
  tags, summary and body), the full entry with clickable links, and backlinks.
- Entries that are not unlocked stay hidden in the pause reader until a script grants them.

## 6. NPCs

The **NPCs** page edits NPC records. The demo has three: **Elder Maren** (`maren`), **Tilda** (`tilda`)
and **Bram** (`bram`).

![NPCs page](screenshots/editor-npcs.jpg)

### Identity and appearance

Edit id, name, title, pronouns, age, tags, appearance, biography and personal lore entry (`loreId`).
Choose **Sprite key** and **Portrait key** from the art manifest keys; the previews update at once.

### Home and map placement picker

- **Home map** selects the map (for example `town` or `dungeon`), and the map picker shows that map's
  grid with walls, props and NPC pins. Click any tile to set the NPC's **home x/y**, or type the
  coordinates. The gold pin marks the home tile; existing NPCs show as grey pins.
- **Home facing** and **Home label** describe where the NPC usually stands.
- When you save, the editor syncs the map entity: it creates or updates the entity `npc_<id>` (or an
  existing entity with `npcId` equal to the NPC id) on the home map and removes that entity from other
  maps. The notice says **Map entity synced on town**. The game draws the sprite from the NPC record and
  uses the NPC record's dialogue.

### Schedule by time of day

Add rows with **From** and **To** times (`HH:MM`, 24-hour), map, x/y, facing and an activity note.
A row covers the half-open range `from` to `to`; the first matching row at the current time of day wins.
Outside every range the NPC stays at **home**. An NPC can move to another tile or map during its
schedule.

### Dialogue branches

- **Default dialogue** is the dialogue id used when no branch matches.
- **Branches** are checked in order. Each branch has a condition and a dialogue id:
  - **If flag is set** — for example `boss_down`;
  - **If flag is NOT set** — for example `quest_accepted`;
  - **If lore is known** — a lore entry id;
  - **Time of day** — `any`, `day`, `dusk` or `night`.
- The editor combines the fields of one branch with AND: setting **If flag is set** `quest_accepted`
  and **If flag is NOT set** `boss_down` produces
  `{ "all": [ { "flag": "quest_accepted" }, { "notFlag": "boss_down" } ] }`. For an `any` condition or
  a numeric `variable` condition, edit the condition object in `data/npcs.json` by hand; the editor shows
  the first flag, not-flag, lore and time fields it finds.
- The **Dialogue tree** preview shows the pages that play for the default line and for each branch,
  with clickable lore terms highlighted. Edit the dialogue text itself in `data/dialogues.json`
  (see [DATA_FORMATS.md](DATA_FORMATS.md#dialoguesjson)).
- Tilda and Bram store a plain dialogue id as a shorthand when they have no branches; the editor
  accepts both forms and saves the object form after you edit the default line.

In the game, talking to an NPC uses the record's dialogue and branches with the current flags, lore,
variables and time of day. When an NPC has no record, the map entity dialogue is still used as a
fallback.

### Relationships, shop or side activity, likes and dislikes

- **Relationships** — link the NPC to another NPC (`npcId`) or a faction lore entry (`factionId`),
  with a relation label and notes.
- **Shop or side activity** — pick a kind (`shop`, `inn`, `quest` or `side`), then the linked shop,
  inn, quest or activity id, a label and a description. For example Tilda has shop `copper_kettle`,
  Bram has inn `wayfarer_rest`, and Maren has quest `bell_below`. A `shopId` field links a shop
  directly.
- **Likes** and **Dislikes** — comma-separated lists for character writing and future use.

Press **Save NPC** to write `data/npcs.json` and sync the map entity. The game shows the edited name,
sprite, position and dialogue immediately after a reload or test play.

## 7. Enemies

The **Enemies** page edits the enemy records in `data/enemies.json` and lets you pick any registered
enemy sprite from `data/art-manifest.json`. The demo has three enemies: **Moss Slime** (`moss_slime`),
**Gloom Bat** (`gloom_bat`) and the boss **The Hollow Bellringer** (`hollow_bellringer`).

![Enemies page](screenshots/editor-enemies.jpg)

### Enemy record

- The **roster** on the left lists the three demo enemies with their sprite preview. Select one to
  edit it, or press **+ New enemy** to create a draft record.
- The record fields are **Name**, **Element** (`ember`, `tide`, `moss`, `gale`), **Level**, **EXP**,
  **Gold**, **Max HP**, **ATK**, **DEF**, **SPD** and **Description**. The **Enemy id** is fixed when
  the record is created (it is used by encounters and map triggers).
- The header chips show the selected sprite key, the art `tier` of that sprite (for example `Common`
  for a Bogey monster) and `Boss` for a boss record.
- A new enemy gets valid starting values (level 1, the first unused name and a free id) so it passes
  validation as soon as you save it.

### Enemy sprite picker

- The **Enemy sprite picker** shows **every registered enemy** in the art manifest: the 3 demo
  enemies, the **96 Bogey pack monsters** (`enemy.mon-b*`) and any other animated enemy sheet.
- Each option shows a preview of its cell, the monster name, the sprite key and its tier badge.
  The counter reads `99 of 99 registered enemies` with the demo art.
- **Search** matches name, key, tier or sheet path (for example `Cloudmite`, `mon-b001-01`, `Mythic`
  or `bogey-01`). The **tier** list filters Common, Uncommon, Rare, Epic, Legendary and Mythic.
- The preview line under the picker shows the selected sprite key, its label and where else it is
  used (another enemy record or a map trigger marker).
- Picking a sprite only changes the record's `sprite` key. It does **not** add the monster to the
  demo story, and it does **not** change the three demo enemies unless you edit them.

Press **Save enemy** to write `data/enemies.json`. To meet a new enemy in battle, add its id to an
encounter in `data/encounters.json` (see [DATA_FORMATS.md](DATA_FORMATS.md#enemiesjson-and-encountersjson)).

## 8. Assets

See [ART_SPEC.md](ART_SPEC.md) for sizes, layouts, anchors and the manifest schema.

![Assets page](screenshots/editor-assets.jpg)

- The grid lists every image under `public/assets/` (34 in the demo: Navi's art pack, including the 12
  Bogey sheets `sprites/enemies-bogey/enemies-bogey-01.png` … `-12.png`, plus the 4 new slot files
  `bg/battle.png`, `icons/items.png`, `icons/commands.png` and `ui/battle-frame.png`) with its preview,
  pixel size, file size, manifest asset ids and style badges from `npm run style:check`. Each Bogey
  sheet card lists its 8 `enemy.mon-b*` assets and the tier usage line.
- The **Master palette** card shows the 32 colours of `data/palette.json` as a swatch strip (hover for
  hex, name and role) with the outline colour and the style check summary (errors, warnings, images
  with off-palette colours).
- Each image card shows its **off-palette share** (`0% off-palette` … `100% off-palette`), the dark
  **outline colour** found on its edges (`outline #0f1031` when it matches the palette outline) and
  style flags: `gradient`, `mixed density`, `soft edges`. These are warnings, not errors, until
  Navi's unified pack lands.
- New slot usage lines: `bg.battle` = battle scene background; `icons.items` = 16 of 16 item,
  equipment and tool entries mapped; `icons.commands` = 8 battle command slots; `ui.battle-frame` =
  battle UI frame overlay.
- The **Used by** chips show where each image is used, for example "Hero portrait: Rin",
  "Hero sprite: Rin, follower, battle", "Tileset for town and dungeon" or "Title backdrop".
- Search by file, asset id or usage text.
- **Upload / replace** takes a path under `public/assets/` and an image file. **Upload file** saves the
  image, adds any new asset to `data/art-manifest.json`, re-checks the manifest and refreshes the grid
  and preview. **Replace** on a card overwrites that image file while keeping its manifest asset id.
- **Sync manifest** registers images that were copied into `public/assets/` outside the editor.
- The **Manifest status** chip reports the result of the art check (`Manifest OK` or the error count).

## 9. Project checks

![Project checks page](screenshots/editor-checks.jpg)

- **Validation** checks all 26 JSON files (characters, classes, abilities, items, equipment, tools,
  enemies, encounters, shops, spirits, summons, lore, NPCs, dialogues, story, project, maps,
  art-manifest, legacy manifest and `palette.json`). Errors are grouped by file and field, for example
  `npcs.json · dialogue.default: Unknown dialogue "…"`. Fix the listed field in its page and refresh.
  It also warns when a data item/equipment/tool id has no slot in `icons.items` or when a battle
  command has no slot in `icons.commands`.
The map picker lists all six maps (`town`, `dungeon`, `road`, `wilds`, `mosswood`, `reedmere`) from `data/maps/`.
- **Round trip** loads every JSON file, saves it again through the same writer the editor uses,
  reloads it and compares it to the original. The result table lists each file as `pass` or `fail`.
  The demo passes **26 of 26 files**.
- **Art manifest** compares `data/art-manifest.json` with the files in `public/assets/`: assets
  checked, images on disk, errors and warnings.
- **Style check** shows `data/palette.json` versus every PNG: palette colours and outline, images
  scanned, images with off-palette pixels, smooth gradients, mixed pixel density, soft edges and a
  consistent dark outline. Errors block the check (missing palette, wrong size, wrong grid,
  unregistered image); off-palette colours and style flags are warnings. Run `npm run style:check` for
  the full per-image report.
- **Refresh** reloads the checks from the server.

The same checks are available from the command line:

```bash
node scripts/art-manifest.mjs --check   # or: npm run art:check
curl http://localhost:4173/api/checks
```

## 10. Common tasks

### Add a lore entry and link it from dialogue

1. **Lore → New entry**. Set a clear id (for example `lantern_road`), title, category and body.
   Add `[[Larkspur|larkspur]]` to link back to town lore.
2. **Save entry**. Check the **Backlinks from lore** card.
3. Open `data/dialogues.json` and add `[[the Lantern Road|lantern_road]]` to a dialogue page (or ask a
   writer to do it), then run **Project checks** to confirm the link target exists.
4. Add the id to `project.startLore` if the party should know it from the start, or use an `unlockLore`
   script step.
5. Start a new game or use **Test play** on a scene with that dialogue, click the gold term, and check
   the popup.

### Give an NPC a new dialogue branch after a quest

1. **NPCs → choose the NPC**. Set **Default dialogue** (for example `maren_offer`).
2. **Add branch**. Set **If flag is set** to `boss_down` and choose `maren_after_boss` as the dialogue.
   Add another branch for `quest_accepted` with **If flag is set** `quest_accepted` and **If flag is NOT
   set** `boss_down`, dialogue `maren_waiting`. Put the `boss_down` branch above the `quest_accepted`
   branch so it wins first.
3. **Save NPC**. The preview dialogue tree lists each branch and its lore terms.
4. **Test play** the `bellringer_fight` scene (or play from the start) and talk to the NPC to see the
   branch change after the flag is set.

### Move an NPC to a new home tile

1. **NPCs → choose the NPC**. In the map picker, click the new tile. The pin and x/y fields update.
2. **Save NPC**. Look for **Map entity synced on <map>** in the notice.
3. **Test play** any scene, walk to the new tile and talk to the NPC. The old tile is now empty.

### Change the class a spirit triggers

1. **Classes → choose a class** (for example `flame_adept`).
2. Change **Requirements** (for example Ember 1) or **Multipliers**, and check the **Spirit → class
   mapping** card at the top.
3. **Save class**. Start a battle or a new game with that spirit Set on the hero and confirm the class
   name and stats change.

### Replace hero art

1. Prepare a 128×192 walk sheet (4 frames per direction) and/or a 96×96 portrait (see
   [ART_SPEC.md](ART_SPEC.md)). An 8-frame walk sheet is 256×192 and needs `columns: 8`,
   `frameCount: 32` in `data/art-manifest.json`.
2. **Assets → Replace** on `sprites/rin.png` and/or `portraits/rin.png`.
3. Confirm the card shows **Manifest OK** and open the game to check the map sprite, dialogue portrait
   and pause menu.

### Create a new enemy with a Bogey monster

1. **Enemies → + New enemy**. Give it a **Name** and pick stats.
2. In the **Enemy sprite picker**, filter **tier** = `Mythic` (or search `bogey-01`) and click a
   monster preview. The sprite key and label update under the picker.
3. Press **Save enemy**. The new record is written to `data/enemies.json`; the three demo enemies stay
   unchanged. Check the new enemy id in **Project checks** if you want to use it in an encounter.

### Restore the old placeholder art

The live art is Navi's pack. The old generated placeholder PNGs are kept in `art-fallback/` (outside
`public/assets/`). Run `npm run art:restore-fallback` to copy them back over `public/assets/` and run
the art check. The 12 Bogey sheets and their 96 entries stay in place.

## 11. Troubleshooting

| Symptom | Fix |
| --- | --- |
| Save notice lists an error | Read the field name in the notice, fix it, and save again. **Project checks** shows the same error with its file. |
| "Unknown dialogue" | Add the dialogue to `data/dialogues.json` first, then select it again. |
| Link in lore preview is not clickable | Use `[[label|entry_id]]` with a pipe. Validation reports unknown `entry_id` values. |
| NPC does not appear at the new tile | Save the NPC, then reload the game page (test play starts a fresh session). Check the home map and x/y in the picker. |
| Art preview is blank or shows an error | Run `npm run art:check`; the message gives the image size and expected grid. Re-upload with the correct dimensions. |
| Upload succeeded but old picture shows | The preview URL uses a timestamp; refresh with Ctrl+F5. For uploaded files the production server reads `public/assets/` directly. |
| Check says an image is not in the manifest | Click **Sync manifest** on the Assets page, or run `npm run art:sync`. |
| "Enemy sprite … is not in the art manifest" | Pick a registered enemy in the **Enemies** page picker and save `data/enemies.json`. |
| An enemy walk sheet frame count is wrong | Sprites must have 2–16 columns and 4 rows; set `columns`, `rows`, `frameCount` and `animFrames` in `data/art-manifest.json` to match the PNG. |

For full file syntax see [DATA_FORMATS.md](DATA_FORMATS.md). For art sizes and manifests see
[ART_SPEC.md](ART_SPEC.md). For server routes and engine structure see [ARCHITECTURE.md](ARCHITECTURE.md).
