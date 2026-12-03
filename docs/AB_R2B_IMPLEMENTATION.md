# AB-R2B — Dynamic Triggers, Status Interactions & Safe Activation Chains

Status: implementation complete; final gates and pull request are in progress on `codex/ab-r2b-dynamic-triggers-status-interactions`.
Baseline: PR #44 merge `5fc6329d21b72d578db4952b2954f7fc8fe818d2`.

## Contract frozen before implementation

R2B adds the independently versioned package `ab-r2b-dynamic-fixtures-v1` and ruleset `ab-r2b-dynamic-rules-v1`. The existing R1B and R2A package versions remain strict and keep their previous simulation/event semantics. R2B inherits R2A spatial resolution and single-pass snapshot scaling, then adds declarative runtime effects. `?mode=ab-preview` stays R1B. The existing Item Studio continues to accept explicitly versioned R1B/R2A imports and selects R2B fixtures as its new test package.

An effect is identified by the tuple `(combatantId, itemInstanceId, effectId)`. Its optional R2B fields are a flat AND-list of typed conditions, an optional integer `chanceBps` from 0 to 10,000, and an optional positive integer `internalCooldownMs`. Conditions and actions are discriminated data only; no executable expressions, functions, name-based gameplay branches, nested OR trees, or UI-side combat calculations are supported. R2B-only fields/actions/triggers are rejected by R1B/R2A registries. R2B status profiles are supplied in the versioned ruleset as typed `statusDefinitions`; the R2B package defines Burn, Poison, Bleed, Shock, Chill, and Regeneration exactly once.

### Trigger and event semantics

R2B supports `battleStart`, `onActivate`, `onOwnHit`, `onDamageDealt`, `onDamageTaken`, `onArmorGained`, `onHeal`, `onStatusApplied`, and `onStatusTick`.

- `battleStart` evaluates both combatants from the fully initialized start state before any regular item timer is scheduled. Both sides are collected and sorted into one start wave.
- `onActivate` means an accepted regular or explicitly triggered extra activation. Rejected stamina checks do not emit it. Event tags identify `regular-activation` versus `extra-activation`.
- `onOwnHit` requires a positive raw damage event whose source is the listener item instance. `onDamageDealt` sees positive item-attributed damage by the owner; `onDamageTaken` sees positive raw item-attributed incoming damage. Armor-only damage can match these triggers; a condition may require positive effective HP damage or armor absorption explicitly.
- System/Wrath and `allowReactions: false` events never open a new R2B reaction chain. `onArmorGained` requires positive credited armor. `onHeal` requires positive effective HP healing, excluding overheal. `onStatusApplied` requires positive newly applied stacks. `onStatusTick` represents an actual scheduled periodic tick. Expiry and removal are observable but are not positive status applications.
- For an activation batch, all primary actions and simultaneous damage/healing resolve before trigger conditions inspect combatant state. The same applies after each complete reaction wave. No per-item intermediate state or player-first evaluation is exposed.
- Conditions include owner/opponent HP thresholds in basis points of max HP (`below` is strict, `atOrAbove` is inclusive), armor/stamina minimums, status stack minimums, event damage type/status/effective amount filters, activation kind, and source-item filters. Source-item filters may require the listener itself or an R1A/R2A-resolved adjacent/marked/global item on the same board, optionally AND-filtered by affinity, kind, or definition ID. Staging and opposing-board items never match.
- Conditions are evaluated before proc chance. Addressable RNG is consumed only for a matching trigger whose conditions pass and whose listener is not guarded or on internal cooldown. Accepted effects start their ICD at the reaction time. An effect identity may be accepted at most once per causal root; a target item may receive at most one extra activation per root. Independent later roots remain eligible.
- Root assignment remains explicit: the `battleStart` event is one shared start root; each accepted regular activation is a unique root even when both sides activate at once; each individual source-attributed periodic status tick has a unique root; actions and extra activations retain their cause root. Simultaneous primary actions still resolve in one shared state batch. After that batch, trigger facts are grouped by root and sorted by canonical source/event IDs. Each listener/root selects the first event in that stable order that satisfies its trigger and all conditions; event-based conversions read that event's payload, never an aggregate. A condition-failed event does not consume chance, ICD, or the listener guard, so a later wave in the same root may qualify. Once conditions pass, chance is rolled once per listener/root using a structured key `(seed, root, combatant, item instance, effect)`; a failed proc is final for that root. Duplicate events still count as candidate checks.
- One reaction wave evaluates all currently pending roots against the same immutable post-batch combatant/status view. All accepted derived actions resolve together as the next state batch before any later wave evaluates conditions. A root remains live while any event, candidate, action, or extra-activation request for it is queued; root-local guards/work counters are removed only when that root reaches quiescence.
- The pure trigger helper boundary is `matchesTrigger(trigger, fact)`, `evaluateConditions(conditions, context)`, and `effectIdentity(combatantId, itemInstanceId, effectId)`. A shared selector query is anchored at the listener/action-owner item and treats the event-source/trigger-item as the candidate; `marked` therefore uses the listener's rotated markers. It filters the same board through the existing R1A/R2A resolver, excludes self/staging, and returns stable IDs.
- Event amount conditions use explicit units and names: `rawDamageMilli`, `effectiveHpDamageMilli`, `armorAbsorbedMilli`, `effectiveHealingMilli`, `armorGainedMilli`, `statusStacksAdded`, or `statusStacksAtTick`. Values are compared with `>= threshold` in those same units (stack measures are integer stack counts). Damage measures are valid only on damage triggers, effective healing only on `onHeal`, armor gain only on `onArmorGained`, added stacks only on `onStatusApplied`, and current stacks only on `onStatusTick`. Damage type, status ID, and activation-kind conditions are likewise rejected for incompatible triggers. A source-item condition examines the actual triggering event source and fails if the event has no item source.
- Reaction evaluation, condition results, suppression reasons, source/target, roots/parents, trigger, tags, and actual actions are represented in simulator events or bounded aggregate diagnostics. UI chains are projections of those real events.

