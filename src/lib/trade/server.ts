import { z } from "zod";
import { decimal, units } from "../payments/amount";
import { HOUR, requireData } from "../market/types";
import { getReserves } from "../market/server/blend";
import { batches, cached, HORIZON, request, sourced } from "../market/server/transport";
import { tokensFor, type Unit } from "../exit/sell";
import { fromAquarius } from "./aquarius";
import { listed, TOKENS, type Token } from "./tokens";
import {
  answers,
  type Answer,
  type Board,
  type BoardRow,
  type Book,
  type Candle,
  type Candles,
  type Earn,
  type Frame,
  type Quoted,
  type Series,
  type Span,
  type TradeRequest,
} from "./types";

const DAY = 24 * HOUR,
  MINUTE = 60_000;

type Quote = "USDC" | "XLM";

function side(prefix: string, token: Token): Record<string, string> {
  const { issuer } = TOKENS[token];
  return issuer
    ? {
        [prefix + "_asset_type"]: token.length > 4 ? "credit_alphanum12" : "credit_alphanum4",
        [prefix + "_asset_code"]: token,
        [prefix + "_asset_issuer"]: issuer,
      }
    : { [prefix + "_asset_type"]: "native" };
}

const get = (path: string, query: Record<string, string>, signal: AbortSignal) =>
  request(HORIZON + path + "?" + new URLSearchParams(query), undefined, signal);

const num = z
  .string()
  .regex(/^\d{1,19}(\.\d{1,7})?$/)
  .transform(Number);

const bars = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          timestamp: z
            .string()
            .regex(/^\d{13}$/)
            .transform(Number),
          trade_count: z
            .string()
            .regex(/^\d{1,12}$/)
            .transform(Number),
          base_volume: num,
          counter_volume: num,
          open: num,
          high: num,
          low: num,
          close: num,
        }),
      )
      .max(200),
  }),
});

export type Bar = {
  at: number;
  trades: number;
  base: number;
  counter: number;
  open: number;
  high: number;
  low: number;
  close: number;
};

async function readBars(
  asset: Token,
  quote: Quote,
  step: number,
  from: number,
  to: number,
  signal: AbortSignal,
): Promise<Bar[]> {
  const raw = await get(
    "/trade_aggregations",
    {
      ...side("base", asset),
      ...side("counter", quote),
      resolution: String(step),
      start_time: String(from),
      end_time: String(to),
      order: "asc",
      limit: "200",
    },
    signal,
  );
  return bars
    .parse(raw)
    ._embedded.records.filter((r) => r.base_volume > 0 && r.counter_volume > 0 && r.low > 0)
    .map((r) => ({
      at: r.timestamp,
      trades: r.trade_count,
      base: r.base_volume,
      counter: r.counter_volume,
      open: r.open,
      high: r.high,
      low: r.low,
      close: r.close,
    }));
}

type Mark = { at: number; price: number; last: number; volume: number; trades: number };

/** Joins both markets of a token into one USDC price per period, weighted by what traded. */
export function join(usdc: Bar[], xlm: Bar[], xlmPrice: Bar[]): Mark[] {
  const rates = xlmPrice.map((b) => [b.at, b.counter / b.base] as const);
  const xlmAt = (at: number) => rates.findLast((r) => r[0] <= at)?.[1] ?? rates[0]?.[1];
  const all = new Map<
    number,
    { base: number; value: number; trades: number; close: number; most: number }
  >();
  for (const [list, own] of [
    [usdc, true],
    [xlm, false],
  ] as const)
    for (const b of list) {
      const rate = own ? 1 : xlmAt(b.at);
      if (!rate) continue;
      const old = all.get(b.at) ?? { base: 0, value: 0, trades: 0, close: 0, most: 0 },
        value = b.counter * rate,
        leads = value > old.most;
      all.set(b.at, {
        base: old.base + b.base,
        value: old.value + value,
        trades: old.trades + b.trades,
        close: leads ? b.close * rate : old.close,
        most: leads ? value : old.most,
      });
    }
  return [...all]
    .sort((a, b) => a[0] - b[0])
    .map(([at, v]) => {
      // The close is the freshest price, but one stray fill can set it. Then the period average is the honest figure.
      const price = v.value / v.base;
      return {
        at,
        price,
        last: Math.abs(v.close / price - 1) < 0.03 ? v.close : price,
        volume: v.value,
        trades: v.trades,
      };
    });
}

