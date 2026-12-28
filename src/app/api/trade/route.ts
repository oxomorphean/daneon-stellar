import { json, perMinute, readJSON, rejectRequest } from "@/lib/intent/http";
import { MarketError } from "@/lib/market/types";
import { answer } from "@/lib/trade/server";
import { tradeInput } from "@/lib/trade/types";

export const runtime = "nodejs";

// Shared by all visitors. Answers come from a cache, so these stop floods rather than people.
const limits = {
  board: perMinute(600),
  spots: perMinute(900),
  candles: perMinute(300),
  book: perMinute(900),
  quote: perMinute(300),
  series: perMinute(120),
  earn: perMinute(300),
  exit: perMinute(400),
  rest: perMinute(90),
  pace: perMinute(120),
};

/** Public market data. Nothing here signs, submits or knows who is asking. */
export async function POST(request: Request) {
  const denied = rejectRequest(request);
  if (denied) return denied;
  const input = tradeInput.safeParse(await readJSON(request, 600).catch(() => null));
  if (!input.success) return json({ message: "Unsupported market data request." }, 400);
  if (!limits[input.data.kind]())
    return json({ message: "Rate limit reached. Retry in a minute." }, 429);
  try {
    return json(await answer(input.data));
  } catch (e) {
    return json(
      {
        message:
          e instanceof MarketError
            ? e.message
            : "The market data could not be verified. Retry or edit the diagram.",
      },
      502,
    );
  }
}
