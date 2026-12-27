import { describe, expect, it } from "vitest";
import { compile } from "@/lib/strategy/compiler";
import { applyScenario, requestedComparison, scenarioRows, separateComparison } from "@/lib/strategy/comparisons";
import { extend, interpret, removeStep, updateStep } from "@/lib/strategy/edits";
import { verifyDrawing, wantsProposal } from "@/lib/strategy/evidence";
import { examples, initial, introduction, proposalPrompt } from "@/lib/strategy/examples";
import { parseOffline } from "@/lib/strategy/offline";
import { units } from "@/lib/payments/amount";
import { customProposal } from "./market-fixtures";

describe("A strategy is data, not a two-contact template", () => {
  it("parses the public example through the same free-text path", () => {
    expect(parseOffline(introduction)).toEqual(initial);
    const drawings = examples.map(item => compile(parseOffline(separateComparison(item.text).request)));
    expect(drawings.map(d => d.depth)).toEqual([2,3,1,1,1]);
    expect(drawings.map(d => d.plan.widgets)).toEqual([
      ["exchange","payouts","allocation"], ["interest","exchange","allocation"],
      ["schedule","liquidity","allocation"], ["payouts","allocation"], ["interest","allocation"],
    ]);
    expect(drawings[0].nodes[2].input).toBe(units("960"));
    expect(drawings[1].nodes[3].input).toBe(units("250"));
    expect(drawings[1].nodes[3].output).toBeUndefined();
  });
  it("draws names, amounts, equal shares and symbols outside the examples", () => {
    const p = parseOffline("Chia đều 900 XLM cho Lan, Phúc và Minh.");
    expect(p.steps.map(s => s.target)).toEqual(["Lan","Phúc","Minh"]);
    expect(compile(p).nodes[3].output).toBe(units("300"));
    const q = "Mình có 2400 XLM. Chuyển 400 cho Lan, 250 cho Thắng, đổi 30% sang USDC, giữ phần còn lại.";
    const { nodes } = compile(parseOffline(q));
    expect(nodes.map(n => n.title)).toEqual(["Starting balance","Lan","Thắng","Swap to USDC","Keep liquid"]);
    expect(nodes[4].output).toBe(units("1030"));
    expect(parseOffline("With 780 EURC, pay Ben 120 and Eve 300, keep the rest.").steps[1].size).toBe("300");
  });
  it.each([
    "Trade everything", "With 123 USDC, stake 20%.", "With 80 XLM, borrow 10%.", "Please do nothing",
    "With 1000 XLM, lend 80% at 10% APY.", "With 1000 USDC, swap 20% to USDC.", "Get live rates",
    "With 50 USDC, pay Mai 12 and withdraw 20.", "Pay Jo 0.00000001", "Move 120 USDC to https://example.invalid",
  ])("refuses an unsupported offline request: %s",q => expect(() => parseOffline(q)).toThrow());

  it("conserves the correct branches across add, remove, reindexing and edit", () => {
    const plan = parseOffline(examples[0].text);
    const edit = interpret("Add pay Linh 10% from step 1",plan);
    if (edit.type !== "generate" || edit.parent === undefined) throw new Error("Expected an additional branch");
    const more = extend(plan,edit.parent,parseOffline(edit.text));
    expect(more.steps[3].parent).toBe(1);
    expect(compile(more).nodes[4].output).toBe(units("320"));
    const less = removeStep(more,2);
    expect(less.steps[2]).toMatchObject({parent:1,target:"Linh"});
    expect(compile(less).nodes[2].output).toBe(units("2880"));
    expect(compile(updateStep(less,1,{rate:"2"})).nodes[2].output).toBe(units("1440"));
    expect(() => removeStep(less,1)).toThrow("at least one");
    expect(() => extend(plan,1,parseOffline("With 20 XLM, pay Kai 5."))).toThrow();
    expect(() => interpret("Thêm trả An 50 từ bước 5",plan)).toThrow();
  });

  it("prunes a subtree without touching its sibling or mutating the previous plan", () => {
    const full = parseOffline("With 1500 XLM, swap 50% to USDC then lend that USDC on Blend. Keep the remaining XLM.");
    expect(removeStep(full,1).steps).toEqual([full.steps[2]]);
    expect(full.steps).toHaveLength(3);
  });

  it("keeps local answers and targeted bilingual revisions confined to the current diagram", () => {
    const a = interpret("Tăng Blend lên 60%",initial);
    const b = interpret("Set the swap rate to 5",initial);
    const c = interpret("Bỏ nhánh đổi XLM",initial);
    const d = interpret("Đặt vốn thành 2400",initial);
    if (a.type !== "edit" || b.type !== "edit" || c.type !== "edit" || d.type !== "edit") throw new Error("Missing edit");
    expect(a.plan.steps[0].size).toBe("60%");
    expect(b.plan.steps[1].rate).toBe("5");
    expect(c.plan.steps.map(s => s.kind)).toEqual(["lend","reserve"]);
    expect(c.plan.widgets).not.toContain("exchange");
    expect(d.plan.capital).toBe("2400");
    expect(interpret("How much is left?",initial)).toMatchObject({type:"answer",text:expect.stringContaining("200 USDC reserved")});
    expect(interpret("What is the interest?",initial)).toMatchObject({type:"answer",text:expect.stringContaining("6.1643835")});
    expect(() => interpret("Remove Mai",initial)).toThrow();
    expect(() => interpret("Set lending to 30% and swap to 50%",initial)).toThrow();
    expect(() => interpret("Raise lending by 20%",initial)).toThrow();
    expect(initial.steps[0].size).toBe("50%");
  });

  it("distinguishes remaining funds from interest in Vietnamese follow-ups", () => {
    for (const q of ["Tôi còn lại bao nhiêu?", "Mình còn bao nhiêu?", "Còn lại bao nhiêu tiền?", "Tôi còn dư bao nhiêu?"]) {
      expect(interpret(q,initial)).toEqual({type:"answer",text:"1,200 XLM unallocated · 200 USDC reserved."});
    }
    expect(interpret("Lãi bao nhiêu?",initial)).toMatchObject({type:"answer",text:expect.stringContaining("6.1643835")});
  });

  it("uses Lan as a named recipient and keeps purchase counts separate", () => {
    const recipients = parseOffline("With 1500 XLM, pay An 300, Bình 250 and Lan 400. Keep the rest.");
    for (const q of ["Đặt Lan thành 350 XLM", "Change Lan to 350", "Đổi Lan thành 350 XLM"]) {
      const result = interpret(q,recipients);
      if (result.type !== "edit") throw new Error("Expected a payment edit");
      expect(compile(result.plan).nodes.slice(1).map(n=>n.output)).toEqual(["300","250","350","600"].map(n=>units(n)));
    }
    const orders = parseOffline(examples[2].text);
    const changed = interpret("Đặt số lần mua DCA thành 12",orders);
    if (changed.type !== "edit") throw new Error("Expected a purchase count edit");
    expect(changed.plan.steps[0]).toMatchObject({size:"60%",term:"12"});
    expect(() => interpret("Set Lan to 20 days",recipients)).toThrow();
  });

  it("refuses to redirect an unmatched branch or person to the only other step", () => {
    const single = parseOffline("With 1000 XLM, pay Linh 50.");
    const other = parseOffline("With 1000 XLM, pay Linh 50 and keep the rest.");
    for (const q of ["Set pool to 25%", "Change the swap to 40%", "What if Bình gets 250?", "Sửa tiền trả Bình thành 250"]) {
      expect(() => interpret(q,single)).toThrow("Name a single");
      expect(() => interpret(q,other)).toThrow("Name a single");
    }
    expect(() => interpret("Change the loan on Blend to 30%",initial)).toThrow("Name a single");
    expect(() => requestedComparison("Compare borrowing APRs of 3% and 5%",initial)).toThrow("Choose one matching");
    expect(interpret("What if Linh gets 250?",other)).toMatchObject({type:"edit",plan:{steps:[
      expect.objectContaining({target:"Linh",size:"250"}),other.steps[1],
    ]}});
  });
});

