import { z } from "zod";
import { fresh, known, other, positive, type Live } from "../market/types";
import { isToken, listed, type Token } from "../trade/tokens";
import { decimal, MAX_AMOUNT, SCALE, units } from "../payments/amount";
import {
  compile,
  tranches,
  type Drawing,
  type FlowNode,
  type QuotedValue,
} from "../strategy/compiler";
import { checkPlan, MAX_STEPS, planSchema, type Plan } from "../strategy/schema";

// Adapted from DaNeon's strategy-runs, demo/run, inventory, settle and reconcile.
// The only unit here is a Stellar asset atom. No floating point or USD equivalence.
export type StrategyRunMode = "step-by-step" | "batch";
export const MAX_STRATEGY_RUNS = 40;
export const INITIAL_USDC = units("1000");

export type Fault =
  | "funds"
  | "branch"
  | "missing"
  | "stale"
  | "pool"
  | "overflow"
  | "different"
  | "completed"
  | "limit"
  | "corrupt"
  | "storage"
  | "lock"
  | "changed"
  | "busy"
  | "unexpected";

export class DemoError extends Error {
  constructor(
    readonly code: Fault,
    readonly stepId = 0,
    readonly shortfall?: { value: bigint; asset: string },
  ) {
    super(code);
  }
}

const account = z.enum(["wallet", "supply", "debt", "lp", "payment"]);
export type DemoAccount = z.infer<typeof account>;

const change = z.strictObject({
  account,
  asset: planSchema.shape.asset,
  amount: z
    .string()
    .max(23)
    .regex(/^-?\d+(?:\.\d{1,7})?$/),
});

type DemoChange = z.infer<typeof change>;
const timestamp = z.int().positive().max(8640000000000000);

const receipt = z.strictObject({
  stepId: z.int().min(1).max(MAX_STEPS),
  at: timestamp,
  mode: z.enum(["step-by-step", "batch"]),
  market: z.boolean(),
  input: z.string().max(22),
  output: z.string().max(22),
  feed: z
    .strictObject({
      name: z.enum(["Stellar", "Blend"]),
      at: timestamp,
      rate: z.string().max(22),
      // A DCA quote sizes one purchase. A swap uses the exact received amount.
      received: positive.optional(),
    })
    .optional(),
  changes: z.array(change).max(3),
});

export type DemoReceipt = z.infer<typeof receipt>;

const runSchema = z.strictObject({
  id: z.string().min(1).max(64),
  plan: planSchema,
  market: z.boolean(),
  closed: z.boolean(),
  steps: z.array(receipt).min(1).max(MAX_STEPS),
});

export type StrategyRunRecord = z.infer<typeof runSchema>;
export type Inventory = Map<string, bigint>;
/** Tokens the person added to the 1,000 USDC the wallet opens with. */
export type Added = Partial<Record<Token, string>>;
export type DemoBook = { runs: StrategyRunRecord[]; inventory: Inventory; added?: Added };
/** One Stellar route quote for a single swap between any two listed tokens. */
export type Fill = { from: string; to: string; amount: string; received: string; at: number };

export type DemoInput = {
  plan: Plan;
  market: boolean;
  drawing: Drawing;
  live?: Live;
  fill?: Fill;
  revisionOf?: string;
};

/** A ticket order as a plan, priced by the exact amounts of its quote. */
export function fillInput(plan: Plan, fill: Fill): DemoInput {
  const amount = units(fill.amount),
    received = units(fill.received),
    rate = decimal((received * SCALE) / amount);
  return {
    plan,
    market: true,
    fill,
    drawing: compile(
      { ...plan, steps: plan.steps.map((s) => ({ ...s, rate })) },
      new Map([[1, { amount, received, source: fill.from, target: fill.to }]]),
    ),
  };
}

export function createStrategyRunId(prefix = "run"): string {
  return prefix + "_" + Date.now().toString(36) + "_" + Math.random().toString(36).slice(2, 8);
}

