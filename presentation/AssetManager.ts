import * as THREE from 'three';
import type { BiomeId, ItemInstance, WeaponVisualType } from '../types';
import { createCombatEffectTexture, createEnemyTexture, createOffHandTexture, createPixelTexture, createWeaponTexture } from './PixelArtRenderer';
import { biomeVisuals, enemyVisuals, offhandVisuals, propVisuals, shieldVisual, weaponVisuals, type OffHandVisualType } from '../data/assetRegistry';
import { CHARACTER_RIG_MANIFEST, validateCharacterRigManifest } from '../data/characterRigs';
import { VFX_DEFINITIONS, type PixelEffectId } from './vfxDefinitions';
import vfxAtlasManifest from '../data/generated/mythicVfxAtlas.json';
import { createItemIconCanvas } from './ItemIconRenderer';
import { resolveAssetUrl } from '../services/assetUrl';

interface VFXAtlasManifest {
  atlasPath: string;
  width: number;
  height: number;
  frames: Record<string, { x: number; y: number; width: number; height: number }>;
}

type AtlasLoadState = 'idle' | 'loading' | 'ready' | 'error' | 'unavailable';
type LocalTextureState = 'loading' | 'ready' | 'error' | 'unavailable';

interface AssetLoadDiagnostic {
  requestedUrl: string;
  resolvedUrl: string;
  state: AtlasLoadState | LocalTextureState;
  decodedWidth?: number;
  decodedHeight?: number;
  fallbackActivated: boolean;
  reason?: string;
}

const MYTHIC_VFX_ATLAS = vfxAtlasManifest as unknown as VFXAtlasManifest;

export class AssetManager {
  private readonly textures = new Map<string, THREE.CanvasTexture>();
  private readonly vfxFallbacks = new Map<PixelEffectId, THREE.Texture>();
  private readonly vfxAtlasViews = new Map<PixelEffectId, THREE.Texture>();
  private vfxAtlasTexture: THREE.Texture | null = null;
  private vfxAtlasImage: HTMLImageElement | null = null;
  private vfxAtlasLoadStarted = false;
  private characterRigTexture: THREE.Texture | null = null;
  private characterRigImage: HTMLImageElement | null = null;
  private characterRigLoadStarted = false;
  private characterRigReady = false;
  private characterRigState: AtlasLoadState = 'idle';
  private characterRigDiagnostic: AssetLoadDiagnostic | null = null;
  private vfxAtlasDiagnostic: AssetLoadDiagnostic | null = null;
  private readonly localImages = new Set<HTMLImageElement>();
  private readonly localImagesByPath = new Map<string, HTMLImageElement>();
  private readonly localPendingImagesByPath = new Map<string, HTMLImageElement>();
  private readonly localTextureViewsByPath = new Map<string, Set<THREE.Texture>>();
  private localPathByTexture = new WeakMap<THREE.Texture, string>();
  private readonly localTextureStates = new Map<string, LocalTextureState>();
  private readonly localAssetDiagnostics = new Map<string, AssetLoadDiagnostic>();
  private readonly loadErrors = new Set<string>();
  private generation = 0;

  texture(kind: 'wall' | 'floor' | 'ceiling' | 'door' | 'exit' | 'loot', biome: BiomeId, variation = 0): THREE.CanvasTexture {
    const wallVariation = kind === 'wall' ? Math.max(0, Math.min(biomeVisuals[biome].wallVariants.length - 1, Math.floor(variation))) : 0;
    const path = kind === 'wall' ? biomeVisuals[biome].wallVariants[wallVariation] : kind === 'loot' ? undefined : biomeVisuals[biome][kind];
    const key = kind + ':' + (path ?? biome);
    let texture = this.textures.get(key);
    if (!texture) {
      texture = createPixelTexture(kind, biome);
      this.textures.set(key, texture);
      if (kind === 'wall') {
        texture.wrapS = THREE.RepeatWrapping;
        texture.wrapT = THREE.RepeatWrapping;
        // The source is square and the wall face is 1 × 2.6 world units, so
        // this keeps each source texel at one world unit on both axes.
        texture.repeat.set(1, 2.6);
      }
      if (path) this.loadLocal(texture, path);
    }
    return texture;
  }

