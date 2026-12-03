# AB-PLAY05B2 · World hit feedback

This pass adds short, world-scene feedback for actual R2B damage events. It does not change simulation, damage, timing, rewards, or encounter flow.

## Event mapping

- Physical damage uses the existing `bronze_impact.png` as a slash/impact cue.
- A damage event that absorbs armor uses one block cue, including its absorbed and any remaining HP amount.
- A poison tick uses `serpent_venom.png` only when the damage event's `parentEventId` chain reaches a poison `statusTick` and its root/target links agree. A same-time unrelated status does not qualify.
- Burn damage uses `promethean_flame.png`; other magic damage uses `oracle_spark.png`.
- Each visible cue keeps the simulator event ID, source, target, and simulation timestamp. Duplicate IDs are collapsed. A terminal cue reuses the last actual hit and is held briefly while the outcome panel opens; it never holds up or repeats a reward or fight.
- Reduced motion keeps the final cue static and non-flashing. VFX are small scene overlays, not pointer targets, and their asset URLs use the same `BASE_URL` helper as the world.

The current floor's R2B item definitions and `BattleEvent` do not expose ranged/projectile delivery metadata, and no reachable floor enemy or build fires a projectile. The renderer deliberately does not infer a projectile from physical/magic damage or range. `supportsProjectileVisual` is covered with the project's typed `weapon_bow_arrow_shot` projectile profile and a typed melee counterexample; this fixture verifies the gate only, not an Autobattler runtime arrow. No new ranged enemy or item was added. A normal-route spell source is likewise not currently reachable; the magic-to-spell asset mapping is covered by a typed damage-event fixture.

## Verification

- `npm run typecheck` — passed.
- `npx vitest run tests/abPlay05b2CombatVfx.test.ts` — 4 passed.
- `npm test` — 63 files, 528 tests passed.
- `npm run build` — passed (existing large-chunk advisory remains).
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_ARTIFACT_ROOT=/tmp/ab-play05b2-reviewed-root npm run test:ab-play04-browser` — passed from Main menu at `/`. Normal floor routes recorded `slash`, `poison`, and `block` VFX; 65 unique decoded cues had event/source/target/time data. The terminal cue remained the same single event while loot opened, with no resolution delay. The existing smoke also covered 390px touch, reduced motion, FPS-save isolation, input, and floor completion.
- `npm run build -- --base=/sites/maze/` plus the same browser smoke with `AB_PLAY04_BASE=/sites/maze/` — passed. Both Minoan wall variants, floor/ceiling, item art, and VFX assets loaded under the subpath.

The focused screenshots are in [`docs/evidence/AB_PLAY05B2/root`](evidence/AB_PLAY05B2/root) and [`docs/evidence/AB_PLAY05B2/subpath`](evidence/AB_PLAY05B2/subpath). The root live frame shows simultaneous melee and block cues; the final frame shows a settled hit over the cleared enemy tile with the loot tray already open.
