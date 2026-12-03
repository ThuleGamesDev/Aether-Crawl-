# AB-PLAY04 — First complete labyrinth floor

## Base and scope

This early playable floor slice is based on `main` at merge commit
`2c12210cbd9597920c23fdbe4387e341ffeb9eb6` (current `main`, including the
merged Palace wall and Polyomino artwork updates). It extends the
existing **Play Autobattler Demo** menu route. R1A inventory placement and the
R2B deterministic simulator remain the gameplay authorities. The floor run is
held in component state; it does not read or write the FPS save keys. FPS, the
Studio, extra classes, crafting, PvP and meta-progression are outside this step.

## Floor and route rules

- The 15×11 floor has a shared entrance, a safer north passage, a riskier south
  treasury, and a common crossing at `(8,5)`. The floor map marks the passages,
  visible foes, Charon, guardian and sealed exit.
- Before moving, the player chooses a start kit from existing items: Bronze
  Xiphos II for the safer north route, Bronze Aspis II for a narrow but winnable
  first South fight, or the Kopis-only challenge start. The seed-fixed Aspis
  result leaves 1,336 HP before the normal post-victory full heal; the Kopis-only
  build loses to the same Gateward. Thus the fresh-run South route is playable
  without erasing its higher risk. The North fork label reads its item name and
  tier directly from that encounter's item-drop data.
- North: defeat the 24 HP Labyrinth Raider for 8 Drachmas and a Tier III Bronze
  Xiphos; its cache gives 8 more Drachmas. South: defeat the 64 HP Bronze
  Gateward for 20 Drachmas and a Tier III Venom Fang; its cache gives 16 more.
  Both routes remain optional and rejoin before the shared encounters.
- Charon makes one fixed Tier II Bronze Aspis offer for 24 Drachmas, after the
  player clears either branch enemy. It cannot be rerolled or bought twice.
- The shared path has a Tomb Plunderer (6 Drachmas and a Tier II Ambrosia Flask),
  then the 80 HP Bronze Gatekeeper. The floor ends only after the Gatekeeper is
  defeated and the player reaches the clearly marked exit tile.
- Every victory restores 64/64 HP. A simulator error, draw or timeout spends no
  Thread and grants no victory reward; a real enemy victory spends exactly one
  Thread node. Five nodes are shown in Ariadne’s Thread.
- The entrance is the initial safe point; crossing Charon at `(8,5)` records the
  next safe point. With nodes remaining, a defeat returns there at full HP while
  retaining the current board, cleared enemies, claimed loot, collected caches,
  Drachmas and purchases. Progress fields are idempotent, so backtracking cannot
  claim a reward twice. At zero nodes only the current run ends; restart creates
  a fresh floor, starter pack, purse and five nodes.

## Determinism and implementation

Each encounter uses the existing R2B `createBattleSpec` / `simulateBattle` path
with a stable seed derived from its encounter index. An explicit retry after an
inconclusive result advances the deterministic attempt seed; draws, timeouts
and simulator errors restore the valid pre-battle HP, spend no Thread and add no
reward or progress. The original seed and battle are retained until the player
chooses Retry. Checkpoint returns snap directly to the safe tile, without a
camera lerp across intervening walls. Combat panels read the simulator's actual
event list and final states. `autobattler/run/play04.ts` owns
the fixed floor content and idempotent progression operations; `Demo.tsx` owns
the local run UI and route input; `World.tsx` reuses registered palace assets and
enemy sprites. Inventory transactions still go through R1A `applyCommand`.

The route/build fixture asserts a real trade-off without a mandatory route item:
the start Aspis makes the first South encounter winnable but narrow; the
Kopis-only challenge build loses to it; and a player can take North first for a
Tier III Xiphos. These are fixed demo fixtures, not general balance claims.

## Verification

Production-browser acceptance is automated in
[`scripts/ab-play04-browser-smoke.cjs`](../scripts/ab-play04-browser-smoke.cjs).
It enters through the normal title screen, checks the start kit, wins South
first from a fresh run, walks and fights both routes, checks loot/cache/shop
idempotency and HP restoration, completes the guardian and exit, reproduces the
Vault/Flask/Gatekeeper draw and two deterministic retries, forces five real
battle defeats through zero-node restart, and verifies the checkpoint snap,
FPS-save isolation, R/right-click/focus scope, touch rotation and movement,
Reduced Motion, mobile layout, and the merged wall and item PNGs. The renderer
asserts all four A/B wall edge pairings horizontally and vertically. Both the
root production build and a separate `/maze-demo/` production base are exercised.

