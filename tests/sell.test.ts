import { afterEach, describe, expect, it, vi } from "vitest";
import { checkBlock, checkWords } from "@/lib/canvas/blocks";
import { between, biggest, hearSale, named, outs, parts, passes, split, tokensFor, unitIn, waiting, type SaleQuotes } from "@/lib/exit/sell";
import { breakingPoints, outcome, resolve, sampleTerms, waysOut } from "@/lib/sim/loan";
import { tradeInput } from "@/lib/trade/types";

// Read from Horizon on 27 December 2026: beyond about 2,000 USDY nobody is left to buy.
const usdy:SaleQuotes={at:1,asset:"USDY",rate:1.149568494521191,rows:([["500","574.7398193"],["1000","1149.4483013"],["2500","2031.826955"],["5000","2247.9498533"],["7500","2268.9955543"],["10000","2270.1383395"]] as const).map(([size,received])=>({size,sold:size,received,via:[]}))};

describe("Selling a holding",()=>{
  it("counts what is missing against the price of a small sale",()=>{
    const all=outs(usdy), full=all.at(-1)!;
    expect(full.cost).toBeCloseTo(80.25,2);
    expect(full.lost).toBeCloseTo(11495.68-2270.14,1);
    expect(full.path).toEqual(["USDY","USDC"]);
    expect(biggest(all,1)?.size).toBe(1000);
    expect(biggest(all,.001)).toBeUndefined();
  });
  it("asks again between the last size that fits and the first that does not",()=>{
    const all=outs(usdy), sizes=between(all,1).map(Number);
    expect(sizes).toHaveLength(5);
    expect(sizes.every(n=>n>1000 && n<2500)).toBe(true);
    expect(between(all,90)).toEqual([]);
    // 3 BTC at once: even a twentieth costs too much, so much smaller sales are asked for.
    expect(between(all,.001).map(Number)).toEqual([2.5,10,30,100,250]);
  });
  it("counts exactly what one sale leaves behind",()=>{
    const all=outs(usdy), full=all.at(-1)!;
    expect(split(full,biggest(all,1))).toEqual({left:"9000",past:"USDC"});
    expect(split(full)).toEqual({left:"10000",past:"USDC"});
    expect(split(full,full)).toBeUndefined();
    expect(split({size:3,sold:3},{size:.003,sold:.003,path:["BTC","XLM","USDC"]})).toEqual({left:"2.997",past:"XLM"});
  });
  it("waits as the cheapest seller, for as long as the market really trades",()=>{
    expect(waiting(9000,1.1496,{ask:1.1533},380)).toMatchObject({price:1.1532,days:28});
    expect(waiting(9000,1.1496,{ask:1.1533},380).got).toBeCloseTo(10378.8,1);
    // A lone offer far above the market is no guide, and neither is a book without sellers.
    expect(waiting(100,1,{ask:3},50)).toEqual({price:1,got:100,days:2});
    expect(waiting(100,1,{ask:null},50).price).toBe(1);
    // Never below what a small sale brings right now.
    expect(waiting(100,1.1533,{ask:1.15331},50).price).toBe(1.1533);
    expect(waiting(1,1,{ask:null},50).days).toBe(1);
    expect(waiting(1,1,{ask:null},0).days).toBe(Infinity);
    expect(waiting(1,1,{ask:null}).days).toBeUndefined();
  });
  it("never takes a missing buyer for a cheap sale",()=>{
    const none=outs({...usdy,rows:[{size:"5",sold:"5",received:null,via:[]}]});
    expect(none[0].cost).toBeUndefined();
    expect(passes(none[0],50)).toBe(false);
    expect(outs({...usdy,rate:null})[0].got).toBeUndefined();
  });
  it("keeps sizes exact, small ones too",()=>{
    expect(parts(200_000)).toEqual(["10000","20000","50000","100000","150000","200000"]);
    expect(parts(1e-7)).toEqual(["0.0000001"]);
    expect(tokensFor("10","USDC",.05)).toBe(2_000_000_000n);
    expect(tokensFor("10","token",.05)).toBe(100_000_000n);
  });
  it("tells tokens from money",()=>{
    expect(hearSale("Exit 200,000 AQUA, 1% loss at most")).toEqual({asset:"AQUA",amount:200_000,unit:"token",limit:1});
    expect(hearSale("Thoát 5,000 USDC SHX, lỗ tối đa 2%")).toEqual({asset:"SHX",amount:5000,unit:"USDC",limit:2});
    expect(hearSale("exit DOGE 500")).toBeUndefined();
    expect(unitIn("I hold 50,000 USTRY",  "USTRY",50_000)).toBe("token");
    expect(unitIn("sell half","USTRY",50_000)).toBeUndefined();
    expect(named("compare USTRY, CETES and usdy for 10,000 USDC")).toEqual(["USTRY","CETES","USDY"]);
  });
  it("limits what a visitor can ask for",()=>{
    const ask={kind:"exit",asset:"USDY",unit:"token",sizes:["5","5.50"]};
    expect(tradeInput.parse(ask)).toMatchObject({sizes:["5","5.5"]});
    for (const patch of [{asset:"DOGE"},{unit:"BTC"},{sizes:[]},{sizes:["5","5.0"]},{sizes:["0"]},{sizes:["-1"]},{sizes:["1","2","3","4","5","6","7"]}]) expect(tradeInput.safeParse({...ask,...patch}).success).toBe(false);
  });
});

