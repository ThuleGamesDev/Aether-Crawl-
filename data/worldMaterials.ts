/** Offline-authored material companions for registered world artwork.
 * Depth: 0 = far, 255 = near; normals: tangent-space RGB, +Y up, +Z toward viewer.
 * Map dimensions may be reduced by an integer factor, but must share the source UVs.
 */
export interface WorldMaterialDefinition {
  readonly depth: string;
  readonly normal: string;
}

export const worldMaterials: Readonly<Record<string, WorldMaterialDefinition>> = Object.freeze({
  '/assets/maze/props/amphora.png': {
    depth: '/assets/maze/materials/amphora.depth.png',
    normal: '/assets/maze/materials/amphora.normal.png',
  },
});

export function getWorldMaterial(path: string): WorldMaterialDefinition | undefined {
  return worldMaterials['/' + path.replace(/^\/+/, '')];
}
