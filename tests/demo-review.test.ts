import { describe, expect, it } from "vitest";
import {
  newBook,
  readBook,
  reviewDemoRun,
  encodeBook,
  balance,
  closeRun,
  settleDemoStep,
  type DemoBook,
} from "@/lib/demo/ledger";
import { runDemo, type RunAction } from "@/lib/demo/run";
import { compile } from "@/lib/strategy/compiler";
import { bind } from "@/lib/market/bind";
import { units } from "@/lib/payments/amount";
import { examplePlan, hour, initial, liveData, plan, step } from "./market-fixtures";

const draft = { ...initial, capital: "800" };

const play = (book: DemoBook, mode: RunAction = "batch", p = draft) =>
  runDemo(book, { plan: p, market: false, drawing: compile(p) }, mode, {
    signal: new AbortController().signal,
    beforeStep: async () => {},
    commit: () => {},
  });

const reload = (book: DemoBook) => readBook(encodeBook(book));

describe("demo receipts on the diagram", () => {
  it("uses the actual wallet balance at each step, including money outside this plan", async () => {
    const first = await play(newBook());
    const second = await play(first, "batch", {
      ...plan(step("pay", "An", "100"), step("reserve", "", "rest")),
      capital: "200",
    });
    const third = reload(
      await play(second, "batch", { ...plan(step("pay", "Bình", "50")), capital: "50" }),
    );
    const before = encodeBook(third);
    const review = reviewDemoRun(third, second.runs[1].id)!;
    expect(review.number).toBe(2);
    expect(review.drawing.plan.capital).toBe("200");
    expect(balance(review.frames[0].before, "USDC")).toBe(units("360"));
    expect(balance(review.frames[0].after, "USDC")).toBe(units("260"));
    expect(balance(review.frames[1].after, "USDC")).toBe(units("260"));
    expect(balance(review.frames[1].after, "XLM")).toBe(units("960"));
    expect(balance(third.inventory, "USDC")).toBe(units("210"));
    expect(encodeBook(third)).toBe(before);
    expect(reviewDemoRun(newBook(), second.runs[1].id)).toBeUndefined();
    expect(reviewDemoRun(third, "unknown")).toBeUndefined();
  });

  it("uses the exact recorded Stellar output and never creates frames for unfinished branches", () => {
    const input = {
      plan: examplePlan,
      drawing: bind(examplePlan, liveData).drawing,
      live: liveData,
      market: true,
    };
    const first = settleDemoStep(newBook(), input, 1, "step-by-step", hour);
    const second = settleDemoStep(first, input, 2, "batch", hour);
    const stored = reload(closeRun(second));
    const review = reviewDemoRun(stored, stored.runs[0].id)!;
    expect(review.frames).toHaveLength(2);
    expect(review.drawing.nodes).toHaveLength(4);
    expect(review.drawing.nodes[2].output).toBe(units("1100.0000001"));
    expect(balance(review.frames[1].before, "XLM")).toBe(0n);
    expect(balance(review.frames[1].after, "XLM")).toBe(units("1100.0000001"));
    expect(review.frames[1].receipt.feed?.at).toBe(hour);
  });
});
