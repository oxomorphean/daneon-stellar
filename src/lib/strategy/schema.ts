import { z } from "zod";
import { decimal, units } from "../payments/amount";

export const MAX_STEPS = 12;
export const MAX_TEXT = 750;
export const actions = ["lend", "borrow", "swap", "pool", "dca", "pay", "reserve"] as const;
export const panels = ["allocation", "interest", "exchange", "liquidity", "schedule", "payouts"] as const;
export type Action = typeof actions[number];
export type Panel = typeof panels[number];
export const panelFor: Record<Action, Panel> = {
  lend: "interest", borrow: "interest", swap: "exchange", pool: "liquidity",
  dca: "schedule", pay: "payouts", reserve: "allocation",
};

export class PlanError extends Error {}

export function amount(value: string, zero = false): string {
  try { return decimal(units(value, zero)); }
  catch { throw new PlanError("Use positive amounts with up to seven decimals and a dot for the decimal point."); }
}

const symbol = /^y?[A-Z][A-Z0-9]{0,11}$/;
const label = /^[\p{L}][\p{L}\p{M}0-9]*(?:[ '\u2019.-][\p{L}\p{M}0-9]+){0,3}$/u;
const field = z.string().max(28);
export const stepSchema = z.strictObject({
  parent: z.int().min(0).max(MAX_STEPS - 1),
  kind: z.enum(actions),
  size: field,
  target: field,
  rate: field,
  term: field,
});
export type Step = z.infer<typeof stepSchema>;
export const planSchema = z.strictObject({
  capital: field,
  asset: field.regex(symbol),
  steps: z.array(stepSchema).min(1).max(MAX_STEPS),
  widgets: z.array(z.enum(panels)).max(panels.length),
});
export type Plan = z.infer<typeof planSchema>;
export const questionContext=z.strictObject({
  steps:z.array(z.enum(actions)).min(1).max(MAX_STEPS),
  selected:z.int().min(0).max(MAX_STEPS).nullable(),
}).refine(c=>c.selected===null || c.selected<=c.steps.length);
export type QuestionContext=z.infer<typeof questionContext>;
export const topics=["flow","reserve","lend","borrow","swap","pool","dca","pay","risk","fees","help","unavailable"] as const;
export const topicResult=z.strictObject({topic:z.enum(topics)});
export const requestSchema = z.union([z.strictObject({
  text: z.string().trim().min(1).max(MAX_TEXT),
  provider: z.enum(["device","remote","deepseek"]),
  market: z.literal(true).optional(),
}),z.strictObject({
  text:z.string().trim().min(1).max(MAX_TEXT),
  provider:z.literal("deepseek"),
  context:questionContext,
})]);

export function guardPrompt(raw: string) {
  const text = raw.normalize("NFC").trim();
  if (!text || text.length > MAX_TEXT) throw new PlanError("Describe a strategy in up to 750 characters.");
  if (/https?:|www\.|@|[a-zA-Z0-9_-]{24,}|\p{Cf}|[^\S \n\t\r]/u.test(text) ||
      /\b(secret|seed|mnemonic|passphrase|private key|api key|access token|xdr|sign|submit|execute|mainnet|bí mật|mật khẩu|khóa riêng)\b/iu.test(text)) {
    throw new PlanError("This is a planning tool. Leave out addresses, secrets, links and transaction instructions.");
  }
  // Accept English thousands separators, but never guess a decimal separator.
  const clean = text.replace(/\b[1-9]\d{0,2}(?:,\d{3})+(?=\.|\D|$)/g, n => n.replaceAll(",", ""));
  if (/\d,\d|[-−]\s*\d|(?:^|\s)\.\d|\d\.\d+\.\d|\.\d{8}|\d[eE][+-]?\d/.test(clean))
    throw new PlanError("Use positive decimals such as 250.50, with up to seven places.");
  return clean.replace(/(\d)\s+%/g, "$1%").replace(/\s+/g, " ");
}

export function fraction(size: string) {
  return size.endsWith("%") ? size.slice(0, -1) : undefined;
}

export function canFund(from: Action | undefined, to: Action) {
  return to === "borrow" ? from === "lend" : from === undefined || from === "swap" || from === "borrow";
}

export function needsAsset(kind: Action) {
  return kind === "swap" || kind === "pool" || kind === "dca";
}

export function checkStep(input: Step, source: string): Step {
  const { kind, target, term, rate } = input;
  let { size } = input;
  if (size !== "rest" && size !== "equal") {
    const percent = fraction(size);
    if (percent !== undefined) {
      if (units(amount(percent)) > units("100")) throw new PlanError("A branch can use at most 100% of its source.");
      size = amount(percent) + "%";
    } else {
      size = amount(size);
    }
  }
  if (needsAsset(kind)) {
    if (!symbol.test(target) || target === source)
      throw new PlanError("Name a different asset for the second side of the exchange.");
  } else if (kind === "pay") {
    if (target.length > 22 || !label.test(target)) throw new PlanError("Use a short recipient name for each payment.");
  } else if (kind === "lend" || kind === "borrow") {
    if (target && target !== "Blend") throw new PlanError("Only Blend or an unnamed lending scenario is supported.");
  } else if (target) throw new PlanError("A reserve keeps the original asset.");
  const interest = kind === "lend" || kind === "borrow";
  if (rate && !interest && !needsAsset(kind)) throw new PlanError("This step does not use a rate.");
  if (term && !interest && kind !== "dca")
    throw new PlanError("Only lending, borrowing and recurring buys use a term. Leave it empty on other steps.");
  if (term && (!/^[1-9]\d{0,3}$/.test(term) || Number(term) > (interest ? 3650 : 365))) {
    throw new PlanError("Use 1–3,650 days for interest or 1–365 purchases for recurring buys.");
  }
  const checkedRate = rate ? amount(rate, interest) : "";
  if (interest && rate && units(checkedRate, true) > units("1000")) throw new PlanError("Use a scenario APR from 0 to 1,000%.");
  return { ...input, size, rate: checkedRate };
}

export function availablePanels(steps: Step[]): Panel[] {
  const types = new Set<Panel>(steps.map(step => panelFor[step.kind]));
  types.add("allocation");
  return [...types];
}

/** Node 0 is the wallet. Step n can only depend on an earlier node. */
export function checkPlan(value: unknown): Plan {
  const result = planSchema.safeParse(value);
  if (!result.success) throw new PlanError("Use a starting amount, an asset and 1–12 supported steps.");
  const { capital, asset, steps, widgets } = result.data;
  const outputs = [asset];
  const residual = new Map<number, string>();
  const seen = new Set<string>();
  const checked: Step[] = [];
  for (const step of steps) {
    const { parent, kind, size } = step;
    if (parent > checked.length || !canFund(checked[parent - 1]?.kind, kind))
      throw new PlanError("Each branch needs a valid earlier source. Borrowing needs a lending step.");
    const input = outputs[parent];
    const item = checkStep(step, input);
    const id = [parent, kind, item.target.toLowerCase()].join("/");
    if (seen.has(id)) throw new PlanError("Combine repeated branches to the same destination.");
    seen.add(id);
    if (size === "rest" || size === "equal") {
      if (residual.has(parent) && !(residual.get(parent) === "equal" && size === "equal"))
        throw new PlanError("Only one remainder can be used from each source.");
      residual.set(parent, size);
    }
    outputs.push(needsAsset(kind) ? item.target : input);
    checked.push(item);
  }
  const compatible = availablePanels(checked);
  if (new Set(widgets).size !== widgets.length || widgets.some(w => !compatible.includes(w)))
    throw new PlanError("The requested controls do not match these steps.");
  return { capital: amount(capital), asset, steps: checked, widgets: widgets.length ? widgets : compatible };
}