describe("What the model answers with",()=>{
  const exit=checkBlock({id:"x",type:"exit",title:"Exit",asset:"AQUA",amount:50_000,unit:"USDC",limit:1});
  it("must sell the token that was named, in the unit that was named",()=>{
    expect(()=>checkWords(exit,"I hold 50,000 USTRY, get me out","en")).toThrow("USTRY");
    expect(checkWords(exit,"Exit 50,000 AQUA","en")).toMatchObject({unit:"token"});
    expect(checkWords(exit,"Raise the limit","en",exit)).toEqual(exit);
  });
  it("must label blocks in the language on screen",()=>{
    const rates=checkBlock({id:"r",type:"rates",title:"Lãi suất Blend"});
    expect(()=>checkWords(rates,"show rates","en")).toThrow("English");
    expect(checkWords(rates,"xem lãi suất","vi")).toEqual(rates);
  });
});

describe("Ways out of a loan",()=>{
  afterEach(()=>vi.restoreAllMocks());
  const terms={...sampleTerms,price:.1156}, held=20_000, debt=1300, counted=terms.collateral*terms.liability;
  const health=(xlm:number,owed:number)=>xlm*terms.price*counted/owed;
  it("starts from the debt that was stated",()=>{
    const loan=resolve({xlm:held,ltv:40,debt,use:"keep",loops:1,days:30,shock:0,lossPct:10},terms), now=outcome({...loan,days:0},terms);
    expect(now.debt).toBeCloseTo(debt,6);
    expect(now.health).toBeCloseTo(health(held,debt),6);
    expect(breakingPoints({...loan,days:0},terms).liquidation?.price).toBeCloseTo(debt/(held*counted),6);
  });
  it("reaches the health factor each way promises",()=>{
    const [repay,sell,close]=waysOut(held,debt,terms.price,terms);
    expect([repay.kind,sell.kind,close.kind]).toEqual(["repay","sell","close"]);
    expect(health(held,debt-repay.usdc)).toBeCloseTo(1.5,6);
    expect(health(sell.left,debt-sell.xlm*terms.price)).toBeCloseTo(1.5,6);
    expect(close.left).toBeCloseTo(held-debt/terms.price,6);
    expect(close.rounds).toBeGreaterThan(1);
  });
  it("offers nothing that does not exist",()=>{
    expect(waysOut(held,0,terms.price,terms)).toEqual([]);
    expect(waysOut(held,held*terms.price*1.1,terms.price,terms).map(w=>w.kind)).toEqual(["repay"]);
    // At liquidation nothing can be withdrawn first.
    expect(waysOut(held,held*terms.price*counted,terms.price,terms).filter(w=>w.kind!=="repay").every(w=>w.rounds===null)).toBe(true);
  });
});