/** `spot` is the live quote. Without one the last trade stands in. */
export function summarize(code: Token, marks: Mark[], now: number, spot?: number): BoardRow {
  const last = marks.at(-1),
    price = spot ?? last?.last ?? null,
    day = marks.filter((m) => m.at >= now - DAY),
    before = marks.findLast((m) => m.at <= now - DAY),
    first = marks[0];
  const change = (from?: Mark) =>
    price && from && from !== last ? (price / from.price - 1) * 100 : null;
  const step = Math.max(1, Math.ceil(marks.length / 42));
  return {
    code: code as BoardRow["code"],
    price,
    day: change(before),
    week: first && first.at <= now - 6 * DAY ? change(first) : null,
    volume: last ? day.reduce((s, m) => s + m.volume, 0) : null,
    trades: day.reduce((s, m) => s + m.trades, 0),
    spark: marks.filter((_, i) => (marks.length - 1 - i) % step === 0).map((m) => m.price),
  };
}

const PROBE = 20;

const quoteList = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          source_asset_type: z.string(),
          source_asset_code: z.string().optional(),
          source_asset_issuer: z.string().optional(),
          source_amount: num,
          destination_asset_type: z.string(),
          destination_asset_code: z.string().optional(),
          destination_asset_issuer: z.string().optional(),
          destination_amount: num,
        }),
      )
      .max(400),
  }),
});

type Asked = z.infer<typeof quoteList>["_embedded"]["records"];

/** Best price each way for a small trade, then the middle. A wide gap means no fair middle, so the last trade is used. */
export function middle(buys: Asked, sells: Asked) {
  const best = new Map<Token, { ask?: number; bid?: number }>();
  const own = (code: string | undefined, issuer: string | undefined) => {
    const c = code ?? "XLM";
    return listed.find((t) => t === c && TOKENS[t].issuer === (issuer ?? null));
  };
  for (const r of buys) {
    const c = own(r.destination_asset_code, r.destination_asset_issuer);
    if (!c || !r.destination_amount) continue;
    const p = r.source_amount / r.destination_amount,
      v = best.get(c) ?? {};
    best.set(c, { ...v, ask: Math.min(v.ask ?? Infinity, p) });
  }
  for (const r of sells) {
    const c = own(r.source_asset_code, r.source_asset_issuer);
    if (!c || !r.source_amount) continue;
    const p = r.destination_amount / r.source_amount,
      v = best.get(c) ?? {};
    best.set(c, { ...v, bid: Math.max(v.bid ?? 0, p) });
  }
  return new Map(
    [...best].flatMap(([c, { ask, bid }]) =>
      ask && bid && Math.abs(ask / bid - 1) < 0.08 ? [[c, (ask + bid) / 2] as const] : [],
    ),
  );
}

// Four reads price every token at once, for every visitor.
const spotCache = cached<{ at: number; prices: Map<Token, number> }>(9_000, 20_000, 1);

const spots = () =>
  spotCache("spots", async (signal) => ({ prices: await readSpots(signal), at: Date.now() }));

export const getSpots = () =>
  sourced("Stellar", async () => {
    const { at, prices } = await spots();
    return answers.spots.parse({ at, rows: [...prices].map(([code, price]) => ({ code, price })) });
  });

async function readSpots(signal: AbortSignal) {
  const name = (t: Token) => (TOKENS[t].issuer ? t + ":" + TOKENS[t].issuer : "native"),
    half = Math.ceil(listed.length / 2),
    usdc = "USDC:" + TOKENS.USDC.issuer;
  const parts = await Promise.all(
    [listed.slice(0, half), listed.slice(half)].flatMap((group) => {
      const list = group.map(name).join();
      return [
        get(
          "/paths/strict-send",
          { ...side("source", "USDC"), source_amount: String(PROBE), destination_assets: list },
          signal,
        ),
        get(
          "/paths/strict-receive",
          {
            source_assets: list,
            destination_asset_type: "credit_alphanum4",
            destination_asset_code: "USDC",
            destination_asset_issuer: usdc.slice(5),
            destination_amount: String(PROBE),
          },
          signal,
        ),
      ];
    }),
  );
  const [a, b, c, d] = parts.map((p) => quoteList.parse(p)._embedded.records);
  return middle([...a, ...c], [...b, ...d]);
}

// The public server allows about 100 history reads in five minutes. This one takes 37, so it is read every 20 minutes.
// The price itself does not come from here.
const histories = cached<Mark[]>(20 * MINUTE, 30_000, 40),
  kept = new Map<Token, { at: number; marks: Mark[] }>();

