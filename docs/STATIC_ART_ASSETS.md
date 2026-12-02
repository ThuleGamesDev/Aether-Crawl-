# Static Art Asset Pass

This pass adds authored PNG art to static game visuals while keeping the existing FPS runtime and save format intact. Images replace art at the existing enemy and prop paths where possible, so gameplay callers do not need a new loader or dependency.

## Included assets

- Four high-resolution shared surface textures under `public/assets/maze/static_art/surfaces/`: two Minoan limestone wall variants, a top-down limestone floor, and a coffered limestone ceiling. All six biomes use these sources; `world/WorldGeometry.ts` applies a separate wall, floor, and ceiling tint for each biome.
- Eight square hero portraits under `public/assets/maze/characters/classes/`, shown on the class selection cards.
- Twenty-seven static enemy PNGs, including four non-rigged Guardians, replacing their existing files under `public/assets/maze/enemies/`.
- Ten static props, replacing their existing files under `public/assets/maze/props/`.

The six rigged enemy sprites remain unchanged: `cretan_cave_rat`, `arachne_brood`, `bronze_revenant`, `bull_cult_enforcer`, `chthonic_acolyte`, and `guardian_bronze_gatekeeper`. `wall_torch.png` is unchanged. Weapons and hands, character rigs, and VFX remain on their existing paths.

The original art was prepared offline from PNG sheets. During HF1, all 27 non-rigged enemy sprites were regenerated as three 3×3 source sheets, alpha-cleaned, fitted into 418×418 transparent PNGs with a safe crop margin, and re-packed into review atlases with 64 px transparent gutters. The generated source sheets and padded review atlases are retained under [`evidence/AB_R1B_HF1/art-audit/generated-static-enemies/`](evidence/AB_R1B_HF1/art-audit/generated-static-enemies/); the game still loads each enemy as an individual PNG. The slicer writes only to a preview directory by default and needs `--install` to replace game assets. No runtime or package dependency was added.

SHA-256 checksums for all 49 new or replaced PNGs are recorded in [`STATIC_ART_SHA256SUMS.txt`](STATIC_ART_SHA256SUMS.txt).

The audit manifest for those 49 files records logical ID, dimensions, alpha bounds, source path/provenance, and active consumer in [`evidence/AB_R1B_HF1/art-audit/asset-manifest.csv`](evidence/AB_R1B_HF1/art-audit/asset-manifest.csv). Category contact sheets are in [`evidence/AB_R1B_HF1/art-audit/`](evidence/AB_R1B_HF1/art-audit/).

## Atlas mapping

Class portrait sheet: 4 columns by 3 rows, 1448×1086 source. The first two rows map left-to-right to Myrmidon, Hoplite, Oracle, Trickster, Hunter, Asclepiad, Pankratiast, and Shadebinder. The third row is unused.

The current enemy art uses three generated 3×3 sheets in row-major order. All 27 non-rigged FPS enemies and static Guardians are included; the six rigged enemies remain unchanged.

1. `source-atlas-01.png`: Tomb Plunderer, Labyrinth Raider, Stygian Ooze; Cyclopean Brute, Forge Wraith, Restless Shade; Bronze Automaton, Empusa, Gorgon Seer.
2. `source-atlas-02.png`: Cursed Champion, Bronze Gateward, Stygian Ooze Matriarch; Vow-Broken Champion, Tomb-Robber Archon, Labyrinth Maw; Chthonic Hierophant, Serpent Gate Colossus, Restless King.
3. `source-atlas-03.png`: Cistern Titan, Bronze Tyrant, Basalt Lord; Cyclopean Mason, Cistern Nereid, Chthonic Drake; Serpent Priestess, Lamia of the Cistern, Threadbound Warden.

Processed alpha bounds, source cells, output paths, and dimensions are listed in [`processed/manifest.csv`](evidence/AB_R1B_HF1/art-audit/generated-static-enemies/processed/manifest.csv). The 27-sprite review sheet is [`processed/enemy-contact-sheet.png`](evidence/AB_R1B_HF1/art-audit/generated-static-enemies/processed/enemy-contact-sheet.png). Rebuild previews and padded atlases without modifying game assets with `python scripts/slice_static_enemy_atlases.py`. Install the curated PNGs with `python scripts/slice_static_enemy_atlases.py --install`.

The static prop sheet was 4 columns by 3 rows, 1448×1086 source. Its first eleven cells map to Amphora, Broken Amphora, Labyrinth Tablet, Offering Altar, Chthonic Altar, Column Fragment, Oil Bowl, Fresco Panel, Bull Relief, Cistern Mirror, and a supply-crate concept. The unused crate concept was not added as a new gameplay decoration.

## Image prompts

The first wall and the later floor and alternate wall prompts are retained exactly here.

**Minoan wall A:**

