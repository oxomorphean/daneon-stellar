import { beforeEach, expect, it, vi } from "vitest";
import { POST } from "@/app/api/strategy/route";
import { getLive } from "@/lib/market/server/horizon";
import { getFees } from "@/lib/market/server/fees";
import { customProposal, hour, liveData, plan, step, testFees } from "./market-fixtures";

vi.mock("@/lib/market/server/horizon",()=>({getLive:vi.fn()}));
vi.mock("@/lib/market/server/fees",()=>({getFees:vi.fn()}));
const endpoint="http://127.0.0.1:3422/v1/chat/completions";
const request={text:customProposal,provider:"device",market:true};
const output={...plan(step("lend","Blend","50%"),step("swap","XLM","25%"),step("reserve","","rest")),capital:"1400"};
const post=(body:unknown)=>POST(new Request("http://localhost/api/strategy",{
  method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify(body),
}));
function model(reply:unknown) {
  const fn=vi.fn().mockImplementation(async()=>Response.json({choices:[{message:{content:JSON.stringify(reply)}}]}));
  vi.stubGlobal("fetch",fn);
  return fn;
}
beforeEach(()=>{
  vi.clearAllMocks();
  vi.stubEnv("DANEON_STRATEGY_ENDPOINT",endpoint);
  vi.stubEnv("DANEON_STRATEGY_MODEL","unit-test");
  vi.stubEnv("DANEON_STRATEGY_KEY","");
  vi.spyOn(Date,"now").mockReturnValue(hour);
  vi.mocked(getLive).mockResolvedValue({...liveData,quotes:[{id:1,amount:"1",received:"0.1112345",at:hour,from:"XLM",hops:0}]});
  vi.mocked(getFees).mockResolvedValue(testFees(true));
});

it("reads a fixed public reference and fees before generation, and sends only verified numeric market fields to the model",async()=>{
  const fn=model(output);
  const res=await post(request);
  expect(res.status).toBe(200);
  const body=await res.json();
  expect(body.inputs).toMatchObject({at:hour,ledger:200,usdcSupplyAprPercent:"4",xlmSupplyAprPercent:"0.1",
    usdcPerOneXlm:"0.1112345",classicFeeXlm:"0.00001",estimatedSupplyFeeXlm:"0.000015",estimatedWithdrawFeeXlm:"0.000035"});
  expect(body.plan.steps).toEqual(output.steps);
  expect(getLive).toHaveBeenCalledWith(true,[{id:1,amount:"1",from:"XLM"}]);
  expect(getFees).toHaveBeenCalledWith(true);
  expect(fn).toHaveBeenCalledOnce();
  expect(vi.mocked(getFees).mock.invocationCallOrder[0]).toBeLessThan(fn.mock.invocationCallOrder[0]);
  const [url,init]=fn.mock.calls[0];
  const sent=JSON.parse(init.body);
  expect(url).toBe(endpoint);
  expect(sent.messages[0].content).toContain('"USDC_supply_APR_percent":"4"');
  expect(sent.messages[0].content).toContain('"USDC_per_XLM":"0.1112345"');
  expect(sent.messages[0].content).toContain('"supply_fee_XLM":"0.000015"');
  expect(sent.messages[0].content).not.toContain(body.inputs.pool);
  expect(sent.messages[0].content).not.toContain(testFees(true).blend!.supply[0].hash);
  expect(sent.messages.at(-1)).toEqual({role:"user",content:customProposal});
});
it("never accepts client-supplied numbers, symbols, protocols or a guessed rate copied by the model",async()=>{
  const fn=model({...output,steps:output.steps.map(s=>s.kind==="lend"?{...s,rate:"4"}:s)});
  expect((await post({...request,inputs:{supply:50}})).status).toBe(400);
  expect((await post({...request,text:"Propose a split with 1000 USDC on Kamino"})).status).toBe(422);
  expect((await post({...request,text:"Propose a split with 1000 BTC"})).status).toBe(422);
  expect((await post({...request,text:"Lend 1000 USDC on Blend."})).status).toBe(422);
  expect(fn).not.toHaveBeenCalled();
  expect(getLive).not.toHaveBeenCalled();
  expect((await post(request)).status).toBe(422);
  expect(fn).toHaveBeenCalledTimes(2);
});
it("fails before model execution on missing or stale upstream fees and keeps the manual path independent",async()=>{
  const fn=model(output);
  vi.mocked(getFees).mockResolvedValueOnce(testFees(true,hour-180_000));
  const failure=await post(request);
  expect(failure.status).toBe(502);
  expect((await failure.json()).message).toContain("Market inputs for AI");
  expect(fn).not.toHaveBeenCalled();
  const manual=await post({text:customProposal,provider:"device"});
  expect(manual.status).toBe(200);
  expect(await manual.json()).not.toHaveProperty("inputs");
  expect(getFees).toHaveBeenCalledOnce();
  expect(fn).toHaveBeenCalledOnce();
});
