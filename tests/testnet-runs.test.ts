import { Keypair } from "@stellar/stellar-sdk/base";
import { beforeEach, expect, it, vi } from "vitest";
import { checkBlock } from "@/lib/canvas/blocks";
import { units } from "@/lib/payments/amount";
import * as blend from "@/lib/settlement/blend";
import * as ledger from "@/lib/settlement/ledger";
import { quote } from "@/lib/settlement/payments";
import { buildRun, settled } from "@/lib/settlement/runs";
import { missingOnTestnet, nextGroup, signatures } from "@/lib/settlement/strategy";
import { build, sampleDesk } from "@/lib/sim/desk";
import { nowSeconds } from "@/lib/stellar/network";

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

const loop = nodesOf(100, "XLM", [
  leg("lend", "supply", ["wallet", 100]),
  leg("loan", "borrow", ["lend", 50]),
  leg("more", "buy", ["loan", 100]),
  leg("again", "supply", ["more", 100]),
]);

const view = (usdc = "0"): ledger.View => ({
  source,
  assets,
  sequence: 1n,
  reserve: units("0.5"),
  bid: 100n,
  closed: nowSeconds(),
  canOpen: true,
  recipients: new Map(),
  funds: {
    XLM: units("1000"),
    USDC: units(usdc, true),
    room: units("1000000"),
    trust: true,
    authorized: true,
  },
});

const route = (path: object[], out: string, amount: string) => ({
  source_asset_type: "native",
  source_amount: amount,
  destination_asset_type: "credit_alphanum4",
  destination_asset_code: "USDC",
  destination_asset_issuer: issuer,
  destination_amount: out,
  path,
});

beforeEach(() => {
  vi.restoreAllMocks();
  // Blend values XLM at 0.42 USDC here, whatever the market says.
  vi.spyOn(blend, "blendPrices").mockResolvedValue({ XLM: 0.42, USDC: 1 });
});

it("groups steps the way one signature can cover them", () => {
  expect(nextGroup(loop, 0, false).map((n) => n.id)).toEqual(["lend", "loan"]);
  expect(nextGroup(loop, 2, false).map((n) => n.id)).toEqual(["more"]);
  expect(nextGroup(loop, 3, false).map((n) => n.id)).toEqual(["again"]);
  expect(nextGroup(loop, 0, true).map((n) => n.id)).toEqual(["lend"]);
  expect([0, 2, 3, 4].map((done) => signatures(loop, done))).toEqual([3, 2, 1, 0]);
});

it("keeps strategies with other tokens off Testnet", () => {
  expect(missingOnTestnet(loop)).toEqual([]);
  expect(
    missingOnTestnet(
      nodesOf(100, "USDC", [
        { ...leg("btc", "buy", ["wallet", 50]), to: "BTC" },
        { ...leg("aqua", "dca", ["wallet", 50]), to: "AQUA", times: 4 },
      ]),
    ),
  ).toEqual(["BTC", "AQUA"]);
});

it("sizes a loan at Blend's own price", async () => {
  const call = vi.spyOn(blend, "submitCall"),
    stop = new Error("built");
  // What follows needs the network, so stop right after the request is built.
  const { testnet } = await import("@/lib/stellar/network");
  vi.spyOn(testnet, "getLedgerEntries").mockRejectedValue(stop);
  vi.spyOn(testnet, "simulateTransaction").mockRejectedValue(stop);
  await expect(buildRun(view(), loop, [], false, signal)).rejects.toBeDefined();
  expect(call).toHaveBeenCalledTimes(1);
  expect(call.mock.calls[0][1]).toEqual([
    { kind: "lend", asset: "XLM", input: units("100"), collateral: true },
    { kind: "borrow", asset: "USDC", input: units("21"), collateral: false },
  ]);
});

it("opens the wallet to USDC before a USDC loan", async () => {
  const closed = view();
  Object.assign(closed.funds, { trust: false, authorized: false, room: 0n });
  const { tx, setup, planned } = await buildRun(closed, loop, [], false, signal);
  expect(setup).toBe(true);
  expect(planned).toEqual([]);
  expect(tx.operations.map((o) => o.type)).toEqual(["changeTrust"]);
});

it("ignores a detour that pays far more than the direct market", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        _embedded: {
          records: [
            route(
              [{ asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: source }],
              "65962",
              "50.0000000",
            ),
            route([], "9.9", "50.0000000"),
          ],
        },
      }),
    ),
  );
  expect((await quote(assets.XLM, assets.USDC, units("50"), signal)).output).toBe(units("9.9"));
});

it("feeds later steps the minimum, then records what was really paid", async () => {
  const nodes = nodesOf(100, "XLM", [
    leg("sell", "buy", ["wallet", 50]),
    leg("cash", "keep", ["sell", 100]),
  ]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ _embedded: { records: [route([], "10.0000000", "50.0000000")] } }),
    ),
  );
  const { tx, planned, swapped } = await buildRun(view(), nodes, [], false, signal);
  expect(tx.operations).toHaveLength(1);
  expect(tx.operations[0]).toMatchObject({
    type: "pathPaymentStrictSend",
    sendAmount: "50.0000000",
    destMin: "9.9500000",
  });
  expect(planned[0].out).toBe(9.95);
  const hash = "a".repeat(64),
    done = settled(
      planned,
      swapped,
      { hash, ledger: 1, at: 5, feeXlm: "0.00001", received: "10" },
      [],
    );
  expect(done[0]).toMatchObject({
    hash,
    at: 5,
    out: 10,
    changes: [
      { coin: "XLM", amount: -50 },
      { coin: "USDC", amount: 10 },
    ],
  });
  expect(() => settled(planned, swapped, { hash, ledger: 1, at: 5, feeXlm: "0" }, [])).toThrow();
});

