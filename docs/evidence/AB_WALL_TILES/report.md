# Seamless wall source textures

The two shared Minoan wall PNGs are newly painted with the built-in ChatGPT image generator. The old A texture served only as a palette and scale reference; the newly generated A then guided the alternate weathering in B. The prompts request full-bleed front-view golden ashlar, four staggered courses, no frame or lighting falloff, and matching masonry continuation across opposing edges. B preserves the coarse masonry and only varies local weathering.

Both outputs are packaged as opaque 1254 × 1254 PNGs. In offline asset preparation a narrow periodic feather makes A wrap; B shares that continuation at its perimeter. Both use a shared indexed palette. No runtime wall code, FPS rules, floor tiles or ceiling tiles are modified.

Raw old horizontal edge RGB mean absolute differences (0–255): A→A 7.465, A→B 50.383, B→A 50.738, B→B 10.127. The delivered PNGs match in every pixel on opposing rows and columns for all four pairs, with visible continuity in a mixed repeat preview.

The production Chromium smoke (main menu to Play Autobattler Demo) also verified both textures are used in the world canvas and checks all eight opposing edge pairs directly on decoded PNGs. The in-game corridor capture is included. All 510 automated tests and the production build passed.
