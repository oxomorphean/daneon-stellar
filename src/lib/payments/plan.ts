import { decimal, MAX_AMOUNT, units } from "./amount";

export const PAYEES = ["an", "binh"] as const;
export type Payee = typeof PAYEES[number];
export const NAMES: Record<Payee, string> = { an: "An", binh: "Bình" };
export const FIELDS = [...PAYEES, "reserve"] as const;
export type Field = typeof FIELDS[number];
export type Plan = Readonly<Record<Field, bigint>>;
export type PlanText = Record<Field, string>;

export function checkPlan(plan: Plan) {
  for (const field of FIELDS) {
    const n = plan[field];
    if (typeof n !== "bigint" || n > MAX_AMOUNT || n < (field === "reserve" ? 0n : 1n)) {
      throw new Error("Invalid payout or reserve.");
    }
  }
}

export function readPlan(p: PlanText): Plan {
  return { an: units(p.an), binh: units(p.binh), reserve: units(p.reserve, true) };
}

export function writePlan(p: Plan): PlanText {
  checkPlan(p);
  return { an: decimal(p.an), binh: decimal(p.binh), reserve: decimal(p.reserve) };
}

export function samePlan(a: Plan, b: Plan) {
  return FIELDS.every(k => a[k] === b[k]);
}

export function describe(p: Plan) {
  const text = writePlan(p);
  return "Pay An " + text.an + " DUSD and Bình " + text.binh + " DUSD. Keep at least " + text.reserve + " DUSD.";
}

export const STARTING_PLAN = readPlan({ an: "500", binh: "300", reserve: "200" });
