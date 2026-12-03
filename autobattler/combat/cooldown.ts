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

/**
 * R2B applies Chill after resolving the un-clamped global + temporary + item-local
 * cooldown, then applies the ruleset minimum. `totalChillSlowBps` is a BigInt so
 * many valid source-attributed stacks can be combined without an intermediate
 * Number overflow.
 */
export function resolveEffectiveCooldownWithSlowMs(
  baseCooldownMs: number,
  globalRateBps: number,
  localRateBps: number,
  totalChillSlowBps: bigint,
  minCooldownMs: number,
): EffectiveCooldownResult {
  if (!Number.isSafeInteger(baseCooldownMs) || baseCooldownMs <= 0 ||
      !Number.isSafeInteger(globalRateBps) || !Number.isSafeInteger(localRateBps) ||
      typeof totalChillSlowBps !== 'bigint' || totalChillSlowBps < 0n ||
      !Number.isSafeInteger(minCooldownMs) || minCooldownMs <= 0) {
    return { ok: false, code: 'INVALID_RATE', diagnostic: 'Cooldown inputs must be safe integers, nonnegative Chill slow, and positive base and minimum durations.' };
  }
  const totalRate = BigInt(globalRateBps) + BigInt(localRateBps);
  if (totalRate > BigInt(Number.MAX_SAFE_INTEGER) || totalRate < BigInt(Number.MIN_SAFE_INTEGER)) {
    return { ok: false, code: 'ARITHMETIC_OVERFLOW', diagnostic: 'Combined global and item-local activation rate exceeded the safe integer range.' };
  }
  const rateDenominator = BigInt(BASIS_POINT_SCALE) + totalRate;
  if (rateDenominator <= 0n) {
    return { ok: false, code: 'INVALID_RATE', diagnostic: 'Global and item-local activation rates produced a nonpositive cooldown denominator.' };
  }

  // Keep the existing cooldown's ceiling step, but defer its minimum clamp until
  // after Chill so a fast raw timer cannot be raised to the minimum prematurely.
  const rawNumerator = BigInt(baseCooldownMs) * BigInt(BASIS_POINT_SCALE);
  const rawProspectiveMs = (rawNumerator + rateDenominator - 1n) / rateDenominator;
  const slowDenominator = BigInt(BASIS_POINT_SCALE);
  const slowNumerator = rawProspectiveMs * (slowDenominator + totalChillSlowBps);
  const slowedProspectiveMs = (slowNumerator + slowDenominator - 1n) / slowDenominator;
  if (slowedProspectiveMs > BigInt(Number.MAX_SAFE_INTEGER)) {
    return { ok: false, code: 'ARITHMETIC_OVERFLOW', diagnostic: 'Chill-adjusted cooldown exceeded safe integer milliseconds.' };
  }
  return { ok: true, value: Math.max(minCooldownMs, Number(slowedProspectiveMs)) };
}