### Status ledger

R2B status identity is `(target combatant, status ID, source combatant, source item instance, source effect ID)`. Reapplying from the same source adds stacks, refreshes expiry, and preserves an already scheduled next-tick phase; different sources remain separate. Periodic statuses remove one stack after each completed tick. At batch timestamp `t`, statuses with `expiresAtMs < t` expire before actions; statuses with `expiresAtMs === t` remain visible through regular activations, due ticks, primary resolution, and every reaction wave at `t`. A due periodic tick at `t` resolves before expiry. After reaction quiescence and the terminal check, surviving entries with `expiresAtMs <= t` emit `statusExpired` and are removed before the next batch; expiry is observable but is not a trigger. If the battle terminates at `t`, no later expiry event is emitted. A same-time reapplication refreshes the entry before this final expiry pass. Chill slow sums `stacks × slowBpsPerStack` across all active source entries at the timer-scheduling boundary using `BigInt`. All values below are initial test-fixture tuning hypotheses, centrally defined by the R2B ruleset rather than per-item special cases.

Status behavior is data in the R2B versioned ruleset, not per-item code. Each `statusDefinitions` entry has a status ID, behavior (`periodicDamage`, `periodicHeal`, `counter`, or `slow`), duration, explicit `add` stack policy and `refreshDuration` policy, and only the behavior-specific fields: tick interval/amount/damage type for periodic statuses or `slowBpsPerStack` for Chill. Periodic damage/heal profiles declare one stack lost after each tick. The R2B ruleset validates exactly one entry for each of the six implemented statuses. The R2B `applyStatus` action is exactly `{ type: 'applyStatus', target, status, stacks }`; R1B/R2A keep their legacy Burn action shape.

