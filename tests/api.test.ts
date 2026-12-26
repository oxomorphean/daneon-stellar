import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/intent/route";
import { modelIntent, modelSettings } from "@/lib/intent/model";

const requestText = "What if Bình gets 250?";
const config = { url: "https://assistant.invalid/v1/chat/completions", token: "test-token", model: "classifier" };
const answer = (obj: unknown) => Response.json({ choices: [{ message: { content: JSON.stringify(obj) } }] });

function configure() {
  vi.stubEnv("DANEON_AI_ENDPOINT", config.url);
  vi.stubEnv("DANEON_AI_MODEL", config.model);
  vi.stubEnv("DANEON_AI_KEY", config.token);
}

function post(data: unknown, extra: Record<string,string> = {}) {
  return POST(new Request("http://127.0.0.1:3411/api/intent", {
    method: "POST", body: typeof data === "string" ? data : JSON.stringify(data),
    headers: { "Content-Type": "application/json", Origin: "http://127.0.0.1:3411", ...extra },
  }));
}

beforeEach(() => {
  vi.stubEnv("DANEON_AI_ENDPOINT", "");
  vi.stubEnv("DANEON_AI_MODEL", "");
  vi.stubEnv("DANEON_AI_KEY", "");
});

describe("AI configuration and privacy", () => {
  it("only allows a local server or a credentialed HTTPS endpoint without embedded credentials", async () => {
    expect(await GET().json()).toEqual({ modelAvailable: false });
    configure();
    expect(modelSettings()).toEqual(config);
    expect(await GET().json()).toEqual({ modelAvailable: true });
    for (const url of [
      "http://external.invalid", "https://key@provider.invalid", "https://example.invalid/?key=test",
      "file:///dev/null", "ftp://localhost", "bad-url", "https://example.invalid/#token",
    ]) {
      vi.stubEnv("DANEON_AI_ENDPOINT", url);
      expect(modelSettings()).toBeUndefined();
    }
    vi.stubEnv("DANEON_AI_ENDPOINT", config.url);
    vi.stubEnv("DANEON_AI_KEY", "");
    expect(modelSettings()).toBeUndefined();
    vi.stubEnv("DANEON_AI_ENDPOINT", "http://127.0.0.1:3421/v1/chat/completions");
    expect(modelSettings()?.model).toBe(config.model);
  });

  it("blocks invalid input before any outbound request", async () => {
    configure();
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    const valid = { engine: "model", text: requestText };
    const malformed = [
      "", "{", "1".repeat(3000), { ...valid, text: "a".repeat(321) }, { ...valid, engine: "any" },
      { ...valid, source: "G".repeat(56) }, { ...valid, key: "secret" }, { ...valid, history: [] },
    ];
    for (const data of malformed) expect((await post(data)).status).toBe(400);
    expect((await post(valid, { "Content-Length": "3000" })).status).toBe(400);
    expect((await post(valid, { Origin: "https://elsewhere.invalid" })).status).toBe(403);
    expect((await post(valid, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post(valid, { "Content-Type": "text/plain" })).status).toBe(415);
    for (const text of ["S".repeat(56), "G".repeat(56), "API key", "Sign now", "An 80 and Bình 20 USDC"]) {
      expect((await post({ ...valid, text })).status).toBe(422);
    }
    expect(fetch).not.toHaveBeenCalled();
  });

  it("uses a single model label and reconstructs the exact amount from the request", async () => {
    configure();
    const fetch = vi.fn().mockResolvedValue(answer({ action: "preview" }));
    vi.stubGlobal("fetch", fetch);
    const result = await post({ engine: "model", text: requestText });
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({ engine: "model", intent: { kind: "preview", amounts: { binh: "250" } } });
    const [url, options] = fetch.mock.calls[0];
    expect(url).toBe(config.url);
    expect(options.redirect).toBe("error");
    expect(options.headers.Authorization).toBe("Bearer " + config.token);
    const payload = JSON.parse(options.body);
    expect(payload.response_format.json_schema.schema.required).toEqual(["action"]);
    expect(payload.messages.at(-1)).toEqual({ role: "user", content: requestText });
    expect(options.body).not.toContain(config.token);
    expect(options.body).not.toMatch(/[GS][A-Z2-7]{55}/);
  });

  it("allows read-only conversational routing without granting the model control of any amount", async () => {
    const fetch = vi.fn().mockResolvedValueOnce(answer({ action: "balance" })).mockResolvedValueOnce(answer({ action: "revise" }));
    vi.stubGlobal("fetch", fetch);
    const text = "Can the team afford both transfers?";
    expect(await modelIntent(text, config, new AbortController().signal)).toEqual({ kind: "explain", focus: "balance", amounts: {} });
    await expect(modelIntent(text, config, new AbortController().signal)).rejects.toThrow("verify");
  });
});

describe("no implicit fallback", () => {
  it("reports a missing model and supports the explicit local engine", async () => {
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    expect((await post({ engine: "model", text: requestText })).status).toBe(503);
    const local = await post({ engine: "local", text: requestText });
    expect(await local.json()).toEqual({ engine: "local", intent: { kind: "preview", amounts: { binh: "250" } } });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    { action: "create" }, { action: "revise" }, { action: "unsupported" }, { action: "sign" },
    { action: "preview", address: "G".repeat(56) }, { action: "preview", amounts: { binh: "5000" } },
    { action: "preview", signedXdr: "unexpected" }, { text: "bad output" },
  ])("rejects incompatible provider output %j", async output => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(answer(output)));
    await expect(modelIntent(requestText, config, new AbortController().signal)).rejects.toThrow();
  });

  it("does not leak private provider details on transport failure", async () => {
    configure();
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error(config.token)));
    const result = await post({ engine: "model", text: requestText });
    expect(result.status).toBe(502);
    const body = await result.text();
    expect(body).not.toContain(config.token);
    expect(body).not.toContain("amounts");
  });

  it("aborts a hanging provider within 15 seconds", async () => {
    let signal: AbortSignal | undefined;
    const controller = new AbortController();
    const timeout = vi.spyOn(AbortSignal, "timeout").mockReturnValue(controller.signal);
    vi.stubGlobal("fetch", vi.fn((_url, opts) => new Promise((_resolve, reject) => {
      signal = opts.signal;
      signal!.addEventListener("abort", () => reject(new Error("timeout")));
    })));
    const task = modelIntent(requestText, config, new AbortController().signal);
    expect(timeout).toHaveBeenCalledWith(15_000);
    controller.abort();
    await expect(task).rejects.toThrow("timeout");
    expect(signal?.aborted).toBe(true);
  });
});
