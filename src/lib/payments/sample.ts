import { units } from "./amount";
import type { AccountState, LedgerState } from "./check";

function sampleAccount(balance: string, limit: string): AccountState {
  return {
    native: units("10"), minimum: units("1.5"), nativeSelling: 0n, sequence: 0n, canSignAlone: true,
    line: { balance: units(balance, true), limit: units(limit), buying: 0n, selling: 0n, authorized: true },
  };
}

// No addresses, issuer ID or ledger number. This type cannot be used to build a transaction.
export const SAMPLE: LedgerState = {
  source: sampleAccount("1000", "2000"), an: sampleAccount("0", "2000"), binh: sampleAccount("0", "250"),
  issuerExists: true, baseFee: 100n,
};
