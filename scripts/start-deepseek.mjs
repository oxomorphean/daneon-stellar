// Local launcher. No shell sourcing, no copies, and no inherited Solana settings.
import { existsSync, readFileSync } from "node:fs";
import { spawn } from "node:child_process";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";

// With no file named, use the sibling DaNeon project when it is there.
const sibling=fileURLToPath(new URL("../../daneon/.env.local",import.meta.url));
const file=process.argv[2] || (existsSync(sibling) ? sibling : undefined);
const port=process.env.PORT || "3401";
const env={...process.env,DANEON_DEFAULT_ENGINE:"deepseek",NEXT_TELEMETRY_DISABLED:"1",
  DANEON_DEFAULT_LOCALE:process.env.DANEON_DEFAULT_LOCALE || "vi",
  DANEON_TESTNET_WRITES:process.env.DANEON_TESTNET_WRITES || "off"};
if (file) {
  let source;
  try {
    source=parseEnv(readFileSync(file,"utf8"));
  } catch {
    console.error("Could not read the selected local environment file.");
    process.exit(1);
  }
  const official=["https://api.deepseek.com","https://api.deepseek.com/v1"];
  const base=source.LLM_BASE_URL?.replace(/\/+$/,"");
  const shared=base && official.includes(base) && source.LLM_API_KEY?.trim();
  const key=source.DEEPSEEK_API_KEY?.trim() || shared;
  const model=source.DEEPSEEK_MODEL || (shared && source.LLM_MODEL) || "deepseek-flash";
  if (!key || !/^deepseek-[a-z0-9.-]{1,64}$/.test(model)) {
    console.error("Select a file with a DeepSeek key and an official DeepSeek model.");
    process.exit(1);
  }
  env.DEEPSEEK_API_KEY=key;
  env.DEEPSEEK_MODEL=model;
}
const cwd=fileURLToPath(new URL("../",import.meta.url));
const app=spawn(process.execPath,["node_modules/next/dist/bin/next","start","--hostname","127.0.0.1","--port",port],
  {cwd,env,stdio:"inherit"});
for (const signal of ["SIGINT","SIGTERM"]) process.once(signal,()=>app.kill(signal));
app.once("exit",code=>{process.exitCode=code??1;});
