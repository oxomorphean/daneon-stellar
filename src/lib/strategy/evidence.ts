import { verifyBindings } from "./bindings";
import {
  actions,
  amount,
  checkPlan,
  guardPrompt,
  needsAsset,
  PlanError,
  type Action,
  type Plan,
} from "./schema";
import { units } from "../payments/amount";

export function fold(text: string) {
  return text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replaceAll("đ", "d");
}

export const words: Record<Action, RegExp> = {
  lend: /\b(lend|lending|supply|deposit|earn|put|invest|cho vay|gui|cung cap|cho vao|nap|dau tu)\b/,
  borrow: /\b(borrow|borrowing|loan|debt|vay)\b/,
  swap: /\b(swap|swapping|convert|exchange|trade|buy|doi|mua|hoan doi|chuyen doi)\b/,
  pay: /\b(pay|paying|distribute|transfer|send|give|split|divide|payout|payouts|gets?|receive|tra|chuyen|thanh toan|chia|gui cho|nhan)\b/,
  reserve:
    /\b(keep|hold|save|leave|reserve|retain|cash|liquid|set aside|remain|remaining|rest|leftover|balance|giu|du tru|de lai|con lai|du phong)\b/,
  pool: /\b(pool|liquidity|lp|thanh khoan)\b/,
  dca: /\b(dca|purchases|installments|tranches|buys|recurring|dinh ky|trung binh gia|dot mua|lan mua)\b/,
};

const captures = /(?<![\p{L}\d])\d+(?:\.\d+)?%?(?![\d.]\d)/gu;

export function checkMarketName(text: string) {
  if (/\b(kamino|jito|solana|orca|raydium|jupiter|aave|morpho|compound finance)\b/.test(fold(text)))
    throw new PlanError(
      "This market is unavailable. Use Stellar XLM/USDC or Blend Fixed v2.1. The diagram is unchanged.",
    );
}

export function normalizedRequest(raw: string) {
  const text = guardPrompt(raw)
    .replace(/\b(?:half|one half|1\/2)\b|một nửa/giu, "50%")
    .replace(/\b(?:a quarter|one quarter|1\/4)\b/gi, "25%")
    .replace(/(\d)(USDC|USDT|XLM|DUSD|EURC)\b/gi, "$1 $2");
  checkMarketName(text);
  if (
    /\b(mainnet|stake|staking|stop loss|leverage|short|futures|options|perps?|arbitrage|bridg(?:e|ing)|backtest|apy|compound|live rates?|real time|market price|slippage|fees?|phi giao dich|don bay|lai kep|dat lenh|gia hien tai|stoploss|automatic|automatically|withdraw(?:al|ing)?|redeem|sell|rut tien|ban token)\b/.test(
      fold(text),
    )
  )
    throw new PlanError(
      "This board supports scenario lending, borrowing, swaps, pools, recurring buys, payments and reserves. Use your own APR or rate.",
    );
  return text;
}

export function hasLiteral(text: string, literal: string) {
  // All callers use a previously validated short name, symbol or protocol.
  return new RegExp(
    "(?<![\\p{L}\\d])" + literal.replaceAll(".", "\\.") + "(?![\\p{L}\\d])",
    "iu",
  ).test(text);
}

function key(raw: string) {
  return raw.endsWith("%") ? amount(raw.slice(0, -1), true) + "%" : amount(raw, true);
}

export function numbers(text: string) {
  return [...text.matchAll(captures)].map((m) => key(m[0]));
}

export const mismatch =
  "I couldn’t match every amount to your request. Include a starting balance and one amount per step.";

/** Only a request for an illustrative split with no sizing instructions may propose shares. */
export function wantsProposal(raw: string) {
  const text = normalizedRequest(raw);
  const prompt = fold(text);
  return (
    numbers(text).length === 1 &&
    /\b(suggest|propose|design|draft|create a strategy|make a plan|goi y|de xuat|thiet ke|tao (?:mot )?chien luoc|tu phan bo|lap ke hoach)\b/.test(
      prompt,
    ) &&
    !/\b(equally|evenly|equal|chia deu|all|entire|toan bo|tat ca|het|pay|tra|transfer|send|borrow|vay tien|chuyen cho)\b/.test(
      prompt,
    )
  );
}

export function proposalActions(prompt: string) {
  const key = fold(prompt)
    .replace(/\bcung cap thanh khoan\b/g, "pool")
    .replace(/\bcho vay\b/g, "lend");
  const kinds: Action[] = [];
  if (words.lend.test(key) || /\bblend\b/.test(key)) kinds.push("lend");
  if (words.pool.test(key)) kinds.push("pool");
  if (words.dca.test(key)) kinds.push("dca");
  if (
    /\b(swap|swapping|convert|exchange|doi|hoan doi)\b/.test(key) ||
    (!kinds.includes("dca") && /\b(buy|mua)\b/.test(key))
  )
    kinds.push("swap");
  if (!kinds.length) kinds.push("lend");
  if (words.reserve.test(key) || kinds.length < 2) kinds.push("reserve");
  return kinds;
}

