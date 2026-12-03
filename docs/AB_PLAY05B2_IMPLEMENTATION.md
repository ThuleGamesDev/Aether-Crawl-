# AB-PLAY05B2 · World hit feedback

This pass adds short, world-scene feedback for actual R2B damage events. It does not change simulation, damage, timing, rewards, or encounter flow.

## Event mapping

- Physical damage uses the existing `bronze_impact.png` as a slash/impact cue.
- A damage event that absorbs armor uses one block cue, including its absorbed and any remaining HP amount. Valid unmatched HP damage keeps a generic `HIT` cue.
- A poison tick uses `serpent_venom.png` only when the damage event's `parentEventId` chain reaches a poison `statusTick` and its root/target links agree. A same-time unrelated status does not qualify.
- Burn damage uses `promethean_flame.png`; other magic damage uses `oracle_spark.png`.
- Each visible cue keeps the simulator event ID, source, target, and simulation timestamp. Duplicate IDs are collapsed, and only the latest cue per target is shown at once. A terminal hold is available only for a victory and only for positive damage in the terminal `battleEnd` time batch that left the loser at zero HP. Fully absorbed hits and older hits do not qualify. The same event is held briefly while the outcome panel opens; it never holds up or repeats a reward or fight. The hold clears on loot resolution, a new fight, or movement.
- Reduced motion keeps the final cue static and non-flashing. VFX are small scene overlays, not pointer targets, and their asset URLs use the same `BASE_URL` helper as the world.

The current floor's R2B item definitions and `BattleEvent` do not expose ranged/projectile delivery metadata, and no reachable floor enemy or build fires a projectile. Projectiles are deferred until the Autobattler has a real ranged source. The renderer deliberately does not infer one from physical/magic damage or range. No new ranged enemy or item was added. A normal-route spell source is likewise not currently reachable; the magic-to-spell asset mapping is covered by a typed damage-event fixture.

## Verification

- `npm run typecheck` — passed.
- `npx vitest run tests/abPlay05b2CombatVfx.test.ts` — 7 passed.
- `npm test` — 63 files, 531 tests passed.
- `npm run build` — passed (existing large-chunk advisory remains).
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_ARTIFACT_ROOT=/tmp/ab-play05b2-review-root AB_PLAY04_PORT=4175 npm run test:ab-play04-browser` — passed from Main menu at `/` and `/sites/maze/`. Normal floor routes recorded `slash`, `poison`, and `block` VFX; 60 unique decoded cues had event/source/target/time data. The terminal cue remained the same single event while loot opened, with no resolution delay. The draw/retry path showed no stale terminal cue. The smoke also covered 390px touch, reduced motion, FPS-save isolation, input, and floor completion.

The focused screenshots are in [`docs/evidence/AB_PLAY05B2/root`](evidence/AB_PLAY05B2/root) and [`docs/evidence/AB_PLAY05B2/subpath`](evidence/AB_PLAY05B2/subpath). The root live frame shows one latest cue per target side; the final frame shows the same terminal damage over the cleared enemy tile with the loot tray already open.
