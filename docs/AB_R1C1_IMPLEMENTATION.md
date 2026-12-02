# AB-R1C1 — Interactive Item Studio & Build Sandbox

## Scope and baseline

AB-R1C1 extends the fixture-only AB-R1C0 presentation into a local developer tool. It starts from `origin/main` at `98a1e8e`, including merged PR #40 (static artwork) and PR #41 (the AB-R1C0 preview). The change preserves the ordinary FPS route, the fixed `?mode=ab-preview` fixture, and all FPS save namespaces. It adds no dependencies, backend, expedition state, runtime battle rules, or automatic persistence.

## Routes

- `/?mode=ab-studio` opens the internal **Development Studio** from a production Vite build.
- Under a Vite base path, append the same query to that base, for example `/hf1/?mode=ab-studio`.
- `/?mode=ab-preview` remains the fixed R1C0 replay. The normal root route remains the FPS menu.

The studio is lazy-loaded and explicitly labels both builds as local test data. Studio import/export uses downloaded JSON; no local-storage key is created or read for studio state.

## UI and domain integration

`presentation/autobattler/studio/ABStudio.tsx` provides the shared shell and contextual work area. Desktop uses a left hero / center workspace / right opponent composition; the two side boards and the center workspace have internal scrolling. Mobile exposes Hero Board, workspace and Opponent Board tabs. Existing portrait and item art use `resolveAssetUrl`.

`presentation/autobattler/studio/inventory/InventoryEditor.tsx` controls each side independently. It creates catalog instances and edits them only through R1A `applyCommand`/`previewCommand` and inventory validation. It supports move, quarter-turn rotation preview, swap, remove, board/staging transfer, clear-one-board, undo/redo and keyboard/pointer/touch interaction. A multi-step relocation is applied to an immutable candidate and published only if its final R1A placement validates. The four-slot staging state is preserved and remains excluded from combat snapshots by the R1B resolver. Item shapes, occupied cells, markers, and rotations are displayed from domain-derived presentation data.

`presentation/autobattler/studio/content/ContentEditor.tsx` edits the current R1B `ContentPackageInput`. Drafts are separate from active content. It edits definitions, integer-cell shapes and markers, affinities as labels, rarity, item kind, local icon IDs, tiers, passive bonuses, cooldowns, stamina costs, supported triggers and typed R1B actions. Human values convert exactly to milli-units and basis points. `ContentRegistry.create` supplies the final schema validation; applying a draft also validates both current boards and both combatant snapshots before replacing active content. Invalid geometry or board conflicts do not silently alter the current workspace.

Content authoring does not implement affinity effects, marker bonuses, generic triggers, classes, recipes, crafting, prices, or R2 effect resolution. Markers remain geometric previews.

## Versioned exchange and safety

Build export uses `presentation/autobattler/studio/buildExchange.ts` with schema `motm-ab-r1c1-build`, version `1`. The envelope records both combatant IDs, base stats and R1A inventories, plus seed, `contentVersion`, and `rulesetVersion`. Imports are limited to 1 MiB and rejected atomically for unknown envelope versions, mismatched content/ruleset references, malformed or unsafe values, invalid IDs, or invalid R1A/R1B builds. Content JSON is also limited to 1 MiB and passed through `ContentRegistry.create`; imported data is never executed.

There is no studio autosave. The tool does not read, write, migrate, or delete FPS saves.

## Battle replay and analysis

`presentation/autobattler/studio/battle/BattleSandbox.tsx` resolves both snapshots with `resolveCombatantSnapshot`, creates a versioned `BattleSpec` with `createBattleSpec`, and calls `simulateBattle` only after an explicit Run Battle action. The spec/result are retained for that replay. Playback, seeking and 1×/2×/4× speed only derive a frame from the immutable, timestamp-batched simulator events; they do not resimulate. Both boards and content edits lock during replay. Event identity keys encode combatant and item IDs as JSON tuples, so equal or delimiter-containing instance IDs remain distinct.

The result view reports outcome, duration, per-side/per-item damage, effective damage, armor, healing, overkill, overheal, activations, rejections, status ticks and reactions. Simulation errors remain technical errors. Aggregate display and sweep totals reject unsafe integer sums rather than rounding them.

Seed sweeps use `presentation/autobattler/studio/battle/sweepWorker.ts` and the same public R1B build/combat modules. They offer 10, 50 and 100 seeds, use an explicit uint32 sequence with wraparound, return progress and summary totals without retaining every event log, and can be stopped by terminating the worker. The UI enforces the current R1B browser ceilings (1,000,000 events per battle, 1,024 reactions per root, 500,000 scheduler-work steps) and a maximum aggregate of 50,000,000 scheduler-work steps per sweep. These are technical workload checks, not stat caps; the simulator and item stats are not clamped.

## Verification

The production browser smoke is `scripts/ab-r1c1-browser-smoke.cjs`; it is included in `npm run test:run` and CI. It covers the studio route, both R1A boards, catalog placement, pointer/touch selection and movement, staging, invalid drops, undo/redo, content/build JSON exchange, a real simulator run, replay controls, seed sweep/cancellation, save isolation, original FPS menu and R1C0 preview, desktop and mobile layouts, and root/subpath asset resolution. The final browser run covered 1280×720, 1366×768, 1920×1080, 390×844, and 844×390 at `/` and `/hf1/`. A real touch-enabled 390×844 context transferred a staged fixture item to the board, selected a placed item, and moved it to an open cell. The replay capture showed the registered dungeon wall and floor assets behind both combatants. Screenshots are written under ignored `artifacts/ab-r1c1/` and uploaded by CI as `ab-r1c1-studio-browser-screenshots`.

