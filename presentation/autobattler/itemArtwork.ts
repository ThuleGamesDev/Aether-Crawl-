import { shieldVisual, weaponVisuals } from '../../data/assetRegistry';

/** Local fixture illustrations. Preview-only SVG art is isolated under the `preview/` asset directory. */
export const FIXTURE_ITEM_ARTWORK: Readonly<Record<string, string>> = Object.freeze({
  bronze_xiphos: weaponVisuals.sword,
  dory: weaponVisuals.spear,
  bronze_kopis: weaponVisuals.dagger,
  ember_wand: weaponVisuals.staff,
  cinder_charm: '/assets/maze/items/preview/cinder-charm.svg',
  bronze_aspis: shieldVisual,
  linen_cuirass: '/assets/maze/items/preview/linen-cuirass.svg',
  ambrosia_flask: '/assets/maze/items/preview/ambrosia-flask.svg',
  healing_lyre: '/assets/maze/items/preview/healing-lyre.svg',
  aeolus_token: '/assets/maze/items/preview/aeolus-token.svg',
  wind_bell: '/assets/maze/items/preview/wind-bell.svg',
  restorative_draught: '/assets/maze/items/preview/restorative-draught.svg',
});

export function itemArtworkPath(definitionId: string): string | undefined {
  return FIXTURE_ITEM_ARTWORK[definitionId];
}
