import { beforeEach, describe, expect, it, vi } from "vitest";
import { GET, POST } from "@/app/api/strategy/route";
import { generatePlan } from "@/lib/strategy/model";
import { examples, initial, introduction } from "@/lib/strategy/examples";
import { customProposal } from "./market-fixtures";
import { updateStep } from "@/lib/strategy/edits";
import { parseOffline } from "@/lib/strategy/offline";

const local = { url:"http://127.0.0.1:3422/v1/chat/completions", model:"local-test", token:"" };
const remote = { url:"https://provider.invalid/completions", model:"remote-test", token:"token-only-in-header" };
const sample = { text:introduction, provider:"device" };
const reply = (value:unknown) => Response.json({choices:[{message:{content:JSON.stringify(value)}}]});
const post = (input:unknown, headers:Record<string,string> = {}) => POST(new Request("http://127.0.0.1:3401/api/strategy",{
  method:"POST",headers:{"Content-Type":"application/json",Origin:"http://127.0.0.1:3401",...headers},
  body:typeof input === "string" ? input : JSON.stringify(input),
}));
function configureModel(config:typeof local) {
  vi.stubEnv("DANEON_STRATEGY_ENDPOINT",config.url);
  vi.stubEnv("DANEON_STRATEGY_MODEL",config.model);
  vi.stubEnv("DANEON_STRATEGY_KEY",config.token);
}
beforeEach(() => configureModel(local));

describe("Strategy endpoint boundaries",() => {
  it("only accepts an exact same-origin payload and never forwards credentials or private input",async() => {
    const mock = vi.fn();
    vi.stubGlobal("fetch",mock);
    expect(await GET().json()).toEqual({provider:"device"});
    expect((await post(sample,{Origin:"https://unrelated.invalid"})).status).toBe(403);
    expect((await post(sample,{"Sec-Fetch-Site":"cross-site"})).status).toBe(403);
    expect((await post(sample,{"Content-Type":"text/plain"})).status).toBe(415);
    for (const value of ["{","x".repeat(5000),{...sample,text:"a".repeat(751)},{...sample,history:[]},
      {...sample,plan:initial},{...sample,wallet:"private"},{...sample,provider:"other"}])
      expect((await post(value)).status).toBe(400);
    expect((await post(sample,{"Content-Length":"9999"})).status).toBe(400);
    for (const text of ["S".repeat(56),"G".repeat(56),"Use the private key","Submit and sign XDR","Visit https://example.invalid"]) {
      expect((await post({...sample,text})).status).toBe(422);
    }
    expect(mock).not.toHaveBeenCalled();
  });

  it("keeps the payment classifier separate and requires provider selection",async() => {
    const mock = vi.fn();
    vi.stubGlobal("fetch",mock);
    vi.stubEnv("DANEON_AI_ENDPOINT",local.url);
    vi.stubEnv("DANEON_AI_MODEL",local.model);
    for (const config of [{...remote,token:""},{...remote,url:"http://provider.invalid/"},{...local,url:""},{...local,url:local.url+"?secret=bad"}]) {
      configureModel(config);
      expect(await GET().json()).toEqual({provider:"offline"});
      expect((await post(sample)).status).toBe(503);
    }
    configureModel(remote);
    expect((await post(sample)).status).toBe(409);
    expect(await GET().json()).toEqual({provider:"remote"});
    expect(mock).not.toHaveBeenCalled();
  });

  it("uses a bounded graph with whitelisted steps and panels, never sending user history",async() => {
    const mock = vi.fn().mockResolvedValue(reply(initial));
    vi.stubGlobal("fetch",mock);
    configureModel(remote);
    const result = await post({...sample,provider:"remote"});
    expect(result.status).toBe(200);
    expect(result.headers.get("cache-control")).toBe("no-store");
    expect(await result.json()).toEqual({provider:"remote",plan:initial,adjusted:false});
    const [url,opts] = mock.mock.calls[0];
    expect(url).toBe(remote.url);
    expect(opts.redirect).toBe("error");
    expect(opts.headers.Authorization).toBe("Bearer " + remote.token);
    expect(opts.body).not.toContain(remote.token);
    const body = JSON.parse(opts.body);
    const schema = body.response_format.json_schema.schema;
    expect(schema.additionalProperties).toBe(false);
    expect(schema.properties.steps.maxItems).toBe(12);
    expect(schema.properties.steps.items.required).toEqual(["parent","kind","size","target","rate","term"]);
    expect(schema.properties.widgets.items.enum).toContain("schedule");
    expect(body.messages.at(-1)).toEqual({role:"user",content:introduction.replace("1,000","1000")});
    expect(body).not.toHaveProperty("tools");
  });

  it("limits request bursts on this server without signing or calling another service",async() => {
    vi.spyOn(Date,"now").mockReturnValue(60_000);
    const mock = vi.fn().mockImplementation(() => Promise.resolve(reply(initial)));
    vi.stubGlobal("fetch",mock);
    for(let i=0;i<12;i++) expect((await post(sample)).status).toBe(200);
    expect((await post(sample)).status).toBe(429);
    expect(mock).toHaveBeenCalledTimes(12);
    vi.spyOn(Date,"now").mockReturnValue(120_000);
    expect((await post(sample)).status).toBe(200);
  });
});