export function deriveStrategyRunStatus(run: StrategyRunRecord) {
  if (run.steps.length === run.plan.steps.length) return "completed";
  return run.closed ? "closed" : "in_progress";
}

export function newBook(added?: Added): DemoBook {
  return {
    runs: [],
    inventory: new Map([
      ["wallet/USDC", INITIAL_USDC],
      ...Object.entries(added ?? {}).map(([asset, amount]): [string, bigint] => [
        "wallet/" + asset,
        units(amount!),
      ]),
    ]),
    ...(added && { added }),
  };
}

/** Puts a holding in the demo wallet, so that selling it can be tried. It counts as there from the start, before any run. */
export function addToBook(book: DemoBook, asset: Token, amount: bigint): DemoBook {
  if (asset === "USDC" || amount <= 0n) throw new DemoError("funds");
  const added = {
    ...book.added,
    [asset]: decimal(units(book.added?.[asset] ?? "0", true) + amount),
  };
  return readBook(encodeBook({ ...book, added }));
}

export function balance(inventory: Inventory, asset: string, bucket: DemoAccount = "wallet") {
  return inventory.get(bucket + "/" + asset) ?? 0n;
}

function requireFunding(inventory: Inventory, asset: string, value: bigint, stepId: number) {
  const available = balance(inventory, asset);
  if (available < value) throw new DemoError("funds", stepId, { value: value - available, asset });
}

// Only a committed receipt can fix a price. Exact Stellar outputs also pin
// downstream sizing when rounded display rates or fresh market quotes differ.
export function pinDemoPlan(plan: Plan, steps: DemoReceipt[]) {
  const quotes = new Map<number, QuotedValue>();
  const sources = new Map<number, string>();
  const original = compile(plan);
  const resolved = checkPlan({
    ...plan,
    steps: plan.steps.map((step, i) => {
      const booked = steps[i],
        feed = booked?.feed;
      if (!feed) return step;
      sources.set(i + 1, feed.name);
      if (step.kind === "swap" && feed.received) {
        const source = original.nodes[i + 1].source;
        quotes.set(i + 1, {
          amount: units(booked.input),
          received: units(feed.received),
          source,
          target: step.target,
        });
      }
      return { ...step, rate: feed.rate };
    }),
  });
  return { plan: resolved, quotes, sources };
}

export function matchesDemoPlan(plan: Plan, run: StrategyRunRecord, revisionOf?: string) {
  if (
    plan.capital !== run.plan.capital ||
    plan.asset !== run.plan.asset ||
    plan.steps.length !== run.plan.steps.length
  )
    return false;
  // A new diagram that happens to share the first payment is not a retry.
  // Only an explicit edit of this run can change its pending parameters.
  // A reload, a new AI diagram or an unrelated tab must match the full order.
  if (
    plan.steps.some((s, i) => {
      const prior = run.plan.steps[i];
      const pinned = i < run.steps.length || revisionOf !== run.id;
      return (
        s.kind !== prior.kind ||
        s.target !== prior.target ||
        s.parent !== prior.parent ||
        (pinned && (s.size !== prior.size || s.rate !== prior.rate || s.term !== prior.term))
      );
    })
  )
    return false;
  const pinned = pinDemoPlan(plan, run.steps);
  const nodes = compile(pinned.plan, pinned.quotes).nodes;
  return run.steps.every((r, i) => {
    const node = nodes[i + 1];
    return (
      !node.issue && node.input === units(r.input, true) && node.output === units(r.output, true)
    );
  });
}

export function currentRun(book: DemoBook, plan: Plan, revisionOf?: string) {
  const latest = book.runs.at(-1);
  if (!latest || latest.closed) return {};
  if (matchesDemoPlan(plan, latest, revisionOf)) return { run: latest };
  return deriveStrategyRunStatus(latest) === "completed" ? {} : { conflict: latest };
}

