import { askFor, leaning } from "../exit/asked";
import { hearSale } from "../exit/sell";
import { startLoan } from "../sim/loan";
import { asksAboutLoan, hear as hearLoan } from "../sim/sentence";
import { parseOffline } from "../strategy/offline";
import type { Step } from "../strategy/schema";
import { findToken } from "../trade/tokens";
import { checkBlock, type Block } from "./blocks";

/** The three questions the browser can answer without a model. */
export function composeLocally(text: string, vi: boolean): Block | undefined {
  const sale = hearSale(text);
  if (sale)
    return checkBlock({
      id: "exit",
      type: "exit",
      title: (vi ? "Thoát " : "Exit ") + sale.asset,
      wide: true,
      ...sale,
      ...leaning(text),
      ask: askFor(text, sale),
    });
  if (asksAboutLoan(text)) {
    const heard = hearLoan(text, startLoan);
    if ("loan" in heard && heard.loan.debt === undefined && heard.loan.target === undefined) {
      const { xlm, ltv, use, loops, days, shock } = heard.loan;
      return checkBlock({
        id: "loan",
        type: "loan",
        title: vi ? "Vay thế chấp XLM" : "XLM-backed loan",
        wide: true,
        xlm,
        ltv,
        use,
        loops,
        days,
        shock,
      });
    }
  }
  try {
    const { capital, asset, steps } = parseOffline(text),
      legs = split(steps, asset);
    if (legs)
      return checkBlock({
        id: "split",
        type: "strategy",
        title: (vi ? "Chia " : "Split ") + capital + " " + asset,
        wide: true,
        amount: Number(capital),
        asset,
        legs,
      });
    return checkBlock({
      id: "plan",
      type: "plan",
      title: (vi ? "Chia " : "Split ") + capital + " " + asset,
      wide: true,
      capital,
      asset,
      steps,
    });
  } catch {
    return;
  }
}

const kinds: Partial<Record<Step["kind"], string>> = {
  lend: "supply",
  swap: "buy",
  reserve: "keep",
};

/** A plain split by percent is a strategy, which can be run and signed on the canvas. Anything else stays a payment plan. */
function split(steps: Step[], asset: string) {
  if (
    (asset !== "USDC" && asset !== "XLM") ||
    steps.some(
      (s) =>
        s.parent ||
        !kinds[s.kind] ||
        s.rate ||
        s.term ||
        !/^(rest|\d+(\.\d+)?%)$/.test(s.size) ||
        (s.kind === "swap" && !findToken(s.target)),
    )
  )
    return;
  const used = steps.reduce((sum, s) => sum + (s.size === "rest" ? 0 : parseFloat(s.size)), 0),
    open = steps.filter((s) => s.size === "rest").length;
  if (used > 100 || open > 1 || (open && used > 99)) return;
  return steps.map((s, i) => ({
    id: "s" + (i + 1),
    kind: kinds[s.kind],
    from: [{ id: "wallet", share: s.size === "rest" ? 100 - used : parseFloat(s.size) }],
    ...(s.kind === "swap" && { to: findToken(s.target) }),
  }));
}
