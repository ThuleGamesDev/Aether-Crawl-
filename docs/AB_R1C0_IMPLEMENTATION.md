# AB-R1C0 — Production UI Layout Foundation

## Scope and baseline

AB-R1C0 adds reusable presentation components and a fixture-only Autobattler preview to the Vite application. It is based on `f744eee` (the merge of PR #40). The preview is available in production at `/?mode=ab-preview`; deployments under a Vite base path use `<base>/?mode=ab-preview` (for example `/hf1/?mode=ab-preview`). It is a client-side route with no backend and does not change the default FPS route.

The preview is explicitly marked as a test build. It does not expose an expedition, item editor, drag-and-drop transactions, content import/export, recipe editor, or playable Autobattler mode. Those capabilities remain out of scope for R1C0.

## Presentation modules

`presentation/autobattler/AutobattlerPreview.tsx` provides the reusable UI family:

- `AutobattlerShell`, `ScreenHeader`, `HeroPresentation`, and `EnemyPresentation`
- `ResourceBars`, `BattleArena`, `BattleControls`, and `ItemActivationTimer`
- `InventoryBoard`, `InventoryItem`, `ItemFootprintPreview`, and `StagingArea`
- `ItemTooltip`, `AffinityIndicator`, `RarityIndicator`, `BattleResultPanel`, and `ItemContributionSummary`

`autobattler.css` supplies the obsidian, bronze, and limestone visual language, desktop columns, mobile Battle/Inventory/Details tabs, touch-sized controls, visible keyboard focus, and reduced-motion behavior. The inventory and detail panels can scroll within their viewport. No external UI library or font dependency was added.

The Autobattler view is loaded lazily when the URL query is `mode=ab-preview`. The normal FPS menu and game continue to render through the existing application route. The preview does not read or write FPS save keys.

## Domain and fixture integration

`inventoryPresentation.ts` derives item cells with R1A `occupiedCells`, board markers with `markerBoardCells`, and tooltip geometry with `rotateFootprint` and `transformMarkers`. React renders these results; it does not calculate a second inventory geometry model. The fixture board uses the 6×5 default, 28 unlocked cells, 2 locked cells, 8 placed items and the four-slot staging area. The remaining four fixture items are staged. Concave cells remain empty and selectable board space.

The twelve R1B fixture items are used without substituting gameplay definitions. Existing item art is reused for Bronze Xiphos, Dory, Bronze Kopis, Ember Wand and Bronze Aspis. Seven remaining fixture items use small, locally authored SVG presentation assets under `public/assets/maze/items/preview/`; these are preview illustrations, not newly authored production game art. Every image path goes through the existing `resolveAssetUrl` helper so Vite base paths are respected.

`fixtureReplay.ts` builds the inventory states through R1A commands, resolves combatant snapshots and a BattleSpec through R1B public build APIs, then invokes `simulateBattle` once and caches the immutable result. Replay time is derived from the simulator's event batches, including same-timestamp batches. HP, armor, stamina, status effects, and item timers use those events; presentation speed only advances the playback clock. Result totals come from `BattleResult.itemStats`, with effective damage, armor, healing, activations, rejections, overkill, and overheal shown separately. A simulator error is rendered as a technical diagnostic rather than a defeat.

Tooltip values are assembled from the actual fixture content and tier data. Milli values are formatted as player-facing amounts and basis points as percentages. Fixture descriptions are presented as content descriptions only; the UI adds no synergy, class-bonus, or recipe rules. Board and staging selection both open the same item details, including on touch screens.

## Browser acceptance

The production browser smoke script is `scripts/ab-r1c0-browser-smoke.cjs`. It serves the built application, opens the direct preview route at the root and at `/hf1/`, and checks the FPS main menu, the 6×5 board, item and staging selection, item/hero/enemy assets, real replay, pause, 2× and 4× playback, simulator result, mobile tabs, subpath URLs, and FPS save isolation. It fails on console errors, failed requests, or HTTP errors.

The smoke captures the 1280×720, 1366×768, and 1920×1080 desktop views, 390×844 portrait, 844×390 landscape, a replay frame, replay result, and FPS menu. GitHub Actions uploads these PNGs as the `ab-r1c0-browser-screenshots` artifact with a 14-day retention period. Local captures are written under the ignored `artifacts/ab-r1c0/` directory and are not committed.

The viewport checks verified that the complete board and staging area fit inside the inventory panel at 1280×720 and 1366×768, with no horizontal page overflow at 1280×720 or 1920×1080. At 390×844 the 6×5 board and all four staging places fit in the Inventory tab. At 844×390 the Battle and Inventory tabs both remain reachable, and the board fits without horizontal clipping; the Battle/Details panels can be vertically scrolled in their viewport. The production preview and asset loading were also checked under `/hf1/`.

## Verification record

The following checks ran on the feature branch. Update the record if a later run changes a result.

| Gate | Result |
| --- | --- |
| `npm ci` | Passed |
| `npm run typecheck` | Passed |
| `npm test` | Passed — 42 files, 407 tests |
| `npm run build` | Passed; Vite reports its existing large main-chunk advisory |
| `npm run test:run` | Passed — R6F6, R6F1, HF1, and AB-R1C0 production browser checks |
| `git diff --check` | Passed |
| Production browser root and `/hf1/` smoke | Passed locally; 8 screenshots per deployment path generated by the smoke script |

## Parallel subagent review

Four actual subagents reviewed the integrated branch in parallel, with exclusive file ownership for implementation follow-ups:

- **Architecture / performance (`architecture_review`)** — read-only audit found no confirmed architecture or performance defect. The fixed fixture replay is cached and bounded, the preview is lazy-loaded, and the RAF is cleaned up. The review recorded low-risk eager loading of the fixture's small item illustrations and the existing 2.1 MB Minoan wall texture.
- **Simulator correctness (`simulator_review`)** — found that Bronze Aspis combined its 8-point activation armor and 1-point damage-taken armor into a misleading `Armor 9`. Updated tooltip data to omit ambiguous aggregates while preserving each triggered effect in the details.
- **Regression / CI (`regression_review`)** — added a focused Bronze Aspis regression test and audited CI artifact capture, production browser checks, save isolation, and subpath handling; no additional confirmed regression was found.
- **Visual / responsive (`visual_review`)** — corrected desktop sizing so all four staging item labels fit at 1280×720 and 1366×768, and changed the hero image to a full-image fit to avoid wide-frame cropping.

The lead agent integrated the separate changes and owns the final full-suite verification and PR update. The browser smoke now asserts the inventory panel fits at 1280×720 and 1366×768.

No Google AI Studio compatibility test was performed or is claimed. No new runtime or development dependencies were added. FPS gameplay code and save schemas were not modified; browser coverage verifies the existing menu and sentinel save values across both routes.

## Known boundaries

- This is a fixed fixture presentation, not an item studio or expedition. Staging is intentionally dormant for the battle fixture.
- The fixture selection includes empty board cells and locked cells so the geometry is visible; it is not a progression or unlock system.
- The seven SVG item illustrations are clearly confined to the preview asset directory. Final production art and broader asset coverage belong to later content work.
- The production build still prints Vite's existing main-chunk size advisory; the Autobattler preview itself is split into a lazy-loaded chunk.
- The arena uses the existing 2.1 MB Minoan wall texture, and fixture item art is eager-loaded. Review found no material performance issue for the fixed 12-item preview; revisit these costs if the catalog or arena presentation grows.
- Automated browser screenshots are CI artifacts. They are intentionally not stored as uncompressed repository files.
