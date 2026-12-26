import { describe, expect, it } from "vitest";
import { estimates, exportReplay, percent, prepareReplay, replay, replayAssets } from "@/lib/market/replay";
import { HOUR, type HistoryData } from "@/lib/market/types";
import { units } from "@/lib/payments/amount";
import { examplePlan } from "@/lib/market/intent";
import { hour, lend, plan, series, step, swap, testFees } from "./market-fixtures";

const opts={hold:1,impact:0,complete:false};
const noPool=testFees(false), fees=testFees(true);
const exchange=plan(swap);
const deposit=plan(lend);

describe("A single historical window on the diagram",()=>{
  it("shows actual branch inputs, historical output and settlement after costs including idle funds",()=>{
    const history=series(24,["USDC"]);
    history.prices[24][1]="0.5";
    const {result,inspect}=prepareReplay(examplePlan,history,fees,opts);
    const {row,steps}=inspect(0);
    expect(row).toEqual(result.rows[0]);
    expect(steps[1]).toEqual({input:units("600"),output:units("600"),cost:213n,settled:units("600")-213n});
    expect(steps[2]).toEqual({input:units("250"),output:units("1000"),cost:75n,settled:units("500")-75n});
    expect(steps[3]).toEqual({input:units("150"),output:units("150"),cost:0n,settled:units("150")});
    expect(steps[0].settled).toBe(units("1250")-288n);
    expect(steps[0].settled).toBe(steps.slice(1).reduce((n,s)=>n+s.settled,0n));
    for (const bad of [-1,0.5,1,NaN]) expect(()=>inspect(bad)).toThrow("available historical window");
  });

  it("maps filtered entries by timestamp and values a nested exchange once, regardless of manual prices",()=>{
    const data=series(26,["XLM"]);
    data.rates[0].rows[0][2]=true;
    data.prices[1][1]="0.5";
    const p=plan({...swap,rate:"77",size:"40%"},step("lend","Blend","50%",1),step("reserve","","rest",1));
    const {inspect,result}=prepareReplay(p,data,fees,{...opts,complete:true});
    expect(result.rows).toHaveLength(2);
    const {row,steps}=inspect(0);
    expect(row.start).toBe(hour+HOUR);
    expect(steps[1].output).toBe(units("800"));
    expect(steps[2].input).toBe(units("400"));
    expect(steps[3].input).toBe(units("400"));
    expect(steps[1].settled).toBe(steps[2].settled+steps[3].settled-50n);
    expect(steps[0].settled).toBe(units("600")+steps[1].settled);
    expect(inspect(1).steps[1].output).toBe(units("1600"));
    expect(inspect(0).steps).toEqual(steps);
  });

  it("traces all buys and a zero reserve without changing the exported results",()=>{
    const data=series(24);
    data.prices[12][1]="0.5";
    const p=plan(step("dca","XLM","100%",0,"12","2"),step("reserve","","rest"));
    const {inspect,result}=prepareReplay(p,data,noPool,{...opts,impact:100});
    const before=exportReplay(result,p.asset);
    const {steps}=inspect(0);
    expect(steps[1].output).toBe(units("2970"));
    expect(steps[1].settled).toBe(units("735.075")-100n);
    expect(steps[2]).toEqual({input:0n,output:0n,cost:0n,settled:0n});
    expect(exportReplay(result,p.asset)).toBe(before);
  });
});

