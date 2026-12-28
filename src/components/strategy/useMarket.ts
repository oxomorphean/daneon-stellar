import { useEffect, useMemo, useState } from "react";
import {
  bind,
  checkedFees,
  checkedHistory,
  checkedLive,
  marketRequests,
  quoteBranches,
} from "@/lib/market/bind";
import { MarketError, MAX_AGE, type Fees, type Live, type MarketRequest } from "@/lib/market/types";
import { PlanError, type Plan } from "@/lib/strategy/schema";
import { compile, type QuotedValue } from "@/lib/strategy/compiler";
import { pinDemoPlan, type StrategyRunRecord } from "@/lib/demo/ledger";

type Result<T> = { key: string; data?: T; got?: number; error?: string };
type Read = MarketRequest | { kind: "branches"; plan: Plan; booked: Array<[number, QuotedValue]> };

function message(e: unknown) {
  return e instanceof MarketError || e instanceof PlanError
    ? e.message
    : "No verified response. Refresh to try again.";
}

async function fetchData(query: MarketRequest, signal: AbortSignal) {
  const res = await fetch("/api/market", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(query),
    cache: "no-store",
    signal: AbortSignal.any([
      signal,
      AbortSignal.timeout(query.kind === "history" ? 65_000 : 45_000),
    ]),
  });
  const raw = await res.json();
  if (!res.ok)
    throw new MarketError(
      typeof raw?.message === "string"
        ? raw.message.slice(0, 220)
        : "The market source did not respond.",
    );
  switch (query.kind) {
    case "live":
      return checkedLive(query, raw);
    case "fees":
      return checkedFees(query.blend, raw);
    case "history":
      return checkedHistory(query.days, query.assets, raw, Date.now(), query.usdReference);
  }
}

/** With `every`, it is read again quietly: the old answer stays until a new one is in. */
export function useRead<T>(query: Read | null, version: number, every = 0) {
  const key = query
    ? JSON.stringify([version, query], (_, value) =>
        typeof value === "bigint" ? String(value) : value,
      )
    : "";
  const [result, setResult] = useState<Result<T>>();
  useEffect(() => {
    if (!key) return;
    const [, payload] = JSON.parse(key) as [number, Read];
    const controller = new AbortController();
    // Sliders move through many amounts. Wait for the last one before asking for an exact quote.
    let timer: ReturnType<typeof setTimeout>,
      once = false;
    const load = () => {
        if (once && document.hidden) return again();
        once = true;
        const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(68_000)]);
        const response =
          payload.kind === "branches"
            ? quoteBranches(
                payload.plan,
                (q) => fetchData(q, signal) as Promise<Live>,
                new Map(
                  payload.booked.map(([id, q]) => [
                    id,
                    { ...q, amount: BigInt(q.amount), received: BigInt(q.received) },
                  ]),
                ),
              )
            : fetchData(payload, signal);
        response
          .then((data) => {
            if (!controller.signal.aborted) setResult({ key, data: data as T, got: Date.now() });
          })
          .catch((e) => {
            if (!controller.signal.aborted)
              setResult((old) => (old?.key === key && old.data ? old : { key, error: message(e) }));
          })
          .finally(again);
      },
      again = () => {
        if (every && !controller.signal.aborted) timer = setTimeout(load, every);
      };
    timer = setTimeout(load, ["live", "branches"].includes(payload.kind) ? 280 : 60);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [key, every]);
  const active = key && result?.key === key ? result : undefined;
  return {
    data: active?.data,
    /** When it arrived, on the clock of this page. */
    got: active?.got,
    error: active?.error,
    loading: Boolean(key && !active),
  };
}

export function useMarket(plan: Plan, asked: boolean, refresh: number, run?: StrategyRunRecord) {
  // Completed steps keep their exact fills. Only pending branches are repriced.
  const pinned = useMemo(() => (run ? pinDemoPlan(plan, run.steps) : undefined), [plan, run]);
  const priced = pinned?.plan ?? plan;
  const requests = useMemo(
    () => marketRequests(priced, compile(priced, pinned?.quotes)),
    [priced, pinned],
  );
  const nested = priced.steps.some(
    (s) => s.parent && !s.rate && (s.kind === "swap" || s.kind === "dca"),
  );
  const pool = useRead<Live>(
    asked && requests.blend ? { kind: "live", blend: true, quotes: [] } : null,
    refresh,
  );
  const quotes = useRead<Live>(
    asked && requests.quotes.length
      ? nested
        ? { kind: "branches", plan: priced, booked: Array.from(pinned?.quotes ?? []) }
        : { kind: "live", blend: false, quotes: requests.quotes }
      : null,
    refresh,
  );
  const live = useMemo(
    () =>
      pool.data || quotes.data
        ? {
            pool: pool.data?.pool ?? null,
            quotes: quotes.data?.quotes ?? [],
            at: Math.min(pool.data?.at ?? Infinity, quotes.data?.at ?? Infinity),
          }
        : undefined,
    [pool.data, quotes.data],
  );
  const fees = useRead<Fees>(asked ? { kind: "fees", blend: requests.blend } : null, refresh);
  const bound = useMemo(() => {
    try {
      const result = bind(priced, live, pinned?.quotes);
      pinned?.sources.forEach((source, id) => result.source.set(id, source));
      return result;
    } catch (e) {
      return { ...bind(priced, undefined, pinned?.quotes), warnings: [message(e)] };
    }
  }, [priced, live, pinned]);
  const asOf = Math.min(
    ...[live?.pool?.at, fees.data?.at, ...(live?.quotes.map((q) => q.at) ?? [])].filter(
      (t): t is number => t !== undefined,
    ),
  );
  const [now, setNow] = useState(0);
  useEffect(() => {
    if (!asked) return;
    const update = () => setNow(Date.now());
    const timer = setInterval(update, 15_000);
    window.addEventListener("focus", update);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", update);
    };
  }, [asked]);
  return {
    ...bound,
    live,
    fees: fees.data,
    stale: now - asOf > MAX_AGE,
    asOf: Number.isFinite(asOf) ? asOf : undefined,
    readingRates: pool.loading || quotes.loading,
    errors: asked
      ? [
          ...new Set(
            [...requests.warnings, ...bound.warnings, pool.error, quotes.error, fees.error].filter(
              (s): s is string => !!s,
            ),
          ),
        ]
      : [],
  };
}
