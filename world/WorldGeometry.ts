import * as THREE from 'three';
import { DungeonDecoration, TileType, type ArchitecturalLightingTheme, type BiomeId } from '../types';
import type { DungeonWorldState } from './DungeonWorld';
import { AssetManager } from '../presentation/AssetManager';
import { findWallMount } from './architecture';

const WALL_HEIGHT = 2.6;
const MAX_LOCAL_LIGHTS = 6;
export const WALL_TEXTURE_VARIANT_COUNT = 2;
export const STATIC_SURFACE_PATCH_SIZE = 4;
/** @deprecated Use STATIC_SURFACE_PATCH_SIZE; kept for existing geometry callers. */
export const PALACE_FOUNDATIONS_TEXTURE_PATCH_SIZE = STATIC_SURFACE_PATCH_SIZE;

const STATIC_SURFACE_TINTS: Record<BiomeId, { wall: number; floor: number; ceiling: number }> = {
  dungeon: { wall: 0xffffff, floor: 0xc3b798, ceiling: 0xb7bac0 },
  moss: { wall: 0xd0ddc4, floor: 0x9ba687, ceiling: 0x98a99c },
  catacombs: { wall: 0xd0ccc1, floor: 0xb3ada0, ceiling: 0xb3aba0 },
  frost: { wall: 0xc4d8dc, floor: 0xa2bac3, ceiling: 0x9fb8c1 },
  gilded: { wall: 0xe2c69d, floor: 0xc5a47f, ceiling: 0xb89c79 },
  obsidian: { wall: 0xc4a4a0, floor: 0x987877, ceiling: 0x8f767b },
};

export function wallTextureVariantForCell(x: number, z: number): number {
  // Keep material families in small authored clusters so decorative stones do not form a noisy checkerboard.
  const regionX = Math.floor(x / 2);
  const regionZ = Math.floor(z / 2);
  const mixed = Math.imul(regionX, 73856093) ^ Math.imul(regionZ, 19349663);
  const bucket = (mixed >>> 0) % 100;
  return bucket < 85 ? 0 : 1;
}

export function configureWorldSurfaceTexture(texture: THREE.Texture, columns: number, rows: number, _biome: BiomeId): void {
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(columns / STATIC_SURFACE_PATCH_SIZE, rows / STATIC_SURFACE_PATCH_SIZE);
  texture.needsUpdate = true;
}

interface FlickeringLight {
  light: THREE.PointLight;
  baseIntensity: number;
  phase: number;
}

const THEME_LIGHTS: Record<ArchitecturalLightingTheme, { color: number; intensity: number; distance: number }> = {
  AMBER: { color: 0xffb760, intensity: 0.78, distance: 6.5 },
  NEUTRAL: { color: 0xffd795, intensity: 0.66, distance: 5.8 },
  COOL: { color: 0x87bed2, intensity: 0.56, distance: 5.6 },
  CHTHONIC: { color: 0xe87852, intensity: 0.84, distance: 7 },
};

export class WorldGeometry {
  readonly group = new THREE.Group();
  private readonly ownedMaterials: THREE.Material[] = [];
  private readonly ownedGeometries: THREE.BufferGeometry[] = [];
  private readonly ownedTextures: THREE.Texture[] = [];
  private readonly flickeringLights: FlickeringLight[] = [];
  private readonly roomThemes = new Map<string, ArchitecturalLightingTheme>();
  private readonly assets: AssetManager;

  constructor(world: DungeonWorldState, assets: AssetManager) {
    this.assets = assets;
    this.group.name = 'DungeonWorld';
    const rows = world.map.length;
    const columns = world.map[0]?.length ?? 0;
    for (const room of world.floor.architectureRooms ?? []) for (const cell of room.cells) this.roomThemes.set(`${cell.x},${cell.y}`, room.lightingTheme);
    this.addGround(columns, rows, world.biome, assets);
    this.addWalls(world, assets);
    this.addExit(world, assets);
    this.addProps(world, assets);
    this.addThreadAnchors(world);
    this.addLawHazards(world);
    this.addLawSynergyCues(world);
  }

  updateLighting(elapsedSeconds: number): void {
    for (const source of this.flickeringLights) {
      source.light.intensity = source.baseIntensity * (0.93 + Math.sin(elapsedSeconds * 7.1 + source.phase) * 0.035 + Math.sin(elapsedSeconds * 13.7 + source.phase * 1.7) * 0.02);
    }
  }

