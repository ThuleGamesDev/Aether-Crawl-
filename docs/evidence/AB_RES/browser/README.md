# AB-RES production-browser evidence

Captured from the built production bundle through `Main menu → Play Autobattler Demo`.

| Capture | What it shows |
| --- | --- |
| [Hero selection](hero-select-740x360.png) | Compact touch hero selection before entering the run. |
| [Hoplite at 740×320](hoplite-battle-resources-740x320.png) | Real Kopis/Aspis stamina costs, regenerated Stamina and separate Mana during battle. |
| [Pyromancer at 740×360](pyromancer-battle-resources-740x360.png) | Registered Ember Wand activation paid from Mana; both combatants show independent resource meters. |
| [Pyromancer desktop battle](pyromancer-battle-resources-1366x768.png) | Desktop world scene, both boards, cooldowns and live Stamina/Mana values during combat. |
| [Pyromancer desktop loot](pyromancer-first-loot-1366x768.png) | Loot placement view after victory, fitted without page or panel scrolling. |

The same hero-selection/resource smoke passed at root and `/maze/`; the root matrix covered 740×320, 740×360, 390×844 and 1366×768. The separate R2B Studio browser smoke passed under `/maze/` with legacy snapshots and seed/replay behavior intact.