describe("Historical strategy economics",()=>{
  it("sells the terminal balance back to the starting asset, charges both trades and never uses a current rate",()=>{
    const data=series(24);
    data.prices[24][1]="0.5";
    const run=replay(plan({...swap,rate:"777"}),data,noPool,opts);
    // 1,000 / .25 × .50 = 2,000 USDC. Per-side stroop costs converted and rounded up.
    expect(run.rows).toEqual([{start:hour,end:hour+24*HOUR,price:units("0.25"),close:units("0.5"),
      net:units("1000")-75n,final:units("2000")-75n,cost:75n,drag:0n,partial:0,high:0}]);
    expect(run).toMatchObject({wins:1,distinct:1,independentWins:1,expected:1,flat:0});
    expect(run).toEqual(replay(exchange,data,noPool,opts));
    const adjusted=replay(exchange,data,noPool,{...opts,impact:100});
    // 1% reduction of each exchange. Entry and exit drag are marked at trade time.
    expect(adjusted.rows[0]).toMatchObject({net:units("960.2")-75n,drag:units("29.8")});
    expect(adjusted.medianCost).toBe(75n);
  });
  it("marks XLM-funded exits in XLM and does not charge twice for a swap back",()=>{
    const data=series(24);
    data.prices[24][1]="0.5";
    const input={...exchange,asset:"XLM",steps:[step("swap","USDC")]};
    expect(replay(input,data,noPool,opts).rows[0]).toMatchObject({cost:200n,net:-units("500")-200n});
    const returned=plan(swap,step("swap","USDC","100%",1));
    expect(replay(returned,data,noPool,opts).rows[0]).toMatchObject({cost:50n,net:-50n});
  });
  it("preserves reserves, does not feed a parent and its child into the total twice",()=>{
    const data=series(24,["USDC"]);
    data.prices[24][1]="0.5";
    expect(estimates(fees)).toEqual({classic:100n,supply:150n,withdraw:350n});
    // 600 unchanged, 250 doubles, 150 stays liquid. Costs 38+175+25+50 stroops of USDC.
    expect(replay(examplePlan,data,fees,opts).rows[0]).toMatchObject({net:units("250")-288n,cost:288n});
    const nested=plan({...swap,size:"40%"},step("lend","Blend","50%",1),step("reserve","","rest",1));
    const nestedData={...data,rates:[{...data.rates[0],asset:"XLM" as const}]};
    // Two terminal XLM branches, two independent closing swaps.
    expect(replay(nested,nestedData,fees,opts).rows[0]).toMatchObject({net:units("400")-338n,cost:338n});
  });
  it("charges each recurring buy at its own completed hour and one final sale",()=>{
    const data=series(24);
    data.prices[12][1]="0.5";
    const buys=plan(step("dca","XLM","100%",0,"12","2"));
    expect(replay(buys,data,noPool,opts).rows[0]).toMatchObject({net:-units("250")-100n,cost:100n});
    data.prices.splice(12,1);
    expect(()=>replay(buys,data,noPool,opts)).toThrow(/Missing purchase/);
    expect(()=>replay(plan(step("dca","XLM","100%",0,"","25")),data,noPool,opts)).toThrow(/one hour per/);
  });
  it("uses the observed APY over the exact holding period with no lookahead, including zero and high rates",()=>{
    const data=series(25,["USDC"],hour,"1",.08);
    data.rates[0].rows[24][1]=30;
    const first=replay(deposit,data,fees,opts);
    const expected=BigInt(Math.floor(1e10*(Math.pow(1.08,1/365)-1)));
    expect(first.rows[0].net).toBe(expected-500n);
    expect(first.rows[1].net).toBeGreaterThan(first.rows[0].net);
    expect(first.high).toBe(1);
    const filtered=replay(deposit,data,fees,{...opts,excludeHigh:true});
    expect(filtered.rows).toEqual([first.rows[0]]);
    expect(filtered.excluded).toEqual({"Supply APY above 100%":1});
    expect(replay(deposit,series(24,["USDC"],hour,"1",0),fees,opts)).toMatchObject({wins:0,median:-500n});
  });
  it("excludes absent and partial reserve hours separately, with exact counts and a strict positive numerator",()=>{
    const data=series(90,["USDC"],hour,"1",.05);
    data.rates[0].rows[48][2]=true;
    data.rates[0].rows.splice(24,1);
    const mixed=replay(deposit,data,fees,opts);
    expect(mixed).toMatchObject({expected:67,partial:24,wins:43,excluded:{"Missing Blend hour":24}});
    const strict=replay(deposit,data,fees,{...opts,complete:true});
    expect(strict).toMatchObject({expected:67,wins:19,partial:0,excluded:{"Missing Blend hour":24,"Partial Blend hour":24}});
    expect(strict.rows).toHaveLength(19);
    expect(strict.rows[0].start).toBe(hour);
    expect(strict.rows[1].start).toBe(hour+49*HOUR);
    expect(strict.distinct).toBe(2);
    const flat=series(24);
    flat.prices[24][1]="0.2500001";
    const even=replay({...exchange,capital:"12.75"},flat,noPool,opts);
    expect(even).toMatchObject({flat:1,wins:0,median:0n});
  });
  it("separates dollar losses from token gains and retains low liquidity exits in the denominator",()=>{
    const data=series(26,["USDC"],hour,"1",.08);
    data.rates[0].rows[0][4]="1.001";
    data.rates[0].rows[23][4]="0.999";
    data.rates[0].rows[23][3]=999;
    data.rates[0].rows[24][3]=null;
    data.rates[0].rows[25][4]=null;
    const result=replay(deposit,data,fees,opts);
    expect(result).toMatchObject({wins:3,expected:3,thin:1,unknown:1,usdWins:0,usdCount:2});
    expect(result.rows[0].usd).toMatchObject({opening:units("1"),closing:units("0.999")});
    expect(result.rows[1].usd?.opening).toBe(units("1.001"));
    expect(result.rows[2].usd).toBeUndefined();
    expect(result.usdMedian).toBeLessThan(0n);
    expect(exportReplay(result,"USDC").split("\n")[1]).toContain(",thin,1,0.999,-");
  });
  it("omits price gaps, keeps chronological coverage and produces a complete numeric CSV",()=>{
    const data=series();
    data.prices.splice(24,1);
    const result=replay(exchange,data,noPool,opts);
    expect(result).toMatchObject({expected:25,wins:0,flat:0,excluded:{"Missing trade hour":2},distinct:1});
    const csv=exportReplay(result,"USDC").split("\n");
    expect(csv).toHaveLength(24);
    expect(csv[0]).toContain("network_estimate_USDC");
    expect(csv[1]).toContain(new Date(hour+HOUR).toISOString());
    expect(csv[1]).toContain(",-0.000005,999.999995,0.000005,0,");
    expect(percent(0,1)).toBe("0%");
    expect(percent(1,2000)).toBe("<0.1%");
    expect(percent(1999,2000)).toBe(">99.9%");
    expect(percent(1,1)).toBe("100%");
  });
  it("values a swap-only diagram in USD without adding deposit costs or filling unavailable marks",()=>{
    const data=series(24);
    data.usdReference={asset:"USDC",prices:[[hour,"1"],[hour+24*HOUR,"1.003"]]};
    const result=replay(exchange,data,noPool,opts);
    expect(result).toMatchObject({wins:0,usdCount:1,usdWins:1,medianCost:50n});
    expect(result.rows[0].exit).toBeUndefined();
    data.usdReference.prices.pop();
    expect(replay(exchange,data,noPool,opts).usdCount).toBe(0);
    data.usdReference.asset="XLM";
    expect(()=>replay(exchange,data,noPool,opts)).toThrow(/reference asset/);
  });
});

