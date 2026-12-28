import type { DeskTerms, Node } from "../sim/desk";
import type { Receipt } from "../sim/execute";
import { guard } from "./errors";
import type { SubmitStage } from "./testnet";

/** One transaction of a strategy, frozen. `planned` holds what its steps do if every conversion gives its minimum. */
export type RunReview = Readonly<{
  address: string;
  /** Only opens the wallet to USDC. No step runs yet. */
  setup: boolean;
  planned: Receipt[];
  feeXlm: string;
  expiresAt: number;
}>;

export type RunKey = { id: string; sign: string; title: string };

export type RunPreview = {
  receipts: Receipt[];
  groups: string[][];
  setup: boolean;
  problem?: {
    id: string;
    code: "funds" | "liquidity" | "ltv" | "trustline" | "route" | "network";
    available?: string;
    coin?: "XLM" | "USDC";
    short?: Short;
  };
};

/** Capital the wallet does not hold. */
export type Short = {
  coin: "XLM" | "USDC";
  /** The most this strategy can start with here, or 0. */
  most: number;
  /** The Testnet market is the limit, not the wallet. */
  market: boolean;
};

/** The capital is there, with the swap that brought it if one was needed. */
export type Funded = { ready: true; hash?: string } | ({ ready: false } & Short);

export interface RunService {
  terms(signal: AbortSignal): Promise<DeskTerms>;
  preview(ask: { nodes: Node[] }, signal: AbortSignal): Promise<RunPreview>;
  /** An earlier submission whose result is unknown. It blocks every new signature. */
  pending(): Promise<string | undefined>;
  /** Before the first signature. A throwaway wallet buys the USDC it lacks, at once and on its own. */
  fund(ask: { nodes: Node[]; terms: DeskTerms }, signal: AbortSignal): Promise<Funded>;
  prepare(
    ask: { nodes: Node[]; done: Receipt[]; single: boolean; run?: RunKey },
    signal: AbortSignal,
  ): Promise<RunReview>;
  /** The receipts of the steps it covered. */
  submit(
    ready: RunReview,
    signal: AbortSignal,
    onStage: (stage: SubmitStage, hash?: string) => void,
  ): Promise<Receipt[]>;
  /** Undefined while still unknown. Empty when the submission belonged to something else. */
  check(hash: string, signal: AbortSignal): Promise<Receipt[] | undefined>;
}

export const isBlend = (n: Node) => n.kind === "supply" || n.kind === "borrow";

/** The next steps one signature can cover. A contract call must be alone in its transaction. */
export function nextGroup(nodes: Node[], done: number, single: boolean) {
  const steps: Node[] = [];
  for (const node of nodes.slice(done + 1)) {
    const lead = steps.find((n) => n.kind !== "keep");
    if (lead && node.kind !== "keep" && isBlend(lead) !== isBlend(node)) break;
    steps.push(node);
    if (single) break;
  }
  return steps;
}

/** Signatures still to come. Steps that only keep a balance need none. */
export function signatures(nodes: Node[], done = 0) {
  let count = 0;
  while (done < nodes.length - 1) {
    const steps = nextGroup(nodes, done, false);
    if (steps.some((n) => n.kind !== "keep")) count++;
    done += steps.length;
  }
  return count;
}

/** Testnet has one USDC and XLM. Every other token stays on the demo wallet. */
export const missingOnTestnet = (nodes: Node[]) =>
  [...new Set(nodes.flatMap((n) => [n.coin, ...(n.pair ? [n.pair] : [])]))].filter(
    (c) => c !== "XLM" && c !== "USDC",
  );

const service = () => guard(async () => (await import("./runs")).browser, "unavailable");

export const testnetRuns: RunService = {
  terms: async (signal) => (await service()).terms(signal),
  preview: async (ask, signal) => (await service()).preview(ask, signal),
  pending: async () => (await service()).pending(),
  fund: async (ask, signal) => (await service()).fund(ask, signal),
  prepare: async (ask, signal) => (await service()).prepare(ask, signal),
  submit: async (ready, signal, stage) => (await service()).submit(ready, signal, stage),
  check: async (hash, signal) => (await service()).check(hash, signal),
};
