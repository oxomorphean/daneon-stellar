import { Asset, Networks } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { perMinute, readJSON } from "../intent/http";
import { cached } from "../market/server/transport";
import { requireData } from "../market/types";
import { TOKENS, type Token } from "./tokens";

export const AQUARIUS = "https://amm-api.aqua.network/api/external/v1/find-path/";

/** How long a quote is shown again, how long an exit waits for one, and the rest after a failure. */
const KEPT = 60_000,
  PATIENCE = 2500,
  REST = 30_000;

/** Its public server refuses bursts of about sixty questions. All visitors together stay well below that. */
const allowed = perMinute(30);

const found = z.object({ success: z.boolean(), amount: z.number().nonnegative() });

/** Aquarius pools are contracts, so they know a token by the address of its contract. */
function address(token: Token) {
  const { issuer } = TOKENS[token];
  return (issuer ? new Asset(token, issuer) : Asset.native()).contractId(Networks.PUBLIC);
}

const quotes = cached<{ sold: bigint; got: bigint | null }>(KEPT, 8000, 400);
let resting = 0;

async function ask(asset: Token, sold: bigint, signal: AbortSignal) {
  requireData(allowed(), "Aquarius was asked enough for this minute.");
  const response = await fetch(AQUARIUS, {
    method: "POST",
    redirect: "error",
    cache: "no-store",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      token_in_address: address(asset),
      token_out_address: address("USDC"),
      amount: String(sold),
    }),
    signal,
  });
  requireData(response.status !== 429, "Aquarius refuses more questions for now.");
  const body = await readJSON(response, 100_000);
  // A token that none of its pools holds is an answer too.
  if (response.status === 400 && /does not exist/.test(JSON.stringify(body) ?? "")) return null;
  requireData(response.ok, "Aquarius did not answer.");
  const { success, amount } = found.parse(body),
    got = BigInt(Math.trunc(amount));
  return success && got > 0n ? got : null;
}

/** USDC that Aquarius pays for one sale. Stellar's own path search does not see its pools.
 * Null when it has no route. Undefined when it did not answer in time, which holds nothing else up.
 * `size` names the question. One asked in USDC means a few more or fewer tokens at every new price, and its quote follows in proportion. */
export async function fromAquarius(
  asset: Token,
  sold: bigint,
  size = String(sold),
): Promise<bigint | null | undefined> {
  if (Date.now() < resting) return;
  const quote = quotes([asset, size].join(), async (signal) => ({
    sold,
    got: await ask(asset, sold, signal),
  })).then(
    (q) => q.got && (q.got * sold) / q.sold,
    () => {
      resting = Date.now() + REST;
      return undefined;
    },
  );
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<undefined>((done) => {
    timer = setTimeout(() => done(undefined), PATIENCE);
  });
  return Promise.race([quote, late]).finally(() => clearTimeout(timer));
}
