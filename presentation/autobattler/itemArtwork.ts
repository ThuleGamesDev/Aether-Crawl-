import { shieldVisual, weaponVisuals } from '../../data/assetRegistry';

/** Local fixture illustrations. Preview-only SVG art is isolated under the `preview/` asset directory. */
export const FIXTURE_ITEM_ARTWORK: Readonly<Record<string, string>> = Object.freeze({
  bronze_xiphos: weaponVisuals.sword,
  dory: weaponVisuals.spear,
  bronze_kopis: weaponVisuals.dagger,
  labyrinth_bow: weaponVisuals.bow,
  ember_wand: weaponVisuals.staff,
  cinder_charm: '/assets/maze/items/preview/cinder-charm.svg',
  bronze_aspis: shieldVisual,
  linen_cuirass: '/assets/maze/items/preview/linen-cuirass.svg',
  ambrosia_flask: '/assets/maze/items/preview/ambrosia-flask.svg',
  healing_lyre: '/assets/maze/items/preview/healing-lyre.svg',
  aeolus_token: '/assets/maze/items/preview/aeolus-token.svg',
  wind_bell: '/assets/maze/items/preview/wind-bell.svg',
  restorative_draught: '/assets/maze/items/preview/restorative-draught.svg',
  r2b_thunderstone: '/assets/maze/items/preview/r2b-thunderstone.svg',
  r2b_zeus_conduit: '/assets/maze/items/preview/r2b-zeus-conduit.svg',
  r2b_titans_hammer: '/assets/maze/items/preview/r2b-titans-hammer.svg',
  r2b_shield_of_retribution: '/assets/maze/items/preview/r2b-shield-of-retribution.svg',
  r2b_venom_fang: '/assets/maze/items/preview/r2b-venom-fang.svg',
  r2b_bloodletting_kopis: '/assets/maze/items/preview/r2b-bloodletting-kopis.svg',
  r2b_poseidons_pearl: '/assets/maze/items/preview/r2b-poseidons-pearl.svg',
  r2b_demeters_seed: '/assets/maze/items/preview/r2b-demeters-seed.svg',
  r2b_apollos_vessel: '/assets/maze/items/preview/r2b-apollos-vessel.svg',
  r2b_purifying_laurel: '/assets/maze/items/preview/r2b-purifying-laurel.svg',
});

/** Full-footprint transparent sprites used only by placed inventory items in the playable demo. */
export const POLYOMINO_ITEM_ARTWORK: Readonly<Record<string, string>> = Object.freeze({
  bronze_kopis: '/assets/maze/items/polyomino/bronze-kopis.png',
  labyrinth_bow: weaponVisuals.bow,
  bronze_xiphos: '/assets/maze/items/polyomino/bronze-xiphos.png',
  r2b_venom_fang: '/assets/maze/items/polyomino/venom-fang.png',
  bronze_aspis: '/assets/maze/items/polyomino/bronze-aspis.png',
  ambrosia_flask: '/assets/maze/items/polyomino/ambrosia-flask.png',
  r2b_purifying_laurel: '/assets/maze/items/polyomino/purifying-laurel.png',
  ember_wand: '/assets/maze/items/polyomino/ember-wand.png',
  cinder_charm: '/assets/maze/items/polyomino/cinder-charm.png',
  r2b_thunderstone: '/assets/maze/items/polyomino/thunderstone.png',
  r2b_zeus_conduit: '/assets/maze/items/polyomino/zeus-conduit.png',
  wind_bell: '/assets/maze/items/polyomino/wind-bell.png',
  aeolus_token: '/assets/maze/items/polyomino/aeolus-token.png',
});

export function itemArtworkPath(definitionId: string): string | undefined {
  return FIXTURE_ITEM_ARTWORK[definitionId];
}

export function itemBoardArtworkPath(definitionId: string): string | undefined {
  return POLYOMINO_ITEM_ARTWORK[definitionId] ?? itemArtworkPath(definitionId);
}
