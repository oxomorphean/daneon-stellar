import {describe,expect,it} from "vitest";
import {newBook, readBook, reviewDemoRun, encodeBook, balance, closeRun, settleDemoStep, type DemoBook} from "@/lib/demo/ledger";
import {demoQuestion} from "@/lib/demo/questions";
import {runDemo,type RunAction} from "@/lib/demo/run";
import {initial} from "@/lib/strategy/examples";
import {compile} from "@/lib/strategy/compiler";
import {examplePlan} from "@/lib/market/intent";
import {bind} from "@/lib/market/bind";
import {units} from "@/lib/payments/amount";
import {hour, liveData, plan, step} from "./market-fixtures";

const draft={...initial,capital:"800"};
const play=(book:DemoBook,mode:RunAction="batch",p=draft)=>runDemo(book,{plan:p,market:false,drawing:compile(p)},mode,{
  signal:new AbortController().signal,beforeStep:async()=>{},commit:()=>{},
});
const reload=(book:DemoBook)=>readBook(encodeBook(book));

describe("demo receipts on the diagram",()=>{
  it("uses the actual wallet balance at each step, including money outside this plan",async()=>{
    const first=await play(newBook());
    const second=await play(first,"batch",{...plan(step("pay","An","100"),step("reserve","","rest")),capital:"200"});
    const third=reload(await play(second,"batch",{...plan(step("pay","Bình","50")),capital:"50"}));
    const before=encodeBook(third);
    const review=reviewDemoRun(third,second.runs[1].id)!;
    expect(review.number).toBe(2);
    expect(review.drawing.plan.capital).toBe("200");
    expect(balance(review.frames[0].before,"USDC")).toBe(units("360"));
    expect(balance(review.frames[0].after,"USDC")).toBe(units("260"));
    expect(balance(review.frames[1].after,"USDC")).toBe(units("260"));
    expect(balance(review.frames[1].after,"XLM")).toBe(units("960"));
    expect(balance(third.inventory,"USDC")).toBe(units("210"));
    expect(encodeBook(third)).toBe(before);
    expect(reviewDemoRun(newBook(),second.runs[1].id)).toBeUndefined();
    expect(reviewDemoRun(third,"unknown")).toBeUndefined();
  });

  it("uses the exact recorded Stellar output and never creates frames for unfinished branches",()=>{
    const input={plan:examplePlan,drawing:bind(examplePlan,liveData).drawing,live:liveData,market:true};
    const first=settleDemoStep(newBook(),input,1,"step-by-step",hour);
    const second=settleDemoStep(first,input,2,"batch",hour);
    const stored=reload(closeRun(second));
    const review=reviewDemoRun(stored,stored.runs[0].id)!;
    expect(review.frames).toHaveLength(2);
    expect(review.drawing.nodes).toHaveLength(4);
    expect(review.drawing.nodes[2].output).toBe(units("1100.0000001"));
    expect(balance(review.frames[1].before,"XLM")).toBe(0n);
    expect(balance(review.frames[1].after,"XLM")).toBe(units("1100.0000001"));
    expect(review.frames[1].receipt.feed?.at).toBe(hour);
  });
});

describe("local demo assistant",()=>{
  it("uses available funds instead of projecting unfinished branches or including supplied principal",async()=>{
    const book=await play(newBook(),"step-by-step");
    const context={book,run:book.runs[0],total:3};
    const original=encodeBook(book);
    for(const prompt of ["Tôi còn lại bao nhiêu?","Trong ví còn bao nhiêu?","How much is left?","What’s my demo wallet balance?"]) {
      const response=demoQuestion(prompt,context)!;
      expect(response.vi).toContain("600 USDC");
      expect(response.en).toContain("600 USDC");
      expect(response.vi).not.toMatch(/XLM|160 USDC|400 USDC/);
    }
    expect(demoQuestion("Ví demo còn bao nhiêu XLM?",context)?.vi).toContain("0 XLM");
    expect(demoQuestion("Đã chạy đến bước nào?",context)?.vi).toContain("1/3");
    expect(demoQuestion("What's the next step?",context)?.en).toContain("Step 2");
    const trial=await play(book,"dry-run");
    const reply=demoQuestion("Số dư ví demo?",{...context,trial})!;
    expect(reply.vi.split("\n")[0]).toContain("600 USDC");
    expect(reply.vi.split("\n")[1]).toContain("360 USDC · 960 XLM");
    expect(encodeBook(book)).toBe(original);
    const end=await play(book);
    expect(demoQuestion("How much XLM do I have?",{...context,book:end,run:end.runs[0]})?.en).toContain("960 XLM");
    expect(demoQuestion("run status",{...context,book:end,run:end.runs[0]})?.en).toContain("Completed 3/3");
  });

  it("distinguishes drafts, a different run, a blocked step and missing storage",async()=>{
    const fresh={book:newBook(),total:3};
    expect(demoQuestion("How much is left?",fresh)).toBeUndefined();
    expect(demoQuestion("Số dư ví demo",fresh)?.vi).toContain("1,000 USDC");
    expect(demoQuestion("What is my balance?",{total:3})?.en).toContain("unavailable");
    expect(demoQuestion("Tôi còn lại bao nhiêu?",{...fresh,blocked:0})?.vi).toContain("1,000 USDC");
    expect(demoQuestion("Tiến độ",{...fresh,blocked:0})?.vi).toContain("Không thể tiếp tục");
    const book=await play(newBook(),"step-by-step");
    expect(demoQuestion("How much is left?",{book,total:2,conflict:book.runs[0]})?.en).toContain("600 USDC");
    expect(demoQuestion("Chạy tới đâu rồi?",{book,total:2,conflict:book.runs[0]})?.vi).toContain("Lượt khác");
    expect(demoQuestion("Tiến độ",{book,total:3,run:book.runs[0],blocked:2})?.vi).toContain("Bước 2 đang bị chặn");
    for(const q of ["Chạy batch","Pay An 100 USDC","What is the interest?","How much is left after fees?",
      "Số dư ví demo rồi gửi 300 USDC","Đổi bước 2 thành 10%","How much is left if I change step 2?"]) {
      expect(demoQuestion(q,{book,total:3})).toBeUndefined();
    }
  });
});
