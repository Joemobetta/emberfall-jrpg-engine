# Sprite animation research note

Checked on 25 Dec 2026 with Firecrawl (web search and page read). This note lists what pixel
artists and tools do today, and what the Sprite Studio animator copies or skips.

## 1. Tools people use

| Tool | What it is | What to take | Link |
| --- | --- | --- | --- |
| Aseprite | Paid desktop pixel-art editor, the common standard. | Timeline with per-frame timing, tags for clips, onion skin with red/blue tint for previous/next frames, preview window. | <https://aseprite.org/docs/animation/>, <https://aseprite.org/docs/onion-skinning/> |
| Piskel | Free browser sprite editor, also an offline app. | Works fully in the browser, plays at a chosen FPS, exports PNG sheet and GIF. Good model for "no install". | <https://www.piskelapp.com/> |
| Pixelorama | Free open-source editor. | Onion skin, frame tags, exports sheets, GIF and APNG. | <https://www.pixelorama.org/> |
| LibreSprite | Open-source fork of an older Aseprite. | Same frame timeline ideas. Not needed for us. | <https://libresprite.github.io/> |
| JuiceFX | Paid GameMaker tool for "juice" effects on a sprite (squash, wobble, shatter, trails). | Shows that moving one still far with squash, stretch and bounce is what people want. Reviews say the controls are hard to learn, so keep our settings few and named. | <https://store.steampowered.com/app/1046770/Juice_FX/> |
| Spine | Paid 2D skeletal animation with meshes, weights, IK. | Mesh deformation is strong for smooth, high-resolution art. | <https://en.esotericsoftware.com/> |
| DragonBones | Free 2D skeletal animation with meshes and FFD (free-form deformation). | Same idea as Spine, free. | <https://dragonbones.github.io/en/animation.html> |
| Spritesheet Generator (web) | Browser sheet builder: drop frames, line up a grid, play at any FPS, onion skin, export PNG/GIF/atlas. | Runs client-side, preview at any FPS with onion skin, export sheet + atlas. | <https://spritesheetgenerator.online/> |
| SpritePilot Sprite Player | Browser sheet player. | Grid with columns, rows, margin, spacing; frame range; speed 1–60 FPS; loop and ping-pong; check edges on checker/black/white; GIF rounds delays to 1/100 s and slows under 20 ms, APNG keeps exact timing and alpha. | <https://spritepilot.com/sprite-player> |
| Voidless walk cycle generator | Procedural pixel characters with a walk cycle, 8 directions. | Good default numbers: idle 4 frames at 6 fps, walk 6 frames at 10 fps (two contacts, two down, two passing frames), arms swing against legs, body bobs, every frame on the same ground line. | <https://voidless.dev/tools/pixel-art-walk-cycle-generator> |
| AI frame tools | Text or sprite to "walking / attack" clips (Voidless AI, Naquada and others). | Fast rough ideas, but frames drift in style and need cleanup. Not used here. | <https://voidless.dev/ai-sprite-animation-generator> |

## 2. How pixel artists animate

From Aseprite's docs, SpriteGen's "10 Tips for Better Pixel Art Animation", and the Voidless and
Sprixen guides:

- **Frame counts:** idle 2–4 frames; walk cycle 4–8 frames per direction (4 is common at 32×32,
  8 gives a smoother stride); walk at 8–12 frames per second; idle slower (about 4–6 fps);
  attacks fast.
- **Key poses first:** draw the contact, down, passing and up poses, not random in-betweens.
- **Animate on twos:** holding frames is normal. Do not add extra frames unless they read.
- **Squash and stretch with constant volume:** flatten on impact, stretch in motion, keep the
  mass the same (if it gets shorter, it gets wider).
- **Anticipation and follow-through:** crouch before a jump or attack; settle after landing;
  head, hair and cloth move one frame after the body.
