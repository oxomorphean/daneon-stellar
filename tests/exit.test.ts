import { describe, expect, it } from "vitest";
import { checkedExit } from "@/lib/market/bind";
import { legIn } from "@/lib/market/server/horizon";
import { EXIT_ISSUERS, exitAssets, ISSUER, marketInput, type ExitQuotes } from "@/lib/market/types";
import { fits, ladder, largest, sampleQuotes, startOrder, trips, valid } from "@/lib/exit/exit";
import { asksAboutExit, hear } from "@/lib/exit/sentence";
import { asksAboutLoan } from "@/lib/sim/sentence";

const now=Date.now();
const leg=(received:string,via:string[]=[])=>({received,via,at:now});
const quotes=(rows:ExitQuotes["rows"]):ExitQuotes=>({at:now,asset:"AQUA",rows});

describe("Round trips",()=>{
  it("compares what comes back with what was spent, to the last unit",()=>{
    const [trip]=trips(quotes([{spent:"1000",buy:leg("5000000",["XLM"]),sell:leg("980")}]));
    expect(trip).toMatchObject({spent:1000,bought:5_000_000,returned:980,lost:20,cost:2,
      buyPath:["USDC","XLM","AQUA"],sellPath:["AQUA","USDC"]});
    // 1000 / 980 − 1
    expect(trip.breakEven).toBeCloseTo(2.040816,5);
    expect(trips(quotes([{spent:"1",buy:leg("5"),sell:leg("0.9999999")}]))[0].cost).toBe(.00001);
    // Two books can disagree in your favor. That is a gain, not a cost of zero.
    expect(trips(quotes([{spent:"100",buy:leg("5"),sell:leg("101")}]))[0]).toMatchObject({lost:-1,cost:-1});
  });

  it("never calls a missing way out a fit",()=>{
    const all=trips(quotes([{spent:"100",buy:leg("5"),sell:leg("99.5")},{spent:"1000",buy:leg("50"),sell:null},{spent:"5000",buy:null,sell:null}]));
    expect(all.map(t=>fits(t,50))).toEqual([true,false,false]);
    expect(all[1]).toMatchObject({bought:50});
    expect(all[1].cost).toBeUndefined();
    expect(largest(all,50)?.spent).toBe(100);
    expect(largest(all,.4)).toBeUndefined();
    expect(largest(all,.5)?.spent).toBe(100);
  });

  it("tests the order between smaller and larger sizes, inside the allowed range",()=>{
    expect(ladder(1000)).toEqual(["100","500","1000","5000","10000","50000"]);
    expect(ladder(5)).toEqual(["2.5","5","25","50","250"]);
    expect(ladder(1)).toEqual(["1","5","10","50"]);
    expect(ladder(400_000)).toEqual(["40000","200000","400000"]);
    expect(ladder(333.33)).toContain("333.33");
    for (const n of [1,7.77,1000,1_000_000]) expect(marketInput.safeParse({kind:"exit",asset:"SHX",sizes:ladder(n)}).success).toBe(true);
    expect([0,.5,2_000_000,NaN].some(amount=>valid({...startOrder,amount}))).toBe(false);
  });

  it("repeats the recorded sample and costs more as orders grow",()=>{
    for (const asset of exitAssets) {
      const all=trips(sampleQuotes(asset,ladder(1000)));
      expect(all.every((t,i)=>!i || t.cost!>=all[i-1].cost!)).toBe(true);
    }
    expect(trips(sampleQuotes("SHX",["5000"]))[0].cost).toBeCloseTo(4.94,4);
    expect(trips(sampleQuotes("yBTC",["1000000"]))[0].cost).toBeLessThanOrEqual(99.0001);
  });
});

