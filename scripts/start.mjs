// Starts the built app for a demo: English, Testnet signing on, DeepSeek when a key is set.
// Reads one environment file without shell sourcing and never copies it.
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

const cwd = fileURLToPath(new URL("../", import.meta.url));

const port = process.env.PORT || "3401",
  host = process.env.HOST || "127.0.0.1";

const stop = (message) => {
  console.error(message);
  process.exit(1);
};

if (!existsSync(cwd + ".next/BUILD_ID")) stop("Build the app first: npm run build");

const env = {
  ...process.env,
  NEXT_TELEMETRY_DISABLED: "1",
  DANEON_DEFAULT_LOCALE: process.env.DANEON_DEFAULT_LOCALE || "en",
};

// A file named on the command line wins. Next reads .env.local in this folder by itself.
const named = process.argv[2];

if (named) {
  let source;
  try {
    source = parseEnv(readFileSync(named, "utf8"));
  } catch {
    stop("Could not read the selected environment file.");
  }
  const official = ["https://api.deepseek.com", "https://api.deepseek.com/v1"];
  const base = source.LLM_BASE_URL?.replace(/\/+$/, "");
  const shared = base && official.includes(base) && source.LLM_API_KEY?.trim();
  const key = source.DEEPSEEK_API_KEY?.trim() || shared;
  const model = source.DEEPSEEK_MODEL || (shared && source.LLM_MODEL) || "deepseek-flash";
  if (!key || !/^deepseek-[a-z0-9.-]{1,64}$/.test(model))
    stop("Select a file with a DeepSeek key and an official DeepSeek model.");
  env.DEEPSEEK_API_KEY = key;
  env.DEEPSEEK_MODEL = model;
}

const own = existsSync(cwd + ".env.local")
  ? parseEnv(readFileSync(cwd + ".env.local", "utf8"))
  : {};

if (!env.DEEPSEEK_API_KEY && !own.DEEPSEEK_API_KEY)
  console.log(
    "No DEEPSEEK_API_KEY: free-form chat is off. The sample strategies, markets and Testnet signing work.",
  );

const app = spawn(
  process.execPath,
  ["node_modules/next/dist/bin/next", "start", "--hostname", host, "--port", port],
  { cwd, env, stdio: "inherit" },
);

for (const signal of ["SIGINT", "SIGTERM"]) process.once(signal, () => app.kill(signal));

app.once("exit", (code) => {
  process.exitCode = code ?? 1;
});