> Create a seamless, tileable 1024x1024 PNG texture for a Greek mythic dark-fantasy first-person dungeon game. Close, perfectly front-facing view of large ancient Minoan limestone wall blocks: broad pale honey-ochre slabs, irregular but orderly masonry courses, deep charcoal joints, restrained chipped edges and a few fine age cracks, occasional subtle bronze mineral stains. Original hand-authored high-resolution pixel art with crisp square pixel clusters and a tightly controlled palette; detailed enough to feel crafted, low-frequency pattern that reads clearly at distance. Flat material texture only, orthographic, no perspective, no light source, no torch, no props, no relief figures, no characters, no text, no border. Opposite edges must match seamlessly so it repeats in all directions.

**Minoan floor:**

> Create one seamless square 1024x1024 PNG material texture for the floor of a Greek Minoan palace labyrinth in a dark-fantasy first-person game. Strictly top-down orthographic close view of broad worn honey-limestone paving slabs, irregular large rectangular stones, fine hairline cracks, subtle dust and muted bronze mineral speckles. Premium hand-authored high-resolution pixel art with confident clean clusters and restrained texture, readable at a distance. Warm neutral stone matching pale limestone wall materials. Flat albedo only: no perspective, no shadows from objects, no lighting gradient, no props, no blood, no text, no border. Must tile seamlessly on all four edges.

**Minoan wall B:**

> Create a seamless, tileable 1024x1024 PNG texture for vertical walls in a Greek Minoan dark-fantasy labyrinth. Close, perfectly front-facing orthographic view of broad pale honey limestone masonry blocks, a distinct alternate block layout from ordinary brickwork: a few massive horizontal slabs alternating with short vertical locking stones, dark charcoal mortar joints, chipped corners, fine age cracks and subtle muted bronze mineral deposits. Original premium high-resolution pixel art with crisp square clusters, restrained palette and detail that reads clearly at distance. Flat material only, no perspective, no lighting gradient, no torches, no props, no relief figures, no characters, no text, no border. Opposite edges must match seamlessly so it repeats in all directions.

The remaining prompt records are summarized because the first generation batch did not retain its full prompt text in this repository workspace. The class sheet requested a transparent 4×3 portrait atlas for the eight active classes plus three future-class concepts. The coffered ceiling requested a subdued, seamless limestone ceiling texture. The first enemy sheet requested a 3×3 isolated static sprite atlas for the nine enemies listed in mapping 1. The exact HF1 regeneration prompts and cleanup decisions are recorded in [`AB_R1B_HF1_ARTWORK_INTEGRATION.md`](AB_R1B_HF1_ARTWORK_INTEGRATION.md).

Later exact prompts requested:

- A transparent 3×3 enemy sheet for Cretan Cave Rat, Arachne Brood, Bronze Revenant, Bull-Cult Enforcer, Chthonic Acolyte, Cursed Champion, Bronze Gateward, Stygian Ooze Matriarch, and Vow-Broken Champion. Only the last four static cells were used; all five rigged pilot concepts were discarded.
- A transparent 3×3 enemy sheet for Tomb-Robber Archon, Labyrinth Maw, Chthonic Hierophant, Serpent Gate Colossus, Restless King, Cistern Titan, Bronze Tyrant, Basalt Lord, and Cyclopean Mason.
- A transparent 4×3 prop sheet for the eleven static concepts mapped above, with no torch, flame, character, scenery, or animation frames.
- A transparent 3×2 enemy sheet for Cistern Nereid, Chthonic Drake, Serpent Priestess, Lamia of the Cistern, and Threadbound Warden; a follow-up image edit removed the pale background while retaining the sprites and placement.

## Verification notes

- Static surfaces and sprites remain PNGs and are referenced by local `/assets/...` paths.
- The class portraits appear on the existing class selection screen.
- The four new surface maps are shared across biomes, with biome differentiation retained through material tints.
- The six rigged enemy PNGs and torch PNG were checked against the base branch and are byte-for-byte unchanged.
- No packages, save fields, save keys, combat behavior, or progression rules were changed for this asset pass.
- Chromium at 1366×768 decoded all eight portraits during normal class selection. The Hoplite flow rendered the new walls, floor, and ceiling at desktop, 1920×1080, and mobile viewports.
- The delayed-load browser test measures 461,741 changed floor pixels and 117,564 changed wall pixels against the rendered fallback frame; a warm scene rebuild changes zero pixels and reports no WebGL error.
- All 27 non-rigged enemy PNGs bound to their actual world sprites and changed rendered pixels individually. The fixture also captured the entire set, a normal encounter, enemy hurt/death presentation, and wall occlusion. The six rigged enemies and animated wall torch remain unchanged.
- Nine of the ten registered new prop PNGs were verified on active placement consumers; `cistern_mirror.png` is registered but has no placement consumer. The existing animated torch was verified separately. All 8 portraits decoded in the real class-selection flow.
- Root and `/hf1/` Vite base URLs resolved the four surface PNGs through the existing `BASE_URL` resolver. Software WebGL used Chromium/SwiftShader; no target-GPU performance claim is made.
