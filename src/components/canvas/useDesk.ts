import { useEffect, useMemo, useState } from "react";
import { testnetRuns } from "@/lib/settlement/strategy";
import { usesOf, type Desk, type DeskTerms } from "@/lib/sim/desk";
import type { Token } from "@/lib/trade/tokens";
import { useFeed } from "../trade/useFeed";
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

/** Prices and Blend rates for one strategy, and whether every one of them is live. */
export function useDesk(
  { now, real, asked }: Pick<Market, "now" | "real" | "asked">,
  desk: Pick<Desk, "asset" | "legs">,
): {
  terms: DeskTerms;
  priced: boolean;
  loading: boolean;
  /** Set when these are Testnet figures. */
  testnet?: "live" | "loading" | "failed";
} {
  const chain = useTestnetTerms(!!useChain(desk).real),
    extra = usesOf(desk).filter((c) => c !== "XLM" && c !== "USDC"),
    { data, loading } = useFeed<"board">(asked && extra.length ? { kind: "board" } : null, 60_000);
  const terms = useMemo(
    () =>
      data
        ? {
            ...now.desk,
            prices: Object.fromEntries(
              data.rows.flatMap((r) => (r.price === null ? [] : [[r.code, r.price]])),
            ) as Partial<Record<Token, number>>,
          }
        : now.desk,
    [now, data],
  );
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
  return { terms, loading, priced: real && extra.every((c) => terms.prices?.[c] !== undefined) };
}
