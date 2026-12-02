# AB-R1B-HF1 — Static Artwork Integration

## Scope and status

This hotfix repairs the static-art loading path and refreshes the 27 non-rigged enemy PNGs. The FPS renderer, battle rules, inventory domain, save format, and progression are unchanged. The six deliberately rigged enemies and animated wall torch remain on their existing art.

The work is based on the merged #38/#39 main line. AB-R1C0 stays queued until this hotfix has been reviewed and merged.

## Findings

### Asynchronous textures

The failure was reproducible in Chromium after the fallback texture had already rendered: the decoded PNG could reach `ready` while an existing WebGL texture allocation still held the fallback pixels. Reassigning image data and marking an already-uploaded `CanvasTexture` for update did not reliably replace that immutable GPU allocation, especially when floor and ceiling consumers used cloned textures with different sampler settings.

`AssetManager.attachLocalImage()` now disposes each live view's previous allocation, assigns a new `THREE.TextureSource` for the decoded `HTMLImageElement`, and requests an upload. Each clone is tracked by local asset path; disposed views are removed; views created after a warm load attach the cached image immediately. `WorldGeometry` releases its floor and ceiling views when their owner is disposed.

The delayed-request browser regression holds surface requests until after a fallback frame is rendered, then verifies actual framebuffer pixels. It observed **461,741 changed floor pixels**, **117,564 changed wall pixels**, **0 changed pixels on a warm scene rebuild**, and **no WebGL error**. These pixel checks complement the loader diagnostics.

### Enemy atlas fragments and new poses

Several previous exported enemy PNGs contained disconnected edge fragments that looked like pieces of neighboring source-sheet cells. This is consistent with insufficient separation during the earlier atlas crop, but the original source sheets for those exports are not in the repository, so the exact old cell spacing cannot be confirmed. Those six affected files were `bronze_gateward`, `cyclopean_brute`, `chthonic_drake`, `cistern_nereid`, `empusa`, and `restless_shade`.

Following the user's direction, all **27 non-rigged** enemies were regenerated, not just those six. The new sprites face the player in threatening, battle-ready poses. Source atlases are retained for review; the slicer checks every cell edge, removes alpha below 64, fits the character within a padded 418×418 PNG, aligns the feet near the floorline, and creates 3×3 review atlases with **64 px transparent gutters**. Runtime still loads one PNG per enemy, so the original-sheet spacing cannot introduce a runtime texture-atlas bleed.

The audit manifest for all 49 PNGs records logical ID, dimensions, alpha bounds, source path/provenance, and active consumer in [`evidence/AB_R1B_HF1/art-audit/asset-manifest.csv`](evidence/AB_R1B_HF1/art-audit/asset-manifest.csv). The processed enemy alpha bounds and exact source-cell mapping are in [`evidence/AB_R1B_HF1/art-audit/generated-static-enemies/processed/manifest.csv`](evidence/AB_R1B_HF1/art-audit/generated-static-enemies/processed/manifest.csv). The all-enemy contact sheet is [`evidence/AB_R1B_HF1/art-audit/generated-static-enemies/processed/enemy-contact-sheet.png`](evidence/AB_R1B_HF1/art-audit/generated-static-enemies/processed/enemy-contact-sheet.png). Each final PNG has at least 30 px of transparent padding on its left, top, and right edges; the four-pixel bottom inset preserves the floor anchor without cutting the feet. The 64 px gutters in the review atlases separate every packed cell.

The approved source-cell order is:

| Source atlas | Row-major visual IDs |
| --- | --- |
| `source-atlas-01.png` | `tomb_plunderer`, `labyrinth_raider`, `stygian_ooze`, `cyclopean_brute`, `forge_wraith`, `restless_shade`, `bronze_automaton`, `empusa`, `gorgon_seer` |
| `source-atlas-02.png` | `cursed_champion`, `bronze_gateward`, `stygian_ooze_matriarch`, `vow_broken_champion`, `tomb_robber_archon`, `labyrinth_maw`, `chthonic_hierophant`, `serpent_gate_colossus`, `restless_king` |
| `source-atlas-03.png` | `cistern_titan`, `bronze_tyrant`, `basalt_lord`, `guardian_cyclopean_mason`, `cistern_nereid`, `chthonic_drake`, `guardian_serpent_priestess`, `guardian_lamia_cistern`, `guardian_threadbound_warden` |

