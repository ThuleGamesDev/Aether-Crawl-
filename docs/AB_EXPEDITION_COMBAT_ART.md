# Expedition combat effects
The three transparent PNG sprites in `public/assets/maze/vfx/expedition` were created with ChatGPT ImageGen for Maze of the Minotaur and normalized to 80 × 80 RGBA. The source sprites are centered rune-lit effects on transparent backgrounds: a bronze-orange sword crescent, a saturated orange ember burst, and a narrow electric-blue lightning arc. They are used by the Expedition only; legacy assets are retained.
- **Bronze Slash**: a direct melee hit, not any physical damage event.
- **Ember Impact**: a real Ember Wand / Hephaestus' Ember hit or a causally matched Burn tick, not generic magic damage.
- **Storm Arc**: Thunderstone's explicit strike or Zeus' Conduit's damage effect, not just a matching item affinity.
If a direct effect is absorbed by armor, the block cue takes precedence; poison and environmental pressure keep their separate cues. The source event and target behavior are unchanged; attack animation adds no delay to item timing, finishing a fight, or claiming loot. Reduced motion presents the same art without the accent animation. No procedural art fallback was added.
