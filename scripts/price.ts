import { decimal, units } from "../src/lib/payments/amount";
import { TOKENS } from "../src/lib/trade/tokens";

const HORIZON = "https://horizon.stellar.org",
  SIZE = "1000";

type Path = { source_amount: string; destination_amount: string };

async function ask(path: string, query: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(HORIZON + path + "?" + new URLSearchParams(query), { signal });
  if (!response.ok) throw new Error("Mainnet did not answer: " + response.status);
  const { _embedded } = (await response.json()) as { _embedded: { records: Path[] } };
  return _embedded.records;
}

/** USDC for one XLM on Mainnet now: halfway between selling 1,000 and buying 1,000. */
export async function mainnetPrice(signal: AbortSignal) {
  const usdc = "USDC:" + TOKENS.USDC.issuer;
  const [sells, buys] = await Promise.all([
    ask(
      "/paths/strict-send",
      { source_asset_type: "native", source_amount: SIZE, destination_assets: usdc },
      signal,
    ),
    ask(
      "/paths/strict-receive",
      { source_assets: usdc, destination_asset_type: "native", destination_amount: SIZE },
      signal,
    ),
  ]);
  const bid = Math.max(0, ...sells.map((r) => Number(r.destination_amount) / Number(SIZE))),
    offer = Math.min(Infinity, ...buys.map((r) => Number(r.source_amount) / Number(SIZE)));
  // Two sides that disagree are no market to copy.
  if (!bid || !Number.isFinite(offer) || offer / bid > 1.03 || bid / offer > 1.03)
    throw new Error("Mainnet shows no fair XLM price right now. Set DANEON_SEED_PRICE to go on.");
  return decimal(units(((bid + offer) / 2).toFixed(7)));
}

/**
 * Where the refill bids and asks: 0.2% either side of the price, but beside an offer that already stands there, not into it.
 * Trading into it would empty one side of the market. An offer over 1% away is no market to respect.
 */
export function around(mid: bigint, others: { bid?: string; ask?: string }) {
  let bid = (mid * 998n) / 1000n,
    ask = (mid * 1002n) / 1000n;
  const above = others.bid ? units(others.bid) : 0n,
    below = others.ask ? units(others.ask) : 0n;
  if (above >= ask && above * 100n <= mid * 101n) ask = (above * 1001n) / 1000n + 1n;
  if (below && below <= bid && below * 100n >= mid * 99n) bid = (below * 999n) / 1000n;
  return { bid, ask };
}
