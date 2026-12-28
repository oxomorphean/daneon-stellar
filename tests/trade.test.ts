import { afterEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/trade/route";
import { checkBlock } from "@/lib/canvas/blocks";
import {
  balance,
  DemoError,
  encodeBook,
  fillInput,
  newBook,
  readBook,
  settleDemoStep,
  type Fill,
} from "@/lib/demo/ledger";
import { HOUR } from "@/lib/market/types";
import { units } from "@/lib/payments/amount";
import { checkPlan } from "@/lib/strategy/schema";
import { promised, reached } from "@/lib/trade/orders";
import {
  drift,
  gather,
  getRest,
  join,
  levels,
  middle,
  perDay,
  summarize,
  type Bar,
} from "@/lib/trade/server";
import { findToken, listed, TOKENS } from "@/lib/trade/tokens";
import { checkAnswer, tradeInput } from "@/lib/trade/types";
import { px, signed } from "@/components/trade/parts";
import { StrKey } from "@stellar/stellar-sdk";

const start = 480_000 * HOUR;

const bar = (at: number, price: number, base: number, close = price): Bar => ({
  at: start + at * HOUR,
  trades: 2,
  base,
  counter: base * price,
  open: price,
  high: price * 1.1,
  low: price * 0.9,
  close,
});

const swap = (fill: Fill) =>
  checkPlan({
    capital: fill.amount,
    asset: fill.from,
    steps: [{ parent: 0, kind: "swap", size: "100%", target: fill.to, rate: "", term: "" }],
    widgets: [],
  });

describe("Tokens", () => {
  it("lists valid, distinct issuers", () => {
    const all = Object.entries(TOKENS);
    for (const [code, { issuer }] of all)
      expect(issuer === null ? code === "XLM" : StrKey.isValidEd25519PublicKey(issuer), code).toBe(
        true,
      );
    expect(new Set(all.map(([code, v]) => code + v.issuer)).size).toBe(all.length);
    expect(listed).not.toContain("USDC");
    expect(findToken("yxlm")).toBe("yXLM");
    expect(findToken("DOGE")).toBeUndefined();
  });
});

describe("Prices joined from both markets", () => {
  const xlm = [bar(0, 0.1, 1000), bar(1, 0.2, 1000)];
  it("weights each market by what traded and converts XLM at that hour", () => {
    const [first, second] = join([bar(0, 1, 100)], [bar(0, 20, 300), bar(1, 10, 50)], xlm);
    expect(first.price).toBeCloseTo((100 * 1 + 300 * 20 * 0.1) / 400, 9);
    expect(first.volume).toBeCloseTo(700, 6);
    expect(second.price).toBeCloseTo(2, 9);
  });
  it("takes the close as the latest price unless it is a stray fill", () => {
    expect(join([bar(0, 1, 100, 1.01)], [], xlm)[0].last).toBeCloseTo(1.01, 9);
    expect(join([bar(0, 1, 100, 1.6)], [], xlm)[0].last).toBeCloseTo(1, 9);
  });
  it("reports changes only over a period it has seen", () => {
    const now = start + 168 * HOUR,
      marks = join([bar(0, 1, 10), bar(143, 2, 10), bar(167, 3, 10)], [], xlm);
    const row = summarize("AQUA", marks, now);
    expect(row.price).toBe(3);
    expect(row.day).toBeCloseTo(50, 6);
    expect(row.week).toBeCloseTo(200, 6);
    expect(row.volume).toBeCloseTo(30, 6);
    expect(summarize("AQUA", marks.slice(2), now)).toMatchObject({ day: null, week: null });
    expect(summarize("AQUA", [], now)).toMatchObject({ price: null, spark: [] });
    expect(summarize("AQUA", marks, now, 4)).toMatchObject({ price: 4 });
    expect(summarize("AQUA", marks, now, 4).day).toBeCloseTo(100, 6);
    expect(summarize("AQUA", [], now, 4)).toMatchObject({ price: 4, day: null, volume: null });
  });
});

describe("Live prices for every token at once", () => {
  const row = (from: string, to: string, give: number, get: number, issuer?: string) => ({
    source_asset_type: "x",
    destination_asset_type: "x",
    source_amount: give,
    destination_amount: get,
    ...(from !== "XLM" && {
      source_asset_code: from,
      source_asset_issuer: issuer ?? TOKENS[from as "SHX"].issuer,
    }),
    ...(to !== "XLM" && {
      destination_asset_code: to,
      destination_asset_issuer: issuer ?? TOKENS[to as "SHX"].issuer,
    }),
  });
  it("takes the middle of the best price each way", () => {
    const spots = middle(
      [row("USDC", "XLM", 20, 199), row("USDC", "XLM", 20, 200), row("USDC", "SHX", 20, 20)],
      [row("XLM", "USDC", 202, 20), row("XLM", "USDC", 210, 20), row("SHX", "USDC", 40, 20)],
    );
    expect(spots.get("XLM")).toBeCloseTo((20 / 200 + 20 / 202) / 2, 9);
    expect(spots.has("SHX"), "a 100% gap has no fair middle").toBe(false);
  });
  it("ignores a token that only shares the code", () => {
    const fake = TOKENS.BLND.issuer;
    expect(
      middle([row("USDC", "SHX", 20, 20, fake)], [row("SHX", "USDC", 20, 20, fake)]).size,
    ).toBe(0);
  });
});

describe("Charts and order book", () => {
  it("gathers hours into aligned four-hour candles", () => {
    const rows = gather([bar(3, 2, 10), bar(4, 3, 10), bar(5, 5, 10)], 4 * HOUR);
    expect(rows).toHaveLength(2);
    expect(rows[1]).toEqual([start + 4 * HOUR, 3, 5.5, 2.7, 5, 80]);
  });
  it("turns bid sizes into the base token and merges equal prices", () => {
    const book = levels({
      bids: [
        { price: "0.5", amount: "10" },
        { price: "0.5", amount: "5" },
      ],
      asks: [
        { price: "0.6", amount: "10" },
        { price: "0.7", amount: "0" },
      ],
    });
    expect(book).toEqual({ bids: [[0.5, 30]], asks: [[0.6, 10]] });
  });
});

describe("Requests", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const send = (body: unknown) =>
    POST(
      new Request("http://127.0.0.1:3000/api/trade", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://127.0.0.1:3000",
          Host: "127.0.0.1:3000",
        },
        body: JSON.stringify(body),
      }),
    );
  it("refuses anything outside the list before calling a source", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    for (const bad of [
      { kind: "candles", asset: "DOGE", quote: "USDC", frame: "1h" },
      { kind: "candles", asset: "XLM", quote: "XLM", frame: "1h" },
      { kind: "quote", from: "XLM", to: "XLM", amount: "1" },
      { kind: "quote", from: "XLM", to: "USDC", amount: "-1" },
      { kind: "series", assets: ["XLM", "XLM"], days: 30 },
      { kind: "board", url: "http://x" },
      null,
    ])
      expect((await send(bad)).status, JSON.stringify(bad)).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("hides source errors", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("<secret>", { status: 500 })),
    );
    const response = await send({ kind: "book", asset: "SHX", quote: "USDC" });
    expect(response.status).toBe(502);
    expect(await response.text()).not.toContain("secret");
  });
  it("normalises amounts and rejects old answers", () => {
    expect(
      tradeInput.parse({ kind: "quote", from: "USDC", to: "BTC", amount: "1.50" }),
    ).toMatchObject({ amount: "1.5" });
    const book = { at: start, bids: [], asks: [] };
    expect(checkAnswer("book", book, start + 1000)).toEqual(book);
    expect(() => checkAnswer("book", book, start + HOUR)).toThrow();
  });
});

