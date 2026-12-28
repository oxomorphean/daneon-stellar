import type { Asset } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { amount, horizon } from "./ledger";

const level = z.object({
  price_r: z.object({ n: z.coerce.bigint().positive(), d: z.coerce.bigint().positive() }),
  amount: z.string(),
});

const book = z.object({ asks: z.array(level).max(200) });

const pools = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          fee_bp: z.literal(30),
          reserves: z.array(z.object({ asset: z.string(), amount: z.string() })).length(2),
        }),
      )
      .max(10),
  }),
});

/** What the offers alone pay for `input`, or nothing when they cannot take all of it. An offer’s size is in the asset sold. */
export function fill(asks: z.infer<typeof level>[], input: bigint) {
  let left = input,
    out = 0n;
  for (const {
    price_r: { n, d },
    amount: size,
  } of asks) {
    const has = amount(size),
      cost = (has * n + d - 1n) / d;
    if (cost >= left) return out + (left * d) / n;
    left -= cost;
    out += has;
  }
}

/** Constant product after the 0.30% fee, rounded down like the network does. */
export function trade(input: bigint, x: bigint, y: bigint) {
  return x > 0n && y > 0n ? (y * input * 9970n) / (x * 10_000n + input * 9970n) : 0n;
}

/** What `output` costs from the offers alone, rounded up, or nothing when they hold less. */
export function fillFor(asks: z.infer<typeof level>[], output: bigint) {
  let left = output,
    paid = 0n;
  for (const {
    price_r: { n, d },
    amount: size,
  } of asks) {
    const has = amount(size),
      take = has < left ? has : left;
    paid += (take * n + d - 1n) / d;
    left -= take;
    if (!left) return paid;
  }
}

/** What `output` costs from a pool holding `x` and `y`. */
export const tradeFor = (output: bigint, x: bigint, y: bigint) =>
  x > 0n && y > output ? (x * output * 10_000n) / ((y - output) * 9970n) + 1n : undefined;

const side = (name: string, asset: Asset): Record<string, string> =>
  asset.isNative()
    ? { [name + "_asset_type"]: "native" }
    : {
        [name + "_asset_type"]: asset.getAssetType(),
        [name + "_asset_code"]: asset.code,
        [name + "_asset_issuer"]: asset.issuer!,
      };

const label = (asset: Asset) => (asset.isNative() ? "native" : asset.toString());

/**
 * The pair’s own market. Horizon lists only the few best routes, so detours through stray
 * offers can push the direct one off its list. Stellar fills one hop from the book or from the pool, whichever pays more.
 */
export async function direct(
  from: Asset,
  to: Asset,
  input: bigint,
  signal: AbortSignal,
): Promise<bigint> {
  const { asks, held } = await marketOf(from, to, signal);
  return [fill(asks, input) ?? 0n, ...held.map(([x, y]) => trade(input, x, y))].reduce((a, b) =>
    a > b ? a : b,
  );
}

export type Direct = {
  asks: z.infer<typeof level>[];
  /** What each pool holds of what is paid and what is bought. */
  held: [x: bigint, y: bigint][];
};

export async function marketOf(from: Asset, to: Asset, signal: AbortSignal): Promise<Direct> {
  const [offers, pool] = await Promise.all([
    horizon(
      "/order_book?" +
        new URLSearchParams({ ...side("selling", to), ...side("buying", from), limit: "200" }),
      signal,
    ),
    horizon(
      "/liquidity_pools?" + new URLSearchParams({ reserves: [from, to].map(label).join(",") }),
      signal,
    ),
  ]);
  const held = pools.parse(pool)._embedded.records.map((r) => {
    const of = (asset: Asset) =>
      amount(r.reserves.find((x) => x.asset === label(asset))?.amount ?? "0");
    return [of(from), of(to)] as [bigint, bigint];
  });
  return { asks: book.parse(offers).asks, held };
}

/** The cheaper of the book and the pool for exactly `output`. */
export function priceFor({ asks, held }: Direct, output: bigint) {
  return [fillFor(asks, output), ...held.map(([x, y]) => tradeFor(output, x, y))].reduce(
    (a, b) => (a === undefined || (b !== undefined && b < a) ? b : a),
    undefined,
  );
}

/** How much one hop sells before it costs `drift` percent more than the best price, and that price. */
export function deep({ asks, held }: Direct, drift = 3): { depth: bigint; price?: number } {
  const rate = (a: Direct["asks"][number]) => Number(a.price_r.n) / Number(a.price_r.d),
    pools = held.filter(([x, y]) => x > 0n && y > 0n);
  const best = Math.min(
    ...asks.slice(0, 1).map(rate),
    ...pools.map(([x, y]) => Number(x) / Number(y) / 0.997),
  );
  if (!Number.isFinite(best)) return { depth: 0n };
  const most = best * (1 + drift / 100),
    offers = asks.filter((a) => rate(a) <= most).reduce((sum, a) => sum + amount(a.amount), 0n);
  const left = pools.map(([x, y]) => y - BigInt(Math.ceil(Number(x) / 0.997 / most)));
  return { depth: [offers, ...left].reduce((a, b) => (a > b ? a : b)), price: best };
}
