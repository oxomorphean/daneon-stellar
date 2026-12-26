import { describe, expect, it } from "vitest";
import { cardQuestion, inspectReply, localQuestion, needsInspection, openingBalance, questionShape, reserveChange, summarize } from "@/lib/strategy/conversation";
import { compile } from "@/lib/strategy/compiler";
import { initial, introductionVi, examples, marketPromptVi } from "@/lib/strategy/examples";
import { interpret, updateStep } from "@/lib/strategy/edits";
import { parseOffline } from "@/lib/strategy/offline";
import { marketIntent, examplePlan } from "@/lib/market/intent";
import { verifyDrawing } from "@/lib/strategy/evidence";
import { requestedComparison, separateComparison } from "@/lib/strategy/comparisons";
import { units } from "@/lib/payments/amount";

describe("the current diagram is the conversation context",()=>{
  it("keeps the confirmed budget and step count visible when an incompatible widget is removed",()=>{
    const summary=summarize(parseOffline(examples[0].text),true);
    expect(summary.vi).toContain("3 bước với 800 USDC");
    expect(summary.en).toContain("3 steps with 800 USDC");
    expect(summary.en).toContain("hidden");
    expect(summarize(initial).en).not.toContain("hidden");
  });

  it("accepts a grouped Vietnamese opening budget without rescaling other decimals",()=>{
    const raw="Tôi có 1.000 USDC, hãy thiết kế cho tôi một chiến lược trên Stellar.";
    const text=openingBalance(raw);
    expect(text).toContain("1000 USDC");
    expect(verifyDrawing(text,{...examplePlan,steps:[examplePlan.steps[0],examplePlan.steps[2]],widgets:["allocation"]}).capital).toBe("1000");
    for (const amount of ["Có 0.001 XLM","Có 1.250 USDC","With 1.000 USDC","Đặt tỷ giá 1.000","Có 1.0001 USDC","Gửi 1.000 USDC"])
      expect(openingBalance(amount)).toBe(amount);
  });

  it("takes the amounts from the slider and handles selected steps without guessing a different target",()=>{
    const latest=compile(updateStep(initial,1,{size:"42%"}));
    expect(localQuestion("Giải thích sơ đồ này",latest)?.vi).toContain("420 USDC");
    expect(cardQuestion("Explain this step",latest,1)?.en).toContain("420 USDC");
    expect(cardQuestion("Giải thích bước 3",latest,1)?.vi).toContain("280 USDC");
    expect(interpret("Đổi bước này thành 20%",latest.plan,latest,1)).toMatchObject({type:"edit",plan:{steps:[
      {size:"20%"},{size:"30%"},{size:"rest"},
    ]}});
    expect(interpret("Set step 2 to 10%",latest.plan,latest,1)).toMatchObject({type:"edit",plan:{steps:[
      {size:"42%"},{size:"10%"},{size:"rest"},
    ]}});
    expect(()=>interpret("Set this branch to 10%",latest.plan,latest)).toThrow("existing step");
    expect(()=>interpret("Đặt bước 12 thành 50%",latest.plan,latest,1)).toThrow("existing step");
    expect(()=>cardQuestion("Giải thích bước 7",latest,1)).toThrow("existing step");
    expect(localQuestion("Rủi ro là gì?",latest)?.vi).toContain("thanh khoản");
    expect(inspectReply("borrow",latest,null).en).toContain("no matching step");
    expect(inspectReply("reserve",latest,null).en).toContain("280 USDC");
    expect(interpret("Tôi còn lại bao nhiêu?",latest.plan,latest)).toMatchObject({type:"answer",text:expect.stringContaining("280 USDC")});
  });

  it("supports a second split from an illustrative Blend proposal and preserves prior terms",()=>{
    const plan=parseOffline("With 1000 USDC, lend 70% on Blend at 5% APR for 90 days and keep the rest.");
    const split=reserveChange("Giữ lại 30% dự phòng, phần còn lại chia thành hai chiến lược.",plan)!;
    expect(split.illustrative).toBe(true);
    expect(split.reply.vi).toContain("XLM");
    expect(split.plan.steps.map(s=>s.size)).toEqual(["35%","35%","rest"]);
    expect(split.plan.steps[0]).toMatchObject({target:"Blend",term:"90",rate:"5"});
    expect(split.plan.steps[1]).toMatchObject({target:"XLM",rate:"",term:""});
    expect(compile(split.plan).nodes[3].input).toBe(units("300"));
    expect(plan.steps).toHaveLength(2);
  });

  it("keeps the same investment proportions and does not reinterpret payments, unknown assets or nested plans",()=>{
    const changed=reserveChange("Set reserve to 20%",initial)!;
    expect(changed.plan.steps).toEqual(initial.steps);
    const next=reserveChange("Giữ lại 60% dự phòng",initial)!;
    expect(next.plan.steps.map(s=>s.size)).toEqual(["25%","15%","rest"]);
    expect(compile(next.plan).nodes[3].output).toBe(units("600"));
    expect(()=>reserveChange("Giữ lại 100%",initial)).toThrow();
    expect(()=>reserveChange("Giữ lại 40%",parseOffline(examples[0].text))).toThrow();
    expect(()=>reserveChange("Keep 20%",parseOffline(examples[3].text))).toThrow();
    expect(reserveChange("Keep 40% and pay Lan 200 USDC",initial)).toBeUndefined();
    expect(reserveChange("Giữ lại 30% và mua BTC",initial)).toBeUndefined();
  });

  it("separates natural explanation requests from commands and never includes names, balances or rate data in model context",()=>{
    const plan=parseOffline(examples[3].text);
    expect(questionShape(plan,2)).toEqual({selected:2,steps:["pay","pay","pay","reserve"]});
    for(const q of ["Tại sao cần giữ dự phòng?","Phần dự phòng dùng để làm gì?","Can you explain how the reserve works?"])
      expect(needsInspection(q)).toBe(true);
    for(const q of ["Tôi còn lại bao nhiêu?","Giảm gửi Blend xuống 30%","What if Bình gets 250?","How much is left?","So sánh lãi suất 3%, 5% và 8%"])
      expect(needsInspection(q)).toBe(false);
  });
});

it("each translated starter preserves the exact steps, funding and comparison of the English one",()=>{
  expect(parseOffline(marketPromptVi).steps).toEqual(examplePlan.steps);
  expect(parseOffline(introductionVi).steps).toEqual(initial.steps);
  for(const {text,promptVi} of examples){
    const parse=(s:string)=>{
      const parts=separateComparison(marketIntent(s).text);
      const plan=parseOffline(parts.request);
      return {plan,table:parts.comparison ? requestedComparison(parts.comparison,plan) : null};
    };
    expect(parse(promptVi),promptVi).toEqual(parse(text));
  }
});
