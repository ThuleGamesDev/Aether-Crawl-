/** Offline-authored material companions for registered world artwork.
 * Depth: 0 = far, 255 = near; normals: tangent-space RGB, +Y up, +Z toward viewer.
 * Map dimensions may be reduced, but must share the source UVs. Sprites require integer downscaling.
 */
export interface WorldMaterialDefinition {
  readonly depth: string;
  readonly normal: string;
}

export const dungeonSurfacePaths = [
  "/assets/maze/static_art/surfaces/minoan_wall_a.png",
  "/assets/maze/static_art/surfaces/minoan_wall_b.png",
  "/assets/maze/static_art/surfaces/minoan_floor.png",
  "/assets/maze/static_art/surfaces/minoan_ceiling.png"
] as const;

export const worldMaterials: Readonly<Record<string, WorldMaterialDefinition>> = Object.freeze({
  '/assets/maze/static_art/surfaces/minoan_wall_a.png': {
    depth: '/assets/maze/materials/minoan_wall_a.depth.png',
    normal: '/assets/maze/materials/minoan_wall_a.normal.png',
  },
  '/assets/maze/static_art/surfaces/minoan_wall_b.png': {
    depth: '/assets/maze/materials/minoan_wall_b.depth.png',
    normal: '/assets/maze/materials/minoan_wall_b.normal.png',
  },
  '/assets/maze/static_art/surfaces/minoan_floor.png': {
    depth: '/assets/maze/materials/minoan_floor.depth.png',
    normal: '/assets/maze/materials/minoan_floor.normal.png',
  },
  '/assets/maze/static_art/surfaces/minoan_ceiling.png': {
    depth: '/assets/maze/materials/minoan_ceiling.depth.png',
    normal: '/assets/maze/materials/minoan_ceiling.normal.png',
  },
  '/assets/maze/characters/charon/charon_front.png': {
    depth: '/assets/maze/materials/charon_front.depth.png',
    normal: '/assets/maze/materials/charon_front.normal.png',
  },
  '/assets/maze/enemies/labyrinth_raider.png': {
    depth: '/assets/maze/materials/labyrinth_raider.depth.png',
    normal: '/assets/maze/materials/labyrinth_raider.normal.png',
  },
  '/assets/maze/tiles/palace_foundations_door.png': {
    depth: '/assets/maze/materials/sealed_gate.depth.png',
    normal: '/assets/maze/materials/sealed_gate.normal.png',
  },
  '/assets/maze/props/amphora.png': {
    depth: '/assets/maze/materials/amphora.depth.png',
    normal: '/assets/maze/materials/amphora.normal.png',
  },
});

export function getWorldMaterial(path: string): WorldMaterialDefinition | undefined {
  return worldMaterials['/' + path.replace(/^\/+/, '')];
}