async function history(code: Token): Promise<Mark[]> {
  try {
    const marks = await histories(code, async (signal) => {
      const to = Math.floor(Date.now() / HOUR) * HOUR + HOUR,
        from = to - 7 * DAY - HOUR,
        xlm = await xlmHours(from, to);
      return code === "XLM"
        ? join(xlm, [], xlm)
        : join(
            ...(await Promise.all([
              readBars(code, "USDC", HOUR, from, to, signal),
              readBars(code, "XLM", HOUR, from, to, signal),
            ])),
            xlm,
          );
    });
    if (kept.get(code)?.marks !== marks) kept.set(code, { at: Date.now(), marks });
    return marks;
  } catch {
    const old = kept.get(code);
    return old && Date.now() - old.at < 2 * HOUR ? old.marks : [];
  }
}

const xlmCache = cached<Bar[]>(19 * MINUTE, 25_000, 1);

const xlmHours = (from: number, to: number) =>
  xlmCache("xlm", (signal) => readBars("XLM", "USDC", HOUR, from, to, signal));

const boards = cached<Board>(9_000, 45_000, 1);
let held: Board | undefined;

/** When a refresh is refused, the last board is served with its own time for up to half an hour. */
export async function getBoard() {
  try {
    return (held = await readBoard());
  } catch (e) {
    if (held && Date.now() - held.at < 28 * MINUTE) return held;
    throw e;
  }
}

const readBoard = () =>
  boards("board", () =>
    sourced("Stellar", async () => {
      const now = Date.now(),
        [prices, marks] = await Promise.all([
          spots().then(
            (s) => s.prices,
            () => new Map<Token, number>(),
          ),
          batches(listed, 6, history),
        ]);
      const rows = listed.map((code, i) => summarize(code, marks[i], now, prices.get(code)));
      // Without live quotes this would be old trades under a new time.
      requireData(
        prices.size > listed.length / 2 ||
          (!held && rows.filter((r) => r.price).length > listed.length / 2),
        "The public Stellar server has reached its limit. Prices return within five minutes.",
      );
      return answers.board.parse({ at: now, rows });
    }),
  );

const steps: Record<Frame, number> = { "15m": 15 * MINUTE, "1h": HOUR, "4h": HOUR, "1d": DAY };

/** Four one-hour bars make one four-hour candle, aligned to UTC. */
export function gather(list: Bar[], span: number): Candle[] {
  const out: Candle[] = [];
  for (const b of list) {
    const at = Math.floor(b.at / span) * span,
      last = out.at(-1);
    if (last?.[0] === at) {
      last[2] = Math.max(last[2], b.high);
      last[3] = Math.min(last[3], b.low);
      last[4] = b.close;
      last[5] += b.counter;
    } else out.push([at, b.open, b.high, b.low, b.close, b.counter]);
  }
  return out;
}

const candleCache = cached<Candles>(55_000, 25_000, 80);

export const getCandles = (asset: Token, quote: Quote, frame: Frame) =>
  candleCache([asset, quote, frame].join(), (signal) =>
    sourced("Stellar", async () => {
      const step = steps[frame],
        now = Date.now(),
        to = Math.floor(now / step) * step + step,
        count = frame === "1d" ? 180 : 190;
      const windows =
        frame === "4h"
          ? [
              [to - 2 * count * step, to - count * step],
              [to - count * step, to],
            ]
          : [[to - count * step, to]];
      const parts = await Promise.all(
        windows.map(([a, b]) => readBars(asset, quote, step, a, b, signal)),
      );
      return answers.candles.parse({
        at: now,
        rows: gather(parts.flat(), frame === "4h" ? 4 * HOUR : step).slice(-140),
      });
    }),
  );

const ladder = z.array(z.object({ price: num, amount: num })).max(200);
const bookShape = z.object({ bids: ladder, asks: ladder });

/** Horizon gives bid sizes in the quote asset, so they are turned into the base token here. */
export function levels(raw: unknown) {
  const { bids, asks } = bookShape.parse(raw),
    clean = (l: { price: number; amount: number }[]) =>
      l.filter((v) => v.price > 0 && v.amount > 0);
  const merge = (l: [number, number][]) =>
    [...l.reduce((m, [p, a]) => m.set(p, (m.get(p) ?? 0) + a), new Map<number, number>())].slice(
      0,
      20,
    );
  return {
    bids: merge(clean(bids).map((v) => [v.price, v.amount / v.price])),
    asks: merge(clean(asks).map((v) => [v.price, v.amount])),
  };
}