| Status | Lifetime and tick | Effect per stack | Damage/healing | Stack/refresh |
| --- | --- | --- | --- | --- |
| Burn | 4,000 ms; 1,000 ms tick | 1,500 milli | Magic damage | Add; refresh expiry; decay one stack per tick |
| Poison | 8,000 ms; 1,000 ms tick | 1,000 milli | Magic damage | Add; refresh expiry; decay one stack per tick |
| Bleed | 6,000 ms; 1,000 ms tick | 1,000 milli | Physical damage | Add; refresh expiry; decay one stack per tick |
| Shock | 6,000 ms; no periodic tick | Explicit stacks only | None | Add; refresh expiry |
| Chill | 5,000 ms; no periodic tick | 500 bps slow per stack | None | Add; refresh expiry |
| Regeneration | 5,000 ms; 1,000 ms tick | 1,000 milli | Healing | Add; refresh expiry; decay one stack per tick |

Status ticks carry source attribution. Periodic damage follows normal Armor/HP rules; regeneration reports effective healing and overheal separately. Chill modifies only timers scheduled after its application: R2B calculates the raw prospective cooldown from the existing global + temporary + local rate denominator without clamping, multiplies that duration by `(10,000 + total chill slow bps) / 10,000` with ceiling and `BigInt`, then applies `minCooldownMs`. This R2B path leaves the R1B/R2A cooldown helper and ordering unchanged. An already scheduled timer is never rescaled. Overflow or an unsafe scheduled integer is a `simulationError`; no stat/stack/rate balance caps are added. Curse and Soul remain unimplemented.

### R2B actions and extra activations

Existing `damage`, `heal`, `grantArmor`, `modifyStat`, `applyStatus`, and `gainResource` stay available. R2B adds:

- `removeStatus`: `{ type, target: 'self' | 'opponent', status, stacks: positive integer | 'all' }` removes one explicitly named negative status (`burn`, `poison`, `bleed`, `shock`, or `chill`). Source entries are visited in a stable order; regeneration cannot be removed by this action.
- `convertStat`: non-consuming conversion from the owner's current Armor pool, the selected `onHeal` trigger event's effective healing, or the opponent's current stacks of one named status into a typed output `{ type: damage, target, damageType } | { type: grantArmor | heal, target }`. Use a nonnegative integer numerator, positive denominator, and floor rounding with `BigInt`; read the source once at the reaction-wave boundary. No conversion silently spends its source.
- `triggerItem`: target an active, placed item on the same side by the shared R1A/R2A spatial selector; choose stable first match or deduplicated each-match. Targets must differ from the source item and have a normal `onActivate` effect. Staging items are excluded.

An extra activation is queued in the current root's deterministic reaction waves, pays the target item's normal stamina cost, does not alter its regular timer, and is rejected without retry if stamina is insufficient. A triggerItem listener is accepted (and starts its ICD/root guard) only if its selector resolves at least one eligible target. For a selected target, the once-per-root target guard is reserved before attempting cost; insufficient stamina emits a rejected extra activation and is never retried in that root. All requests produced by a wave reserve against the stamina state at the end of that wave, in stable owner/item/effect/target order; gains from that completed wave are available, but requests do not see gains from other queued extra-activation actions. Extra `onActivate` effects are emitted only after the cost succeeds. It retains the causal root and adds explicit `extra-activation` tags; its trigger event is distinct from the `triggerItem` request. Extra-activation and regular-activation statistics are reported separately. Terminal state is checked after all trigger facts caused by the completed reaction batch are drained, so an accepted extra activation always receives its `onActivate` evaluation even when another action in that batch is lethal; no event is emitted after `battleEnd`. Dynamic conversion outputs are not re-scaled by R2A snapshot synergies; declared snapshot actions are scaled exactly once during snapshot construction.

Runtime and Studio share the same extra-target resolver. It filters spatial matches to placed active items with a timer and at least one `onActivate` effect, then applies stable `firstMatch`/`eachMatch` selection. Selector work is charged before inventory inspection and expansion, including board and instance validation, placed-footprint and marker transforms, geometry expansion, candidate filtering, target eligibility, identifier-string length during validation/lookups, and worst-case stable-ID sort comparisons. The query validates once and uses that inspected state for geometry, avoiding duplicate full-board scans.

