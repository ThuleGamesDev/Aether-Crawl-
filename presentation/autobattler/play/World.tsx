import React, { useEffect, useRef, useState } from 'react';
import { biomeVisuals, getEnemyVisualPath, propVisuals } from '../../../data/assetRegistry';
import { drawRaycastWalls } from '../../../services/raycastWalls';
import { drawPerspectivePlanes, drawDungeonAtmosphere } from '../../../services/dungeonRender';
import { floorActors, floorEncounters, floorMap, directions } from '../../../autobattler/run/play04';
import type { Cell } from '../../../autobattler/inventory';

export const asset = (path: string) => {
  const base = import.meta.env.BASE_URL;
  const basePrefix = base.replace(/\/+$/, '');
  if (basePrefix && path.startsWith(basePrefix + '/')) return path;
  return base + path.replace(/^\/+/, '');
};
const palace = biomeVisuals.dungeon;
const enemyPaths = floorEncounters.map(encounter => {
  const path = getEnemyVisualPath(encounter.sprite);
  if (!path) throw new Error('Missing registered enemy artwork: ' + encounter.sprite);
  return path;
});
const cachePath = propVisuals.amphora;
const paths = [...palace.wallVariants,palace.floor,palace.ceiling,palace.door,palace.exit,...enemyPaths,cachePath].map(asset);

type Camera = { x: number; y: number; angle: number };
type Actor = { id: string; x: number; y: number; kind: 'enemy' | 'charon' | 'cache'; sprite?: string; scale: number };
const MOVE_MS = 190;
const ease = (progress: number) => progress * progress * (3 - 2 * progress);

function makeCharonSprite(): HTMLCanvasElement {
  const image = document.createElement('canvas');
  image.width = 28; image.height = 40;
  const ctx = image.getContext('2d')!;
  const block = (x: number,y: number,w: number,h: number,color: string) => { ctx.fillStyle = color; ctx.fillRect(x,y,w,h); };
  // A small, local pixel silhouette: Charon's hood, bronze oar and ferry lantern.
  block(7,2,14,3,'#181a18'); block(4,5,20,4,'#222923'); block(6,8,16,9,'#343d36');
  block(9,9,10,6,'#bb9260'); block(8,10,2,3,'#e0ba76'); block(18,10,2,3,'#e0ba76');
  block(3,16,22,13,'#39463e'); block(1,18,5,9,'#252b27'); block(22,18,5,9,'#252b27');
  block(5,28,18,8,'#252d29'); block(2,36,10,3,'#171b19'); block(16,36,10,3,'#171b19');
  block(22,4,2,26,'#8b7049'); block(23,2,2,5,'#c2a36a'); block(20,19,4,5,'#d4b86c');
  return image;
}

