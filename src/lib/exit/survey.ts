import type { Token } from "../trade/tokens";
import data from "./survey.json";

export type Listed = Exclude<Token, "USDC">;
export type Size = 1000 | 10_000 | 100_000;

/** What selling each listed token really cost on Mainnet when scripts/exit-survey.ts last asked. `null` had no buyer. */
export const survey = data as unknown as {
  at: string;
  sizes: Size[];
  rows: { token: Listed; loss: (number | null)[] }[];
};

export const lossOf = (token: Listed, size: Size) =>
  survey.rows.find((r) => r.token === token)!.loss[survey.sizes.indexOf(size)] ?? 100;
