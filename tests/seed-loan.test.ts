import { expect, it } from "vitest";
import { borrowing, FLOOR, type Holding } from "../scripts/loan";
import { health } from "@/lib/settlement/exits";
import type { Markets } from "@/lib/settlement/preview";

// Blend on Testnet and the maker's own loan, as read on 28 December 2026.
const market = {
  terms: { oracle: 0.42, counts: { XLM: 0.9, USDC: 0.95 }, owes: { XLM: 0.9, USDC: 0.95 } },
} as Markets;

const loan = (xlm: number, usdc: number): Holding[] => [
  { kind: "collateral", coin: "XLM", amount: String(xlm) },
  { kind: "debt", coin: "USDC", amount: String(usdc) },
];

const after = (xlm: number, usdc: number, made: ReturnType<typeof borrowing>) =>
  health(loan(xlm + made.pledge, usdc + made.loan), market)!;

it("pledges XLM once the loan has no room left", () => {
  const made = borrowing(loan(4024.65, 963.49), market, 330, 8000);
  expect(made.loan).toBe(330);
  expect(made.pledge).toBeGreaterThan(1300);
  expect(made.pledge).toBeLessThan(1400);
  expect(after(4024.65, 963.49, made)).toBeCloseTo(FLOOR, 6);
});

it("pledges nothing while the old collateral is enough", () => {
  expect(borrowing(loan(4000, 300), market, 200, 8000)).toEqual({ loan: 200, pledge: 0 });
});

it("borrows less when the XLM runs short, and nothing without any", () => {
  const made = borrowing(loan(4024.65, 963.49), market, 330, 500);
  expect(made.loan).toBeGreaterThan(100);
  expect(made.loan).toBeLessThan(330);
  expect(made.pledge).toBeCloseTo(500, 6);
  expect(after(4024.65, 963.49, made)).toBeCloseTo(FLOOR, 6);
  expect(borrowing(loan(4000, 1000), market, 330, 0)).toEqual({ loan: 0, pledge: 0 });
  expect(borrowing(loan(4000, 1000), market, 330, -20)).toEqual({ loan: 0, pledge: 0 });
});

it("starts a first loan from collateral alone", () => {
  const made = borrowing([], market, 300, 8000);
  expect(made.loan).toBe(300);
  expect(after(0, 0, made)).toBeCloseTo(FLOOR, 6);
});
