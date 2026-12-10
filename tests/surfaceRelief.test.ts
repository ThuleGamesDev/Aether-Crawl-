import { describe,expect,it } from 'vitest';
import { readFileSync } from 'node:fs';
import { inflateSync } from 'node:zlib';
import { dungeonSurfacePaths,getWorldMaterial } from '../data/worldMaterials';
import { drawRaycastWalls } from '../services/raycastWalls';
import { TileType } from '../types';
import { SURFACE_MAP_SIZE,planeLightAt,wallLightAt,prepareSurfaceRelief,surfaceCoefficients,surfaceDelta } from '../services/surfaceRelief';

describe('dungeon surface materials',()=>{
  it('ships eight correctly typed square maps for the actual four registered surfaces',()=>{
    expect(dungeonSurfacePaths).toHaveLength(4);
    for(const path of dungeonSurfacePaths){
      const material=getWorldMaterial(path)!;
      for(const [map,type] of [[material.depth,0],[material.normal,2]] as const){
        const bytes=readFileSync(new URL('../public'+map,import.meta.url));
        expect(bytes.subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
        expect(bytes.readUInt32BE(16)).toBe(SURFACE_MAP_SIZE);
        expect(bytes.readUInt32BE(20)).toBe(SURFACE_MAP_SIZE);
        expect(bytes[24]).toBe(8);expect(bytes[25]).toBe(type);
      }
    }
  });
  it('matches opposing heightmap borders for all four repeating surfaces',()=>{
    for(const path of dungeonSurfacePaths){
      const png=readFileSync(new URL('../public'+getWorldMaterial(path)!.depth,import.meta.url));
      const chunks:Buffer[]=[];
      for(let pos=8;pos+12<=png.length;){
        const length=png.readUInt32BE(pos),tag=png.toString('ascii',pos+4,pos+8);
        if(tag==='IDAT')chunks.push(png.subarray(pos+8,pos+8+length));
        pos+=length+12;
      }
      const raw=inflateSync(Buffer.concat(chunks)),size=SURFACE_MAP_SIZE,stride=size+1;
      expect(raw.length).toBe(stride*size);
      for(let i=0;i<size;i++){
        expect(raw[i*stride]).toBe(0);
        // The baker emits unfiltered scanlines.
        expect(Math.abs(raw[i*stride+1]-raw[i*stride+size])).toBeLessThanOrEqual(1);
        expect(Math.abs(raw[1+i]-raw[(size-1)*stride+1+i])).toBeLessThanOrEqual(1);
      }
    }
  });
  it('keeps raycast depth unchanged while drawing cached relief masks',()=>{
    const texture={width:64,height:64} as HTMLImageElement;
    const mask={width:SURFACE_MAP_SIZE,height:SURFACE_MAP_SIZE} as HTMLCanvasElement;
    const materials=new Map([[texture,{size:SURFACE_MAP_SIZE,coefficients:new Float32Array(0),wallMasks:[mask,mask,mask] as const}]]);
    const map=[[TileType.WALL,TileType.WALL,TileType.WALL],[TileType.WALL,TileType.EMPTY,TileType.WALL],[TileType.WALL,TileType.WALL,TileType.WALL]];
    let maskDraws=0;
    const context={drawImage(image:CanvasImageSource){if(image===mask)maskDraws++;},save(){},restore(){},fillRect(){}} as unknown as CanvasRenderingContext2D;
    const args={context,width:32,height:24,map,positionX:1.5,positionY:1.5,directionX:1,directionY:0,planeX:0,planeY:0.6,
      wallImage:texture,doorImage:texture,exitImage:texture,warmLights:[{x:1.5,y:1.5,radius:3,intensity:0.5}]};
    const plain=drawRaycastWalls(args);
    expect(maskDraws).toBe(0);
    const shaded=drawRaycastWalls({...args,surfaceMaterials:materials});
    expect(maskDraws).toBeGreaterThan(0);
    expect(shaded).toEqual(plain);
  });
  it('keeps a flat normal unchanged for every light direction',()=>{
    const c=surfaceCoefficients(new Uint8ClampedArray([255,255,255,255]),new Uint8ClampedArray([128,128,255,255]));
    expect(surfaceDelta(c,0,1,1,1)).toBe(0);
  });
  it('reacts to surface directions and bounds the result',()=>{
    const d=new Uint8ClampedArray([255,255,255,255,255,255,255,255]);
    const n=new Uint8ClampedArray([218,128,218,255,38,128,218,255]);
    const c=surfaceCoefficients(d,n);
    expect(surfaceDelta(c,0,0.8,0,0.6)).toBeGreaterThan(0);
    expect(surfaceDelta(c,3,0.8,0,0.6)).toBeLessThan(0);
    expect(surfaceDelta(c,0,100,0,0)).toBe(0.36);
  });
  it('uses the depth map as a bounded weight, not a displacement',()=>{
    const d=new Uint8ClampedArray([255,255,255,255,0,0,0,255]);
    const n=new Uint8ClampedArray([218,128,218,255,218,128,218,255]);
    const c=surfaceCoefficients(d,n);
    expect(surfaceDelta(c,0,1,0,0)).toBeGreaterThan(surfaceDelta(c,3,1,0,0));
  });
  it('projects floor and ceiling lights in stable world UV coordinates',()=>{
    const lights=[{x:1,y:2,radius:4,intensity:0.5}];
    const f=planeLightAt(0,0,false,lights),c=planeLightAt(0,0,true,lights);
    expect(f.x).toBeGreaterThan(0);expect(f.y).toBeLessThan(0);
    expect(f.z).toBeGreaterThan(c.z);expect(c.z).toBeGreaterThan(0);
    expect(planeLightAt(20,20,false,lights)).toEqual({x:0,y:0,z:0});
  });
  it('mirrors tangent-space direction and rejects light behind a wall face',()=>{
    const lights=[{x:-1,y:1,radius:4,intensity:0.5}];
    const a=wallLightAt(0,0,0,1,1,false,lights);
    const b=wallLightAt(0,0,0,1,1,true,lights);
    expect(a.tangent).toBeGreaterThan(0);expect(b.tangent).toBe(-a.tangent);
    expect(a.strength).toBeGreaterThan(0);
    expect(wallLightAt(0,0,0,-1,1,false,lights).strength).toBe(0);
  });
  it('returns no material for missing or incompatible companions',()=>{
    const img=(w:number,h:number)=>({naturalWidth:w,naturalHeight:h} as HTMLImageElement);
    expect(prepareSurfaceRelief(img(1254,1254),img(256,256),img(128,256),true)).toBeNull();
    expect(prepareSurfaceRelief(img(1254,1254),img(0,0),img(256,256),false)).toBeNull();
    expect(prepareSurfaceRelief(img(1254,1000),img(256,256),img(256,256),true)).toBeNull();
  });
});