describe("Ticket orders in the demo wallet", () => {
  const buy: Fill = { from: "USDC", to: "BTC", amount: "100", received: "0.0020181", at: start },
    sell: Fill = {
      from: "BTC",
      to: "yXLM",
      amount: "0.0020181",
      received: "849.1234567",
      at: start,
    };
  const trade = (book = newBook(), fill = buy, at = start + 1000) =>
    settleDemoStep(book, fillInput(swap(fill), fill), 1, "batch", at);
  it("settles the exact quoted amounts, between any two tokens, and reads back", () => {
    const first = trade(),
      again = readBook(encodeBook(first));
    expect(balance(again.inventory, "USDC")).toBe(units("900"));
    expect(balance(again.inventory, "BTC")).toBe(units("0.0020181"));
    const second = readBook(
      encodeBook(
        trade({ ...again, runs: again.runs.map((r) => ({ ...r, closed: true })) } as never, sell),
      ),
    );
    expect(balance(second.inventory, "BTC")).toBe(0n);
    expect(balance(second.inventory, "yXLM")).toBe(units("849.1234567"));
  });
  it("refuses an old quote, a missing balance and a fill for another trade", () => {
    const fails = (run: () => unknown) => {
      try {
        run();
      } catch (e) {
        return e instanceof DemoError ? e.code : "other";
      }
      return "passed";
    };
    expect(fails(() => trade(undefined, undefined, start + HOUR))).toBe("stale");
    expect(fails(() => trade(undefined, sell))).toBe("funds");
    expect(
      fails(() =>
        settleDemoStep(
          newBook(),
          { ...fillInput(swap(buy), buy), fill: { ...buy, to: "ETH" } },
          1,
          "batch",
          start,
        ),
      ),
    ).toBe("missing");
  });
  it("knows when a waiting order is reached", () => {
    expect(reached({ side: "buy", price: 1 }, 0.99)).toBe(true);
    expect(reached({ side: "buy", price: 1 }, 1.01)).toBe(false);
    expect(reached({ side: "sell", price: 1 }, 1.01)).toBe(true);
  });
});