  private addLawHazards(world: DungeonWorldState): void {
    for (const hazard of world.floor.lawHazards ?? []) {
      const poolGeometry = new THREE.CircleGeometry(hazard.radius, 24);
      const poolMaterial = new THREE.MeshBasicMaterial({ color: 0x5d9b4e, transparent: true, opacity: 0.34, depthWrite: false, side: THREE.DoubleSide });
      const pool = new THREE.Mesh(poolGeometry, poolMaterial);
      pool.rotation.x = -Math.PI / 2;
      pool.position.set(hazard.x, 0.035, hazard.z);
      pool.name = 'LawHazard_' + hazard.id;
      const ringGeometry = new THREE.RingGeometry(hazard.radius * 0.72, hazard.radius * 0.82, 24);
      const ringMaterial = new THREE.MeshBasicMaterial({ color: 0xa4ce64, transparent: true, opacity: 0.58, depthWrite: false, side: THREE.DoubleSide });
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(hazard.x, 0.045, hazard.z);
      ring.name = 'LawHazardRing_' + hazard.id;
      this.group.add(pool, ring);
      this.ownedGeometries.push(poolGeometry, ringGeometry);
      this.ownedMaterials.push(poolMaterial, ringMaterial);
    }
    for (const room of world.floor.rooms.filter(candidate => candidate.lawId === 'oath_of_ares' || candidate.lawIds?.includes('oath_of_ares'))) {
      const geometry = new THREE.RingGeometry(0.2, 0.3, 8);
      const material = new THREE.MeshBasicMaterial({ color: 0xb34c3d, transparent: true, opacity: 0.74, depthWrite: false, side: THREE.DoubleSide });
      const sigil = new THREE.Mesh(geometry, material);
      sigil.rotation.x = -Math.PI / 2;
      sigil.position.set(room.anchor.x + 0.5, 0.05, room.anchor.y + 0.5);
      sigil.name = 'AresLawSigil_' + room.id;
      this.group.add(sigil);
      this.ownedGeometries.push(geometry);
      this.ownedMaterials.push(material);
    }
  }

  private addLawSynergyCues(world: DungeonWorldState): void {
    const cues = new Map([
      ['echo_pack', { color: 0xc79c59, inner: 0.38, outer: 0.48 }],
      ['venom_nest', { color: 0x91bf67, inner: 0.34, outer: 0.43 }],
    ]);
    for (const room of world.floor.rooms) {
      if (!room.synergyId) continue;
      const cue = cues.get(room.synergyId);
      if (!cue) continue;
      const geometry = new THREE.RingGeometry(cue.inner, cue.outer, 12);
      const material = new THREE.MeshBasicMaterial({ color: cue.color, transparent: true, opacity: 0.62, depthWrite: false, side: THREE.DoubleSide });
      const marker = new THREE.Mesh(geometry, material);
      marker.rotation.x = -Math.PI / 2;
      marker.position.set(room.anchor.x + 0.5, 0.052, room.anchor.y + 0.5);
      marker.name = 'LawSynergyCue_' + room.synergyId + '_' + room.id;
      this.group.add(marker);
      this.ownedGeometries.push(geometry);
      this.ownedMaterials.push(material);
    }
  }

  private addGround(columns: number, rows: number, biome: BiomeId, assets: AssetManager): void {
    const groundTexture = assets.createTextureView(assets.texture('floor', biome));
    configureWorldSurfaceTexture(groundTexture, columns, rows, biome);
    const ceilingTexture = assets.createTextureView(assets.texture('ceiling', biome));
    configureWorldSurfaceTexture(ceilingTexture, columns, rows, biome);
    this.ownedTextures.push(groundTexture, ceilingTexture);
    const floorMaterial = new THREE.MeshStandardMaterial({ map: groundTexture, color: STATIC_SURFACE_TINTS[biome].floor, roughness: 1, metalness: 0, side: THREE.DoubleSide, flatShading: true });
    const ceilingMaterial = new THREE.MeshStandardMaterial({ map: ceilingTexture, color: STATIC_SURFACE_TINTS[biome].ceiling, roughness: 1, metalness: 0, side: THREE.DoubleSide, flatShading: true });
    const plane = new THREE.PlaneGeometry(columns, rows);
    this.ownedGeometries.push(plane);
    this.ownedMaterials.push(floorMaterial, ceilingMaterial);
    const floor = new THREE.Mesh(plane, floorMaterial);
    floor.name = 'DungeonFloor';
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(columns / 2, 0, rows / 2);
    this.group.add(floor);
    const ceiling = new THREE.Mesh(plane, ceilingMaterial);
    ceiling.name = 'DungeonCeiling';
    ceiling.rotation.x = -Math.PI / 2;
    ceiling.position.set(columns / 2, WALL_HEIGHT, rows / 2);
    this.group.add(ceiling);
  }

