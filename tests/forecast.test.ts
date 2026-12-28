import { describe, expect, it } from "vitest";
import { compile } from "@/lib/strategy/compiler";
import type { Action, Plan, Step } from "@/lib/strategy/schema";
import { units } from "@/lib/payments/amount";
import { forecast } from "@/lib/forecast/forecast";
import { coins } from "@/components/sim/format";

const step = (kind: Action, size: string, target = "", parent = 0, rate = "", term = ""): Step => ({
  parent,
  kind,
  size,
  target,
  rate,
  term,
});

const run = (steps: Step[], extra: Partial<Plan> = {}, fees?: Parameters<typeof forecast>[1]) =>
  forecast(compile({ capital: "1000", asset: "USDC", steps, widgets: [], ...extra }), fees);

const u = (n: string) => units(n);

describe("Step estimates", () => {
  const split = [
    step("lend", "60%", "Blend", 0, "5", "90"),
    step("swap", "25%", "XLM", 0, "8"),
    step("reserve", "rest"),
  ];

  it("lists what leaves, what arrives and what is left after each step", () => {
    const f = run(split);
    expect(f.steps[0].changes).toEqual([
      { asset: "USDC", amount: -u("600"), place: "wallet" },
      { asset: "USDC", amount: u("600"), place: "supplied" },
    ]);
    expect(f.steps[0].wallet).toEqual([{ asset: "USDC", amount: u("400") }]);
    expect(f.steps[1].changes).toEqual([
      { asset: "USDC", amount: -u("250"), place: "wallet" },
      { asset: "XLM", amount: u("2000"), place: "wallet" },
    ]);
    expect(f.steps[2]).toMatchObject({
      changes: [],
      wallet: [
        { asset: "USDC", amount: u("150") },
        { asset: "XLM", amount: u("2000") },
      ],
    });
  });

  it("adds interest and price changes into one result", () => {
    const f = run(split);
    // 600 × 5% × 90 / 365
    expect(f.steps[0].later).toEqual({ asset: "USDC", amount: u("7.3972602"), days: 90 });
    expect(f).toMatchObject({ days: 90, assumed: false, complete: true, volatile: ["XLM"] });
    expect(f.result(0)).toBeCloseTo(7.39726, 5);
    expect(f.result(-30)).toBeCloseTo(7.39726 - 75, 5);
    expect(f.result(30)).toBeCloseTo(7.39726 + 75, 5);
  });

  it("says when the length of the deposit is an assumption", () => {
    const f = run([step("lend", "rest", "Blend", 0, "7.3")]);
    expect(f).toMatchObject({ days: 30, assumed: true, volatile: [] });
    expect(f.result(0)).toBeCloseTo(6, 6);
  });

  it("treats a loan as new money and a debt that costs interest", () => {
    const f = run([
      step("lend", "rest", "Blend", 0, "0", "365"),
      step("borrow", "40%", "Blend", 1, "10", "365"),
      step("swap", "50%", "XLM", 2, "8"),
    ]);
    expect(f.steps[1].changes).toEqual([
      { asset: "USDC", amount: u("400"), place: "wallet" },
      { asset: "USDC", amount: u("400"), place: "debt" },
    ]);
    expect(f.steps[1].later!.amount).toBe(-u("40"));
    expect(f.wallet).toEqual([
      { asset: "USDC", amount: u("200") },
      { asset: "XLM", amount: u("1600") },
    ]);
    expect(f.result(0)).toBeCloseTo(-40, 6);
    expect(f.result(-50)).toBeCloseTo(-140, 6);
  });

  it("does not count a payment as a loss, even after a price change", () => {
    const f = run([step("swap", "rest", "XLM", 0, "8"), step("pay", "rest", "An", 1)]);
    expect(f.paid).toEqual([{ asset: "XLM", amount: u("8000") }]);
    expect(f.result(0)).toBeCloseTo(0, 6);
    expect(f.result(-30)).toBeCloseTo(0, 6);
    expect(f.volatile).toEqual([]);
  });

  it("measures an XLM plan in XLM", () => {
    const f = run([step("swap", "50%", "USDC", 0, "0.125")], { asset: "XLM" });
    expect(f.volatile).toEqual(["XLM"]);
    // 62.5 USDC buys twice as much XLM at half the price.
    expect(f.result(-50)).toBeCloseTo(500, 6);
    expect(run([step("reserve", "rest")], { asset: "XLM" }).volatile).toEqual([]);
  });

  it("values a pool with the constant product rule", () => {
    const f = run([step("pool", "rest", "XLM", 0, "8")]);
    expect(f.result(0)).toBeCloseTo(0, 6);
    expect(f.result(-36)).toBeCloseTo(-200, 6);
  });

  it("gives no total while a rate is missing or the budget is exceeded", () => {
    expect(run([step("lend", "50%", "Blend"), step("reserve", "rest")])).toMatchObject({
      complete: false,
      volatile: [],
    });
    expect(run([step("lend", "50%", "Blend")]).result(0)).toBeUndefined();
    const over = run([step("pay", "700", "An"), step("pay", "700", "Bo")]);
    expect(over.complete).toBe(false);
    expect(over.steps[0].changes).toEqual([]);
  });

  it("adds fees only when every step has a measured one", () => {
    const rates = { classic: 100n, supply: 200_000n };
    expect(run(split, {}, rates)).toMatchObject({ fees: 200_100n });
    expect(run([step("dca", "rest", "XLM", 0, "8", "10")], {}, rates).fees).toBe(1000n);
    expect(run(split).fees).toBeUndefined();
    expect(
      run(
        [step("lend", "rest", "Blend", 0, "5", "30"), step("borrow", "40%", "Blend", 1, "9", "30")],
        {},
        rates,
      ).fees,
    ).toBeUndefined();
  });

  it("prints signed amounts without turning a small one into zero", () => {
    expect([
      coins(u("2163.3772429"), true),
      coins(-u("600"), true),
      coins(u("0.0000123"), true),
      coins(0n, true),
      coins(-u("0.004")),
      coins(u("7.4")),
    ]).toEqual(["+2,163.38", "−600", "+0.0000123", "0", "−0.004", "7.40"]);
  });
});
