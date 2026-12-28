import { describe, expect, it } from "vitest";
import { decimal, formatted, MAX_AMOUNT, units } from "../src/lib/payments/amount";
import { alternative, checkPayments, MAX_FEE } from "../src/lib/payments/check";
import { STARTING_PLAN as initial } from "../src/lib/payments/plan";
import { SAMPLE } from "./fixtures";

const corrected = { ...initial, binh: units("250") };

describe("decimal invariants", () => {
  it.each([
    "-1",
    "0",
    "0001",
    "1.23456789",
    "1e3",
    "1,000",
    " 1",
    "+3",
    "1.",
    ".12",
    "1\n",
    "922337203685.4775808",
  ])("rejects %j without rounding", (value) => expect(() => units(value)).toThrow());
  it("preserves the entire int64 range", () => {
    expect(units("922337203685.4775807")).toBe(MAX_AMOUNT);
    expect(formatted(MAX_AMOUNT)).toBe("922,337,203,685.4775807");
    expect(decimal(units("0.0000001"))).toBe("0.0000001");
    expect(units("0", true)).toBe(0n);
    for (let n = 1n; n < MAX_AMOUNT; n *= 7n) {
      expect(units(decimal(n))).toBe(n);
    }
  });
});

describe("two payments, one reserve", () => {
  it("explains which branch makes the entire plan impossible", () => {
    const result = checkPayments(initial, SAMPLE);
    expect(result).toMatchObject({
      ready: false,
      left: units("200"),
      total: units("800"),
      shortfall: 0n,
      blocked: ["binh"],
      branches: { an: { reason: "ok" }, binh: { label: "50 over limit", available: units("250") } },
    });
    expect(alternative(initial, SAMPLE, result)).toEqual({ key: "binh", next: corrected });
    expect(initial.binh).toBe(units("300"));
    expect(checkPayments(corrected, SAMPLE)).toMatchObject({
      ready: true,
      total: units("750"),
      left: units("250"),
    });
  });

  it("handles a single-stroop boundary and offer liabilities on both ends", () => {
    const state = structuredClone(SAMPLE);
    expect(checkPayments({ ...corrected, binh: corrected.binh + 1n }, state).ready).toBe(false);
    state.binh!.line!.buying = 1n;
    expect(checkPayments(corrected, state).branches.binh.available).toBe(units("249.9999999"));
    state.binh!.line!.buying = 0n;
    state.binh!.line!.balance = units("10");
    expect(checkPayments(corrected, state).branches.binh.available).toBe(units("240"));
    state.source!.line!.selling = units("50.0000001");
    expect(checkPayments(corrected, state).shortfall).toBe(1n);
    state.source!.line!.selling = units("100");
    expect(alternative(initial, state, checkPayments(initial, state))).toBeNull();
  });

  it("does not offer a partial fix when both lines fail", () => {
    const state = structuredClone(SAMPLE);
    state.an!.line!.limit = units("300");
    const result = checkPayments(initial, state);
    expect(result.blocked).toEqual(["an", "binh"]);
    expect(alternative(initial, state, result)).toBeNull();
  });

  it("uses spendable XLM after reserve, liabilities and both fees", () => {
    const state = structuredClone(SAMPLE);
    const source = state.source!;
    source.nativeSelling = units("1");
    source.native = source.minimum + source.nativeSelling + MAX_FEE;
    expect(checkPayments(corrected, state).ready).toBe(true);
    source.native--;
    expect(checkPayments(corrected, state).ready).toBe(false);
  });

  it("rejects missing, unauthorized, unusable or inconsistent ledger data", () => {
    for (const key of ["source", "an", "binh"] as const) {
      const view = structuredClone(SAMPLE);
      view[key]!.line!.authorized = false;
      expect(checkPayments(corrected, view).ready).toBe(false);
      view[key]!.line = null;
      expect(checkPayments(corrected, view).ready).toBe(false);
      view[key] = null;
      expect(checkPayments(corrected, view).ready).toBe(false);
    }
    const view = structuredClone(SAMPLE);
    view.source!.canSignAlone = false;
    expect(checkPayments(corrected, view).ready).toBe(false);
    expect(checkPayments(corrected, { ...SAMPLE, issuerExists: false }).ready).toBe(false);
    expect(checkPayments(corrected, { ...SAMPLE, baseFee: 1001n }).ready).toBe(false);
    view.an!.line!.buying = -1n;
    expect(() => checkPayments(corrected, view)).toThrow();
    expect(() => checkPayments({ ...initial, binh: 0n }, SAMPLE)).toThrow();
  });
});