describe("Model grounding and optional illustrative splits", () => {
  it.each(["pay Mai 30% of the XLM","pay 30% of that XLM to Mai","trả Mai 30% số XLM"])(
    "keeps a payment tied to its named swap output in '%s'",payment=>{
      const text="With 800 USDC, swap 50% to XLM. Then "+payment+" and keep the rest.";
      const plan=parseOffline("With 800 USDC, swap 50% to XLM. Then pay Mai 30% of the XLM and keep the rest.");
      const wrong={...plan,steps:plan.steps.map(s=>s.kind==="pay" ? {...s,parent:0} : s)};
      expect(verifyDrawing(text,plan).steps[1].parent).toBe(1);
      expect(()=>verifyDrawing(text,wrong)).toThrow("different asset");
    },
  );

  it("checks the assignment of percentages, named assets and recipient lists independently of number counts", () => {
    const exchanged = updateStep(updateStep(initial,1,{size:"30%"}),2,{size:"50%"});
    expect(() => verifyDrawing(introduction,exchanged)).toThrow("wrong step");
    const payouts = parseOffline("With 1000 XLM, pay 500 to Mia and 200 to Juan.");
    const switched = updateStep(updateStep(payouts,1,{size:"200"}),2,{size:"500"});
    expect(() => verifyDrawing("With 1000 XLM, pay 500 to Mia and 200 to Juan.",switched)).toThrow("wrong name");
    expect(() => verifyDrawing("With 1000 XLM, pay 500 USDC to Mia and 200 to Juan.",payouts)).toThrow("different asset");
    const equal = parseOffline("Chia đều 900 XLM cho Lan, Phúc và Minh.");
    expect(() => verifyDrawing("Chia đều 900 XLM cho Lan, Phúc và Minh.",removeStep(equal,3))).toThrow("named recipients");
    expect(() => interpret("Set capital to 2000 EURC",initial)).toThrow("different asset");
    expect(() => interpret("Set swap APR to 4%",initial)).toThrow();
    expect(() => parseOffline("Lend 50% of 1000 USDC and withdraw 200")).toThrow();
    expect(interpret("Đổi tỷ lệ Blend thành 40%",initial)).toMatchObject({type:"edit",plan:{steps:[
      expect.objectContaining({kind:"lend",size:"40%"}),initial.steps[1],initial.steps[2],
    ]}});
  });
  it("rejects fabricated names, amounts, missing or extra instructions, rates and payment mismatches", () => {
    const prompt = "From 780 XLM pay Ben 120 and Eve 300, keep the rest.";
    const plan = parseOffline(prompt);
    for (const changed of [
      updateStep(plan,1,{target:"Mai"}), updateStep(plan,1,{size:"120.1"}),
      updateStep(updateStep(plan,1,{size:"300"}),2,{size:"120"}),
      { ...plan, capital:"120" }, removeStep(plan,3),
    ]) expect(() => verifyDrawing(prompt,changed)).toThrow();
    expect(() => verifyDrawing(introduction,updateStep(initial,2,{rate:"7"}))).toThrow();
    expect(() => verifyDrawing("With 1000 USDC, lend 50% on Blend and hold the rest.",initial)).toThrow();
  });

  it("binds the recurring purchase count and both branch sizes even when every number is present",()=>{
    for (const text of [examples[2].text,examples[2].promptVi]) {
      const plan=parseOffline(text);
      const [buys,pool,reserve]=plan.steps;
      expect(verifyDrawing(text,plan)).toEqual(plan);
      expect(()=>verifyDrawing(text,{...plan,steps:[
        {...buys,term:buys.rate,rate:buys.term},pool,reserve,
      ]})).toThrow("number of purchases");
      expect(()=>verifyDrawing(text,{...plan,steps:[
        {...buys,size:pool.size},{...pool,size:buys.size},reserve,
      ]})).toThrow("wrong step");
      expect(()=>verifyDrawing(text,{...plan,steps:[
        buys,{...pool,size:"rest"},{...reserve,size:pool.size},
      ]})).toThrow("wrong step");
    }
  });

  it("uses model percentages only on an explicit proposal and keeps the reserve reactive", () => {
    expect(wantsProposal(proposalPrompt)).toBe(true);
    expect(wantsProposal(introduction)).toBe(false);
    expect(() => parseOffline(proposalPrompt)).toThrow("AI proposal");
    const proposed = parseOffline("With 1400 USDC, lend 45% on Blend, swap 30% to XLM and keep 25%.");
    expect(()=>verifyDrawing(proposalPrompt,proposed)).toThrow();
    const checked = verifyDrawing(customProposal,proposed);
    expect(checked.steps[2].size).toBe("rest");
    expect(compile(updateStep(checked,1,{size:"40%"})).nodes[3].output).toBe(units("420"));
    for (const bad of [
      updateStep(proposed,1,{rate:"5"}), updateStep(proposed,1,{size:"42%"}),
      updateStep(proposed,2,{target:"EURC"}), updateStep(proposed,1,{term:"180"}),
    ]) expect(() => verifyDrawing(customProposal,bad)).toThrow();
    expect(() => verifyDrawing("With 1400 USDC, lend on Blend, swap to XLM and keep a reserve.",proposed)).toThrow();
  });
});

