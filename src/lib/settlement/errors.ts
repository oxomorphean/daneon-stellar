export type SettlementFault =
  "rejected" | "expired" | "changed" | "funds" | "trustline" | "network" | "failed" | "unavailable";

export class SettlementError extends Error {
  constructor(readonly code: SettlementFault) {
    super(code);
  }
}

export function requireState(ok: unknown, code: SettlementFault = "network"): asserts ok {
  if (!ok) throw new SettlementError(code);
}

export async function guard<T>(work: () => Promise<T>, code: SettlementFault = "network") {
  try {
    return await work();
  } catch (error) {
    throw error instanceof SettlementError ? error : new SettlementError(code);
  }
}
