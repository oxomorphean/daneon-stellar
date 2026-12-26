import { compile, isInterest, money, titleFor, type Drawing } from "./compiler";
import { verifyCurrency } from "./bindings";
import { units } from "../payments/amount";
import { fold, hasLiteral, normalizedRequest, numbers, words } from "./evidence";
import { availablePanels, checkPlan, needsAsset, PlanError, type Plan, type Step, type Panel } from "./schema";

/** Only preserve widget requests which still have matching data after an edit. */
function rebuild(plan: Plan, steps: Step[], requested: Panel[] = []) {
  if (!steps.length) throw new PlanError("Keep at least one branch or draw a new strategy.");
  const supported = availablePanels(steps);
  const widgets = [...new Set([...requested, ...plan.widgets, ...supported])].filter(w => supported.includes(w));
  return checkPlan({ ...plan, steps, widgets });
}

export function updateStep(plan: Plan, id: number, changes: Partial<Omit<Step,"parent"|"kind">>) {
  if (!plan.steps[id - 1]) throw new PlanError("Choose an existing step.");
  const steps = plan.steps.map((step, i) => i + 1 === id ? { ...step, ...changes } : step);
  return checkPlan({ ...plan, steps });
}

export function removeStep(plan: Plan, id: number) {
  if (!plan.steps[id - 1]) throw new PlanError("Choose an existing step.");
  const indices = new Map([[0,0]]);
  const steps: Step[] = [];
  for (const [i, step] of plan.steps.entries()) {
    const parent = indices.get(step.parent);
    if (i + 1 === id || parent === undefined) continue;
    steps.push({ ...step, parent });
    indices.set(i + 1, steps.length);
  }
  return rebuild(plan, steps);
}

export function extend(plan: Plan, parent: number, generated: Plan, drawing = compile(plan)) {
  const start = drawing.nodes[parent];
  if (!start || start.issue || start.asset !== generated.asset || start.output !== units(generated.capital)) {
    throw new PlanError("The branch must use the selected source and its current balance.");
  }
  const extra = generated.steps.map(step => ({ ...step, parent: step.parent ? plan.steps.length + step.parent : parent }));
  return rebuild(plan, [...plan.steps, ...extra], generated.widgets);
}

const labelMatchers: Record<Panel,RegExp> = {
  allocation:/\b(breakdown|allocation|shares|split|phan bo|ty trong)\b/,
  payouts:/\b(payments|payees|payouts|recipients|nguoi nhan|chi tra)\b/,
  interest:/\b(interest|apr|earnings|yield|projection|lai|lai suat|thu nhap)\b/,
  exchange:/\b(rate|swap|exchange|ty gia|ti gia)\b/,
  liquidity:/\b(pool|liquidity|impermanent loss|thanh khoan)\b/,
  schedule:/\b(dca|buys|schedule|lich mua|lich)\b/,
};
function focus(plan: Plan, prompt: string) {
  const panel = availablePanels(plan.steps).find(p => labelMatchers[p].test(prompt));
  if (!panel) throw new PlanError("Choose a view that matches this diagram.");
  return { ...plan, widgets:[panel,...plan.widgets.filter(p => p !== panel)] };
}

function matchingStep(plan: Plan, prompt: string) {
  // In an edit, “đổi … thành …” changes a field rather than naming a swap.
  const name = fold(prompt).replace(/^(?:thay )?doi\s+/, "").replace(/\bcho vay\b/g,"lend");
  const all = plan.steps.map((step,i) => ({ step, id:i+1 }));
  const kind = (["borrow","pool","dca","lend","swap","reserve","pay"] as const)
    .find(action => words[action].test(name));
  const matchingNames = all.filter(({step}) => step.target && hasLiteral(prompt, step.target));
  let candidates = matchingNames.length ? matchingNames : all;
  if (kind) candidates = candidates.filter(s => s.step.kind === kind);
  else if (/\b(apr|days?|ngay|lai suat)\b/.test(name)) candidates = candidates.filter(s => isInterest(s.step.kind));
  else if (/\b(rate|ty gia|ti gia)\b/.test(name)) candidates = candidates.filter(s => needsAsset(s.step.kind));
  if (candidates.length !== 1 || (kind === "pay" && !matchingNames.length) ||
      (!kind && !matchingNames.length && !/\b(apr|days?|ngay|lai suat|rate|ty gia|ti gia)\b/.test(name))) {
    throw new PlanError("Name a single step, asset or recipient to change.");
  }
  return candidates[0];
}

function answer({nodes,issues}: Drawing, prompt: string) {
  if (/\b(why|blocked|missing|tai sao|vi sao|thieu)\b/.test(prompt)) {
    return issues.length ? issues[0].title + " · " + issues[0].issue + ". Select the card to edit it." :
      "All branches fit the amounts in this scenario. Wallet balances and trade execution are unchecked.";
  }
  if (/\b(earn|earnings|interest|apr|lai|loi nhuan)\b/.test(prompt.replace(/\b(con|giu|de) lai\b/g, ""))) {
    const list = nodes.filter(n => n.step && isInterest(n.step.kind));
    if (!list.length) return "There is no interest-bearing step in this strategy.";
    return list.map(n => n.title + " · " + (n.issue ?? (n.interest === undefined ? "Enter an APR and term" :
      money(n.interest,n.asset) + (n.step?.kind === "borrow" ? " in costs" : " in gross interest")))).join(". ") + ".";
  }
  if (/\b(remaining|remain|left|reserve|free|liquid|con lai|con (?:du )?bao nhieu|du tru|giu lai)\b/.test(prompt)) {
    const free = nodes.flatMap(n => n.free ? [money(n.free,n.asset) + " unallocated"] :
      n.step?.kind === "reserve" && n.output !== undefined ? [money(n.output,n.asset) + " reserved"] : []);
    if (issues.length) return (free.length ? free.join(" · ") + ". " : "") +
      "Some amounts are unresolved. " + issues[0].title + " · " + issues[0].issue + ".";
    return free.length ? free.join(" · ") + "." : "This diagram leaves no unallocated funds or reserves.";
  }
  throw new PlanError("Try “How much is left?”, “What is the interest?” or describe the change you want.");
}

