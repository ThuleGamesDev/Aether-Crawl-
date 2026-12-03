# Autobattler roster artwork handoff

The roster feature should reuse the existing artwork. The assets staged here do not introduce new encounters, classes, or mechanics.

| Role | Reuse / add |
| --- | --- |
| Hoplite | Keep the existing `public/assets/maze/characters/classes/hoplite.png` in selection and HUD. |
| Stormcaller | New `public/assets/maze/characters/classes/stormcaller.png`. |
| Pyromancer | New `public/assets/maze/characters/classes/pyromancer.png`. |
| Palace | Preserve current sprites for Labyrinth Raider, Tomb Plunderer, Bronze Gateward and Bronze Gatekeeper. When adding the Gorgon, use `gorgon_seer`. |
| Flooded Cisterns | Use `cistern_nereid` and `cistern_titan`. Make a new serpent-brood sprite only if the corresponding distinct encounter ships; do not confuse it with the spider brood. |
| Ember Forge | Use `forge_wraith` and `bronze_automaton`. Pick an existing guardian only once its design is decided. |
| Minotaur | Never register as a selectable/lootable enemy. An optional shadow or event overlay belongs to the stalemate event, not the enemy roster. |

Both added portraits are frontal 362×362 RGBA PNGs generated with ChatGPT ImageGen using the existing Hoplite portrait as the style reference. Keep original pixel framing; use the same portrait per class in selection and HUD.

Keep stable artwork IDs independent of display names. Resolve enemies through `getEnemyVisualPath` and URLs through the existing base-path resolver. When wiring new classes/encounters, smoke-test rendered sprites and portraits on the live entry point at root and nested base paths, including a phone viewport. Don't create replacements for existing art that already fits.
