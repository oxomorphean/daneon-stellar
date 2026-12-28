import { describe, expect, it } from "vitest";
import {
  breakingPoints,
  lossLimit,
  maxLtv,
  outcome,
  resolve,
  safeLtv,
  sampleTerms,
  shockTable,
  startLoan,
  type Loan,
  type Terms,
} from "@/lib/sim/loan";
import { asksAboutLoan, hear } from "@/lib/sim/sentence";

const terms: Terms = { price: 0.1, supply: 0, borrow: 0, collateral: 0.75, liability: 0.95 };
const base: Loan = { xlm: 10_000, ltv: 40, use: "keep", loops: 1, days: 30, shock: 0, lossPct: 10 };

describe("An XLM-backed loan", () => {
  it("matches a hand calculation", () => {
    // 1,000 USDC of XLM, 400 borrowed. Blend counts 750 against 400 / 0.95.
    const now = outcome(base, terms);
    expect(now.health).toBeCloseTo((750 * 0.95) / 400, 10);
    expect(now.pnl).toBeCloseTo(0, 10);
    const drop = outcome(base, terms, -30);
    expect(drop.collateral).toBeCloseTo(700, 8);
    expect(drop.equity).toBeCloseTo(700, 8);
    expect(drop.pnl).toBeCloseTo(-300, 8);
    expect(drop.hold).toBeCloseTo(-300, 8);
    expect(breakingPoints(base, terms).liquidation!.price).toBeCloseTo(400 / (10_000 * 0.7125), 12);
  });
  it("charges simple interest on the debt and credits the deposit", () => {
    const year = outcome({ ...base, days: 365 }, { ...terms, supply: 1, borrow: 10 });
    expect(year.debt).toBeCloseTo(440, 8);
    expect(year.collateral).toBeCloseTo(1010, 8);
    expect(year.pnl).toBeCloseTo(-30, 8);
  });
  it("adds up every round when the loan buys more XLM", () => {
    const long: Loan = { ...base, ltv: 50, use: "buy", loops: 3 };
    const now = outcome(long, terms);
    expect(now.collateral).toBeCloseTo(1875, 8);
    expect(now.debt).toBeCloseTo(875, 8);
    expect(now.cash).toBe(0);
    expect(outcome(long, terms, 20).pnl).toBeCloseTo(375, 8);
    expect(outcome(long, terms, -20).pnl).toBeCloseTo(-375, 8);
  });
  it("puts each breaking point exactly on its limit", () => {
    for (const use of ["keep", "buy"] as const)
      for (const ltv of [5, 25, 40, 60, 70])
        for (const loops of [1, 4])
          for (const days of [1, 90, 365]) {
            const loan: Loan = { ...base, use, ltv, loops, days },
              real = { ...sampleTerms, borrow: 12 };
            const { liquidation, loss } = breakingPoints(loan, real);
            expect(outcome(loan, real, liquidation!.shock).health).toBeCloseTo(1, 9);
            expect(outcome(loan, real, liquidation!.shock - 0.01).liquidated).toBe(true);
            expect(outcome(loan, real, liquidation!.shock + 0.01).liquidated).toBe(false);
            expect(outcome(loan, real, loss!.shock).pnl).toBeCloseTo(-lossLimit(loan, real), 6);
          }
  });
  it("has no liquidation without a debt, and no loss point that needs a negative price", () => {
    const free = outcome({ ...base, ltv: 0 }, terms, -90);
    expect(free.health).toBeNull();
    expect(free.liquidated).toBe(false);
    expect(breakingPoints({ ...base, ltv: 0 }, terms).liquidation).toBeNull();
    expect(breakingPoints({ ...base, loss: 5000 }, terms).loss).toBeNull();
  });
  it("finds the largest loan that keeps a cushion", () => {
    const limit = safeLtv(base, terms, -30);
    expect(outcome({ ...base, ltv: limit }, terms, -30).health).toBeGreaterThanOrEqual(1.1);
    expect(outcome({ ...base, ltv: limit + 1 }, terms, -30).health).toBeLessThan(1.1);
    expect(maxLtv(terms)).toBe(70);
  });
  it("turns an exact amount or price into percentages with the current price", () => {
    expect(resolve({ ...base, debt: 250, target: 0.08 }, terms)).toMatchObject({
      ltv: 25,
      over: false,
    });
    expect(resolve({ ...base, target: 0.08 }, terms).shock).toBeCloseTo(-20, 8);
    expect(resolve({ ...base, debt: 900 }, terms).over).toBe(true);
  });
  it("adds the chosen move to the table once, in order", () => {
    expect(shockTable({ ...base, shock: -30 }, terms).map((r) => r.shock)).toEqual([
      -50, -30, -15, 0, 20, 40,
    ]);
    expect(shockTable({ ...base, shock: -37 }, terms).map((r) => r.shock)).toEqual([
      -50, -37, -30, -15, 0, 20, 40,
    ]);
  });
});

