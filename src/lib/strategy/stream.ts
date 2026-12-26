import { z } from "zod";
import { readJSON } from "../intent/http";
import { PlanError } from "./schema";

export const progress=z.enum(["market","plan","explain","validate"]);
export type Progress=z.infer<typeof progress>;
const message=z.discriminatedUnion("type",[
  z.strictObject({type:z.literal("trace"),step:progress}),
  z.strictObject({type:z.literal("result"),data:z.record(z.string(),z.unknown())}),
  z.strictObject({type:z.literal("error"),message:z.string().max(240)}),
]);
type Event=z.infer<typeof message>;
export const streamType="application/x-ndjson";

export function strategyStream(signal:AbortSignal,run:(signal:AbortSignal,trace:(step:Progress)=>void)=>Promise<Record<string,unknown>>,
  failure:(e:unknown)=>{message:string}) {
  const stop=new AbortController();
  const linked=AbortSignal.any([signal,stop.signal]);
  const encoder=new TextEncoder();
  const body=new ReadableStream<Uint8Array>({
    async start(controller) {
      const send=(event:Event)=>{
        if (!linked.aborted) controller.enqueue(encoder.encode(JSON.stringify(event)+"\n"));
      };
      try {
        const data=await run(linked,step=>send({type:"trace",step}));
        send({type:"result",data});
      } catch (e) {
        send({type:"error",message:failure(e).message.slice(0,240)});
      } finally {
        if (!stop.signal.aborted) controller.close();
      }
    },
    cancel(){stop.abort();},
  });
  return new Response(body,{headers:{"Content-Type":streamType+"; charset=utf-8","Cache-Control":"no-store","X-Accel-Buffering":"no"}});
}

const invalid="The assistant returned an incomplete response. Your diagram is unchanged.";

// A trace can update progress, never the canvas. Require one terminal result and
// consume the entire stream before handing it off to the independent verifier.
export async function readStrategy(response:Response,signal:AbortSignal,onStep:(step:Progress)=>void) {
  if (!response.ok || response.headers.get("content-type")?.split(";")[0]!==streamType) {
    const value=await readJSON(response,32_768);
    if (!response.ok) {
      const error=z.object({message:z.string().max(240)}).safeParse(value);
      throw new PlanError(error.success ? error.data.message : invalid);
    }
    return z.record(z.string(),z.unknown()).parse(value);
  }
  if (!response.body) throw new PlanError(invalid);
  const reader=response.body.getReader();
  const decoder=new TextDecoder("utf-8",{fatal:true});
  const cancel=()=>{void reader.cancel().catch(()=>undefined);};
  signal.addEventListener("abort",cancel,{once:true});
  let size=0,pending="",result:Record<string,unknown>|undefined;
  function consume(line:string) {
    if (!line.trim()) return;
    if (result) throw new PlanError(invalid);
    const event=message.parse(JSON.parse(line));
    if (event.type==="error") throw new PlanError(event.message);
    if (event.type==="trace") onStep(event.step);
    else result=event.data;
  }
  try {
    while (true) {
      signal.throwIfAborted();
      const part=await reader.read();
      signal.throwIfAborted();
      if (part.done) break;
      size+=part.value.byteLength;
      if (size>32_768) throw new PlanError(invalid);
      const lines=(pending+decoder.decode(part.value,{stream:true})).split("\n");
      pending=lines.pop()??"";
      for (const line of lines) consume(line);
    }
    consume(pending+decoder.decode());
    if (!result) throw new PlanError(invalid);
    return result;
  } finally {
    signal.removeEventListener("abort",cancel);
    if (!signal.aborted) cancel();
    reader.releaseLock();
  }
}