function verifyProposal(plan: Plan, prompt: string) {
  const allowed = proposalActions(prompt);
  if (
    plan.steps.some((s) => !allowed.includes(s.kind)) ||
    allowed.some((kind) => !plan.steps.some((s) => s.kind === kind))
  )
    throw new PlanError("The proposed split must use only the activities named in your request.");
  if (
    plan.steps.length < 2 ||
    plan.steps.some(
      (s) =>
        s.parent ||
        s.rate ||
        s.term ||
        s.kind === "pay" ||
        s.kind === "borrow" ||
        (s.size !== "rest" && !s.size.endsWith("%")) ||
        (s.size === "rest" && s.kind !== "reserve"),
    )
  )
    throw new PlanError(
      "A proposed split must use percentages without assumed rates, terms, payments or loans.",
    );
  const total = plan.steps.reduce(
    (sum, s) => sum + (s.size === "rest" ? 0n : units(s.size.slice(0, -1))),
    0n,
  );
  if (plan.steps.some((s) => s.size === "rest") ? total >= units("100") : total !== units("100"))
    throw new PlanError("The suggested shares must allocate exactly the starting balance.");
  if (/\b(no|not|avoid|never|without|khong|tranh|dung vay)\b/.test(prompt))
    throw new PlanError("Name only the activities to include in your proposed split.");
}

/** Check every numeric literal. This gate is independent of the model and is also run by the browser. */
export function verifyDrawing(raw: string, candidate: unknown): Plan {
  const text = normalizedRequest(raw);
  const plan = checkPlan(candidate);
  const normalized = fold(text);
  const proposal = wantsProposal(text);
  if (proposal) verifyProposal(plan, normalized);
  const values = numbers(text);
  function take(raw: string) {
    const index = values.indexOf(key(raw));
    if (index < 0) throw new PlanError(mismatch);
    values.splice(index, 1);
  }
  if (!hasLiteral(text, plan.asset))
    throw new PlanError("Name the starting asset in your request.");
  const amounts = [...text.matchAll(/(\d+(?:\.\d+)?)\s+([A-Za-z][A-Za-z0-9]{0,11})\b/g)];
  if (!amounts.some(([, n, a]) => a.toUpperCase() === plan.asset && key(n) === plan.capital)) {
    throw new PlanError("Put the starting amount next to its asset, for example 1,000 USDC.");
  }
  take(plan.capital);
  const kinds = new Set(plan.steps.map((s) => s.kind));
  const actionText = normalized
    .replace(/\bcho vay\b/g, "lend")
    .replace(/\b(?:gui cho|chuyen cho)\b/g, "pay");
  for (const kind of actions) {
    if (proposal) continue;
    if (
      kinds.has(kind) &&
      !words[kind].test(actionText) &&
      !(kind === "lend" && /\bblend\b/.test(normalized))
    )
      throw new PlanError(
        "The diagram contained a step you did not ask for. Try one short sentence per action.",
      );
  }
  const explicit: Partial<Record<Action, RegExp>> = {
    swap: /\b(swap|convert|exchange|hoan doi|doi sang)\b/,
    lend: /\b(lend|supply|deposit|cho vay)\b/,
    pool: /\b(pool|lp|liquidity|thanh khoan)\b/,
    pay: /\b(pay|send|tra|thanh toan)\b/,
    borrow: /\b(borrow|vay)\b/,
    dca: /\b(dca|recurring|dinh ky)\b/,
    reserve: /\b(keep|hold|reserve|set aside|giu|du tru)\b/,
  };
  for (const kind of actions) {
    if (explicit[kind]?.test(actionText) && !kinds.has(kind))
      throw new PlanError("A requested step is missing. Say which asset funds each branch.");
  }
  for (const step of plan.steps) {
    const { kind, target, size, parent, rate, term } = step;
    if (target && !hasLiteral(text, target) && !(proposal && kind === "lend" && target === "Blend"))
      throw new PlanError(
        "I couldn’t verify a recipient, asset or protocol. Spell out the name in your request.",
      );
    if (proposal) continue;
    if (
      kind === "pay" &&
      (target.toUpperCase() === plan.asset ||
        /^(?:wallet|blend|reserve|rest|the|you|me)$/i.test(target))
    )
      throw new PlanError("Give each recipient a name.");
    const alone = plan.steps.filter((s) => s.parent === parent).length === 1;
    if (size === "equal") {
      if (!/\b(equally|evenly|equal|chia deu|deu cho|bang nhau)\b/.test(normalized))
        throw new PlanError("Specify equal shares or an amount for each branch.");
    } else if (size === "rest") {
      if (
        !alone &&
        !/\b(rest|remaining|remainder|leftover|balance|con lai|phan du)\b/.test(normalized)
      )
        throw new PlanError("Say which branch should take the remainder.");
    } else if (size === "100%" && alone && !values.includes(size)) {
      // A single full operation may take the entire named balance or previous swap output.
    } else if (size === plan.capital && !parent && alone && !values.includes(size)) {
      step.size = "100%";
    } else {
      take(size);
    }
    if (rate) take(needsAsset(kind) ? rate : rate + "%");
    if (term) take(term);
  }
  if (values.length) throw new PlanError(mismatch);
  verifyBindings(text, normalized, plan);
  // A proposed cash buffer absorbs rounding and changes to the suggested shares.
  // Never rewrite percentages supplied explicitly by the user.
  if (proposal) {
    const reserve = plan.steps.find((s) => s.kind === "reserve");
    if (reserve) reserve.size = "rest";
  }
  return plan;
}
