import { Keypair, Transaction, TransactionBuilder, Networks } from "@stellar/stellar-sdk/base";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { checkBlock } from "@/lib/canvas/blocks";
import { units } from "@/lib/payments/amount";
import { deep, fillFor, fill, priceFor, trade, tradeFor } from "@/lib/settlement/direct";
import { fundFor, laterShare, plain } from "@/lib/settlement/fund";
import * as ledger from "@/lib/settlement/ledger";
import * as market from "@/lib/settlement/blend";
import { createRuns } from "@/lib/settlement/runs";
import type { Runtime } from "@/lib/settlement/service";
import { build, sampleDesk } from "@/lib/sim/desk";
import { nowSeconds, testnet } from "@/lib/stellar/network";

const submit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/settlement/submission", async (real) => ({ ...(await real<object>()), submit }));

const issuer = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56",
  source = Keypair.random().publicKey(),
  assets = ledger.pair(issuer),
  signal = new AbortController().signal;

const leg = (id: string, kind: string, ...from: [string, number][]) => ({
  id,
  kind,
  from: from.map(([id, share]) => ({ id, share })),
});

const nodesOf = (amount: number, asset: string, legs: object[]) =>
  build(
    checkBlock({ id: "s", type: "strategy", title: "S", amount, asset, legs }) as Parameters<
      typeof build
    >[0],
    sampleDesk,
  );

const hold = (amount: number) => nodesOf(amount, "USDC", [leg("lend", "supply", ["wallet", 100])]);

/** Bets on a fall: the borrowed XLM is sold for USDC, out of the same offers the capital came from. */
const fall = (amount: number) =>
  nodesOf(amount, "USDC", [
    leg("lend", "supply", ["wallet", 100]),
    leg("loan", "borrow", ["lend", 50]),
    leg("sell", "buy", ["loan", 100]),
  ]);

const level = (n: number, d: number, amount: string) => ({
  price_r: { n: BigInt(n), d: BigInt(d) },
  amount,
});

// What Testnet sold on 28 December 2026: 60.55 USDC at one price, and a small pool.
const offers = { asks: [{ price_r: { n: 10_000_000, d: 1_152_856 }, amount: "60.5521686" }] },
  pool = {
    fee_bp: 30,
    reserves: [
      { asset: "native", amount: "704.4599417" },
      { asset: "USDC:" + issuer, amount: "81.4583930" },
    ],
  };

let view: ledger.View, kind: "disposable" | "varial", book: object, pools: object[];
const signer = () => ({ kind, source, check: vi.fn(async () => {}), sign: vi.fn() });

const io: Runtime = {
  connect: async () => signer(),
  source: async () => source,
  throwaway: () => kind === "disposable",
  store: vi.fn(),
  issuer: async () => issuer,
  exclusive: (work) => work(),
};

const funds = (xlm: string, usdc = "0", trust = false) => {
  view = {
    source,
    assets,
    sequence: 1n,
    reserve: units("0.5"),
    bid: 100n,
    closed: nowSeconds(),
    canOpen: true,
    recipients: new Map(),
    funds: {
      XLM: units(xlm),
      USDC: units(usdc, true),
      room: trust ? units("1000000") : 0n,
      trust,
      authorized: trust,
    },
  };
};

const fund = (nodes: ReturnType<typeof hold>) => fundFor(io, { nodes, terms: sampleDesk }, signal);

