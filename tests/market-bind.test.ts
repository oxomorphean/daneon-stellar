import { describe, expect, it } from "vitest";
import { bind, checkedFees, checkedHistory, checkedLive, quoteBranches } from "@/lib/market/bind";
import { MAX_AGE, POOL, type QuoteInput } from "@/lib/market/types";
import { units } from "@/lib/payments/amount";
import { examplePlan, hour, liveData, plan, series, step, swap, testFees } from "./market-fixtures";

const q = { id: 2, from: "USDC", amount: "250" } as const;
const request = { kind: "live", blend: true, quotes: [q] } as const;

describe("Connect sized market inputs to the exact nodes", () => {
  it("uses unrounded quotes in dependent balances", () => {
    const { drawing, source } = bind(examplePlan, liveData);
    expect(source).toEqual(
      new Map([
        [1, "Blend"],
        [2, "Stellar"],
      ]),
    );
    expect(drawing.nodes[2].output).toBe(units("1100.0000001"));
  });
  it("sizes recurring buys and chained requests only after their funding source is known", async () => {
    const chain = plan(
      swap,
      step("swap", "USDC", "50%", 1),
      step("dca", "USDC", "rest", 1, "", "4"),
    );
    const sent: QuoteInput[][] = [];
    const live = await quoteBranches(chain, async (input) => {
      sent.push(input.quotes);
      return {
        pool: null,
        at: hour,
        quotes: input.quotes.map((v) => ({
          ...v,
          received: v.id === 1 ? "4000.0000009" : "100",
          at: hour,
          hops: 1,
        })),
      };
    });
    expect(sent).toEqual([
      [{ id: 1, from: "USDC", amount: "1000" }],
      [
        { id: 2, from: "XLM", amount: "2000.0000004" },
        { id: 3, from: "XLM", amount: "500.0000001" },
      ],
    ]);
    expect(bind(chain, live).drawing.issues).toEqual([]);
  });
  it("rejects stale, duplicate, mismatched and unverified evidence without changing the plan", () => {
    const input = { ...request, quotes: [q] };
    expect(checkedLive(input, liveData, hour)).toEqual(liveData);
    expect(() => checkedLive(input, liveData, hour + MAX_AGE + 1)).toThrow();
    expect(() => checkedLive({ ...input, quotes: [{ ...q, id: 1 }] }, liveData, hour)).toThrow();
    expect(() =>
      checkedLive(input, { ...liveData, pool: { ...liveData.pool, id: "other" } }, hour),
    ).toThrow();
    const fees = testFees(true);
    expect(checkedFees(true, fees, hour).blend?.pool).toBe(POOL);
    expect(() => checkedFees(false, fees, hour)).toThrow();
    expect(() => checkedFees(true, { ...fees, classic: 9 }, hour)).toThrow();
    fees.blend!.withdraw[0].hash = fees.blend!.supply[0].hash;
    expect(() => checkedFees(true, fees, hour)).toThrow();
    const past = series(720);
    expect(checkedHistory(30, [], past, past.end)).toEqual(past);
    expect(() => checkedHistory(60, [], past, past.end)).toThrow();
    expect(() => checkedHistory(30, ["XLM"], past, past.end)).toThrow();
    expect(() => checkedHistory(30, [], past, past.end + 7_200_000)).toThrow();
    expect(() => checkedHistory(30, [], past, past.end - 1)).toThrow();
  });
});
