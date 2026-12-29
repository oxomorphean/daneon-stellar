import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readings, repriced } from "@/lib/canvas/blocks";
import { createPulse, EVERY, type Pulse } from "@/lib/market/server/pulse";
import { AQUARIUS } from "@/lib/trade/aquarius";
import { getBoard, getExit, getSpots, still } from "@/lib/trade/server";
import { listed, TOKENS, type Token } from "@/lib/trade/tokens";
import { units } from "@/lib/payments/amount";
import { around, mainnetPrice } from "../scripts/price";

beforeEach(() => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 28, 10) });
});
afterEach(() => {
  vi.useRealTimers();
});

const signal = new AbortController().signal;

describe("The XLM price as it changes", () => {
  it("reads once per ledger for everyone, and rests when nobody watches", async () => {
    let price = 0.11;
    const read = vi.fn(async () => (price += 0.001)),
      watch = createPulse(read),
      a: (number | undefined)[] = [],
      b: (number | undefined)[] = [];
    const leave = watch((p) => a.push(p?.price));
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(a.map((n) => n?.toFixed(3))).toEqual(["0.111", "0.112"]);
    const go = watch((p) => b.push(p?.price));
    expect(b, "a newcomer does not wait for the next ledger").toEqual([a[1]]);
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(read).toHaveBeenCalledTimes(3);
    expect(b[1]).toBe(a[2]);
    leave();
    go();
    await vi.advanceTimersByTimeAsync(EVERY * 10);
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("tells when a read failed, goes on, and never hands out an old price as new", async () => {
    const read = vi
      .fn<() => Promise<number>>()
      .mockResolvedValueOnce(0.11)
      .mockRejectedValue(new Error("down"));
    const watch = createPulse(read),
      heard: (Pulse | undefined)[] = [];
    const leave = watch((p) => heard.push(p));
    await vi.advanceTimersByTimeAsync(EVERY * 3);
    expect(heard.map((p) => p?.price)).toEqual([0.11, undefined, undefined, undefined]);
    const late: unknown[] = [];
    watch((p) => late.push(p))();
    expect(late).toEqual([]);
    read.mockResolvedValue(0.12);
    await vi.advanceTimersByTimeAsync(EVERY);
    expect(heard.at(-1)?.price).toBe(0.12);
    leave();
  });

  it("streams to this app only, and stops reading when the page closes", async () => {
    const fetch = vi.fn(async () =>
      Response.json({
        _embedded: {
          records: [
            {
              source_asset_type: "native",
              source_amount: "1000.0000000",
              destination_asset_type: "credit_alphanum4",
              destination_asset_code: "USDC",
              destination_asset_issuer: TOKENS.USDC.issuer,
              destination_amount: "110.5000000",
              path: [],
            },
          ],
        },
      }),
    );
    vi.stubGlobal("fetch", fetch);
    const { GET } = await import("@/app/api/price/route"),
      ask = (site: string) =>
        GET(
          new Request("http://localhost:3401/api/price", { headers: { "Sec-Fetch-Site": site } }),
        );
    expect(ask("cross-site").status).toBe(403);
    expect(fetch).not.toHaveBeenCalled();
    const response = ask("same-origin"),
      reader = response.body!.pipeThrough(new TextDecoderStream()).getReader();
    expect(response.headers.get("content-type")).toContain("text/event-stream");
    expect(response.headers.get("cache-control")).toContain("no-transform");
    expect((await reader.read()).value).toBe("retry: 3000\n\n");
    expect((await reader.read()).value).toBe('data: {"price":0.1105,"age":0}\n\n');
    await reader.cancel();
    const reads = fetch.mock.calls.length;
    await vi.advanceTimersByTimeAsync(EVERY * 5);
    expect(fetch.mock.calls.length).toBe(reads);
  });

  it("ends every open stream when the server is told to stop", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 503 })),
    );
    const once = vi.spyOn(process, "once").mockReturnThis();
    vi.resetModules();
    const { GET } = await import("@/app/api/price/route"),
      told = once.mock.calls.filter(([name]) => name === "SIGINT" || name === "SIGTERM");
    expect(told).toHaveLength(2);
    const open = [1, 2].map(() =>
      GET(new Request("http://localhost:3401/api/price"))
        .text()
        .then(() => "ended"),
    );
    (told[0][1] as () => void)();
    expect(await Promise.all(open)).toEqual(["ended", "ended"]);
    // A page that calls back on the same line must not hold the server again.
    expect(GET(new Request("http://localhost:3401/api/price")).status).toBe(503);
  });

  it("moves every figure that starts from the price, and leaves Blend's rates", () => {
    const pool = {
      XLM: { supply: "0.1", borrow: "1", collateral: "0.75", liability: "0.75" },
      USDC: { supply: "6", borrow: "8", collateral: "0.95", liability: "0.95" },
    };
    const old = readings({
        at: 1,
        pool,
        quotes: [{ amount: "1000", received: "110" }],
      } as never)!,
      now = repriced(old, 0.12);
    expect([now.xlm_price, now.desk.price, now.terms.price]).toEqual([0.12, 0.12, 0.12]);
    expect({ ...now.desk, price: 0 }).toEqual({ ...old.desk, price: 0 });
    expect(old.xlm_price).toBe(0.11);
  });
});

