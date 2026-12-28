import { readJSON } from "../../intent/http";
import { MarketError, requireData } from "../types";

/** The public server allows about 100 price history reads in five minutes. A provider of your own lifts that. */
export const HORIZON =
  process.env.DANEON_HORIZON_URL?.replace(/\/$/, "") || "https://horizon.stellar.org";

const BUSY = "The public Stellar server has reached its limit. Prices return within five minutes.";
// Each kind of read has its own allowance. Asking again while refused prolongs it, so that kind waits half a minute.
const quiet = new Map<string, number>();
export const RPC = "https://mainnet.sorobanrpc.com";
export const LENDWISE = "https://lendwise.fi/api/graphql";

export async function request(
  url: string,
  body: unknown | undefined,
  signal: AbortSignal,
  maxBytes = 640_000,
) {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(19_000)]);
  const kind = url.startsWith(HORIZON + "/")
    ? url.slice(HORIZON.length + 1).split(/[/?]/)[0]
    : undefined;
  requireData(!kind || Date.now() >= (quiet.get(kind) ?? 0), BUSY);
  const response = await fetch(url, {
    method: body === undefined ? "GET" : "POST",
    redirect: "error",
    cache: "no-store",
    headers:
      body === undefined ? { Accept: "application/json" } : { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: timeout,
  });
  if (kind && response.status === 429) {
    quiet.set(kind, Date.now() + 30_000);
    throw new MarketError(BUSY);
  }
  requireData(response.ok, "A market source is temporarily unavailable. Retry in a moment.");
  const data = await readJSON(response, maxBytes);
  requireData(data !== undefined, "The market response exceeded its limit.");
  return data;
}

type ReadMethod = "getHealth" | "getNetwork" | "getEvents" | "getLedgerEntries";

export async function rpc(method: ReadMethod, params: object, signal: AbortSignal) {
  const envelope = await request(RPC, { jsonrpc: "2.0", method, params, id: 1 }, signal, 1_200_000);
  requireData(
    typeof envelope === "object" &&
      envelope !== null &&
      "id" in envelope &&
      envelope.id === 1 &&
      !("error" in envelope) &&
      "result" in envelope,
    "Stellar RPC could not verify this pool.",
  );
  return envelope.result;
}

// Coalesce concurrent reads. Only successful results live past the request. A consumer
// cancelling its own request must not abort a shared read needed by another tab.
export function cached<T>(ttl: number, timeout: number, capacity: number) {
  const entries = new Map<string, { expires: number; result: Promise<T> }>();
  return function read(key: string, load: (signal: AbortSignal) => Promise<T>) {
    const now = Date.now();
    const current = entries.get(key);
    if (current && current.expires > now) return current.result;
    if (entries.size >= capacity) {
      for (const [k, v] of entries) if (v.expires <= now) entries.delete(k);
      if (entries.size >= capacity) entries.delete(entries.keys().next().value!);
    }
    const result = load(AbortSignal.timeout(timeout));
    entries.set(key, { expires: now + ttl, result });
    result.catch(() => {
      if (entries.get(key)?.result === result) entries.delete(key);
    });
    return result;
  };
}

export async function sourced<T>(name: string, read: () => Promise<T>) {
  try {
    return await read();
  } catch (e) {
    throw new MarketError(
      name + " · " + (e instanceof MarketError ? e.message : "No verified response. Please retry."),
    );
  }
}

export async function batches<T, U>(items: T[], count: number, fn: (v: T) => Promise<U>) {
  const out: U[] = [];
  for (let i = 0; i < items.length; i += count)
    out.push(...(await Promise.all(items.slice(i, i + count).map(fn))));
  return out;
}
