# AB-PLAY03 verification

## Production browser path

Both runs used the production Vite bundle and started at the normal menu, then chose **Play Autobattler Demo**.

| Check | Result |
| --- | --- |
| Root build and browser run | Pass: `npm run build`; `CHROMIUM_PATH=/usr/bin/chromium npm run test:ab-play01-browser` |
| `/maze-demo/` build and browser run | Pass: `npm run build -- --base=/maze-demo/`; `CHROMIUM_PATH=/usr/bin/chromium AB_PLAY01_BASE=/maze-demo/ npm run test:ab-play01-browser` |
| Browser errors / failed requests | 0 / 0 in both runs |
| FPS save isolation | Current and legacy FPS fixture keys were unchanged |
| Mobile touch viewport | 390×844; no horizontal overflow; inventory cell 56.7 px; movement button 48 px |
| Automated unit suite | 60 files, 508 tests passed |

The default Playwright browser cache did not contain Chromium; the smoke used the installed `/usr/bin/chromium`. Vite reported its existing large-chunk advisory; both builds completed successfully.

## Controls and fight behavior

- Focus a hero item and press **R**, hover it and press **R**, or right-click it: the Kopis passed through 90°, 180°, 270° and back to 0°. Empty-cell/outside-game context menus, form-field keys and Ctrl+R were not cancelled. No desktop rotate button is shown. Touch exposes a labeled **Rotate selected item** control after item selection.
- Keyboard and held control inputs repeated discrete movement/quarter-turn steps. The raider tile stopped movement without starting a fight; a wall stopped movement without changing tile. A 90° camera turn produced distinct start, middle and end frames. Under `prefers-reduced-motion: reduce`, movement reached the new canvas frame immediately and stayed stable.
- Fight started only from the nearby **Fight** button. The pack reports locked during combat. UI cues are derived from real simulator events: physical `SLASH`, `POISON` application/ticks, and HP/armor values. The demo fixture emits no projectile or cleave event, so none is presented.
- Seed **4501**, full-health start for fight two: without Venom Fang the Hoplite loses at 0 HP and the Gateward has 2 HP; with Fang the Hoplite wins at 16,000 milli-HP. The UI restores 64/64 HP immediately on each win. The simulator still reports the actual battle HP, so the item comparison remains measurable.
- The loot instance appears once, occupies two canonical cells and does not duplicate on progression. Restart returns to East (1,1) with 64/64 HP.

## Texture seam control

Inspection measured edge mismatch in the existing 256×256 nearest-resized surface inputs, using mean absolute RGB difference (0–255):

| Surface | Left/right wrap | Top/bottom wrap |
| --- | ---: | ---: |
| Minoan wall A | 7.48 | 14.92 |
| Minoan wall B | 10.65 | 10.32 |
| Minoan floor | 12.43 | 15.93 |
| Minoan ceiling | 10.62 | 13.33 |
| A→B wall join | 50.14 | — |
| B→A wall join | 50.81 | — |

The renderer now softens the periodic floor/ceiling edge samples and cross-blends only the boundary strips of adjacent ordinary wall cells. The shared seam band uses the two neighboring wall materials, so a deterministic A/B variant change meets at the same blended edge. No source PNGs were changed. The pure texture-edge regression checks matched opposite edges and an unchanged center.

The same 560×360 corridor canvas before and after changed 46 pixels above an 8/255 threshold (0.0228% of the frame; mean absolute channel delta 0.0155). Both wall variants, floor, ceiling and the visible raider were confirmed as actual canvas draw sources at root and `/maze-demo/`. Visual review covered the fixed corridor, movement and turning captures; no broad seam jump or surface flicker was visible.

## Browser evidence

Root run:

- [Menu](browser/root/00-normal-main-menu.png)
- [Kopis at 90° after R](browser/root/01b-kopis-r-key-rotation.png)
- [Fixed corridor canvas](seams/corridor-after-seam-blend.png) · [before seam blend](seams/corridor-before-seam-blend.png)
- [Camera moving between tiles](browser/root/02a-world-in-motion.png) · [quarter turn in motion](browser/root/02b-turn-in-motion.png)
- [First fight event cue](browser/root/02b-first-battle-real-cues.png)
- [Venom Fang poison cue](browser/root/03a-fang-poison-event-cue.png)
- [Two-fight victory](browser/root/03-two-fights-victory-full-hp.png) · [no-loot defeat](browser/root/04-no-loot-defeat.png)
- [Touch controls and tooltip](browser/root/05-mobile-controls-and-tooltips.png)

Equivalent root-menu, corridor, fight, result and mobile captures are also in [the `/maze-demo/` run](browser/subpath/).

## Limits

The browser runs exercised the locally built production bundle, including a Vite subpath build; they did not deploy or inspect the private live Site. The demo's R2B fixture contains no projectile or cleave action, and the visual cue layer intentionally displays only event types the fixture actually emits.
