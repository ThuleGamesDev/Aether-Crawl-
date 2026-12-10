#!/usr/bin/env node
// Offline, deterministic geometric relief bake. No runtime AI or external dependencies.
import { mkdirSync, writeFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { charonHeight, raiderHeight, sealedGateHeight } from './world-relief-shapes.mjs';
function amphoraHeight(x,y) {
  // Authored silhouette profile (UV coordinates), separate from painted color.
  const profile=[[.035,.13],[.052,.195],[.085,.206],[.115,.185],[.15,.151],[.23,.155],[.27,.179],[.32,.225],[.38,.272],[.45,.306],[.53,.309],[.61,.288],[.69,.251],[.77,.198],[.84,.151],[.885,.119],[.915,.135],[.94,.174],[.965,.167],[.983,.12]];
  let h=0;
  if(y>=profile[0][0]&&y<=profile[profile.length-1][0]){
    const i=profile.findIndex(p=>p[0]>=y);
    const a=profile[Math.max(0,i-1)], b=profile[i];
    const t=a===b?0:(y-a[0])/(b[0]-a[0]);
    const radius=a[1]+(b[1]-a[1])*t;
    const u=(x-.505)/radius;
    if(Math.abs(u)<=1){
      h=.20+radius*2.15*Math.sqrt(Math.max(0,1-u*u));
      // Rim, collar, foot and mouth are geometry; painted octopus is not.
      h+=.095*Math.exp(-((y-.095)**2)/.000095);
      h+=.055*Math.exp(-((y-.259)**2)/.00010);
      h+=.065*Math.exp(-((y-.949)**2)/.00009);
      const mouth=((x-.505)/.176)**2+((y-.066)/.025)**2;
      if(mouth<1)h-=.23*(1-mouth);
    }
  }
  const path=[[.349,.15],[.285,.12],[.222,.125],[.167,.17],[.145,.23],[.151,.30],[.18,.37],[.218,.46]];
  for(const mirror of [false,true]){
    const px=mirror?1-x:x;
    let d2=Infinity;
    for(let i=1;i<path.length;i++){
      const a=path[i-1],b=path[i],vx=b[0]-a[0],vy=b[1]-a[1];
      const t=Math.max(0,Math.min(1,((px-a[0])*vx+(y-a[1])*vy)/(vx*vx+vy*vy)));
      d2=Math.min(d2,(px-a[0]-t*vx)**2+(y-a[1]-t*vy)**2);
    }
    const r=.044;
    if(d2<r*r)h=Math.max(h,.24+.19*Math.sqrt(1-d2/(r*r)));
  }
  return Math.max(0,Math.min(1,h));
}

function makeMaps(width, height, shape, strength) {
  const values = new Float64Array(width * height);
  const depth = new Uint8Array(values.length);
  const normal = new Uint8Array(values.length * 3);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      values[i] = Math.max(0, Math.min(1, shape((x + .5) / width, (y + .5) / height)));
      depth[i] = Math.round(values[i] * 255);
    }
  }
  const at = (x, y) => values[Math.max(0, Math.min(height - 1, y)) * width + Math.max(0, Math.min(width - 1, x))];
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const h = values[i];
      const sample = (a, b) => at(a, b) || h;
      const nx = h ? -(sample(x + 1, y) - sample(x - 1, y)) * width * strength : 0;
      const ny = h ? (sample(x, y + 1) - sample(x, y - 1)) * height * strength : 0;
      const len = Math.hypot(nx, ny, 1);
      normal[i * 3] = Math.round((nx / len * .5 + .5) * 255);
      normal[i * 3 + 1] = Math.round((ny / len * .5 + .5) * 255);
      normal[i * 3 + 2] = Math.round((1 / len * .5 + .5) * 255);
    }
  }
  return { depth, normal };
}

function concat(parts){const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let o=0;for(const p of parts){out.set(p,o);o+=p.length;}return out;}

function be32(n){return Uint8Array.of(n>>>24,n>>>16,n>>>8,n);}

function crc32(bytes){let c=0xffffffff;for(const b of bytes){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}

function pngChunk(type,data){const key=Uint8Array.from(type.split("").map(c=>c.charCodeAt(0)));return concat([be32(data.length),key,data,be32(crc32(concat([key,data])))]);}

function zlibStore(bytes){
  const blocks=[Uint8Array.of(0x78,0x01)];let a=1,b=0;
  for(let o=0;o<bytes.length;o+=65535){const len=Math.min(65535,bytes.length-o),inv=65535-len;
    blocks.push(Uint8Array.of(o+len===bytes.length?1:0,len&255,len>>>8,inv&255,inv>>>8),bytes.subarray(o,o+len));}
  for(const v of bytes){a=(a+v)%65521;b=(b+a)%65521;}blocks.push(be32((b<<16)|a));return concat(blocks);
}

function encodePng(width, height, pixels, channels, compress) {
  const stride = width * channels;
  const scan = new Uint8Array((stride + 1) * height);
  for (let y = 0; y < height; y++) scan.set(pixels.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
  const header = concat([be32(width), be32(height), Uint8Array.of(8, channels === 1 ? 0 : 2, 0, 0, 0)]);
  return concat([
    Uint8Array.of(137, 80, 78, 71, 13, 10, 26, 10),
    pngChunk("IHDR", header), pngChunk("IDAT", compress(scan)), pngChunk("IEND", new Uint8Array()),
  ]);
}

const materials = [
  { name: 'amphora', width: 181, height: 181, shape: amphoraHeight, strength: .10 },
  { name: 'charon_front', width: 192, height: 288, shape: charonHeight, strength: .036 },
  { name: 'labyrinth_raider', width: 209, height: 209, shape: raiderHeight, strength: .038 },
  { name: 'sealed_gate', width: 256, height: 256, shape: sealedGateHeight, strength: .026 },
];
const dir = new URL('../public/assets/maze/materials/', import.meta.url);
mkdirSync(dir, { recursive: true });
for (const { name, width, height, shape, strength } of materials) {
  const { depth, normal } = makeMaps(width, height, shape, strength);
  const compress = name === 'amphora' ? zlibStore : deflateSync;
  writeFileSync(new URL(name + '.depth.png', dir), encodePng(width, height, depth, 1, compress));
  writeFileSync(new URL(name + '.normal.png', dir), encodePng(width, height, normal, 3, compress));
}