describe("Question-driven comparison tables",() => {
  it("separates hypothetical shares from the current allocation in a single bilingual request",() => {
    for (const q of [examples[4].text,
      "Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày và giữ phần còn lại. So sánh tỷ lệ gửi 30%, 50% và 70%"]) {
      const parts = separateComparison(q);
      const plan = parseOffline(parts.request);
      expect(plan.steps[0].size).toBe("50%");
      const spec = requestedComparison(parts.comparison!,plan)!;
      const rows = scenarioRows(compile(plan),spec);
      expect(rows.map(row => row.applied)).toEqual([false,true,false]);
      expect(rows[2].lines).toEqual(["700 USDC allocated","8.6301369 USDC gross interest","Keep liquid · 300 USDC"]);
      expect(plan.steps[0].size).toBe("50%");
    }
    expect(() => requestedComparison("Compare allocations of 10% and 110% for Blend",initial)).toThrow();
  });
  it("computes exact user-defined rates on the same graph, applies one row and respects live controls",() => {
    const spec = requestedComparison("So sánh lãi suất 3%, 5% và 8%",initial)!;
    expect(spec).toEqual({step:1,axis:"apr",label:"APR",values:["3","5","8"]});
    const rows = scenarioRows(compile(initial),spec);
    expect(rows.map(r => r.applied)).toEqual([false,true,false]);
    expect(rows[2].lines).toEqual(["9.8630136 USDC gross interest"]);
    expect(rows[2].plan.steps[0].rate).toBe("8");
    expect(scenarioRows(compile(updateStep(initial,1,{term:"365"})),spec)[2].lines).toEqual(["40 USDC gross interest"]);
    expect(() => applyScenario(initial,spec,"90")).toThrow();
    expect(initial.steps[0].rate).toBe("5");
  });
  it("re-evaluates child payouts for each rate and supports custom durations and counts",() => {
    const plan = parseOffline(examples[0].text);
    const spec = requestedComparison("Compare swap rates of 2, 3 and 4",plan)!;
    expect(scenarioRows(compile(plan),spec)[0].lines).toEqual(["1,600 XLM received","Vault · 480 XLM","Keep liquid · 1,120 XLM"]);
    expect(requestedComparison("Compare 30, 90 and 365 days",initial)?.axis).toBe("term");
    expect(requestedComparison("Compare 3, 6 and 10 purchases",parseOffline(examples[2].text))?.axis).toBe("count");
    for (const invalid of ["Compare APR 2%","Compare rates of 1 and 1","Compare 0 and 5 days","Compare 1% and 2% days",
      "Compare 3, 4 and 5 buys","Compare 4 and 5","Compare 9000 and 50 days"]) {
      expect(() => requestedComparison(invalid,initial)).toThrow();
    }
  });
});
