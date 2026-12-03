# AB-PLAY02 — Polyomino Item Art

> Historical implementation record. The original sprites on this page were replaced by [ChatGPT ImageGen artwork](evidence/AB_IMAGEGEN_ITEMS/report.md). Do not run the original drawing script against the active assets.

The playable inventory now uses one transparent item sprite per placed item. Sprites are authored at **128 pixels per canonical inventory cell**, so their canvas sizes match their zero-rotation R1A footprints exactly. Board placement, rotation, occupied cells, collision, and L-shape holes continue to come from the validated R1A inventory geometry.

| Item | Canonical footprint | PNG canvas | Source and composition |
| --- | --- | --- | --- |
| Bronze Kopis | 1×2 vertical | 128×256 | Locally drawn curved forward-bellied blade; silhouette reference from `public/assets/maze/items/preview/r2b-bloodletting-kopis.svg`. |
| Bronze Xiphos | 1×3 vertical | 128×384 | Locally drawn straight leaf blade; silhouette reference from `public/assets/maze/hands/xiphos.png`, with the hand omitted. |
| Venom Fang | 1×2 vertical | 128×256 | Locally drawn porous bone fang and green toxin; palette/motif reference from `public/assets/maze/items/preview/r2b-venom-fang.svg`. |
| Bronze Aspis | 2×2 | 256×256 | Locally drawn round hoplite shield with forged bronze rim and lambda boss; material reference from `public/assets/maze/hands/aspis.png` and the Static Art prop contact sheet. |
| Ambrosia Flask | 1×1 | 128×128 | Locally drawn honey-glass vessel, amber contents, and olive seal; material reference from `public/assets/maze/items/preview/ambrosia-flask.svg` and the amphora props. |
| Purifying Laurel | L: (0,0), (1,0), (1,1) | 256×256 | Locally drawn bent laurel bough and votive bead; motif reference from `public/assets/maze/items/preview/r2b-purifying-laurel.svg` and the offering-altar prop. The lower-left quadrant is fully transparent. |

All six files are PNG RGBA sprites generated locally by `scripts/generate_ab_play02_item_art.py` with Pillow. No runtime AI, paid provider, external image output, new package dependency, background, cast-shadow field, or painted cell frame is used. The checkerboard appears only in the review contact sheet to show transparency.

The generator verifies each canvas size, alpha presence, transparent crop margin, and the full lower-left cutout of Purifying Laurel. The generated SHA-256 values, dimensions, footprints, and provenance are recorded in [the item art manifest](evidence/AB_PLAY02/item-art-manifest.csv); [the contact sheet](evidence/AB_PLAY02/item-art-contact-sheet.png) shows the six sprites together.

## Browser evidence

The Play demo was opened through its normal main-menu button in the production build. These captures show the Kopis before and after a keyboard-driven quarter-turn; the isolated fixture shows all six shapes, the Ambrosia Flask placed in Purifying Laurel’s opening, a 90° Xiphos/Aspis rotation, and the 390px mobile layout:

- [Play demo, before rotation](evidence/AB_PLAY02/browser/demo-kopis-before-rotation.png)
- [Play demo, after rotation](evidence/AB_PLAY02/browser/demo-kopis-after-rotation.png)
- [Six canonical shapes](evidence/AB_PLAY02/browser/fixture-six-item-formset.png)
- [90° rotation](evidence/AB_PLAY02/browser/fixture-rotation-90.png)
- [390px mobile layout](evidence/AB_PLAY02/browser/fixture-mobile-390px.png)

`presentation/autobattler/ItemArtworkLayer.tsx` builds the display mask from the canonical footprint and positions the single image from R1A `occupiedCells`. The mask is transformed with the PNG for all four quarter-turns. Its overlay has pointer events disabled; rarity framing, cell buttons, keyboard focus, and marker spans stay in their UI layers. `presentation/autobattler/itemArtwork.ts` retains the existing Studio icon map and adds only the six full-footprint board sprites for the Play demo. A failed image request hides the art and leaves the inventory cells usable.
