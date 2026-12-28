import { useEffect, useState } from "react";
import { MarketError } from "@/lib/market/types";
import { checkAnswer, type Answer, type Kind, type TradeRequest } from "@/lib/trade/types";

type Seen = { at: number; data: unknown };
// Shared by every block and page, so moving between them shows the last answer at once.
const seen = new Map<string, Seen>();
const waiting = new Map<string, Promise<unknown>>();
// Everyone showing the same question hears its new answer together, so two places never show two figures.
const heard = new Map<string, Set<(data: unknown) => void>>();

function hear(key: string, tell: (data: unknown) => void) {
  const all = heard.get(key) ?? new Set();
  heard.set(key, all.add(tell));
  return () => {
    all.delete(tell);
    if (!all.size) heard.delete(key);
  };
}

function read(key: string, kind: Kind) {
  const running = waiting.get(key);
  if (running) return running;
  const work = (async () => {
    const response = await fetch("/api/trade", {
      method: "POST",
      cache: "no-store",
      headers: { "Content-Type": "application/json" },
      body: key,
      signal: AbortSignal.timeout(50_000),
    });
    const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
    if (!response.ok)
      throw new MarketError(
        typeof body?.message === "string" ? body.message : "The market source did not respond.",
      );
    const data = checkAnswer(kind, body);
    if (seen.size > 150) seen.delete(seen.keys().next().value!);
    seen.set(key, { at: Date.now(), data });
    heard.get(key)?.forEach((tell) => tell(data));
    return data;
  })().finally(() => waiting.delete(key));
  waiting.set(key, work);
  return work;
}

/** Reads public market data and keeps it current while the page is visible. */
export function useFeed<K extends Kind>(
  request: Extract<TradeRequest, { kind: K }> | null,
  every = 0,
  wait = 0,
) {
  const key = request ? JSON.stringify(request) : "";
  const [result, setResult] = useState<{ key: string; data?: unknown; error?: string }>(),
    [version, setVersion] = useState(0);
  useEffect(() => {
    if (!key) return;
    let on = true,
      timer: ReturnType<typeof setTimeout>;
    const leave = hear(key, (data) => setResult({ key, data }));
    const kind = (JSON.parse(key) as TradeRequest).kind;
    async function load() {
      const old = seen.get(key);
      if (old && on) setResult({ key, data: old.data });
      if (!document.hidden && (!old || Date.now() - old.at > Math.max(4000, every * 0.8))) {
        try {
          const data = await read(key, kind);
          if (on) setResult({ key, data });
        } catch (e) {
          if (on)
            setResult({
              key,
              data: old?.data,
              error:
                e instanceof MarketError
                  ? e.message
                  : "No verified response. Refresh to try again.",
            });
        }
      }
      if (on && every) timer = setTimeout(load, every);
    }
    timer = setTimeout(load, wait);
    return () => {
      on = false;
      leave();
      clearTimeout(timer);
    };
  }, [key, every, wait, version]);
  const now = key && result?.key === key ? result : undefined;
  return {
    data: now?.data as Answer<K> | undefined,
    error: now?.error,
    loading: !!key && !now,
    retry: () => setVersion((v) => v + 1),
  };
}

/** One fresh answer, outside of any page. */
export async function readTrade<K extends Kind>(
  kind: K,
  request: Extract<TradeRequest, { kind: K }>,
) {
  return (await read(JSON.stringify(request), kind)) as Answer<K>;
}