  /**
   * Clone a local image texture and track the view so an async load can replace its
   * fallback source without leaving an already-rendered WebGL allocation stale.
   */
  createTextureView(source: THREE.Texture): THREE.Texture {
    const view = source.clone();
    const path = this.localPathByTexture.get(source);
    if (path) this.registerLocalTextureView(path, view);
    return view;
  }

  /** Release a managed local image view owned by a scene or geometry instance. */
  releaseTextureView(texture: THREE.Texture): void {
    const path = this.localPathByTexture.get(texture);
    if (path) {
      const views = this.localTextureViewsByPath.get(path);
      views?.delete(texture);
      if (views?.size === 0) this.localTextureViewsByPath.delete(path);
      this.localPathByTexture.delete(texture);
    }
    texture.dispose();
  }

  enemyTexture(visualId: string, biome: BiomeId, fallbackPath?: string): THREE.CanvasTexture {
    const key = 'enemy:' + visualId + ':' + biome;
    let texture = this.textures.get(key);
    if (!texture) {
      texture = createEnemyTexture(visualId, biome);
      this.textures.set(key, texture);
      const path = fallbackPath ?? enemyVisuals[visualId]?.sprite;
      if (path) this.loadLocal(texture, path);
      else {
        this.localTextureStates.set('enemy:' + visualId, 'error');
        this.reportLoadError('enemy:' + visualId, 'no local sprite path; procedural enemy fallback remains active');
      }
    }
    return texture;
  }

  weaponTexture(weaponType: WeaponVisualType, classId: string): THREE.CanvasTexture {
    const key = 'weapon:' + weaponType + ':' + classId;
    let texture = this.textures.get(key);
    if (!texture) { texture = createWeaponTexture(weaponType, classId); this.textures.set(key, texture); this.loadLocal(texture, weaponVisuals[weaponType]); }
    return texture;
  }

  offhandTexture(handType: OffHandVisualType): THREE.CanvasTexture {
    const key = 'offhand:' + handType;
    let texture = this.textures.get(key);
    if (!texture) {
      texture = createOffHandTexture(handType);
      this.textures.set(key, texture);
      this.loadLocal(texture, offhandVisuals[handType]);
    }
    return texture;
  }

  itemTexture(item: ItemInstance): THREE.CanvasTexture {
    const key = 'item:' + (item.baseId ?? item.id) + ':' + item.rarity + ':' + (item.uniqueEffectId ?? '');
    let texture = this.textures.get(key);
    if (!texture) {
      const fallback = createPixelTexture('loot', 'dungeon');
      const icon = createItemIconCanvas(item);
      if (icon) { fallback.image = icon; fallback.needsUpdate = true; }
      fallback.colorSpace = THREE.SRGBColorSpace;
      fallback.magFilter = THREE.NearestFilter;
      fallback.minFilter = THREE.NearestFilter;
      fallback.generateMipmaps = false;
      this.textures.set(key, fallback);
      texture = fallback;
    }
    return texture;
  }

  propTexture(propId: keyof typeof propVisuals): THREE.CanvasTexture {
    const key = 'prop:' + propId;
    let texture = this.textures.get(key);
    if (!texture) {
      texture = createPixelTexture('loot', 'dungeon');
      this.textures.set(key, texture);
      this.loadLocal(texture, propVisuals[propId]);
    }
    return texture;
  }

  vfxTexture(effectId: PixelEffectId): THREE.Texture {
    this.loadVfxAtlas();
    const atlasView = this.vfxAtlasViews.get(effectId);
    if (atlasView) return atlasView;
    let fallback = this.vfxFallbacks.get(effectId);
    if (!fallback) {
      fallback = typeof document !== 'undefined' ? createCombatEffectTexture(effectId) : new THREE.Texture();
      fallback.colorSpace = THREE.SRGBColorSpace;
      fallback.magFilter = THREE.NearestFilter;
      fallback.minFilter = THREE.NearestFilter;
      fallback.generateMipmaps = false;
      this.vfxFallbacks.set(effectId, fallback);
    }
    return fallback;
  }

