#!/usr/bin/env node
// Shape-authored surface heightfields. Trace the stone joints, cracks and coffers in UV space; never use albedo luminance as height.
import { mkdirSync, writeFileSync } from 'node:fs';
function clamp(x,a=0,b=1){return Math.max(a,Math.min(b,x));}

function smooth(a,b,x){const t=clamp((x-a)/(b-a));return t*t*(3-2*t);}

function segDist(x,y,a,b){const dx=b[0]-a[0],dy=b[1]-a[1];const t=clamp(((x-a[0])*dx+(y-a[1])*dy)/(dx*dx+dy*dy));return Math.hypot(x-a[0]-t*dx,y-a[1]-t*dy);}

function lineDist(x,y,lines){let d=Infinity;for(const line of lines)for(let i=1;i<line.length;i++)d=Math.min(d,segDist(x,y,line[i-1],line[i]));return d;}

function grooves(x,y,lines,width){return 1-smooth(0,width,lineDist(x,y,lines));}

function wear(x,y){return .027*Math.sin(x*6*Math.PI)*Math.cos(y*8*Math.PI)+.014*Math.cos((x*11+y*7)*2*Math.PI);}
const wallCracks = [[[0.296,0.012],[0.259,0.071],[0.22,0.093],[0.186,0.144],[0.19,0.166],[0.177,0.198],[0.142,0.214],[0.123,0.243]],[[0.858,0.505],[0.831,0.541],[0.792,0.573],[0.76,0.585],[0.731,0.611],[0.715,0.638],[0.674,0.66]],[[0.202,0.752],[0.162,0.805],[0.111,0.831],[0.091,0.869],[0.086,0.906],[0.068,0.94],[0.06,0.977]]];
const extraWallCracks = [[[0.441,0.318],[0.471,0.327],[0.495,0.328],[0.51,0.353],[0.535,0.364],[0.55,0.379]],[[0.91,0.384],[0.89,0.411],[0.883,0.435],[0.866,0.464]],[[0.553,0.933],[0.573,0.911],[0.603,0.899],[0.62,0.884]]];
const floorJoints = [[[0,0.282],[0.23,0.28],[0.39,0.283],[0.6,0.28],[0.8,0.283],[1,0.28]],[[0.166,0],[0.161,0.103],[0.158,0.204],[0.154,0.28]],[[0.636,0],[0.633,0.107],[0.629,0.222],[0.624,0.282]],[[0.635,0.051],[0.78,0.049],[0.95,0.052],[1,0.039]],[[0.243,0.283],[0.232,0.373],[0.226,0.46],[0.221,0.6]],[[0.765,0.284],[0.76,0.4],[0.765,0.555],[0.752,0.7]],[[0,0.61],[0.15,0.599],[0.31,0.605],[0.48,0.599],[0.65,0.599],[0.752,0.593]],[[0.041,0.609],[0.038,0.78],[0.03,0.899]],[[0.299,0.61],[0.3,0.72],[0.293,0.85],[0.29,0.897]],[[0.752,0.7],[0.85,0.704],[1,0.706]],[[0.732,0.704],[0.727,0.8],[0.735,0.899]],[[0,0.907],[0.24,0.899],[0.47,0.896],[0.64,0.901],[0.81,0.898],[1,0.899]],[[0.181,0.901],[0.186,0.953],[0.172,1]],[[0.636,0.899],[0.64,0.952],[0.64,1]]];
const floorCracks = [[[0.02,0.274],[0.052,0.215],[0.084,0.178],[0.101,0.145],[0.148,0.111]],[[0.17,0.145],[0.24,0.112],[0.29,0.071],[0.317,0.02],[0.325,0]],[[0.324,0.238],[0.379,0.218],[0.413,0.212],[0.467,0.154],[0.534,0.133],[0.59,0.102],[0.63,0.081]],[[0.735,0.277],[0.719,0.237],[0.682,0.209],[0.655,0.202]],[[0.231,0.452],[0.292,0.434],[0.339,0.405],[0.406,0.404],[0.465,0.372],[0.491,0.335]],[[0.482,0.599],[0.518,0.549],[0.57,0.528],[0.62,0.502],[0.674,0.467],[0.719,0.42]],[[0.794,0.665],[0.807,0.585],[0.839,0.51],[0.872,0.466],[0.936,0.437],[0.97,0.403]],[[0.048,0.795],[0.105,0.785],[0.128,0.73],[0.156,0.681],[0.189,0.651]],[[0.301,0.853],[0.365,0.824],[0.418,0.779],[0.472,0.722],[0.534,0.683]],[[0.542,0.876],[0.589,0.851],[0.626,0.817],[0.681,0.797],[0.726,0.759]],[[0.916,0.9],[0.926,0.864],[0.973,0.84],[1,0.826]]];
const meander = [[[0.36,0.61],[0.36,0.55],[0.41,0.55],[0.41,0.64],[0.29,0.64],[0.29,0.48],[0.48,0.48],[0.48,0.65],[0.72,0.65],[0.72,0.48],[0.53,0.48],[0.53,0.59],[0.66,0.59],[0.66,0.54],[0.6,0.54]]];
function wallHeight(x,y,variant){
 const row=Math.min(3,Math.floor(y*4)),v=y*4-row;
 const dy=Math.min(v,1-v)/4;
 const dx=row%2===0?Math.abs(x-.5):Math.min(Math.abs(x-.273),Math.abs(x-.826));
 const mortar=Math.min(dy,dx);
 const bevel=smooth(.003,.025,mortar);
 const corner=smooth(.007,.032,Math.hypot(dx,dy));
 const crown=.035*Math.sin(v*Math.PI);
 let h=.20+(.51+crown+wear(x,y))*bevel*corner;
 h-=.13*grooves(x,y,wallCracks,.006);
 if(variant===1)h-=.10*grooves(x,y,extraWallCracks,.004);
 return clamp(h);
}

