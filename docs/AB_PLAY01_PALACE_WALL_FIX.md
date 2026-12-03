# AB-PLAY01 Palace Surface Fix

The demo now uses biomeVisuals.dungeon from data/assetRegistry.ts for the Palace wall variants, floor, ceiling, door, and exit. Wall variants are selected from the raycast hit cell and face, so a world surface keeps the same material as the player moves or turns. wallImages is optional; callers that still pass only wallImage retain the previous behavior.

## Same-camera production capture

Both frames come from the normal menu entry, Play Autobattler Demo, at East · 1,1 with the same 560 × 360 canvas. The baseline is the production build from origin/main at 24d1ea2; the candidate is the production build on this branch.

| Before | After |
| --- | --- |
| ![AB-PLAY01 Palace surfaces before](evidence/AB_PLAY01_PALACE/before.png) | ![AB-PLAY01 Palace surfaces after](evidence/AB_PLAY01_PALACE/after.png) |

Browser comparison changed 188,218 of 201,600 pixels (93.36%; per-channel threshold 8); mean absolute channel difference was 10.744. The rendered canvas hash changed from 4103141233 to 2266504938.

The production browser smoke records drawImage sources as well as canvas pixels. At the fixed corridor view it saw 129 wall-A strip draws and 151 wall-B strip draws; floor and ceiling source images each fed the plane-rendering canvas. The root and /demo/ renders produced the same canvas hash and had no HTTP or browser errors.

The fixed demo map contains only floor and wall cells, so the registry door and exit assets are decoded and passed to the raycaster but are not visible in this passage.

## Verification

- npm run typecheck passed.
- npm test passed: 59 files, 505 tests.
- npm run build passed; Vite retained the existing large-bundle warning.
- CHROMIUM_PATH=/usr/bin/chromium npm run test:run passed the full production browser suite, including the existing FPS/R2A callers of the shared raycaster.
- CHROMIUM_PATH=/usr/bin/chromium npm run test:ab-play01-browser passed at /.
- npm run build -- --base=/demo/ followed by AB_PLAY01_BASE=/demo/ CHROMIUM_PATH=/usr/bin/chromium npm run test:ab-play01-browser passed at /demo/.