  private loadVfxAtlas(): void {
    if (this.vfxAtlasLoadStarted) return;
    this.vfxAtlasLoadStarted = true;
    const requestedUrl = MYTHIC_VFX_ATLAS.atlasPath;
    const resolvedUrl = resolveAssetUrl(requestedUrl);
    if (typeof Image === 'undefined') {
      this.vfxAtlasDiagnostic = { requestedUrl, resolvedUrl, state: 'unavailable', fallbackActivated: true, reason: 'Image API is unavailable' };
      return;
    }
    const texture = new THREE.Texture();
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.magFilter = THREE.NearestFilter;
    texture.minFilter = THREE.NearestFilter;
    texture.generateMipmaps = false;
    texture.wrapS = THREE.ClampToEdgeWrapping;
    texture.wrapT = THREE.ClampToEdgeWrapping;
    const image = new Image();
    const generation = this.generation;
    this.vfxAtlasDiagnostic = { requestedUrl, resolvedUrl, state: 'loading', fallbackActivated: true };
    image.onload = () => {
      if (generation !== this.generation || this.vfxAtlasTexture !== texture) return;
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (width !== MYTHIC_VFX_ATLAS.width || height !== MYTHIC_VFX_ATLAS.height) {
        const reason = `expected ${MYTHIC_VFX_ATLAS.width}x${MYTHIC_VFX_ATLAS.height}, received ${width}x${height}`;
        this.vfxAtlasDiagnostic = { requestedUrl, resolvedUrl, state: 'error', decodedWidth: width, decodedHeight: height, fallbackActivated: true, reason };
        this.vfxAtlasTexture = null;
        this.vfxAtlasImage = null;
        texture.dispose();
        this.reportLoadError(requestedUrl, reason + '; procedural VFX textures remain active');
        return;
      }
      texture.image = image;
      texture.needsUpdate = true;
      this.vfxAtlasImage = null;
      this.vfxAtlasDiagnostic = { requestedUrl, resolvedUrl, state: 'ready', decodedWidth: width, decodedHeight: height, fallbackActivated: false };
      this.createVfxAtlasViews(texture);
    };
    image.onerror = () => {
      if (generation !== this.generation || this.vfxAtlasTexture !== texture) return;
      this.vfxAtlasTexture = null;
      this.vfxAtlasImage = null;
      const reason = 'image request failed; procedural VFX textures remain active';
      this.vfxAtlasDiagnostic = { requestedUrl, resolvedUrl, state: 'error', fallbackActivated: true, reason };
      this.reportLoadError(requestedUrl, reason);
      texture.dispose();
    };
    this.vfxAtlasTexture = texture;
    this.vfxAtlasImage = image;
    image.src = resolvedUrl;
  }

  private createVfxAtlasViews(atlas: THREE.Texture): void {
    for (const effectId of Object.keys(VFX_DEFINITIONS) as PixelEffectId[]) {
      const cell = MYTHIC_VFX_ATLAS.frames[effectId];
      if (!cell) continue;
      const view = atlas.clone();
      view.offset.set(cell.x / MYTHIC_VFX_ATLAS.width, 1 - (cell.y + cell.height) / MYTHIC_VFX_ATLAS.height);
      view.repeat.set(cell.width / MYTHIC_VFX_ATLAS.width, cell.height / MYTHIC_VFX_ATLAS.height);
      view.wrapS = THREE.ClampToEdgeWrapping;
      view.wrapT = THREE.ClampToEdgeWrapping;
      view.magFilter = THREE.NearestFilter;
      view.minFilter = THREE.NearestFilter;
      view.generateMipmaps = false;
      view.colorSpace = THREE.SRGBColorSpace;
      view.needsUpdate = true;
      this.vfxAtlasViews.set(effectId, view);
    }
    this.vfxFallbacks.forEach(texture => texture.dispose());
    this.vfxFallbacks.clear();
  }

  shieldTexture(): THREE.CanvasTexture {
    const key = 'shield:aspis';
    let texture = this.textures.get(key);
    if (!texture) {
      texture = createPixelTexture('loot', 'dungeon');
      this.textures.set(key, texture);
      this.loadLocal(texture, shieldVisual);
    }
    return texture;
  }