function feedFor(input: DemoInput, node: FlowNode): DemoReceipt["feed"] {
  const draft = input.plan.steps[node.id - 1];
  if (!input.market || draft.rate) return;
  const { live } = input,
    rate = node.step!.rate;
  if (draft.target === "Blend" && (draft.kind === "lend" || draft.kind === "borrow")) {
    if (draft.kind === "borrow" && live?.pool && live.pool.status > 1)
      throw new DemoError("pool", node.id);
    if (!live?.pool || !known(node.source) || !rate) throw new DemoError("missing", node.id);
    const expected =
      draft.kind === "lend" ? live.pool[node.source].supply : live.pool[node.source].borrow;
    if (expected !== rate) throw new DemoError("missing", node.id);
    return { name: "Blend", at: live.pool.at, rate };
  }
  const { fill } = input;
  if (draft.kind === "swap" && fill) {
    if (fill.from !== node.source || fill.to !== node.asset || units(fill.amount) !== node.input)
      throw new DemoError("missing", node.id);
    return { name: "Stellar", at: fill.at, rate, received: fill.received };
  }
  if (draft.kind === "swap" || draft.kind === "dca") {
    const quote = live?.quotes.find((q) => q.id === node.id);
    if (
      !quote ||
      !node.input ||
      quote.from !== node.source ||
      units(quote.amount) !== quoteSize(node)
    )
      throw new DemoError("missing", node.id);
    return { name: "Stellar", at: quote.at, rate, received: quote.received };
  }
}

function quoteSize(node: FlowNode) {
  return node.step!.kind === "dca" ? tranches(node.input!, node.step!.term).each : node.input!;
}

function checkFeed(
  node: FlowNode,
  draft: Plan["steps"][number],
  market: boolean,
  at: number,
  feed: DemoReceipt["feed"],
) {
  const required =
    market &&
    !draft.rate &&
    (draft.kind === "swap" ||
      draft.kind === "dca" ||
      (draft.target === "Blend" && (draft.kind === "lend" || draft.kind === "borrow")));
  if (!feed && !required) return;
  const exchange = draft.kind === "swap" && isToken(node.source) && isToken(node.asset);
  if (!required || !feed || !(exchange || known(node.source)) || feed.rate !== node.step!.rate)
    throw new DemoError("missing", node.id);
  if (!fresh(feed.at, at)) throw new DemoError("stale", node.id);
  if (draft.kind === "swap" || draft.kind === "dca") {
    if (
      feed.name !== "Stellar" ||
      !feed.received ||
      !(exchange || (known(node.source) && other(node.source) === node.asset)) ||
      (units(feed.received) * SCALE) / quoteSize(node) !== units(feed.rate) ||
      (draft.kind === "swap" && units(feed.received) !== node.output)
    )
      throw new DemoError("missing", node.id);
  } else if (feed.name !== "Blend" || feed.received !== undefined)
    throw new DemoError("missing", node.id);
}

// Like DaNeon's inventory draft, either publish every custody change or none.
// Payments leave the portfolio. Reserves stay liquid. Debt is not income.
function settlement(node: FlowNode): DemoChange[] {
  const asset = node.source,
    input = node.input!,
    output = node.output!;
  const leg = (account: DemoAccount, amount: bigint, symbol = asset) => ({
    account,
    asset: symbol,
    amount: decimal(amount),
  });
  const spend = leg("wallet", -input);
  switch (node.step!.kind) {
    case "reserve":
      return [];
    case "lend":
      return [spend, leg("supply", input)];
    case "borrow":
      return [leg("wallet", output), leg("debt", output)];
    case "pay":
      return [spend, leg("payment", input)];
    case "swap":
    case "dca":
      return [spend, leg("wallet", output, node.asset)];
    case "pool":
      return [spend, leg("lp", input - input / 2n), leg("lp", output, node.asset)];
  }
}

