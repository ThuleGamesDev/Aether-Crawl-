# AB-PLAY04 — First complete labyrinth floor

## Base and scope

This early playable floor slice is based on `main` at merge commit
`ee55078b56afec49611b375f9b92aab1265462b3` (PR #49, AB-PLAY03). It extends the
existing **Play Autobattler Demo** menu route. R1A inventory placement and the
R2B deterministic simulator remain the gameplay authorities. The floor run is
held in component state; it does not read or write the FPS save keys. FPS, the
Studio, extra classes, crafting, PvP and meta-progression are outside this step.

## Floor and route rules

- The 15×11 floor has a shared entrance, a safer north passage, a riskier south
  treasury, and a common crossing at `(8,5)`. The floor map marks the passages,
  visible foes, Charon, guardian and sealed exit.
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
with a stable seed derived from its encounter index. Combat panels read the
simulator's actual event list and final states. `autobattler/run/play04.ts` owns
the fixed floor content and idempotent progression operations; `Demo.tsx` owns
the local run UI and route input; `World.tsx` reuses registered palace assets and
enemy sprites. Inventory transactions still go through R1A `applyCommand`.

The route/build fixture asserts a real trade-off without a required item: the
safer-route Tier III Xiphos beats the Tomb Plunderer; a naked starter build loses
to the risk route and to the guardian; and either route's reward plus a legal
Charon purchase and the shared flask produces a winning guardian build. These
are fixed demo fixtures, not general balance claims.

## Verification

Production-browser acceptance is automated in
[`scripts/ab-play04-browser-smoke.cjs`](../scripts/ab-play04-browser-smoke.cjs).
It enters through the normal title screen, walks and fights both routes, checks
loot/cache/shop idempotency and HP restoration, completes the guardian and exit,
forces five real battle defeats to exercise each Thread node and zero-node
restart, verifies an unchanged FPS-save sentinel, and checks touch movement and
mobile layout. The same full safe route is run under a Vite production base path.

Screenshots from that run are in [`docs/evidence/AB_PLAY04/browser`](evidence/AB_PLAY04/browser):

- [Entry and route fork](evidence/AB_PLAY04/browser/root/01-route-fork.png)
- [R2B combat with visible foe and event cues](evidence/AB_PLAY04/browser/root/02-safe-route-raider-and-loot.png)
- [Charon’s fixed offer](evidence/AB_PLAY04/browser/root/03-charon-fixed-offer.png)
- [Guardian defeated and exit unlocked](evidence/AB_PLAY04/browser/root/06-guardian-defeated-exit-open.png)
- [Floor complete](evidence/AB_PLAY04/browser/root/07-floor-complete.png)
- [First Thread loss](evidence/AB_PLAY04/browser/root/09-first-thread-loss.png)
- [Loss after Charon purchase](evidence/AB_PLAY04/browser/root/14-defeat-after-charon-purchase.png)
- [Retained checkpoint progress, inventory and purse](evidence/AB_PLAY04/browser/root/15-checkpoint-retained-progress.png)
- [Charon still sold out after Thread return](evidence/AB_PLAY04/browser/root/16-charon-sold-after-return.png)
- [Zero Threads and run ended](evidence/AB_PLAY04/browser/root/10-zero-threads-run-ended.png)
- [Touch layout on mobile](evidence/AB_PLAY04/browser/root/12-mobile-floor-branch.png)
- [Scrollable enemy pack and floor map on mobile](evidence/AB_PLAY04/browser/root/13-mobile-enemy-map.png)

### Exact results

Tested from the implementation branch based on `ee55078b56afec49611b375f9b92aab1265462b3`:

- `npm run typecheck` — passed.
- `npm test -- --reporter=dot` — 61 test files and 515 tests passed.
- `npm run build` — passed. Vite reports the repository's existing large-bundle warning (`three` 552 kB and app entry 715 kB).
- `npx vite build --base=/maze-demo/` — passed with the same warning; production asset URLs resolve under the subpath.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_BASE=/ npm run test:ab-play04-browser` — passed through the title menu, both branches, Charon, Vault Plunderer, Gatekeeper and exit; five defeats reached 0/5 and restart restored a fresh run. It also verified wall and enemy-tile collision, a real defeat after the Charon purchase, return to `(8,5)` at 64/64 HP and 4/5 Threads with the paid Aspis, 2 Drachmas, collected cache and earlier cleared Raider retained, and that Charon stays sold out after returning.
- `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_BASE=/maze-demo/ AB_PLAY04_PORT=4497 npm run test:ab-play04-browser` — passed against the separately built `/maze-demo/` production base with the same gameplay checks.
- Mobile assertions passed at 390 px: no horizontal overflow, 56.656 px inventory cells, 48 px movement controls, vertical scroll to the enemy pack and map. FPS-save sentinels for `aether_crawl_fps_r1_save_v1` and `maze_of_the_minotaur_fps_r2a_save_v2` were unchanged. Both browser runs reported zero page/console/request errors and zero HTTP error responses.

The test and screenshot evidence is committed with the review PR; the recorded basis above is the exact parent commit.