  /** Starts one local atlas request and returns the shared texture after its image is ready. */
  characterRigAtlas(): THREE.Texture | null {
    if (!this.characterRigLoadStarted) {
      this.characterRigLoadStarted = true;
      const manifestIssues = validateCharacterRigManifest();
      if (manifestIssues.length) {
        this.characterRigState = 'error';
        const resolvedUrl = resolveAssetUrl(CHARACTER_RIG_MANIFEST.atlasPath);
        this.characterRigDiagnostic = { requestedUrl: CHARACTER_RIG_MANIFEST.atlasPath, resolvedUrl, state: 'error', fallbackActivated: true, reason: manifestIssues.join(' ') };
        this.reportLoadError(CHARACTER_RIG_MANIFEST.atlasPath, manifestIssues.join(' '));
        return null;
      }
      if (typeof Image === 'undefined') {
        this.characterRigState = 'unavailable';
        const resolvedUrl = resolveAssetUrl(CHARACTER_RIG_MANIFEST.atlasPath);
        this.characterRigDiagnostic = { requestedUrl: CHARACTER_RIG_MANIFEST.atlasPath, resolvedUrl, state: 'unavailable', fallbackActivated: true, reason: 'Image API is unavailable' };
        return null;
      }
      const texture = new THREE.Texture();
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = THREE.NearestFilter;
      texture.generateMipmaps = false;
      texture.wrapS = THREE.ClampToEdgeWrapping;
      texture.wrapT = THREE.ClampToEdgeWrapping;
      const image = new Image();
      const generation = this.generation;
      const requestedUrl = CHARACTER_RIG_MANIFEST.atlasPath;
      const resolvedUrl = resolveAssetUrl(requestedUrl);
      this.localImages.add(image);
      this.characterRigState = 'loading';
      this.characterRigDiagnostic = { requestedUrl, resolvedUrl, state: 'loading', fallbackActivated: true };
      image.onload = () => {
        this.localImages.delete(image);
        if (generation !== this.generation || this.characterRigTexture !== texture) return;
        const width = image.naturalWidth || image.width;
        const height = image.naturalHeight || image.height;
        if (width !== CHARACTER_RIG_MANIFEST.atlasWidth || height !== CHARACTER_RIG_MANIFEST.atlasHeight) {
          this.characterRigReady = false;
          this.characterRigState = 'error';
          this.characterRigImage = null;
          const reason = `expected ${CHARACTER_RIG_MANIFEST.atlasWidth}x${CHARACTER_RIG_MANIFEST.atlasHeight}, received ${width}x${height}; legacy enemy sprite fallbacks remain active`;
          this.characterRigDiagnostic = { requestedUrl, resolvedUrl, state: 'error', decodedWidth: width, decodedHeight: height, fallbackActivated: true, reason };
          this.reportLoadError(requestedUrl, reason);
          return;
        }
        const alphaIssue = this.validateCharacterRigAtlasAlpha(image);
        if (alphaIssue) {
          this.characterRigReady = false;
          this.characterRigState = 'error';
          this.characterRigImage = null;
          const reason = alphaIssue + '; legacy enemy sprite fallbacks remain active';
          this.characterRigDiagnostic = { requestedUrl, resolvedUrl, state: 'error', decodedWidth: width, decodedHeight: height, fallbackActivated: true, reason };
          this.reportLoadError(requestedUrl, reason);
          return;
        }
        texture.image = image;
        texture.needsUpdate = true;
        this.characterRigReady = true;
        this.characterRigState = 'ready';
        this.characterRigDiagnostic = { requestedUrl, resolvedUrl, state: 'ready', decodedWidth: width, decodedHeight: height, fallbackActivated: false };
        this.characterRigImage = null;
      };
      image.onerror = () => {
        this.localImages.delete(image);
        if (generation !== this.generation || this.characterRigTexture !== texture) return;
        this.characterRigReady = false;
        this.characterRigState = 'error';
        this.characterRigImage = null;
        const reason = 'image request failed; legacy enemy sprite fallbacks remain active';
        this.characterRigDiagnostic = { requestedUrl, resolvedUrl, state: 'error', fallbackActivated: true, reason };
        this.reportLoadError(requestedUrl, reason);
      };
      this.characterRigTexture = texture;
      this.characterRigImage = image;
      image.src = resolvedUrl;
    }
    return this.characterRigReady ? this.characterRigTexture : null;
  }

