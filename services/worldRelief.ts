/** Cached CPU sprite relighting for the Canvas2D expedition renderer.
 * Maps are baked offline. Pixel reads happen only at material preparation.
 * The original alpha and the projection/occlusion geometry are never changed.
 */
export interface ReliefLight { x: number; y: number; z: number; strength: number }
export interface WorldLight { x: number; y: number; radius: number; intensity: number }
export interface PreparedWorldRelief {
  readonly source: HTMLImageElement;
  readonly color: ImageData;
  readonly depth: Uint8ClampedArray;
  readonly normal: Uint8ClampedArray;
  readonly frames: Map<string, HTMLCanvasElement>;
  disabled: boolean;
}
const MAX_FRAMES = 8;
const clamp = (v: number, low: number, high: number) => Math.min(high, Math.max(low, v));
const NO_LIGHT: ReliefLight = { x: 0, y: 0, z: 1, strength: 0 };

export function quantizeReliefLight(light: ReliefLight): ReliefLight {
  if (![light.x, light.y, light.z, light.strength].every(Number.isFinite)) return NO_LIGHT;
  const length = Math.hypot(light.x, light.y, light.z);
  const strength = Math.round(clamp(light.strength, 0, 1) * 4) / 4;
  if (!strength || length < 1e-6) return NO_LIGHT;
  const x = Math.round(light.x / length * 4) / 4;
  const y = Math.round(light.y / length * 4) / 4;
  const z = Math.round(light.z / length * 4) / 4;
  const roundedLength = Math.hypot(x, y, z);
  return { x: x / roundedLength, y: y / roundedLength, z: z / roundedLength, strength };
}

/** Pick the strongest nearby torch and express its direction in billboard space. */
export function lightAtSprite(x: number, y: number, angle: number, lights: readonly WorldLight[]): ReliefLight {
  let selected = NO_LIGHT;
  for (const light of lights) {
    if (!(light.radius > 0) || !Number.isFinite(light.intensity)) continue;
    const dx = light.x - x, dy = light.y - y;
    const d2 = dx * dx + dy * dy;
    const falloff = Math.max(0, 1 - d2 / (light.radius * light.radius));
    const strength = clamp(falloff * falloff * light.intensity, 0, 1);
    if (strength > selected.strength) {
      // The torch flame is above the center of a floor prop.
      selected = { x: -Math.sin(angle) * dx + Math.cos(angle) * dy,
        y: 0.65, z: -Math.cos(angle) * dx - Math.sin(angle) * dy, strength };
    }
  }
  return selected;
}

/** Relative diffuse response, preserving the original painted lighting at zero strength.
 * Depth controls how strongly the authored relief responds; it is not world geometry or AO.
 */
export function reliefGain(r: number, g: number, b: number, depth: number, light: ReliefLight): number {
  const nx = (r - 128) / 127, ny = (g - 128) / 127, nz = (b - 128) / 127;
  const len = Math.hypot(nx, ny, nz);
  if (len < 1e-6 || light.strength <= 0) return 1;
  const diffuse = Math.max(0, (nx * light.x + ny * light.y + nz * light.z) / len);
  const flat = Math.max(0, light.z);
  const depthWeight = 0.55 + 0.45 * clamp(depth / 255, 0, 1);
  return clamp(1 + 0.68 * light.strength * depthWeight * (diffuse - flat), 0.68, 1.32);
}

function pixels(image: HTMLImageElement, width: number, height: number): ImageData {
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  if (!context) throw new Error('Canvas2D unavailable');
  context.imageSmoothingEnabled = true;
  context.drawImage(image, 0, 0, width, height);
  return context.getImageData(0, 0, width, height);
}

/** Optional material: bad dimensions, decode errors or inaccessible pixels leave the base sprite intact. */
export function prepareWorldRelief(source: HTMLImageElement, depth: HTMLImageElement, normal: HTMLImageElement): PreparedWorldRelief | null {
  const width = source.naturalWidth, height = source.naturalHeight;
  const dw = depth.naturalWidth, dh = depth.naturalHeight;
  if (!width || !height || !dw || !dh || dw !== normal.naturalWidth || dh !== normal.naturalHeight ||
      width % dw !== 0 || height % dh !== 0 || width / dw !== height / dh || width * height > 1024 * 1024) return null;
  try {
    return { source, color: pixels(source, width, height), depth: pixels(depth, width, height).data,
      normal: pixels(normal, width, height).data, frames: new Map(), disabled: false };
  } catch {
    return null;
  }
}

export function relitSprite(material: PreparedWorldRelief, input: ReliefLight): HTMLImageElement | HTMLCanvasElement {
  if (material.disabled) return material.source;
  const light = quantizeReliefLight(input);
  if (!light.strength) return material.source;
  const key = [light.x, light.y, light.z, light.strength].join(',');
  const cached = material.frames.get(key);
  if (cached) {
    material.frames.delete(key); material.frames.set(key, cached);
    return cached;
  }
  try {
    const { width, height, data } = material.color;
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas2D unavailable');
    const frame = context.createImageData(width, height);
    frame.data.set(data);
    for (let i = 0; i < data.length; i += 4) {
      if (!data[i + 3]) continue;
      const gain = reliefGain(material.normal[i], material.normal[i + 1], material.normal[i + 2], material.depth[i], light);
      frame.data[i] = data[i] * gain * (1 + 0.06 * light.strength);
      frame.data[i + 1] = data[i + 1] * gain;
      frame.data[i + 2] = data[i + 2] * gain * (1 - 0.06 * light.strength);
    }
    context.putImageData(frame, 0, 0);
    if (material.frames.size >= MAX_FRAMES) {
      const oldest = material.frames.keys().next().value;
      if (oldest !== undefined) material.frames.delete(oldest);
    }
    material.frames.set(key, canvas);
    return canvas;
  } catch {
    material.disabled = true;
    material.frames.clear();
    return material.source;
  }
}
