# AB-PLAY05C review fixes

## Browser evidence

- 1366×768 pack tooltip, anchored at the left inventory edge: [screenshot](1366-pack-item-tooltip-hit-test.png)
- 1366×768 North Raider reserve loot tooltip: [screenshot](1366-north-loot-tooltip-hit-test.png)
- Touch inspection of equipped and reserve enemy gear at 390px: [equipped](touch-enemy-equipped-item.png), [reserve](touch-enemy-reserve-item.png)

The production smoke samples the tooltip at three interior points (top-left, center, bottom-right) with `document.elementsFromPoint` and requires the tooltip itself in the hit stack. Both desktop views stayed inside the viewport. The 390px run verified normal Kopis tap selects without opening details, one separate info tap per enemy item, one active card at a time, unchanged selection/loot/purchases/Drachmas, and outside-tap dismissal. The loot test verifies keyboard focus opens the card and Enter on Close returns focus to its info trigger without reopening.

Run from the normal menu entry (`Play Autobattler Demo`) with:

```sh
CHROMIUM_PATH=/usr/bin/chromium AB_PLAY04_ARTIFACT_ROOT=/tmp/ab-play05c-review-fix AB_PLAY04_BASE=/ AB_PLAY04_PORT=4530 node scripts/ab-play04-browser-smoke.cjs
```

The run also covers the existing root and hosting-subpath production flows. This pass does not call `scrollIntoView` from the tooltip UI; the only scrolling in the test brings offscreen mobile controls into reach.
