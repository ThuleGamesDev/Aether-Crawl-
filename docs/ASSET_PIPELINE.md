# Asset Pipeline

The active renderer loads local PNGs from `public/assets/maze/` through the existing `AssetManager`. Static art covers six labyrinth depth themes, registered enemy sprites and Guardians, first-person weapon hands and the Aspis, Greek props, and impact effects. R2B adds compact generated combat-effect textures and pooled directional bursts for bronze slash, spear thrust, shield impact, blood, poison, web, fire, stone, chthonic magic, and Guardian death. Canvas-generated textures remain a synchronous fallback while local images load.

## Local art generation

```bash
python scripts/generate-maze-assets.py
```

This deterministic Pillow script has no network dependency and uses only local drawing primitives. It also runs `scripts/generate-wall-textures.py`, which authors three 128×320 wall variants for each depth theme. The generator preserves existing curated static enemy PNGs instead of silently replacing them with procedural fallback sprites. Regenerated static enemy art is sliced offline from the three checked-in 3×3 source atlases with `scripts/slice_static_enemy_atlases.py`; preview generation never writes into the runtime asset directory, and `--install` is required for that operation. Palace Foundations floors and ceilings use a 256×256 four-cell texture patch so world geometry can repeat their authored tile layout at a consistent scale. Three.js uses nearest-neighbor sampling, disables mipmaps for these pixel-art surfaces, and the WebGL canvas is upscaled with pixelated CSS rendering.

The wall generator can be run on its own with `python scripts/generate-wall-textures.py`; `--output-dir` writes an isolated copy for deterministic checks or previews.

First-person weapon and hand sprites use a separate deterministic local authoring script:

```bash
python scripts/generate-viewmodel-assets.py
```

It writes 128×160 main-hand and offhand sheets, a 128×128 Aspis interior, and `docs/previews/R6F5_VIEWMODEL_ASSET_SHEET.png`. It uses only local Pillow drawing primitives; the runtime loads the resulting PNG files and keeps a larger-canvas procedural fallback for load failures.

## Registry and ownership

- `data/assetRegistry.ts` maps stable gameplay visual IDs to local files.
- `AssetManager` caches decoded local images by path and tracks each live texture view. After an asynchronous PNG load, it disposes the fallback GPU allocation, installs a fresh `TextureSource` on each live view, and lets rebuilt views attach immediately to the warm image cache.
- Enemy billboards use depth tests so walls occlude them; projectiles, particles, and loot use bounded pools or cached resources.
- `VFXSystem` preallocates its particle sprites and `AssetManager` caches each effect texture by stable effect ID; combat hits do not allocate a new texture or material.
- `WorldGeometry` owns and disposes floor-specific geometry, materials, and managed floor/ceiling texture views. Shared textures remain owned by `AssetManager` until renderer disposal.
- The registered six biome keys remain save-stable implementation keys; their visible themes are authored as Labyrinth depth zones.

## Delivery and diagnostics

Registry and generated-manifest paths stay canonical (`/assets/...`). `services/assetUrl.ts` resolves them through Vite's `BASE_URL`, so root deployments keep the same URLs and embedded or subpath deployments request assets beneath their configured base. `AssetManager` records the requested path, resolved URL, load state, decoded dimensions, and fallback use for local textures and both generated atlases. These details are exposed through the existing development render diagnostics; failures are logged in development, while procedural fallbacks remain active. Production does not emit permanent asset-debug logs. The checked-in character-rig and VFX manifests are runtime inputs; Python generators are not required to start the game.

## R6F6 audit snapshot

The audit retained all 111 active files in `public/assets/maze/` (about 200 KB) and all 28 enemy sprites under `public/assets/enemies/` (about 5.57 MB) because the latter remain the runtime fallback when the character atlas cannot load. Five painted `.webp` images remain as development references: three dungeon environment paintings and two hand studies. It removed 73 unreferenced files from the older environment, hands, props, and VFX folders. The runtime art and fallback tests remain in place.

The checked-in asset tree fell from 27.33 MB to 7.66 MB. A root production preview served the character atlas as `image/png`; a `/studio-preview/` build served its HTML, JavaScript, CSS, and PNG assets correctly when the preview server used the matching base path. Full repository and browser verification results are recorded in [the R6F6 audit](R6F6_REPOSITORY_CLEANUP.md).

## Adding assets

Keep a 64 px character source sheet unless the sprite is a tiny VFX glyph or first-person weapon sheet. First-person weapon sheets use the R6F5 128×160 canvas; the Aspis interior uses 128×128. Use transparent backgrounds for billboards and props. Add stable visual IDs to the registry and generator together, then extend `tests/assetRegistry.test.ts` so every local path and registered enemy visual is checked.
