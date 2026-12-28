import { units } from "../payments/amount";
import type { Out } from "./sell";

/** One price step of a copied market: this many tokens bring this much USDC. Both in stroops. */
export type Level = { sold: bigint; got: bigint };

/** What the person signs. Every amount is an exact decimal. */
export type Exit = {
  asset: string;
  held: string;
  levels: Level[];
  /** Sold at once. `floor` is the least the loss limit accepts, and the ledger enforces it. */
  sell?: { amount: string; floor: string; quoted: string };
  /** Offered at a price and left waiting. */
  wait?: { amount: string; price: string };
};

const text = (n: number) => n.toFixed(7);

/** Turns live quotes for growing sizes into price steps, so that selling a quoted size on the copy brings the quoted amount. */
export function ladder(all: Out[]): Level[] {
  const levels: Level[] = [];
  let sold = 0n,
    got = 0n;
  for (const out of all.filter((o) => o.got !== undefined).sort((a, b) => a.sold - b.sold)) {
    const next = { sold: units(text(out.sold)) - sold, got: units(text(out.got!), true) - got };
    if (next.sold <= 0n || next.got <= 0n) continue;
    sold += next.sold;
    got += next.got;
    // An exchange fills its best price first. A step that pays more than the one before it is averaged with it.
    let step = next;
    while (levels.length && step.got * levels.at(-1)!.sold > levels.at(-1)!.got * step.sold) {
      const last = levels.pop()!;
      step = { sold: step.sold + last.sold, got: step.got + last.got };
    }
    levels.push(step);
  }
  return levels;
}

const INT32 = 2_147_483_647n;

/** A ratio the ledger can hold, as close as two 32-bit integers get. */
export function ratio(n: bigint, d: bigint): { n: number; d: number } {
  let [a, b] = [n, d],
    [n0, d0, n1, d1] = [0n, 1n, 1n, 0n];
  while (b) {
    const q = a / b,
      n2 = q * n1 + n0,
      d2 = q * d1 + d0;
    if (n2 > INT32 || d2 > INT32) break;
    [n0, d0, n1, d1] = [n1, d1, n2, d2];
    [a, b] = [b, a % b];
  }
  if (!n1 || !d1) throw new Error("This price is outside what the ledger can hold.");
  return { n: Number(n1), d: Number(d1) };
}

/** The least a sale may bring at this loss limit. */
export const floorOf = (sold: number, rate: number, limit: number) =>
  text(sold * rate * (1 - limit / 100));

export function exitOf({
  asset,
  full,
  all,
  first,
  rate,
  limit,
  wait,
}: {
  asset: string;
  full: Out;
  all: Out[];
  first?: Out;
  rate: number;
  limit: number;
  wait?: { amount: string; price: number };
}): Exit {
  return {
    asset,
    held: text(full.sold),
    levels: ladder(all),
    ...(first && {
      sell: {
        amount: text(first.sold),
        floor: floorOf(first.sold, rate, limit),
        quoted: text(first.got!),
      },
    }),
    ...(wait && { wait: { amount: wait.amount, price: text(wait.price) } }),
  };
}