const bookCache = cached<Book>(4_000, 20_000, 60);

export const getBook = (asset: Token, quote: Quote) =>
  bookCache(asset + quote, (signal) =>
    sourced("Stellar", async () =>
      answers.book.parse({
        at: Date.now(),
        ...levels(
          await get(
            "/order_book",
            { ...side("selling", asset), ...side("buying", quote), limit: "40" },
            signal,
          ),
        ),
      }),
    ),
  );

const paths = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          source_asset_type: z.string(),
          source_asset_code: z.string().optional(),
          source_asset_issuer: z.string().optional(),
          source_amount: z.string(),
          destination_asset_type: z.string(),
          destination_asset_code: z.string().optional(),
          destination_asset_issuer: z.string().optional(),
          destination_amount: z.string(),
          path: z
            .array(z.object({ asset_type: z.string(), asset_code: z.string().optional() }))
            .max(6),
        }),
      )
      .max(200),
  }),
});

async function route(from: Token, to: Token, amount: bigint, signal: AbortSignal) {
  const target = TOKENS[to].issuer;
  const rows = paths.parse(
    await get(
      "/paths/strict-send",
      {
        ...side("source", from),
        source_amount: decimal(amount),
        destination_assets: target ? to + ":" + target : "native",
      },
      signal,
    ),
  )._embedded.records;
  requireData(
    rows.every(
      (r) =>
        (r.source_asset_issuer ?? null) === TOKENS[from].issuer &&
        (r.source_asset_code ?? "XLM") === from &&
        (r.destination_asset_issuer ?? null) === target &&
        (r.destination_asset_code ?? "XLM") === to &&
        units(r.source_amount) === amount,
    ),
    "Unexpected path, asset issuer or source amount.",
  );
  const live = rows.filter((r) => units(r.destination_amount, true) > 0n);
  return live.length
    ? live
        .map((r) => ({
          got: units(r.destination_amount),
          via: r.path.map((p) => (p.asset_type === "native" ? "XLM" : (p.asset_code ?? "?"))),
        }))
        .reduce((a, b) => (b.got > a.got ? b : a))
    : null;
}

const quoteCache = cached<Quoted>(8_000, 20_000, 120);

export const getQuote = (from: Token, to: Token, amount: string) =>
  quoteCache([from, to, amount].join(), (signal) =>
    sourced("Stellar paths", async () => {
      const size = units(amount),
        small = size / 100n;
      const [full, part] = await Promise.all([
        route(from, to, size, signal),
        small > 0n ? route(from, to, small, signal) : null,
      ]);
      const impact =
        full && part
          ? Math.min(
              100,
              Math.max(
                0,
                (1 - Number(full.got) / Number(size) / (Number(part.got) / Number(small))) * 100,
              ),
            )
          : null;
      return answers.quote.parse({
        at: Date.now(),
        received: full ? decimal(full.got) : null,
        via: full?.via ?? [],
        impact,
      });
    }),
  );

const pays = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          source_asset_type: z.string(),
          source_asset_code: z.string().optional(),
          source_asset_issuer: z.string().optional(),
          source_amount: z.string(),
        }),
      )
      .max(200),
  }),
});

/** The fewest tokens that bring exactly this much USDC. Null when nobody buys that many. */
async function fewest(asset: Token, usdc: string, signal: AbortSignal) {
  const { issuer } = TOKENS[asset];
  const rows = pays.parse(
    await get(
      "/paths/strict-receive",
      {
        source_assets: issuer ? asset + ":" + issuer : "native",
        ...side("destination", "USDC"),
        destination_amount: usdc,
      },
      signal,
    ),
  )._embedded.records;
  requireData(
    rows.every(
      (r) => (r.source_asset_issuer ?? null) === issuer && (r.source_asset_code ?? "XLM") === asset,
    ),
    "Unexpected path, asset issuer or source amount.",
  );
  return rows
    .map((r) => units(r.source_amount, true))
    .filter((n) => n > 0n)
    .reduce<bigint | null>((a, b) => (a === null || b < a ? b : a), null);
}

/** Two small sales, asked for in USDC so they suit a token of any price. They tell whether its market has moved. */
const PROBES = ["10", "1000"],
  /** A move of one part in five thousand. Below it, every quote already given still holds. */
  MOVED = 0.0002,
  /** Even in a still market, every size is asked again after this long. */
  KEPT = 45_000;

type Sale = Awaited<ReturnType<typeof route>>;