R2B events continue the existing scalar `BattleEvent.data` serialization so legacy golden results stay byte-compatible. R2B emits `reactionTriggered` when a listener accepts a matching event and `reactionSuppressed` for evaluated listener/root/trigger failures; each carries listener source, trigger, triggering event ID as parent, root ID, and a reason/condition result. Activations carry `activationKind` and matching tags. `extraActivationRequested`, `conversionResolved`, and `statusRemoved` record targets, costs, input/output values, numerator/denominator, stacks before/removed/after, and source identity. `statusApplied` carries status ID, added/total stacks, expiry, refresh, and next tick; `statusTick` carries status ID, stacks, cadence, tick value/type and next expiry; `statusExpired` carries status ID, remaining stacks and reason. Every R2B final status exposes status ID, full item/effect source, stacks, `nextTickMs` when periodic, and `expiresAtMs`. R2B item stats expose regular/extra/rejected activations, accepted/suppressed reactions, stack adds/removals, conversions in/out, and existing damage/healing/armor/tick fields. The seed-sweep report advances its own schema version when these fields are added; it aggregates the same simulator counters/events and never stores per-seed event logs.

### Determinism and work limits

All RNG uses addressable keys composed from structured semantic IDs (not delimiter concatenation), root, combatant/item/effect, and activation index. Stable IDs sort every listener, selector result, queue, and source-removal order. Each matching listener/event candidate consumes one `maxReactionsPerRoot` unit before root guard, ICD, condition, and chance checks; condition-failed and duplicate event candidates count. A successful listener is only accepted once/root; an ICD-blocked or root-guarded candidate is still charged. Work accounting includes event/trigger-fact scans, conditions, selector expansion, ICD/root-guard outcomes, queueing, actions, periodic ticks, expiry, and rejected extra activations. R2B keeps the existing limits: 1,000,000 events/battle, 1,024 reaction checks/root, and 500,000 scheduler-work units/battle; its registry rejects R2B packages that raise any of these ceilings. Limits are not raised to hide defects. Overflow and budget errors return `simulationError` with code/source, never a normal victory/draw/timeout. Root-local guards/work counters are released only after all facts/actions/extras for that root are drained. Sweep workers keep the existing 100-seed/50,000,000-work limits and cancellation behavior; they do not retain all per-seed event logs.

## Versioned fixture catalog

R2B extends the R2A test catalog with ten items, each with explicit tier I–V records and the existing 6×5 inventory geometry. Their numbers are simulator fixtures for testing, not approved balance. New item illustrations are local SVG preview art and are labeled as non-final in the Studio.

| Item | Tested behavior |
| --- | --- |
| Thunderstone | Physical activation and conditional Shock on positive effective own-hit damage. |
| Zeus' Conduit | Storm-marker selector requests a root-bounded extra activation after Shock application. |
| Titan's Hammer | Physical strike plus non-consuming current-Armor conversion. |
| Shield of Retribution | Armor gain and a bounded damage reaction. |
| Venom Fang | Physical strike and source-attributed Poison. |
| Bloodletting Kopis | Physical strike and conditional source-attributed Bleed. |
| Poseidon's Pearl | Chill application and Magic damage. |
| Demeter's Seed | Source-attributed Regeneration. |
| Apollo's Vessel | Effective-healing to Armor conversion, excluding overheal. |
| Purifying Laurel | Stable removal of selected Poison and Bleed stacks. |

The 13 named Studio fixtures are paired by seed and base stats where comparison is intended: Storm Chain linked/unmarked, Armor Engine/Physical Burst, Fire/Burn–Water/Chill, Poison & Bleed–Healing & Cleanse, Healing → Armor–Burst Strike, plus Extreme Armor & Rate, Storm Chain Root Guard, and Heal → Armor → Retaliate. The browser Studio selects these versioned builds; the simulator consumes their validated snapshots through the existing build APIs.

## Pre-change simulator baseline

Captured and run twice from the unchanged tree of `5fc6329d21b72d578db4952b2954f7fc8fe818d2` before implementation. The full fixed input is executable in `tests/abR2bLegacyBaseline.test.ts`:

