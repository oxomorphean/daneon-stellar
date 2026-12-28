import { useLanguage } from "@/lib/language";
import type { BlockOf } from "@/lib/canvas/blocks";
import { useMemo, useState } from "react";
import { breaking, build, exposure, lead, moving, run, tilt, type DeskTerms } from "@/lib/sim/desk";
import { factor, percent, price, usd } from "../sim/format";
import { show } from "./parts";
import type { Market } from "./useCanvas";
import { useDesk } from "./useDesk";

type Strategy = BlockOf<"strategy">;

function read(block: Strategy, terms: DeskTerms) {
  const nodes = build(block, terms),
    now = run(block, nodes, terms),
    fail = breaking(block, nodes, terms),
    loan = nodes.find((n) => n.kind === "borrow");
  return {
    bad: now.liquidated,
    ltv: loan ? loan.from[0].share + "%" : "—",
    pnl: usd(now.pnl, true),
    health: now.health === null ? "∞" : factor(now.health),
    fail: fail ? price(fail.price) : "—",
    apr: percent((now.earned / now.start / block.days) * 36500),
    delta: !moving(nodes).length
      ? "—"
      : moving(nodes).length > 1
        ? usd(tilt(block, nodes, terms)) + " USDC"
        : show(Number(exposure(block, nodes, terms, lead(nodes)).toPrecision(4))) +
          " " +
          lead(nodes),
  };
}

/** What a request built, or the figures it changed. Once something else was asked, they stay as they were said. */
export function Facts({
  block,
  before,
  market,
  live,
}: {
  block: Strategy;
  before?: Strategy;
  market: Market;
  live: boolean;
}) {
  const { t } = useLanguage(),
    { terms } = useDesk(market, block),
    fresh = useMemo(
      () => ({ now: read(block, terms), old: before && read(before, terms) }),
      [block, before, terms],
    );
  const [said, keep] = useState(fresh);
  if (live && said !== fresh) keep(fresh);
  const { now, old } = live ? fresh : said;
  const names = {
    ltv: "LTV",
    pnl: t("PnL", "P&L"),
    health: "Health factor",
    fail: t("Giá thanh lý", "Liquidation price"),
    apr: "Net APR",
    delta: "Delta",
  };
  const keys = (
    old
      ? (["ltv", "pnl", "health", "fail", "delta"] as const)
      : (["health", "fail", "apr", "delta"] as const)
  ).filter((k) => (old ? old[k] !== now[k] : now[k] !== "—" && now[k] !== "∞"));
  return (
    keys.length > 0 && (
      <dl className="facts">
        {keys.map((k) => (
          <div key={k}>
            <dt>{names[k]}</dt>
            <dd data-bad={k === "health" && now.bad}>
              {old && (
                <>
                  <s>{old[k]}</s>
                  <span aria-hidden="true">→</span>
                </>
              )}
              {now[k]}
            </dd>
          </div>
        ))}
      </dl>
    )
  );
}