type Selling = {
  marks: (bigint | null)[];
  /** USDC for one token when a little is sold. Null when no buyer is found. */
  rate: number | null;
  at: number;
  sales: (key: string, load: (signal: AbortSignal) => Promise<Sale>) => Promise<Sale>;
};

const selling = new Map<Token, Selling>(),
  looks = cached<{ now: Selling; at: number }>(8_000, 20_000, 40);

/** Whether two looks at one market agree closely enough. */
export const still = (a: (bigint | null)[], b: (bigint | null)[]) =>
  a.every((x, i) => {
    const y = b[i];
    return x === null || y === null ? x === y : Math.abs(Number(y) / Number(x) - 1) < MOVED;
  });

/** The market for selling a token. A look costs two reads, and only a market that moved is quoted anew. */
const look = (asset: Token) =>
  looks(asset, async (signal) => {
    const marks = await Promise.all(PROBES.map((usdc) => fewest(asset, usdc, signal))),
      old = selling.get(asset),
      at = Date.now();
    if (old && at - old.at < KEPT && still(old.marks, marks)) return { now: old, at };
    const [least] = marks,
      sold = least === null ? null : await route(asset, "USDC", least, signal);
    const now: Selling = {
      marks,
      rate: sold && Number(sold.got) / Number(least),
      at,
      sales: cached<Sale>(KEPT * 2, 20_000, 160),
    };
    selling.set(asset, now);
    return { now, at };
  });

/** Every size is a quote of its own for the exact amount. Nothing between two sizes is estimated. Aquarius is asked for the largest one. */
export const getExit = (asset: Token, unit: Unit, sizes: string[], aquarius = false) =>
  sourced("Stellar paths", async () => {
    const {
      now: { rate, sales },
      at,
    } = await look(asset);
    if (rate === null) return answers.exit.parse({ at, asset, rate, rows: [] });
    const wanted = sizes
        .map((size) => ({ size, sold: tokensFor(size, unit, rate) }))
        .filter((r) => r.sold > 0n),
      top = wanted.reduce((most, r) => (r.sold > most ? r.sold : most), 0n);
    const rows = await batches(wanted, 6, async ({ size, sold }) => {
      const [best, aqua] = await Promise.all([
        sales(String(sold), (signal) => route(asset, "USDC", sold, signal)),
        aquarius && sold === top ? fromAquarius(asset, sold, unit + size) : undefined,
      ]);
      return {
        size,
        sold: decimal(sold),
        received: best && decimal(best.got),
        via: best?.via ?? [],
        ...(aqua !== undefined && { aqua: aqua && decimal(aqua) }),
      };
    });
    return answers.exit.parse({ at, asset, rate, rows });
  });

/** The later hops of a detour, through deep markets. */
const hopCache = cached<Sale>(20_000, 20_000, 160);

const dailyCache = cached<Bar[]>(3 * HOUR, 25_000, 60);

const daily = (asset: Token, quote: Quote) =>
  dailyCache(asset + quote, (signal) => {
    const to = Math.floor(Date.now() / DAY) * DAY + DAY;
    return readBars(asset, quote, DAY, to - 181 * DAY, to, signal);
  });

export const getSeries = (assets: Token[], days: Span): Promise<Series> =>
  sourced("Stellar", async () => {
    const xlm = await daily("XLM", "USDC"),
      now = Date.now();
    const lines = await Promise.all(
      assets.map(async (asset) => {
        const marks =
          asset === "XLM"
            ? join(xlm, [], xlm)
            : join(...(await Promise.all([daily(asset, "USDC"), daily(asset, "XLM")])), xlm);
        return {
          asset,
          rows: marks.filter((m) => m.at >= now - (days + 1) * DAY).map((m) => [m.at, m.price]),
        };
      }),
    );
    return answers.series.parse({ at: now, lines });
  });

/** Tokens with a deep USDC market of their own, so a sale can go through them. */
const bridges: Token[] = ["XLM", "USDC", "EURC", "PYUSD", "yUSDC", "USTRY"];

