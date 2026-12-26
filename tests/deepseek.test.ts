import { beforeEach, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/strategy/route";
import { deepSeekEndpoint, strategyProviders } from "@/lib/strategy/providers";
import { readStrategy, streamType } from "@/lib/strategy/stream";
import { initial,introduction } from "@/lib/strategy/examples";
import { generatePlan } from "@/lib/strategy/model";

const origin="http://localhost:3401";
const signal=()=>new AbortController().signal;
const request=(body:unknown={text:introduction,provider:"deepseek"},referer=origin)=>POST(new Request(origin+"/api/strategy",{
  method:"POST",headers:{Origin:referer,Accept:streamType,"Content-Type":"application/json"},body:JSON.stringify(body),
}));
const modelReply=(value:unknown)=>Response.json({choices:[{message:{content:JSON.stringify(value)}}]});
const encoded=(values:string[])=>new Response(new ReadableStream({start(c) {
  for (const value of values) for (const b of new TextEncoder().encode(value)) c.enqueue(Uint8Array.of(b));
  c.close();
}}),{headers:{"content-type":streamType}});
beforeEach(()=>{
  vi.stubEnv("DEEPSEEK_API_KEY","only-in-the-authorization-header");
  vi.stubEnv("DEEPSEEK_MODEL","deepseek-flash");
  vi.stubEnv("DANEON_DEFAULT_ENGINE","deepseek");
  vi.stubEnv("DANEON_STRATEGY_ENDPOINT","");
  vi.stubEnv("LLM_BASE_URL","https://example.invalid");
});

it("selects the official provider explicitly and never forwards the key outside its server header",async()=>{
  vi.stubEnv("DANEON_STRATEGY_ENDPOINT","http://localhost:3422/v1/chat/completions");
  vi.stubEnv("DANEON_STRATEGY_MODEL","local-model");
  const settings=strategyProviders();
  expect(settings.available).toEqual(["deepseek","device"]);
  expect(settings.settings.device?.token).toBe("");
  expect(settings.preferred).toBe("deepseek");
  const mock=vi.fn().mockResolvedValue(modelReply(initial));
  vi.stubGlobal("fetch",mock);
  const stages:string[]=[];
  const res=await request();
  expect(res.headers.get("cache-control")).toBe("no-store");
  const payload=await readStrategy(res,signal(),s=>stages.push(s));
  expect(stages).toEqual(["plan","validate"]);
  expect(payload).toMatchObject({provider:"deepseek",plan:initial});
  const [url,opts]=mock.mock.calls[0];
  expect(url).toBe(deepSeekEndpoint);
  expect(opts.headers.Authorization).toBe("Bearer only-in-the-authorization-header");
  expect(JSON.parse(opts.body)).toMatchObject({model:"deepseek-flash",response_format:{type:"json_object"},thinking:{type:"disabled"}});
  expect(opts.body+JSON.stringify(payload)+await GET().text()).not.toContain("only-in-the");
  expect(opts.redirect).toBe("error");
  expect(mock).toHaveBeenCalledOnce();
});

it("never sends a paid call on an invalid request, wrong provider, missing key or origin",async()=>{
  const mock=vi.fn();
  vi.stubGlobal("fetch",mock);
  expect((await request(undefined,"")).status).toBe(403);
  expect((await request(undefined,"https://elsewhere.invalid")).status).toBe(403);
  expect((await request({text:"sign XDR",provider:"deepseek"})).status).toBe(422);
  expect((await request({text:introduction,provider:"deepseek",history:["arbitrary"]})).status).toBe(400);
  expect((await request({text:introduction,provider:"device"})).status).toBe(409);
  vi.stubEnv("DEEPSEEK_API_KEY","");
  expect((await request()).status).toBe(503);
  expect(mock).not.toHaveBeenCalled();
});

it("rejects invented amounts without retrying and does not echo an upstream secret",async()=>{
  const mock=vi.fn().mockResolvedValueOnce(modelReply({...initial,capital:"9000"}))
    .mockRejectedValueOnce(new Error("only-in-the-authorization-header"));
  vi.stubGlobal("fetch",mock);
  await expect(readStrategy(await request(),signal(),()=>{})).rejects.toThrow(/starting amount/);
  await expect(readStrategy(await request(),signal(),()=>{})).rejects.toThrow("AI could not return");
  expect(mock).toHaveBeenCalledTimes(2);
});

it("reassembles split UTF-8 and rejects broken, duplicate and oversized results",async()=>{
  const last=JSON.stringify({type:"result",data:{text:"Quỹ dự phòng của Bình"}});
  expect(await readStrategy(encoded([last]),signal(),()=>{})).toEqual({text:"Quỹ dự phòng của Bình"});
  for(const parts of [[""],["{"],[last,"\n",last],[last,"\n{invalid"],[JSON.stringify({type:"trace",step:"execute"})]])
    await expect(readStrategy(encoded(parts),signal(),()=>{})).rejects.toThrow();
  await expect(readStrategy(new Response("x".repeat(32769),{headers:{"Content-Type":streamType}}),signal(),()=>{})).rejects.toThrow();
});

it("cancels the response reader, releases the lock and aborts any ongoing provider call",async()=>{
  const cancel=new AbortController();
  let upstream:AbortSignal|undefined;
  const mock=vi.fn().mockImplementation((_url,opts)=>new Promise((_resolve,reject)=>{
    upstream=opts.signal;
    opts.signal.addEventListener("abort",()=>reject(new Error("Cancelled")));
  }));
  vi.stubGlobal("fetch",mock);
  const res=await request();
  await expect(readStrategy(res,cancel.signal,()=>cancel.abort())).rejects.toThrow();
  expect(res.body?.locked).toBe(false);
  expect(upstream?.aborted).toBe(true);
  expect(mock).toHaveBeenCalledOnce();
});

const inspection={text:"Phần dự phòng dùng để làm gì?",provider:"deepseek",context:{selected:null,steps:["lend","reserve"]}};
function functionReply(args:unknown,fn="inspect_strategy") {
  return Response.json({choices:[{finish_reason:"tool_calls",message:{content:"ignored",tool_calls:[
    {type:"function",function:{name:fn,arguments:JSON.stringify(args)}},
  ]}}]});
}

it("routes a question to one read-only tool with only the step types and selection",async()=>{
  const mock=vi.fn().mockResolvedValue(functionReply({topic:"reserve"}));
  vi.stubGlobal("fetch",mock);
  const stages:string[]=[];
  const result=await readStrategy(await request(inspection),signal(),s=>stages.push(s));
  expect(stages).toEqual(["explain","validate"]);
  expect(result).toEqual({provider:"deepseek",inspection:{topic:"reserve"}});
  const body=JSON.parse(mock.mock.calls[0][1].body);
  expect(body.tool_choice).toEqual({type:"function",function:{name:"inspect_strategy"}});
  expect(JSON.parse(body.messages[1].content)).toEqual({question:inspection.text,context:inspection.context});
  expect(body.tools).toHaveLength(1);
  expect(mock).toHaveBeenCalledOnce();
});

it("rejects richer context, an out-of-range selection or mixed market task before calling any model",async()=>{
  const mock=vi.fn();
  vi.stubGlobal("fetch",mock);
  for (const extra of [{market:true},{context:{...inspection.context,history:[]}},
    {context:{...inspection.context,selected:3}},{context:{...inspection.context,capital:"1000"}},
    {context:{selected:null,steps:["execute"]}},{provider:"device"}]) {
    expect((await request({...inspection,...extra})).status).toBe(400);
  }
  expect(mock).not.toHaveBeenCalled();
});

it("rejects an unexpected tool, unverified model numbers or an invented topic",async()=>{
  const mock=vi.fn().mockResolvedValueOnce(functionReply({topic:"flow"},"another_tool"))
    .mockResolvedValueOnce(functionReply({topic:"reserve",value:500})).mockResolvedValueOnce(functionReply({topic:"trade"}));
  vi.stubGlobal("fetch",mock);
  for(let i=0;i<3;i++) await expect(readStrategy(await request(inspection),signal(),()=>{})).rejects.toThrow("could not return");
  expect(mock).toHaveBeenCalledTimes(3);
});

it.each([[401,"rejected"],[402,"insufficient credit"],[429,"rate limited"],[503,"temporarily unavailable"]] as const)(
  "does not disclose an upstream error body or automatically retry a DeepSeek %d",async(status,phrase)=>{
    const mock=vi.fn().mockResolvedValue(new Response("private server details",{status}));
    vi.stubGlobal("fetch",mock);
    const result=generatePlan(introduction,strategyProviders().settings.deepseek!,signal());
    await expect(result).rejects.toThrow(phrase);
    await expect(result).rejects.not.toThrow("private server details");
    expect(mock).toHaveBeenCalledOnce();
  });
