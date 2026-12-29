import { units } from "../payments/amount";
import { amount, N, plain } from "../sim/sentence";
import { findToken, type Token } from "../trade/tokens";
import type { Answer } from "../trade/types";

/** Selling what is already held. `unit` says whether the size counts tokens or their worth in USDC. */
export type Unit = "token" | "USDC";
export type Sale = { asset: Token; amount: number; unit: Unit; limit: number };
export type SaleQuotes = Answer<"exit">;
/** The most that one sale may count, in tokens or in USDC. */
export const MOST = 1e9;

const text = (n: number) => n.toFixed(7).replace(/\.?0+$/, "");

const distinct = (sizes: number[]) =>
  [...new Set(sizes.map(text))].filter((size) => Number(size) > 0);

/** The whole sale and smaller parts of it, as exact amounts. */
export const parts = (size: number) =>
  distinct([0.05, 0.1, 0.25, 0.5, 0.75, 1].map((share) => size * share));

/** The USDC a sale brings, what is missing against the price of a small sale, and that share in percent. */
export type Paid = { got: number; lost: number; cost: number };

/** Without `got` nobody on Stellar's own exchange buys that many. */
export type Out = Partial<Paid> & {
  size: number;
  /** Tokens given up. */
  sold: number;
  path?: string[];
  /** The same sale on Aquarius. Null when it has no route, absent when not asked or not answered. */
  aqua?: Paid | null;
};

export function outs({ asset, rate, rows }: SaleQuotes): Out[] {
  return rows.map(({ size, sold, received, via, aqua }) => {
    const out: Out = { size: Number(size), sold: Number(sold) };
    if (rate === null) return out;
    const fair = out.sold * rate,
      // Rounding, or a better book for a larger sale, can beat the small one by a hair. That is no cost.
      paid = (usdc: string): Paid => ({
        got: Number(usdc),
        lost: Math.max(0, fair - Number(usdc)),
        cost: Math.max(0, (1 - Number(usdc) / fair) * 100),
      });
    return {
      ...out,
      ...(received !== null && { ...paid(received), path: [asset, ...via, "USDC"] }),
      ...(aqua !== undefined && { aqua: aqua === null ? null : paid(aqua) }),
    };
  });
}

/** Aquarius, when it pays more for this sale than Stellar's own exchange does. */
export const richer = ({ got, aqua }: Out) => (aqua && aqua.got > (got ?? 0) ? aqua : undefined);

/** What the sale brings where it brings most. */
export const most = (out: Out): Partial<Paid> => richer(out) ?? out;

export const passes = (out: Out, limit: number) => out.cost !== undefined && out.cost <= limit;

/** The largest size that was quoted and stays inside the limit. */
export const biggest = (all: Out[], limit: number) =>
  all
    .filter((o) => passes(o, limit))
    .reduce<Out | undefined>((best, o) => (!best || o.size > best.size ? o : best), undefined);

export type Rest = Answer<"rest">;
export type Pace = Answer<"pace">;

/** The part of a holding that one sale inside the limit leaves behind, in tokens. */
export function split(full: Out, first?: Out) {
  const left = text(full.sold - (first?.sold ?? 0));
  return Number(left) > 0 ? { left, past: (first ?? full).path?.[1] ?? "USDC" } : undefined;
}

/** Waiting as the cheapest seller. `days` is how long it takes if every trade, at the recent pace, bought from this order. */
export function waiting(left: number, rate: number, { ask }: Pick<Rest, "ask">, daily?: number) {
  // An offer far above the market is no guide to a price. The small sale is.
  const price = Number(
      (ask !== null && ask > rate && ask <= rate * 1.05
        ? Math.max(rate, ask * 0.9999)
        : rate
      ).toPrecision(5),
    ),
    got = left * price;
  return {
    price,
    got,
    days:
      daily === undefined ? undefined : daily > 0 ? Math.max(1, Math.ceil(got / daily)) : Infinity,
  };
}

/** How far apart, as a ratio, the last size that fits and the first that does not may stay. */
const CLOSE = 1.1;

/** Sizes to ask next, between the largest that passed and the smallest above it that did not. Asked again with their answers,
    the edge comes out the same however much is held. `crumb` is the size of the small sale the price comes from. */
