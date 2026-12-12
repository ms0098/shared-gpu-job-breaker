/**
 * Money is tracked in exact integer "cost units": micro-dollars-per-hour x seconds.
 * One dollar is 3.6e9 units. Integers mean no floating-point drift when summing.
 */
export const UNITS_PER_DOLLAR = 1_000_000 * 3600;
export const UNITS_PER_CENT = UNITS_PER_DOLLAR / 100;

export function unitsToDollars(units: number): number {
  return units / UNITS_PER_DOLLAR;
}

export function centsToDollars(cents: number): number {
  return Math.round(cents) / 100;
}

/**
 * Split an integer `total` into integer parts proportional to `weights`
 * (largest-remainder method). The parts always sum to exactly `total`.
 * BigInt keeps the products exact even for very large unit values.
 */
export function apportion(total: number, weights: number[]): number[] {
  const sumW = weights.reduce((a, b) => a + b, 0);
  if (weights.length === 0) return [];
  if (sumW <= 0) {
    const parts = weights.map(() => 0);
    parts[0] = total;
    return parts;
  }
  const T = BigInt(Math.round(total));
  const W = BigInt(Math.round(sumW));
  const base: bigint[] = [];
  const rema: { i: number; r: bigint }[] = [];
  let assigned = 0n;
  weights.forEach((w, i) => {
    const num = T * BigInt(Math.round(w));
    base.push(num / W);
    rema.push({ i, r: num % W });
    assigned += num / W;
  });
  let left = T - assigned;
  rema.sort((a, b) => (b.r > a.r ? 1 : b.r < a.r ? -1 : a.i - b.i));
  for (const { i } of rema) {
    if (left <= 0n) break;
    base[i] += 1n;
    left -= 1n;
  }
  return base.map(Number);
}
