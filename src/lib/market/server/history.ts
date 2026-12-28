import { z } from "zod";
import { decimal } from "../../payments/amount";
import {
  HOUR,
  ISSUER,
  POOL,
  SAC,
  MarketError,
  historySchema,
  requireData,
  type PriceRow,
  type RangeDays,
  type RateRow,
  type SymbolCode,
} from "../types";
import { getPrices } from "./horizon";
import { batches, cached, LENDWISE, request, sourced } from "./transport";

const query =
  "query Hourly($id:String!, $from:String!, $to:String!) { " +
  "supplyApyHourly(filters:{productIds:[$id],protocol:blend,chainId:-1,from:$from,to:$to}, " +
  "first:500,orderBy:time,orderDirection:asc) { items { hour asset productId protocol chainId apy { base fees net rewards } " +
  "market { supplyAssets utilizationRate assetPriceUsd } quality { status firstSlot lastSlot } } } " +
  "productAvailability(productId:$id) { activatedAt deactivatedAt } }";

const iso = z.iso.datetime().transform(Date.parse);

const result = z.object({
  errors: z.never().optional(),
  data: z.object({
    productAvailability: z
      .array(z.object({ activatedAt: iso, deactivatedAt: iso.nullable() }))
      .max(100),
    supplyApyHourly: z.object({
      items: z
        .array(
          z.object({
            hour: iso,
            asset: z.string(),
            productId: z.string(),
            chainId: z.literal(-1),
            protocol: z.literal("blend"),
            apy: z.object({
              base: z.number().min(0).max(300).nullable(),
              fees: z.number().min(0).max(300),
              net: z.number().nonnegative(),
              rewards: z.number().nonnegative(),
            }),
            quality: z.object({
              status: z.enum(["complete", "partial"]),
              firstSlot: iso.nullable(),
              lastSlot: iso.nullable(),
            }),
            market: z
              .object({
                supplyAssets: z.number().nonnegative().nullable(),
                utilizationRate: z.number().min(0).max(1).nullable(),
                assetPriceUsd: z.number().nonnegative().max(1_000_000).nullable(),
              })
              .nullable(),
          }),
        )
        .max(500),
    }),
  }),
});

export const productId = (asset: SymbolCode) =>
  ["blend", "v2.1", "stellar", "pool", POOL, SAC[asset], "supply"].join(":").toLowerCase();

export function normalizeRates(raw: unknown, asset: SymbolCode, from: number, to: number) {
  const { data } = result.parse(raw);
  const rows: RateRow[] = [];
  let prior = from - HOUR;
  for (const row of data.supplyApyHourly.items) {
    const { hour, quality, apy } = row;
    requireData(
      row.productId === productId(asset) && row.asset === asset,
      "Wrong Blend pool or reserve in history.",
    );
    requireData(
      hour >= from && hour < to && hour % HOUR === 0 && hour > prior,
      "Duplicate or unexpected rate timestamp.",
    );
    prior = hour;
    // Never cross a delisting boundary, invent a missing hour or turn null into zero.
    if (
      !data.productAvailability.some(
        (p) =>
          p.activatedAt <= hour && (p.deactivatedAt === null || hour + HOUR <= p.deactivatedAt),
      )
    )
      continue;
    if (apy.base === null || quality.firstSlot === null || quality.lastSlot === null) continue;
    requireData(
      quality.firstSlot >= hour &&
        quality.firstSlot <= quality.lastSlot &&
        quality.lastSlot < hour + HOUR,
      "Rate observation outside its hour.",
    );
    // The feed reports gross supply APY, the protocol cut, and separate rewards.
    // Strip rewards and cross-check both ways of recovering the supplier rate.
    const supply = apy.base - apy.fees;
    requireData(
      supply >= 0 && supply <= 200 && Math.abs(apy.net - apy.rewards - supply) < 1e-7,
      "Inconsistent Blend yield breakdown.",
    );
    const { supplyAssets, utilizationRate, assetPriceUsd } = row.market ?? {};
    const available =
      supplyAssets != null && utilizationRate != null ? supplyAssets * (1 - utilizationRate) : null;
    const usd = assetPriceUsd ? Math.round(assetPriceUsd * 1e7) : 0;
    rows.push([
      hour,
      supply,
      quality.status === "partial",
      available,
      usd ? decimal(BigInt(usd)) : null,
    ]);
  }
  return rows;
}

const hourlyCache = cached<RateRow[]>(3 * HOUR, 21_000, 32);

async function getRates(asset: SymbolCode, from: number, to: number) {
  return hourlyCache(asset + ":" + from + ":" + to, (signal) =>
    sourced("Blend history via Lendwise", async () => {
      const variables = {
        id: productId(asset),
        from: new Date(from).toISOString(),
        to: new Date(to - HOUR).toISOString(),
      };
      return normalizeRates(await request(LENDWISE, { query, variables }, signal), asset, from, to);
    }),
  );
}

function partition(start: number, end: number, maximum: number) {
  const windows: { from: number; to: number }[] = [];
  for (let to = end; to > start; to -= maximum * HOUR)
    windows.push({ from: Math.max(start, to - maximum * HOUR), to });
  return windows.reverse();
}

export async function getHistory(days: RangeDays, assets: SymbolCode[], usdReference?: SymbolCode) {
  const end = Math.floor(Date.now() / HOUR) * HOUR;
  const start = end - days * 24 * HOUR;
  const series = async (asset: SymbolCode) =>
    (
      await batches(partition(start - HOUR, end, 480), 2, (p) => getRates(asset, p.from, p.to))
    ).flat();
  // The USD comparison is optional. Missing reference data leaves token returns intact.
  // An empty mark list is reported explicitly in the view. Never substitute a dollar peg.
  async function readReference(asset: SymbolCode) {
    requireData(!assets.includes(asset), "Duplicate USD reference.");
    const prices: PriceRow[] = [];
    try {
      for (const [time, , partial, , usd] of await series(asset))
        if (usd && !partial) prices.push([time + HOUR, usd]);
    } catch (e) {
      if (!(e instanceof MarketError)) throw e;
      return { asset, prices: [] };
    }
    return { asset, prices };
  }
  const [prices, rates, reference] = await Promise.all([
    batches(partition(start - HOUR, end, 200), 3, (p) => getPrices(p.from, p.to)).then((p) =>
      p.flat(),
    ),
    batches(assets, 1, async (asset) => {
      const rows = await series(asset);
      const prior = rows[0]?.[0] === start - HOUR ? rows.shift() : undefined;
      return { asset, priorUsd: prior && !prior[2] ? prior[4] : null, rows };
    }),
    usdReference ? readReference(usdReference) : undefined,
  ]);
  requireData(prices.length > 1, "No XLM/USDC trade history for this period.");
  for (const rate of rates)
    requireData(rate.rows.length > 0, "No Blend history for " + rate.asset + " in this period.");
  return historySchema.parse({
    start,
    end,
    prices,
    rates,
    pool: POOL,
    issuer: ISSUER,
    usdReference: reference,
  });
}
