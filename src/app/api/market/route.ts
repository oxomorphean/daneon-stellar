import { json, perMinute, readJSON, rejectRequest } from "@/lib/intent/http";
import { marketInput, MarketError } from "@/lib/market/types";
import { getHistory } from "@/lib/market/server/history";
import { getFees } from "@/lib/market/server/fees";
import { getLive } from "@/lib/market/server/horizon";

export const runtime = "nodejs";
const limits = { live: perMinute(240), fees: perMinute(20), history: perMinute(120) };

export async function POST(request: Request) {
  const denied = rejectRequest(request);
  if (denied) return denied;
  const result = marketInput.safeParse(await readJSON(request, 1600).catch(() => null));
  if (!result.success) return json({ message: "Unsupported market data request." }, 400);
  const input = result.data;
  if (!limits[input.kind]())
    return json({ message: "Rate limit reached. Retry in a minute." }, 429);
  try {
    if (request.signal.aborted) return json({ message: "Request cancelled." }, 499);
    switch (input.kind) {
      case "live":
        return json(await getLive(input.blend, input.quotes));
      case "fees":
        return json(await getFees(input.blend));
      case "history":
        return json(await getHistory(input.days, input.assets, input.usdReference));
    }
  } catch (error) {
    return json(
      {
        message:
          error instanceof MarketError
            ? error.message
            : "The market data could not be verified. Retry or edit the diagram.",
      },
      502,
    );
  }
}