  private addWalls(world: DungeonWorldState, assets: AssetManager): void {
    const wallCells: Array<{ x: number; z: number; tile: number }> = [];
    const pillarCells: Array<{ x: number; z: number }> = [];
    world.map.forEach((row, z) => row.forEach((tile, x) => {
      if (tile === TileType.WALL && world.decorations[z]?.[x] === DungeonDecoration.PILLAR) pillarCells.push({ x, z });
      else if (tile === TileType.WALL || tile === TileType.DOOR || tile === TileType.LOCKED || tile === TileType.SECRET) wallCells.push({ x, z, tile });
    }));
    const grouped = new Map<string, { tile: number; variant: number; cells: Array<{ x: number; z: number }> }>();
    for (const cell of wallCells) {
      const variant = cell.tile === TileType.WALL ? wallTextureVariantForCell(cell.x, cell.z) : 0;
      const key = `${cell.tile}:${variant}`;
      const group = grouped.get(key) ?? { tile: cell.tile, variant, cells: [] };
      group.cells.push(cell);
      grouped.set(key, group);
    }
    for (const { tile, variant, cells } of grouped.values()) {
      const kind = tile === TileType.DOOR ? 'door' : 'wall';
      const texture = assets.texture(kind, world.biome, variant);
      const baseColor = tile === TileType.DOOR
        ? 0xffffff
        : tile === TileType.LOCKED ? 0x756168
          : tile === TileType.SECRET ? 0x797d71
            : STATIC_SURFACE_TINTS[world.biome].wall;
      const material = new THREE.MeshStandardMaterial({
        map: texture,
        color: baseColor,
        roughness: 1,
        metalness: 0,
        flatShading: true,
      });
      const geometry = new THREE.BoxGeometry(1, WALL_HEIGHT, 1);
      const mesh = new THREE.InstancedMesh(geometry, material, cells.length);
      mesh.name = tile === TileType.DOOR ? 'DungeonDoors' : tile === TileType.LOCKED ? 'LockedWalls' : tile === TileType.SECRET ? 'SecretWalls' : `DungeonWalls_V${variant + 1}`;
      const matrix = new THREE.Matrix4();
      const color = new THREE.Color();
      cells.forEach((cell, index) => {
        matrix.makeTranslation(cell.x + 0.5, WALL_HEIGHT / 2, cell.z + 0.5);
        mesh.setMatrixAt(index, matrix);
        if (tile === TileType.WALL) {
          const tint = [0xf3e7d2, 0xe4d3b8, 0xd8c6aa, 0xf7ead4][((cell.x * 7 + cell.z * 11) >>> 0) % 4];
          color.setHex(tint);
          mesh.setColorAt(index, color);
        }
      });
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.ownedGeometries.push(geometry);
      this.ownedMaterials.push(material);
      this.group.add(mesh);
    }
    if (pillarCells.length) this.addPillars(pillarCells);
  }

