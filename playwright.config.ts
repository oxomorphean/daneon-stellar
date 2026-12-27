import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const channel = process.env.PLAYWRIGHT_CHANNEL || (existsSync(macChrome) ? "chrome" : undefined);
const baseURL = "http://127.0.0.1:3411";
const useLocalModel = process.env.LIVE_LOCAL_MODEL === "1";
const useStrategyModel = process.env.LIVE_STRATEGY_MODEL === "1";

export default defineConfig({
  testDir: "./e2e",
  workers: 1,
  retries: 0,
  timeout: 30_000,
  reporter: "list",
  use: { baseURL, channel, headless: true, locale: "en-US", trace: "off", screenshot: "off", video: "off" },
  webServer: [{
    command: "node_modules/.bin/next start --hostname 127.0.0.1 --port 3411",
    url: baseURL,
    reuseExistingServer: false,
    env: {
      NEXT_TELEMETRY_DISABLED: "1", DANEON_AI_KEY: "",
      DEEPSEEK_API_KEY: "", DANEON_DEFAULT_ENGINE: "", DANEON_DEFAULT_LOCALE: "",
      DANEON_MARKETS: process.env.LIVE_MARKETS === "1" ? "auto" : "manual",
      DANEON_AI_MODEL: useLocalModel ? "daneon-test" : "",
      DANEON_AI_ENDPOINT: useLocalModel ? "http://127.0.0.1:3421/v1/chat/completions" : "",
      DANEON_STRATEGY_KEY: "",
      DANEON_STRATEGY_MODEL: useStrategyModel ? "daneon-strategy" : "",
      DANEON_STRATEGY_ENDPOINT: useStrategyModel ? "http://127.0.0.1:3422/v1/chat/completions" : "",
      DANEON_TESTNET_WRITES: "on",
    },
  }, {
    // The canvas with DeepSeek switched on. Specs answer /api/canvas in the browser, so this key is never sent.
    command: "node_modules/.bin/next start --hostname 127.0.0.1 --port 3412",
    url: "http://127.0.0.1:3412",
    reuseExistingServer: false,
    env: { NEXT_TELEMETRY_DISABLED: "1", DEEPSEEK_API_KEY: "browser-test-only", DEEPSEEK_MODEL: "", DANEON_DEFAULT_ENGINE: "deepseek", DANEON_DEFAULT_LOCALE: "", DANEON_MARKETS: "manual" },
  }, {
    // Signing screens against the rehearsal service, which never builds or sends a transaction.
    command: "node_modules/.bin/next start --hostname 127.0.0.1 --port 3413",
    url: "http://127.0.0.1:3413",
    reuseExistingServer: false,
    env: { NEXT_TELEMETRY_DISABLED: "1", DEEPSEEK_API_KEY: "", DANEON_DEFAULT_ENGINE: "", DANEON_DEFAULT_LOCALE: "", DANEON_MARKETS: "manual", DANEON_SETTLEMENT: "rehearsal" },
  }],
});