- Content/rules: `ab-r2a-spatial-fixtures-v1` / `ab-r2a-spatial-rules-v1`.
- Seed: `0x523241`.
- Default stats for both combatants: max/current HP `100,000` milli, max/current stamina `60,000` milli, regen `6,000` milli/s, armor `0`, activation rate `0` bps.
- Theseus: tier I Thunderforged Xiphos instance `r2b-stormblade` at `(0,0)`, rotation `0`; tier I Aeolus Relay `r2b-relay` at `(1,0)`, rotation `0`.
- Gateward: tier I Bronze Kopis `r2b-kopis` at `(0,0)`, rotation `0`.
- Baseline: Gateward victory at `14,400 ms`, 378 events, canonical serialization 109,656 bytes, SHA-256 `dbc6513a3b92991f558b43553e614e64b994eee32b3f72142e4b252235cb9429`.
- The older R1B PR #43 golden in `tests/abR2aLegacyBaseline.test.ts` remains unchanged.

## Implementation and verification log

### Implemented scope

- Added the separately versioned R2B ruleset/content registry and fixture package; old R1B and R2A paths remain behind their original version checks. `?mode=ab-preview` continues to use the R1B fixture replay. The browser Studio selects R2B as an explicitly labeled test package.
- Extended the existing deterministic simulator with typed trigger facts and flat AND conditions, stable source/target resolution through the R1A/R2A resolver, addressed chance rolls, per-effect cooldowns, status identity/provenance, status tick/removal/expiry, integer conversions, and same-root extra activation waves.
- Defined terminal checks after causal facts produced by a batch drain to quiescence. An accepted extra activation therefore receives its `onActivate` trigger evaluation even when a sibling action is lethal; no later event follows `battleEnd`.
- Charged selector validation/expansion, identifier handling, status-ledger scans/sorts (including final-state projection before `battleEnd`), condition status checks, status-stack conversions, periodic tick collection, expiry, removal, and action work against the existing scheduler budget. Budget exhaustion returns `simulationError` with the responsible source; the configured limits were not raised. An error result does not serialize a partial R2B status ledger as a complete final state.
- Added the R2B fixture set and 13 named Studio scenarios. The linked/unmarked Storm Chain, status interactions, conversion/cleanse, and extreme/cycle cases use validated builds through the existing build APIs. Preview illustrations are local SVG test art and are labeled as non-final.
- Extended the existing Content Editor, inventory selector preview, replay chain inspector, status chips, result analytics, and cancellable worker seed sweeps. Direct simulation and worker reports use the same validated snapshots and simulator result.
- Added the baseline golden, domain/studio/integration tests, root and `/r2b/` production-browser smoke, FPS save sentinels, and CI screenshot upload with 14-day retention. `package-lock.json` and dependency versions are unchanged.

### Agent contributions and reviews

- **Lead:** owned shared schema/versioning and registry, fixture package, public exports, build integration, CI/smoke wiring, final integration, and repository documentation.
- **Trigger & Condition Engineer:** authored `autobattler/combat/r2bTriggers.ts`, `autobattler/synergy/selector.ts`, and `tests/abR2bTriggers.test.ts`. Review identified source-ID string work missing from a self-source lookup; the integrated fix charges both definition and condition IDs. The final review found no remaining selector/self-source work gap.
- **Combat & Status Engineer:** authored the R2B simulator/status integration and `tests/abR2bCombat.test.ts`, including `autobattler/combat/simulator.ts`, `model.ts`, and `cooldown.ts`. Review confirmed lethal reaction waves drain accepted extra-activation facts before terminal checks and identified the status-ledger charging gap; that gap is now covered by deterministic charging and targeted regressions.
- **Studio & UX Engineer:** extended `ABStudio`, `BattleSandbox`, replay/seed sweep/worker, Content Editor, `InventoryEditor`, tooltips, and `tests/abR2bStudio.test.ts` for versioned fixture selection, typed editing, resolver-backed target highlights, replay/status/chain/results, and export/sweep data.
- **QA Engineer:** authored `tests/abR2bIntegration.test.ts` and `scripts/ab-r2b-browser-smoke.cjs`; the smoke exercises root and `/r2b/`, direct/worker parity, linked/unlinked builds, 50-seed completion, 100-seed cancellation, save isolation, responsive views, and real simulator events. Independent review found the 10-seed report assertions and selected-target screenshot missing. The smoke now checks `seedCount`/`attempted` and captures the resolver-backed marked target.
- Independent final review findings resolved: status-ledger work charging including final-state materialization, lethal-wave terminal ordering, selector work budget, Studio target-highlight evidence, 10-seed report assertions, and the final documentation log. No Copilot review, inline comment, or issue comment was present at the final PR check.

