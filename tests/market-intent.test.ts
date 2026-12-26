import { describe, expect, it } from "vitest";
import { bind, checkedFees, checkedHistory, checkedLive, clearRates, marketRequests, quoteBranches, restoreBindings } from "@/lib/market/bind";
import { autoMarket, examplePlan, exampleText, marketIntent, marketTerms } from "@/lib/market/intent";
import { MAX_AGE, POOL, type QuoteInput } from "@/lib/market/types";
import { parseOffline } from "@/lib/strategy/offline";
import { initial } from "@/lib/strategy/examples";
import { extend, interpret, removeStep, updateStep } from "@/lib/strategy/edits";
import { units } from "@/lib/payments/amount";
import { hour, liveData, plan, series, step, swap, testFees } from "./market-fixtures";

const vi="Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại";
const q={id:2,from:"USDC",amount:"250"} as const;
const request={kind:"live",blend:true,quotes:[q]} as const;

describe("Route the exact requested strategy into the market views",()=>{
  for (const prompt of [exampleText,vi+". Backtest 60 ngày, giữ 7 ngày.",
    vi+" và backtest 60 ngày, mỗi kỳ giữ 7 ngày sau phí.", "Backtest 60 ngày, giữ 7 ngày. "+vi,
    vi+". Lấy lãi suất, tỷ giá và phí giao dịch. Backtest 60 ngày, giữ 7 ngày."])
    it("keeps time controls out of model amounts · "+prompt,()=>{
      const intent=marketIntent(prompt);
      expect(intent).toMatchObject({kind:"backtest",days:60,hold:7});
      const drawing=parseOffline(intent.text);
      expect(drawing.steps).toEqual(examplePlan.steps);
      expect(drawing.capital).toBe("1000");
      expect(autoMarket(drawing)).toBe(true);
    });
  it("keeps explicit terms separate from replay settings and defaults",()=>{
    expect(marketTerms(initial,marketIntent("Backtest"))).toEqual({days:90,hold:90});
    expect(marketTerms(initial,marketIntent("Backtest 30 days with 1-day holds"))).toEqual({days:30,hold:1});
    expect(autoMarket(initial)).toBe(false);
    expect(marketIntent("Use manual rates")).toEqual({kind:"scenario",text:""});
    expect(marketIntent("Backtest 90 ngày trên sơ đồ hiện tại")).toEqual({kind:"backtest",days:90,text:""});
  });
  it("handles a proposal with a market prefix and requests for market data on the existing drawing",()=>{
    expect(marketIntent("Tự lấy lãi suất, tỷ giá, phí giao dịch rồi tạo chiến lược cho 1000 USDC và backtest 60 ngày"))
      .toEqual({kind:"backtest",text:"tạo chiến lược cho 1000 USDC",days:60});
    for (const command of ["Lấy dữ liệu thật từ Stellar và Blend","Get live rates","Tỷ giá và phí giao dịch"])
      expect(marketIntent(command)).toEqual({kind:"live",text:""});
    expect(marketIntent("Hoán đổi 500 USDC sang XLM, dùng tỷ giá thật, backtest 30 ngày"))
      .toEqual({kind:"backtest",days:30,text:"Hoán đổi 500 USDC sang XLM"});
  });
  it("distinguishes checking the market from replacing a manual input",()=>{
    for (const query of ["What is the fee?","Network fees","Lãi suất USDC trên Blend hiện tại là bao nhiêu?",
      "Phí giao dịch Stellar bao nhiêu?","Tỷ giá XLM/USDC hôm nay?","What is the current Blend supply APR?"])
      expect(marketIntent(query)).toEqual({kind:"live",text:"",inspect:true});
    for (const query of ["Tỉ lệ thắng sau khi trừ phí là bao nhiêu?","What is the win rate after fees?"])
      expect(marketIntent(query)).toEqual({kind:"backtest",text:"",inspect:true});
  });
  for (const text of ["Backtest Kamino","Backtest Jito 1000 USDC","With 1000 USDC, lend on Aave. Backtest.",
    "Backtest 1 day","Backtest 60 days with 91-day holds","Backtest 30 ngày, giữ 31 ngày",
    "Backtest 60 days with 0-day holds","Backtest BTC","Sign XDR. Backtest","Backtest and send 200",
    "Chạy backtest 30 ngày, phí 0.75%","Backtest 90 days. Use https://untrusted.invalid"])
    it("rejects ambiguous or unsupported intent · "+text,()=>expect(()=>marketIntent(text)).toThrow());
});