- **Secondary motion:** arms swing against the legs; sway, bob and tail drag sell the weight.
- **Onion skinning:** show the previous and next frame (red/blue tint in Aseprite) to line up
  motion and kill jitter.
- **Seamless loops:** the last frame must flow back into the first. Column 0 stays the neutral
  standing frame.
- **Preview at real size and speed:** a sprite that looks good at 800 % can fail at 1×.
- **Same ground line:** every frame keeps the feet on the same anchor row.
- **4 directions:** down, left, right, up (rows 0–3 in Navi's pack). Left and right are mirrors
  in Navi's sheets, so a walk cycle can be built once per view family.

## 3. In-betweens, bones and mesh deformation on small pixel art

- **Drawing in-betweens** by hand or by generated frames: best quality, slow, and AI frame tools
  drift in style. Skip for this tool.
- **Bones and weighted meshes** (Spine, DragonBones): good for smooth, higher-resolution art. On a
  32×48 or 64×64 pixel sprite, rotated pixels and weighted vertices land off the grid and soften
  the hard edges. We skip mesh rigs.
- **Procedural motion on the still** (part offsets, foot lifts, body bob, squash and stretch by
  whole pixels, lean, recolor/dither flashes): keeps every frame pixel-crisp, needs no GPU and no
  network, and can run on one still. This is the path we take. It matches what JuiceFX does for
  single sprites, but with a small fixed set of controls.
- **Nearest-neighbour only:** every scale and offset is whole-pixel; palette colours are never
  blended; the 32-colour ramp and `#0f1031` outline stay intact.

## 4. What the Emberfall engine expects (from `docs/ART_SPEC.md`)

- Canvas 480×320, tile 32 px, 32-colour palette, outline `#0f1031`.
- Character walk sheets: 32×48 cells, 4 rows in `rowOrder: ["down", "left", "right", "up"]`,
  2–16 columns (4 → 128×192, 8 → 256×192). Column 0 is the neutral pose. One full walk takes
  320 ms whatever the frame count. The engine draws its own ground shadow.
- Enemy sheets: 64×64 cells. Navi's animated monsters use 4×4 256×256 sheets: row 0 idle, row 1
  move, row 2 attack, row 3 hurt/death. The manifest lists cells in `frames` with
  `idleFrames`/`attackFrames`; 256×128 (4×2) is the static enemy sheet size.
- `animations/` in Navi's pack has hurt white-flash silhouettes and a dark dither dissolve for
  death. We copy that look: hurt frame = light silhouette, death = darken then Bayer dither.

## 5. Use or skip (decision)

Use:
- Aseprite-style onion skin: previous frame tinted red, next frame tinted blue, toggleable.
- Adjustable FPS with whole-number zoom and nearest-neighbour drawing; checker/ink background.
- Walk-cycle timing of 4–8 frames at about 8 fps (8 fps × 4 = 2 frames per engine step; the
  engine plays the whole sheet in 320 ms, so 4 columns ≈ 12.5 fps and 8 columns ≈ 25 fps at game
  pace; the Studio preview is for judging the drawing and the loop).
- Squash and stretch, bob, foot lifts, arm swings against legs, head delay, lean, ground shadow.
- Enemy idle / move / attack / hurt / death clips, with flash and dither dissolve on palette.
- Engine layouts written directly: 128×192 or 256×192 walk sheets, 256×256 (4×4) and 256×128
  (4×2) enemy sheets, NPC sheets with idle and talk columns, plus `anim.json` with manifest fields.
- APNG (exact timing and alpha) and GIF (rounds delays to 1/100 s, never under 20 ms) previews,
  and a labelled contact sheet.

Skip:
- AI frame generation: style drift and cost; the animator must work on one still with no GPU.
- Bones and mesh deformation: soft pixels on 32×48 art.
- Every-frame hand editing / pencil tools: Sprite Studio is a generator and animator, not a
  drawing app.
- Skeleton runtimes (Spine/DragonBones): the engine reads PNG grids from the manifest only.