### Profiling boundaries

Final local profiling used 20 simulator runs after three warm-ups and timed only the simulator call; snapshot construction, browser rendering, and result screenshot work were excluded. On Node v24.22.3/Vitest 5.1.2, linked Storm Chain measured median 4.600 ms, p95 6.000 ms, mean 4.675 ms across 446 events. Extreme Armor & Rate measured median 0.574 ms, p95 0.938 ms, mean 0.638 ms across 36 events. These are fixture-level local samples, not a performance guarantee. No heap or GPU profiler was run.

### Verification log

Executed successfully on the feature branch:

- `npm ci --cache /workspace/.npm-cache`
- `npm run typecheck`
- `npm test` — 57 files, 503 tests passed.
- `npm run build` — passed; Vite reported the existing large-chunk warning (`three` 552.42 kB and app entry 714.89 kB minified).
- `CHROMIUM_PATH=/usr/bin/chromium npm run test:run` — passed. This includes the FPS main-menu, save/continue, WebGL and fallback checks; HF1 art/browser checks; R1C0, R1C1, R2A root/subpath, and R2B root/subpath browser suites.
- `CHROMIUM_PATH=/usr/bin/chromium npm run test:ab-r2b-browser` — passed independently at `/` and `/r2b/` against production bundles.
- `git diff --check` and the staged diff check passed before commit.
- GitHub Actions for PR #45: `validate` passed; `browser-smoke` passed.

R2B's production smoke asserts the linked build creates six accepted extras while the unmarked build creates zero, compares direct simulation and worker first-seed output, asserts exact 10- and 50-seed counts, verifies 100-seed cancellation produces no complete result, and checks FPS save sentinels. Both browser paths exercised 1366×768, 1920×1080, 390×844 touch portrait, and 844×390 touch landscape without horizontal overflow. The selected linked Thunderstone target appears in `studio-spatial-target-1366x768.png`.

Review screenshots and imported JSON are ignored under `artifacts/ab-r2b/root/` and `artifacts/ab-r2b/subpath/`; CI uploads PNGs for 14 days. Captures include the FPS menu, selected spatial target, real storm-chain replay, 1920×1080 desktop, portrait, and landscape. No large screenshot was added to tracked evidence.

The focused and full browser suites were executed; a human playtest, GPU profiling, and heap profiling were not executed. The known Vite chunk-size warning is documented above. Google AI Studio was not tested.

Pull request: https://github.com/ThuleGamesDev/Aether-Crawl-/pull/45 (open; not merged). Merge remains for the repository maintainers.

### Known limits and handoff

- Fixture numbers and item effects are engineering hypotheses, not approved balance. No human playtest, GPU profile, or heap profile has been performed.
- SVG illustrations are explicitly local preview art, not final production assets. Curse and Soul statuses remain unimplemented; no extra trigger/effect families are implied.
- R2B remains test-only content. Shop, loot, crafting, class passives, expedition runtime, PvP, and Google AI Studio import-recovery are out of scope. The next wave is AB-R3 — Economy, Loot, Market, Fusion & Bag Expansion.
- The production Vite build reports the existing large-chunk warning (`three` 552.42 kB and app entry 714.89 kB minified). Google AI Studio compatibility has not been tested or claimed.