Final verification on 2026-12-02:

| Check | Result |
| --- | --- |
| `npm ci --cache /workspace/.npm-cache` | Passed; no lockfile change. The default npm cache directory was unavailable in the environment. |
| `npm run typecheck` | Passed. |
| `npm test` | Passed: 45 files, 418 tests. |
| `npm run build` | Passed; existing Vite advisory reports a bundle chunk above 500 KB. |
| `CHROMIUM_PATH=/workspace/.pw-browsers/chromium-1255/chrome-linux64/chrome npm run test:run` | Passed. R6F6: 6 checks/5 screenshots; R6F1: 4 checks/29 screenshots; HF1: 4 checks/23 screenshots; R1C0: 12 assertions at root and `/hf1/`; R1C1: 10 assertions at root and `/hf1/`, plus touch selection/move at 390×844. |
| `CHROMIUM_PATH=/workspace/.pw-browsers/chromium-1255/chrome-linux64/chrome npm run test:ab-r1c1-browser` | Passed on `/` and `/hf1/`; 9 screenshots per route. |
| `node --check scripts/ab-r1c1-browser-smoke.cjs` | Passed. |
| `git diff --check` | Passed. |

Chromium screenshots are automated visual evidence. They are not a human playtest or Google AI Studio acceptance; Google AI Studio was not tested.

This environment stores npm's cache and Playwright's Chromium in workspace paths, so the final commands set `--cache /workspace/.npm-cache` and `CHROMIUM_PATH` explicitly. The initial default-path attempts failed because those default directories were absent; the commands listed above passed after selecting the installed paths.

## Review record and limitations

The work used actual parallel Codex agents with disjoint implementation ownership. Inventory & Interaction Engineer (`/root/inventory_editor`) delivered `presentation/autobattler/studio/inventory/`; Content Tools Engineer (`/root/content_editor`) delivered `presentation/autobattler/studio/content/`; Battle & Analytics Engineer (`/root/battle_sandbox`) delivered `presentation/autobattler/studio/battle/`. QA & Review Engineer (`/root/qa_review`) added the focused tests and production browser smoke. The lead owned the shell, routes, build exchange, shared contracts, fixture inventory extraction, roadmap, documentation and CI integration.

After integration, the inventory, content and battle engineers reviewed their respective paths; `/root/performance_review` reviewed replay and worker lifecycle/scaling; `/root/visual_review` performed read-only review of final production captures; and QA performed the integrated regression, root/subpath and touch checks. No independent code reviewer edits were applied.

Integrated read-only review findings were fixed before delivery:

- Inventory review found cross-board keyboard/drag leakage, Escape not clearing selection, a stale grab anchor after failed moves, and a pointer-down selection ordering issue that prevented cell swaps. Board controls are scoped to their editor, cross-board drops are rejected, canceled drags clear transient selection, failed operations preserve the anchor, and selection is committed after a successful operation. Browser coverage verifies cross-board rollback, Escape, Dory rotation, swaps, staging, and touch placement.
- Content review found that “New item” ambiguously cloned the selected fixture and that parseable invalid imports hid registry diagnostics. New items now start as a clean one-cell common relic draft, and validator codes/diagnostics are shown.
- Battle review found impractical imported workload budgets, cancellation latency, delimiter-collision event keys, unsafe aggregate arithmetic, and excess replay-result serialization. Studio workload ceilings and aggregate budgets now reject excessive work, cancellation terminates the worker, replay identity uses JSON tuple keys, unsafe sums produce diagnostics, result serialization happens only on export, and replay checkpoint lookup uses binary search.
- Performance review independently confirmed the result-log copy and linear checkpoint scan; both were removed. The replay UI still handles large but valid event logs in the browser, and no separate performance profile was run.
- Initial visual review found inaccessible lower board/staging and sweep controls plus very small labels. Side boards and the battle workspace now scroll internally, the 1366×768 battle setup is compacted so all Seed Sweep choices fit with its heading visible, the 1920×1080 opponent legend and staging area have separate rows, and dense editor metadata is at least 9px. Final root and `/hf1/` captures were re-reviewed across desktop, mobile, editor and replay states with no new visible defects. At 1280×720 and 1366×768, lower staging cards remain reachable through panel-local scrolling instead of being in the initial viewport.

The final production smoke produced 18 ignored PNGs (9 each under `artifacts/ab-r1c1/root/` and `artifacts/ab-r1c1/subpath/`). The CI workflow uploads these as a 14-day artifact. The existing HF1 regression smoke rewrites its checked-in baseline evidence during tests; those unrelated generated changes were reverted before delivery.

Known boundaries: studio drafts are session-only; custom definitions are test content; recipe authoring, content catalogs beyond the twelve R1B fixtures, autosave, live dungeon exploration, and production Autobattler expedition flow are out of scope. The existing main FPS/Three.js bundle continues to produce its pre-existing Vite large-chunk advisory.
