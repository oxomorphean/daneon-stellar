import { strategyProviders } from "@/lib/strategy/providers";

/** What the server decides for every main page. */
export function workspaceOptions() {
  const {available,preferred}=strategyProviders();
  return {startWithMarket:process.env.DANEON_MARKETS!=="manual",providers:available,preferred,
    signing:process.env.DANEON_SETTLEMENT==="rehearsal" ? "rehearsal" as const : process.env.DANEON_TESTNET_WRITES==="off" ? "off" as const : "on" as const};
}
