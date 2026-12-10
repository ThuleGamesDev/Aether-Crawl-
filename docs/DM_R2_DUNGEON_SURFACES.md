# DM-R2 — Dungeon surface relief

## Scope

All four surfaces used by the Expedition are covered: both Minoan wall variants, floor and coffered ceiling. Existing albedos and legacy gameplay/camera/occlusion are unchanged. The heightfields are hand-traced geometric approximations in normalized UV coordinates, not luminance-to-height conversions. Wall variants share masonry courses but have individual cracks. Floor joints and ceiling coffers follow the source art. Fine wear and decorative ribbons are simplified.

The eight 256×256 grayscale depth / RGB normal PNGs are committed. Regenerate deterministically offline with `node scripts/bake-dungeon-surfaces.mjs`. Depth maps blend opposing edges over an eight-texel band and normal derivatives wrap periodically. The renderer retains the existing color-edge treatment; this does not guarantee every original color seam is invisible.

## Runtime

- Independently decode optional maps against Vite base URLs; missing pairs leave only that surface unchanged.
- Prepare depth-weighted tangent-space coefficients once. Walls preserve full-resolution source albedo and overlay at most two cached, 256×256 directional mask columns, using the incident torch direction and mirrored UVs. No per-ray pixel reads.
- Floor and ceiling retain the existing bounded raster and world-aligned UVs. Evaluate torch vectors per eight-pixel span and interpolate; ignore distant spans. No extra per-pixel allocations or texture reads from Canvas2D.
- Lighting is an artistic relative normal response to avoid double-lighting baked art. Depth weights the response, not real displacement or self-shadowing. There is no full light occlusion solver, parallax mapping or new collision geometry.
- The active Expedition canvas reports the number of prepared surface materials. The existing forge smoke checks all four prepare on desktop and mobile, and a deliberately blocked floor map fails open while the other three remain usable. A separate same-pose, reduced-motion pixel comparison checks that enabling the actual surface companions changes the rendered canvas without moving the camera.

## Review

Check actual starting corridor, near/far torches, 90-degree turns, wall-variant transitions, floor and ceiling repetition at 1366×768 and 740×360. Profile frame times during camera movement and torch flicker. Review source-aligned depth fields for visual artifacts; the fine stone details are approximate. Run unit/build/browser CI before merge.