describe("Round-trip quotes",()=>{
  const native={asset_type:"native"}, credit=(code:string,issuer:string)=>({asset_type:"credit_alphanum4",asset_code:code,asset_issuer:issuer});
  const end=(side:string,a:object)=>Object.fromEntries(Object.entries(a).map(([k,v])=>[side+"_"+k,v]));
  const row=(from:object,to:object,sent:string,got:string,path:object[]=[])=>({...end("source",from),...end("destination",to),source_amount:sent,destination_amount:got,path});
  const usdc=credit("USDC",ISSUER), shx=credit("SHX",EXIT_ISSUERS.SHX);
  const read=(...records:object[])=>legIn("USDC","SHX","100",{_embedded:{records}});

  it("takes the best path and names what it passes through",()=>{
    expect(read(row(usdc,shx,"100.0000000","36000"),row(usdc,shx,"100.0000000","36100.5",[native,credit("BTC","G")]))).toMatchObject({received:"36100.5",via:["XLM","BTC"]});
    expect(read()).toBeNull();
  });

  it("rejects a token of the same name from another issuer, and another amount",()=>{
    expect(()=>read(row(usdc,credit("SHX",ISSUER),"100","36000"))).toThrow(/issuer/);
    expect(()=>read(row(credit("USDC",EXIT_ISSUERS.SHX),shx,"100","36000"))).toThrow(/issuer/);
    expect(()=>read(row(usdc,shx,"101","36000"))).toThrow(/amount/);
  });

  it("accepts only fresh answers to the question asked",()=>{
    const input={kind:"exit" as const,asset:"AQUA" as const,sizes:["100"]};
    const good=quotes([{spent:"100",buy:leg("5"),sell:leg("99")}]);
    expect(checkedExit(input,good)).toEqual(good);
    expect(checkedExit(input,quotes([{spent:"100",buy:leg("5"),sell:null}])).rows).toHaveLength(1);
    for (const bad of [{...good,asset:"SHX"},quotes([{spent:"101",buy:leg("5"),sell:leg("99")}]),quotes([{spent:"100",buy:null,sell:leg("99")}]),
      quotes([{spent:"100",buy:{...leg("5"),at:now-120_000},sell:leg("99")}])]) expect(()=>checkedExit(input,bad)).toThrow();
  });

  it("limits the assets and the number of sizes a visitor can request",()=>{
    const ask=(asset:string,sizes:string[])=>marketInput.safeParse({kind:"exit",asset,sizes}).success;
    expect(ask("AQUA",["1","2"])).toBe(true);
    expect([ask("USDC",["1"]),ask("DOGE",["1"]),ask("AQUA",[]),ask("AQUA",["1","1.0"]),ask("AQUA",["1","2","3","4","5","6","7"]),ask("AQUA",["-1"])]).toEqual(Array(6).fill(false));
  });
});

describe("Exit sentences",()=>{
  const order=(text:string)=>{const heard=hear(text,startOrder);return "order" in heard ? heard.order : heard.trouble;};
  it("reads the token, the size and the limit in both languages",()=>{
    expect(order("Mua 5000 USDC SHX rồi bán lại thì mất bao nhiêu?")).toEqual({asset:"SHX",amount:5000,limit:1});
    expect(order("Mua 10k USDC XLM, bán lại, chịu mất tối đa 0,5%")).toEqual({asset:"XLM",amount:10_000,limit:.5});
    expect(order("If I buy $2,500 of yBTC and sell it back, max 3%")).toEqual({asset:"yBTC",amount:2500,limit:3});
    expect(order("2%")).toEqual({...startOrder,limit:2});
    expect(order("đổi thành 750")).toEqual({...startOrder,amount:750});
    expect(order("eurc")).toEqual({...startOrder,asset:"EURC"});
  });
  it("says what it cannot read instead of guessing",()=>{
    expect(order("mua 5000 AQUA rồi bán lại")).toBe("unit");
    expect(order("mua 100 USDC BTC rồi bán lại")).toBe("asset");
    expect(order("hôm nay trời đẹp")).toBe("unclear");
    expect(order("mua 9 triệu USDC XLM")).toBe("range");
  });
  it("tells an exit question from a loan or a plan",()=>{
    expect(["Mua 5000 USDC SHX rồi bán lại mất bao nhiêu","Thoát khỏi AQUA tốn gì","round trip on XLM"].map(asksAboutExit)).toEqual([true,true,true]);
    expect(["Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM","Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?"].map(asksAboutExit)).toEqual([false,false]);
    expect(asksAboutLoan("Mua 5000 USDC SHX rồi bán lại")).toBe(false);
  });
});