describe("Untrusted generated UI",() => {
  const signal = () => new AbortController().signal;
  it("rejects a purchase count copied to a pool and only accepts a corrected local plan",async()=>{
    const prompt=examples[2].promptVi;
    const correct=parseOffline(prompt);
    const wrong=structuredClone(correct);
    wrong.steps[1].term=wrong.steps[0].term;
    const mock=vi.fn().mockResolvedValueOnce(reply(wrong)).mockResolvedValueOnce(reply(wrong))
      .mockResolvedValueOnce(reply(correct));
    vi.stubGlobal("fetch",mock);
    await expect(generatePlan(prompt,remote,signal())).rejects.toThrow("Only lending");
    expect(mock).toHaveBeenCalledOnce();
    const answer=await generatePlan(prompt,local,signal());
    expect(answer.plan).toEqual(correct);
    expect(answer.plan.steps.map(s=>s.term)).toEqual(["6","",""]);
    expect(mock).toHaveBeenCalledTimes(3);
    expect(JSON.parse(mock.mock.calls[1][1].body).messages[0].content).toContain("purchase count");
    expect(JSON.parse(mock.mock.calls[2][1].body).messages.at(-1).content).toContain("Leave it empty");
  });

  it("never retries a metered model, accepts a single local correction and discloses ignored views",async() => {
    const wrong = updateStep(initial,1,{size:"52%"});
    const mock = vi.fn().mockResolvedValueOnce(reply(wrong)).mockResolvedValueOnce(reply(wrong))
      .mockResolvedValueOnce(reply({...initial,widgets:["interest","liquidity"]}));
    vi.stubGlobal("fetch",mock);
    await expect(generatePlan(introduction,remote,signal())).rejects.toThrow();
    expect(mock).toHaveBeenCalledOnce();
    const result = await generatePlan(introduction,local,signal());
    expect(result.adjusted).toBe(true);
    expect(result.plan.widgets).toEqual(["interest"]);
    expect(mock).toHaveBeenCalledTimes(3);
  });

  it("identifies the required and supplied assets in a local correction and checks the revised branches",async() => {
    const prompt = "Có 2400 XLM. Đổi 50% sang USDC với tỷ giá 0.25 USDC mỗi XLM, trả Khánh 150 XLM và giữ phần còn lại.";
    const correct = parseOffline(prompt);
    const wrong = {...correct, steps:correct.steps.map((s,i)=>i ? {...s,parent:1} : s)};
    const mock = vi.fn().mockResolvedValueOnce(reply(wrong)).mockResolvedValueOnce(reply(correct))
      .mockResolvedValueOnce(reply(wrong)).mockResolvedValueOnce(reply(wrong));
    vi.stubGlobal("fetch",mock);
    const result = await generatePlan(prompt,local,signal());
    expect(result.plan.steps.map(s=>s.parent)).toEqual([0,0,0]);
    const correction = JSON.parse(mock.mock.calls[1][1].body).messages.at(-1).content;
    expect(correction).toContain("requires XLM");
    expect(correction).toContain("supplies USDC");
    await expect(generatePlan(prompt,local,signal())).rejects.toThrow("different asset");
    expect(mock).toHaveBeenCalledTimes(4);
  });

  it.each([
    { ...initial,html:"<script>invalid</script>" }, { ...initial,widgets:["execute"] },
    { ...initial,steps:[] }, { ...initial,steps:[{...initial.steps[0],parent:2},...initial.steps.slice(1)] },
    { ...initial,steps:[{...initial.steps[0],kind:"sign"}] }, { ...initial,steps:[{...initial.steps[0],xdr:"x"}] },
    { ...initial,capital:"1000000" }, updateStep(initial,1,{rate:"42"}),
  ])("rejects an untrusted graph %# without executing anything",async value => {
    const mock = vi.fn().mockResolvedValue(reply(value));
    vi.stubGlobal("fetch",mock);
    await expect(generatePlan(introduction,remote,signal())).rejects.toThrow();
    expect(mock).toHaveBeenCalledOnce();
  });

  it("restricts suggestions to the requested actions and rejects invented returns",async() => {
    const split = parseOffline("With 1400 USDC, lend 45% on Blend, swap 30% to XLM and keep 25%.");
    const mock = vi.fn().mockResolvedValueOnce(reply(split)).mockResolvedValueOnce(reply(updateStep(split,1,{rate:"9"})));
    vi.stubGlobal("fetch",mock);
    const data = await generatePlan(customProposal,remote,signal());
    expect(data.plan.steps[2].size).toBe("rest");
    const schema = JSON.parse(mock.mock.calls[0][1].body).response_format.json_schema.schema;
    expect(schema.properties.steps.items.properties.kind.enum).toEqual(["lend","swap","reserve"]);
    await expect(generatePlan(customProposal,remote,signal())).rejects.toThrow("proposed split");
  });

  it("cancels a provider call and does not echo transport errors",async() => {
    const controller = new AbortController();
    let upstream:AbortSignal | undefined;
    const mock = vi.fn().mockImplementationOnce((_url,opts) => new Promise((_resolve,reject) => {
      upstream = opts.signal;
      opts.signal.addEventListener("abort",()=>reject(new Error("interrupted")));
    })).mockRejectedValueOnce(new Error(remote.token));
    vi.stubGlobal("fetch",mock);
    const running = generatePlan(introduction,local,controller.signal);
    controller.abort();
    await expect(running).rejects.toThrow("interrupted");
    expect(upstream?.aborted).toBe(true);
    const result = await post(sample);
    expect(result.status).toBe(502);
    expect(await result.text()).not.toContain(remote.token);
  });

  it("rejects oversized replies before parsing content",async() => {
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response(" ".repeat(65537)+JSON.stringify({
      choices:[{message:{content:JSON.stringify(initial)}}],
    }))));
    await expect(generatePlan(introduction,remote,signal())).rejects.toThrow();
  });
});
