import { z } from "zod";
import { json, perMinute, readJSON, rejectRequest } from "@/lib/intent/http";
import { MarketError } from "@/lib/market/types";
import { getWallet } from "@/lib/wallet/server";

export const runtime = "nodejs";

const admit = perMinute(12),
  input = z.strictObject({ address: z.string().regex(/^G[A-Z2-7]{55}$/) });

/** Reads one public account. The address travels in the body, so it stays out of URLs and access logs. */
export async function POST(request: Request) {
  const denied = rejectRequest(request);
  if (denied) return denied;
  const body = input.safeParse(await readJSON(request, 300).catch(() => null));
  if (!body.success)
    return json(
      { message: "This is not a valid Stellar address. Check for a missing character." },
      400,
    );
  if (!admit()) return json({ message: "Rate limit reached. Retry in a minute." }, 429);
  try {
    return json(await getWallet(body.data.address));
  } catch (e) {
    return json(
      {
        message:
          e instanceof MarketError ? e.message : "The wallet could not be read. Retry in a moment.",
      },
      502,
    );
  }
}
