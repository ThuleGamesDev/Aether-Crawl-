import { TileType } from '../types';
import { VIEW_DISTANCE } from '../constants';

export function drawRaycastWalls(args: {
  context: CanvasRenderingContext2D;
  width: number;
  height: number;
  map: number[][];
  positionX: number;
  positionY: number;
  directionX: number;
  directionY: number;
  planeX: number;
  planeY: number;
  wallImage: HTMLImageElement;
  wallImages?: readonly HTMLImageElement[];
  doorImage: HTMLImageElement;
  exitImage: HTMLImageElement;
}): Float32Array {
  const { context, width, height, map, positionX, positionY, directionX, directionY, planeX, planeY, wallImage, doorImage, exitImage } = args;
  const wallImages = args.wallImages?.length ? args.wallImages : [wallImage];
  const zBuffer = new Float32Array(width).fill(Infinity);

  for (let screenX = 0; screenX < width; screenX += 2) {
    const cameraX = 2 * screenX / width - 1;
    const rayDirectionX = directionX + planeX * cameraX;
    const rayDirectionY = directionY + planeY * cameraX;
    let mapX = Math.floor(positionX);
    let mapY = Math.floor(positionY);
    const deltaX = Math.abs(1 / rayDirectionX);
    const deltaY = Math.abs(1 / rayDirectionY);
    let stepX: number;
    let stepY: number;
    let sideDistanceX: number;
    let sideDistanceY: number;

    if (rayDirectionX < 0) {
      stepX = -1;
      sideDistanceX = (positionX - mapX) * deltaX;
    } else {
      stepX = 1;
      sideDistanceX = (mapX + 1 - positionX) * deltaX;
    }
    if (rayDirectionY < 0) {
      stepY = -1;
      sideDistanceY = (positionY - mapY) * deltaY;
    } else {
      stepY = 1;
      sideDistanceY = (mapY + 1 - positionY) * deltaY;
    }

    let hit = false;
    let side = 0;
    let tileType = TileType.EMPTY;
    for (let distance = 0; distance < VIEW_DISTANCE * 2 && !hit; distance += 1) {
      if (sideDistanceX < sideDistanceY) {
        sideDistanceX += deltaX;
        mapX += stepX;
        side = 0;
      } else {
        sideDistanceY += deltaY;
        mapY += stepY;
        side = 1;
      }
      if (mapX < 0 || mapX >= (map[mapY]?.length ?? 0) || mapY < 0 || mapY >= map.length) {
        hit = true;
      } else if (map[mapY]?.[mapX] !== TileType.EMPTY) {
        hit = true;
        tileType = map[mapY][mapX];
      }
    }
    if (!hit) continue;

    const wallDistance = side === 0
      ? (mapX - positionX + (1 - stepX) / 2) / rayDirectionX
      : (mapY - positionY + (1 - stepY) / 2) / rayDirectionY;
    for (let offset = 0; offset < 2 && screenX + offset < width; offset += 1) zBuffer[screenX + offset] = wallDistance;

    const lineHeight = Math.floor(height / Math.max(0.05, wallDistance));
    const drawStart = -lineHeight / 2 + height / 2;
    const texture = (tileType === TileType.DOOR || tileType === TileType.LOCKED) ? doorImage
      : tileType === TileType.EXIT ? exitImage
        : wallImages[wallVariantIndex(mapX, mapY, side, wallImages.length)];
    const wallCoordinate = side === 0
      ? positionY + wallDistance * rayDirectionY
      : positionX + wallDistance * rayDirectionX;
    const wallFraction = wallCoordinate - Math.floor(wallCoordinate);
    let textureX = Math.floor(wallFraction * texture.width);
    const flipped = (side === 0 && rayDirectionX > 0) || (side === 1 && rayDirectionY < 0);
    if (flipped) textureX = texture.width - textureX - 1;

    context.drawImage(texture, textureX, 0, 1, texture.height, screenX, drawStart, 2, lineHeight);
    const seamBand = Math.min(6, Math.floor(texture.width / 8));
    const distanceToEdge = Math.min(textureX, texture.width - 1 - textureX);
    if (wallImages.length > 1 && distanceToEdge < seamBand &&
        tileType !== TileType.EMPTY && tileType !== TileType.DOOR && tileType !== TileType.LOCKED && tileType !== TileType.EXIT) {
      const atStart = wallFraction < 0.5;
      const neighbourX = side === 0 ? mapX : mapX + (atStart ? -1 : 1);
      const neighbourY = side === 0 ? mapY + (atStart ? -1 : 1) : mapY;
      const neighbourType = map[neighbourY]?.[neighbourX];
      if (neighbourType !== undefined && neighbourType !== TileType.EMPTY && neighbourType !== TileType.DOOR &&
          neighbourType !== TileType.LOCKED && neighbourType !== TileType.EXIT) {
        const neighbour = wallImages[wallVariantIndex(neighbourX, neighbourY, side, wallImages.length)];
        const neighbourEdgeX = Math.max(0, Math.min(neighbour.width - 1, neighbour.width - 1 - textureX));
        const blend = (1 - distanceToEdge / Math.max(1, seamBand)) * 0.5;
        context.save();
        context.globalAlpha = blend;
        context.drawImage(neighbour, neighbourEdgeX, 0, 1, neighbour.height, screenX, drawStart, 2, lineHeight);
        context.restore();
      }
    }
    const light = Math.max(0.12, (side === 1 ? 0.72 : 0.93) / (1 + wallDistance * 0.16));
    context.fillStyle = `rgba(0,7,6,${1 - light})`;
    context.fillRect(screenX, drawStart, 2, lineHeight);
  }

  return zBuffer;
}

/** Select a wall material from the hit cell and face so a given surface is stable as the camera moves. */
export function wallVariantIndex(mapX: number, mapY: number, side: number, variantCount: number): number {
  if (variantCount <= 1) return 0;
  return ((mapX * 31 + mapY * 17 + side * 13) >>> 0) % variantCount;
}
