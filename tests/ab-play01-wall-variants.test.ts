import { expect, it } from 'vitest';
import { wallVariantIndex } from '../services/raycastWalls';

it('assigns both AB-PLAY01 corridor wall variants stably by world cell and face', () => {
  const visibleFaces = [[2, 0, 1], [3, 0, 1], [4, 0, 1], [5, 1, 0], [5, 2, 0], [3, 2, 1], [2, 2, 1]] as const;
  const firstPass = visibleFaces.map(([x, y, side]) => wallVariantIndex(x, y, side, 2));
  const secondPass = visibleFaces.map(([x, y, side]) => wallVariantIndex(x, y, side, 2));

  expect(firstPass).toEqual(secondPass);
  expect(new Set(firstPass)).toEqual(new Set([0, 1]));
  expect(wallVariantIndex(2, 0, 1, 1)).toBe(0);
});