function changeValue(amount: string) {
  return amount.startsWith("-") ? -units(amount.slice(1)) : units(amount);
}

export function reconcilesReceipt(before: Inventory, after: Inventory, changes: DemoChange[]) {
  const deltas = new Map<string, bigint>();
  for (const [state, sign] of [
    [before, -1n],
    [after, 1n],
  ] as const) {
    for (const [key, amount] of state) deltas.set(key, (deltas.get(key) ?? 0n) + sign * amount);
  }
  for (const c of changes) {
    const key = c.account + "/" + c.asset;
    deltas.set(key, (deltas.get(key) ?? 0n) - changeValue(c.amount));
  }
  return [...deltas.values()].every((n) => n === 0n);
}

function bookStep(inventory: Inventory, plan: Plan, node: FlowNode, step: DemoReceipt) {
  if (
    !node ||
    !node.step ||
    node.id !== step.stepId ||
    node.issue ||
    node.input === undefined ||
    node.output === undefined ||
    decimal(node.input) !== step.input ||
    decimal(node.output) !== step.output
  )
    throw new DemoError("branch", step.stepId);
  checkFeed(node, plan.steps[node.id - 1], step.market, step.at, step.feed);
  if (node.step.kind !== "borrow") requireFunding(inventory, node.source, node.input, node.id);
  const next = new Map(inventory);
  for (const c of settlement(node)) {
    const key = c.account + "/" + c.asset,
      value = (next.get(key) ?? 0n) + changeValue(c.amount);
    if (value < 0n || value > MAX_AMOUNT) throw new DemoError("overflow", node.id);
    if (value) next.set(key, value);
    else next.delete(key);
  }
  if (!reconcilesReceipt(inventory, next, step.changes)) throw new DemoError("corrupt", node.id);
  return next;
}

type ReceiptFrame = { receipt: DemoReceipt; before: Inventory; after: Inventory };

// Use the same journal checks when opening a receipt and when reloading the wallet.
// bookStep produces a new inventory, so the two snapshots never alias a later step.
function replayRun(inventory: Inventory, run: StrategyRunRecord, frames?: ReceiptFrame[]) {
  requireFunding(inventory, run.plan.asset, units(run.plan.capital), 0);
  const pinned = pinDemoPlan(run.plan, run.steps);
  const drawing = compile(pinned.plan, pinned.quotes);
  for (const [j, receipt] of run.steps.entries()) {
    const node = drawing.nodes[j + 1];
    if (
      receipt.stepId !== j + 1 ||
      !node ||
      JSON.stringify(receipt.changes) !== JSON.stringify(settlement(node))
    )
      throw new DemoError("corrupt");
    const before = inventory;
    inventory = bookStep(before, run.plan, node, receipt);
    frames?.push({ receipt, before, after: inventory });
  }
  return { inventory, drawing };
}

// A run's budget can be smaller than the wallet. Include previous runs, but
// never use today's balance, a new quote or a later run to describe the past.
export function reviewDemoRun(book: DemoBook, id: string) {
  const index = book.runs.findIndex((run) => run.id === id);
  if (index < 0) return;
  let { inventory } = newBook(book.added);
  for (let i = 0; i < index; i++) inventory = replayRun(inventory, book.runs[i]).inventory;
  const run = book.runs[index],
    frames: ReceiptFrame[] = [];
  const { drawing } = replayRun(inventory, run, frames);
  return { run, number: index + 1, drawing, frames };
}

export type DemoReview = NonNullable<ReturnType<typeof reviewDemoRun>>;

// The persisted source of truth is a bounded journal. Never trust a stored
// balance, progress counter or model-generated delta. Replay from 1,000 USDC
// and whatever the person added.
const journal = z.strictObject({
  version: z.literal(1),
  added: z.partialRecord(z.enum(listed), positive).optional(),
  runs: z.array(runSchema).max(MAX_STRATEGY_RUNS),
});

