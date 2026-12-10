import type { PlayerTransform } from '../types';
import { planeLightAt, surfaceDelta, type PlaneRelief } from './surfaceRelief';

interface TexturePixels { pixels: Uint8ClampedArray; size: number }
interface PlaneSurface { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D; image: ImageData }
const textures = new WeakMap<HTMLImageElement, TexturePixels>();
const surfaces = new WeakMap<CanvasRenderingContext2D, PlaneSurface>();

/** Make the repeating UV edges meet gradually without changing the authored surface image. */
export function blendPeriodicTextureEdges(source: Uint8ClampedArray, size: number, band = 4): Uint8ClampedArray {
  if (size < 2 || source.length !== size * size * 4) return new Uint8ClampedArray(source);
  const pixels = new Uint8ClampedArray(source);
  const width = Math.max(1, Math.min(Math.floor(band), Math.floor(size / 2)));
  const blendPair = (first: number, second: number, weight: number) => {
    for (let channel = 0; channel < 4; channel++) {
      const left = pixels[first + channel], right = pixels[second + channel];
      pixels[first + channel] = left * (1 - weight) + right * weight;
      pixels[second + channel] = right * (1 - weight) + left * weight;
    }
  };
  for (let y = 0; y < size; y++) for (let distance = 0; distance < width; distance++) {
    const weight = (1 - distance / width) * 0.5;
    const row = y * size * 4;
    blendPair(row + distance * 4, row + (size - 1 - distance) * 4, weight);
  }
  for (let x = 0; x < size; x++) for (let distance = 0; distance < width; distance++) {
    const weight = (1 - distance / width) * 0.5;
    blendPair((distance * size + x) * 4, ((size - 1 - distance) * size + x) * 4, weight);
  }
  return pixels;
}

function texturePixels(image: HTMLImageElement): TexturePixels {
  const cached = textures.get(image); if (cached) return cached;
  const size = 256, canvas = document.createElement('canvas'); canvas.width = canvas.height = size;
  const context = canvas.getContext('2d', { willReadFrequently: true })!;
  context.drawImage(image, 0, 0, size, size);
  const texture = { pixels: blendPeriodicTextureEdges(context.getImageData(0, 0, size, size).data, size), size };
  textures.set(image, texture); return texture;
}

/** World-aligned horizontal floor/ceiling rays; never stretch a floor image over the screen. */
export function planeRow(width: number, height: number, row: number, transform: PlayerTransform, fov = 0.6, projectionScale = 1) {
  const distance = height * 0.5 * projectionScale / Math.max(1, Math.abs(row - height * 0.5));
  const dx = Math.cos(transform.angle), dy = Math.sin(transform.angle);
  const px = -dy * fov, py = dx * fov;
  return { distance, x: transform.x + distance * (dx - px), y: transform.y + distance * (dy - py), stepX: distance * 2 * px / width, stepY: distance * 2 * py / width };
}

export function drawPerspectivePlanes(context: CanvasRenderingContext2D, width: number, height: number,
  ceiling: HTMLImageElement, floor: HTMLImageElement, transform: PlayerTransform, fov = 0.6, projectionScale = 1, relief?: PlaneRelief): void {
  const scale = Math.min(0.5, 480 / width, 360 / height);
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(2, Math.round(height * scale));
  let surface = surfaces.get(context);
  if (!surface || surface.canvas.width !== w || surface.canvas.height !== h) {
    const canvas = document.createElement('canvas'); canvas.width = w; canvas.height = h;
    const ctx = canvas.getContext('2d')!;
    surface = { canvas, context: ctx, image: ctx.createImageData(w, h) }; surfaces.set(context, surface);
  }
  const ground = texturePixels(floor), roof = texturePixels(ceiling), pixels = surface.image.data;
  for (let row = 0; row < h; row++) {
    const ceilingRow = row < h / 2, texture = ceilingRow ? roof : ground;
    const ray = planeRow(w, h, row, transform, fov, projectionScale);
    const light = (ceilingRow ? 0.38 : 0.9) / (1 + ray.distance * 0.28);
    let x = ray.x, y = ray.y;
    const material=ceilingRow?relief?.ceiling:relief?.floor;
    // Keep the existing bounded raster size. Sample local light every eight pixels
    // and interpolate the weighted vectors; distant samples fade to zero.
    const useRelief=material && relief && relief.lights.length>0 && ray.distance<12 && material.size===texture.size;
    let lx=0,ly=0,lz=0,dlx=0,dly=0,dlz=0;
    for (let column = 0; column < w; column++) {
      if(useRelief && column%8===0){
        const span=Math.min(8,w-column);
        const a=planeLightAt(x,y,ceilingRow,relief.lights);
        const b=planeLightAt(x+ray.stepX*span,y+ray.stepY*span,ceilingRow,relief.lights);
        lx=a.x;ly=a.y;lz=a.z;
        dlx=(b.x-a.x)/span;dly=(b.y-a.y)/span;dlz=(b.z-a.z)/span;
      }
      const tx = Math.floor((x - Math.floor(x)) * texture.size), ty = Math.floor((y - Math.floor(y)) * texture.size);
      const source = (ty * texture.size + tx) * 4, target = (row * w + column) * 4;
      let shadedLight=light;
      if(useRelief){
        const delta=surfaceDelta(material.coefficients,(ty*texture.size+tx)*3,lx,ly,lz);
        // Existing distance/ambient lighting remains; the local contribution only
        // changes its intensity in a bounded, normal-dependent way.
        shadedLight=light*(1+delta);
        lx+=dlx;ly+=dly;lz+=dlz;
      }
      pixels[target] = texture.pixels[source] * shadedLight;
      pixels[target + 1] = texture.pixels[source + 1] * shadedLight * 0.94;
      pixels[target + 2] = texture.pixels[source + 2] * shadedLight * 0.84;
      pixels[target + 3] = 255;
      x += ray.stepX; y += ray.stepY;
    }
  }
  surface.context.putImageData(surface.image, 0, 0);
  context.drawImage(surface.canvas, 0, 0, width, height);
}

export function drawDungeonAtmosphere(context: CanvasRenderingContext2D, width: number, height: number, time: number): void {
  context.save();
  const glow = context.createRadialGradient(width * 0.2, height * 0.44, 0, width * 0.2, height * 0.44, Math.max(width, height) * 0.8);
  glow.addColorStop(0, `rgba(198,106,30,${0.12 + Math.sin(time / 370) * 0.012})`); glow.addColorStop(1, 'rgba(65,81,72,0.025)');
  context.fillStyle = glow; context.fillRect(0, 0, width, height);
  const vignette = context.createRadialGradient(width * 0.5, height * 0.48, Math.min(width, height) * 0.2, width * 0.5, height * 0.48, Math.max(width, height) * 0.68);
  vignette.addColorStop(0, 'rgba(0,0,0,0)'); vignette.addColorStop(1, 'rgba(0,6,6,0.7)');
  context.fillStyle = vignette; context.fillRect(0, 0, width, height); context.restore();
}
