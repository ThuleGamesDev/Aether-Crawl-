# AB-R2A – Spatial Synergies & Affinity Resolver

AB-R2A makes declared affinity and spatial rules affect R1B combat while keeping the existing R1A inventory model, R1B simulator, R1C0 preview, R1C1 studio, FPS runtime, and FPS saves in place. The studio remains an internal fixture tool, reached directly at `/?mode=ab-studio` (or beneath a configured Vite base path). Its builds are test data, not production content.

## Content and versioning

`BattleItemTier.synergies` is an optional declarative array. Each rule has a stable tier-local `id`, a selector, a recipient, and an `addPerMatch` modifier. The selector accepts `adjacent`, `marked`, or `global` geometry and optional affinity, item kind, and definition ID filters. Multiple filters are combined with AND. The eight existing affinity IDs are tags only; they add no implicit stats and are not damage types.

Rules are accepted only with the explicit R2A ruleset version `ab-r2a-spatial-rules-v1`. The separate test package is `ab-r2a-spatial-fixtures-v1`. The existing `ab-r1b-fixtures-v1` package and `ab-r1b-rules-v1` ruleset remain synergy-free and keep their previous snapshot shape and combat behavior. A BattleSpec must match the exact content and ruleset versions of its registry; there is no automatic version reinterpretation. The R1C1 build exchange envelope remains schema version 1 and preserves those version references.

The R2A package reuses the twelve R1B fixtures and adds six focused preview items: Thunderforged Xiphos, Aeolus Relay, Aegis Link, Hephaestus' Ember, Laurel of Apollo, and War Standard. Each has explicit tier records I–V. They exercise adjacent, rotated marker, and global rules as well as local rate, direct damage, armor-action, and healing-action bonuses. These values are test hypotheses, not a balance approval. Existing art is reused; missing fixture art is identified as local preview artwork in the Studio.

Reproducible build-pair fixtures cover Storm-Speed (Thunderforged Xiphos with adjacent Aeolus Relays versus the same relays separated), Earth-Defense (Aegis Link with Bronze Aspis on its rotated marker versus off-marker), and Light-Sustain (Laurel of Apollo with Healing Lyre adjacent versus distant). A named extreme-stacking fixture, “10,000% War Standard damage to each global War weapon,” applies a 1,000,000 bps rule to every eligible global weapon and runs through the real simulator. These are deterministic coverage recipes, not production balance recommendations.

R1B compatibility is pinned against a result generated from the unmodified `1dc3b8b760a06601ef52fcca9ffa2daae888994f` baseline: content `ab-r1b-fixtures-v1`, ruleset `ab-r1b-rules-v1`, seed `0x524231`, Bronze Kopis tier I at `(0,0)` for both `theseus` and `gateward`, default R1B stats. The baseline result is a draw at 14,400 ms with 396 events and a 116,324-byte canonical serialization; SHA-256 `8986ef7feb7a35849b0b8084b6ff0a0964f3ddfe774aee51c9171550dc771252` is asserted by `tests/abR2aLegacyBaseline.test.ts`.

## Matching and contribution semantics

- `adjacent` checks orthogonal contact between occupied R1A footprint cells. A diagonal does not match; multiple contact cells between the same two instances count once per rule.
- `marked` uses `InventoryItemDefinition.synergyMarkers` after the R1A rotation/normalization transform. Empty, filtered, locked, and out-of-bounds marker cells remain visible to the Studio, but only unlocked occupied target cells can match.
- `global` selects every other active, placed item on the same board. Staged items, items on the opposing board, and self-targets are excluded.
- Target filters are ANDed. Multiple affinity tags on one target still create one match. Two distinct instances of one definition count separately.
- `source` contributes the amount once for each unique match to the source item. `eachMatch` contributes the amount once to each matched item. Different source instances and rules add independently.
- Matching uses the unmodified validated inventory geometry and content tags. It is not a connected-component or recursive graph evaluation.

## Units and formulas

All synergy values are positive safe-integer basis points (`10,000 bps = 100%`); zero and negative modifiers are rejected in R2A. Contributions are added per unique match without caps; unsafe sums and unsafe resolved actions return a diagnostic instead of clamping.

- `activationRateBps` is item-local. For a timer, the simulator adds the item's local amount to the combatant's existing global rate and active temporary modifiers. The cooldown is `ceil(baseCooldownMs × 10,000 / (10,000 + globalRateBps + temporaryRateBps + localRateBps))`, then the existing ruleset minimum is applied. The denominator must remain positive. Initial delay and an already-running timer are unchanged.
- `damageBonusBps` applies only to declared `damage` actions in the item's snapshot, including declared reaction actions. `armorBonusBps` applies only to `grantArmor`; `healingBonusBps` only to `heal`. Passive starting armor, burn ticks, Wrath/system damage, stamina actions, and unrelated action types are not modified.
- Action amounts are resolved once when building the R2A combatant snapshot: `floor(baseAmountMilli × (10,000 + totalBonusBps) / 10,000)`. Integer arithmetic uses `BigInt`. Both bounds of a random damage range are scaled before the same deterministic RNG path; no random calls are added or reordered.

