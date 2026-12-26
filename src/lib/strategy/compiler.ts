import { formatted, MAX_AMOUNT, SCALE, units } from "../payments/amount";
import { checkPlan, fraction, needsAsset, type Action, type Plan, type Step } from "./schema";

const HUNDRED = 100n * SCALE;

export function titleFor(step: Step): string {
  switch (step.kind) {
    case "lend": return step.target ? "Lend on " + step.target : "Lend";
    case "borrow": return step.target ? "Borrow on " + step.target : "Borrow";
    case "swap": return "Swap to " + step.target;
    case "pool": return "Pool with " + step.target;
    case "dca": return "Buy " + step.target + " over time";
    case "reserve": return "Keep liquid";
    case "pay": return step.target;
  }
}

export function money(value: bigint | undefined, asset: string) {
  return value === undefined ? "Pending" : formatted(value) + " " + asset;
}

export type FlowNode = {
  id: number;
  parent: number;
  title: string;
  depth: number;
  step?: Step;
  source: string;
  asset: string;
  input?: bigint;
  output?: bigint;
  free?: bigint;
  issue?: string;
  interest?: bigint;
  children: number[];
};
export type Drawing = {
  plan: Plan;
  nodes: FlowNode[];
  depth: number;
  issues: FlowNode[];
};

export function split(total: bigint, steps: Step[]) {
  let percentSum = 0n, residual = total;
  const shares = steps.map(step => {
    if (step.size === "rest" || step.size === "equal") return undefined;
    const percent = fraction(step.size);
    const ratio = percent === undefined ? undefined : units(percent);
    if (ratio !== undefined) percentSum += ratio;
    const value = ratio === undefined ? units(step.size) : total * ratio / HUNDRED;
    residual -= value;
    return value;
  });
  const short = residual < 0n || percentSum > HUNDRED;
  if (!short) {
    // The final equal share receives any dust. No funds disappear or get created.
    let portions = BigInt(shares.filter(v => v === undefined).length);
    for (const [index, value] of shares.entries()) {
      if (value !== undefined) continue;
      const part = residual / portions--;
      shares[index] = part;
      residual -= part;
    }
  }
  return { residual, shares, short };
}

export function isInterest(kind: Action) {
  return kind === "lend" || kind === "borrow";
}

export type QuotedValue = {amount:bigint;received:bigint;source:string;target:string};

function calculate(node: FlowNode, step: Step, input: bigint, quote?:QuotedValue) {
  if (!input && step.kind==="reserve" && step.size==="rest") {
    node.output=0n;
    return;
  }
  if (!input) {
    node.issue = "No funds left for this step";
    return;
  }
  if (needsAsset(step.kind)) {
    if (!step.rate) {
      node.issue = "Set " + step.target + " per " + node.source;
      return;
    }
    if (step.kind === "dca" && (!step.term || BigInt(step.term) > input)) {
      node.issue = step.term ? "Too little for this many buys" : "Set the number of buys";
      return;
    }
    const rate = units(step.rate);
    if (step.kind === "swap" && quote?.amount===input && quote.source===node.source && quote.target===node.asset) {
      node.output=quote.received;
    } else if (step.kind === "dca") {
      const { each, final, count } = tranches(input, step.term);
      node.output = each * rate / SCALE * (count - 1n) + final * rate / SCALE;
      if (each * rate / SCALE === 0n) node.issue = "Too little per purchase";
    } else {
      // For the pool we display the counter-asset side, not an invented LP token.
      node.output = (step.kind === "pool" ? input / 2n : input) * rate / SCALE;
    }
    if (!node.output || node.output > MAX_AMOUNT || node.issue) {
      node.issue ??= node.output ? "Output exceeds the amount limit" : "Below asset precision";
      node.output = undefined;
    }
  } else {
    node.output = input;
    if (isInterest(step.kind) && step.rate && step.term) {
      node.interest = input * units(step.rate, true) * BigInt(step.term) / (HUNDRED * 365n);
    }
  }
}

/** Drafts are untrusted. Evaluate in topological order, once per source, in integer stroops. */
export function compile(value: Plan, quotes?:ReadonlyMap<number,QuotedValue>): Drawing {
  const plan = checkPlan(value);
  const capital = units(plan.capital);
  const nodes: FlowNode[] = [{
    id: 0, parent: -1, title: "Starting balance", depth: 0, source: plan.asset, asset: plan.asset,
    input: capital, output: capital, children: [],
  }];
  for (const [index, step] of plan.steps.entries()) {
    const parent = nodes[step.parent];
    parent.children.push(index + 1);
    nodes.push({
      id: index + 1, parent: step.parent, depth: parent.depth + 1, title: titleFor(step), step,
      source: parent.asset, asset: needsAsset(step.kind) ? step.target : parent.asset, children: [],
    });
  }
  for (const node of nodes) {
    if (!node.children.length) {
      if (node.step?.kind === "borrow" || node.step?.kind === "swap") node.free = node.output;
      continue;
    }
    if (node.output === undefined || node.issue) {
      for (const id of node.children) nodes[id].issue = "Waiting for " + node.title;
      continue;
    }
    const group = split(node.output, node.children.map(id => plan.steps[id - 1]));
    if (group.short) {
      node.issue = group.residual < 0n ? money(-group.residual, node.asset) + " over budget" : "Percentages exceed 100%";
    } else if (node.step?.kind !== "lend") {
      node.free = group.residual;
    }
    for (const [i, id] of node.children.entries()) {
      const child = nodes[id];
      const input = group.shares[i];
      child.input = input;
      if (group.short || input === undefined) child.issue = "Over budget at " + node.title.toLowerCase();
      else calculate(child, plan.steps[id - 1], input, quotes?.get(child.id));
    }
  }
  return { plan, nodes, depth: Math.max(...nodes.map(n => n.depth)), issues: nodes.filter(n => n.issue) };
}

export function tranches(input: bigint, term: string) {
  const count = BigInt(term);
  const each = input / count;
  return { count, each, final: input - each * (count - 1n) };
}

/** Approximate loss relative to simply holding a 50/50 constant product pair, no fees.
 * The dimensionless shock is independent of balances and never used as a payment value. */
export function poolChange(shock: number) {
  if (!Number.isFinite(shock) || shock <= -100 || shock > 500) throw new RangeError("Invalid price change");
  const ratio = 1 + shock / 100;
  return (100 * (2 * Math.sqrt(ratio) / (1 + ratio) - 1)).toFixed(2);
}

export function explain(node: FlowNode) {
  if (node.issue) return node.issue;
  if (!node.step) return node.free ? money(node.free, node.asset) + " unallocated" : "Fully allocated";
  const { kind, size, rate, term } = node.step;
  switch (kind) {
    case "lend": case "borrow":
      return [rate ? rate + "% APR" : "", term ? term + " days" : ""].filter(Boolean).join(" · ") ||
        (kind === "lend" ? "Deposit" : "Loan principal");
    case "dca": return term + " buys · " + money(node.input,node.source);
    case "swap": return "From " + money(node.input, node.source);
    case "pool": return money((node.input ?? 0n) - (node.input ?? 0n) / 2n, node.source) + " + " + money(node.output, node.asset);
    case "pay": return size === "equal" ? "Equal share" : "Payment";
    case "reserve": return size === "rest" ? "Remaining balance" : "Reserve";
  }
}