describe("Pages and AI blocks", () => {
  it("accepts the new blocks and only listed tokens", () => {
    expect(checkBlock({ id: "m", type: "market", title: "M" })).toMatchObject({
      sort: "volume",
      down: true,
      count: 8,
      assets: [],
    });
    expect(
      checkBlock({ id: "p", type: "price", title: "P", days: 180, assets: ["AQUA", "SHX"] }),
    ).toMatchObject({ assets: ["AQUA", "SHX"] });
    expect(checkBlock({ id: "p", type: "price", title: "P" })).toMatchObject({
      assets: ["XLM"],
      days: 30,
    });
    expect(
      checkBlock({ id: "s", type: "swap", title: "S", asset: "BTC", amount: 500 }),
    ).toMatchObject({ side: "buy", pay: "USDC" });
    for (const bad of [
      { type: "token", asset: "DOGE" },
      { type: "token", asset: "XLM", quote: "XLM" },
      { type: "swap", asset: "XLM", pay: "XLM", amount: 1 },
      { type: "swap", asset: "SHX", amount: 0 },
      { type: "price", assets: ["AQUA", "AQUA"] },
      { type: "token", asset: "SHX", price: 1 },
      { type: "token", asset: "SHX", view: "map" },
    ])
      expect(() => checkBlock({ id: "x", title: "X", ...bad }), JSON.stringify(bad)).toThrow();
  });
  it("shows prices of any size", () => {
    expect([49325.312, 1.06732, 0.11592, 0.000189878].map(px)).toEqual([
      "49,325.31",
      "1.0673",
      "0.1159",
      "0.0001899",
    ]);
    expect(px(undefined)).toBe("—");
    expect(signed(-2.5)).toBe("−2.50%");
  });
});