describe("Reading a loan sentence", () => {
  const read = (text: string, from: Loan = startLoan) => {
    const heard = hear(text, from);
    if ("trouble" in heard) throw new Error(heard.trouble);
    return heard.loan;
  };
  it.each([
    [
      "Thế chấp 10.000 XLM, vay 40% USDC, giá rơi 30% thì sao?",
      { xlm: 10_000, ltv: 40, shock: -30, use: "keep" },
    ],
    [
      "Thế chấp 5000 XLM vay 35% rồi giữ USDC trong 60 ngày nếu giá giảm 25%",
      { xlm: 5000, ltv: 35, use: "keep", days: 60, shock: -25 },
    ],
    [
      "Thế chấp 20k XLM, vay 50% mua thêm XLM, lặp 3 vòng, XLM tăng 20%",
      { xlm: 20_000, ltv: 50, use: "buy", loops: 3, shock: 20 },
    ],
    ["the chap 8000 xlm vay 300 usdc gia sap 45%", { xlm: 8000, debt: 300, shock: -45 }],
    [
      "Supply 12,500 XLM as collateral, borrow 30% and hold the USDC for 2 months. What if XLM drops 35%?",
      { xlm: 12_500, ltv: 30, use: "keep", days: 60, shock: -35 },
    ],
    [
      "Borrow 45% against 10000 XLM to buy more XLM, price up 15%",
      { xlm: 10_000, ltv: 45, use: "buy", shock: 15 },
    ],
    ["Thế chấp 10000 XLM vay 40%, XLM về 0.08", { target: 0.08 }],
    ["Thế chấp 10000 XLM, vay 30%, tôi chỉ chịu lỗ 200 USDC", { loss: 200, ltv: 30 }],
  ])("%s", (text, expected) => {
    expect(asksAboutLoan(text)).toBe(true);
    expect(read(text)).toMatchObject(expected);
  });
  it.each([
    ["giảm vay còn 30%", { ltv: 30, shock: -30 }],
    ["tăng vay lên 55%", { ltv: 55, shock: -30 }],
    ["nếu giá giảm 60%", { ltv: 40, shock: -60 }],
    ["Giá giảm một nửa thì sao", { shock: -50 }],
    ["What if the price doubles?", { shock: 100 }],
    ["trong 3 tháng", { days: 90 }],
    ["lỗ tối đa 15%", { lossPct: 15 }],
  ])("keeps the rest after: %s", (text, expected) =>
    expect(read(text)).toEqual({ ...startLoan, ...expected }),
  );
  it("lets a percentage replace an exact amount", () => {
    expect(read("vay 25%", { ...startLoan, debt: 500 })).not.toHaveProperty("debt");
    expect(read("giá rơi 10%", { ...startLoan, target: 0.05 })).not.toHaveProperty("target");
  });
  it("says why instead of guessing", () => {
    expect(hear("bầu trời hôm nay đẹp quá", startLoan)).toEqual({ trouble: "unclear" });
    expect(hear("Thế chấp 1000 USDC vay XLM", startLoan)).toEqual({ trouble: "side" });
    expect(hear("Thế chấp 2 ETH vay 40%", startLoan)).toEqual({ trouble: "asset" });
    expect(hear("vay 140%", startLoan)).not.toHaveProperty("loan.ltv", 140);
    expect(hear("trong 900 ngày", startLoan)).toEqual({ trouble: "range" });
  });
  it("leaves money flows on the home screen", () => {
    for (const text of [
      "Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại",
      "Gửi 1000 USDC vào Blend với lãi suất 5% trong 180 ngày. Vay 25% với lãi suất 8% trong 90 ngày, sau đó đổi khoản vay sang XLM với tỷ giá 4 XLM mỗi USDC.",
      "Có 1000 XLM, đổi 25% sang USDC và giữ phần còn lại",
    ])
      expect(asksAboutLoan(text)).toBe(false);
  });
});