An item can match a rule but have no action to which that stat applies. The resolver preserves the match and contribution; presentation marks the value as non-applicable where the item has no matching action or timer. This is distinct from a selector with no matching targets.

## Shared resolution and battle snapshots

`autobattler/synergy/resolveSynergyLayout` is the single pure rule resolver used by Studio presentation and the build resolver. It validates with the R1A registry, queries the existing R1A adjacency/marker APIs, and returns stable rule matches, cell diagnostics, aggregate item bonuses, and structured source/rule/match/recipient contribution records. Output is sorted by stable IDs and deeply frozen.

The R2A build resolver stores each item's effective local modifiers and provenance in the snapshot and places the once-scaled declared actions into the existing simulator input. `validateCombatantSnapshot` recomputes the snapshot from the original inventory and versioned content, rejecting edited modifiers, contributions, or action values. R1B snapshots omit the R2A-only fields. The simulator and seed-sweep worker consume the same validated snapshot and combat code.

## Studio integration

The existing `?mode=ab-studio` view uses the R2A fixture package. Both 6×5 boards show selected item rules, exact matches, marker states, and resolved per-item values from the shared resolver. The content editor copies, validates, applies, imports, and exports rules with the existing atomic apply and 1 MiB import limits. Battle setup uses real R2A snapshots; replay uses the deterministic simulator result, and item timers use simulator events. The `?mode=ab-preview` route remains backed by the original R1B fixture package.

Build export stays at envelope v1 with the exact content and ruleset versions. Import of a build with mismatched versions is rejected with a diagnostic. No FPS save format or storage key is read or written by the autobattler studio.

## Verification

Final local gates on the integrated branch:

- `npm ci --cache /tmp/ab-r2a-npm-cache` — passed; the default Cloud npm cache path was absent, so the clean install used the task-local `/tmp` cache.
- `npm run typecheck` — passed.
- `npm test` — 51 files and 453 tests passed.
- `npm run build` — passed. Vite reports the existing large-chunk warning for the 552 KB Three.js and 715 KB application bundles.
- `npm run test:run` — passed, including the FPS main-menu/save, R6F1/HF1 rendering, R1C0/R1C1, and R2A production browser checks.
- `git diff --check` and JavaScript syntax checks — passed.

Production browser screenshots were generated by Chromium at 1366×768, 1920×1080, 390×844, and 844×390 on both `/?mode=ab-studio` and `/r2a/?mode=ab-studio`. The smoke also verifies responsive touch selection, both boards, staging, asset URLs, active versus inactive layout, and actual exported BattleResults: Xiphos activation timers change from 2,156 ms to 2,500 ms when its two Storm neighbors move away. The real seed-sweep worker is compared to the direct simulator for the first seed, outcome, duration, and all item statistics; cancellation is bounded and does not present a partial aggregate. Resolver values are checked through two moves, two undo operations, and two redo operations. R1C0 and the normal FPS entry route and save sentinels are also checked.

Nine R2A screenshots per base path are stored outside the repository in `artifacts/ab-r2a/root/` and `artifacts/ab-r2a/subpath/`. CI uploads them as the `ab-r2a-studio-browser-screenshots` artifact for 14 days. The Worker has bounded workload guards: at most 100 seeds, 500,000 scheduler-work units per battle, 50,000,000 across a sweep, 1,000,000 events per battle, and 1,024 reactions per root; event logs are not retained across sweep runs. JavaScript heap usage is not measured because no explicit heap-budget fixture or telemetry hook exists.

## Review and agent contributions

- Agent A implemented the pure `autobattler/synergy/` resolver and geometry/contribution tests. Its review caught that local rate could not offset a negative global/temporary total; Agent B corrected R2A validation to require a positive per-timed-item denominator while retaining the legacy R1B check.
- Agent B implemented the build snapshot, action scaling, timer, and wide-range RNG integration with regression tests. The R1B fixed-seed golden is independently generated from the unmodified PR #43 baseline and now pinned in `tests/abR2aLegacyBaseline.test.ts`.
- Agent C implemented R2A Studio presentation, content authoring, tooltip/details, board highlights, preview deltas, and fixture setup. Review fixes keep item selection/swap compatible with keyboard focus, show non-applicable stored bonuses as effective `0` with a reason, and preserve the four occupied staging slots expected by R1C1 workflows.
- Agent D implemented the production browser smoke and independently reviewed the integrated behavior. Its checks cover worker parity/cancellation, import/export/version rejection, touch, resolver history, root/subpath routing, and FPS-save isolation. The legacy R1C1 smoke target was updated from the retired `xiphos` fixture ID to `storm-xiphos`, preserving the invalid-drop regression.
- The lead integrated the shared content/schema/registry and R2A fixtures, added named layout pairs and the extreme-stacking fixture, updated README/roadmap/docs/CI, and closed the cross-agent findings.

The audit found no remaining reproducible code defects. JavaScript heap measurement remains an explicit verification limitation; no Google AI Studio compatibility was tested or claimed.

## Scope boundary and follow-up

AB-R2A implements static spatial rules only. Dynamic trigger conditions, status interactions, generic activation chains, and their extreme-build review remain in AB-R2B. Economy, crafting, class passives, PvP, and a production expedition are outside this wave.
