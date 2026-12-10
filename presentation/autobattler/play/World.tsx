import React, { useEffect, useMemo, useRef, useState } from 'react';
import { getWorldMaterial } from '../../../data/worldMaterials';
import { prepareSurfaceRelief, type SurfaceRelief } from '../../../services/surfaceRelief';
import { lightAtSprite, prepareWorldRelief, relitSprite, type PreparedWorldRelief } from '../../../services/worldRelief';
import { biomeVisuals, getEnemyVisualPath, propVisuals } from '../../../data/assetRegistry';
import { drawRaycastWalls } from '../../../services/raycastWalls';
import { drawPerspectivePlanes, drawDungeonAtmosphere } from '../../../services/dungeonRender';
import { floorActors, floorEncounters, floorMap, directions, sealedForkCells, type FirstRoute } from '../../../autobattler/run/play04';
import type { Cell } from '../../../autobattler/inventory';
import { TileType } from '../../../types';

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
const flamePath = '/assets/maze/vfx/promethean_flame.png';
const charonPath = '/assets/maze/characters/charon/charon_front.png';
const surfacePaths = [...palace.wallVariants, palace.floor, palace.ceiling];
const spritePaths = [...enemyPaths, cachePath, charonPath];
const paths = [...surfacePaths, palace.door, palace.exit, ...spritePaths,
  palace.torch, flamePath];
const materialPaths = [...new Set([...surfacePaths, palace.door, ...spritePaths])];
const loadImage = async (path: string) => {
  const img = new Image();
  img.src = asset(path);
  await img.decode();
  return img;
};
const wallTorches = [
  {id:'torch-approach',x:2.88,y:5.13}, {id:'torch-north',x:4.48,y:3.11},
  {id:'torch-south',x:4.48,y:7.89}, {id:'torch-vault',x:10.45,y:5.11},
  {id:'torch-guardian',x:11.5,y:5.88},
];
// Slightly broader falloff for raised torch light reaching floor props.
const reliefLights = wallTorches.map(source=>({x:source.x,y:source.y,radius:3.2,intensity:0.95}));

type Camera = { x: number; y: number; angle: number };
type Actor = { id: string; x: number; y: number; kind: 'enemy' | 'charon' | 'cache' | 'torch'; sprite?: string; scale: number };
const MOVE_MS = 190;
const BASE_WIDTH = 560, BASE_HEIGHT = 360;
// Match the horizontal and vertical focal-length changes without moving the player.
const EXPEDITION_PROJECTION_SCALE = 0.86;
const ease = (progress: number) => progress * progress * (3 - 2 * progress);