/** A public server where every token sells at one price and loses `slip` per 1,000 USDC sold. */
function horizon(price: Partial<Record<Token, number>>, slip = 0) {
  const reads: string[] = [];
  const asset = (prefix: string, code: Token) =>
    code === "XLM"
      ? { [prefix + "_asset_type"]: "native" }
      : {
          [prefix + "_asset_type"]: "credit_alphanum4",
          [prefix + "_asset_code"]: code,
          [prefix + "_asset_issuer"]: TOKENS[code].issuer,
        };
  const of = (code: Token) => (code === "USDC" ? 1 : (price[code] ?? 1));
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string) => {
      // Aquarius is asked in tests/aquarius.test.ts. Here it stays silent.
      if (input === AQUARIUS) return new Response("", { status: 503 });
      const { pathname, searchParams: q } = new URL(input),
        kind = pathname.split("/").at(-1)!;
      reads.push(kind);
      if (kind === "trade_aggregations") return Response.json({ _embedded: { records: [] } });
      const names = (list: string) =>
        list.split(",").map((s) => (s === "native" ? "XLM" : s.split(":")[0]) as Token);
      const from = names(q.get("source_assets") ?? q.get("source_asset_code") ?? "native"),
        to = names(q.get("destination_assets") ?? q.get("destination_asset_code") ?? "native");
      const records = from.flatMap((a) =>
        to.map((b) => {
          const rate = of(a) / of(b),
            loses = (usdc: number) => 1 - (slip * usdc) / 1000;
          const give = q.get("source_amount"),
            get = q.get("destination_amount");
          return {
            ...asset("source", a),
            ...asset("destination", b),
            source_amount: give ?? (Number(get) / rate / loses(Number(get) * of(b))).toFixed(7),
            destination_amount:
              get ?? (Number(give) * rate * loses(Number(give) * of(a))).toFixed(7),
            path: [],
          };
        }),
      );
      return Response.json({ _embedded: { records } });
    }),
  );
  return reads;
}

describe("Quotes that renew themselves", () => {
  it("asks for every size again only when the market moved", async () => {
    const price: Partial<Record<Token, number>> = { USDY: 1.15 },
      reads = horizon(price),
      ask = () => getExit("USDY", "token", ["250", "1000", "10000"]);
    const first = await ask();
    expect(first.rows.map((r) => r.received)).toEqual(["287.5", "1150", "11500"]);
    const all = reads.length;
    await vi.advanceTimersByTimeAsync(10_000);
    const second = await ask();
    expect(reads.length - all, "a still market costs two reads").toBe(2);
    expect(second.rows).toEqual(first.rows);
    expect(second.at - first.at, "and the answer is dated anew").toBe(10_000);
    price.USDY = 1.12;
    await vi.advanceTimersByTimeAsync(10_000);
    const third = await ask();
    expect(third.rate).toBeCloseTo(1.12, 6);
    expect(third.rows.map((r) => r.received)).toEqual(["280", "1120", "11200"]);
  });

  it("asks again after a while even when the small sales did not move", async () => {
    const reads = horizon({ SHX: 0.0027 }),
      ask = () => getExit("SHX", "token", ["1000000"]);
    await ask();
    const all = reads.length;
    await vi.advanceTimersByTimeAsync(46_000);
    await ask();
    expect(reads.length - all).toBe(4);
  });

  it("compares two looks at a market", () => {
    expect(still([1_000_000n, 5_000_000n], [1_000_100n, 5_000_100n])).toBe(true);
    expect(still([1_000_000n, 5_000_000n], [1_000_000n, 5_002_000n])).toBe(false);
    expect(still([1n, null], [1n, null])).toBe(true);
    expect(still([1n, null], [1n, 5n]), "a buyer who appears is a move").toBe(false);
  });

  it("keeps prices of every token fresh without reading their history again", async () => {
    const price: Partial<Record<Token, number>> = { BTC: 48_000 },
      reads = horizon(price);
    const btc = async () => (await getBoard()).rows.find((r) => r.code === "BTC")!.price;
    expect(await btc()).toBeCloseTo(48_000, -1);
    const history = reads.filter((r) => r === "trade_aggregations").length;
    expect(history).toBeGreaterThan(listed.length);
    price.BTC = 47_000;
    await vi.advanceTimersByTimeAsync(10_000);
    const before = reads.length;
    expect(await btc()).toBeCloseTo(47_000, -1);
    expect((await getSpots()).rows.find((r) => r.code === "BTC")!.price).toBeCloseTo(47_000, -1);
    expect(reads.length - before, "four reads for the board and the strategies together").toBe(4);
    expect(reads.filter((r) => r === "trade_aggregations")).toHaveLength(history);
  });
});

describe("The Testnet refill", () => {
  it("takes the middle of the Mainnet market", async () => {
    horizon({ XLM: 0.1105 }, 0.01);
    expect(Number(await mainnetPrice(signal))).toBeCloseTo(0.1105, 4);
  });
  it("stands beside an offer that is already there, and does not trade into it", () => {
    const mid = units("0.1000000"),
      own = { bid: units("0.0998"), ask: units("0.1002") };
    expect(around(mid, {})).toEqual(own);
    expect(around(mid, { bid: "0.0990000", ask: "0.2000000" })).toEqual(own);
    const high = around(mid, { bid: "0.1005000" });
    expect(high.ask).toBeGreaterThan(units("0.1005"));
    expect(high.bid).toBe(own.bid);
    const low = around(mid, { ask: "0.0995000" });
    expect(low.bid).toBeLessThan(units("0.0995"));
    expect(low.ask).toBe(own.ask);
    // A stray offer far from the market does not move ours.
    expect(around(mid, { bid: "1.0000000", ask: "0.0100000" })).toEqual(own);
  });
  it("stops when Mainnet has no fair price", async () => {
    horizon({ XLM: 0.1105 }, 0.5);
    await expect(mainnetPrice(signal)).rejects.toThrow("DANEON_SEED_PRICE");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ _embedded: { records: [] } })),
    );
    await expect(mainnetPrice(signal)).rejects.toThrow("DANEON_SEED_PRICE");
  });
});
