/** FNV-1a over UTF-16 code units gives the same keyed stream in every JS runtime. */
function hashKey(seed: number, key: string): number {
  let hash = (0x811c9dc5 ^ seed) >>> 0;
  for (let index = 0; index < key.length; index++) {
    hash ^= key.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash || 0x6d2b79f5;
}

function xorshift32(value: number): number {
  let next = value >>> 0;
  next ^= next << 13;
  next ^= next >>> 17;
  next ^= next << 5;
  return next >>> 0;
}

/**
 * Addressable random draw: each item effect/accepted activation has its own key.
 * A/B array position and iteration order do not affect the draw. Rejection sampling
 * avoids modulo bias for inclusive ranges up to 2^32 values.
 */
export function keyedRandomInclusive(seed: number, key: string, minimum: number, maximum: number): number {
  const span = maximum - minimum + 1;
  const limit = Math.floor(0x1_0000_0000 / span) * span;
  let state = hashKey(seed, key);
  let value = xorshift32(state);
  while (value >= limit) {
    state = (state + 0x9e3779b9) >>> 0;
    value = xorshift32(state);
  }
  return minimum + (value % span);
}
