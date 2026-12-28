import { describe, expect, it } from "vitest";
import { compile } from "@/lib/strategy/compiler";
import { verifyDrawing, wantsProposal } from "@/lib/strategy/evidence";
import { parseOffline } from "@/lib/strategy/offline";
import { units } from "@/lib/payments/amount";
import { changeStep, customProposal, examples, initial, introduction } from "./market-fixtures";

describe("A strategy is data, not a two-contact template", () => {
  it("parses the public example through the same free-text path", () => {
    expect(parseOffline(introduction)).toEqual(initial);
    const drawings = examples.map((item) => compile(parseOffline(item.text)));
    expect(drawings.map((d) => d.depth)).toEqual([2, 3, 1, 1]);
    expect(drawings.map((d) => d.plan.widgets)).toEqual([
      ["exchange", "payouts", "allocation"],
      ["interest", "exchange", "allocation"],
      ["schedule", "liquidity", "allocation"],
      ["payouts", "allocation"],
    ]);
    expect(drawings[0].nodes[2].input).toBe(units("960"));
    expect(drawings[1].nodes[3].input).toBe(units("250"));
    expect(drawings[1].nodes[3].output).toBeUndefined();
  });
  it("draws names, amounts, equal shares and symbols outside the examples", () => {
    const p = parseOffline("Chia đều 900 XLM cho Lan, Phúc và Minh.");
    expect(p.steps.map((s) => s.target)).toEqual(["Lan", "Phúc", "Minh"]);
    expect(compile(p).nodes[3].output).toBe(units("300"));
    const q =
      "Mình có 2400 XLM. Chuyển 400 cho Lan, 250 cho Thắng, đổi 30% sang USDC, giữ phần còn lại.";
    const { nodes } = compile(parseOffline(q));
    expect(nodes.map((n) => n.title)).toEqual([
      "Starting balance",
      "Lan",
      "Thắng",
      "Swap to USDC",
      "Keep liquid",
    ]);
    expect(nodes[4].output).toBe(units("1030"));
    expect(
      parseOffline("With 780 EURC, pay Ben 120 and Eve 300, keep the rest.").steps[1].size,
    ).toBe("300");
  });
  it.each([
    "Trade everything",
    "With 123 USDC, stake 20%.",
    "With 80 XLM, borrow 10%.",
    "Please do nothing",
    "With 1000 XLM, lend 80% at 10% APY.",
    "With 1000 USDC, swap 20% to USDC.",
    "Get live rates",
    "With 50 USDC, pay Mai 12 and withdraw 20.",
    "Pay Jo 0.00000001",
    "Move 120 USDC to https://example.invalid",
  ])("refuses an unsupported offline request: %s", (q) => expect(() => parseOffline(q)).toThrow());
});

const proposal =
  "I have 1000 USDC. Suggest a split between lending on Blend, swapping to XLM and a liquid reserve.";

