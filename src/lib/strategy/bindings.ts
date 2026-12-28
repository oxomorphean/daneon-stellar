import { amount, needsAsset, PlanError, type Action, type Plan, type Step } from "./schema";

const ticker = /^(?:XLM|USDC|USDT|DUSD|EURC|BTC|ETH|USD|EUR|SOL)$/i;

const directSize: Partial<Record<Action, RegExp>> = {
  lend: /\b(?:lend|supply|deposit|cho vay|gui(?: vao blend)?)\s+(\d+(?:\.\d+)?%?)/g,
  borrow: /\b(?:borrow|vay)\s+(\d+(?:\.\d+)?%?)/g,
  swap: /\b(?:swap|convert|exchange|doi)\s+(\d+(?:\.\d+)?%?)/g,
  // The amount can precede the action. Stop before the target symbol so it
  // cannot be mistaken for the currency funding the branch.
  dca: /\b(\d+(?:\.\d+)?%?)(?=\s+(?:to )?(?:buy|mua) [a-z][a-z0-9]{0,11} (?:dinh ky|in \d+ (?:purchases|buys|tranches|installments))\b)/g,
  pool: /\b(\d+(?:\.\d+)?%?)(?=\s+(?:in|into|vao) (?:(?:an?|the) )?(?:[a-z0-9/]{1,25} )?(?:liquidity pool|pool|thanh khoan)\b)/g,
  reserve: /\b(?:keep|reserve|hold|giu(?: lai)?)(?: at least| it nhat)?\s+(\d+(?:\.\d+)?%?)/g,
};

function quantity(raw: string) {
  const percentage = raw.endsWith("%");
  return amount(raw.replace("%", ""), true) + (percentage ? "%" : "");
}

export class FundingMismatch extends PlanError {}

export function verifyCurrency(value: string | undefined, expected: string) {
  if (value && ticker.test(value) && value.toUpperCase() !== expected) {
    throw new FundingMismatch(
      "The amount uses a different asset from its source. This step requires " +
        value.toUpperCase() +
        " but its source supplies " +
        expected +
        ". Choose a matching source.",
    );
  }
}

function matchesSize(raw: string, step: Step, plan: Plan) {
  const size = quantity(raw);
  return (
    size === step.size ||
    (size === plan.capital &&
      !step.parent &&
      ["100%", "rest"].includes(step.size) &&
      plan.steps.filter((s) => !s.parent).length === 1)
  );
}

function recipient(text: string, step: Step, plan: Plan, asset: string) {
  const name = step.target.replaceAll(".", "\\.");
  const payment =
    "(\\d+(?:\\.\\d+)?%?)(?:\\s+(?:of (?:that |the )?|(?:của )?số |của )?([a-z]+)\\b)?";
  const after = new RegExp(
    "(?<![\\p{L}\\d])" + name + "\\s+(?:(?:gets?|receives?|nhận)\\s+)?" + payment,
    "iu",
  );
  const before = new RegExp(payment + "\\s+(?:to|cho)\\s+" + name + "(?![\\p{L}\\d])", "iu");
  const named = text.match(after) ?? text.match(before);
  if (!named) return;
  if (!matchesSize(named[1], step, plan))
    throw new PlanError(
      "A payment was matched to the wrong name. Put each name next to its amount.",
    );
  verifyCurrency(named[2], asset);
}

/** Bind explicit names, units and action amounts. A matching bag of numbers is insufficient. */
export function verifyBindings(text: string, normalized: string, plan: Plan) {
  const opening = normalized.match(
    /(?:^|\b(?:with|from|starting balance|i have|we have|toi co|minh co|co|voi)\s+)(\d+(?:\.\d+)?)\s+([a-z][a-z0-9]{0,11})\b/,
  );
  if (
    opening &&
    (ticker.test(opening[2]) || opening[2].toUpperCase() === plan.asset) &&
    (opening[2].toUpperCase() !== plan.asset || quantity(opening[1]) !== plan.capital)
  )
    throw new PlanError("The starting balance does not match your request.");
  const assets = [plan.asset];
  for (const step of plan.steps) {
    const input = assets[step.parent];
    if (step.kind === "pay" && step.size !== "equal") recipient(text, step, plan, input);
    assets.push(needsAsset(step.kind) ? step.target : input);
  }
  for (const symbol of text.match(/\b[a-zA-Z]{2,5}\b/g) ?? []) {
    if (
      ticker.test(symbol) &&
      !assets.includes(symbol.toUpperCase()) &&
      !plan.steps.some((s) => s.kind === "pay" && s.target.toUpperCase() === symbol.toUpperCase())
    )
      throw new PlanError("A named asset is missing from this diagram.");
  }
  for (const [kind, pattern] of Object.entries(directSize)) {
    for (const m of normalized.matchAll(pattern)) {
      if (kind === "borrow" && /\bcho $/.test(normalized.slice(0, m.index))) continue;
      if (kind === "swap" && /\b(?:thay|ty gia) $/.test(normalized.slice(0, m.index))) continue;
      const following = normalized.slice(m.index + m[0].length);
      if (/^\s*(apr|days?|ngay)\b/.test(following)) continue;
      const candidate = plan.steps.find((s) => s.kind === kind && matchesSize(m[1], s, plan));
      if (!candidate)
        throw new PlanError(
          "An amount was assigned to the wrong step. Put the amount next to its action.",
        );
      const symbol = following.match(/^\s+(?:of (?:that |the )?)?([a-z]+)\b/)?.[1];
      verifyCurrency(symbol, assets[candidate.parent]);
    }
  }
  for (const m of normalized.matchAll(
    /(\d+(?:\.\d+)?)%\s*apr\b|\b(?:apr|lai suat)\s*(\d+(?:\.\d+)?)%/g,
  )) {
    const apr = amount(m[1] ?? m[2], true);
    if (!plan.steps.some((s) => (s.kind === "lend" || s.kind === "borrow") && s.rate === apr))
      throw new PlanError("The annual rate was not matched to a lending or borrowing step.");
  }
  for (const m of normalized.matchAll(
    /(\d+)\s*(days?|ngay|buys|purchases|tranches|installments)\b/g,
  )) {
    const days = /^(days?|ngay)$/.test(m[2]);
    if (
      !plan.steps.some(
        (s) =>
          (days ? s.kind === "lend" || s.kind === "borrow" : s.kind === "dca") && s.term === m[1],
      )
    )
      throw new PlanError("The duration or number of purchases does not match your request.");
  }
  // Keep accents here. A recipient named Lan is distinct from “lần”.
  for (const m of text.matchAll(/(\d+)\s*(?:lần|đợt)\b/giu)) {
    if (!plan.steps.some((s) => s.kind === "dca" && s.term === m[1]))
      throw new PlanError("The duration or number of purchases does not match your request.");
  }
  const equal = text.match(
    /(?:equally|evenly|chia đều)\b.*?(?:between|among|cho|to)\s+([^.!?]+)[.!?]?$/iu,
  );
  if (equal && !/\d/.test(equal[1])) {
    const names = equal[1]
      .split(/\s*(?:,|\s+and\s+|\s+và\s+)\s*/iu)
      .map((s) => s.trim())
      .filter(Boolean);
    if (
      names.length > 1 &&
      (plan.steps.filter((s) => s.kind === "pay").length !== names.length ||
        names.some(
          (name) =>
            !plan.steps.some(
              (s) =>
                s.kind === "pay" &&
                s.size === "equal" &&
                s.target.toLowerCase() === name.toLowerCase(),
            ),
        ))
    )
      throw new PlanError("The equal split needs all the named recipients.");
  }
}
