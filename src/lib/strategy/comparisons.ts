import { compile, isInterest, money, type Drawing } from "./compiler";
import { updateStep } from "./edits";
import { fold, hasLiteral, normalizedRequest, numbers } from "./evidence";
import { amount, needsAsset, PlanError, type Plan } from "./schema";

export type Comparison = {
  step:number;
  axis:"apr"|"term"|"rate"|"count"|"share";
  label:string;
  values:string[];
};

/** Keep the comparison values out of the model's funding instructions. */
export function separateComparison(raw:string) {
  const text = normalizedRequest(raw);
  const match = fold(text).match(/(?:[.;,!?]\s*(?:(?:then|and|va|roi|sau do)\s+)?|\s+(?:and|va|roi|sau do)\s+)(?=(?:compare|so sanh)\b)/);
  if (match?.index === undefined) return { request:text };
  const end = match.index + (match[0].startsWith(".") ? 1 : 0);
  return { request:text.slice(0,end).trim(), comparison:text.slice(match.index + match[0].length) };
}

/** A follow-up can add a new, editable scenario table without sending the old diagram. */
export function requestedComparison(raw:string, plan:Plan): Comparison | undefined {
  const text = normalizedRequest(raw);
  const key = fold(text);
  if (!/^(?:(?:please|hay|cho toi|show|make|them|tao)\s+)*(?:a |an |bang )?(?:compare|comparison|so sanh|what if .+ or |test rates)\b/.test(key)) return;
  const items = numbers(text);
  if (items.length < 2 || items.length > 6)
    throw new PlanError("List two to six values to compare, such as “Compare APRs of 3%, 5% and 8%”.");
  const axis = /\b(allocations?|shares?|ty le|ti le|phan bo)\b/.test(key) ? "share" :
    /\b(aprs?|interest|lai suat)\b/.test(key) ? "apr" :
    /\b(day|days|ngay)\b/.test(key) ? "term" :
    /\b(buys|purchases|tranches|dot|lan)\b/.test(key) ? "count" :
    /\b(rate|rates|ty gia|ti gia|gia doi)\b/.test(key) ? "rate" : undefined;
  if (!axis) throw new PlanError("Specify allocation, APR, days, exchange rates or number of buys.");
  const candidates = plan.steps.map((step,i) => ({ step, id:i+1 })).filter(({step}) =>
    axis === "share" || (axis === "count" ? step.kind === "dca" : axis === "rate" ? needsAsset(step.kind) : isInterest(step.kind)));
  const activity = key.replace(/\bcho vay\b/g,"lend");
  const requested = Object.entries({
    borrow:/\b(borrow|borrowing|loan|vay)\b/,
    lend:/\b(lend|lending|deposit|gui)\b/,
    swap:/\b(swap|exchange|doi)\b/,
    pool:/\b(pool|liquidity|thanh khoan)\b/,
    dca:/\bdca\b/,
    reserve:/\b(reserve|giu lai|du tru)\b/,
  }).filter(([,pattern]) => pattern.test(activity)).map(([kind])=>kind);
  const named = plan.steps.filter(step => step.target && hasLiteral(text,step.target));
  // An explicit but absent activity must never resolve to a different, unique candidate.
  const hits = candidates.filter(({step}) =>
    (!requested.length || (requested.length === 1 && requested[0] === step.kind)) &&
    (!named.length || named.includes(step)));
  if (hits.length !== 1) throw new PlanError("Choose one matching step, for example “Compare lending APRs of 3%, 5% and 8%”.");
  if (axis === "share" && items.some(value => !value.endsWith("%")))
    throw new PlanError("Use percentages to compare allocations.");
  if (items.some(value => value.endsWith("%") && axis !== "apr" && axis !== "share"))
    throw new PlanError("Use percentages only for APR or allocation comparisons.");
  const values = items.map(value => amount(value.replace("%",""),axis === "apr"));
  if (new Set(values).size !== values.length) throw new PlanError("Use distinct values for the comparison.");
  const step = hits[0].id;
  const node = compile(plan).nodes[step];
  const label = axis === "share" ? "allocation" : axis === "apr" ? "APR" : axis === "rate" ? node.asset + " per " + node.source :
    axis === "count" ? "Number of buys" : "Days";
  const spec = { step, axis, label, values } satisfies Comparison;
  for (const value of values) applyScenario(plan,spec,value);
  return spec;
}

