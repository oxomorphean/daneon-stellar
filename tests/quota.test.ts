import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AI_SPENT, AI_WAIT, spendQuestion } from "@/lib/intent/quota";
import { localizedError } from "@/lib/localized-error";
import { POST as canvas } from "@/app/api/canvas/route";
import { GET as testnet } from "@/app/api/testnet/route";

const noon = Date.UTC(2026, 11, 28, 12),
  minute = 60_000;

const from = (address?: string) =>
  new Request("http://127.0.0.1/api/canvas", {
    headers: address ? { "x-forwarded-for": address } : {},
  });

beforeEach(() => {
  delete (globalThis as { daneonQuota?: unknown }).daneonQuota;
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

it("stops at the daily total whoever asks, then starts again the next day", () => {
  vi.stubEnv("DANEON_AI_DAILY", "3");
  for (const who of ["203.0.113.1", "203.0.113.2", undefined])
    expect(spendQuestion(from(who), noon)).toBeUndefined();
  expect(spendQuestion(from("203.0.113.9"), noon)).toBe(AI_SPENT);
  expect(spendQuestion(from("203.0.113.9"), noon + 12 * 60 * minute)).toBeUndefined();
});

it("limits one visitor by the minute and by the day without touching the others", () => {
  vi.stubEnv("DANEON_AI_DAILY_PER_VISITOR", "10");
  for (let i = 0; i < 8; i++)
    expect(spendQuestion(from("203.0.113.1, 10.0.0.1"), noon)).toBeUndefined();
  expect(spendQuestion(from("203.0.113.1"), noon)).toBe(AI_WAIT);
  expect(spendQuestion(from("203.0.113.2"), noon)).toBeUndefined();
  for (let i = 0; i < 2; i++)
    expect(spendQuestion(from("203.0.113.1"), noon + minute)).toBeUndefined();
  expect(spendQuestion(from("203.0.113.1"), noon + minute)).toBe(AI_SPENT);
});

it("treats one IPv6 block as one visitor and leaves this computer to the daily total", () => {
  vi.stubEnv("DANEON_AI_DAILY_PER_VISITOR", "1");
  expect(spendQuestion(from("2001:db8:1:2:aaaa::1"), noon)).toBeUndefined();
  expect(spendQuestion(from("2001:db8:1:2:bbbb::2"), noon)).toBe(AI_SPENT);
  for (const local of ["127.0.0.1", "::1", "::ffff:127.0.0.1"])
    for (let i = 0; i < 3; i++) expect(spendQuestion(from(local), noon)).toBeUndefined();
});

it("does not charge for a refused question", () => {
  vi.stubEnv("DANEON_AI_DAILY", "9");
  for (let i = 0; i < 20; i++) spendQuestion(from("203.0.113.1"), noon);
  expect(spendQuestion(from("203.0.113.2"), noon)).toBeUndefined();
  expect(spendQuestion(from("203.0.113.3"), noon)).toBe(AI_SPENT);
});

it.each(["", "abc", "-1", "1e9", "99999999"])(
  "keeps the default when the setting is %j",
  (value) => {
    vi.stubEnv("DANEON_AI_DAILY", value);
    for (let i = 0; i < 400; i++) expect(spendQuestion(from(), noon)).toBeUndefined();
    expect(spendQuestion(from(), noon)).toBe(AI_SPENT);
  },
);

it("answers 429 before any call to the model, in both languages", async () => {
  vi.stubEnv("DEEPSEEK_API_KEY", "test-only");
  vi.stubEnv("DANEON_AI_DAILY", "0");
  const call = vi.fn();
  vi.stubGlobal("fetch", call);
  const response = await canvas(
    new Request("http://127.0.0.1/api/canvas", {
      method: "POST",
      headers: { "Content-Type": "application/json", origin: "http://127.0.0.1" },
      body: JSON.stringify({ text: "hello", locale: "en", turns: [], blocks: [], wallets: [] }),
    }),
  );
  expect(response.status).toBe(429);
  expect(await response.json()).toEqual({ message: AI_SPENT });
  expect(call).not.toHaveBeenCalled();
  expect(localizedError(AI_SPENT, "vi")).toContain("Đã hết lượt");
});

it("signs with the USDC that Blend lends unless another is named", async () => {
  vi.stubEnv("DANEON_TESTNET_WRITES", "on");
  vi.stubEnv("DANEON_SETTLEMENT", "");
  vi.stubEnv("DANEON_TESTNET_USDC_ISSUER", "");
  expect(await testnet().json()).toEqual({
    enabled: true,
    issuer: "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56",
  });
});