beforeEach(() => {
  funds("9999");
  kind = "disposable";
  book = offers;
  pools = [pool];
  submit.mockReset().mockResolvedValue({ hash: "swapped" });
  vi.spyOn(ledger, "snapshot").mockImplementation(async () => view);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      Response.json(String(url).includes("/order_book") ? book : { _embedded: { records: pools } }),
    ),
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("prices an exact amount from the offers and from the pool", () => {
  const asks = [level(5, 1, "100.0000000"), level(6, 1, "100.0000000")];
  expect(fillFor(asks, units("150"))).toBe(units("800"));
  expect(fill(asks, units("800"))).toBe(units("150"));
  expect(fillFor(asks, units("201"))).toBeUndefined();
  const paid = tradeFor(units("10"), units("5000"), units("1000"))!;
  expect(trade(paid, units("5000"), units("1000"))).toBeGreaterThanOrEqual(units("10"));
  expect(trade(paid - 10n, units("5000"), units("1000"))).toBeLessThan(units("10"));
  expect(tradeFor(units("1000"), units("5000"), units("1000"))).toBeUndefined();
  expect(priceFor({ asks, held: [[units("5000"), units("1000")]] }, units("10"))).toBe(units("50"));
  expect(priceFor({ asks: [], held: [] }, units("10"))).toBeUndefined();
});

it("counts only what is sold near the best price", () => {
  expect(
    deep({
      asks: [level(5, 1, "40.0000000"), level(51, 10, "20.0000000"), level(9, 1, "5000.0000000")],
      held: [],
    }),
  ).toEqual({ depth: units("60"), price: 5 });
  expect(deep({ asks: [], held: [[0n, 0n]] })).toEqual({ depth: 0n });
});

it("offers a round figure that never exceeds the limit", () => {
  expect([30.27, 20.9, 9.96, 1234, 1, 0.7, 0].map(plain)).toEqual([30, 20, 9.9, 1200, 1, 0, 0]);
});

it("buys the USDC a throwaway wallet lacks, in one transaction that also opens the line", async () => {
  expect(await fund(hold(30))).toEqual({ ready: true, hash: "swapped" });
  const tx = TransactionBuilder.fromXdr(
    submit.mock.calls[0][1].unsigned,
    Networks.TESTNET,
  ) as Transaction;
  expect(tx.operations.map((o) => o.type)).toEqual(["changeTrust", "pathPaymentStrictReceive"]);
  const swap = tx.operations[1] as Extract<
    Transaction["operations"][number],
    { type: "pathPaymentStrictReceive" }
  >;
  expect(swap).toMatchObject({ destination: source, destAmount: "30.0000000", path: [] });
  // 30 USDC at 8.674 XLM, and one percent of room.
  expect(Number(swap.sendMax)).toBeCloseTo(30 * 8.67411 * 1.01, 1);
});

it("buys only the part that is missing, and nothing when the capital is there", async () => {
  funds("5000", "12", true);
  await fund(hold(30));
  const tx = TransactionBuilder.fromXdr(
    submit.mock.calls[0][1].unsigned,
    Networks.TESTNET,
  ) as Transaction;
  expect(tx.operations).toMatchObject([
    { type: "pathPaymentStrictReceive", destAmount: "18.0000000" },
  ]);
  submit.mockClear();
  funds("5000", "30", true);
  expect(await fund(hold(30))).toEqual({ ready: true });
  expect(submit).not.toHaveBeenCalled();
});

it("names the most Testnet can fund instead of buying at a bad price", async () => {
  expect(await fund(hold(1000))).toEqual({ ready: false, coin: "USDC", most: 30, market: true });
  // This one sells borrowed XLM later, so it leaves room for that.
  const share = laterShare(fall(1000), sampleDesk),
    most = plain(60.5521686 / 2 / (1 + share));
  expect(share).toBeGreaterThan(0.3);
  expect(await fund(fall(1000))).toEqual({ ready: false, coin: "USDC", most, market: true });
  expect(submit).not.toHaveBeenCalled();
  expect(await fund(fall(most))).toMatchObject({ ready: true });
});

it("says so when nothing is on sale, or when the wallet has too little XLM", async () => {
  book = { asks: [] };
  pools = [];
  expect(await fund(hold(30))).toEqual({ ready: false, coin: "USDC", most: 0, market: true });
  book = offers;
  funds("100");
  expect(await fund(hold(30))).toEqual({ ready: false, coin: "USDC", most: 10, market: false });
  expect(submit).not.toHaveBeenCalled();
});

it("never swaps in a wallet that belongs to someone", async () => {
  kind = "varial";
  funds("9999", "12.34", true);
  expect(await fund(hold(30))).toEqual({ ready: false, coin: "USDC", most: 12, market: false });
  expect(await fund(hold(12))).toEqual({ ready: true });
  expect(submit).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
});

it("keeps some XLM for fees when the capital is XLM", async () => {
  const sell = (amount: number) => nodesOf(amount, "XLM", [leg("lend", "supply", ["wallet", 100])]);
  expect(await fund(sell(50_000))).toEqual({
    ready: false,
    coin: "XLM",
    most: 9900,
    market: false,
  });
  expect(await fund(sell(9900))).toEqual({ ready: true });
});

it("counts the swap in the dry run, or names the same limit", async () => {
  vi.spyOn(testnet, "getNetwork").mockResolvedValue({
    passphrase: Networks.TESTNET,
    protocolVersion: "30",
    friendbotUrl: "",
  });
  vi.spyOn(market, "verifyPool").mockResolvedValue(undefined);
  vi.spyOn(market, "blendPrices").mockResolvedValue({ XLM: 0.12, USDC: 1 });
  vi.spyOn(market, "readContract").mockImplementation(async (_v, _id, name, asset) => {
    if (name === "get_config") return { bstop_rate: 1000000 };
    const { scValToNative } = await import("@stellar/stellar-sdk/base"),
      token = scValToNative(asset);
    return {
      asset: token,
      config: {
        enabled: true,
        index: token === market.BLEND.XLM ? 0 : 3,
        decimals: 7,
        util: 7000000,
        max_util: 9500000,
        r_base: 100,
        r_one: 100,
        r_two: 100,
        r_three: 100,
        c_factor: 9000000,
        l_factor: 9500000,
      },
      data: {
        b_rate: 1000000000000n,
        d_rate: 1000000000000n,
        b_supply: units("1000"),
        d_supply: units("10"),
        ir_mod: 10000000n,
        last_time: 1n,
      },
    };
  });
  const direct = vi.mocked(fetch).getMockImplementation()!;
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string) =>
      String(url).includes("/paths/")
        ? Response.json({
            _embedded: {
              records: [
                {
                  source_asset_type: "native",
                  source_amount: "1.0000000",
                  destination_asset_type: "credit_alphanum4",
                  destination_asset_code: "USDC",
                  destination_asset_issuer: issuer,
                  destination_amount: "0.115",
                  path: [],
                },
              ],
            },
          })
        : direct(url),
    ),
  );
  const runs = createRuns(io),
    dry = (amount: number) => runs.preview({ nodes: hold(amount) }, signal);
  expect((await dry(1000)).problem).toMatchObject({
    code: "funds",
    short: { coin: "USDC", most: 30, market: true },
  });
  funds("9999");
  const ready = await dry(30);
  expect(ready.problem).toBeUndefined();
  expect(ready.receipts.map((r) => r.id)).toEqual(["lend"]);
  expect(submit).not.toHaveBeenCalled();
});