export function between(all: Out[], limit: number, crumb: number): string[] {
  const best = biggest(all, limit)?.size,
    low = best ?? crumb,
    high = Math.min(
      ...all.filter((o) => o.size > (best ?? 0) && !passes(o, limit)).map((o) => o.size),
    );
  if (!Number.isFinite(high) || !(low > 0) || high <= low * CLOSE) return [];
  // Equal ratios, since the answer may be a small crumb of a large holding. With nothing fitting yet, the crumb is asked too.
  const steps = best === undefined ? [0, 0.2, 0.4, 0.6, 0.8] : [1 / 6, 1 / 3, 1 / 2, 2 / 3, 5 / 6];
  return distinct(
    steps
      .map((s) => Number((low * (high / low) ** s).toPrecision(3)))
      .filter((n) => n > (best ?? 0) && n < high),
  );
}

const leaving =
  /\b(ban|duong (thoat|ra)|loi (thoat|ra)|thoat|sell(ing)?|exit|get out|way out|round[ -]?trip|unload|liquidate)\b/;

/** Reads a sale from a sentence. Undefined when it names no listed token or no size. */
export function hearSale(words: string): Sale | undefined {
  const s = plain(words);
  if (!leaving.test(s)) return;
  const asset = named(words).at(0),
    limit = s.match(new RegExp(N + "\\s*%"));
  if (!asset) return;
  const inTokens = s.match(new RegExp(N + "\\s*" + asset + "\\b", "i")),
    inMoney =
      s.match(new RegExp("\\$\\s*" + N)) ?? s.match(new RegExp(N + "\\s*(?:usdc|usd|\\$)(?!\\w)"));
  const size = inTokens ?? inMoney;
  if (!size) return;
  const sale: Sale = {
    asset,
    amount: amount(size[1], size[2]),
    unit: inTokens ? "token" : "USDC",
    limit: limit ? amount(limit[1], limit[2]) : 1,
  };
  return sale.amount > 0 && sale.amount <= MOST && sale.limit >= 0.05 && sale.limit <= 50
    ? sale
    : undefined;
}

/** A sale no block can hold: nothing at all, or more than one sale may count. */
export function hearLimit(words: string): "none" | "most" | undefined {
  const s = plain(words);
  if (!leaving.test(s)) return;
  const sizes = [...s.matchAll(new RegExp(N + "\\s*([a-z]{3,8})\\b", "g"))]
    .filter((m) => findToken(m[3]))
    .map((m) => amount(m[1], m[2]));
  return !sizes.length
    ? undefined
    : sizes.every((n) => n === 0)
      ? "none"
      : sizes.some((n) => n > MOST)
        ? "most"
        : undefined;
}

/** Whether the words bring money of their own, in a token none of these blocks starts from. */
export function bringsOther(words: string, assets: (string | undefined)[]) {
  return [...plain(words).matchAll(new RegExp(N + "\\s*([a-z]{3,8})\\b", "g"))].some((m) => {
    const token = findToken(m[3]);
    return !!token && amount(m[1], m[2]) > 0 && !assets.includes(token);
  });
}

type Asked = { asset: string; amount: number; unit: string; limit: number };

/** The same sale laid out another way has the same figures, so the chat does not repeat them. */
export const sameSale = (a: Asked, b: Asked) =>
  a.asset === b.asset && a.amount === b.amount && a.unit === b.unit && a.limit === b.limit;

/** Listed tokens the words name, in order, leaving out USDC, which is what a sale ends in. */
export function named(words: string): Token[] {
  const found = (words.match(/[a-z]+/gi) ?? [])
    .map(findToken)
    .filter((t): t is Token => !!t && t !== "USDC");
  return [...new Set(found)];
}

/** What the words say a figure counts. "200,000 AQUA" is tokens, "5,000 USDC of SHX" is money. */
export function unitIn(words: string, asset: Token, size: number): Unit | undefined {
  const s = plain(words),
    has = (after: string) =>
      [...s.matchAll(new RegExp(N + "\\s*(?:" + after + ")(?!\\w)", "giu"))].some(
        (m) => Math.abs(amount(m[1], m[2]?.toLowerCase()) - size) < 1e-9,
      );
  return has(asset) ? "token" : has("usdc|usd|\\$") ? "USDC" : undefined;
}

/** Exact tokens for a size, rounded down to what the ledger can hold. */
export function tokensFor(size: string, unit: Unit, rate: number): bigint {
  return unit === "token" ? units(size) : BigInt(Math.floor(Number(units(size)) / rate));
}