  private addPillars(cells: Array<{ x: number; z: number }>): void {
    const stone = new THREE.MeshStandardMaterial({ color: 0xb59c78, roughness: 0.96, metalness: 0, flatShading: true });
    const bronze = new THREE.MeshStandardMaterial({ color: 0x9e7544, roughness: 0.64, metalness: 0.24, flatShading: true });
    const shaftGeometry = new THREE.CylinderGeometry(0.34, 0.4, WALL_HEIGHT - 0.2, 10, 1, false);
    const capGeometry = new THREE.CylinderGeometry(0.48, 0.43, 0.17, 10, 1, false);
    const baseGeometry = new THREE.CylinderGeometry(0.43, 0.49, 0.17, 10, 1, false);
    const neckBandGeometry = new THREE.CylinderGeometry(0.444, 0.444, 0.045, 10, 1, false);
    for (const geometry of [shaftGeometry, capGeometry, baseGeometry, neckBandGeometry]) this.ownedGeometries.push(geometry);
    this.ownedMaterials.push(stone, bronze);
    const matrix = new THREE.Matrix4();
    const shaft = new THREE.InstancedMesh(shaftGeometry, stone, cells.length);
    const capital = new THREE.InstancedMesh(capGeometry, stone, cells.length);
    const base = new THREE.InstancedMesh(baseGeometry, stone, cells.length);
    const neckBand = new THREE.InstancedMesh(neckBandGeometry, bronze, cells.length);
    shaft.name = 'KnossianLimestonePillars';
    capital.name = 'PillarCapitals';
    base.name = 'PillarBases';
    neckBand.name = 'BronzePillarBands';
    cells.forEach((cell, index) => {
      matrix.makeTranslation(cell.x + 0.5, WALL_HEIGHT / 2, cell.z + 0.5);
      shaft.setMatrixAt(index, matrix);
      matrix.makeTranslation(cell.x + 0.5, WALL_HEIGHT - 0.08, cell.z + 0.5);
      capital.setMatrixAt(index, matrix);
      matrix.makeTranslation(cell.x + 0.5, 0.08, cell.z + 0.5);
      base.setMatrixAt(index, matrix);
      matrix.makeTranslation(cell.x + 0.5, WALL_HEIGHT - 0.2, cell.z + 0.5);
      neckBand.setMatrixAt(index, matrix);
    });
    shaft.instanceMatrix.needsUpdate = true;
    capital.instanceMatrix.needsUpdate = true;
    base.instanceMatrix.needsUpdate = true;
    neckBand.instanceMatrix.needsUpdate = true;
    this.group.add(shaft, capital, base, neckBand);
  }

  private addExit(world: DungeonWorldState, assets: AssetManager): void {
    const exit = world.floor.rooms.find(room => room.type === 'BOSS');
    if (!exit) return;
    const x = exit.anchor.x + 0.5, z = exit.anchor.y + 0.5;
    const stoneMaterial = new THREE.MeshStandardMaterial({ color: 0x806d54, roughness: 0.96, flatShading: true });
    const glowMaterial = new THREE.MeshBasicMaterial({ map: assets.texture('exit', world.biome), transparent: true, depthWrite: false });
    const frameMaterial = new THREE.MeshStandardMaterial({ color: 0xb48a54, roughness: 0.72, metalness: 0.16, flatShading: true, side: THREE.DoubleSide });
    const pillarGeometry = new THREE.BoxGeometry(0.22, 2.25, 0.25);
    const lintelGeometry = new THREE.BoxGeometry(1.18, 0.26, 0.28);
    const portalGeometry = new THREE.PlaneGeometry(0.72, 1.75);
    const frameGeometries: THREE.BufferGeometry[] = [];
    const left = new THREE.Mesh(pillarGeometry, stoneMaterial);
    const right = new THREE.Mesh(pillarGeometry, stoneMaterial);
    const lintel = new THREE.Mesh(lintelGeometry, stoneMaterial);
    const portal = new THREE.Mesh(portalGeometry, glowMaterial);
    const bullMaterial = new THREE.SpriteMaterial({ map: assets.propTexture('bullRelief'), transparent: true, alphaTest: 0.08, depthWrite: false });
    const bull = new THREE.Sprite(bullMaterial);
    bull.center.set(0.5, 0.5);
    bull.scale.set(0.82, 0.6, 1);
    bull.position.set(x, 1.96, z + 0.2);
    bull.name = 'KnossianBullRelief';
    left.position.set(x - 0.48, 1.12, z);
    right.position.set(x + 0.48, 1.12, z);
    lintel.position.set(x, 2.22, z);
    portal.position.set(x, 1.08, z - 0.04);
    const architecture: THREE.Object3D[] = [left, right, lintel, portal, bull];
    if (world.biome === 'dungeon') {
      const baseGeometry = new THREE.BoxGeometry(0.4, 0.16, 0.36);
      const capitalGeometry = new THREE.BoxGeometry(0.4, 0.18, 0.36);
      const sideTrimGeometry = new THREE.BoxGeometry(0.045, 1.68, 0.055);
      const keystoneGeometry = new THREE.BoxGeometry(0.16, 0.2, 0.08);
      const outerArchGeometry = new THREE.TorusGeometry(0.61, 0.055, 4, 16, Math.PI);
      const innerArchGeometry = new THREE.TorusGeometry(0.48, 0.025, 4, 16, Math.PI);
      frameGeometries.push(baseGeometry, capitalGeometry, sideTrimGeometry, keystoneGeometry, outerArchGeometry, innerArchGeometry);
      for (const side of [-1, 1]) {
        const base = new THREE.Mesh(baseGeometry, stoneMaterial);
        base.position.set(x + side * 0.48, 0.08, z - 0.035);
        base.name = 'PalaceExitColumnBase';
        const capital = new THREE.Mesh(capitalGeometry, stoneMaterial);
        capital.position.set(x + side * 0.48, 2.1, z - 0.035);
        capital.name = 'PalaceExitColumnCapital';
        const trim = new THREE.Mesh(sideTrimGeometry, frameMaterial);
        trim.position.set(x + side * 0.36, 1.1, z - 0.145);
        trim.name = 'PalaceExitFrameTrim';
        architecture.push(base, capital, trim);
      }
      const outerArch = new THREE.Mesh(outerArchGeometry, stoneMaterial);
      outerArch.position.set(x, 1.82, z - 0.07);
      outerArch.name = 'PalaceExitArch';
      const innerArch = new THREE.Mesh(innerArchGeometry, frameMaterial);
      innerArch.position.set(x, 1.82, z - 0.15);
      innerArch.name = 'PalaceExitArchTrim';
      const keystone = new THREE.Mesh(keystoneGeometry, frameMaterial);
      keystone.position.set(x, 2.41, z - 0.15);
      keystone.name = 'PalaceExitKeystone';
      architecture.push(outerArch, innerArch, keystone);
    }
    for (const mesh of architecture) this.group.add(mesh);
    this.ownedGeometries.push(pillarGeometry, lintelGeometry, portalGeometry);
    this.ownedGeometries.push(...frameGeometries);
    this.ownedMaterials.push(stoneMaterial, glowMaterial, bullMaterial, frameMaterial);
  }

