# AB-PLAY05C focus review

This isolated screenshot captures the Bronze Xiphos loot detail card after keyboard focus opened it in the production browser flow. The regression was traced to delayed loot-heading focus overriding focus on the item-info control, combined with the portal remaining hidden until its first animation-frame position pass.

Verification on the review branch:
- Focused production-browser path repeated twice from Main menu → Play Autobattler Demo → North Raider → Bronze Xiphos placement. The selected info button remained focused, the portal was visible and within the viewport, and closing with Enter returned focus.
- Full production browser smoke passed on root and `/test-host/`, including desktop and mobile touch paths.
