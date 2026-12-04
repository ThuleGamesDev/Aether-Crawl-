import { describe, expect, it } from 'vitest';
import { blendPeriodicTextureEdges, planeRow } from '../services/dungeonRender';
import { drawRaycastWalls } from '../services/raycastWalls';
import { TileType } from '../types';

describe('perspective floor projection', () => {
  it('follows the world camera and keeps horizon samples finite', () => {
    const at = { x: 1.5, y: 1.5, angle: 0 };
    const row = planeRow(320, 200, 150, at);
    expect(row.distance).toBe(2); expect(row.x).toBe(3.5); expect(row.stepY).toBeGreaterThan(0);
    const moved = planeRow(320, 200, 150, { ...at, x: 2.5 });
    expect(moved.x - row.x).toBe(1);
    expect(Object.values(planeRow(320, 200, 100, at)).every(Number.isFinite)).toBe(true);
  });
  it('rotates floor sampling with the view rather than sliding a flat background', () => {
    const row = planeRow(320, 200, 150, { x: 1.5, y: 1.5, angle: Math.PI / 2 });
    expect(row.y).toBeCloseTo(3.5); expect(row.stepX).toBeLessThan(0);
  });
  it('resamples the same world surface when zooming both axes about the screen center', () => {
    const view = { x: 2.5, y: 1.5, angle: Math.PI / 3 };
    const width = 400, height = 200, scale = 0.86, col = 275;
    const zoomCol = width/2 + (col-width/2)*scale;
    for (const row of [50, 150]) {
      const zoomRow = height/2 + (row-height/2)*scale;
      const normal = planeRow(width,height,row,view);
      const wide = planeRow(width,height,zoomRow,view,0.6/scale,scale);
      expect(wide.distance).toBeCloseTo(normal.distance);
      expect(wide.x + zoomCol*wide.stepX).toBeCloseTo(normal.x + col*normal.stepX);
      expect(wide.y + zoomCol*wide.stepY).toBeCloseTo(normal.y + col*normal.stepY);
    }
  });
});

it('keeps the recessed gate occlusion depth while reducing its centered projected height', () => {
  const width = 320, height = 200, scale = 0.86;
  const texture = {width:64,height:64} as HTMLImageElement;
  const wall = TileType.WALL, empty = TileType.EMPTY;
  const map = [[wall,wall,wall,wall,wall],[wall,empty,empty,empty,wall],
    [wall,empty,TileType.LOCKED,empty,wall],[wall,empty,empty,empty,wall],[wall,wall,wall,wall,wall]];
  function draw(projectionScale?: number) {
    const columns: {y:number;height:number}[] = [];
    const context = {
      drawImage(_image: HTMLImageElement, _sx: number, _sy: number, _sw: number, _sh: number,
        x: number, y: number, _width: number, h: number) {
        if (x === width/2) columns.push({y,height:h});
      },
      fillRect() {},
    } as unknown as CanvasRenderingContext2D;
    const depth = drawRaycastWalls({context,width,height,map,positionX:2.5,positionY:1.5,
      directionX:0,directionY:1,planeX:-0.6/(projectionScale ?? 1),planeY:0,
      wallImage:texture,doorImage:texture,exitImage:texture,lockedGateInset:0.72,projectionScale})[width/2];
    expect(columns).toHaveLength(1);
    expect(columns[0].y + columns[0].height/2).toBe(height/2);
    return {depth,height:columns[0].height};
  }
  const normal = draw(), wide = draw(scale);
  expect(normal.depth).toBeCloseTo(1.22);
  expect(wide.depth).toBe(normal.depth);
  expect(normal.height).toBe(Math.floor(height/1.22));
  expect(wide.height).toBe(Math.floor(height*scale/1.22));
});

it('blends repeated floor and ceiling texture edges while preserving the center', () => {
  const size = 12;
  const source = new Uint8ClampedArray(size * size * 4);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const index = (y * size + x) * 4;
    source[index] = x < size / 2 ? 10 : 210;
    source[index + 1] = y < size / 2 ? 20 : 220;
    source[index + 2] = 80;
    source[index + 3] = 255;
  }
  const blended = blendPeriodicTextureEdges(source, size, 3);
  const pixel = (x: number, y: number) => Array.from(blended.slice((y * size + x) * 4, (y * size + x) * 4 + 4));
  expect(pixel(0, 5)).toEqual(pixel(size - 1, 5));
  expect(pixel(5, 0)).toEqual(pixel(5, size - 1));
  expect(pixel(5, 5)).toEqual(Array.from(source.slice((5 * size + 5) * 4, (5 * size + 5) * 4 + 4)));
  expect(Math.abs(pixel(0, 5)[0] - pixel(1, 5)[0])).toBeLessThan(70);
});
