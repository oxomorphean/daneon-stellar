import { guard, SettlementError, type SettlementFault } from "./errors";
import { units } from "../payments/amount";
import type { Plan } from "../strategy/schema";
import type { SigningGroup } from "./groups";

// Contract between the signing screens and a Stellar Testnet implementation.
// The screens never build, sign or submit a transaction themselves.
// See docs/backend-handoff.md.
export { SettlementError, type SettlementFault };

export type Prepared = {
  group: SigningGroup;
  /** Exact step budgets and intermediate assets on the Testnet route. */
  inputs?: Array<{ stepId: number; asset: string; amount: string; via?: string[] }>;
  usdcIssuer?: string;
  /** Maximum network fee in XLM, from simulation or fee statistics. */
  feeXlm: string;
  /** Least the wallet accepts for each conversion in this group. */
  minimums: Array<{ stepId: number; amount: string; asset: string }>;
  /** Milliseconds. The transaction is invalid after this time. */
  expiresAt: number;
};

export type TransactionReceipt = {
  hash: string;
  ledger: number;
  at: number;
  feeXlm: string;
  /** What a single conversion really returned. The screen shows the promised minimum without it. */
  received?: string;
  /** Every conversion in order, when there are several. */
  swaps?: string[];
  /** What became of a limit order the moment it was placed. */
  offer?: "open" | "part" | "filled";
};

export type SubmitStage = "signing" | "submitting" | "confirming";

/** Step number to the G address the user entered for that payment. */
export type Recipients = Record<number, string>;

export type PrepareRequest = {
  slippage?: number;
  plan: Plan;
  group: SigningGroup;
  recipients: Recipients;
  completed: TransactionReceipt[];
  /** Least the person was shown for each conversion. Use it as destMin, or throw "changed". */
  minimums?: Prepared["minimums"];
};

/** Shape only. The implementation must also verify the checksum and the account. */
export const addressShape = /^G[A-Z2-7]{55}$/;

export interface TestnetSettlement {
  /** Set only by the rehearsal. Its references are not real transactions. */
  rehearsal?: true;
  /** Optional. Spendable amount of each token in the connected wallet, by code. */
  balances?(signal: AbortSignal): Promise<Record<string, string>>;
  /** Return the saved hash if an earlier submission is still unresolved. It blocks every new signature. */
  connect(signal: AbortSignal): Promise<{ address: string; pending?: string }>;
  /** Optional. Create funded test accounts so a visitor can try a payout without knowing any address. */
  createRecipients?(steps: number[], signal: AbortSignal): Promise<Recipients>;
  /** Read balances, simulate and freeze the exact transaction the user will review. */
  prepare(request: PrepareRequest, signal: AbortSignal): Promise<Prepared>;
  /** Report the hash with "submitting", after saving it and before sending anything.
   *  Closing the review while the wallet is open aborts the signal. Nothing may be sent after that. */
  submit(
    prepared: Prepared,
    signal: AbortSignal,
    onStage: (stage: SubmitStage, hash?: string) => void,
  ): Promise<TransactionReceipt>;
  /** Look up a submission whose result was lost. Undefined means it is still pending. */
  check(hash: string, signal: AbortSignal): Promise<TransactionReceipt | undefined>;
}

/** True when every promised amount is still covered. A review never signs for less than it showed. */
export function keeps(promised: Prepared["minimums"], offered: Prepared["minimums"]) {
  return promised.every((p) =>
    offered.some(
      (o) =>
        o.stepId === p.stepId &&
        o.asset === p.asset &&
        units(o.amount, true) >= units(p.amount, true),
    ),
  );
}

const service = () => guard(async () => (await import("./service")).browser, "unavailable");

export const testnetSettlement: TestnetSettlement = {
  connect: async (signal) => (await service()).connect(signal),
  createRecipients: async (steps, signal) => (await service()).createRecipients(steps, signal),
  balances: async (signal) => (await service()).balances(signal),
  prepare: async (request, signal) => (await service()).prepare(request, signal),
  submit: async (review, signal, stage) => (await service()).submit(review, signal, stage),
  check: async (hash, signal) => (await service()).check(hash, signal),
};

export type GroupState = {
  status: "waiting" | SubmitStage | "done" | "failed" | "unknown";
  hash?: string;
  receipt?: TransactionReceipt;
  fault?: SettlementFault;
};

// Once a hash was sent, only a definitive failure allows another signature.
// Everything else must be looked up, otherwise a payment could be sent twice.
export function afterFailure(error: unknown, hash?: string): GroupState {
  const code = error instanceof SettlementError ? error.code : "network";
  if (hash && code !== "failed" && code !== "expired") return { status: "unknown", hash };
  return { status: "failed", fault: code, ...(hash ? { hash } : {}) };
}

export function explorerLink(hash: string) {
  return "https://stellar.expert/explorer/testnet/tx/" + hash;
}