export function World({position,facing,cleared,collected,teleportToken}: {
  position: Cell; facing: number; cleared: readonly string[]; collected: readonly string[]; teleportToken: number;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const camera = useRef<Camera>({x:position.x + 0.5,y:position.y + 0.5,angle:0});
  const initialized = useRef(false);
  const lastTeleportToken = useRef(teleportToken);
  const [images,setImages] = useState<HTMLImageElement[]>([]);
  const [failed,setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    Promise.all(paths.map(async path => {
      const img = new Image(); img.src = path; await img.decode(); return img;
    })).then(loaded => { if (live) setImages(loaded); },() => { if (live) setFailed(true); });
    return () => { live = false; };
  },[]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !images.length) return;
    const wallImages = images.slice(0,palace.wallVariants.length);
    const [floor,ceiling,door,exit] = images.slice(palace.wallVariants.length,palace.wallVariants.length + 4);
    const enemyStart = palace.wallVariants.length + 4;
    const enemyImages = images.slice(enemyStart,enemyStart + floorEncounters.length);
    const cacheImage = images[enemyStart + floorEncounters.length];
    const charonImage = makeCharonSprite();
    const {width,height} = ctx.canvas;
    const [dx,dy] = directions[facing];
    const target: Camera = {x:position.x + 0.5,y:position.y + 0.5,angle:Math.atan2(dy,dx)};
    const actors: Actor[] = [
      ...floorEncounters.filter(enemy => !cleared.includes(enemy.id)).map(enemy => ({
        id:enemy.id,x:enemy.x,y:enemy.y,kind:'enemy' as const,sprite:enemy.sprite,scale:enemy.route === 'guardian' ? 1.18 : 0.92,
      })),
      ...floorActors.filter(actor => actor.kind === 'charon' ||
        (actor.kind === 'cache' && 'requiresClear' in actor && cleared.includes(actor.requiresClear) && !collected.includes(actor.id)))
        .map(actor => ({id:actor.id,x:actor.x,y:actor.y,kind:actor.kind,scale:actor.kind === 'charon' ? 0.82 : 0.5})),
    ];
    const drawActor = (view: Camera,actor: Actor,spriteDepth: Float32Array,wallDepth: Float32Array) => {
      const lookX = Math.cos(view.angle),lookY = Math.sin(view.angle);
      const ex = actor.x + 0.5 - view.x,ey = actor.y + 0.5 - view.y;
      const depth = ex * lookX + ey * lookY;
      if (depth <= 0.15) return;
      const size = height * actor.scale / depth;
      const left = width * 0.5 * (1 + (-ex * lookY + ey * lookX) / (0.6 * depth)) - size / 2;
      const image = actor.kind === 'charon' ? charonImage : actor.kind === 'cache' ? cacheImage
        : enemyImages[floorEncounters.findIndex(enemy => enemy.id === actor.id)];
      if (!image) return;
      for (let x = Math.max(0,Math.ceil(left)); x < Math.min(width,left + size); x++) {
        if (depth >= wallDepth[x] || depth >= spriteDepth[x]) continue;
        const sourceX = Math.max(0,Math.min(image.width - 1,Math.floor((x - left) / size * image.width)));
        const bottom = height / 2 + height / (2 * depth);
        ctx.drawImage(image,sourceX,0,1,image.height,x,bottom - size,1,size);
        spriteDepth[x] = depth;
      }
    };
    const draw = (view: Camera) => {
      ctx.canvas.dataset.cameraTile = `${Math.floor(view.x)},${Math.floor(view.y)}`;
      ctx.imageSmoothingEnabled = false;
      drawPerspectivePlanes(ctx,width,height,ceiling,floor,{x:view.x,y:view.y,angle:view.angle});
      const lookX = Math.cos(view.angle),lookY = Math.sin(view.angle);
      const wallDepth = drawRaycastWalls({context:ctx,width,height,map:floorMap,positionX:view.x,positionY:view.y,directionX:lookX,directionY:lookY,
        planeX:-lookY * 0.6,planeY:lookX * 0.6,wallImage:wallImages[0],wallImages,doorImage:door,exitImage:exit});
      const spriteDepth = new Float32Array(width).fill(Infinity);
      const sorted = [...actors].sort((first,second) => {
        const distance = (actor: Actor) => Math.hypot(actor.x + 0.5 - view.x,actor.y + 0.5 - view.y);
        return distance(second) - distance(first);
      });
      for (const actor of sorted) drawActor(view,actor,spriteDepth,wallDepth);
      drawDungeonAtmosphere(ctx,width,height,0);
    };
    const from = {...camera.current};
    const delta = Math.atan2(Math.sin(target.angle - from.angle),Math.cos(target.angle - from.angle));
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const teleported = lastTeleportToken.current !== teleportToken;
    lastTeleportToken.current = teleportToken;
    if (!initialized.current || reduced || teleported) {
      initialized.current = true; camera.current = target; draw(target); return;
    }
    const started = performance.now();
    let frame = 0;
    const animate = (now: number) => {
      const progress = Math.min(1,(now - started) / MOVE_MS);
      const mix = ease(progress);
      const view = {x:from.x + (target.x - from.x) * mix,y:from.y + (target.y - from.y) * mix,angle:from.angle + delta * mix};
      camera.current = view; draw(view);
      if (progress < 1) frame = requestAnimationFrame(animate); else camera.current = target;
    };
    frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  },[images,position,facing,cleared,collected,teleportToken]);
  return <><canvas aria-label="First-person labyrinth" ref={canvas} width={560} height={360}/>{failed && <p role="alert">Dungeon artwork failed to load.</p>}</>;
}