  private addProps(world: DungeonWorldState, assets: AssetManager): void {
    const ids = ['amphora', 'brokenAmphora', 'labyrinthTablet', 'offeringAltar', 'chthonicAltar', 'columnFragment', 'oilBowl'] as const;
    const materials = new Map<(typeof ids)[number], THREE.SpriteMaterial>();
    const spriteMaterial = (id: (typeof ids)[number]): THREE.SpriteMaterial => {
      const existing = materials.get(id);
      if (existing) return existing;
      const material = new THREE.SpriteMaterial({ map: assets.propTexture(id), transparent: true, alphaTest: 0.08, depthTest: true, depthWrite: false });
      materials.set(id, material);
      this.ownedMaterials.push(material);
      return material;
    };
    const architectural = Boolean(world.floor.architectureRooms?.length);
    world.decorations.forEach((row, z) => row.forEach((decoration, x) => {
      if (decoration <= 0) return;
      if (decoration === DungeonDecoration.WALL_TORCH) {
        this.addWallMountedProp(world, assets, 'wallTorch', x, z);
        return;
      }
      if (architectural && (decoration === DungeonDecoration.FRESCO_PANEL || decoration === DungeonDecoration.BULL_RELIEF)) {
        const id = decoration === DungeonDecoration.FRESCO_PANEL ? 'frescoPanel' : 'bullRelief';
        this.addWallMountedProp(world, assets, id, x, z);
        return;
      }
      if (architectural && decoration === DungeonDecoration.PILLAR) return;
      const legacyId = decoration === 2 ? 'amphora' : decoration === 3 ? 'brokenAmphora' : decoration === 4 ? 'labyrinthTablet' : decoration === 5 ? 'offeringAltar' : 'columnFragment';
      const id = architectural
        ? decoration === DungeonDecoration.OIL_BOWL ? 'oilBowl'
          : decoration === DungeonDecoration.AMPHORA ? 'amphora'
          : decoration === DungeonDecoration.BROKEN_AMPHORA ? 'brokenAmphora'
            : decoration === DungeonDecoration.LABYRINTH_TABLET ? 'labyrinthTablet'
          : decoration === DungeonDecoration.OFFERING_ALTAR ? this.roomThemes.get(`${x},${z}`) === 'CHTHONIC' ? 'chthonicAltar' : 'offeringAltar'
                : decoration === DungeonDecoration.COLUMN_FRAGMENT ? 'columnFragment' : 'oilBowl'
        : legacyId;
      const prop = new THREE.Sprite(spriteMaterial(id));
      prop.center.set(0.5, 0);
      const scale = id === 'offeringAltar' || id === 'chthonicAltar' || id === 'columnFragment' ? 0.76 : id === 'oilBowl' ? 0.48 : 0.62;
      prop.scale.set(scale, scale * (id === 'columnFragment' ? 1.35 : 1), 1);
      prop.position.set(x + 0.5, 0.02, z + 0.5);
      prop.name = 'KnossianProp_' + id + '_' + x + '_' + z;
      this.group.add(prop);
      if (architectural && id === 'oilBowl') this.addLocalLight(world, x + 0.5, 0.55, z + 0.5, x, z);
    }));
  }

