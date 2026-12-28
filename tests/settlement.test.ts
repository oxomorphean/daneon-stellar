import { describe, expect, it } from "vitest";
import { newBook } from "../src/lib/demo/ledger";
import { units } from "../src/lib/payments/amount";
import { projectBalances, signingGroups } from "../src/lib/settlement/groups";
import { afterFailure, SettlementError } from "../src/lib/settlement/testnet";
import { compile } from "../src/lib/strategy/compiler";
import { checkPlan, type Step } from "../src/lib/strategy/schema";

const step = (
  parent: number,
  kind: Step["kind"],
  size: string,
  target = "",
  rate = "",
  term = "",
): Step => ({ parent, kind, size, target, rate, term });

const draw = (...steps: Step[]) =>
  compile(checkPlan({ capital: "1000", asset: "USDC", steps, widgets: [] }));

describe("signing groups", () => {
  it("puts payments and conversions behind one signature and leaves reserves alone", () => {
    const drawing = draw(
      step(0, "pay", "300", "An"),
      step(0, "pay", "250", "Bình"),
      step(0, "swap", "25%", "XLM", "4"),
      step(0, "reserve", "rest"),
      step(3, "pay", "50%", "Mai"),
    );
    expect(signingGroups(drawing)).toEqual({
      groups: [{ id: 1, kind: "payments", steps: [1, 2, 3, 5] }],
      kept: [4],
      unsupported: [],
    });
  });
  it("gives Blend its own signature, then spends the loan in a later transaction", () => {
    const drawing = draw(
      step(0, "lend", "60%", "Blend", "5", "90"),
      step(0, "pay", "100", "An"),
      step(1, "borrow", "25%", "", "8", "90"),
      step(3, "swap", "100%", "XLM", "4"),
    );
    expect(signingGroups(drawing).groups).toEqual([
      { id: 1, kind: "payments", steps: [2] },
      { id: 2, kind: "blend", steps: [1, 3] },
      { id: 3, kind: "payments", steps: [4] },
    ]);
  });
  it("deposits converted funds after the conversion settles", () => {
    const drawing = draw(
      step(0, "swap", "50%", "XLM", "4"),
      step(1, "lend", "100%", "Blend", "1", "30"),
    );
    expect(signingGroups(drawing).groups.map((g) => g.kind)).toEqual(["payments", "blend"]);
  });
  it("never groups recurring buys, unnamed lenders, unknown assets or their descendants", () => {
    const drawing = draw(
      step(0, "dca", "10%", "XLM", "4", "3"),
      step(0, "lend", "10%"),
      step(0, "swap", "10%", "BTC", "1"),
      step(3, "pay", "1", "An"),
    );
    expect(signingGroups(drawing)).toEqual({ groups: [], kept: [], unsupported: [1, 2, 3, 4] });
  });
});

describe("projected balances", () => {
  it("shows exact changes for the remaining steps only", () => {
    const drawing = draw(
      step(0, "pay", "300", "An"),
      step(0, "swap", "250", "XLM", "4"),
      step(0, "reserve", "rest"),
    );
    const { inventory } = newBook();
    expect(projectBalances(inventory, drawing)).toEqual([
      { account: "wallet", asset: "USDC", before: units("1000"), after: units("450") },
      { account: "wallet", asset: "XLM", before: 0n, after: units("1000") },
    ]);
    expect(projectBalances(inventory, drawing, 1)[0].after).toBe(units("750"));
    expect(projectBalances(inventory, drawing, 3)).toEqual([]);
  });
});

describe("a lost result", () => {
  it("never offers another signature while the first one may still settle", () => {
    expect(afterFailure(new Error("timeout"), "ab")).toEqual({ status: "unknown", hash: "ab" });
    expect(afterFailure(new SettlementError("network"), "ab").status).toBe("unknown");
    expect(afterFailure(new SettlementError("failed"), "ab").status).toBe("failed");
    expect(afterFailure(new SettlementError("expired"), "ab").status).toBe("failed");
    expect(afterFailure(new SettlementError("rejected"))).toEqual({
      status: "failed",
      fault: "rejected",
    });
  });
});
