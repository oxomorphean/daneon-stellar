import { CommandError, localIntent } from "@/lib/intent/command";
import { modelIntent, modelSettings } from "@/lib/intent/model";
import { requestSchema } from "@/lib/intent/schema";
import { json, perMinute, readJSON, rejectRequest } from "@/lib/intent/http";

const admit = perMinute(12);

export function GET() {
  return json({ modelAvailable: Boolean(modelSettings()) });
}

export async function POST(request: Request) {
  const reject = rejectRequest(request);
  if (reject) return reject;
  const { data: input } = requestSchema.safeParse(await readJSON(request, 2048).catch(() => null));
  if (!input) return json({ message: "Use one short payment request." }, 400);
  try {
    const { text, engine } = input;
    if (engine === "local") return json({ engine, intent: localIntent(text) });
    const config = modelSettings();
    if (!config) return json({ message: "AI is not configured. Select local commands to continue." }, 503);
    if (!admit()) return json({ message: "AI request limit reached. Try again in a minute." }, 429);
    return json({ engine, intent: await modelIntent(text, config, request.signal) });
  } catch (error) {
    if (error instanceof CommandError) return json({ message: error.message }, 422);
    return json({ message: "AI did not return a verified plan. Retry or select local commands." }, 502);
  }
}
