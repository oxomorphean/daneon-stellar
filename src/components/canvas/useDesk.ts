import { useEffect, useMemo, useState } from "react";
import { testnetRuns } from "@/lib/settlement/strategy";
import { usesOf, type Desk, type DeskTerms } from "@/lib/sim/desk";
import type { Token } from "@/lib/trade/tokens";
import { FAST, useFeed } from "../trade/useFeed";
import { useAccount } from "../wallet/Account";
import type { Market } from "./useCanvas";

let last: DeskTerms | undefined;

/** Testnet has its own market, and Blend there its own price for XLM. A strategy about to be signed is drawn with both. */
function useTestnetTerms(on: boolean) {
  const [state, setState] = useState<{ terms?: DeskTerms; failed?: boolean }>({ terms: last });
  useEffect(() => {
    if (!on) return;
    const stop = new AbortController(),
      read = () =>
        void testnetRuns.terms(stop.signal).then(
          (terms) => {
            if (!stop.signal.aborted) {
              last = terms;
              setState({ terms });
            }
          },
          () => {
            if (!stop.signal.aborted) setState((old) => ({ ...old, failed: true }));
          },
        );
    read();
    const timer = setInterval(read, 60_000);
    return () => {
      stop.abort();
      clearInterval(timer);
    };
  }, [on]);
  return on ? state : undefined;
}

/** The connected Testnet address, when every token of the strategy exists there. */
export function useChain(desk: Pick<Desk, "asset" | "legs">) {
  const { signer, settlement, account } = useAccount(),
    wallet = signer === "wallet" && !settlement?.rehearsal ? account?.address : undefined,
    missing = usesOf(desk).filter((c) => c !== "XLM" && c !== "USDC");
  return { wallet, missing, real: wallet && !missing.length ? wallet : undefined };
}

/** Live prices of tokens other than XLM and USDC. */
export function usePrices(asked: boolean, wanted: Token[]) {
  const spots = useFeed<"spots">(asked && wanted.length ? { kind: "spots" } : null, FAST),
    fair = spots.data,
    // A token nobody quotes fairly right now still has its last trades, which are slower to read.
    quoted = fair?.rows.map((r) => r.code).join() ?? "",
    thin = fair ? !wanted.every((c) => quoted.split(",").includes(c)) : !!spots.error,
    board = useFeed<"board">(asked && thin ? { kind: "board" } : null, FAST),
    traded = board.data;
  const prices = useMemo(
    () =>
      fair || traded
        ? (Object.fromEntries(
            [...(traded?.rows ?? []), ...(fair?.rows ?? [])].flatMap((r) =>
              r.price === null ? [] : [[r.code, r.price]],
            ),
          ) as Partial<Record<Token, number>>)
        : undefined,
    [fair, traded],
  );
  return {
    prices,
    loading: spots.loading || (thin && board.loading),
    since: spots.since,
    priced: wanted.every((c) => prices?.[c] !== undefined),
    error: thin ? board.error : undefined,
    /** Either source may be the one that comes back. */
    retry: () => {
      spots.retry();
      if (thin) board.retry();
    },
  };
}

/** Prices and Blend rates for one strategy, and whether every one of them is live. */
export function useDesk(
  { now, real, asked, at }: Pick<Market, "now" | "real" | "asked" | "at">,
  desk: Pick<Desk, "asset" | "legs">,
): {
  terms: DeskTerms;
  priced: boolean;
  loading: boolean;
  /** The oldest of the live prices in use. */
  since?: number;
  /** Set when these are Testnet figures. */
  testnet?: "live" | "loading" | "failed";
} {
  const chain = useTestnetTerms(!!useChain(desk).real),
    extra = usesOf(desk).filter((c) => c !== "XLM" && c !== "USDC"),
    { prices, loading, since, priced: known } = usePrices(asked, extra);
  const terms = useMemo(() => (prices ? { ...now.desk, prices } : now.desk), [now, prices]);
  // Testnet prices decide the amounts to sign. Its lending rates are nobody's market, so what a strategy earns keeps the real ones.
  const signed = chain?.terms,
    there = useMemo(
      () => signed && { ...signed, supply: terms.supply, borrow: terms.borrow },
      [signed, terms],
    );
  if (chain)
    return {
      terms: there ?? terms,
      loading: !chain.terms && !chain.failed,
      priced: !!chain.terms,
      testnet: chain.terms ? "live" : chain.failed ? "failed" : "loading",
    };
  const priced = real && known;
  return {
    terms,
    loading,
    priced,
    since: priced ? Math.min(at ?? Infinity, since ?? Infinity) : undefined,
  };
}
