import { json, perMinute, readJSON, rejectRequest } from "@/lib/intent/http";
import { generatePlan, inspectDiagram, ProviderError } from "@/lib/strategy/model";
import { strategyProviders } from "@/lib/strategy/providers";
import { PlanError, requestSchema } from "@/lib/strategy/schema";
import { normalizedRequest, wantsProposal } from "@/lib/strategy/evidence";
import { getProposalInputs } from "@/lib/market/server/proposal";
import { MarketError } from "@/lib/market/types";
import { strategyStream, streamType, type Progress } from "@/lib/strategy/stream";

const admit = perMinute(12);

export function GET() {
  const {available,preferred}=strategyProviders();
  return json({provider:preferred==="offline" ? available[0]??"offline" : preferred});
}

function failure(e:unknown) {
  if (e instanceof PlanError) return {message:e.message,status:422};
  if (e instanceof MarketError || e instanceof ProviderError) return {message:e.message,status:502};
  return {message:"AI could not return a verified diagram. Try again or select offline mode.",status:502};
}

export async function POST(request: Request) {
  const reject=rejectRequest(request);
  if (reject) return reject;
  const incoming=requestSchema.safeParse(await readJSON(request,4096).catch(()=>null));
  if (!incoming.success) return json({message:"Use one short strategy request."},400);
  const {text,provider}=incoming.data;
  const context="context" in incoming.data ? incoming.data.context : undefined;
  const market="market" in incoming.data ? incoming.data.market : undefined;
  const {settings,available}=strategyProviders();
  if (!available.length) return json({message:"The strategy model is not configured. You can select offline mode."},503);
  const config=settings[provider];
  if (!config) return json({message:"The AI provider changed. Reload to choose a mode."},409);
  if (provider==="deepseek" && !request.headers.get("origin")) return json({message:"Send this request from DaNeon."},403);
  if (!admit()) return json({message:"Please wait a minute before asking the model again."},429);
  try {
    normalizedRequest(text);
    if (market && (!wantsProposal(text) || !/\d\s*(?:USDC|XLM)\b/i.test(text)))
      throw new PlanError("Use a USDC or XLM starting balance for a market-informed proposal.");
    const run=async(signal:AbortSignal,trace:(step:Progress)=>void)=>{
      signal.throwIfAborted();
      if (context) {
        trace("explain");
        const inspection=await inspectDiagram(text,context,config,signal);
        signal.throwIfAborted();
        trace("validate");
        return {provider,inspection};
      }
      if (market) trace("market");
      const inputs=market ? await getProposalInputs() : undefined;
      signal.throwIfAborted();
      trace("plan");
      const result=await generatePlan(text,config,signal,inputs,()=>trace("validate"));
      signal.throwIfAborted();
      return {provider,...result,inputs};
    };
    if (request.headers.get("accept")===streamType) return strategyStream(request.signal,run,failure);
    return json(await run(request.signal,()=>{}));
  } catch (error) {
    if (request.signal.aborted) return json({message:"Request cancelled."},499);
    const {message,status}=failure(error);
    return json({message},status);
  }
}