  private loadLocal(texture: THREE.CanvasTexture, path?: string): void {
    if (!path) return;
    this.registerLocalTextureView(path, texture);
    if (this.localImagesByPath.has(path)) return;
    if (this.localPendingImagesByPath.has(path)) return;
    const resolvedUrl = resolveAssetUrl(path);
    if (typeof Image === 'undefined') {
      this.localTextureStates.set(path, 'unavailable');
      this.localAssetDiagnostics.set(path, { requestedUrl: path, resolvedUrl, state: 'unavailable', fallbackActivated: true, reason: 'Image API is unavailable' });
      return;
    }
    const generation = this.generation;
    const image = new Image();
    this.localImages.add(image);
    this.localPendingImagesByPath.set(path, image);
    this.localTextureStates.set(path, 'loading');
    this.localAssetDiagnostics.set(path, { requestedUrl: path, resolvedUrl, state: 'loading', fallbackActivated: true });
    image.onload = () => {
      this.localImages.delete(image);
      if (this.localPendingImagesByPath.get(path) === image) this.localPendingImagesByPath.delete(path);
      if (generation !== this.generation) return;
      const width = image.naturalWidth || image.width;
      const height = image.naturalHeight || image.height;
      if (width <= 0 || height <= 0) {
        this.localTextureStates.set(path, 'error');
        const reason = 'image decoded with empty dimensions; procedural fallback remains active';
        this.localAssetDiagnostics.set(path, { requestedUrl: path, resolvedUrl, state: 'error', decodedWidth: width, decodedHeight: height, fallbackActivated: true, reason });
        this.reportLoadError(path, reason);
        return;
      }
      if (!this.hasVisiblePixels(image, width, height)) {
        this.localTextureStates.set(path, 'error');
        const reason = 'image contains no visible alpha; procedural fallback remains active';
        this.localAssetDiagnostics.set(path, { requestedUrl: path, resolvedUrl, state: 'error', decodedWidth: width, decodedHeight: height, fallbackActivated: true, reason });
        this.reportLoadError(path, reason);
        return;
      }
      this.localImagesByPath.set(path, image);
      for (const view of this.localTextureViewsByPath.get(path) ?? []) this.attachLocalImage(view, image);
      this.localTextureStates.set(path, 'ready');
      this.localAssetDiagnostics.set(path, { requestedUrl: path, resolvedUrl, state: 'ready', decodedWidth: width, decodedHeight: height, fallbackActivated: false });
    };
    image.onerror = () => {
      this.localImages.delete(image);
      if (this.localPendingImagesByPath.get(path) === image) this.localPendingImagesByPath.delete(path);
      if (generation !== this.generation) return;
      this.localTextureStates.set(path, 'error');
      const reason = 'image request failed; procedural fallback remains active';
      this.localAssetDiagnostics.set(path, { requestedUrl: path, resolvedUrl, state: 'error', fallbackActivated: true, reason });
      this.reportLoadError(path, reason);
    };
    image.src = resolvedUrl;
  }

  private registerLocalTextureView(path: string, texture: THREE.Texture): void {
    this.localPathByTexture.set(texture, path);
    texture.userData.localAssetPath = path;
    const views = this.localTextureViewsByPath.get(path) ?? new Set<THREE.Texture>();
    views.add(texture);
    this.localTextureViewsByPath.set(path, views);
    const image = this.localImagesByPath.get(path);
    if (image && texture.image !== image) this.attachLocalImage(texture, image);
  }

  private attachLocalImage(texture: THREE.Texture, image: HTMLImageElement): void {
    // Replacing the whole source gives WebGL a fresh allocation when the decoded
    // dimensions differ from the procedural canvas used during the first frame.
    // Drop Three's old immutable WebGL allocation before the source/cache key changes.
    texture.dispose();
    texture.source = new THREE.TextureSource(image);
    texture.needsUpdate = true;
  }

  private reportLoadError(path: string, reason: string): void {
    this.loadErrors.add(`${path}: ${reason}`);
    if (import.meta.env.DEV) console.error(`[AssetManager] ${path}: ${reason}`);
  }