Generation and slicing use the three checked-in source atlases. The exact prompts are retained here to preserve the art direction and mapping.

<details>
<summary>Source atlas 01 prompt</summary>

> Create a square 3-by-3 atlas of exactly nine isolated full-body enemy game sprites, on a genuinely transparent background. The image is divided into three equal columns and three equal rows only by empty transparent space; absolutely no panel lines or backgrounds. One centered character per cell, top-left to bottom-right: 1) Tomb Plunderer, masked bronze-age raider with short spear and round shield; 2) Labyrinth Raider, lean armored sword fighter; 3) Stygian Ooze, fierce black-green slime with tendrils; 4) Cyclopean Brute, massive one-eyed stone giant; 5) Forge Wraith, spectral smith spirit carrying a glowing hammer; 6) Restless Shade, hooded undead warrior with a curved blade; 7) Bronze Automaton, bronze mechanical soldier with a short sword; 8) Empusa, dangerous winged female demon with a hooked blade; 9) Gorgon Seer, snake-haired sorceress holding a staff.
>
> Every character faces directly outward toward the viewer/player, eyes toward camera, in a threatening, battle-ready pose. Show the complete silhouette, full body and all weapons, with feet visible. Consistent premium 16-bit-inspired pixel-art rendering: visible crisp pixel clusters, deliberate stepped edges, limited palette, clear shape language, bronze and limestone accents, dark mythic colors. Avoid smooth airbrush shading and photorealism.
>
> Place each sprite entirely within the central 62% of its cell and leave at least 19% clear transparent safety margin at every edge. The empty gutters and all empty space must be pure alpha-zero transparent with no color or pixels. No mist, no smoke, no ambient haze, no halo, no floor, no shadow, no scene, no texture, no background, no checkerboard, no red/green fringe, no text, no labels, no watermark, no frame, no overlapping characters, nothing cropped.

</details>

<details>
<summary>Source atlas 02 prompt</summary>

> Create a square transparent-background 3-by-3 atlas of exactly nine separate full-body enemy sprites for a Greek mythic dungeon autobattler. Keep the 3 columns and 3 rows perfectly aligned and equal-sized. There must be exactly one character centered in each cell, top-left to bottom-right in this order: 1) Cursed Champion, a haunted bronze-age soldier with a notched sword and shield; 2) Bronze Gateward, an imposing armored guardian with a spear and round shield; 3) Stygian Ooze Matriarch, a large queen slime with a crown-like crest and reaching tendrils; 4) Vow-Broken Champion, a fallen elite warrior with a broken banner and raised blade; 5) Tomb-Robber Archon, a regal masked grave-robber with a hooked sword; 6) Labyrinth Maw, a hulking beast with a huge tooth-lined mouth; 7) Chthonic Hierophant, a dark priest holding a ritual staff; 8) Serpent Gate Colossus, a towering bronze serpent-headed warrior with a heavy polearm; 9) Restless King, an undead king with a crown, cape and ancient sword.
>
> Every character faces outward toward the viewer/player, looking directly toward the camera, in a threatening battle-ready pose: feet planted, torso turned slightly toward camera, weapon held ready, complete silhouette. This is production game sprite art, not a character lineup illustration. Consistent premium hand-crafted high-resolution pixel art, crisp intentional pixel clusters, bold readable silhouette at small size, warm bronze and limestone accents, dark mythic palette, restrained highlights. Full body from head, horns and weapons to feet, nothing clipped.
>
> Each sprite must occupy only the central 62 percent of its own cell, leaving at least 19 percent transparent empty safety margin on all four sides. Keep a wide fully transparent gutter between every cell. All pixels outside the characters are alpha-zero transparent. No ground plane, no cast shadow, no scene, no background color, no grid lines, no borders, no labels, no letters, no watermark, no frame, no overlapping silhouettes.

