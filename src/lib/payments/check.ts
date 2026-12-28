import { formatted, MAX_AMOUNT } from "./amount";
import { checkPlan, NAMES, PAYEES, type Payee, type Plan } from "./plan";

export const ASSET_CODE = "DUSD";
// Bid ceiling, not a quote for the amount ultimately charged. Two classic payments.
export const BID_PER_OPERATION = 1_000n;
export const MAX_FEE = BID_PER_OPERATION * BigInt(PAYEES.length);

export interface CreditLine {
  balance: bigint;
  limit: bigint;
  buying: bigint;
  selling: bigint;
  authorized: boolean;
}

export interface AccountState {
  line: CreditLine | null;
  native: bigint;
  minimum: bigint;
  nativeSelling: bigint;
  sequence: bigint;
  canSignAlone: boolean;
}

export interface LedgerState {
  source: AccountState | null;
  an: AccountState | null;
  binh: AccountState | null;
  issuerExists: boolean;
  baseFee: bigint;
}

type Reason = "missing" | "trust" | "permission" | "limit" | "ok";

export interface Branch {
  reason: Reason;
  available: bigint;
  label: string;
  explanation: string;
}

function receive(state: AccountState | null, key: Payee, requested: bigint): Branch {
  const name = NAMES[key];
  if (!state)
    return {
      reason: "missing",
      available: 0n,
      label: "No account",
      explanation: name + "’s account does not exist on Testnet.",
    };
  const line = state.line;
  if (!line)
    return {
      reason: "trust",
      available: 0n,
      label: "No trustline",
      explanation: name + " needs a trustline for this DUSD issuer.",
    };
  if (!line.authorized)
    return {
      reason: "permission",
      available: 0n,
      label: "Not authorized",
      explanation: name + " is not authorized to hold this DUSD.",
    };
  const available = line.limit - line.balance - line.buying;
  if (available < requested)
    return {
      reason: "limit",
      available,
      label: formatted(requested - available) + " over limit",
      explanation: name + " can only receive " + formatted(available) + " DUSD.",
    };
  return {
    reason: "ok",
    available,
    label: "Can receive",
    explanation: name + " can receive this payment.",
  };
}

export function assertState(view: LedgerState) {
  if (typeof view.baseFee !== "bigint" || view.baseFee <= 0n)
    throw new Error("Unverified base fee.");
  for (const state of [view.source, view.an, view.binh]) {
    if (state === null) continue;
    const line = state.line;
    const values = [state.native, state.minimum, state.nativeSelling, state.sequence];
    if (line) values.push(line.balance, line.limit, line.selling, line.buying);
    if (
      values.some((n) => typeof n !== "bigint" || n < 0n || n > MAX_AMOUNT) ||
      (line && (line.selling > line.balance || line.balance + line.buying > line.limit))
    ) {
      throw new Error("Inconsistent ledger balances. Read the accounts again.");
    }
  }
}

export function checkPayments(plan: Plan, view: LedgerState) {
  checkPlan(plan);
  assertState(view);
  const total = plan.an + plan.binh;
  const { source } = view;
  const balance = source?.line?.balance ?? null;
  const left = balance === null ? null : balance - total;
  const spendableAfter = left === null ? null : left - (source?.line?.selling ?? 0n);
  const xlmAvailable = source ? source.native - source.minimum - source.nativeSelling : null;
  const shortfall =
    spendableAfter !== null && spendableAfter < plan.reserve ? plan.reserve - spendableAfter : 0n;
  const issues: string[] = [];
  if (view.issuerExists !== true) issues.push("The DUSD issuer could not be verified.");
  if (!source) issues.push("The team wallet does not exist on Testnet.");
  else {
    if (!source.canSignAlone)
      issues.push("Choose a wallet with a single authorized master signer.");
    if (!source.line) issues.push("The team wallet needs a trustline for this DUSD issuer.");
    else if (!source.line.authorized) issues.push("This wallet cannot send the selected DUSD.");
    if (xlmAvailable === null || xlmAvailable < MAX_FEE)
      issues.push("Not enough spendable XLM to cover the fee limit.");
  }
  if (view.baseFee > BID_PER_OPERATION)
    issues.push("The network fee is above this app’s bid limit.");
  if (shortfall > 0n)
    issues.push("Reduce payments by " + formatted(shortfall) + " DUSD to keep the reserve.");
  const branches = {
    an: receive(view.an, "an", plan.an),
    binh: receive(view.binh, "binh", plan.binh),
  };
  const blocked = PAYEES.filter((key) => branches[key].reason !== "ok");
  return {
    total,
    left,
    balance,
    spendableAfter,
    shortfall,
    xlmAvailable,
    issues,
    branches,
    blocked,
    ready: !issues.length && !blocked.length,
  };
}

export type Assessment = ReturnType<typeof checkPayments>;

/** A suggestion is never applied automatically. Only suggest a single edit that would clear every check. */
export function alternative(plan: Plan, view: LedgerState, assessment: Assessment) {
  if (assessment.blocked.length !== 1) return null;
  const key = assessment.blocked[0];
  const branch = assessment.branches[key];
  if (branch.reason !== "limit" || branch.available <= 0n) return null;
  const next = { ...plan, [key]: branch.available };
  return checkPayments(next, view).ready ? { key, next } : null;
}
