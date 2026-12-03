import { BASIS_POINT_SCALE } from '../content/model';

export type EffectiveCooldownResult =
  | Readonly<{ ok: true; value: number }>
  | Readonly<{ ok: false; code: 'INVALID_RATE' | 'ARITHMETIC_OVERFLOW'; diagnostic: string }>;

/** Resolves the canonical per-item cooldown from global, temporary and item-local rate values. */
export function resolveEffectiveCooldownMs(
  baseCooldownMs: number,
  globalRateBps: number,
  localRateBps: number,
  minCooldownMs: number,
): EffectiveCooldownResult {
  if (!Number.isSafeInteger(baseCooldownMs) || baseCooldownMs <= 0 ||
      !Number.isSafeInteger(globalRateBps) || !Number.isSafeInteger(localRateBps) ||
      !Number.isSafeInteger(minCooldownMs) || minCooldownMs <= 0) {
    return { ok: false, code: 'INVALID_RATE', diagnostic: 'Cooldown inputs must be safe integers with positive base and minimum durations.' };
  }
  const totalRate = BigInt(globalRateBps) + BigInt(localRateBps);
  if (totalRate > BigInt(Number.MAX_SAFE_INTEGER) || totalRate < BigInt(Number.MIN_SAFE_INTEGER)) {
    return { ok: false, code: 'ARITHMETIC_OVERFLOW', diagnostic: 'Combined global and item-local activation rate exceeded the safe integer range.' };
  }
  const denominator = BigInt(BASIS_POINT_SCALE) + totalRate;
  if (denominator <= 0n) {
    return { ok: false, code: 'INVALID_RATE', diagnostic: 'Global and item-local activation rates produced a nonpositive cooldown denominator.' };
  }
  const numerator = BigInt(baseCooldownMs) * BigInt(BASIS_POINT_SCALE);
  const roundedUp = (numerator + denominator - 1n) / denominator;
  if (roundedUp > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, code: 'ARITHMETIC_OVERFLOW', diagnostic: 'Cooldown calculation exceeded safe integer milliseconds.' };
  }
  return { ok: true, value: Math.max(minCooldownMs, Number(roundedUp)) };
}