describe("Connect sized market inputs to the exact nodes",()=>{
  it("uses unrounded quotes in dependent balances, edits, follow-ups and branches",()=>{
    const {drawing,source}=bind(examplePlan,liveData,7);
    expect(source).toEqual(new Map([[1,"Blend"],[2,"Stellar"]]));
    expect(drawing.nodes[2].output).toBe(units("1100.0000001"));
    expect(drawing.nodes[1].interest).toBe(units("0.4602739"));
    expect(interpret("How much is left?",drawing.plan,drawing)).toMatchObject({type:"answer",
      text:"1,100.0000001 XLM unallocated · 150 USDC reserved."});
    const branch=plan(step("reserve"));
    const next=extend(drawing.plan,2,{...branch,asset:"XLM",capital:"1100.0000001"},drawing);
    const raw=restoreBindings(examplePlan,drawing,next);
    expect(raw.steps[1].rate).toBe("");
    expect(raw.steps[0].term).toBe("");
    expect(raw.steps[3].parent).toBe(2);
    expect(bind(raw,liveData).drawing.nodes[4].output).toBe(units("1100.0000001"));
  });
  it("preserves manual assumptions and does not freeze transients when sizes or parents change",()=>{
    const {drawing}=bind(examplePlan,liveData,7);
    const sized=restoreBindings(examplePlan,drawing,updateStep(drawing.plan,2,{size:"20%"}));
    expect(marketRequests(sized).quotes).toEqual([{...q,amount:"200"}]);
    expect(()=>bind(sized,liveData)).toThrow(/no longer/);
    const edit=restoreBindings(examplePlan,drawing,updateStep(drawing.plan,1,{rate:"5"}));
    expect(bind(edit,liveData,7).drawing.nodes[1].step).toMatchObject({rate:"5",term:"7"});
    expect(clearRates(edit)).toEqual(examplePlan);
    const removed=restoreBindings(examplePlan,drawing,removeStep(drawing.plan,1));
    expect(marketRequests(removed).quotes).toEqual([{...q,id:1}]);
    expect(clearRates(plan(step("swap","EURC","50%",0,"3"))).steps[0].rate).toBe("3");
  });
  it("sizes recurring buys and chained requests only after their funding source is known",async()=>{
    const chain=plan(swap,step("swap","USDC","50%",1),step("dca","USDC","rest",1,"","4"));
    const sent:QuoteInput[][]=[];
    const live=await quoteBranches(chain,async input=>{
      sent.push(input.quotes);
      return {pool:null,at:hour,quotes:input.quotes.map(v=>({...v,received:v.id===1?"4000.0000009":"100",at:hour,hops:1}))};
    });
    expect(sent).toEqual([[{id:1,from:"USDC",amount:"1000"}],
      [{id:2,from:"XLM",amount:"2000.0000004"},{id:3,from:"XLM",amount:"500.0000001"}]]);
    expect(bind(chain,live).drawing.issues).toEqual([]);
  });
  it("rejects stale, duplicate, mismatched and unverified evidence without changing the plan",()=>{
    const input={...request,quotes:[q]};
    expect(checkedLive(input,liveData,hour)).toEqual(liveData);
    expect(()=>checkedLive(input,liveData,hour+MAX_AGE+1)).toThrow();
    expect(()=>checkedLive({...input,quotes:[{...q,id:1}]},liveData,hour)).toThrow();
    expect(()=>checkedLive(input,{...liveData,pool:{...liveData.pool,id:"other"}},hour)).toThrow();
    const fees=testFees(true);
    expect(checkedFees(true,fees,hour).blend?.pool).toBe(POOL);
    expect(()=>checkedFees(false,fees,hour)).toThrow();
    expect(()=>checkedFees(true,{...fees,classic:9},hour)).toThrow();
    fees.blend!.withdraw[0].hash=fees.blend!.supply[0].hash;
    expect(()=>checkedFees(true,fees,hour)).toThrow();
    const past=series(720);
    expect(checkedHistory(30,[],past,past.end)).toEqual(past);
    expect(()=>checkedHistory(60,[],past,past.end)).toThrow();
    expect(()=>checkedHistory(30,["XLM"],past,past.end)).toThrow();
    expect(()=>checkedHistory(30,[],past,past.end+7_200_000)).toThrow();
    expect(()=>checkedHistory(30,[],past,past.end-1)).toThrow();
  });
});
