import { z } from "zod";
import { decimal, units } from "../../payments/amount";
import {
  HOUR,
  ISSUER,
  liveSchema,
  other,
  positive,
  requireData,
  type Live,
  type PriceRow,
  type QuoteInput,
  type SymbolCode,
} from "../types";
import { getPool } from "./blend";
import { batches, cached, HORIZON, request, sourced } from "./transport";

const paths = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          source_asset_type: z.string(),
          source_asset_code: z.string().optional(),
          source_asset_issuer: z.string().optional(),
          destination_asset_type: z.string(),
          destination_asset_code: z.string().optional(),
          destination_asset_issuer: z.string().optional(),
          source_amount: positive,
          destination_amount: positive,
          path: z.array(z.unknown()).max(5),
        }),
      )
      .max(200),
  }),
});

function matches(asset: SymbolCode, type: string, code?: string, issuer?: string) {
  return asset === "XLM"
    ? type === "native" && !code && !issuer
    : type === "credit_alphanum4" && code === "USDC" && issuer === ISSUER;
}

type Asked = Omit<QuoteInput, "id"> & { id?: number };

export function bestQuote(input: Asked, raw: unknown) {
  const from = input.from,
    to = other(from),
    rows = paths.parse(raw)._embedded.records;
  requireData(rows.length, "No Stellar path for this amount.");
  for (const row of rows) {
    requireData(
      matches(from, row.source_asset_type, row.source_asset_code, row.source_asset_issuer) &&
        matches(
          to,
          row.destination_asset_type,
          row.destination_asset_code,
          row.destination_asset_issuer,
        ) &&
        units(row.source_amount) === units(input.amount),
      "Unexpected path, asset issuer or source amount.",
    );
  }
  const best = rows.reduce((a, b) =>
    units(a.destination_amount) >= units(b.destination_amount) ? a : b,
  );
  return {
    received: decimal(units(best.destination_amount)),
    at: Date.now(),
    hops: best.path.length,
  };
}

const quoteCache = cached<ReturnType<typeof bestQuote>>(20_000, 20_000, 48);

/** Asks Stellar now, without any cache. */
export function readQuote(input: Asked, signal: AbortSignal) {
  const selling = input.from === "USDC";
  const params = new URLSearchParams({
    source_asset_type: selling ? "credit_alphanum4" : "native",
    source_amount: input.amount,
    destination_assets: selling ? "native" : "USDC:" + ISSUER,
    ...(selling && { source_asset_code: "USDC", source_asset_issuer: ISSUER }),
  });
  return sourced("Stellar paths", async () =>
    bestQuote(input, await request(HORIZON + "/paths/strict-send?" + params, undefined, signal)),
  );
}

const quote = (input: QuoteInput) =>
  quoteCache(input.from + ":" + input.amount, (signal) => readQuote(input, signal));

export async function getLive(blend: boolean, requests: QuoteInput[]): Promise<Live> {
  const [pool, quotes] = await Promise.all([
    blend ? getPool() : null,
    batches(requests, 3, async (input) => ({ ...input, ...(await quote(input)) })),
  ]);
  return liveSchema.parse({ at: Date.now(), pool, quotes });
}

const candles = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          timestamp: z.string().regex(/^\d{13}$/),
          avg: positive,
          base_volume: positive,
          counter_volume: positive,
          trade_count: z.string().regex(/^[1-9]\d*$/),
        }),
      )
      .max(200),
  }),
});

export function pricesIn(raw: unknown, from: number, to: number): PriceRow[] {
  let previous = from - HOUR;
  return candles.parse(raw)._embedded.records.map((candle) => {
    const start = Number(candle.timestamp);
    requireData(
      start >= from && start < to && start % HOUR === 0 && start > previous,
      "Inconsistent trade timestamps.",
    );
    previous = start;
    // A bar can be used only once the full hour has ended.
    return [start + HOUR, candle.avg];
  });
}

const candleCache = cached<PriceRow[]>(6 * HOUR, 20_000, 50);

export function getPrices(from: number, to: number) {
  return candleCache(from + "-" + to, (signal) =>
    sourced("Stellar XLM/USDC", async () => {
      const params = new URLSearchParams({
        base_asset_type: "native",
        counter_asset_type: "credit_alphanum4",
        counter_asset_code: "USDC",
        counter_asset_issuer: ISSUER,
        resolution: String(HOUR),
        order: "asc",
        limit: "200",
        start_time: String(from),
        end_time: String(to),
      });
      return pricesIn(
        await request(HORIZON + "/trade_aggregations?" + params, undefined, signal),
        from,
        to,
      );
    }),
  );
}
