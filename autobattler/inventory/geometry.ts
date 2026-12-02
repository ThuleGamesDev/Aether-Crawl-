import { failure, hasOnly, isInteger, isRecord, isRotation, success, type Cell, type Result } from './model';

export const keyOf = ({ x, y }: Cell) => x + ',' + y;
export const compareCells = (a: Cell, b: Cell) => a.y - b.y || a.x - b.x;
export const isCell = (value: unknown): value is Cell =>
  isRecord(value) && hasOnly(value, ['x', 'y']) && isInteger(value.x) && isInteger(value.y);
const cell = (x: number, y: number): Cell => ({ x: x || 0, y: y || 0 });

export function adjacentCells({ x, y }: Cell): Cell[] {
  return [cell(x + 1, y), cell(x - 1, y), cell(x, y + 1), cell(x, y - 1)].filter(isCell);
}

export function validateFootprint(input: unknown): Result<readonly Cell[]> {
  if (!Array.isArray(input) || input.length === 0) return failure('EMPTY_FOOTPRINT', 'Expected a nonempty cell array.');
  const cells: Cell[] = [];
  const remaining = new Set<string>();
  for (const value of input) {
    if (!isCell(value)) return failure('INVALID_COORDINATE', 'Each cell requires safe integer x and y.');
    const key = keyOf(value);
    if (remaining.has(key)) return failure('DUPLICATE_CELL', 'Repeated cell ' + key + '.');
    remaining.add(key);
    cells.push(cell(value.x, value.y));
  }
  const queue = [cells[0]];
  remaining.delete(keyOf(cells[0]));
  for (let i = 0; i < queue.length; i++) {
    for (const neighbor of adjacentCells(queue[i])) {
      if (remaining.delete(keyOf(neighbor))) queue.push(neighbor);
    }
  }
  if (remaining.size) return failure('DISCONNECTED_CELLS', 'Cells must be orthogonally connected.');
  return success(cells);
}

function transform(footprint: unknown, rotation: unknown, markers: unknown = []):
Result<{ footprint: Cell[]; markers: Cell[] }> {
  if (!isRotation(rotation)) return failure('INVALID_ROTATION', 'Rotation must be 0, 1, 2 or 3.');
  const shape = validateFootprint(footprint);
  if (!shape.ok) return shape;
  const turn = ({ x, y }: Cell) => {
    for (let n = 0; n < rotation; n++) [x, y] = [-y, x];
    return cell(x, y);
  };
  const rotated = shape.value.map(turn);
  let minX = rotated[0].x;
  let minY = rotated[0].y;
  for (const point of rotated) {
    minX = Math.min(minX, point.x);
    minY = Math.min(minY, point.y);
  }
  const shift = (point: Cell) => cell(point.x - minX, point.y - minY);
  if (!Array.isArray(markers)) return failure('INVALID_COORDINATE', 'Markers must be an array of cells.');
  const transformedMarkers: Cell[] = [];
  for (const marker of markers) {
    if (!isCell(marker)) return failure('INVALID_COORDINATE', 'Marker coordinates must be safe integers.');
    transformedMarkers.push(shift(turn(marker)));
  }
  const transformed = rotated.map(shift);
  if (!transformed.every(isCell) || !transformedMarkers.every(isCell)) {
    return failure('COORDINATE_OVERFLOW', 'Normalized coordinates exceed the safe integer range.');
  }
  return success({ footprint: transformed.sort(compareCells), markers: transformedMarkers.sort(compareCells) });
}

export function rotateFootprint(footprint: unknown, rotation: unknown): Result<readonly Cell[]> {
  const result = transform(footprint, rotation);
  return result.ok ? success(result.value.footprint) : result;
}

export const normalizeFootprint = (footprint: unknown) => rotateFootprint(footprint, 0);

export function transformMarkers(footprint: unknown, markers: unknown, rotation: unknown): Result<readonly Cell[]> {
  const result = transform(footprint, rotation, markers);
  return result.ok ? success(result.value.markers) : result;
}

export function translateCells(cells: readonly Cell[], anchor: unknown): Result<readonly Cell[]> {
  if (!isCell(anchor)) return failure('INVALID_COORDINATE', 'Anchor requires safe integer x and y.');
  const translated = cells.map(point => cell(point.x + anchor.x, point.y + anchor.y));
  return translated.every(isCell) ? success(translated) :
    failure('COORDINATE_OVERFLOW', 'Board coordinates exceed the safe integer range.');
}

export function occupiedCells(footprint: unknown, anchor: unknown, rotation: unknown): Result<readonly Cell[]> {
  const rotated = rotateFootprint(footprint, rotation);
  return rotated.ok ? translateCells(rotated.value, anchor) : rotated;
}
