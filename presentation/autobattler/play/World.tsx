import React, { useEffect, useRef, useState } from 'react';
import { drawRaycastWalls } from '../../../services/raycastWalls';
import { drawPerspectivePlanes, drawDungeonAtmosphere } from '../../../services/dungeonRender';
import { directions, encounters, map } from '../../../autobattler/run/play01';
import type { Cell } from '../../../autobattler/inventory';

export const asset = (path: string) => import.meta.env.BASE_URL + path.replace(/^\//, '');
const paths = [
  ...['wall','floor','ceiling'].map(part => 'assets/maze/tiles/palace_foundations_' + part + '.png'),
  ...encounters.map(e => 'assets/maze/enemies/' + e.sprite + '.png'),
];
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
    const [wall,floor,ceiling] = images;
    const {width,height} = ctx.canvas;
    const x = position.x + 0.5, y = position.y + 0.5;
    const [dx,dy] = directions[facing];
    ctx.imageSmoothingEnabled = false;
    drawPerspectivePlanes(ctx,width,height,ceiling,floor,{x,y,angle:Math.atan2(dy,dx)});
    const depth = drawRaycastWalls({context:ctx,width,height,map,positionX:x,positionY:y,directionX:dx,directionY:dy,
      planeX:-dy*0.6,planeY:dx*0.6,wallImage:wall,doorImage:wall,exitImage:wall});
    const enemy = encounters[encounter];
    if (enemy) {
      const ex = enemy.x - position.x, ey = enemy.y - position.y;
      const z = ex*dx + ey*dy;
      if (z > 0) {
        const size = height*0.90/z;
        const left = width*0.5*(1+(-ex*dy+ey*dx)/(0.6*z))-size/2;
        const img = images[3+encounter];
        for (let i=Math.max(0,Math.ceil(left)); i<Math.min(width,left+size); i++) {
          if (z < depth[i]) ctx.drawImage(img,Math.floor((i-left)/size*img.width),0,1,img.height,i,height/2+height/(2*z)-size,1,size);
        }
      }
    }
    drawDungeonAtmosphere(ctx,width,height,0);
  },[images,position,facing,encounter]);
  return <><canvas aria-label="First-person labyrinth" ref={canvas} width={560} height={360}/>{failed && <p role="alert">Dungeon artwork failed to load.</p>}</>;
}