  private addThreadAnchors(world: DungeonWorldState): void {
    for (const junction of world.floor.threadJunctions ?? []) {
      const used = world.floor.threadProgress?.anchorStates.some(state => state.junctionId === junction.id && state.used) ?? false;
      const color = used ? 0x8c795b : 0x56d8ce;
      const ringGeometry = new THREE.RingGeometry(0.2, 0.34, 8);
      const ringMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: used ? 0.42 : 0.88, side: THREE.DoubleSide, depthWrite: false });
      const ring = new THREE.Mesh(ringGeometry, ringMaterial);
      ring.rotation.x = -Math.PI / 2;
      ring.position.set(junction.anchorPosition.x + 0.5, 0.045, junction.anchorPosition.y + 0.5);
      ring.name = 'ThreadAnchorRing_' + junction.id;

      const knotGeometry = new THREE.OctahedronGeometry(0.12, 0);
      const knotMaterial = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: used ? 0.5 : 0.96 });
      const knot = new THREE.Mesh(knotGeometry, knotMaterial);
      knot.position.set(junction.anchorPosition.x + 0.5, 0.24, junction.anchorPosition.y + 0.5);
      knot.name = 'ThreadAnchor_' + junction.id;
      this.group.add(ring, knot);
      this.ownedGeometries.push(ringGeometry, knotGeometry);
      this.ownedMaterials.push(ringMaterial, knotMaterial);
    }
  }

  private addWallMountedProp(world: DungeonWorldState, assets: AssetManager, id: 'wallTorch' | 'frescoPanel' | 'bullRelief', x: number, z: number): void {
    const mount = findWallMount(world.map, x, z);
    if (!mount) return;
    const dimensions = id === 'wallTorch' ? [0.54, 0.76] : id === 'frescoPanel' ? [0.92, 0.82] : [0.76, 0.7];
    const geometry = new THREE.PlaneGeometry(dimensions[0], dimensions[1]);
    const material = new THREE.MeshBasicMaterial({ map: assets.propTexture(id), transparent: true, alphaTest: 0.06, depthTest: true, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = 'WallMounted_' + id + '_' + x + '_' + z;
    mesh.position.set(mount.x + mount.normalX * 0.012, id === 'wallTorch' ? 1.58 : 1.48, mount.z + mount.normalZ * 0.012);
    mesh.rotation.y = Math.atan2(mount.normalX, mount.normalZ);
    this.ownedGeometries.push(geometry);
    this.ownedMaterials.push(material);
    this.group.add(mesh);
    if (id === 'wallTorch') this.addLocalLight(world, mesh.position.x + mount.normalX * 0.08, 1.72, mesh.position.z + mount.normalZ * 0.08, x + mount.normalX, z + mount.normalZ);
  }

  private addLocalLight(world: DungeonWorldState, x: number, y: number, z: number, roomX: number, roomZ: number): void {
    if (this.flickeringLights.length >= MAX_LOCAL_LIGHTS) return;
    const theme = this.roomThemes.get(`${roomX},${roomZ}`) ?? 'AMBER';
    const profile = THEME_LIGHTS[theme];
    const light = new THREE.PointLight(profile.color, profile.intensity, profile.distance, 2);
    light.position.set(x, y, z);
    light.name = 'LabyrinthLocalLight_' + this.flickeringLights.length;
    light.castShadow = false;
    const phase = ((Math.floor(x * 37) + Math.floor(z * 19)) % 97) * 0.071;
    this.flickeringLights.push({ light, baseIntensity: profile.intensity, phase });
    this.group.add(light);
  }

  dispose(): void {
    this.ownedGeometries.forEach(geometry => geometry.dispose());
    this.ownedMaterials.forEach(material => {
      material.dispose();
    });
    this.ownedTextures.forEach(texture => this.assets.releaseTextureView(texture));
    this.group.clear();
  }
}