it("does not start with less than the whole capital", async () => {
  const nodes = nodesOf(80, "USDC", [
      leg("lend", "supply", ["wallet", 60]),
      leg("cash", "keep", ["wallet", 40]),
    ]),
    call = vi.spyOn(blend, "submitCall");
  await expect(buildRun(view("63"), nodes, [], false, signal)).rejects.toMatchObject({
    code: "funds",
  });
  expect(call).not.toHaveBeenCalled();
});

it("refuses to spend more than the wallet has", async () => {
  const nodes = nodesOf(5000, "XLM", [leg("sell", "buy", ["wallet", 100])]);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({ _embedded: { records: [route([], "900", "5000.0000000")] } }),
    ),
  );
  await expect(buildRun(view(), nodes, [], false, signal)).rejects.toMatchObject({ code: "funds" });
});

it("submits both supply sources and sizes the loan from their sum", async () => {
  const nodes = nodesOf(100, "XLM", [
    leg("a", "buy", ["wallet", 60]),
    leg("b", "buy", ["a", 100]),
    leg("s", "supply", ["wallet", 40], ["b", 100]),
    leg("loan", "borrow", ["s", 50]),
  ]);
  const call = vi.spyOn(blend, "submitCall");
  vi.spyOn(blend, "simulated").mockRejectedValue(new Error("stop"));
  await expect(
    buildRun(
      view(),
      nodes,
      ["a", "b"].map((id) => ({ id, at: 1, changes: [], out: 50 })),
      false,
      signal,
    ),
  ).rejects.toThrow("stop");
  expect(call.mock.calls[0][1].map((m) => m.input)).toEqual([units("90"), units("18.9")]);
});

it("marks a missing deposit effect as estimated, and uses the effect when present", () => {
  const planned = [
    {
      id: "lp",
      at: 1,
      out: 0,
      changes: [
        { coin: "XLM", place: "pool", amount: 25 },
        { coin: "USDC", place: "pool", amount: 5 },
      ],
    },
  ] as const;
  const seed = JSON.parse(JSON.stringify(planned)),
    receipt = { hash: "a".repeat(64), ledger: 10, feeXlm: "0.01", at: 2 };
  expect(settled(seed, [], receipt, [])[0].estimated).toBe(true);
  const [actual] = settled(seed, [], receipt, [{ XLM: "24.99", USDC: "5" }]);
  expect(actual.estimated).toBeUndefined();
  expect(actual.changes[0].amount).toBe(-24.99);
});

it("previews setup and stops before a loan over max utilisation without requesting a signature", async () => {
  const { testnet } = await import("@/lib/stellar/network");
  const { createRuns } = await import("@/lib/settlement/runs");
  const connect = vi.fn(),
    send = vi.spyOn(testnet, "sendTransaction");
  vi.spyOn(testnet, "getNetwork").mockResolvedValue({
    passphrase: "Test SDF Network ; September 2015",
    protocolVersion: "30",
    friendbotUrl: "",
  });
  vi.spyOn(ledger, "snapshot").mockImplementation(async () => {
    const v = view();
    v.funds.trust = v.funds.authorized = false;
    return v;
  });
  vi.spyOn(blend, "verifyPool").mockResolvedValue(undefined);
  vi.spyOn(blend, "readContract").mockImplementation(async (_v, _id, name, asset) => {
    if (name === "get_config") return { bstop_rate: 1000000 };
    const { scValToNative } = await import("@stellar/stellar-sdk/base");
    const token = scValToNative(asset);
    return {
      asset: token,
      config: {
        enabled: true,
        index: token === blend.BLEND.XLM ? 0 : 3,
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
        d_supply: units("948.5"),
        ir_mod: 10000000n,
        last_time: 1n,
      },
    };
  });
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ _embedded: { records: [route([], "0.2", "1.0000000")] } })),
  );
  const sourceOf = vi.fn(async () => source);
  const runs = createRuns({
    connect,
    source: sourceOf,
    store: vi.fn(),
    issuer: async () => issuer,
    exclusive: (work) => work(),
  });
  expect(await runs.terms(signal)).toMatchObject({ price: 0.2, oracle: 0.42 });
  expect(sourceOf).not.toHaveBeenCalled();
  const result = await runs.preview({ nodes: loop }, signal);
  expect(result).toMatchObject({
    setup: true,
    groups: [["lend", "loan"]],
    problem: { code: "liquidity", coin: "USDC", available: "1.5", id: "loan" },
  });
  expect(result.receipts.map((r) => r.id)).toEqual(["lend"]);
  expect(connect).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});
