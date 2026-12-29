import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { biggest, most, outs, richer, type SaleQuotes } from "@/lib/exit/sell";
import { TOKENS } from "@/lib/trade/tokens";

const answer = (body: unknown, status = 200) => Response.json(body, { status }),
  paid = (amount: number) => answer({ success: true, amount, pools: [], swap_chain_xdr: "AAAA" });

/** A module of its own for each test, so no quote and no rest is left over from another. */
async function aquarius(reply: () => Response | Promise<Response>) {
  const asked = vi.fn<(url: string, init: RequestInit) => Response | Promise<Response>>(reply);
  vi.stubGlobal("fetch", asked);
  vi.resetModules();
  return { asked, ...(await import("@/lib/trade/aquarius")) };
}

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 29, 3) });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("Aquarius quotes", () => {
  it("asks for the exact amount between the two token contracts, and keeps the answer a while", async () => {
    const { asked, fromAquarius, AQUARIUS } = await aquarius(() => paid(114_192_200_000));
    expect(await fromAquarius("USDY", 100_000_000_000n)).toBe(114_192_200_000n);
    const [url, init] = asked.mock.calls[0];
    expect(url).toBe(AQUARIUS);
    expect(JSON.parse(String(init.body))).toEqual({
      token_in_address: "CB3YA656OYIHU57657I5KGSBRHE5I3OZU4VFC22PYAOANFZHEWNYGAGP",
      token_out_address: "CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
      amount: "100000000000",
    });
    await fromAquarius("USDY", 100_000_000_000n);
    expect(asked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(61_000);
    await fromAquarius("USDY", 100_000_000_000n);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("tells a token without a route from a source that did not answer", async () => {
    const none = await aquarius(() => answer({ success: false, amount: 0 }));
    expect(await none.fromAquarius("USDY", 1n)).toBeNull();
    const unknown = await aquarius(() =>
      answer({ token_in_address: ["Object with address=C does not exist."] }, 400),
    );
    expect(await unknown.fromAquarius("USDZ", 1n)).toBeNull();
    for (const reply of [
      () => answer({ amount: ["A valid integer is required."] }, 400),
      () => new Response("", { status: 503 }),
      () => answer({ success: true }),
      () => Promise.reject(new TypeError("offline")),
    ])
      expect(await (await aquarius(reply)).fromAquarius("USDY", 1n)).toBeUndefined();
  });

  it("keeps one quote for a size in USDC while its price moves a little", async () => {
    const { asked, fromAquarius } = await aquarius(() => paid(9_000));
    expect(await fromAquarius("BTC", 1000n, "USDC10000")).toBe(9_000n);
    expect(await fromAquarius("BTC", 1010n, "USDC10000")).toBe(9_090n);
    expect(asked).toHaveBeenCalledTimes(1);
    await fromAquarius("BTC", 1010n, "USDC20000");
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("never asks more than thirty times a minute", async () => {
    const { asked, fromAquarius } = await aquarius(() => paid(5));
    for (let i = 1n; i <= 40n; i++) await fromAquarius("USDY", i);
    expect(asked).toHaveBeenCalledTimes(30);
    await vi.advanceTimersByTimeAsync(61_000);
    expect(await fromAquarius("USDY", 41n)).toBe(5n);
  });

  it("asks for the largest size only, and only when an exit wants it", async () => {
    const { asked } = await aquarius(() => paid(7_000_000_000));
    asked.mockImplementation((url) => {
      if (String(url).includes("aqua.network")) return paid(7_000_000_000);
      const q = new URL(url).searchParams,
        usdc = {
          asset_type: "credit_alphanum4",
          asset_code: "USDC",
          asset_issuer: TOKENS.USDC.issuer,
        },
        usdy = {
          asset_type: "credit_alphanum4",
          asset_code: "USDY",
          asset_issuer: TOKENS.USDY.issuer,
        },
        side = (prefix: string, asset: object) =>
          Object.fromEntries(Object.entries(asset).map(([k, v]) => [prefix + "_" + k, v]));
      return answer({
        _embedded: {
          records: [
            {
              ...side("source", usdy),
              ...side("destination", usdc),
              source_amount: q.get("source_amount") ?? q.get("destination_amount"),
              destination_amount: q.get("destination_amount") ?? q.get("source_amount"),
              path: [],
            },
          ],
        },
      });
    });
    const { getExit } = await import("@/lib/trade/server"),
      there = () => asked.mock.calls.filter(([url]) => url.includes("aqua.network")).length;
    const plain = await getExit("USDY", "token", ["100", "700"]);
    expect(there()).toBe(0);
    expect(plain.rows.some((r) => "aqua" in r)).toBe(false);
    const both = await getExit("USDY", "token", ["100", "700"], true);
    expect(there()).toBe(1);
    expect(both.rows.map((r) => r.aqua)).toEqual([undefined, "700"]);
  });

  it("leaves a source that failed alone for half a minute", async () => {
    const { asked, fromAquarius } = await aquarius(() => new Response("", { status: 503 }));
    await fromAquarius("USDY", 1n);
    await fromAquarius("BTC", 1n);
    expect(asked).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(31_000);
    await fromAquarius("BTC", 1n);
    expect(asked).toHaveBeenCalledTimes(2);
  });

  it("does not hold an exit up when it is slow, and has the answer for the next one", async () => {
    let reply: (r: Response) => void = () => {};
    const { asked, fromAquarius } = await aquarius(() => new Promise<Response>((r) => (reply = r))),
      first = fromAquarius("USDY", 7n);
    await vi.advanceTimersByTimeAsync(2600);
    expect(await first).toBeUndefined();
    reply(paid(8));
    expect(await fromAquarius("USDY", 7n)).toBe(8n);
    expect(asked).toHaveBeenCalledTimes(1);
  });
});

describe("Two places to sell", () => {
  // 29 December 2026: Stellar's own exchange runs out of buyers for USDY, Aquarius does not.
  const all = outs({
    at: 1,
    asset: "USDY",
    rate: 1.1545,
    rows: [
      { size: "2500", sold: "2500", received: "2880", via: [], aqua: "2885" },
      { size: "7500", sold: "7500", received: "3380", via: [], aqua: "8600" },
      { size: "10000", sold: "10000", received: "3413.26", via: [], aqua: "11419.22" },
      { size: "20000", sold: "20000", received: null, via: [], aqua: null },
      { size: "30000", sold: "30000", received: "3500", via: [] },
    ],
  } satisfies SaleQuotes);
  it("counts both against the same price", () => {
    expect(all[2].cost).toBeCloseTo(70.43, 1);
    expect(all[2].aqua!.cost).toBeCloseTo(1.09, 1);
    expect(most(all[2]).got).toBe(11419.22);
    expect(richer(all[2])).toBe(all[2].aqua);
  });
  it("signs only what the exchange itself takes inside the limit", () => {
    expect(biggest(all, 2)?.size).toBe(2500);
  });
  it("falls back to the exchange when Aquarius has no route or did not answer", () => {
    expect(all[3].aqua).toBeNull();
    expect(most(all[3]).got).toBeUndefined();
    expect("aqua" in all[4]).toBe(false);
    expect(most(all[4]).got).toBe(3500);
    expect(richer({ size: 1, sold: 1, aqua: { got: 2, lost: 0, cost: 0 } })?.got).toBe(2);
  });
});
