import { afterEach, expect, it, vi } from "vitest";
import { decimal, units } from "@/lib/payments/amount";
import { direct, fill, trade } from "@/lib/settlement/direct";
import { CIRCLE, pair } from "@/lib/settlement/ledger";
import { quote } from "@/lib/settlement/payments";

const { XLM, USDC } = pair(CIRCLE),
  signal = new AbortController().signal;

const level = (n: number, d: number, amount: string) => ({
  price_r: { n: BigInt(n), d: BigInt(d) },
  amount,
});

const pool = (xlm: string, usdc: string) => ({
  _embedded: {
    records: [
      {
        fee_bp: 30,
        reserves: [
          { asset: "native", amount: xlm },
          { asset: "USDC:" + CIRCLE, amount: usdc },
        ],
      },
    ],
  },
});

const asks = (...rows: [number, number, string][]) => ({
  asks: rows.map(([n, d, amount]) => ({ price_r: { n, d }, amount })),
});

const detour = {
  source_asset_type: "credit_alphanum4",
  source_asset_code: "USDC",
  source_asset_issuer: CIRCLE,
  destination_asset_type: "native",
  source_amount: "21.0000000",
  destination_amount: "8598.6476458",
  path: [{ asset_type: "credit_alphanum4", asset_code: "mZAR", asset_issuer: CIRCLE }],
};

function network(book: object, pools: object, routes: object[] = []) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string | URL | Request) => {
      const at = String(url instanceof Request ? url.url : url);
      return Response.json(
        at.includes("/order_book")
          ? book
          : at.includes("/liquidity_pools")
            ? pools
            : { _embedded: { records: routes } },
      );
    }),
  );
}

afterEach(() => vi.unstubAllGlobals());

it("walks the offers in order and refuses a trade they cannot take whole", () => {
  const book = [level(1, 5, "100.0000000"), level(1, 4, "100.0000000")];
  expect(fill(book, units("10"))).toBe(units("50"));
  expect(fill(book, units("30"))).toBe(units("140"));
  expect(fill(book, units("45"))).toBe(units("200"));
  expect(fill(book, units("45.0000001"))).toBeUndefined();
  expect(fill([], units("1"))).toBeUndefined();
});

it("matches what Testnet quoted for a pool on 27 December 2026", () => {
  expect(decimal(trade(units("100"), units("2462.0009219"), units("60.0958541")))).toBe(
    "2.3388978",
  );
  expect(trade(units("1"), 0n, 0n)).toBe(0n);
});

it("takes the better of the book and the pool", async () => {
  network(asks([1, 5, "1000.0000000"]), pool("10000.0000000", "1000.0000000"));
  expect(await direct(USDC, XLM, units("10"), signal)).toBe(
    trade(units("10"), units("1000"), units("10000")),
  );
  network(asks([1, 20, "1000.0000000"]), pool("10000.0000000", "1000.0000000"));
  expect(await direct(USDC, XLM, units("10"), signal)).toBe(units("200"));
});

it("uses the pair’s own market when Horizon lists only detours", async () => {
  network(asks([1, 5, "1000.0000000"]), { _embedded: { records: [] } }, [detour]);
  const found = await quote(USDC, XLM, units("21"), signal);
  expect(found).toEqual({ path: [], output: units("105") });
});

it("keeps a detour only when the pair has no market, and stops when there is nothing", async () => {
  network(asks(), { _embedded: { records: [] } }, [detour]);
  expect((await quote(USDC, XLM, units("21"), signal)).path).toHaveLength(1);
  network(asks(), { _embedded: { records: [] } });
  await expect(quote(USDC, XLM, units("21"), signal)).rejects.toMatchObject({ code: "changed" });
});
