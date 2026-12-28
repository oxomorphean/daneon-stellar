export type Settings = Readonly<{ url: string; model: string; token: string }>;
export const deepSeekEndpoint = "https://api.deepseek.com/v1/chat/completions";
export const streamType = "application/x-ndjson";

/** The key only ever goes to the official host, so no setting can redirect it. */
export function deepSeek(): Settings | undefined {
  const token = process.env.DEEPSEEK_API_KEY?.trim(),
    model = process.env.DEEPSEEK_MODEL?.trim() || "deepseek-flash";
  if (token && /^deepseek-[a-z0-9.-]{1,64}$/.test(model))
    return { url: deepSeekEndpoint, token, model };
}

/** Its message is safe to show. Anything else that fails is reported without detail. */
export class ProviderError extends Error {}

export function checkProvider(response: Response) {
  if (response.ok) return;
  void response.body?.cancel().catch(() => undefined);
  if (response.status === 401)
    throw new ProviderError("DeepSeek rejected the configured key. Check the server settings.");
  if (response.status === 402)
    throw new ProviderError("DeepSeek has insufficient credit. Select a different mode.");
  if (response.status === 429)
    throw new ProviderError("DeepSeek is rate limited. Try again later.");
  if (response.status >= 500)
    throw new ProviderError("DeepSeek is temporarily unavailable. Your diagram is unchanged.");
  throw new Error("Model unavailable");
}
