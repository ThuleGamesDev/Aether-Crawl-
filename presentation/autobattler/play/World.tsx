import React, { useEffect, useRef, useState } from 'react';
import { biomeVisuals, getEnemyVisualPath } from '../../../data/assetRegistry';
import { drawRaycastWalls } from '../../../services/raycastWalls';
import { drawPerspectivePlanes, drawDungeonAtmosphere } from '../../../services/dungeonRender';
import { directions, encounters, map } from '../../../autobattler/run/play01';
import type { Cell } from '../../../autobattler/inventory';

export const asset = (path: string) => {
  const base = import.meta.env.BASE_URL;
  const basePrefix = base.replace(/\/+$/, '');
  if (basePrefix && path.startsWith(basePrefix + '/')) return path;
  return base + path.replace(/^\/+/, '');
};
const palace = biomeVisuals.dungeon;
const enemyPaths = encounters.map(e => {
  const path = getEnemyVisualPath(e.sprite);
  if (!path) throw new Error('Missing registered enemy artwork: ' + e.sprite);
  return path;
});
const paths = [
  ...palace.wallVariants,
  palace.floor,
  palace.ceiling,
  palace.door,
  palace.exit,
  ...enemyPaths,
].map(asset);
export function World({position, facing, encounter}: {position: Cell; facing: number; encounter: number}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [images,setImages] = useState<HTMLImageElement[]>([]);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all(paths.map(async path => {
      const img = new Image(); img.src = asset(path); await img.decode(); return img;
    })).then(loaded => { if (live) setImages(loaded); }, () => { if (live) setFailed(true); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !images.length) return;
    const wallImages = images.slice(0, palace.wallVariants.length);
    const [floor,ceiling,door,exit] = images.slice(palace.wallVariants.length);
    const enemyImageStart = palace.wallVariants.length + 4;
    const {width,height} = ctx.canvas;
    const x = position.x + 0.5, y = position.y + 0.5;
    const [dx,dy] = directions[facing];
    ctx.imageSmoothingEnabled = false;
    drawPerspectivePlanes(ctx,width,height,ceiling,floor,{x,y,angle:Math.atan2(dy,dx)});
    const depth = drawRaycastWalls({context:ctx,width,height,map,positionX:x,positionY:y,directionX:dx,directionY:dy,
      planeX:-dy*0.6,planeY:dx*0.6,wallImage:wallImages[0],wallImages,doorImage:door,exitImage:exit});
    const enemy = encounters[encounter];
    if (enemy) {
      const ex = enemy.x - position.x, ey = enemy.y - position.y;
      const z = ex*dx + ey*dy;
      if (z > 0) {
        const size = height*0.90/z;
        const left = width*0.5*(1+(-ex*dy+ey*dx)/(0.6*z))-size/2;
        const img = images[enemyImageStart+encounter];
        for (let i=Math.max(0,Math.ceil(left)); i<Math.min(width,left+size); i++) {
          if (z < depth[i]) ctx.drawImage(img,Math.floor((i-left)/size*img.width),0,1,img.height,i,height/2+height/(2*z)-size,1,size);
        }
      }
    }
    drawDungeonAtmosphere(ctx,width,height,0);
  },[images,position,facing,encounter]);
  return <><canvas aria-label="First-person labyrinth" ref={canvas} width={560} height={360}/>{failed && <p role="alert">Dungeon artwork failed to load.</p>}</>;
}
