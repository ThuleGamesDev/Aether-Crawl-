# AB-PLAY01 — Playable Autobattler Passage

## Scope

The main menu now opens a fixed first-person passage through **Play Autobattler Demo**. The player walks on tiles with the keyboard or movement buttons, sees and approaches both guardians, and starts each fight with an explicit action. Wall and guardian tiles block movement. The R1A inventory commands and R2B simulator resolve each battle. Simulator activation events feed the battle panel. The pack is editable between fights and locked while the simulator result plays.

A victory over the Labyrinth Raider offers a tier-5 Venom Fang with its existing two-cell vertical shape. The player can place it in the pack or decline it. The next fight carries the current build and HP. The Bronze Gateward fight ends the demo with a win or defeat screen and an explicit restart. No demo state is written into FPS saves.

## Fixture

Both encounters use seed `4501`. The Raider leaves the Hoplite with `48,313 / 64,000` milli-HP after the first fight. At that exact HP, the second fight resolves as follows.

| Build | Result | Final HP |
| --- | --- | --- |
| Bronze Kopis only | Guardian victory | Guardian `2,000`, Hoplite `0` milli-HP |
| Bronze Kopis plus tier-5 Venom Fang | Hoplite victory | Guardian `0`, Hoplite `8,313` milli-HP |

The Loot build applies the existing Venom Fang poison status and records accepted activations in the R2B item statistics. These values are deterministic fixture evidence, not a general balance claim.

## Validation

- `npm run typecheck` passed.
- `npm test` passed, 58 files and 504 tests.
- `npm run build` passed. Vite reports the existing greater-than-500-kB chunks for the Three.js and main application bundles.
- `CHROMIUM_PATH=/usr/bin/chromium npm run test:run` passed on rerun, including the FPS, R1C0, R1C1, R2A and R2B root/subpath production browser suites and the new AB-PLAY01 smoke.
- `CHROMIUM_PATH=/usr/bin/chromium npm run test:ab-play01-browser` passed against `dist/` through the ordinary `/` entry. It checks menu entry, pack rotation and move, visible first encounter, explicit fight, disabled pack controls during combat, real activation display, one-time loot placement, the loot-dependent second victory, no-loot defeat, restart, mobile layout, FPS-save isolation and browser/network errors.
- The smoke captures the main menu, first-person scene, live activation panel, loot, victory, defeat and mobile layout under `artifacts/ab-play01/`. CI uploads these PNGs as the `ab-play01-demo-browser-screenshots` artifact for 14 days.
- The same smoke passed against a production build with Vite base `/demo/`. All scene and pack artwork loaded without failed requests or HTTP errors.
- Mobile was checked at 390 × 844 pixels. The pack cells measured 55 pixels and movement buttons 44 pixels. No horizontal overflow was present.
- The save-isolation browser run used sentinel entries for the current and legacy FPS save keys and verified the values remained unchanged after entering and leaving the demo.

The managed Sites preview could not be started. `sites-preview start /workspace/Aether-Crawl-` failed twice with `relay could not open browser port 4173: timed out waiting for relay readiness`, including after initializing the available cloud browser. `sites-preview status` reported `Sites preview stopped`. The production bundle was verified separately through Vite Preview in Chromium at `/` and `/demo/`. No Site version was saved or deployed.

## Entry point

Build and serve the repository normally. Open `/` and choose **Play Autobattler Demo** from the main menu. The current review source is branch `feature/ab-play01`, based on merge commit `8074467` (PR #45).
