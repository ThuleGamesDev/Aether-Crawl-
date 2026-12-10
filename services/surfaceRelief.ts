import type { WorldLight } from './worldRelief';

export const SURFACE_MAP_SIZE = 256;
export interface SurfaceRelief {
  readonly coefficients: Float32Array;
  readonly size: number;
  /** Three bounded masks for wall columns: left, front, right. */
  readonly wallMasks?: readonly [HTMLCanvasElement, HTMLCanvasElement, HTMLCanvasElement];
}
export interface PlaneRelief {
  readonly floor?: SurfaceRelief;
  readonly ceiling?: SurfaceRelief;
  readonly lights: readonly WorldLight[];
}
export interface SurfaceLightVector { x: number; y: number; z: number; }
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
const zero: SurfaceLightVector = {x:0,y:0,z:0};
const directions: readonly SurfaceLightVector[] = [
  {x:-0.8,y:0.48,z:0.36}, {x:0,y:0.6,z:0.8}, {x:0.8,y:0.48,z:0.36},
];

/** Precompute the depth-weighted difference from a flat tangent-space normal.
 * This relative lighting preserves painted albedo and avoids a second full ambient pass.
 */
export function surfaceCoefficients(depth: Uint8ClampedArray, normal: Uint8ClampedArray): Float32Array {
  if (depth.length !== normal.length || depth.length % 4) throw new Error('Surface map pixel layout mismatch');
  const out = new Float32Array(depth.length / 4 * 3);
  for (let i=0, j=0; i<depth.length; i+=4,j+=3) {
    const x=(normal[i]-128)/127, y=(normal[i+1]-128)/127, z=(normal[i+2]-128)/127;
    const len=Math.hypot(x,y,z);
    if (len < 1e-6) continue;
    const weight=0.55 + 0.45 * depth[i]/255;
    out[j]=x/len*weight;
    out[j+1]=y/len*weight;
    out[j+2]=(z/len-1)*weight;
  }
  return out;
}

export function surfaceDelta(coefficients: Float32Array, offset: number, x: number, y: number, z: number): number {
  return clamp(0.85*(coefficients[offset]*x+coefficients[offset+1]*y+coefficients[offset+2]*z),-0.36,0.36);
}

/** Analytic local light on world-aligned floor/ceiling UVs: texture +Y is world -Y.
 * Weighted directions can be interpolated across a short scanline span without normalization.
 */
export function planeLightAt(x:number,y:number,ceiling:boolean,lights:readonly WorldLight[]): SurfaceLightVector {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return zero;
  const result={x:0,y:0,z:0};
  const dz=ceiling?0.28:0.72;
  for (const light of lights) {
    if (!(light.radius>0)) continue;
    const dx=light.x-x,dy=light.y-y;
    const distance2=dx*dx+dy*dy;
    const falloff=Math.max(0,1-distance2/(light.radius*light.radius));
    if (!falloff) continue;
    const weight=clamp(light.intensity,0,1)*falloff*falloff*1.35/Math.sqrt(distance2+dz*dz);
    result.x+=dx*weight;result.y-=dy*weight;result.z+=dz*weight;
  }
  return result;
}

/** Project the nearest incident torch to the actual hit face, including mirrored wall UVs.
 * A light behind the face must not illuminate its relief.
 */
export function wallLightAt(x:number,y:number,side:number,stepX:number,stepY:number,flipped:boolean,
  lights:readonly WorldLight[]): {tangent:number;strength:number} {
  let tangent=0,strength=0;
  for (const light of lights) {
    if (!(light.radius>0)) continue;
    const dx=light.x-x,dy=light.y-y;
    const normal=side===0?-stepX*dx:-stepY*dy;
    if (normal<0) continue;
    const falloff=Math.max(0,1-(dx*dx+dy*dy)/(light.radius*light.radius));
    const s=clamp(light.intensity,0,1)*falloff*falloff;
    if (s<=strength) continue;
    const along=(side===0?dy:dx)*(flipped?-1:1);
    tangent=clamp(along/Math.max(0.25,Math.hypot(along,normal,0.35)),-1,1);
    strength=s;
  }
  return {tangent,strength};
}

function readMap(image:HTMLImageElement): Uint8ClampedArray {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=SURFACE_MAP_SIZE;
  const ctx=canvas.getContext('2d',{willReadFrequently:true});
  if (!ctx) throw new Error('Canvas2D unavailable');
  ctx.drawImage(image,0,0,SURFACE_MAP_SIZE,SURFACE_MAP_SIZE);
  return ctx.getImageData(0,0,SURFACE_MAP_SIZE,SURFACE_MAP_SIZE).data;
}

function wallMask(coefficients:Float32Array,direction:SurfaceLightVector): HTMLCanvasElement {
  const canvas=document.createElement('canvas');
  canvas.width=canvas.height=SURFACE_MAP_SIZE;
  const ctx=canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas2D unavailable');
  const image=ctx.createImageData(SURFACE_MAP_SIZE,SURFACE_MAP_SIZE);
  for(let i=0,j=0;i<image.data.length;i+=4,j+=3){
    const delta=surfaceDelta(coefficients,j,direction.x,direction.y,direction.z);
    // Warm highlights and neutral darkening, composited over the full-resolution albedo.
    image.data[i]=delta>0?255:12;
    image.data[i+1]=delta>0?201:9;
    image.data[i+2]=delta>0?131:7;
    image.data[i+3]=Math.round(Math.abs(delta)*255);
  }
  ctx.putImageData(image,0,0);
  return canvas;
}

/** Read the small companion textures once. Invalid optional maps never block the base renderer. */
export function prepareSurfaceRelief(source:HTMLImageElement,depth:HTMLImageElement,normal:HTMLImageElement,wall:boolean): SurfaceRelief|null {
  if (!source.naturalWidth || source.naturalWidth!==source.naturalHeight ||
      depth.naturalWidth!==SURFACE_MAP_SIZE || depth.naturalHeight!==SURFACE_MAP_SIZE ||
      normal.naturalWidth!==SURFACE_MAP_SIZE || normal.naturalHeight!==SURFACE_MAP_SIZE) return null;
  try {
    const coefficients=surfaceCoefficients(readMap(depth),readMap(normal));
    const wallMasks=wall ? [
      wallMask(coefficients,directions[0]),wallMask(coefficients,directions[1]),wallMask(coefficients,directions[2]),
    ] as const : undefined;
    return {coefficients,size:SURFACE_MAP_SIZE,wallMasks};
  } catch {
    return null;
  }
}

/** At most two cached mask columns, blended continuously with the local light direction.
 * No per-ray pixel reads, canvas allocations, or source-image downsampling.
 */
export function drawWallReliefColumn(ctx:CanvasRenderingContext2D,material:SurfaceRelief,textureU:number,
  x:number,y:number,width:number,height:number,tangent:number,strength:number): void {
  if (!material.wallMasks || !(strength>0) || !(height>0)) return;
  const side=Math.abs(tangent), base=clamp(strength*1.65,0,1);
  const sx=clamp(Math.floor(textureU*material.size),0,material.size-1);
  ctx.save();
  ctx.globalCompositeOperation='source-over';
  const center=base*(1-side);
  if(center>0.005){
    ctx.globalAlpha=center;
    ctx.drawImage(material.wallMasks[1],sx,0,1,material.size,x,y,width,height);
  }
  const lateral=base*side;
  if(lateral>0.005){
    ctx.globalAlpha=lateral;
    ctx.drawImage(material.wallMasks[tangent<0?0:2],sx,0,1,material.size,x,y,width,height);
  }
  ctx.restore();
}