</details>

<details>
<summary>Source atlas 03 prompt</summary>

> Create a square transparent-background 3-by-3 atlas of exactly nine separate full-body enemy sprites for a Greek mythic dungeon autobattler. Keep the 3 columns and 3 rows perfectly aligned and equal-sized. There must be exactly one character centered in each cell, top-left to bottom-right in this order: 1) Cistern Titan, an immense armored sea-born stone giant with a trident; 2) Bronze Tyrant, a crowned bronze warlord with a heavy axe; 3) Basalt Lord, a broad dark-stone champion with a hammer; 4) Cyclopean Mason, a one-eyed stone guardian with a stone maul; 5) Cistern Nereid, a hostile aquatic spirit with a curling wave cloak and spear; 6) Chthonic Drake, a low, threatening winged dragon with claws and horned head; 7) Serpent Priestess, a battle-ready serpent sorceress with a staff; 8) Lamia of the Cistern, a predatory lamia with a long serpent tail and bronze dagger; 9) Threadbound Warden, a tall masked guardian wrapped in magical threads and carrying a short spear.
>
> Every character faces outward toward the viewer/player, looking directly toward the camera, in a threatening battle-ready pose: feet or tail planted, torso turned slightly toward camera, weapon held ready, complete silhouette. This is production game sprite art, not a character lineup illustration. Consistent premium hand-crafted high-resolution pixel art, crisp intentional pixel clusters, bold readable silhouette at small size, warm bronze and limestone accents, dark mythic palette, restrained highlights. Full body from head, horns and weapons to feet or tail, nothing clipped.
>
> Each sprite must occupy only the central 62 percent of its own cell, leaving at least 19 percent transparent empty safety margin on all four sides. Keep a wide fully transparent gutter between every cell. All pixels outside the characters are alpha-zero transparent. No ground plane, no cast shadow, no scene, no background color, no grid lines, no borders, no labels, no letters, no watermark, no frame, no overlapping silhouettes.

</details>

## Renderer and asset contracts

- `data/assetRegistry.ts` remains the single map from stable visual IDs to local PNG paths. `AssetManager.enemyTexture()` serves all 27 static images through the existing `createEnemySprite()` path; the same path is used by static corpse rendering.
- The six legacy rig sprites (`cretan_cave_rat`, `arachne_brood`, `bronze_revenant`, `bull_cult_enforcer`, `chthonic_acolyte`, and `guardian_bronze_gatekeeper`) remain unchanged and use the existing rig atlas/legacy fallback contract.
- `wall_torch.png` and current VFX remain unchanged and animated as before.
- Eight portraits load on the existing class selection view. All 10 new prop paths are registered; nine have active world placement consumers. `cistern_mirror.png` is registered but unused by placements. The browser verifies the nine active new prop consumers and the unchanged torch separately.
- The six biomes share two distinct square wall PNGs plus shared floor and ceiling PNGs. `WorldGeometry` applies biome tinting to preserve the existing palette distinction, repeats static surfaces at an explicit 4-world-unit density, and repeats wall surfaces at 1×2.6 world units. The deterministic wall layout now has an explicit two-variant contract; a third unique image is not claimed.
- Curated enemy assets are protected from the local procedural generator when present. The explicit atlas slicer writes previews by default; `--install` is required before it changes the runtime PNGs.

## Browser evidence

All captures are actual Chromium WebGL2 screenshots rendered with SwiftShader. The browser test reports 23 PNG screenshots. Its wall test captures Bronze Gateward behind a wall, removes the enemy, and measures **0 changed framebuffer pixels**, confirming full occlusion. Main evidence:

