import {
  Account,
  Address,
  Asset,
  Contract,
  Networks,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk/base";
import { describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/market/route";
import { HOUR, ISSUER, POOL, SAC } from "@/lib/market/types";
import { cached, request, rpc } from "@/lib/market/server/transport";
import { rates } from "@/lib/market/server/blend";
import { verifyFee } from "@/lib/market/server/fees";
import { bestQuote, pricesIn } from "@/lib/market/server/horizon";
import { normalizeRates, productId } from "@/lib/market/server/history";
import { hour } from "./market-fixtures";

const cfg = {
  decimals: 7,
  enabled: true,
  index: 1,
  util: 8_000_000,
  r_base: 300_000,
  r_one: 400_000,
  r_two: 1_200_000,
  r_three: 50_000_000,
};

const balance = {
  b_rate: 1_000_000_000_000n,
  d_rate: 1_000_000_000_000n,
  b_supply: 1000n,
  d_supply: 500n,
  ir_mod: 10_000_000n,
  last_time: BigInt(hour / 1000),
};

const iso = (time: number) => new Date(time).toISOString();

describe("Blend Fixed v2.1 reserve and history", () => {
  it("derives native and Circle token contracts from public network identifiers", () => {
    expect(Asset.native().contractId(Networks.PUBLIC)).toBe(SAC.XLM);
    expect(new Asset("USDC", ISSUER).contractId(Networks.PUBLIC)).toBe(SAC.USDC);
    expect(Asset.native().contractId(Networks.TESTNET)).not.toBe(SAC.XLM);
  });
  it.each([
    [0, "3", "0"],
    [500, "5.5", "2.2"],
    [800, "7", "4.48"],
    [875, "13", "9.1"],
    [950, "19", "14.44"],
    [975, "269", "209.82"],
    [1000, "519", "415.2"],
  ] as const)(
    "prices %i/1000 borrowed across both utilization kinks, net of 20% backstop",
    (used, borrow, supply) => {
      expect(rates(cfg, { ...balance, d_supply: BigInt(used) }, 2_000_000)).toEqual({
        last: hour,
        bRate: String(balance.b_rate),
        supply,
        borrow,
        utilization: used / 1000,
      });
    },
  );
  it("keeps the final slope outside the interest multiplier and checks reserve inputs", () => {
    expect(rates(cfg, { ...balance, d_supply: 975n, ir_mod: 20_000_000n }, 0).borrow).toBe("288");
    expect(rates(cfg, { ...balance, d_supply: 1100n }, 10_000_000)).toMatchObject({
      utilization: 1,
      supply: "0",
    });
    for (const bad of [{ enabled: false }, { util: 9_600_000 }, { decimals: 6 }, { r_two: -1 }])
      expect(() => rates({ ...cfg, ...bad }, balance, 0)).toThrow();
    expect(() => rates(cfg, balance, 10_000_001)).toThrow();
    expect(() => rates(cfg, { ...balance, b_supply: 0n }, 0)).toThrow();
  });
  const item = {
    asset: "USDC",
    productId: productId("USDC"),
    chainId: -1,
    protocol: "blend",
    hour: iso(hour),
    apy: { base: 0.125, fees: 0.025, net: 0.15, rewards: 0.05 },
    market: { supplyAssets: 2000, utilizationRate: 0.75, assetPriceUsd: 0.99987654 },
    quality: { status: "complete", firstSlot: iso(hour), lastSlot: iso(hour + 3_000_000) },
  };
  const decode = (items: unknown[], activatedAt = iso(hour), deactivatedAt: string | null = null) =>
    normalizeRates(
      {
        data: { productAvailability: [{ activatedAt, deactivatedAt }], supplyApyHourly: { items } },
      },
      "USDC",
      hour,
      hour + HOUR,
    );
  it("strips BLND incentives and rejects contradictory pool, APY and time evidence", () => {
    expect(decode([item])).toEqual([[hour, 0.1, false, 500, "0.9998765"]]);
    expect(
      decode([{ ...item, market: null, quality: { ...item.quality, status: "partial" } }]),
    ).toEqual([[hour, 0.1, true, null, null]]);
    for (const patch of [
      { asset: "XLM" },
      { chainId: 1 },
      { protocol: "aave" },
      { productId: productId("XLM") },
      { apy: { ...item.apy, net: 0.3 } },
      { hour: iso(hour - 1) },
      { quality: { ...item.quality, lastSlot: iso(hour + HOUR) } },
    ])
      expect(() => decode([{ ...item, ...patch }])).toThrow();
    expect(() => decode([item, item])).toThrow();
  });
  it("does not turn null supply APY, missing observations or delisted hours into yield", () => {
    expect(decode([{ ...item, apy: { ...item.apy, base: null } }])).toEqual([]);
    expect(decode([{ ...item, quality: { ...item.quality, firstSlot: null } }])).toEqual([]);
    expect(decode([item], iso(hour + 1))).toEqual([]);
    expect(decode([item], iso(hour), iso(hour + HOUR - 1))).toEqual([]);
    expect(decode([item], iso(hour), iso(hour + HOUR))).toHaveLength(1);
  });
});

describe("Stellar price and fee identity", () => {
  const record = {
    source_asset_type: "native",
    source_amount: "250.0000000",
    destination_asset_type: "credit_alphanum4",
    destination_asset_code: "USDC",
    destination_asset_issuer: ISSUER,
    destination_amount: "25.1",
    path: [],
  };
  const quote = (...records: unknown[]) =>
    bestQuote({ id: 1, amount: "250", from: "XLM" }, { _embedded: { records } });
  it("compares exact outputs for the requested send amount only", () => {
    expect(quote(record, { ...record, destination_amount: "25.1000001" }).received).toBe(
      "25.1000001",
    );
    expect(() => quote()).toThrow(/No Stellar path/);
    for (const patch of [
      { source_amount: "251" },
      { destination_asset_issuer: SAC.USDC },
      { destination_asset_code: "USDT" },
      { destination_asset_type: "native" },
      { source_asset_type: "credit_alphanum4" },
      { source_asset_issuer: ISSUER },
      { destination_amount: "0" },
      { destination_amount: "0.00000001" },
    ])
      expect(() => quote(record, { ...record, ...patch })).toThrow();
  });
  it("moves a candle to its completed hour and rejects zero-volume or duplicated bars", () => {
    const bar = {
      timestamp: String(hour),
      avg: "0.112",
      base_volume: "150",
      counter_volume: "16.8",
      trade_count: "1",
    };
    const read = (records: unknown[]) => pricesIn({ _embedded: { records } }, hour, hour + HOUR);
    expect(read([bar])).toEqual([[hour + HOUR, "0.112"]]);
    expect(() => read([bar, bar])).toThrow();
    for (const patch of [
      { avg: "0" },
      { base_volume: "0" },
      { counter_volume: "0" },
      { timestamp: String(hour + HOUR) },
      { trade_count: "0" },
    ])
      expect(() => read([{ ...bar, ...patch }])).toThrow();
  });
  it("links a successful charged transaction to the exact contract, operation, reserve, ledger and hash", () => {
    const envelope = (contract: string) =>
      new TransactionBuilder(new Account(ISSUER, "100"), {
        fee: "100",
        networkPassphrase: Networks.PUBLIC,
      })
        .addOperation(new Contract(contract).call("submit"))
        .setTimeout(0)
        .build();
    const sample = envelope(POOL);
    const tx = {
      successful: true,
      ledger: 200,
      hash: Buffer.from(sample.hash()).toString("hex"),
      fee_charged: "2096",
      created_at: iso(hour),
      envelope_xdr: sample.toXDR(),
    };
    const topic = [
      xdr.ScVal.scvSymbol("supply").toXdr("base64"),
      Address.fromString(SAC.USDC).toScVal().toXdr("base64"),
      "owner",
    ];
    const event = {
      contractId: POOL,
      type: "contract",
      ledger: tx.ledger,
      txHash: tx.hash,
      ledgerClosedAt: tx.created_at,
      topic,
    };
    expect(verifyFee(tx, event)).toMatchObject({
      asset: "USDC",
      fee: 2096,
      at: hour,
      ledger: 200,
      via: "pool",
    });
    const other = envelope(SAC.USDC);
    const wrapper = {
      ...tx,
      envelope_xdr: other.toXDR(),
      hash: Buffer.from(other.hash()).toString("hex"),
    };
    expect(() => verifyFee({ ...tx, envelope_xdr: wrapper.envelope_xdr }, event)).toThrow();
    expect(verifyFee(wrapper, { ...event, txHash: wrapper.hash }).via).toBe("wrapper");
    for (const patch of [
      { successful: false },
      { fee_charged: "0" },
      { ledger: 201 },
      { hash: "b".repeat(64) },
      { created_at: iso(hour + 1000) },
    ])
      expect(() => verifyFee({ ...tx, ...patch }, event)).toThrow();
    for (const patch of [
      { contractId: SAC.XLM },
      { topic: ["borrow", ...topic.slice(1)] },
      { topic: [topic[0], "unknown", "owner"] },
    ])
      expect(() => verifyFee(tx, { ...event, ...patch })).toThrow();
  });
});

describe("Market service limits", () => {
  const send = (body: unknown, headers: Record<string, string> = {}) =>
    POST(
      new Request("http://localhost:3401/api/market", {
        method: "POST",
        body: JSON.stringify(body),
        headers: {
          Origin: "http://localhost:3401",
          "Content-Type": "application/json",
          ...headers,
        },
      }),
    );
  it("rejects cross-origin, oversized and free-form requests before any outbound read", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const req = { kind: "history", days: 30, assets: ["USDC"] };
    expect((await send(req, { Origin: "https://other.invalid" })).status).toBe(403);
    expect((await send(req, { "Sec-Fetch-Site": "cross-site" })).status).toBe(403);
    expect((await send(req, { "Content-Type": "text/plain" })).status).toBe(415);
    const q = { id: 1, amount: "100", from: "USDC" };
    for (const body of [
      "a".repeat(1800),
      { ...req, days: 31 },
      { ...req, assets: ["USDC", "USDC"] },
      { ...req, assets: ["BTC"] },
      { ...req, wallet: "address" },
      { ...req, url: "https://other.invalid" },
      { ...req, text: "prompt" },
      { kind: "sign" },
      { kind: "fees", blend: "true" },
      { kind: "live", blend: false, quotes: [q, q] },
      { kind: "live", blend: false, quotes: [{ ...q, amount: "0" }] },
    ])
      expect((await send(body)).status).toBe(400);
    expect(fetch).not.toHaveBeenCalled();
  });
  it("limits upstream output and rejects RPC errors and redirects", async () => {
    const mock = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ huge: "a".repeat(1000) }))
      .mockResolvedValueOnce(Response.json({ id: 1, error: { code: -1 }, result: {} }))
      .mockResolvedValueOnce(new Response("", { status: 302 }));
    vi.stubGlobal("fetch", mock);
    const signal = new AbortController().signal;
    await expect(request("https://example.invalid", undefined, signal, 200)).rejects.toThrow();
    await expect(rpc("getHealth", {}, signal)).rejects.toThrow();
    await expect(request("https://example.invalid", undefined, signal)).rejects.toThrow();
    expect(mock.mock.calls[0][1]).toMatchObject({ redirect: "error", cache: "no-store" });
  });
  it("shares inflight work, expires data, evicts by capacity and retries failed calls", async () => {
    const now = vi.spyOn(Date, "now").mockReturnValue(hour);
    const read = cached<number>(1000, 100, 1);
    const load = vi
      .fn()
      .mockResolvedValueOnce(1)
      .mockRejectedValueOnce(Error("lost source"))
      .mockResolvedValue(2);
    expect(await Promise.all([read("A", load), read("A", load)])).toEqual([1, 1]);
    expect(load).toHaveBeenCalledTimes(1);
    now.mockReturnValue(hour + 1001);
    await expect(read("A", load)).rejects.toThrow("lost source");
    expect(await read("A", load)).toBe(2);
    await read("B", load);
    await read("A", load);
    expect(load).toHaveBeenCalledTimes(5);
  });
  it("returns an explained failure and does not send any private data or serve a fake quote", async () => {
    const mock = vi.fn().mockRejectedValue(new Error("hidden provider message"));
    vi.stubGlobal("fetch", mock);
    const response = await send({
      kind: "live",
      blend: false,
      quotes: [{ id: 2, amount: "56", from: "USDC" }],
    });
    expect(response.status).toBe(502);
    expect(response.headers.get("cache-control")).toBe("no-store");
    const message = (await response.json()).message;
    expect(message).toMatch(/Stellar paths/);
    expect(message).not.toContain("hidden provider");
    expect(mock).toHaveBeenCalledOnce();
    const url = new URL(mock.mock.calls[0][0]);
    expect(url.origin + url.pathname).toBe("https://horizon.stellar.org/paths/strict-send");
    expect(url.searchParams.get("source_asset_issuer")).toBe(ISSUER);
    expect(url.searchParams.get("source_amount")).toBe("56");
    expect(url.searchParams.get("destination_assets")).toBe("native");
  });
});