export function World({position,facing,cleared,bypassed,collected,teleportToken,animatedActorId,hitEventId,chosenRoute}: {
  position: Cell; facing: number; cleared: readonly string[]; bypassed: readonly string[]; collected: readonly string[]; teleportToken: number; animatedActorId?: string; hitEventId?: string; chosenRoute?: FirstRoute;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [canvasWidth,setCanvasWidth] = useState(BASE_WIDTH);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const measure = () => {
      const {width,height} = element.getBoundingClientRect();
      const fillsViewport = getComputedStyle(element).getPropertyValue('--maze-full-view').trim() === '1';
      setCanvasWidth(fillsViewport && height > 0
        ? Math.max(360,Math.min(1080,Math.round(BASE_HEIGHT * width / height))) : BASE_WIDTH);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    window.addEventListener('resize',measure);
    return () => { observer.disconnect(); window.removeEventListener('resize',measure); };
  },[]);
  const camera = useRef<Camera>({x:position.x + 0.5,y:position.y + 0.5,angle:0});
  const initialized = useRef(false);
  const lastTeleportToken = useRef(teleportToken);
  const impact = useRef<{ actorId?: string; time: number }>({time:-Infinity});
  useEffect(() => {
    if (hitEventId) impact.current = {actorId:animatedActorId,time:performance.now()};
  },[animatedActorId,hitEventId]);
  const [images, setImages] = useState<ReadonlyMap<string, HTMLImageElement>>(new Map());
  const [failed, setFailed] = useState(false);
  const [maps, setMaps] = useState<ReadonlyMap<string, readonly [HTMLImageElement, HTMLImageElement]>>(new Map());
  useEffect(() => {
    let live = true;
    Promise.all(materialPaths.map(async path => {
      const definition = getWorldMaterial(path);
      if (!definition) return;
      try {
        const pair = await Promise.all([loadImage(definition.depth), loadImage(definition.normal)] as const);
        return [path, pair] as const;
      } catch {
        // A missing companion affects only its own material.
      }
    })).then(entries => {
      if (live) setMaps(new Map(entries.filter(entry => entry !== undefined)));
    });
    Promise.all(paths.map(async path => [path, await loadImage(path)] as const)).then(
      entries => { if (live) setImages(new Map(entries)); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, []);
  const surfaceMaterials = useMemo(() => {
    const prepared = new Map<HTMLImageElement, SurfaceRelief>();
    for (const [index, path] of surfacePaths.entries()) {
      const source = images.get(path);
      const pair = maps.get(path);
      if (!source || !pair) continue;
      const material = prepareSurfaceRelief(source, ...pair, index < palace.wallVariants.length);
      if (material) prepared.set(source, material);
    }
    return prepared;
  }, [images, maps]);
  const gateMaterial = useMemo(() => {
    const source = images.get(palace.door);
    const pair = maps.get(palace.door);
    return source && pair ? prepareSurfaceRelief(source, ...pair, true) : null;
  }, [images, maps]);
  const spriteMaterials = useMemo(() => {
    const prepared = new Map<HTMLImageElement, PreparedWorldRelief>();
    for (const path of spritePaths) {
      const source = images.get(path);
      const pair = maps.get(path);
      if (!source || !pair || prepared.has(source)) continue;
      const material = prepareWorldRelief(source, ...pair);
      if (material) prepared.set(source, material);
    }
    return prepared;
  }, [images, maps]);
  useEffect(() => {
    const ctx = canvas.current?.getContext('2d');
    if (!ctx || !images.size) return;
    const wallImages = palace.wallVariants.map(path => images.get(path)!);
    const [floor, ceiling, door, exit] = [palace.floor, palace.ceiling, palace.door, palace.exit].map(path => images.get(path)!);
    const enemyImages = new Map(floorEncounters.map((enemy, index) => [enemy.id, images.get(enemyPaths[index])!]));
    const cacheImage = images.get(cachePath)!;
    const charonImage = images.get(charonPath)!;
    const torchImage = images.get(palace.torch)!;
    const flameImage = images.get(flamePath)!;
    // This copy is only the renderer's wall grid; movement continues to use firstRouteStep.
    const visualMap: number[][] = floorMap.map(row=>[...row]);
    for (const cell of sealedForkCells(chosenRoute)) visualMap[cell.y][cell.x] = TileType.LOCKED;
    const {width,height} = ctx.canvas;
    const fov = 0.6 * width / BASE_WIDTH / EXPEDITION_PROJECTION_SCALE;
    const projectionHeight = height * EXPEDITION_PROJECTION_SCALE;
    const [dx,dy] = directions[facing];
    const target: Camera = {x:position.x + 0.5,y:position.y + 0.5,angle:Math.atan2(dy,dx)};
    const actors: Actor[] = [
      ...wallTorches.map(source=>({id:source.id,x:source.x-0.5,y:source.y-0.5,kind:'torch' as const,scale:0.31})),
      ...floorEncounters.filter(enemy => !cleared.includes(enemy.id) && !bypassed.includes(enemy.id)).map(enemy => ({
        id:enemy.id,x:enemy.x,y:enemy.y,kind:'enemy' as const,sprite:enemy.sprite,scale:enemy.route === 'guardian' ? 1.18 : 0.92,
      })),
      ...floorActors.filter(actor => actor.kind === 'charon' ||
        (actor.kind === 'cache' && 'requiresClear' in actor && cleared.includes(actor.requiresClear) && !collected.includes(actor.id)))
        .map(actor => ({id:actor.id,x:actor.x,y:actor.y,kind:actor.kind,scale:actor.kind === 'charon' ? 0.82 : 0.5})),
    ];
    let reliefDrawn = false;
    const drawActor = (view: Camera,actor: Actor,spriteDepth: Float32Array,wallDepth: Float32Array,now: number) => {
      const lookX = Math.cos(view.angle),lookY = Math.sin(view.angle);
      const ex = actor.x + 0.5 - view.x,ey = actor.y + 0.5 - view.y;
      const depth = ex * lookX + ey * lookY;
      if (depth <= 0.15) return;
      const tileHeight = projectionHeight / depth;
      const size = tileHeight * actor.scale;
      const left = width * 0.5 * (1 + (-ex * lookY + ey * lookX) / (fov * depth)) - size / 2;
      const baseImage = actor.kind === 'torch' ? torchImage : actor.kind === 'charon' ? charonImage : actor.kind === 'cache' ? cacheImage
        : enemyImages.get(actor.id);
      if (!baseImage) return;
      let image: HTMLImageElement | HTMLCanvasElement | undefined;
      const pulse = Number.isFinite(now) && actor.id === animatedActorId;
      const hitAge = now - impact.current.time;
      const recoil = pulse && actor.id === impact.current.actorId && hitAge >= 0 && hitAge < 220
        ? 0.075 * Math.sin(Math.PI * hitAge / 220) : 0;
      const breath = pulse ? 0.012 * Math.sin(2 * Math.PI * now / 2600) : 0;
      const spriteHeight = size * (1 + breath - recoil);
      const isTorch = actor.kind === 'torch';
      const flicker = Number.isFinite(now) ? Math.sin(now/103 + actor.x*3) : 0;
      const flameSize = size * (0.26 + flicker*0.045);
      const flameLeft = left + (size - flameSize)/2;
      const bottom = height / 2 + tileHeight / 2;
      const top = isTorch ? height/2 - spriteHeight*0.3 : bottom - spriteHeight;
      for (let x = Math.max(0,Math.ceil(left)); x < Math.min(width,left + size); x++) {
        if (depth >= wallDepth[x] || depth >= spriteDepth[x]) continue;
        if (!image) {
          const material = spriteMaterials.get(baseImage);
          image = material
            ? relitSprite(material, lightAtSprite(actor.x + 0.5, actor.y + 0.5, view.angle, reliefLights))
            : baseImage;
        }
        const sourceX = Math.max(0,Math.min(image.width - 1,Math.floor((x - left) / size * image.width)));
        ctx.drawImage(image,sourceX,0,1,image.height,x,top,1,spriteHeight);
        if (image !== baseImage) reliefDrawn = true;
        if (isTorch && x >= flameLeft && x < flameLeft + flameSize) {
          const flameX = Math.min(flameImage.width-1,Math.floor((x-flameLeft)/flameSize * flameImage.width));
          ctx.drawImage(flameImage,flameX,0,1,flameImage.height,x,top+spriteHeight*0.025-flicker*size*0.025,1,flameSize);
        }
        if (!isTorch) spriteDepth[x] = depth;
      }
    };
    const draw = (view: Camera,now = -Infinity) => {
      const tile = `${Math.floor(view.x)},${Math.floor(view.y)}`;
      if (ctx.canvas.dataset.cameraTile !== tile) ctx.canvas.dataset.cameraTile = tile;
      const pose = `${view.x.toFixed(4)},${view.y.toFixed(4)},${view.angle.toFixed(4)}`;
      if (ctx.canvas.dataset.cameraPose !== pose) ctx.canvas.dataset.cameraPose = pose;
      ctx.imageSmoothingEnabled = false;
      const lookX = Math.cos(view.angle),lookY = Math.sin(view.angle);
      const warmLights = wallTorches.filter(source => Math.hypot(source.x-view.x,source.y-view.y) < 4)
        .map(source=>({x:source.x,y:source.y,radius:1.75,
          intensity:0.40 + (Number.isFinite(now) ? 0.045*Math.sin(now/113+source.x*2) : 0)}));
      const surfaceLights=warmLights.map(light=>({...light,radius:2.55,intensity:light.intensity*1.2}));
      drawPerspectivePlanes(ctx,width,height,ceiling,floor,{x:view.x,y:view.y,angle:view.angle},fov,EXPEDITION_PROJECTION_SCALE,
        {floor:surfaceMaterials.get(floor),ceiling:surfaceMaterials.get(ceiling),lights:surfaceLights});
      const wallDepth = drawRaycastWalls({context:ctx,width,height,map:visualMap,positionX:view.x,positionY:view.y,directionX:lookX,directionY:lookY,
        planeX:-lookY * fov,planeY:lookX * fov,wallImage:wallImages[0],wallImages,doorImage:door,exitImage:exit,lockedGateInset:0.72,warmLights,surfaceMaterials,
        lockedGateRelief: gateMaterial ? {material: gateMaterial, lights: surfaceLights} : undefined, projectionScale:EXPEDITION_PROJECTION_SCALE});
      const spriteDepth = new Float32Array(width).fill(Infinity);
      const sorted = [...actors].sort((first,second) => {
        const distance = (actor: Actor) => Math.hypot(actor.x + 0.5 - view.x,actor.y + 0.5 - view.y);
        return distance(second) - distance(first);
      });
      reliefDrawn = false;
      for (const actor of sorted) drawActor(view,actor,spriteDepth,wallDepth,now);
      if (ctx.canvas.dataset.worldReliefActive !== String(reliefDrawn)) ctx.canvas.dataset.worldReliefActive = String(reliefDrawn);
      drawDungeonAtmosphere(ctx,width,height,0);
      const painted=String(surfaceMaterials.size);
      if(ctx.canvas.dataset.surfaceMaterialsPainted!==painted)ctx.canvas.dataset.surfaceMaterialsPainted=painted;
    };
    const motionPreference = window.matchMedia('(prefers-reduced-motion: reduce)');
    const from = {...camera.current};
    const delta = Math.atan2(Math.sin(target.angle - from.angle),Math.cos(target.angle - from.angle));
    const teleported = lastTeleportToken.current !== teleportToken;
    const snap = !initialized.current || motionPreference.matches || teleported;
    const active = actors.some(actor => actor.id === animatedActorId) ||
      wallTorches.some(source=>Math.hypot(source.x-target.x,source.y-target.y)<3.15);
    lastTeleportToken.current = teleportToken;
    initialized.current = true;
    const started = performance.now();
    let lastIdlePaint = started, frame = 0;
    const animate = (now: number) => {
      if (motionPreference.matches) {
        camera.current = target; draw(target); return;
      }
      const progress = snap ? 1 : Math.min(1,(now - started) / MOVE_MS);
      if (progress < 1) {
        const mix = ease(progress);
        camera.current = {x:from.x + (target.x - from.x)*mix,y:from.y + (target.y - from.y)*mix,angle:from.angle + delta*mix};
        draw(camera.current,now);
      } else {
        const moved = camera.current.x !== target.x || camera.current.y !== target.y || camera.current.angle !== target.angle;
        camera.current = target;
        if (moved || (active && now - lastIdlePaint >= 70 && ctx.canvas.getClientRects().length > 0)) {
          draw(target,active ? now : undefined); lastIdlePaint = now;
        }
      }
      if (progress < 1 || active) frame = requestAnimationFrame(animate);
    };
    if (snap) { camera.current = target; draw(target); }
    if (!snap || (active && !motionPreference.matches)) frame = requestAnimationFrame(animate);
    return () => cancelAnimationFrame(frame);
  },[images,spriteMaterials,gateMaterial,surfaceMaterials,position,facing,cleared,bypassed,collected,teleportToken,animatedActorId,chosenRoute,canvasWidth]);
  const cacheImage = images.get(cachePath);
  const hasCacheRelief = cacheImage && spriteMaterials.has(cacheImage);
  return <><canvas aria-label="First-person labyrinth" ref={canvas} data-surface-materials={surfaceMaterials.size} data-world-relief={hasCacheRelief ? "amphora" : undefined} data-sprite-materials={spriteMaterials.size} data-gate-material={Boolean(gateMaterial)} data-sealed-tiles={sealedForkCells(chosenRoute).map(cell=>`${cell.x},${cell.y}`).join(';')} width={canvasWidth} height={BASE_HEIGHT}/>{failed && <p role="alert">Dungeon artwork failed to load.</p>}</>;
}