describe("Refuse misleading backtests",()=>{
  for (const [name,p] of [
    ["loan",plan(lend,step("borrow","Blend","20%",1))],["payment",plan(step("pay","An"))],
    ["unnamed supply",plan(step("lend"))],["liquidity",plan(step("pool","XLM"))],
    ["other asset",plan(step("swap","EURC"))],["cash only",plan(step("reserve"))],
    ["over budget",plan(lend,swap)],["recurring count absent",plan(step("dca","XLM"))],
  ] as const) it("rejects "+name,()=>expect(()=>replayAssets(p)).toThrow());
  it("requires matching feeds, chronology, loan-free plans and valid assumptions",()=>{
    const data=series(48,["USDC"]);
    expect(()=>replay(deposit,data,noPool,opts)).toThrow(/fee observations/);
    for (const override of [{hold:0},{hold:3},{hold:.5},{impact:-1},{impact:501},{impact:1.5}])
      expect(()=>replay(deposit,data,fees,{...opts,...override})).toThrow();
    for (const changed of [{issuer:"wrong"},{pool:"wrong"},{rates:[]},{rates:[{...data.rates[0],asset:"XLM"}]},
      {prices:[...data.prices,data.prices[0]]},{end:hour+HOUR},{rates:[{asset:"USDC",rows:[...data.rates[0].rows].reverse()}]}])
      expect(()=>replay(deposit,{...data,...changed} as HistoryData,fees,opts)).toThrow();
  });
});
