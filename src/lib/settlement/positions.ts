import type { Change } from "../sim/execute";
import type { SubmitStage } from "./testnet";
import { guard } from "./errors";

type Coin = "XLM" | "USDC";

export type Position =
  | { kind: "supply" | "collateral" | "debt"; coin: Coin; amount: string }
  | { kind: "pool"; shares: string; XLM: string; USDC: string };

export type ExitAction =
  | { kind: "repay" | "withdraw"; coin: Coin; amount: string | "all" }
  | { kind: "leave"; share: number };

export type ExitReview = Readonly<{
  address: string;
  changes: Change[];
  health: number | null;
  feeXlm: string;
  expiresAt: number;
}>;

export interface PositionService {
  read(signal: AbortSignal): Promise<{
    at: number;
    oracle: number;
    market: number;
    health: number | null;
    rows: Position[];
  }>;
  prepare(action: ExitAction, signal: AbortSignal): Promise<ExitReview>;
  submit(
    review: ExitReview,
    signal: AbortSignal,
    onStage: (stage: SubmitStage, hash?: string) => void,
  ): Promise<{ hash: string; at: number; changes: Change[] }>;
  check(hash: string, signal: AbortSignal): Promise<{ hash: string; at: number } | undefined>;
}

const service = () => guard(async () => (await import("./exits")).browser, "unavailable");

export const testnetPositions: PositionService = {
  read: async (signal) => (await service()).read(signal),
  prepare: async (action, signal) => (await service()).prepare(action, signal),
  submit: async (review, signal, stage) => (await service()).submit(review, signal, stage),
  check: async (hash, signal) => (await service()).check(hash, signal),
};
