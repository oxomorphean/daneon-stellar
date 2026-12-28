import type { Account, WalletDriver } from "../wallet/extension";
import { SettlementError, type TestnetSettlement } from "./testnet";

// Walks the signing screens through every state without a wallet or a network.
// It runs only when the server starts with DANEON_SETTLEMENT=rehearsal. Nothing
// is built, signed or sent, and its references are not transaction hashes.
export const scenarios = [
  "done",
  "rejected",
  "changed",
  "funds",
  "trustline",
  "failed",
  "expired",
  "lost",
] as const;

export type Scenario = (typeof scenarios)[number];

let scenario: Scenario = "done",
  pending: string | undefined,
  asked = 0;

const listeners = new Set<() => void>();

export const rehearse = {
  now: () => scenario,
  choose(next: Scenario) {
    scenario = next;
    listeners.forEach((f) => f());
  },
  subscribe(update: () => void) {
    listeners.add(update);
    return () => {
      listeners.delete(update);
    };
  },
};

const account: Account = {
  address: "GAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAWHF",
  network: "testnet",
};

export const rehearsalWallet: WalletDriver = {
  connect: async () => account,
  restore: async () => account,
  disconnect: async () => {},
};

const pause = (ms: number, signal: AbortSignal) =>
  new Promise<void>((go, stop) => {
    const end = () => {
        clearTimeout(timer);
        stop(signal.reason);
      },
      timer = setTimeout(() => {
        signal.removeEventListener("abort", end);
        go();
      }, ms);
    if (signal.aborted) end();
    else signal.addEventListener("abort", end, { once: true });
  });

const receipt = (hash: string) => ({ hash, ledger: 1, at: Date.now(), feeXlm: "0.00001" });

export const rehearsal: TestnetSettlement = {
  rehearsal: true,
  async connect(signal) {
    await pause(300, signal);
    return { address: account.address, ...(pending && { pending }) };
  },
  async balances(signal) {
    await pause(100, signal);
    return { USDC: "2500", XLM: "4000" };
  },
  async prepare({ group, minimums = [] }, signal) {
    await pause(600, signal);
    if (scenario === "changed" || scenario === "funds" || scenario === "trustline")
      throw new SettlementError(scenario);
    return { group, minimums, feeXlm: "0.0001", expiresAt: Date.now() + 120_000 };
  },
  async submit(_, signal, onStage) {
    onStage("signing");
    await pause(1200, signal);
    if (scenario === "rejected") throw new SettlementError("rejected");
    const hash = "REHEARSAL-" + Date.now();
    onStage("submitting", hash);
    await pause(700, signal);
    onStage("confirming", hash);
    await pause(1200, signal);
    if (scenario === "lost") {
      pending = hash;
      asked = 0;
      throw new SettlementError("network");
    }
    if (scenario === "failed" || scenario === "expired") throw new SettlementError(scenario);
    return receipt(hash);
  },
  // The first look finds nothing, as a slow ledger would.
  async check(hash, signal) {
    await pause(500, signal);
    if (!asked++) return;
    pending = undefined;
    return receipt(hash);
  },
};