export type Decision =
  | { type:"answer"; text:string }
  | { type:"edit"; plan:Plan; detail:string }
  | { type:"generate"; text:string; parent?:number };

export function interpret(raw: string, plan: Plan, drawing = compile(plan), selected:number|null=null): Decision {
  const text = normalizedRequest(raw);
  const key = fold(text);
  const resize=key.match(/^(?:change|set|adjust|doi|dat|sua|dieu chinh|tang|giam) (?:ty le )?(?:(?:step|buoc|nhanh) (\d+|nay)|this (?:step|branch)) (?:to|thanh|len|xuong|con) (\d+(?:\.\d+)?)%[.!?]?$/);
  if (resize) {
    const id=resize[1] && resize[1]!=="nay" ? Number(resize[1]) : selected;
    if (!id || !plan.steps[id-1]) throw new PlanError("Choose an existing step.");
    return {type:"edit",plan:updateStep(plan,id,{size:resize[2]+"%"}),detail:titleFor(plan.steps[id-1])+" updated"};
  }
  if (/^(show|display|open|hien thi|xem|cho xem)\b/.test(key) && !numbers(text).length) {
    return { type:"edit", plan:focus(plan,key), detail:"View updated" };
  }
  if (/^(why|how much|what is|what are|what's|what would i earn|tai sao|vi sao|(?:(?:toi|minh) )?(?:con (?:lai |du )?|lai )bao nhieu)\b/.test(key)
    && !numbers(text).length) return { type:"answer", text:answer(drawing,key) };
  if (/^(remove|delete|drop|bo|xoa|loai bo)\b/.test(key)) {
    if (numbers(text).length) throw new PlanError("Remove one branch by name, without an amount.");
    const { step, id } = matchingStep(plan,text);
    const next = removeStep(plan,id);
    const removed = plan.steps.length - next.steps.length;
    return { type:"edit", plan:next, detail:"Removed " + titleFor(step) + (removed > 1 ? " and its dependent steps" : "") };
  }
  if (/^(change|adjust|make(?! a plan)|raise|lower|reduce|increase|decrease|set|update|what if|instead|thay doi|doi (?:muc|ty le|ty gia|ti gia|lai suat|[^\d]+? thanh)|sua|dieu chinh|tang|giam|neu|dat)\b/.test(key)) {
    const values = numbers(text);
    if (values.length !== 1 || /\b(by|plus|minus|them|bot)\b/.test(key)) {
      throw new PlanError("Give one new value per change, for example “Set lending to 40%”.");
    }
    const size = values[0];
    const symbol = text.match(/\d(?:%?)\s+([a-z]+)\b/i)?.[1];
    if (/\b(starting|budget|capital|balance|wallet|von|so du|ngan sach)\b/.test(key)) {
      verifyCurrency(symbol,plan.asset);
      if (size.endsWith("%")) throw new PlanError("Use an amount for the starting balance.");
      return { type:"edit", plan:checkPlan({ ...plan, capital:size }), detail:"Starting balance updated" };
    }
    const { step, id } = matchingStep(plan,text);
    const changes: Partial<Step> = {};
    if (/\b(apr|lai suat)\b/.test(key)) {
      if (!isInterest(step.kind)) throw new PlanError("Choose a lending or borrowing step for an APR.");
      changes.rate = size.replace("%","");
    } else if (/\b(rate|ty gia|ti gia)\b/.test(key)) {
      if (!needsAsset(step.kind)) throw new PlanError("Choose an exchange, pool or recurring buy for this rate.");
      changes.rate = size;
    }
    else if (/\b(days?|ngay|purchases|buys|so lan|so dot)\b|\d\s*(lan|dot)\b/.test(key)) changes.term = size;
    else {
      verifyCurrency(symbol,drawing.nodes[id].source);
      changes.size = size;
    }
    return { type:"edit", plan:updateStep(plan,id,changes), detail:titleFor(step) + " updated" };
  }
  const add = key.match(/^(?:add|also|include|append|them|bo sung)(?: (?:a branch to|a branch|a step to|nhanh|buoc))?\s+/);
  if (add) {
    let request = text.slice(add[0].length);
    const from = fold(request).match(/\s+(?:from step|tu buoc)\s+(\d+)[.!]?$/);
    const parent = from ? Number(from[1]) : 0;
    if (from) request = request.slice(0, from.index);
    const source = drawing.nodes[parent];
    if (!source?.output || source.issue || (source.step && !["swap","borrow"].includes(source.step.kind))) {
      throw new PlanError("Use the starting balance or an available swap or loan output.");
    }
    return { type:"generate", text:"With " + money(source.output,source.asset) + ", " + request, parent };
  }
  return { type:"generate", text };
}