export function applyScenario(plan:Plan, spec:Comparison, value:string) {
  if (!spec.values.includes(value)) throw new PlanError("Select an existing scenario.");
  if (spec.axis === "share") return updateStep(plan,spec.step,{size:value + "%"});
  return updateStep(plan,spec.step,spec.axis === "rate" || spec.axis === "apr" ? {rate:value} : {term:value});
}

export function scenarioRows(drawing:Drawing, spec:Comparison) {
  return spec.values.map(value => {
    const plan = applyScenario(drawing.plan,spec,value);
    const { nodes } = compile(plan);
    const node = nodes[spec.step];
    const step = node.step!;
    const lines:string[] = [];
    if (spec.axis === "share") {
      const parent = nodes[node.parent];
      if (parent.issue) lines.push(parent.issue);
      else {
        lines.push(money(node.input,node.source) + " allocated");
        if (node.issue) lines.push(node.issue);
        else if (step.kind === "swap" || step.kind === "dca") lines.push(money(node.output,node.asset) + " received");
        if (node.interest !== undefined) lines.push(money(node.interest,node.source) +
          (step.kind === "borrow" ? " cost" : " gross interest"));
        const other = parent.children.map(id => nodes[id]).find(s => s.id !== node.id && s.step?.size === "rest");
        if (other) lines.push(other.title + " · " + money(other.input,other.source));
        else if (parent.free !== undefined) lines.push(money(parent.free,parent.asset) + " unallocated");
      }
    } else if (node.issue) lines.push(node.issue);
    else if (isInterest(step.kind)) {
      lines.push(node.interest === undefined ? (step.term ? "Enter an APR" : "Enter a duration") :
        money(node.interest,node.source) + (step.kind === "borrow" ? " cost" : " gross interest"));
    } else if (step.kind === "dca") {
      if (node.input && step.term) lines.push(money(node.input / BigInt(step.term),node.source) + " per buy before rounding");
      lines.push(money(node.output,node.asset) + " total");
    } else if (step.kind === "pool") {
      lines.push(money(node.output,node.asset) + " on the second side");
    } else {
      lines.push(money(node.output,node.asset) + " received");
      for (const id of node.children) {
        const child = nodes[id];
        lines.push(child.title + " · " + (child.issue ?? money(child.input,child.source)));
      }
    }
    const current = drawing.nodes[spec.step].step!;
    const applied = spec.axis === "share" ? current.size === value + "%" :
      (spec.axis === "apr" || spec.axis === "rate" ? current.rate : current.term) === value;
    return { value, lines, applied, plan, fundingIssue:nodes[0].issue };
  });
}

export function comparisonHint(plan:Plan,locale:"vi"|"en"="en") {
  if (plan.steps.some(s => s.kind === "lend")) return locale==="vi" ? "So sánh lãi suất gửi 3%, 5% và 8%" : "Compare lending APRs of 3%, 5% and 8%";
  if (plan.steps.some(s => s.kind === "borrow")) return locale==="vi" ? "So sánh lãi suất vay 5%, 7% và 9%" : "Compare borrowing APRs of 5%, 7% and 9%";
  if (plan.steps.some(s => s.kind === "dca")) return locale==="vi" ? "So sánh 3, 6 và 12 lần mua" : "Compare 3, 6 and 12 buys";
  if (plan.steps.some(s => s.kind === "swap")) return locale==="vi" ? "So sánh tỷ giá đổi 3, 4 và 5" : "Compare swap rates of 3, 4 and 5";
}
