import { useEffect, useState } from "react";
import { MarketError } from "@/lib/market/types";
import { checkAnswer, type Answer, type Kind, type TradeRequest } from "@/lib/trade/types";

/** Prices are asked again this often, and called old after three answers in a row went missing. */
export const FAST = 10_000,
  OLD = 30_000;

/** `at` is when it arrived and `since` when it was true, both on the clock of this page. */
type Seen = { at: number; since: number; data: unknown };
// Shared by every block and page, so moving between them shows the last answer at once.
const seen = new Map<string, Seen>();
const waiting = new Map<string, Promise<Seen>>();
// Everyone showing the same question hears its new answer together, so two places never show two figures.
const heard = new Map<string, Set<(answer: Seen) => void>>();

function hear(key: string, tell: (answer: Seen) => void) {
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
    const data = checkAnswer(kind, body),
      now = Date.now(),
      // The server dates its reply, so the age of an answer does not depend on this computer's clock.
      sent = Date.parse(response.headers.get("date") ?? "") || data.at,
      answer = { at: now, since: now - Math.max(0, sent - data.at), data };
    if (seen.size > 150) seen.delete(seen.keys().next().value!);
    seen.set(key, answer);
    heard.get(key)?.forEach((tell) => tell(answer));
    return answer;
  })().finally(() => waiting.delete(key));
  waiting.set(key, work);
  return work;
}

/** Reads public market data and keeps it current while the page is visible.
 * One that belongs to another answer passes when that arrived as `after`, and is never older. */
export function useFeed<K extends Kind>(
  request: Extract<TradeRequest, { kind: K }> | null,
  every = 0,
  wait = 0,
  after = 0,
) {
  const key = request ? JSON.stringify(request) : "";
  const [result, setResult] = useState<{
      key: string;
      data?: unknown;
      at?: number;
      since?: number;
      error?: string;
    }>(),
    [version, setVersion] = useState(0);
  useEffect(() => {
    if (!key) return;
    let on = true,
      busy = false,
      timer: ReturnType<typeof setTimeout>;
    const show = (answer: Seen) => setResult({ key, ...answer }),
      leave = hear(key, show);
    const kind = (JSON.parse(key) as TradeRequest).kind;
    async function load() {
      busy = true;
      const old = seen.get(key);
      if (old && on) show(old);
      const due = !old || old.at < after || Date.now() - old.at > Math.max(4000, every * 0.8);
      if (!document.hidden && due) {
        try {
          const answer = await read(key, kind);
          if (on) show(answer);
        } catch (e) {
          if (on)
            setResult({
              key,
              ...old,
              error:
                e instanceof MarketError
                  ? e.message
                  : "No verified response. Refresh to try again.",
            });
        }
      }
      busy = false;
      if (on && every) timer = setTimeout(load, every);
    }
    // A page that comes back to the front does not wait for its next turn.
    const back = () => {
      if (!every || busy || document.hidden) return;
      clearTimeout(timer);
      void load();
    };
    timer = setTimeout(load, wait);
    document.addEventListener("visibilitychange", back);
    return () => {
      on = false;
      leave();
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", back);
    };
  }, [key, every, wait, after, version]);
  const now = key && result?.key === key ? result : undefined;
  return {
    data: now?.data as Answer<K> | undefined,
    /** When this arrived, and when it was true. */
    at: now?.at,
    since: now?.since,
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
  return (await read(JSON.stringify(request), kind)).data as Answer<K>;
}