describe("What one sale leaves behind", () => {
  const DAY = 24 * HOUR,
    day = (at: number, price: number, base: number): Bar => ({
      ...bar(0, price, base),
      at: start + at * DAY,
    });
  afterEach(() => vi.unstubAllGlobals());
  it("averages thirty full days, quiet ones and both markets included", () => {
    const xlm = [day(-40, 0.1, 1), day(-1, 0.1, 1), day(0, 0.1, 1)];
    expect(
      perDay(
        [day(-1, 1, 300), day(-31, 1, 9000), day(0, 1, 9000)],
        [day(-2, 10, 300)],
        xlm,
        start + HOUR,
      ),
    ).toBeCloseTo((300 + 300 * 10 * 0.1) / 30, 6);
    expect(perDay([], [], xlm, start)).toBe(0);
  });
  it("reads a slow price from the middle of two weeks, so one odd fill does not set it", () => {
    const rows = Array.from(
      { length: 91 },
      (_, i) => [start + (i - 90) * DAY, i === 0 || i === 90 ? 9 : 1 + i / 1000] as const,
    );
    expect(drift(rows, start + HOUR)).toBeCloseTo((1.087 / 1.004 - 1) * 100, 1);
    expect(drift(rows.slice(60), start + HOUR)).toBeNull();
  });
  it("holds back tokens promised to orders that still wait", () => {
    const o = (
      side: "buy" | "sell",
      amount: string,
      price: number,
      asset: "USDY" | "AQUA" = "USDY",
    ) => ({ id: "x", at: 1, side, asset, pay: "USDC" as const, amount, price });
    const all = [
      o("sell", "8500", 1.2),
      o("sell", "100", 1.1),
      o("buy", "50", 1),
      o("sell", "7", 1, "AQUA"),
    ];
    expect(promised(all, "USDY", () => 1.15)).toBe(units("8500"));
    expect(promised(all, "USDY", () => undefined)).toBe(units("8600"));
  });
  const asset = (code: string) =>
    code === "XLM"
      ? { asset_type: "native" }
      : {
          asset_type: "credit_alphanum12",
          asset_code: code,
          asset_issuer: TOKENS[code as "USDC"].issuer,
        };
  const side = (prefix: string, code: string) =>
    Object.fromEntries(Object.entries(asset(code)).map(([k, v]) => [prefix + "_" + k, v]));
  const row = (from: string, to: string, give: string, get: string, ...via: string[]) => ({
    ...side("source", from),
    source_amount: give,
    ...side("destination", to),
    destination_amount: get,
    path: via.map(asset),
  });
  const horizon = (first: object[], next: Record<string, object[]>) =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        const u = new URL(url),
          from = u.searchParams.get("source_asset_code") ?? "XLM";
        if (u.pathname === "/order_book")
          return Response.json({
            bids: [],
            asks: [
              { price: "1.1533", amount: "7" },
              { price: "1.16", amount: "9" },
            ],
          });
        return Response.json({
          _embedded: { records: from === "USDY" ? first : (next[from] ?? []) },
        });
      }),
    );
  it("goes round the buyers the first sale used up", async () => {
    // The best way to XLM runs through USDC, the market that is already empty. Only direct first hops count.
    horizon(
      [
        row("USDY", "XLM", "8000.0000000", "19000", "USDC"),
        row("USDY", "XLM", "8000.0000000", "4500"),
        row("USDY", "PYUSD", "8000.0000000", "11"),
      ],
      {
        XLM: [row("XLM", "USDC", "4500.0000000", "520")],
        PYUSD: [row("PYUSD", "USDC", "11.0000000", "10.9")],
      },
    );
    expect(await getRest("USDY", "8000", "USDC")).toMatchObject({
      ask: 1.1533,
      detour: { received: "520", path: ["USDY", "XLM", "USDC"] },
    });
  });
  it("says when there is no other route, and never when the source did not answer", async () => {
    horizon([row("USDY", "XLM", "8001.0000000", "19000", "USDC")], {});
    expect((await getRest("USDY", "8001", "USDC")).detour).toBeNull();
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("", { status: 500 })),
    );
    await expect(getRest("USDY", "8002", "USDC")).rejects.toThrow("temporarily unavailable");
  });
});

describe("When the public server refuses", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  it("pauses only the refused kind of read, then asks again", async () => {
    vi.useFakeTimers({ now: start });
    const { HORIZON, request } = await import("@/lib/market/server/transport");
    const fetch = vi.fn(async (url: string) =>
      url.includes("trade_aggregations")
        ? new Response("", { status: 429 })
        : Response.json({ ok: true }),
    );
    vi.stubGlobal("fetch", fetch);
    const read = (path: string) => request(HORIZON + path, undefined, new AbortController().signal);
    await expect(read("/trade_aggregations?a=1")).rejects.toThrow("reached its limit");
    await expect(read("/trade_aggregations?a=2")).rejects.toThrow("reached its limit");
    expect(fetch).toHaveBeenCalledTimes(1);
    await expect(read("/paths/strict-send?a=1")).resolves.toEqual({ ok: true });
    vi.setSystemTime(start + 31_000);
    await expect(read("/trade_aggregations?a=3")).rejects.toThrow("reached its limit");
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
