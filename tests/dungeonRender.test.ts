import { expect, it } from 'vitest';
import { blendPeriodicTextureEdges } from '../services/dungeonRender';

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