Screenshots from that run are in [`docs/evidence/AB_PLAY04/browser`](evidence/AB_PLAY04/browser):

- [Entry and route fork](evidence/AB_PLAY04/browser/root/01-route-fork.png)
- [Start-kit choice before the fork](evidence/AB_PLAY04/browser/root/00-start-kit-choice.png)
- [Fresh South Gateward before any North victory](evidence/AB_PLAY04/browser/root/17-fresh-run-south-visible-gateward.png)
- [Fresh South victory and Venom Fang](evidence/AB_PLAY04/browser/root/18-fresh-run-south-victory-and-loot.png)
- [R2B combat with visible foe and event cues](evidence/AB_PLAY04/browser/root/02-safe-route-raider-and-loot.png)
- [Charon’s fixed offer](evidence/AB_PLAY04/browser/root/03-charon-fixed-offer.png)
- [Guardian defeated and exit unlocked](evidence/AB_PLAY04/browser/root/06-guardian-defeated-exit-open.png)
- [Floor complete](evidence/AB_PLAY04/browser/root/07-floor-complete.png)
- [First Thread loss](evidence/AB_PLAY04/browser/root/09-first-thread-loss.png)
- [Loss after Charon purchase](evidence/AB_PLAY04/browser/root/14-defeat-after-charon-purchase.png)
- [Retained checkpoint progress, inventory and purse](evidence/AB_PLAY04/browser/root/15-checkpoint-retained-progress.png)
- [Charon still sold out after Thread return](evidence/AB_PLAY04/browser/root/16-charon-sold-after-return.png)
- [Gatekeeper draw with HP restored and explicit retry](evidence/AB_PLAY04/browser/root/19-gatekeeper-draw-safe-retry.png)
- [Successful deterministic Gatekeeper retry](evidence/AB_PLAY04/browser/root/20-gatekeeper-retry-victory.png)
- [Checkpoint return rendered at the safe tile](evidence/AB_PLAY04/browser/root/21-checkpoint-return-snap.png)
- [Merged Palace textures and item art in the world scene](evidence/AB_PLAY04/browser/root/22-wall-and-item-assets-rendered.png)
- [Zero Threads and run ended](evidence/AB_PLAY04/browser/root/10-zero-threads-run-ended.png)
- [Touch layout on mobile](evidence/AB_PLAY04/browser/root/12-mobile-floor-branch.png)
- [Scrollable enemy pack and floor map on mobile](evidence/AB_PLAY04/browser/root/13-mobile-enemy-map.png)

### Exact results

Tested from the implementation branch based on `2c12210cbd9597920c23fdbe4387e341ffeb9eb6`:

- `npm run typecheck` — passed.
- `npm test -- --reporter=dot` — 61 test files and 516 tests passed.
- `npm run build` — passed. Vite reports the repository's existing large-bundle warning (`three` 552 kB and app entry 715 kB).
- `npx vite build --base=/maze-demo/` — passed with the same warning; production asset URLs resolve under the subpath.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_BASE=/ npm run test:ab-play04-browser` — passed from the main menu through a fresh first South victory, full North/South/Charon/Vault/Gatekeeper route, the exact inconclusive draw and retries, five actual Thread losses to 0/5 and a fresh restart. The checkpoint camera moved directly from `(4,7)` to `(1,5)` with no intermediate rendered wall tile. R, right-click, game-area focus, input/context defaults, Reduced Motion, mobile touch rotation and movement, and FPS-save isolation passed.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_BASE=/maze-demo/ AB_PLAY04_PORT=4497 npm run test:ab-play04-browser` — passed against a separately built `/maze-demo/` production bundle with the same gameplay and UI checks. Both browser builds report zero page/console/request errors and zero HTTP errors.
- Both browser builds decoded the merged Bronze Kopis PNG at 128×256 and drew Minoan wall variants A and B, floor and ceiling into their expected canvases. The four wall pairing combinations (A→A, A→B, B→A, B→B) each passed horizontal and vertical edge checks with zero pixel difference.
- Mobile assertions passed at 390 px: no horizontal overflow, 56.656 px inventory cells, 48 px movement controls, vertical scroll to the enemy pack and map. FPS-save sentinels for `aether_crawl_fps_r1_save_v1` and `maze_of_the_minotaur_fps_r2a_save_v2` were unchanged. Both browser runs reported zero page/console/request errors and zero HTTP error responses.

The tests and browser evidence are committed with the review PR; the recorded basis above is the exact parent commit.
