import { decimal, SCALE, units } from "../payments/amount";
import type { Token } from "../trade/tokens";
import { blendValue, lends, other, priceOf, WALLET, type DeskTerms, type Node } from "./desk";

/** Runs a strategy one step at a time against a sandbox wallet that holds its starting amount.
 * Swaps settle at the quote they are given, and every later step is sized from what really arrived. */
export type Place = "wallet" | "supply" | "debt" | "pool";
export type Change = { place: Place; coin: Token; amount: number };

/** `live` marks a real Stellar quote. Without it the fill is the model price. */
export type Fill = {
  received: number;
  via: string[];
  live: boolean;
  /** Percent lost to the size of the order. */
  impact?: number | null;
};

export type Receipt = {
  id: string;
  at: number;
  /** The Stellar transaction, when the step really ran on Testnet. */
  hash?: string;
  estimated?: true;
  changes: Change[];
  /** What later steps may spend. */
  out: number;
  fill?: Fill & { from: Token; to: Token; spent: number };
};

export type Order = { from: Token; to: Token; amount: number };

const fixed = (n: number) => units(n.toFixed(7), true);
const numeric = (n: bigint) => Number(decimal(n));
const atoms = (n: number) => Math.floor(n * 1e7 + 1e-6) / 1e7;

/** What each source hands this step, after the fills so far. */
function taken(node: Node, nodes: Node[], done: Receipt[]) {
  return node.from.map((f) => {
    const source = f.id === WALLET ? nodes[0].amount : done.find((r) => r.id === f.id)?.out;
    if (source === undefined) throw new Error("The step before this one has not run.");
    const amount = lends(f.coin)
      ? numeric((fixed(source) * fixed(f.share)) / (100n * SCALE))
      : atoms((source * f.share) / 100);
    return { coin: f.coin, amount };
  });
}

/** The swap this step needs first. A repeated buy places only its first order. */
export function orderFor(node: Node, nodes: Node[], done: Receipt[]): Order | undefined {
  const [first, second] = taken(node, nodes, done);
  if (node.kind === "buy") return { from: first.coin, to: node.coin, amount: first.amount };
  if (node.kind === "dca")
    return {
      from: first.coin,
      to: node.coin,
      amount: lends(first.coin)
        ? numeric(fixed(first.amount) / BigInt(node.times!))
        : atoms(first.amount / node.times!),
    };
  if (node.kind === "pool" && !second)
    return {
      from: first.coin,
      to: node.pair!,
      amount: lends(first.coin) ? numeric(fixed(first.amount) / 2n) : atoms(first.amount / 2),
    };
}

export function settle(
  node: Node,
  nodes: Node[],
  done: Receipt[],
  terms: DeskTerms,
  fill?: Fill,
  at = Date.now(),
): Receipt {
  const parts = taken(node, nodes, done),
    order = orderFor(node, nodes, done),
    [first] = parts;
  if (order && !fill) throw new Error("This step needs a quote.");
  const swapped = order && { ...fill!, from: order.from, to: order.to, spent: order.amount };
  const make = (out: number, ...changes: Change[]): Receipt => ({
    id: node.id,
    at,
    out,
    changes: changes.filter((c) => c.amount !== 0),
    ...(swapped && { fill: swapped }),
  });
  const spend = (coin: Token, amount: number): Change => ({
      place: "wallet",
      coin,
      amount: -amount,
    }),
    gain = (place: Place, coin: Token, amount: number): Change => ({ place, coin, amount });
  if (node.kind === "supply") {
    const total = numeric(parts.reduce((n, p) => n + fixed(p.amount), 0n));
    return make(total, spend(first.coin, total), gain("supply", first.coin, total));
  }
  if (node.kind === "borrow") {
    if (!lends(first.coin)) throw new Error("Blend cannot lend against this token.");
    const coin = other(first.coin),
      amount =
        terms.oracle === undefined
          ? atoms((first.amount * blendValue(first.coin, terms)) / blendValue(coin, terms))
          : numeric(
              (fixed(first.amount) * fixed(blendValue(first.coin, terms))) /
                fixed(blendValue(coin, terms)),
            );
    return make(amount, gain("wallet", coin, amount), gain("debt", coin, amount));
  }
  if (node.kind === "buy" || node.kind === "dca")
    return make(
      swapped!.received,
      spend(order!.from, order!.amount),
      gain("wallet", order!.to, swapped!.received),
    );
  if (node.kind === "pool")
    return swapped
      ? make(
          0,
          spend(first.coin, first.amount),
          gain(
            "pool",
            first.coin,
            lends(first.coin)
              ? numeric(fixed(first.amount) - fixed(order!.amount))
              : atoms(first.amount - order!.amount),
          ),
          gain("pool", order!.to, swapped.received),
        )
      : make(0, ...parts.flatMap((p) => [spend(p.coin, p.amount), gain("pool", p.coin, p.amount)]));
  return make(parts.reduce((sum, p) => sum + p.amount, 0));
}

/** The model price, for a sample or while no live source is connected. */
export const modelFill = (order: Order, terms: DeskTerms): Fill => ({
  received: atoms((order.amount * priceOf(order.from, terms)) / priceOf(order.to, terms)),
  via: [],
  live: false,
});

/** The first steps of a run at model prices. */
export function rehearse(nodes: Node[], terms: DeskTerms, count = nodes.length - 1): Receipt[] {
  const done: Receipt[] = [];
  for (const node of nodes.slice(1, count + 1)) {
    const order = orderFor(node, nodes, done);
    done.push(settle(node, nodes, done, terms, order && modelFill(order, terms), 1));
  }
  return done;
}

export type Holding = { place: Place; coin: Token; amount: number };

export function holdings(nodes: Node[], done: Receipt[]): Holding[] {
  const sums = new Map<string, Holding>();
  for (const c of [
    { place: "wallet" as const, coin: nodes[0].coin, amount: nodes[0].amount },
    ...done.flatMap((r) => r.changes),
  ]) {
    const key = c.place + c.coin,
      old = sums.get(key);
    sums.set(key, { ...c, amount: (old?.amount ?? 0) + c.amount });
  }
  return [...sums.values()].filter((h) => Math.abs(h.amount) > 1e-6);
}

export const worth = (list: Holding[], terms: DeskTerms) =>
  list.reduce(
    (sum, h) => sum + h.amount * priceOf(h.coin, terms) * (h.place === "debt" ? -1 : 1),
    0,
  );
