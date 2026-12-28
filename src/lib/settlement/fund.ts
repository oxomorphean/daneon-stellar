import { Operation } from "@stellar/stellar-sdk/base";
import { decimal, units } from "../payments/amount";
import type { DeskTerms, Node } from "../sim/desk";
import { rehearse } from "../sim/execute";
import { deep, marketOf, priceFor } from "./direct";
import { requireState } from "./errors";
import { amount, builder, coin, snapshot, type View } from "./ledger";
import { openLine } from "./payments";
import type { Runtime } from "./service";
import type { Funded, Short } from "./strategy";
import { memory, review, submit } from "./submission";

// Friendbot hands out XLM only, and Testnet sells little USDC. A throwaway wallet buys the USDC a strategy starts with,
// as long as the market can sell it near its own price.

/** XLM kept back for reserves and the fees of every signature. */
const KEEP = units("5");

/** USDC a strategy takes from the same offers later on, for each USDC it starts with. */
export function laterShare(nodes: Node[], terms: DeskTerms) {
  return (
    rehearse(nodes, terms).reduce(
      (sum, { fill }) => sum + (fill?.from === "XLM" && fill.to === "USDC" ? fill.received : 0),
      0,
    ) / nodes[0].amount
  );
}

/** A figure someone would type, never above what fits. */
export const plain = (n: number) => {
  if (n < 1) return 0;
  const step = n >= 10 ? 10 ** (Math.floor(Math.log10(n)) - 1) : 0.1;
  return Number((Math.floor(n / step + 1e-9) * step).toFixed(1));
};

/** What the market can do for this wallet: the most capital it can start with, and what the missing part costs in XLM if that is enough. */
export async function supply(view: View, nodes: Node[], terms: DeskTerms, signal: AbortSignal) {
  const { XLM, USDC } = view.assets,
    need = amount(nodes[0].amount.toFixed(7)),
    have = view.funds.USDC,
    gap = need - have;
  const market = await marketOf(XLM, USDC, signal),
    { depth, price } = deep(market),
    free = view.funds.XLM - KEEP;
  // Half of it at most, so the next person still finds a market.
  const held = Number(decimal(have)),
    sold = Number(decimal(depth)) / 2,
    afford = free > 0n && price ? (Number(decimal(free)) / price) * 0.95 : 0;
  const there = (sold + held) / (1 + laterShare(nodes, terms)),
    most = Math.min(there, held + afford);
  return {
    gap,
    paid: nodes[0].amount <= most ? priceFor(market, gap) : undefined,
    short: { coin: "USDC", most: plain(most), market: there <= held + afford } satisfies Short,
  };
}

/** Without a market to buy from, the capital is what the wallet holds. */
export const heldOnly = (coin: "XLM" | "USDC", have: bigint): Short => {
  const left = coin === "XLM" ? have - KEEP : have;
  return { coin, most: left > 0n ? plain(Number(decimal(left))) : 0, market: false };
};

/** Makes sure the wallet holds the capital before the first signature. Only a throwaway wallet buys what is missing. */
export async function fundFor(
  io: Runtime,
  { nodes, terms }: { nodes: Node[]; terms: DeskTerms },
  signal: AbortSignal,
): Promise<Funded> {
  const issuer = await io.issuer(signal),
    signer = await io.connect();
  await signer.check();
  const view = await snapshot(signer.source, issuer),
    start = coin(nodes[0].coin),
    have = view.funds[start];
  if (have - (start === "XLM" ? KEEP : 0n) >= amount(nodes[0].amount.toFixed(7)))
    return { ready: true };
  if (start === "XLM" || signer.kind !== "disposable")
    return { ready: false, ...heldOnly(start, have) };
  const { gap, paid, short } = await supply(view, nodes, terms, signal);
  if (!paid) return { ready: false, ...short };
  const draft = builder(view),
    limit = paid + paid / 100n;
  openLine(draft, view);
  requireState(view.funds.XLM >= limit + view.bid * 2n, "funds");
  draft.addOperation(
    Operation.pathPaymentStrictReceive({
      sendAsset: view.assets.XLM,
      sendMax: decimal(limit),
      destination: view.source,
      destAsset: view.assets.USDC,
      destAmount: decimal(gap),
      path: [],
    }),
  );
  // The wallet lives in this tab, and a repeat would carry the same sequence number, so no record on disk is needed.
  const { hash } = await io.exclusive(() =>
    submit(
      memory(),
      review(draft.build()),
      signer,
      signal,
      () => {},
      async () => {
        requireState((await io.issuer(signal)) === issuer, "changed");
      },
    ),
  );
  return { ready: true, hash };
}
