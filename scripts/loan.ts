import type { health } from "../src/lib/settlement/exits";
import type { Markets } from "../src/lib/settlement/preview";

export type Holding = Parameters<typeof health>[0][number];

/** The loan's health never goes below this. Blend liquidates at 1. */
export const FLOOR = 1.5;

/** How much of `want` USDC can be borrowed, and the XLM to pledge first, out of the `free` XLM. */
export function borrowing(
  rows: Holding[],
  { terms: { oracle, counts, owes } }: Pick<Markets, "terms">,
  want: number,
  free: number,
) {
  const value = (r: Holding) => Number(r.amount) * (r.coin === "XLM" ? oracle! : 1),
    sum = (kind: Holding["kind"], weigh: (r: Holding) => number) =>
      rows.filter((r) => r.kind === kind).reduce((n, r) => n + weigh(r), 0);
  const backing = sum("collateral", (r) => value(r) * counts[r.coin]),
    debt = sum("debt", (r) => value(r) / owes[r.coin]),
    each = oracle! * counts.XLM;
  const loan = Math.max(
    0,
    Math.min(want, ((backing + Math.max(0, free) * each) / FLOOR - debt) * owes.USDC),
  );
  return {
    loan,
    pledge: loan ? Math.max(0, (FLOOR * (debt + loan / owes.USDC) - backing) / each) : 0,
  };
}
