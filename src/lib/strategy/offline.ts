import { fold, normalizedRequest, words, verifyDrawing, wantsProposal } from "./evidence";
import { checkPlan, needsAsset, PlanError, type Action, type Step } from "./schema";

const balance = /(?<![\d.])(\d+(?:\.\d+)?)\s+([A-Z][A-Z0-9]{0,11}|usdc|xlm|eurc|dusd|usdt)\b/;

const supported =
  "Try a starting balance followed by separate actions. For example, “With 800 USDC, lend 40% on Blend, swap 30% to XLM and keep the rest.”";

const smartBreaks = /(?:[,;!?]|\.(?!\d)|\n|\s+\b(?:and|then)\s+|\s+(?:và|rồi|sau đó)\s+)/giu;
const numeric = /\d+(?:\.\d+)?%?/g;

function equalNames(text: string) {
  if (!/\b(equally|evenly|chia deu|deu cho)\b/.test(fold(text))) return;
  const list = text.match(/(?:among|between|to|cho)\s+(.+?)\.?$/iu)?.[1];
  if (!list || /\d/.test(list))
    throw new PlanError("List the names after “equally between” or “chia đều cho”.");
  const people = list
    .split(/\s*(?:,|\s+and\s+|\s+và\s+)\s*/iu)
    .map((s) => s.trim())
    .filter(Boolean);
  if (people.length < 2) throw new PlanError("Use at least two names for an equal split.");
  return people.map((target): Step => ({
    parent: 0,
    kind: "pay",
    size: "equal",
    target,
    rate: "",
    term: "",
  }));
}

function identify(clause: string, previous?: Action): Action {
  if (words.dca.test(clause)) return "dca";
  if (words.pool.test(clause)) return "pool";
  if (/\b(cho vay|lend|supply|deposit)\b/.test(clause)) return "lend";
  if (words.swap.test(clause)) return "swap";
  if (words.borrow.test(clause)) return "borrow";
  if (words.pay.test(clause)) return "pay";
  if (words.lend.test(clause) || /\bblend\b/.test(clause)) return "lend";
  if (words.reserve.test(clause)) return "reserve";
  if (previous === "pay" && /\d/.test(clause)) return "pay";
  throw new PlanError(supported);
}

function nameIn(clause: string, source: string) {
  return clause
    .replace(numeric, " ")
    .replace(new RegExp("\\b" + source + "\\b", "gi"), " ")
    .replace(
      /(?:\b(?:pay|give|send|transfer|to|of|the|that|my|gets|receives|please)\b|trả|chuyển|thanh toán|gửi cho|cho |nhận|số |vừa đổi)/giu,
      " ",
    )
    .trim()
    .replace(/\s+/g, " ");
}

function clauseStep(clause: string, kind: Action, source: string, parent: number): Step {
  const text = fold(clause);
  let target = "";
  if (needsAsset(kind)) {
    const symbols = clause.match(/\b(?:[A-Z][A-Z0-9]{1,11}|xlm|usdc|dusd|eurc|usdt)\b/g) ?? [];
    target =
      symbols.map((s) => s.toUpperCase()).find((s) => ![source, "LP", "DCA", "APR"].includes(s)) ??
      "";
  } else if (kind === "pay") target = nameIn(clause, source);
  else if (kind !== "reserve" && /\bblend\b/.test(text)) target = "Blend";

  const interest = kind === "lend" || kind === "borrow";
  const term = interest
    ? (text.match(/(\d+)\s*(?:days?|ngay)\b/)?.[1] ?? "")
    : kind === "dca"
      ? (text.match(/(\d+)\s*(?:buys|purchases|tranches|installments|lan|dot)\b/)?.[1] ?? "")
      : "";
  const apr = text.match(/(\d+(?:\.\d+)?)%\s*apr\b|\b(?:apr|lai suat)\s*(\d+(?:\.\d+)?)%/);
  const rate = interest
    ? (apr?.[1] ?? apr?.[2] ?? "")
    : needsAsset(kind)
      ? (text.match(/(?:at|rate|ty gia|ti gia)\s+(\d+(?:\.\d+)?)\b/)?.[1] ?? "")
      : "";
  const sizes: string[] = text.match(numeric) ?? [];
  for (const used of [term, interest && rate ? rate + "%" : rate]) {
    if (used) sizes.splice(sizes.lastIndexOf(used), 1);
  }
  if (sizes.length > 1)
    throw new PlanError("Use a separate clause for each amount and label annual rates with APR.");
  const size =
    sizes[0] ??
    (/\b(rest|remaining|remainder|balance|con lai|phan du)\b/.test(text) ? "rest" : "100%");
  return { parent, kind, target, size, rate, term };
}

/** Explicit offline grammar. It never supplies a result for a failed AI request. */
export function parseOffline(raw: string) {
  const text = normalizedRequest(raw);
  if (wantsProposal(text))
    throw new PlanError(
      "An AI proposal needs a model. In offline mode, provide your own amounts or percentages.",
    );
  const start = text.match(balance);
  if (!start) throw new PlanError(supported);
  const capital = start[1],
    asset = start[2].toUpperCase();
  const remaining = text
    .replace(start[0], " ")
    .trim()
    .replace(
      /^(?:I have|we have|start with|with|from|using|budget|tôi có|mình có|có|với|dùng)(?=\s|[,.:]|$)/iu,
      "",
    )
    .replace(/^\s*[:.,]\s*/, "")
    .trim();
  const equal = equalNames(remaining);
  const steps: Step[] = [];
  if (equal) steps.push(...equal);
  else {
    const pieces = remaining
      .replace(/\bthen\b|sau đó|rồi/giu, ", → ")
      .split(smartBreaks)
      .map((s) => s.trim())
      .filter(Boolean);
    let parent = 0;
    for (const piece of pieces) {
      const clause = piece.replace(/^→\s*/, "").trim();
      if (!clause || /^(?:and|và|then)$/i.test(clause)) continue;
      const kind = identify(fold(clause), steps.at(-1)?.kind);
      if (kind === "borrow") {
        parent = steps.findLastIndex((s) => s.kind === "lend") + 1;
      } else if (piece.startsWith("→") && ["swap", "borrow"].includes(steps.at(-1)?.kind ?? "")) {
        parent = steps.length;
      } else if (kind === "reserve" && new RegExp("\\b" + asset + "\\b", "i").test(clause)) {
        parent = 0;
      }
      if (kind !== "borrow" && steps[parent - 1]?.kind === "lend") parent = 0;
      const source = steps[parent - 1]?.kind === "swap" ? steps[parent - 1].target : asset;
      steps.push(clauseStep(clause, kind, source, parent));
    }
    if (!steps.length) throw new PlanError(supported);
  }
  return verifyDrawing(text, checkPlan({ capital, asset, steps, widgets: [] }));
}
