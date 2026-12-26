import { modelSettings, type Settings } from "../intent/model";

export const deepSeekEndpoint="https://api.deepseek.com/v1/chat/completions";
export const engines=["deepseek","device","remote"] as const;
export type Engine=typeof engines[number];
export type Provider=Engine|"offline";

export function localProvider(config:Settings) {
  return ["localhost","127.0.0.1","[::1]"].includes(new URL(config.url).hostname);
}

export function isDeepSeek(config:Settings) {
  return config.url===deepSeekEndpoint || config.url==="https://api.deepseek.com/chat/completions";
}

// Like DaNeon's strategy-ir translator, use JSON mode on the official DeepSeek
// host. Never send DEEPSEEK_API_KEY to a configurable third-party destination.
export function strategyProviders() {
  const settings:Partial<Record<Engine,Settings>>={};
  const other=modelSettings("strategy");
  if (other) {
    const engine=localProvider(other) ? "device" : isDeepSeek(other) ? "deepseek" : "remote";
    settings[engine]=other;
  }
  const key=process.env.DEEPSEEK_API_KEY?.trim();
  const model=process.env.DEEPSEEK_MODEL?.trim() || "deepseek-flash";
  if (key && /^deepseek-[a-z0-9.-]{1,64}$/.test(model))
    settings.deepseek={url:deepSeekEndpoint,token:key,model};
  const available=engines.filter(engine=>!!settings[engine]);
  const preferred:Provider=process.env.DANEON_DEFAULT_ENGINE==="deepseek" && settings.deepseek ?
    "deepseek" : settings.device ? "device" : "offline";
  return {settings,available,preferred};
}
