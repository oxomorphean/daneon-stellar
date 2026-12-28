import { z } from "zod";
import { decimal, SCALE } from "../payments/amount";
import { requireData } from "./types";

export const fixed = z.int().min(0).max(0xffff_ffff);

export const config = z.object({
  decimals: z.literal(7),
  enabled: z.literal(true),
  index: fixed,
  util: fixed.max(9_500_000),
  r_base: fixed,
  r_one: fixed,
  r_two: fixed,
  r_three: fixed,
});

// How much of a deposit counts as collateral, and what a debt is divided by.
export const factors = z.object({ c_factor: fixed.max(1e7), l_factor: fixed.min(1).max(1e7) });

export const data = z.object({
  b_rate: z.bigint().positive(),
  d_rate: z.bigint().positive(),
  b_supply: z.bigint().positive(),
  d_supply: z.bigint().nonnegative(),
  ir_mod: z.bigint().positive(),
  last_time: z.bigint().positive(),
});

// Fixed v2.1 uses 12 decimals for b/d token conversion and 7 for rates.
// Follow Blend's ReserveV2.setRates fixed-point rounding, including its 95% kink.
export function rates(rawConfig: unknown, rawData: unknown, take: number) {
  const c = config.parse(rawConfig),
    d = data.parse(rawData);
  const ceil = (n: bigint, den: bigint) => (n + den - 1n) / den;
  const scaled = (x: bigint, y: bigint) => ceil(x * y, SCALE);
  const supplied = (d.b_supply * d.b_rate) / 1_000_000_000_000n;
  const debt = ceil(d.d_supply * d.d_rate, 1_000_000_000_000n);
  requireData(
    supplied > 0n && Number.isSafeInteger(take) && take >= 0 && take <= 1e7,
    "Invalid reserve totals.",
  );
  const use = debt >= supplied ? SCALE : ceil(debt * SCALE, supplied);
  const target = BigInt(c.util);
  const base = BigInt(c.r_base),
    one = BigInt(c.r_one),
    two = BigInt(c.r_two);
  let borrow: bigint;
  if (use <= target) {
    borrow = scaled(base + scaled(one, target ? ceil(use * SCALE, target) : 0n), d.ir_mod);
  } else if (use <= 9_500_000n) {
    borrow = scaled(
      base + one + scaled(two, ceil((use - target) * SCALE, 9_500_000n - target)),
      d.ir_mod,
    );
  } else {
    borrow =
      scaled(base + one + two, d.ir_mod) +
      scaled(BigInt(c.r_three), ceil((use - 9_500_000n) * SCALE, 500_000n));
  }
  const supplierShare = ((SCALE - BigInt(take)) * use) / SCALE;
  return {
    supply: decimal(((borrow * supplierShare) / SCALE) * 100n),
    borrow: decimal(borrow * 100n),
    utilization: Number(use) / 1e7,
    last: Number(d.last_time) * 1000,
    bRate: String(d.b_rate),
  };
}