export function readBook(raw: string | null): DemoBook {
  if (raw === null) return newBook();
  try {
    if (raw.length > 1_000_000) throw new DemoError("corrupt");
    const { runs, added } = journal.parse(JSON.parse(raw));
    let { inventory } = newBook(added);
    const seen = new Set<string>();
    for (const [i, run] of runs.entries()) {
      if (
        seen.has(run.id) ||
        (i < runs.length - 1 && deriveStrategyRunStatus(run) === "in_progress")
      )
        throw new DemoError("corrupt");
      seen.add(run.id);
      run.plan = checkPlan(run.plan);
      inventory = replayRun(inventory, run).inventory;
    }
    return { runs, inventory, ...(added && { added }) };
  } catch {
    throw new DemoError("corrupt");
  }
}

export function encodeBook(book: DemoBook) {
  return JSON.stringify({ version: 1, ...(book.added && { added: book.added }), runs: book.runs });
}

export function closeRun(book: DemoBook): DemoBook {
  const last = book.runs.at(-1);
  if (!last || last.closed) return book;
  return { ...book, runs: [...book.runs.slice(0, -1), { ...last, closed: true }] };
}

export function settleDemoStep(
  book: DemoBook,
  input: DemoInput,
  stepId: number,
  mode: StrategyRunMode,
  at = Date.now(),
): DemoBook {
  const plan = checkPlan(input.plan);
  const { run, conflict } = currentRun(book, plan, input.revisionOf);
  if (conflict || stepId !== (run?.steps.length ?? 0) + 1) throw new DemoError("different", stepId);
  if (run && deriveStrategyRunStatus(run) === "completed") throw new DemoError("completed");
  if (!run && book.runs.length >= MAX_STRATEGY_RUNS) throw new DemoError("limit");
  if (!run) requireFunding(book.inventory, plan.asset, units(plan.capital), 0);
  const proposed = input.drawing.nodes[stepId],
    requested = plan.steps[stepId - 1];
  if (
    proposed?.step &&
    (!requested ||
      requested.parent !== proposed.parent ||
      requested.kind !== proposed.step.kind ||
      requested.size !== proposed.step.size ||
      requested.target !== proposed.step.target)
  )
    throw new DemoError("different", stepId);
  if (
    input.market &&
    !requested?.rate &&
    proposed?.issue?.startsWith("Set ") &&
    (requested?.kind === "swap" || requested?.kind === "dca") &&
    known(proposed.source) &&
    other(proposed.source) === requested.target
  )
    throw new DemoError("missing", stepId);
  if (
    !proposed?.step ||
    proposed.issue ||
    proposed.input === undefined ||
    proposed.output === undefined
  )
    throw new DemoError("branch", stepId);
  const feed = feedFor(input, proposed);
  const step: DemoReceipt = {
    stepId,
    at,
    mode,
    market: input.market,
    input: decimal(proposed.input),
    output: decimal(proposed.output),
    ...(feed ? { feed } : {}),
    changes: settlement(proposed),
  };
  const steps = [...(run?.steps ?? []), step];
  const record: StrategyRunRecord = {
    id: run?.id ?? createStrategyRunId("wf" + (book.runs.length + 1)),
    plan,
    market: input.market,
    steps,
    closed: false,
  };
  const pinned = pinDemoPlan(plan, steps);
  const node = compile(pinned.plan, pinned.quotes).nodes[stepId];
  if (
    !node ||
    node.issue ||
    node.source !== proposed.source ||
    node.asset !== proposed.asset ||
    JSON.stringify(step.changes) !== JSON.stringify(settlement(node))
  )
    throw new DemoError("different", stepId);
  const inventory = bookStep(book.inventory, plan, node, step);
  return { ...book, inventory, runs: [...(run ? book.runs.slice(0, -1) : book.runs), record] };
}
