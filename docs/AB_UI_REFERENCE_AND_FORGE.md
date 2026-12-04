# Maze Expedition: character sheet, item art and the forge

Reference review, 2026-12-04. These are interaction references, not source art or layouts to copy.

| Reference | What works | How it fits Maze |
| --- | --- | --- |
| [Titan Quest manual: Character Window](https://cdn.akamai.steamstatic.com/steam/apps/4540/manuals/TQManual_US.pdf#page=6) | Progression is attached to the character portrait, inventory and decision-making; core and derived stats are grouped separately. | One readable Base Stats block and one Secondary Stats block immediately below HP/level. The stats visible on the laptop need no interstitial screen. |
| [Diablo IV developer notes: item comparison](https://news.blizzard.com/en-gb/article/24244465/vanquish-the-lesser-evils-in-season-of-divine-intervention) | Highlights a concrete before/after answer for gear decisions instead of making the player infer it from prose. | Before confirming an upgrade, show the resulting tier and changed damage, cooldown or other numeric values. Don't import item-rating scores or an affix wall into the prototype. |
| [Grinding Gear Games: Path of Exile 2 item/stat inspection](https://www.youtube.com/watch?v=8bxlHscVJLk) | Inspectable detail sits a level deeper than the quick read while the player decides. | Show the important values at a glance and leave the HP/attribute explainer available on demand. No combat pause system is introduced here. |
| [Dungeonbound publisher screenshots](https://store.steampowered.com/app/5200620/Dungeonbound/) and [Backpack Battles creator page](https://store.steampowered.com/app/2427700/Backpack_Battles/) | Readable item silhouettes and visible boards make equipment understandable; combining items is a real decision worth previewing. | Original front-facing transparent PNGs follow our own grid footprints, and the forge previews materials and result before the player commits. The first-person labyrinth keeps its own framing. |

On short landscape phones, the focused Pack view contains both stat tables. The narrow, three-column live battle view keeps its prior item-board height and resource bars. Desktop shows both tables with the player board and dungeon view; more detailed combat formulas remain in the HP explainer.

## Olympian Forge

The first Expedition forge is available throughout the two-tile service stop: the safe checkpoint and the next tile beside Charon. Crossing past the stop still commits to going onward; opening the forge neither moves the hero nor changes the checkpoint. The first reachable example is the Hoplite's starting Bronze Kopis I plus a second Bronze Kopis I taken from the North Raider's equipped loot. Pack and staging count; nothing is combined by drag overlap or during battle.

Two unenchanted copies of the same item and tier become one copy at the next supported tier, free. If one ingredient is in the pack, a placed copy is kept at its existing anchor and rotation. No higher supported tier, mismatched items, or invalid state means no mutation. In the first demo this is tier fusion only, not the later recipe, affix transfer, or enchanting systems.


## Charon’s inventory

Charon displays all three fixed wares on one continuous grid, with their actual item silhouettes and footprints. Hover or keyboard focus inspects the matching gear and its price; touch can inspect without committing. A separate price button performs the existing one-time purchase. Reopening the market preserves sold items and the exact Drachma balance. The player can leave the market and still use the forge before leaving the crossing. A cleared loot vase can be collected while standing on it or from an orthogonally adjacent tile while facing it. The original one-time reward and encounter-clear rules still apply.

## Critical hits and art

DEX's existing chance and STR's existing extra critical damage apply to direct, typed melee, ranged and spell activations. Critical multiplier stays 150% before the flat STR bonus; the current Expedition cap is 50% chance. Untyped effects, status ticks and Minotaur pressure do not roll. This is a rule extension, not a balance claim. Current item art uses new ChatGPT ImageGen RGBA sprites normalized at 128px per occupied cell: Ember Wand, Cinder Charm, Thunderstone, Zeus' Conduit, Wind Bell and Aeolus Token.


## Next art pass: anchored wall sconces

Replace the existing flame-included wall prop plus spell overlay with a three-layer sconce:

- **Hardware:** original front-facing RGBA pixel-art PNG (96 × 128), with a riveted Minoan bronze backplate, shallow oil bowl and restrained patina. No fire, aura, or background in the prop. The bowl attachment point is fixed and distinct from the wall anchor.
- **Flame:** one small transparent 288 × 64 atlas with six 48 × 64 frames and a shared wick anchor. Warm ivory in the core, amber and burnt orange at the edges, occasional dim sparks. Reduced motion uses a single still.
- **Light:** warm surface-local light at the flame position, strongest on nearby masonry and subtle on the floor. No orange UI wash, hallway-wide pulses, or light through intervening walls. Keep dark areas legible. The current vault fixture borders an open niche and needs to be moved onto actual masonry.

Validate the silhouette at gameplay scale, moving past and turning away from the fixture, wall and portcullis occlusion, and reduced motion. Compare laptop and handheld landscape captures under the existing dungeon framing. This is an art direction, not a claim that the current build has replaced the torches.
