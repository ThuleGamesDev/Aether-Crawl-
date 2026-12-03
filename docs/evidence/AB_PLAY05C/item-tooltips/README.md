# AB-PLAY05C · Item info cards

Screens captured from the production Vite build through the normal menu → **Play Autobattler Demo** path. They show the hero's Hoplite Kopis, a real Xiphos loot option, Charon's fixed Bronze Aspis offer, and the touch card at 390px.

| View | Evidence |
| --- | --- |
| Focused hero item | ![Hoplite item card](01-item-tooltip-hero.png) |
| Enemy loot | ![Loot item card](02-loot-item-tooltip.png) |
| Charon offer | ![Charon Aspis card](03-charon-aspis-tooltip.png) |
| 390px touch | ![Touch item card](04-mobile-item-tooltip.png) |

## Verification

- `npm run typecheck` — passed.
- `npm test -- --reporter=dot` — 64 files, 538 tests passed.
- `npm run build` — passed; Vite retains the repository's existing warning for bundles over 500 kB.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_BASE=/ node scripts/ab-play04-browser-smoke.cjs` — passed through the main-menu entry, root and hosting-subpath production previews. The smoke also checks the saved FPS keys remain unchanged, the normal floor/loot/Charon flow, 390px and 740×360 touch viewports, tooltip open/close and bounds, placement/purchase invariants, R/right-click, reduced motion, and zero page/HTTP errors.
- At 390px, the selected loot card's details are visible in the viewport before interaction; dismissing by touching outside leaves the option available. At 740×360 the card also stays within the viewport.

The typical Hoplite Kopis card displays registered Tier I values: 8 physical damage, 1.2s cooldown, and 2 energy. The Charon card shows Bronze Aspis Tier II's 3.4s cooldown and both recorded armor effects. Opening details leaves the Drachma balance unchanged.
