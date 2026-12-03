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

type Camera = { x: number; y: number; angle: number };
const MOVE_MS = 190;
const ease = (progress: number) => progress * progress * (3 - 2 * progress);

export function World({position, facing, encounter}: {position: Cell; facing: number; encounter: number}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const camera = useRef<Camera>({x: position.x + 0.5, y: position.y + 0.5, angle: 0});
  const initialized = useRef(false);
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
    const [dx,dy] = directions[facing];
    const target: Camera = {x:position.x + 0.5, y:position.y + 0.5, angle:Math.atan2(dy,dx)};
    const draw = (view: Camera) => {
      ctx.imageSmoothingEnabled = false;
      drawPerspectivePlanes(ctx,width,height,ceiling,floor,{x:view.x,y:view.y,angle:view.angle});
      const lookX = Math.cos(view.angle), lookY = Math.sin(view.angle);
      const depth = drawRaycastWalls({context:ctx,width,height,map,positionX:view.x,positionY:view.y,directionX:lookX,directionY:lookY,
        planeX:-lookY*0.6,planeY:lookX*0.6,wallImage:wallImages[0],wallImages,doorImage:door,exitImage:exit});
      const enemy = encounters[encounter];
      if (enemy) {
        const ex = enemy.x + 0.5 - view.x, ey = enemy.y + 0.5 - view.y;
        const z = ex*lookX + ey*lookY;
        if (z > 0) {
          const size = height*0.90/z;
          const left = width*0.5*(1+(-ex*lookY+ey*lookX)/(0.6*z))-size/2;
          const img = images[enemyImageStart+encounter];
          for (let i=Math.max(0,Math.ceil(left)); i<Math.min(width,left+size); i++) {
            if (z < depth[i]) ctx.drawImage(img,Math.floor((i-left)/size*img.width),0,1,img.height,i,height/2+height/(2*z)-size,1,size);
          }
        }
      }
      drawDungeonAtmosphere(ctx,width,height,0);
    };
    const from = {...camera.current};
    const delta = Math.atan2(Math.sin(target.angle-from.angle),Math.cos(target.angle-from.angle));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (!initialized.current || reduced) {
      initialized.current = true;
      camera.current = target;
      draw(target);
      return;
    }
    const started = performance.now();
    let frame = 0;
    const animate = (now: number) => {
      const progress = Math.min(1,(now-started)/MOVE_MS);
      const mix = ease(progress);
      const view = {x:from.x+(target.x-from.x)*mix,y:from.y+(target.y-from.y)*mix,angle:from.angle+delta*mix};
      camera.current = view;
      draw(view);
      if (progress < 1) frame = requestAnimationFrame(animate);
      else camera.current = target;
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  },[images,position,facing,encounter]);
  return <><canvas aria-label="First-person labyrinth" ref={canvas} width={560} height={360}/>{failed && <p role="alert">Dungeon artwork failed to load.</p>}</>;
}