  private validateCharacterRigAtlasAlpha(image: HTMLImageElement): string | null {
    const canvas = document.createElement('canvas');
    canvas.width = CHARACTER_RIG_MANIFEST.atlasWidth;
    canvas.height = CHARACTER_RIG_MANIFEST.atlasHeight;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return 'could not validate atlas alpha; legacy enemy sprites remain active';
    try {
      context.drawImage(image, 0, 0);
      for (const [visualId, rig] of Object.entries(CHARACTER_RIG_MANIFEST.rigs)) {
        const views = rig.layers.some(layer => layer.viewCells) ? ['front', 'threeQuarter', 'back'] as const : ['default'] as const;
        for (const view of views) {
          let hasPixels = false;
          for (const layer of rig.layers) {
            const cell = view === 'default' ? layer.cell : layer.viewCells?.[view] ?? layer.cell;
            const alpha = context.getImageData(cell[0], cell[1], CHARACTER_RIG_MANIFEST.cellSize, CHARACTER_RIG_MANIFEST.cellSize).data;
            for (let index = 3; index < alpha.length; index += 4) {
              if (alpha[index] > 8) { hasPixels = true; break; }
            }
            if (hasPixels) break;
          }
          if (!hasPixels) return `${visualId}/${view} has no nonzero alpha pixels; legacy enemy sprites remain active`;
        }
      }
    } catch (error) {
      return `atlas alpha validation failed (${error instanceof Error ? error.message : 'unknown error'}); legacy enemy sprites remain active`;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
    return null;
  }

  private hasVisiblePixels(image: HTMLImageElement, width: number, height: number): boolean {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return false;
    try {
      context.drawImage(image, 0, 0);
      const alpha = context.getImageData(0, 0, width, height).data;
      for (let index = 3; index < alpha.length; index += 4) if (alpha[index] > 8) return true;
      return false;
    } catch {
      return false;
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  getDiagnostics(): {
    characterRigAtlas: { state: AtlasLoadState; path: string; width: number; height: number; requestedUrl: string; resolvedUrl: string; decodedWidth?: number; decodedHeight?: number; fallbackActivated: boolean };
    vfxAtlas: AssetLoadDiagnostic | null;
    localTextures: Record<string, LocalTextureState>;
    localAssetDetails: Record<string, AssetLoadDiagnostic>;
    loadErrors: string[];
  } {
    const rig = this.characterRigDiagnostic ?? {
      requestedUrl: CHARACTER_RIG_MANIFEST.atlasPath,
      resolvedUrl: resolveAssetUrl(CHARACTER_RIG_MANIFEST.atlasPath),
      state: this.characterRigState,
      fallbackActivated: this.characterRigState !== 'ready',
    };
    return {
      characterRigAtlas: {
        state: this.characterRigState,
        path: CHARACTER_RIG_MANIFEST.atlasPath,
        width: CHARACTER_RIG_MANIFEST.atlasWidth,
        height: CHARACTER_RIG_MANIFEST.atlasHeight,
        requestedUrl: rig.requestedUrl,
        resolvedUrl: rig.resolvedUrl,
        decodedWidth: rig.decodedWidth,
        decodedHeight: rig.decodedHeight,
        fallbackActivated: rig.fallbackActivated,
      },
      vfxAtlas: this.vfxAtlasDiagnostic,
      localTextures: Object.fromEntries(this.localTextureStates),
      localAssetDetails: Object.fromEntries(this.localAssetDiagnostics),
      loadErrors: [...this.loadErrors],
    };
  }

  dispose(): void {
    this.generation += 1;
    for (const image of this.localImages) {
      image.onload = null;
      image.onerror = null;
      image.src = '';
    }
    this.localImages.clear();
    this.localPendingImagesByPath.clear();
    if (this.characterRigImage) {
      this.characterRigImage.onload = null;
      this.characterRigImage.onerror = null;
      this.characterRigImage = null;
    }
    this.characterRigTexture?.dispose();
    this.characterRigTexture = null;
    this.characterRigReady = false;
    this.characterRigState = 'idle';
    this.characterRigDiagnostic = null;
    if (this.vfxAtlasImage) {
      this.vfxAtlasImage.onload = null;
      this.vfxAtlasImage.onerror = null;
      this.vfxAtlasImage = null;
    }
    this.vfxAtlasTexture?.dispose();
    this.vfxAtlasTexture = null;
    this.vfxAtlasDiagnostic = null;
    this.vfxAtlasViews.forEach(texture => texture.dispose());
    this.vfxAtlasViews.clear();
    this.vfxFallbacks.forEach(texture => texture.dispose());
    this.vfxFallbacks.clear();
    const baseTextures = new Set<THREE.Texture>(this.textures.values());
    this.textures.forEach(texture => texture.dispose());
    for (const views of this.localTextureViewsByPath.values()) {
      for (const view of views) if (!baseTextures.has(view)) view.dispose();
    }
    this.localTextureViewsByPath.clear();
    this.localPathByTexture = new WeakMap<THREE.Texture, string>();
    this.localImagesByPath.clear();
    this.textures.clear();
    this.localTextureStates.clear();
    this.localAssetDiagnostics.clear();
    this.loadErrors.clear();
  }
}
