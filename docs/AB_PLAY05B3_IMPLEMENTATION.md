# AB-PLAY05B3 — Minotaur intervention

## Scope and behavior

The Expedition copy of the R2B ruleset opts into the intervention. The shared R2B fixture, unconfigured simulator behavior, and FPS combat remain unchanged. When this ruleset is active, its intervention replaces the Expedition's overlapping Wrath schedule; it does not add a second environmental damage source.

Current Expedition tuning is a 4 s warning, first pulse at 8 s, 2 s pulse cadence, 1 HP initial true damage with a 4 HP increase per pulse, and a guaranteed lethal pulse at 20 s. The last pulse uses at least the ruleset HP cap and both combatants' resolved maximum HP. Every configured pulse, damage event, and scheduler work unit is budgeted and validated before a ruleset is accepted. Intervention timing must end before normal battle timeout.

This timing leaves the measured normal encounters (North 2.3 s, Vault 4.6 s) untouched. The longest current South/Gatekeeper route resolves at 8.4 s, after the warning and one pulse. Longer stalemates receive escalating pressure and cannot out-heal the 20 s hard stop.

Each pressure pulse computes both sides' next HP from the same pre-pulse state before either damage event is emitted. It bypasses armor and item damage/reaction hooks; regular actions and healing in the battle batch still resolve normally. A double knockout selects the higher relative HP from immediately before the decisive batch; an exact tie uses the battle seed and sorted stable combatant IDs. The reason is recorded in `battleEnd` and briefly announced to the player. Both simulator HP values remain zero for a double knockout. A technical error, timeout, or unconfigured Draw remains a retryable no-result and does not record encounter progress, award loot, or spend an Ariadne Thread.

The HUD cue follows recorded warning/appearance/pulse event IDs and simulation timestamps. It uses the existing `public/assets/maze/props/bull_relief.png` relief as a small Minotaur-specific marker. The cue is static and remains non-flashing with reduced motion; the intervention is not an enemy target, inventory board, defeated encounter, or loot source.

## Verification

- `npm run typecheck` — passed.
- `npm test` — 64 test files, 538 tests passed.
- `npm run build` — passed; Vite reports the repository's existing large-chunk advisory (>500 kB).
- `npx vite build --base=/sites/maze/ --outDir=/tmp/ab-play05b3-sites-build` — passed for subpath asset resolution.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_ARTIFACT_ROOT=docs/evidence/AB_PLAY05B3/browser AB_PLAY04_PORT=4591 npm run test:ab-play04-browser` — root production smoke passed: `errors=[]`, `badResponses=[]`.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_BASE=/sites/maze/ AB_PLAY04_OUT_DIR=/tmp/ab-play05b3-sites-build AB_PLAY04_ARTIFACT_ROOT=docs/evidence/AB_PLAY05B3/browser AB_PLAY04_PORT=4611 npm run test:ab-play04-browser` — hosted-subpath production smoke passed: `errors=[]`, `badResponses=[]`.
- `CHROMIUM_PATH=/usr/bin/chromium AB_MOBILE_PORT=4498 AB_MOBILE_OUT_DIR=/tmp/ab-play05b3-mobile-landscape-evidence node scripts/ab-mobile-landscape-browser-smoke.cjs` — passed at 740×360, 844×390, 1024×768 and 1440×900 after incorporating current main's #61 layout.
- Targeted simulator/UI tests cover unconfigured fast-fight equivalence, continued ordinary healing and attacks, environmental armor/proc exclusion, hard-stop under repeated healing, simultaneous and early-exchange KOs, relative-health and seed tie-breaks under reversed input order, bounded failure, and cue/VFX projection.
- Production-browser acceptance starts at the normal main menu and follows `Play Autobattler Demo` through actual Gatekeeper fight, warning, true-damage pulse, mutual-KO adjudication, and the Gatekeeper's real loot view. The current Gatekeeper build reaches one pulse and resolves naturally; escalating pulses and the 20 s hard stop are verified in deterministic simulator tests, not by a naturally 20 s browser encounter.
- The intervention was also run at a 390 px viewport with reduced motion: the warning and Bull Relief fit inside the visible scene without horizontal overflow; the loot choice and mutual-KO reason remain visible afterward.
- Root and `/sites/maze/` production-browser results and screenshots are stored under [`docs/evidence/AB_PLAY05B3/browser`](evidence/AB_PLAY05B3/browser). Each route records the visible cue's simulator event ID and simulation timestamp in `minotaur-cue-trace.json`.
- The branch started at requested main commit `af20fcf4`; it also contains the later `f3c99a2` main commit (#61) so the review diff and final browser checks include the current responsive layout.

No external art pipeline, new asset, or deployment is part of this slice.