function floorHeight(x,y){
 const d=lineDist(x,y,floorJoints);
 const bevel=smooth(.003,.021,d);
 return clamp(.24+(.47+wear(x,y))*bevel-.105*grooves(x,y,floorCracks,.005));
}

function ceilingHeight(x,y){
 const u=(x*3)%1,v=(y*3+.925)%1;
 const sx=Math.abs(u-.5),sy=Math.abs(v-.5);
 const d=Math.max((sx-.265)/.105,(sy-.275)/.11);
 const frame=smooth(0,1,d);
 let h=.20+.58*frame;
 // Raised squared double spiral and a shallow carved ribbon on the beams.
 if(frame<.04)h+=.16*grooves(u,v,meander,.027);
 if(sx>.37&&sy<.37){
   const wave=Math.abs(sx-(.458+.033*Math.sin(v*12*Math.PI)));
   h-=.07*(1-smooth(.008,.025,wave));
 }
 if(sy>.38&&sx<.37){
   const wave=Math.abs(sy-(.452+.033*Math.sin(u*12*Math.PI)));
   h-=.07*(1-smooth(.008,.025,wave));
 }
 return clamp(h+.012*Math.sin(6*Math.PI*x)*Math.cos(6*Math.PI*y));
}

function makeSurfaceMaps(name,size){
 const f=name==="minoan_wall_a"?(x,y)=>wallHeight(x,y,0):name==="minoan_wall_b"?(x,y)=>wallHeight(x,y,1):name==="minoan_floor"?floorHeight:ceilingHeight;
 const h=new Float64Array(size*size);
 for(let y=0;y<size;y++)for(let x=0;x<size;x++)h[y*size+x]=f((x+.5)/size,(y+.5)/size);
 // Match the existing periodic color treatment. The outer pixel pair is exactly equal.
 const band=8;
 for(let d=0;d<band;d++){
   const k=.5*(1-smooth(0,band,d));
   for(let y=0;y<size;y++){const a=y*size+d,b=y*size+size-1-d,delta=(h[b]-h[a])*k;h[a]+=delta;h[b]-=delta;}
 }
 for(let d=0;d<band;d++){
   const k=.5*(1-smooth(0,band,d));
   for(let x=0;x<size;x++){const a=d*size+x,b=(size-1-d)*size+x,delta=(h[b]-h[a])*k;h[a]+=delta;h[b]-=delta;}
 }
 const depth=new Uint8Array(size*size),normal=new Uint8Array(size*size*3);
 const at=(x,y)=>h[((y+size)%size)*size+(x+size)%size];
 const strength=name.startsWith("minoan_wall")?.028:name==="minoan_floor"?.020:.022;
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
   const i=y*size+x;
   depth[i]=Math.round(h[i]*255);
   const nx=-(at(x+1,y)-at(x-1,y))*size*strength,ny=(at(x,y+1)-at(x,y-1))*size*strength;
   const len=Math.hypot(nx,ny,1);
   normal[i*3]=Math.round((nx/len*.5+.5)*255);normal[i*3+1]=Math.round((ny/len*.5+.5)*255);normal[i*3+2]=Math.round((1/len*.5+.5)*255);
 }
 return {depth,normal};
}

function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;}

function be32(n){return Uint8Array.of(n>>>24,n>>>16,n>>>8,n);}

function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}

function pngChunk(type,data){const key=Uint8Array.from(type.split("").map(c=>c.charCodeAt(0)));return concat([be32(data.length),key,data,be32(crc32(concat([key,data])))]);}

function zlibStore(bytes){const blocks=[Uint8Array.of(0x78,0x01)];let a=1,b=0;for(let o=0;o<bytes.length;o+=65535){const len=Math.min(65535,bytes.length-o),inv=65535-len;blocks.push(Uint8Array.of(o+len===bytes.length?1:0,len&255,len>>>8,inv&255,inv>>>8),bytes.subarray(o,o+len));}for(const v of bytes){a=(a+v)%65521;b=(b+a)%65521;}blocks.push(be32((b<<16)|a));return concat(blocks);}

function encodePng(size,pixels,channels){const stride=size*channels,scan=new Uint8Array((stride+1)*size);for(let y=0;y<size;y++)scan.set(pixels.subarray(y*stride,(y+1)*stride),y*(stride+1)+1);return concat([Uint8Array.of(137,80,78,71,13,10,26,10),pngChunk("IHDR",concat([be32(size),be32(size),Uint8Array.of(8,channels===1?0:2,0,0,0)])),pngChunk("IDAT",zlibStore(scan)),pngChunk("IEND",new Uint8Array())]);}
const names = ["minoan_wall_a","minoan_wall_b","minoan_floor","minoan_ceiling"], size = 256;
const dir = new URL('../public/assets/maze/materials/', import.meta.url);
mkdirSync(dir, {recursive:true});
for(const name of names){const maps=makeSurfaceMaps(name,size);for(const [kind,channels] of [['depth',1],['normal',3]])writeFileSync(new URL(name+'.'+kind+'.png',dir),encodePng(size,maps[kind],channels));}
