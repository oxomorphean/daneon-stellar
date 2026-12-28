import type { Fees } from "../market/types";
import { SCALE, units } from "../payments/amount";
import { isInterest, type Drawing, type FlowNode } from "../strategy/compiler";
import type { Action } from "../strategy/schema";

export type Change = {
  asset: string;
  amount: bigint;
  place: "wallet" | "supplied" | "pool" | "debt";
};

export type StepForecast = {
  id: number;
  kind: Action;
  issue?: string;
  /** What the wallet, the deposits and the debt gain or lose when the step runs. */
  changes: Change[];
  /** Interest earned, or owed as a negative number, once the term is over. */
  later?: { asset: string; amount: bigint; days: number };
  /** An interest step still waiting for its rate. */
  unrated: boolean;
  /** Network fee in stroops. Undefined when it was not measured. */
  fee?: bigint;
  /** Wallet balances after this step and every step before it. */
  wallet: { asset: string; amount: bigint }[];
};

export type Forecast = {
  asset: string;
  steps: StepForecast[];
  /** Longest interest term. Zero when nothing earns or costs interest. */
  days: number;
  assumed: boolean;
  complete: boolean;
  /** Assets whose price moves the result. */
  volatile: string[];
  paid: { asset: string; amount: bigint }[];
  wallet: { asset: string; amount: bigint }[];
  fees?: bigint;
  /** Profit or loss in the starting asset after a price change in percent. Payments are not a loss. */
  result: (shock: number) => number | undefined;
};

export type FeeRates = { classic: bigint; supply: bigint | null };

/** The middle of the fees recently paid on the network. */
export function estimates(fees: Fees): FeeRates {
  const paid = fees.blend?.supply
      .map((r) => BigInt(r.fee))
      .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
    mid = paid ? paid.length >> 1 : 0;
  return {
    classic: BigInt(fees.classic),
    supply: paid ? (paid.length % 2 ? paid[mid] : (paid[mid - 1] + paid[mid]) / 2n) : null,
  };
}

/** Used only when the plan does not say how long. Always shown next to the number. */
export const ASSUMED_DAYS = 30;
const stable = new Set(["USDC", "EURC", "USDT", "DUSD"]);
const plain = (value: bigint) => Number(value) / Number(SCALE);

function interest(node: FlowNode, days: number) {
  return (node.input! * units(node.step!.rate, true) * BigInt(days)) / (100n * SCALE * 365n);
}

function feeFor(node: FlowNode, rates: FeeRates | undefined) {
  const { kind, term } = node.step!;
  if (kind === "reserve") return 0n;
  if (!rates || kind === "borrow") return;
  if (kind === "lend") return rates.supply ?? undefined;
  return kind === "dca" ? rates.classic * BigInt(term || "1") : rates.classic;
}

export function forecast({ plan, nodes }: Drawing, rates?: FeeRates): Forecast {
  const wallet = new Map([[plan.asset, nodes[0].output ?? 0n]]),
    paid = new Map<string, bigint>();
  // Marked at the plan's own exchange rates, in the starting asset.
  const price = new Map([[plan.asset, 1]]);
  const add = (book: Map<string, bigint>, asset: string, amount: bigint) =>
    book.set(asset, (book.get(asset) ?? 0n) + amount);
  const balances = (book: Map<string, bigint>) =>
    [...book].filter(([, amount]) => amount !== 0n).map(([asset, amount]) => ({ asset, amount }));
  const extra: { asset: string; amount: bigint }[] = [],
    pools: { input: number; from: string; to: string }[] = [];
  let days = 0,
    assumed = false,
    fees: bigint | undefined = rates && 0n;

  const steps = nodes.slice(1).map((node): StepForecast => {
    const { kind, target, rate, term } = node.step!,
      { id, input, output, source, asset } = node;
    const ready = !node.issue && input !== undefined && output !== undefined;
    const changes: Change[] = [];
    let later: StepForecast["later"];
    if (ready && input) {
      if (kind === "lend")
        changes.push(
          { asset, amount: -input, place: "wallet" },
          { asset, amount: input, place: "supplied" },
        );
      else if (kind === "borrow")
        changes.push(
          { asset, amount: input, place: "wallet" },
          { asset, amount: input, place: "debt" },
        );
      else if (kind === "pay") {
        changes.push({ asset, amount: -input, place: "wallet" });
        add(paid, asset, input);
      } else if (kind === "swap" || kind === "dca")
        changes.push(
          { asset: source, amount: -input, place: "wallet" },
          { asset: target, amount: output, place: "wallet" },
        );
      else if (kind === "pool") {
        changes.push(
          { asset: source, amount: -input, place: "wallet" },
          { asset: source, amount: input - input / 2n, place: "pool" },
          { asset: target, amount: output, place: "pool" },
        );
        pools.push({ input: plain(input), from: source, to: target });
      }
      for (const { asset: held, amount, place } of changes)
        if (place === "wallet") add(wallet, held, amount);
      if ((kind === "swap" || kind === "dca" || kind === "pool") && !price.has(asset)) {
        price.set(
          asset,
          ((price.get(source) ?? 0) * plain(kind === "pool" ? input / 2n : input)) / plain(output),
        );
      }
      if (isInterest(kind) && rate) {
        const length = Number(term || ASSUMED_DAYS),
          gain = interest(node, length);
        assumed ||= !term;
        days = Math.max(days, length);
        later = { asset, amount: kind === "lend" ? gain : -gain, days: length };
        extra.push(later);
      }
      if (kind === "lend") extra.push({ asset, amount: input });
      if (kind === "borrow") extra.push({ asset, amount: -input });
    }
    const fee = ready ? feeFor(node, rates) : undefined;
    fees = fees === undefined || fee === undefined ? undefined : fees + fee;
    return {
      id,
      kind,
      issue: node.issue,
      changes,
      later,
      unrated: ready && isInterest(kind) && !rate,
      fee,
      wallet: balances(wallet),
    };
  });

  const complete = !nodes[0].issue && steps.every((s) => !s.issue && !s.unrated);
  const held = [...balances(wallet), ...extra],
    spent = balances(paid);
  const moving = new Set(
    [...held.map((h) => h.asset), ...pools.flatMap((p) => [p.from, p.to])].filter(
      (a) => !stable.has(a),
    ),
  );
  // A payment is worth what it was on the day it left.
  const settled = spent.reduce(
    (sum, { asset, amount }) => sum + plain(amount) * (price.get(asset) ?? 0),
    0,
  );
  const total = (shock: number) => {
    const move = (asset: string) =>
      (stable.has(asset) ? 1 : 1 + shock / 100) / (stable.has(plan.asset) ? 1 : 1 + shock / 100);
    return (
      settled +
      held.reduce(
        (sum, { asset, amount }) => sum + plain(amount) * (price.get(asset) ?? 0) * move(asset),
        0,
      ) +
      // A constant product pair, before trading fees.
      pools.reduce(
        (sum, { input, from, to }) =>
          sum + input * (price.get(from) ?? 0) * Math.sqrt(move(from) * move(to)),
        0,
      )
    );
  };
  const start = plain(nodes[0].output ?? 0n);
  // Holding only the starting asset, a price change does not alter the count of it.
  const exposed = complete && moving.size > 0 && Math.abs(total(-30) - total(0)) > 1e-9;
  return {
    asset: plan.asset,
    steps,
    days,
    assumed,
    complete,
    volatile: exposed ? [...moving] : [],
    paid: spent,
    wallet: balances(wallet),
    fees,
    result: (shock) => (complete ? total(shock) - start : undefined),
  };
}