/** The best way to sell all of it that starts with other buyers than the first sale did. The later hops may be shared, and are deep. */
async function detour(asset: Token, amount: bigint, past: string, signal: AbortSignal) {
  const ends = bridges.filter((b) => b !== asset && b !== past);
  const {
    _embedded: { records },
  } = paths.parse(
    await get(
      "/paths/strict-send",
      {
        ...side("source", asset),
        source_amount: decimal(amount),
        destination_assets: ends
          .map((b) => (TOKENS[b].issuer ? b + ":" + TOKENS[b].issuer : "native"))
          .join(),
      },
      signal,
    ),
  );
  const first = ends.flatMap((to) => {
    const own = records
      .filter(
        (r) =>
          !r.path.length &&
          (r.destination_asset_code ?? "XLM") === to &&
          (r.destination_asset_issuer ?? null) === TOKENS[to].issuer &&
          units(r.source_amount) === amount,
      )
      .map((r) => units(r.destination_amount, true));
    const got = own.reduce((a, b) => (b > a ? b : a), 0n);
    return got > 0n ? [{ to, got }] : [];
  });
  const all = await batches(first, 3, async ({ to, got }) => {
    if (to === "USDC") return { got, path: [asset, "USDC"] };
    const next = await hopCache([to, got].join(), (s) => route(to, "USDC", got, s));
    return next && !next.via.includes(asset)
      ? { got: next.got, path: [asset, to, ...next.via, "USDC"] }
      : null;
  });
  return all.reduce((a, b) => (b && (!a || b.got > a.got) ? b : a), null);
}

/** One full day is the smallest step the history has, so today, still open, is left out. */
export function perDay(usdc: Bar[], other: Bar[], xlm: Bar[], now: number, days = 30) {
  const today = Math.floor(now / DAY) * DAY;
  return (
    join(usdc, other, xlm)
      .filter((m) => m.at < today && m.at >= today - days * DAY)
      .reduce((sum, m) => sum + m.volume, 0) / days
  );
}

/** Percent a price moved over a period, from the middle day of its first and last weeks. One odd fill on a thin market does not set it. */
export function drift(rows: (readonly [at: number, price: number])[], now: number, days = 90) {
  const week = (from: number) =>
      rows
        .filter((r) => r[0] >= from && r[0] < from + 7 * DAY)
        .map((r) => r[1])
        .sort((a, b) => a - b),
    middle = (l: number[]) => l[l.length >> 1];
  const start = week(now - days * DAY),
    end = week(now - 7 * DAY);
  return start.length > 2 && end.length > 2 ? (middle(end) / middle(start) - 1) * 100 : null;
}

const restCache = cached<Answer<"rest">>(45_000, 40_000, 80);

/** The order book may be missing without hiding the route. A route that did not answer is an error, not "no route". */
export const getRest = (asset: Token, amount: string, past: string) =>
  restCache([asset, amount, past].join(), (signal) =>
    sourced("Stellar", async () => {
      const [away, book] = await Promise.all([
        detour(asset, units(amount), past, signal),
        getBook(asset, "USDC").catch(() => null),
      ]);
      return answers.rest.parse({
        at: Date.now(),
        asset,
        ask: book?.asks.length ? Math.min(...book.asks.map((a) => a[0])) : null,
        detour: away && { received: decimal(away.got), path: away.path },
      });
    }),
  );

export const getPace = (asset: Token) =>
  sourced("Stellar", async () => {
    // A cold history read can outlast its own time limit. The second try often finds it ready.
    const now = Date.now(),
      read = (a: Token, q: Quote) => daily(a, q).catch(() => daily(a, q));
    const bars = await Promise.all([
      read(asset, "USDC"),
      asset === "XLM" ? [] : read(asset, "XLM"),
      read("XLM", "USDC"),
    ]);
    // Trades against USDC give the price itself. Those against XLM carry a day of XLM moves, so they only stand in.
    const trend =
      drift(
        bars[0].map((b) => [b.at, b.counter / b.base]),
        now,
      ) ??
      drift(
        join(...bars).map((m) => [m.at, m.price]),
        now,
      );
    return answers.pace.parse({ at: now, asset, daily: perDay(...bars, now), trend });
  });

export const getEarn = async (): Promise<Earn> => answers.earn.parse(await getReserves());

export function answer(input: TradeRequest) {
  switch (input.kind) {
    case "board":
      return getBoard();
    case "spots":
      return getSpots();
    case "candles":
      return getCandles(input.asset, input.quote, input.frame);
    case "book":
      return getBook(input.asset, input.quote);
    case "quote":
      return getQuote(input.from, input.to, input.amount);
    case "series":
      return getSeries(input.assets, input.days);
    case "earn":
      return getEarn();
    case "pace":
      return getPace(input.asset);
    case "rest":
      return getRest(input.asset, input.amount, input.past);
    case "exit":
      return getExit(input.asset, input.unit, input.sizes, input.aquarius);
  }
}