- Normal flow: [`main-menu-1366x768.png`](evidence/AB_R1B_HF1/browser/normal-flow/main-menu-1366x768.png), [`class-selection-1366x768.png`](evidence/AB_R1B_HF1/browser/normal-flow/class-selection-1366x768.png), and Hoplite gameplay at [`1366×768`](evidence/AB_R1B_HF1/browser/normal-flow/hoplite-dungeon-1366x768.png), [`1920×1080`](evidence/AB_R1B_HF1/browser/normal-flow/hoplite-dungeon-1920x1080.png), and [`390×844`](evidence/AB_R1B_HF1/browser/normal-flow/hoplite-dungeon-390x844.png).
- Fallback-to-PNG: [`fallback-before.png`](evidence/AB_R1B_HF1/browser/delayed/fallback-before.png), [`floor-after.png`](evidence/AB_R1B_HF1/browser/delayed/floor-after.png), and [`walls-after.png`](evidence/AB_R1B_HF1/browser/delayed/walls-after.png).
- All six shared biome surfaces: `browser/surfaces/` includes six 1366×768 images plus 1920×1080 and 390×844 captures.
- All 27 static enemies in the rendered game: [`static-enemy-set-1366x768.png`](evidence/AB_R1B_HF1/browser/enemies/static-enemy-set-1366x768.png). Representative hurt, death, and wall-occlusion frames are in the same folder.
- Unchanged rig enemy and animated torch: [`unchanged-rig-guardian-1366x768.png`](evidence/AB_R1B_HF1/browser/enemies/unchanged-rig-guardian-1366x768.png) and [`static-props-and-unchanged-torch-1366x768.png`](evidence/AB_R1B_HF1/browser/props/static-props-and-unchanged-torch-1366x768.png).
- Subpath resolver: [`dungeon-surfaces-hf1-1366x768.png`](evidence/AB_R1B_HF1/browser/subpath/dungeon-surfaces-hf1-1366x768.png) served the same local registry paths beneath `/hf1/`.
- Full pixel counts, decoded sizes, texture views, errors, and screenshot list: [`report.json`](evidence/AB_R1B_HF1/browser/report.json).

Google AI Studio was not accessed; local root and Vite `/hf1/` paths are verified, but a real embedded preview is not claimed. SwiftShader validates browser WebGL behavior, not performance on a target GPU.

## Verification

Commands required by this hotfix:

```bash
npm ci
npm run typecheck
npm test
npm run build
git diff --check
CHROMIUM_PATH=/path/to/chromium npm run test:run
CHROMIUM_PATH=/path/to/chromium npm run test:hf1-browser
```

Results on the feature branch:

| Gate | Result |
| --- | --- |
| `npm ci --cache /workspace/npm-cache-hf1` | Passed; the default npm cache path was not writable in this environment. No lockfile change. |
| `npm run typecheck` | Passed. |
| `npm test` | Passed: 397 tests across 41 files. |
| `npm run build` | Passed; Vite reports the existing large-chunk advisory. |
| `git diff --check` | Passed. |
| `CHROMIUM_PATH=/workspace/.pw-browsers/chromium-1255/chrome-linux64/chrome npm run test:run` | Passed: R6F6 6 checks/5 screenshots; R6F1 4 checks/29 screenshots; HF1 4 checks/23 screenshots. |
| `CHROMIUM_PATH=/workspace/.pw-browsers/chromium-1255/chrome-linux64/chrome npm run test:hf1-browser` | Passed; no page exceptions, HTTP failures, console errors, or WebGL errors in the HF1 report. All 27 static enemy PNGs changed actual framebuffer pixels. |

The R6F1 smoke intentionally injects a missing legacy rig-atlas request to verify its fallback path; its logged asset error is expected for that test case. HF1's own report has no console or HTTP errors. PR #40 is open. At the first review check, no Copilot review, review comments, or threads were available; this is checked again after the documentation update.

## Remaining questions and risks

- The new enemy images are authored static poses. Animated movement beyond the current billboard hurt, attack, death, and occlusion presentation is out of scope.
- `cistern_mirror.png` has no placement consumer yet.
- No target-GPU performance result is available; texture-size and upload behavior are measured only in Chromium/SwiftShader.
- AB-R1C0 remains blocked until this hotfix is accepted and merged.
- No new runtime dependency, save field, inventory system, battle rule, or balance value was added.
