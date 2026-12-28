import { describe, expect, it } from "vitest";
import { compile, tranches } from "@/lib/strategy/compiler";
import { checkPlan, guardPrompt, type Action, type Plan, type Step } from "@/lib/strategy/schema";
import { units } from "@/lib/payments/amount";

const step = (kind: Action, size: string, target = "", parent = 0, rate = "", term = ""): Step => ({
  parent,
  kind,
  size,
  target,
  rate,
  term,
});

const plan = (...steps: Step[]): Plan => ({ capital: "1000", asset: "USDC", steps, widgets: [] });

describe("Interactive strategy graph", () => {
  it("funds each downstream branch from the actual converted output", () => {
    const drawing = compile(
      plan(
        step("swap", "30%", "XLM", 0, "4"),
        step("reserve", "rest"),
        step("pay", "30%", "An", 1),
        step("reserve", "rest", "", 1),
      ),
    );
    expect(drawing.depth).toBe(2);
    expect(drawing.nodes.map((n) => n.output)).toEqual(
      [1000, 1200, 700, 360, 840].map((n) => units(String(n))),
    );
    expect(drawing.nodes[3]).toMatchObject({ asset: "XLM", parent: 1 });
    expect(drawing.nodes[0].free).toBe(0n);
    expect(drawing.issues).toHaveLength(0);
  });

  it("conserves units for percentage, exact and equal shares including rounding dust", () => {
    const draft = plan(
      step("lend", "13%"),
      step("pay", "0.0000001", "An"),
      step("pay", "equal", "B"),
      step("pay", "equal", "C"),
      step("pay", "equal", "D"),
    );
    for (const capital of ["1", "1.0000001", "785.1024367", "922337203685.4775807"]) {
      const { nodes } = compile({ ...draft, capital });
      expect(nodes.slice(1).reduce((s, n) => s + n.input!, 0n)).toBe(units(capital));
      expect(nodes[5].input! - nodes[3].input!).toBeLessThanOrEqual(1n);
    }
  });

  it("never hides deficits or an unknown exchange rate behind a made-up conversion", () => {
    const over = compile(
      plan(step("pay", "650", "Bình"), step("lend", "60%"), step("reserve", "rest")),
    );
    expect(over.nodes[0].issue).toBe("250 USDC over budget");
    expect(over.nodes.slice(1).every((n) => n.output === undefined)).toBe(true);
    const pending = compile(
      plan(step("swap", "50%", "XLM"), step("pay", "100%", "An", 1), step("reserve", "rest")),
    );
    expect(pending.nodes[1].issue).toContain("XLM per USDC");
    expect(pending.nodes[2].input).toBeUndefined();
    expect(pending.nodes[3].output).toBe(units("500"));
  });

  it("keeps debt principal separate and derives simple interest using explicit terms", () => {
    const { nodes } = compile(
      plan(
        step("lend", "70%", "Blend", 0, "5", "365"),
        step("borrow", "40%", "Blend", 1, "8", "90"),
        step("reserve", "rest"),
        step("pay", "50%", "Mai", 2),
      ),
    );
    expect(nodes.map((n) => n.interest)).toEqual([
      undefined,
      units("35"),
      units("5.5232876"),
      undefined,
      undefined,
    ]);
    expect(nodes[2].free).toBe(units("140"));
    expect(nodes[3].output).toBe(units("300"));
    expect(nodes[4].output).toBe(units("140"));
    expect(compile(plan(step("lend", "100%"))).nodes[1].interest).toBeUndefined();
  });

  it("handles per-buy rounding, pools and output limits", () => {
    expect(tranches(10n, "3")).toEqual({ count: 3n, each: 3n, final: 4n });
    const { nodes } = compile(
      plan(step("dca", "0.000001", "XLM", 0, "1.5", "3"), step("pool", "200", "XLM", 0, "2")),
    );
    expect(nodes[1].output).toBe(14n);
    expect(nodes[2].output).toBe(units("200"));
    expect(
      compile(plan(step("swap", "100%", "XLM", 0, "922337203685"))).nodes[1].output,
    ).toBeUndefined();
  });

  it("rejects cycles, invalid parents, duplicate recipients, unsupported inputs and forged panels", () => {
    const valid = plan(step("lend", "50%", "Blend"));
    for (const invalid of [
      plan(),
      plan(step("swap", "0%", "XLM")),
      plan(step("swap", "100.1%", "XLM")),
      plan(step("reserve", "5", "", 1)),
      plan(step("borrow", "20%")),
      plan(step("lend", "50%"), step("reserve", "rest", "", 1)),
      plan(step("pay", "50", "An"), step("pay", "10", "an")),
      plan(step("swap", "200", "USDC")),
      plan(step("pay", "20", "<svg>")),
      plan(step("pay", "1", "Mai", 0, "1")),
      plan(step("pay", "rest", "Mai"), step("reserve", "rest")),
      plan(step("dca", "1", "XLM", 0, "4", "366")),
      plan(step("lend", "1", "Other")),
      { ...valid, widgets: ["schedule"] },
      { ...valid, widgets: ["interest", "interest"] },
      { ...valid, submit: true },
      { ...valid, capital: "0" },
      { ...valid, capital: "922337203685.4775808" },
    ])
      expect(() => checkPlan(invalid)).toThrow();
  });

  it("guards prompt syntax before processing", () => {
    expect(guardPrompt("  Spend 1,000.50 USDC, hold 25 %  ")).toBe("Spend 1000.50 USDC, hold 25%");
    for (const text of [
      "",
      "Pay a@b",
      "S".repeat(56),
      "api key",
      "1,50 USDC",
      "1.00000008 XLM",
      "Send -20",
      "1e9 XLM",
      "Sign XDR",
    ]) {
      expect(() => guardPrompt(text)).toThrow();
    }
  });
});