describe("A plan must match the words it came from", () => {
  it.each(["pay Mai 30% of the XLM", "pay 30% of that XLM to Mai", "trả Mai 30% số XLM"])(
    "keeps a payment tied to its named swap output in '%s'",
    (payment) => {
      const text = "With 800 USDC, swap 50% to XLM. Then " + payment + " and keep the rest.";
      const plan = parseOffline(
        "With 800 USDC, swap 50% to XLM. Then pay Mai 30% of the XLM and keep the rest.",
      );
      const wrong = {
        ...plan,
        steps: plan.steps.map((s) => (s.kind === "pay" ? { ...s, parent: 0 } : s)),
      };
      expect(verifyDrawing(text, plan).steps[1].parent).toBe(1);
      expect(() => verifyDrawing(text, wrong)).toThrow("different asset");
    },
  );

  it("checks the assignment of percentages, named assets and recipient lists independently of number counts", () => {
    const exchanged = changeStep(changeStep(initial, 1, { size: "30%" }), 2, { size: "50%" });
    expect(() => verifyDrawing(introduction, exchanged)).toThrow("wrong step");
    const payouts = parseOffline("With 1000 XLM, pay 500 to Mia and 200 to Juan.");
    const switched = changeStep(changeStep(payouts, 1, { size: "200" }), 2, { size: "500" });
    expect(() => verifyDrawing("With 1000 XLM, pay 500 to Mia and 200 to Juan.", switched)).toThrow(
      "wrong name",
    );
    expect(() =>
      verifyDrawing("With 1000 XLM, pay 500 USDC to Mia and 200 to Juan.", payouts),
    ).toThrow("different asset");
    const equal = parseOffline("Chia đều 900 XLM cho Lan, Phúc và Minh.");
    expect(() =>
      verifyDrawing("Chia đều 900 XLM cho Lan, Phúc và Minh.", {
        ...equal,
        steps: equal.steps.slice(0, 2),
      }),
    ).toThrow("named recipients");
    expect(() => parseOffline("Lend 50% of 1000 USDC and withdraw 200")).toThrow();
  });
  it("rejects fabricated names, amounts, missing or extra instructions, rates and payment mismatches", () => {
    const prompt = "From 780 XLM pay Ben 120 and Eve 300, keep the rest.";
    const plan = parseOffline(prompt);
    for (const changed of [
      changeStep(plan, 1, { target: "Mai" }),
      changeStep(plan, 1, { size: "120.1" }),
      changeStep(changeStep(plan, 1, { size: "300" }), 2, { size: "120" }),
      { ...plan, capital: "120" },
      { ...plan, steps: plan.steps.slice(0, 2) },
    ])
      expect(() => verifyDrawing(prompt, changed)).toThrow();
    expect(() => verifyDrawing(introduction, changeStep(initial, 2, { rate: "7" }))).toThrow();
    expect(() =>
      verifyDrawing("With 1000 USDC, lend 50% on Blend and hold the rest.", initial),
    ).toThrow();
  });

  it("binds the recurring purchase count and both branch sizes even when every number is present", () => {
    for (const text of [examples[2].text, examples[2].vi]) {
      const plan = parseOffline(text);
      const [buys, pool, reserve] = plan.steps;
      expect(verifyDrawing(text, plan)).toEqual(plan);
      expect(() =>
        verifyDrawing(text, {
          ...plan,
          steps: [{ ...buys, term: buys.rate, rate: buys.term }, pool, reserve],
        }),
      ).toThrow("number of purchases");
      expect(() =>
        verifyDrawing(text, {
          ...plan,
          steps: [{ ...buys, size: pool.size }, { ...pool, size: buys.size }, reserve],
        }),
      ).toThrow("wrong step");
      expect(() =>
        verifyDrawing(text, {
          ...plan,
          steps: [buys, { ...pool, size: "rest" }, { ...reserve, size: pool.size }],
        }),
      ).toThrow("wrong step");
    }
  });

  it("uses model percentages only on an explicit proposal and keeps the reserve reactive", () => {
    expect(wantsProposal(proposal)).toBe(true);
    expect(wantsProposal(introduction)).toBe(false);
    expect(() => parseOffline(proposal)).toThrow("AI proposal");
    const proposed = parseOffline(
      "With 1400 USDC, lend 45% on Blend, swap 30% to XLM and keep 25%.",
    );
    expect(() => verifyDrawing(proposal, proposed)).toThrow();
    const checked = verifyDrawing(customProposal, proposed);
    expect(checked.steps[2].size).toBe("rest");
    expect(compile(changeStep(checked, 1, { size: "40%" })).nodes[3].output).toBe(units("420"));
    for (const bad of [
      changeStep(proposed, 1, { rate: "5" }),
      changeStep(proposed, 1, { size: "42%" }),
      changeStep(proposed, 2, { target: "EURC" }),
      changeStep(proposed, 1, { term: "180" }),
    ])
      expect(() => verifyDrawing(customProposal, bad)).toThrow();
    expect(() =>
      verifyDrawing("With 1400 USDC, lend on Blend, swap to XLM and keep a reserve.", proposed),
    ).toThrow();
  });
});
