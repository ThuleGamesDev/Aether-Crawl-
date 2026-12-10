# DM-R1 — World relief material foundation

## Scope

The active Expedition uses the Canvas2D raycast renderer in `presentation/autobattler/play/World.tsx`.
This first slice adds an opt-in material registry and a complete pilot for the existing loot amphora.
The source art remains unchanged. Other assets and the legacy FPS renderer remain unchanged.

## Material contract

- Albedo: existing registered image and its original alpha.
- Depth: grayscale, black = far, white = near; same UVs as albedo.
- Normal: RGB tangent space (+X right, +Y up, +Z toward viewer), neutral (128,128,255).
- Companion maps may be an integer downscale of the source; the pilot uses 181 × 181 maps for the 362 × 362 sprite.
- Source UVs, footprint, raycast occlusion and gameplay coordinates remain unchanged.
- The pilot heightfield is an authored geometric approximation of the vessel, rim, neck, handles and foot, not a reconstruction from painted luminance. The painted motif remains flat.

Rebuild the committed PNGs offline with `node scripts/bake-world-relief.mjs`.
No external dependencies, model downloads, or runtime generation of material maps.

## Runtime

Optional maps decode separately; missing, invalid or unreadable companions fall back to the original sprite.
The prepared material reads the source and companions once. Relit variants are quantized by light direction and intensity, cached with a maximum of eight canvases, and preserve the original alpha.
The strongest nearby torch provides a billboard-space direction. The depth map weights the normal-based response; it does not yet displace geometry.
The normal response is deliberately restrained to avoid double-lighting the painted image. This is not a full PBR shader, shadow solver or parallax renderer.
The existing canvas data attribute `data-world-relief="amphora"` indicates that the pilot material decoded and prepared.

## Follow-up

Review the pilot visually in actual loot rooms at desktop and mobile widths, including torch-facing and back-facing views. Verify that the optional maps fail open under root and subpath deployment.
Then author matching heightfields for the actual active wall, floor and ceiling assets and integrate their lighting in the raycast surface paths. Extend the material registry to doors, props, enemies and NPCs with individual shape-aware maps, then add depth-based deformation only after profiling.
