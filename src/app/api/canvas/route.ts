import { json, perMinute, readJSON, rejectRequest } from "@/lib/intent/http";
import { askSchema, holdsSecret, type CanvasEvent } from "@/lib/canvas/blocks";
import { holdsAddress } from "@/lib/wallet/wallet";
import { compose } from "@/lib/canvas/compose";
import { ProviderError } from "@/lib/strategy/model";
import { strategyProviders } from "@/lib/strategy/providers";
import { streamType } from "@/lib/strategy/stream";

const admit=perMinute(20);

export async function POST(request:Request) {
  const reject=rejectRequest(request);
  if (reject) return reject;
  if (!request.headers.get("origin")) return json({message:"Send this request from DaNeon."},403);
  const ask=askSchema.safeParse(await readJSON(request,40_000).catch(()=>null));
  if (!ask.success) return json({message:"Use a request of up to 600 characters."},400);
  if (holdsSecret([ask.data.text,...ask.data.turns.map(t=>t.text)].join("\n"))) return json({message:"Never share a secret key or recovery phrase."},400);
  // The browser swaps addresses for short names, so one arriving here is a mistake.
  if (holdsAddress([ask.data.text,...ask.data.turns.map(t=>t.text)].join("\n"))) return json({message:"Wallet addresses stay out of the AI request. Paste the address again."},400);
  const config=strategyProviders().settings.deepseek;
  if (!config) return json({message:"DeepSeek is not connected."},503);
  if (!admit()) return json({message:"Please wait a minute before asking the model again."},429);
  const stop=new AbortController(), signal=AbortSignal.any([request.signal,stop.signal]), encoder=new TextEncoder();
  const body=new ReadableStream<Uint8Array>({
    async start(controller) {
      const send=(event:CanvasEvent)=>{ if (!signal.aborted) controller.enqueue(encoder.encode(JSON.stringify(event)+"\n")); };
      try { for await (const event of compose(ask.data,config,signal)) send(event); }
      catch(e) { send({type:"error",message:e instanceof ProviderError ? e.message : "The model did not respond. Your canvas is unchanged."}); }
      finally { if (!stop.signal.aborted) controller.close(); }
    },
    cancel(){stop.abort();},
  });
  return new Response(body,{headers:{"Content-Type":streamType+"; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no"}});
}
