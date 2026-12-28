import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useLanguage } from "@/lib/language";
import { metrics, type Block, type BlockOf } from "@/lib/canvas/blocks";
import {
  breaking,
  build,
  deskEnv,
  exposure,
  held,
  isCalm,
  layout,
  lead,
  maxShare,
  moveOf,
  moving,
  priceOf,
  reshare,
  run,
  safer,
  tilt,
  type Coin,
  type Node,
  type Result,
  type Spot,
} from "@/lib/sim/desk";
import { rehearse, type Receipt } from "@/lib/sim/execute";
import { isToken, type Token } from "@/lib/trade/tokens";
import { factor, percent, price, usd } from "../sim/format";
import { ControlIcon } from "../strategy/ControlIcon";
import { Mark, px } from "../trade/parts";
import { Stale } from "../trade/Stale";
import { Fold, Knob, show, tick } from "./parts";
import { Moved, RunBar, RunLog, toRun } from "./RunPanel";
import { useDesk } from "./useDesk";
import { useRun, type RunMode } from "./useRun";
import type { Draft, Market, Step } from "./useCanvas";

type Strategy = BlockOf<"strategy">;

const icons = {
  supply: "lend",
  borrow: "borrow",
  buy: "swap",
  dca: "dca",
  pool: "pool",
  keep: "reserve",
  wallet: "wallet",
} as const;

const coin = (n: number, name: string) => show(n) + " " + name;

/** A pool has no coin of its own, so it is counted in USDC. */
const holds = (node: Node) =>
  node.kind === "pool" ? coin(node.value, "USDC") : coin(node.amount, node.coin);

function useNames() {
  const { t } = useLanguage();
  return ({ kind, coin, pair, times }: Pick<Node, "kind" | "coin" | "pair" | "times">) =>
    kind === "wallet"
      ? t("Ví", "Wallet")
      : kind === "supply"
        ? t("Gửi Blend", "Blend deposit")
        : kind === "borrow"
          ? t("Vay ", "Borrow ") + coin
          : kind === "buy"
            ? t("Đổi sang ", "Swap to ") + coin
            : kind === "dca"
              ? "DCA " + coin + " ×" + times
              : kind === "pool"
                ? "Pool " + (coin === "USDC" ? pair + "/" + coin : coin + "/" + pair)
                : t("Dự trữ ", "Reserve ") + coin;
}

/** One smooth ribbon through its lanes. `turn` draws it downwards for narrow screens. */
function ribbon(points: Spot[], turn: boolean) {
  const at = (p: Spot) => (turn ? [p.y, p.x] : [p.x, p.y]),
    n = (v: number) => v.toFixed(2);
  return points
    .map((p, i) => {
      const [x, y] = at(p);
      if (!i) return "M" + n(x) + " " + n(y);
      const [a, b] = at(points[i - 1]);
      return turn
        ? "C" + [a, (b + y) / 2, x, (b + y) / 2, x, y].map(n).join(" ")
        : "C" + [(a + x) / 2, b, (a + x) / 2, y, x, y].map(n).join(" ");
    })
    .join("");
}

export function Graph({
  id,
  nodes,
  now,
  receipts,
  active,
  note,
  picked,
  pick,
  visible,
}: {
  /** Only these are drawn, while the graph is still being put together. */
  visible?: Set<string>;
  id: string;
  nodes: Node[];
  now: Result;
  receipts: Receipt[];
  active: string[];
  note?: string;
  picked?: string;
  pick: (id: string) => void;
}) {
  const { t } = useLanguage(),
    name = useNames(),
    { cols, rows, at: spots, wires } = useMemo(() => layout(nodes), [nodes]);
  const total = nodes[0].value,
    broken = (wire: string) =>
      now.liquidated && ["supply", "borrow"].includes(nodes.find((n) => n.id === wire)!.kind);
  const draw = (turn: boolean) => (
    <svg
      className="strat-wires"
      data-turn={turn}
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <defs>
        <linearGradient
          id={id + (turn ? "-down" : "-across")}
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="0"
          x2={turn ? 0 : 100}
          y2={turn ? 100 : 0}
        >
          <stop stopColor="#FF6A00" />
          <stop offset=".5" stopColor="#FF9500" />
          <stop offset="1" stopColor="#FFBE0B" />
        </linearGradient>
      </defs>
      {wires.map((wire) => {
        const d = ribbon(wire.points, turn),
          size = Math.max(2, Math.min(1, wire.value / total) * 16);
        return (
          <g
            key={wire.id}
            data-off={visible && !(visible.has(wire.from) && visible.has(wire.to))}
            data-bad={broken(wire.to)}
            data-run={
              receipts.length || active.length
                ? receipts.some((r) => r.id === wire.to)
                  ? "done"
                  : active.includes(wire.to)
                    ? "now"
                    : "wait"
                : undefined
            }
          >
            <path
              d={d}
              style={{ d: 'path("' + d + '")', strokeWidth: size } as CSSProperties}
              stroke={"url(#" + id + (turn ? "-down" : "-across") + ")"}
            />
            <path
              className="strat-run"
              d={d}
              style={
                {
                  d: 'path("' + d + '")',
                  strokeWidth: Math.min(2.2, size * 0.3 + 0.8),
                } as CSSProperties
              }
            />
          </g>
        );
      })}
    </svg>
  );
  // On a phone a wide graph scrolls sideways, starting from the wallet in the middle.
  const area = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = area.current;
    if (el) el.scrollLeft = (el.scrollWidth - el.clientWidth) / 2;
  }, [rows]);
  return (
    <div className="strat-view" data-tight={cols > 4} ref={area}>
      {note && (
        <p className="strat-note" role="status">
          {note}
        </p>
      )}
      <div
        className="strat-graph"
        role="group"
        aria-label={t("Sơ đồ dòng tiền", "Money flow")}
        style={{ "--cols": cols, "--rows": rows } as CSSProperties}
      >
        {draw(false)}
        {draw(true)}
        {nodes.map((node) => {
          const spot = spots.get(node.id)!,
            receipt = receipts.find((r) => r.id === node.id),
            stage =
              !receipts.length && !active.length
                ? undefined
                : node.kind === "wallet" || receipt
                  ? "done"
                  : active.includes(node.id)
                    ? "now"
                    : "wait",
            part = now.parts.find((p) => p.id === node.id)!,
            bad = now.liquidated && (node.kind === "supply" || node.kind === "borrow"),
            flat = Math.abs(part.pnl) < 0.005;
          return (
            <button
              type="button"
              key={node.id}
              className="strat-node"
              data-piece={node.id}
              data-off={visible && !visible.has(node.id)}
              data-kind={node.kind}
              data-bad={bad}
              data-run={stage}
              aria-pressed={picked === node.id}
              onClick={() => pick(node.id)}
              style={
                { "--x": spot.x + "%", "--y": spot.y + "%", "--d": node.depth } as CSSProperties
              }
            >
              {receipt && (
                <u aria-hidden="true">
                  <ControlIcon name="check" size={12} />
                </u>
              )}
              {(node.kind === "buy" ||
                node.kind === "dca" ||
                node.kind === "keep" ||
                node.kind === "wallet") &&
              node.coin !== "USDC" ? (
                <Mark token={node.coin} size={30} />
              ) : (
                <i aria-hidden="true">
                  <ControlIcon name={icons[node.kind]} size={17} />
                </i>
              )}
              <span>{name(node)}</span>
              <b>
                {node.kind === "borrow" ? "+" : ""}
                {receipt?.fill && node.kind === "buy"
                  ? show(receipt.out) + " " + node.coin
                  : holds(node)}
              </b>
              {receipt?.changes.length ? (
                <em className="strat-delta">
                  <Moved changes={receipt.changes} />
                </em>
              ) : (
                <em data-sign={flat ? 0 : Math.sign(part.pnl)}>
                  {node.kind === "wallet"
                    ? node.coin !== "USDC"
                      ? usd(node.value) + " USDC"
                      : t("Vốn", "Capital")
                    : bad && node.kind === "supply"
                      ? t("Thanh lý", "Liquidated")
                      : flat
                        ? "0.00"
                        : usd(part.pnl, true)}
                </em>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

type Line = { name: string; kind: "now" | "hold" | "before"; at: (shock: number) => number };
const axis = (n: number) => (n > 0 ? "+" : "") + tick(n);

/** Profit or loss at every price. Dragging along it moves the price for the whole strategy. */
function Payoff({
  lines,
  shock,
  fail,
  of,
  span: reach,
  pick,
}: {
  lines: Line[];
  /** Percent shown to each side. */
  span: number;
  shock: number;
  fail?: number;
  /** What the price axis stands for. */
  of: string;
  pick: (shock: number) => void;
}) {
  const { t } = useLanguage(),
    area = useRef<HTMLDivElement>(null),
    [hover, setHover] = useState<number>();
  const left = Math.max(-90, Math.floor(Math.min(-reach, shock - 5, (fail ?? 0) - 8))),
    right = Math.min(100, Math.ceil(Math.max(reach, shock + 5, fail && fail > 0 ? fail + 8 : 0)));
  const xs = Array.from({ length: 61 }, (_, i) => left + ((right - left) * i) / 60),
    values = lines.map((l) => xs.map(l.at)),
    all = values.flat();
  const low = Math.min(0, ...all),
    high = Math.max(0, ...all),
    span = high - low || 1,
    px = (x: number) => ((x - left) / (right - left)) * 100,
    py = (y: number) => 100 - ((y - low) / span) * 100;
  const mark = hover ?? shock,
    now = lines[0].at(mark),
    over =
      fail === undefined
        ? undefined
        : fail < 0
          ? { left: 0, width: Math.max(0, px(fail)) }
          : { left: px(fail), width: Math.max(0, 100 - px(fail)) };
  const read = (event: PointerEvent) => {
    const box = area.current!.getBoundingClientRect();
    return Math.round(
      left + Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (right - left),
    );
  };
  return (
    <figure className="curve payoff" data-pick="true">
      <div
        ref={area}
        role="img"
        aria-label={
          t("PnL theo giá ", "P&L by price of ") +
          of +
          ". " +
          [left, 0, right].map((x) => percent(x) + ": " + usd(lines[0].at(x), true)).join(". ")
        }
        onPointerDown={(event) => {
          if (event.button === 0) {
            event.currentTarget.setPointerCapture(event.pointerId);
            pick(read(event));
          }
        }}
        onPointerMove={(event) => {
          const x = read(event);
          setHover(x);
          if (event.buttons === 1) pick(x);
        }}
        onPointerLeave={() => setHover(undefined)}
      >
        {over && over.width > 0 && (
          <p
            className="payoff-over"
            data-low={fail! < 0}
            style={{ left: over.left + "%", width: over.width + "%" }}
          >
            <span>{over.width > 17 && t("Thanh lý", "Liquidated")}</span>
          </p>
        )}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path className="curve-zero" d={"M0 " + py(0) + "H100"} />
          {lines
            .map((line, i) => ({ line, i }))
            .reverse()
            .map(({ line, i }) => (
              <path
                key={line.kind}
                className="payoff-line"
                data-kind={line.kind}
                d={values[i]
                  .map((y, k) => (k ? "L" : "M") + px(xs[k]).toFixed(2) + " " + py(y).toFixed(2))
                  .join("")}
              />
            ))}
        </svg>
        <i className="curve-rule" style={{ left: px(mark) + "%" }} />
        <i className="curve-dot" style={{ left: px(mark) + "%", top: py(now) + "%" }} />
        <p
          className="curve-tip payoff-tip"
          data-side={px(mark) > 55}
          style={{ left: px(mark) + "%" }}
        >
          <b>{usd(now, true)}</b> {t("tại ", "at ") + of + " " + percent(mark)}
          <small>{lines[1].name + " " + usd(lines[1].at(mark), true)}</small>
        </p>
        <span className="curve-high">{axis(high)}</span>
        <span className="curve-low">{axis(low)}</span>
      </div>
      <figcaption>
        <span>{percent(left)}</span>
        <span>{of}</span>
        <span>{percent(right)}</span>
      </figcaption>
      {/* One line has no legend. The names carry the identity, the colour only repeats it. */}
      <ul className="payoff-key">
        {lines.map((l) => (
          <li key={l.kind} data-kind={l.kind}>
            <i aria-hidden="true" />
            {l.name}
          </li>
        ))}
      </ul>
    </figure>
  );
}

function Panel({ kind, title, children }: { kind: string; title: string; children: ReactNode }) {
  return (
    <section className="strat-panel" data-kind={kind}>
      <h3>{title}</h3>
      {children}
    </section>
  );
}

const levels = [-50, -30, -15, 0, 20, 40],
  calmLevels = [-20, -10, -5, 0, 5, 10];

export function StrategyBlock({
  block,
  before,
  market,
  change,
  pick,
  step,
  add,
  own,
  demo,
  sample,
  openPortfolio,
  refresh,
}: {
  /** Still an example, not the person’s own block. */
  sample?: boolean;
  openPortfolio: () => void;
  /** Takes over a sample before it runs. */
  own: () => void;
  /** Steps a sample has played. */
  demo?: number;
  block: Strategy;
  before?: Block;
  market: Market;
  change: (patch: object, key?: string) => boolean;
  refresh: () => void;
  pick: (step?: Step) => void;
  step?: string;
  add: (value: Draft) => void;
}) {
  const { t } = useLanguage(),
    name = useNames(),
    { terms, priced, loading, testnet, since } = useDesk(market, block),
    [math, setMath] = useState(false),
    [chosen, choose] = useState<string>();
  const { amount, asset, legs } = block,
    nodes = useMemo(() => build({ amount, asset, legs }, terms), [amount, asset, legs, terms]);
  const model = useRun(block, nodes, terms, market.real, testnet === "loading"),
    sampled = useMemo(
      () => (demo === undefined ? undefined : rehearse(nodes, terms, demo)),
      [demo, nodes, terms],
    ),
    receipts = sampled ?? (sample ? [] : model.receipts),
    active = sampled
      ? nodes.slice(sampled.length + 1, sampled.length + 2).map((n) => n.id)
      : model.active;
  const movers = moving(nodes),
    main = lead(nodes),
    many = movers.length > 1,
    of = many ? (isCalm(nodes) ? t("tất cả", "all") : t("thị trường", "market")) : main;
  const calm = isCalm(nodes),
    flow = {
      run: sampled
        ? { ...model, stop: own, reset: own }
        : {
            ...model,
            earlier: sample ? undefined : model.earlier,
            start: async (mode: RunMode) => {
              own();
              await model.start(mode, sample);
            },
          },
      receipts,
      active,
      nodes: model.receipts.length && !sampled && !sample ? model.plan : nodes,
      name,
    };
  const now = run(block, nodes, terms),
    fail = breaking(block, nodes, terms),
    over = (run({ ...block, days: 0 }, nodes, terms, 0).health ?? 9) < 1,
    fix = now.health !== null && !over ? safer(block, terms) : undefined,
    pinned = block.moves.XLM !== undefined;
  const old =
    before?.type === "strategy" ? { block: before, nodes: build(before, terms) } : undefined;
  const past =
    old && run({ ...old.block, shock: block.shock, moves: block.moves }, old.nodes, terms);
  const env = { ...market.now, ...deskEnv(block, nodes, now, terms) } as unknown as Record<
      string,
      number
    >,
    extra = metrics(block);
  const node = nodes.find((n) => n.id === (step ?? chosen)),
    at = node && now.parts.find((p) => p.id === node.id),
    panel = (key: Strategy["show"][number]) => block.show.includes(key);
  const move = (shock: number) => change({ shock }, "shock"),
    single = (coin: Token, value: number) =>
      movers.length === 1 && coin === main
        ? move(value)
        : change({ moves: { ...block.moves, [coin]: value } }, "move" + coin),
    yearly = (now.earned / now.start / block.days) * 36500,
    pooled = nodes.some((n) => n.kind === "pool");
  const paid = node?.from[0],
    order =
      node?.kind !== "buy" || !paid
        ? undefined
        : node.coin !== "USDC" && (paid.coin === "USDC" || paid.coin === "XLM")
          ? {
              title: t("Mua ", "Buy ") + node.coin,
              asset: node.coin,
              pay: paid.coin,
              side: "buy",
              amount: Number(paid.amount.toFixed(4)),
            }
          : paid.coin !== "USDC" && (node.coin === "USDC" || node.coin === "XLM")
            ? {
                title: t("Bán ", "Sell ") + paid.coin,
                asset: paid.coin,
                pay: node.coin,
                side: "sell",
                amount: Number(paid.amount.toFixed(7)),
              }
            : undefined;
  const shares = (n: Node) =>
    n.from.map((f) => {
      const source = nodes.find((x) => x.id === f.id)!;
      return (
        <Knob
          key={n.id + f.id}
          label={
            n.kind === "borrow"
              ? "LTV"
              : name(n) + (n.from.length > 1 ? ", " + t("từ ", "from ") + name(source) : "")
          }
          value={f.share}
          min={1}
          max={n.kind === "borrow" ? maxShare(f.coin, terms) : 100}
          step={1}
          unit="%"
          change={(v) => change({ legs: reshare(legs, n.id, f.id, v) }, n.id + f.id)}
        />
      );
    });
  const was = (value: string, then: string | undefined) =>
    then !== undefined &&
    then !== value && <s aria-label={t("trước đó ", "before ") + then}>{then}</s>;
  const steps = calm ? calmLevels : levels,
    shocks = steps.some((s) => Math.abs(s - block.shock) < 0.05)
      ? steps
      : [...steps, block.shock].sort((a, b) => a - b),
    rows = shocks.map((s) => run(block, nodes, terms, s)),
    widest = Math.max(...rows.map((r) => Math.abs(r.pnl)), 1e-9);
  const parts = nodes.flatMap((n) => {
    const p = now.parts.find((x) => x.id === n.id)!;
    return n.kind === "borrow"
      ? [
          ...(Math.abs(p.end + debtOf(n)) > 0.005
            ? [
                {
                  id: n.id + "_cash",
                  name: n.coin + t(" đang giữ", " on hand"),
                  value: p.end + debtOf(n),
                },
              ]
            : []),
          { id: n.id, name: t("Nợ ", "Debt ") + n.coin, value: -debtOf(n) },
        ]
      : p.end > 0.005
        ? [
            {
              id: n.id,
              name:
                n.kind === "wallet" || n.kind === "buy" || n.kind === "dca"
                  ? n.coin + (n.kind === "dca" ? " DCA" : t(" trong ví", " in wallet"))
                  : name(n),
              value: p.end,
            },
          ]
        : [];
  });
  function debtOf(n: Node) {
    return (
      n.amount *
      (1 + (terms.borrow[n.coin as Coin] / 36500) * block.days) *
      priceOf(n.coin, terms) *
      (1 + moveOf(block, n.coin, block.shock, calm) / 100)
    );
  }
  /** Two slower ways to run it. What they do shows up in the bar above, so the view goes there. */
  const other = (mode: RunMode, label: string) => (
    <button
      type="button"
      disabled={flow.run.busy || !!model.signing || over}
      onClick={() => {
        void flow.run.start(mode);
        toRun(block.id);
      }}
    >
      {label}
    </button>
  );
  const largest = Math.max(...parts.map((p) => Math.abs(p.value)), 1e-9);
  return (
    <div className="strat" data-bad={now.liquidated || over}>
      <Stale at={since} retry={refresh} />
      {panel("numbers") && (
        <dl className="strat-kpi">
          <div data-lead="true">
            <dt>
              {t("PnL", "P&L")}{" "}
              <small>
                {!movers.length
                  ? block.days + t(" ngày", " days")
                  : of + " " + percent(many ? block.shock : moveOf(block, main, block.shock, calm))}
              </small>
            </dt>
            <dd data-testid="desk-pnl" data-sign={Math.sign(now.pnl)}>
              {usd(now.pnl, true)} <small>USDC</small>
              {was(usd(now.pnl, true), past && usd(past.pnl, true))}
            </dd>
          </div>
          {now.health === null ? (
            <div>
              <dt>{t("Giá trị ròng", "Net value")}</dt>
              <dd>
                {usd(now.equity)} <small>USDC</small>
              </dd>
            </div>
          ) : (
            <>
              <div>
                <dt>{"Health factor"}</dt>
                <dd data-testid="desk-health" data-bad={now.liquidated || over}>
                  {now.health === null ? "∞" : factor(now.health)}
                  {was(
                    now.health === null ? "∞" : factor(now.health),
                    past && (past.health === null ? "∞" : factor(past.health)),
                  )}
                </dd>
                {now.health !== null && (
                  <i
                    className="strat-health"
                    data-bad={now.health < 1.15}
                    style={{ "--w": Math.min(100, (now.health / 3) * 100) + "%" } as CSSProperties}
                    aria-hidden="true"
                  />
                )}
              </div>
              <div>
                <dt>{t("Giá thanh lý", "Liquidation price")}</dt>
                <dd>
                  {fail && fail.shock <= 100 && fail.shock >= -90 ? (
                    <button
                      type="button"
                      onClick={() => single("XLM", Number(fail.shock.toFixed(1)))}
                      title={t("Đưa giá về mức này", "Move the price here")}
                    >
                      {price(fail.price)}
                    </button>
                  ) : fail ? (
                    price(fail.price)
                  ) : (
                    "—"
                  )}{" "}
                  {fail && <small>{percent(fail.shock)}</small>}
                </dd>
              </div>
            </>
          )}
          <div>
            <dt>{"Net APR"}</dt>
            <dd>{percent(yearly)}</dd>
          </div>
          {movers.length > 0 && (
            <div>
              <dt>{"Delta"}</dt>
              <dd data-testid="desk-exposure">
                {many ? (
                  <>
                    {usd(tilt(block, nodes, terms))} <small>USDC</small>
                  </>
                ) : (
                  <>
                    {show(Number(exposure(block, nodes, terms, main).toPrecision(4)))}{" "}
                    <small>{main}</small>
                  </>
                )}
              </dd>
            </div>
          )}
          {block.metrics.map((m, i) => {
            const n = extra[i](env);
            return (
              <div key={i} data-made="true">
                <dt>{m.label}</dt>
                <dd title={m.expr} data-sign={n < 0 ? -1 : 0}>
                  {show(n)} <small>{m.unit}</small>
                </dd>
              </div>
            );
          })}
        </dl>
      )}
      {(over || now.liquidated) && (
        <p className="strat-alert" role="status">
          <ControlIcon name="info" size={17} />
          {over
            ? t("Vượt hạn mức vay của Blend", "Over Blend’s limit")
            : t("Thanh lý tại XLM ", "Liquidated at XLM ") + percent(fail?.shock ?? block.shock)}
          {fix && (
            <button type="button" onClick={() => change({ legs: fix }, "fix")}>
              {t("Hạ LTV về mức an toàn", "Cut LTV to a safe level")}
            </button>
          )}
        </p>
      )}
      <RunBar
        {...flow}
        id={block.id}
        sample={!!sampled}
        positions={openPortfolio}
        lower={(n) => {
          model.lower(n);
          change({ amount: n }, "amount");
        }}
        restore={(sign) => {
          const [amount, asset, legs] = JSON.parse(sign);
          change({ amount, asset, legs }, "restore");
        }}
        blocked={over ? t("Vượt hạn mức vay của Blend", "Over Blend’s limit") : undefined}
      />
      {panel("graph") && (
        <Graph
          id={"g-" + block.id}
          nodes={nodes}
          now={now}
          receipts={receipts}
          active={active}
          note={
            testnet
              ? testnet === "live"
                ? "Testnet · XLM " +
                  price(terms.price) +
                  (terms.oracle && nodes.some((n) => n.kind === "supply" || n.kind === "borrow")
                    ? " · Blend " + price(terms.oracle)
                    : "")
                : testnet === "loading"
                  ? t("Đang lấy giá Testnet…", "Getting Testnet prices…")
                  : t("Chưa lấy được giá Testnet", "Testnet prices unavailable")
              : priced || !market.asked
                ? undefined
                : loading || market.loading
                  ? t("Đang lấy giá…", "Getting prices…")
                  : t("Một số giá là giá mẫu", "Some prices are samples")
          }
          picked={node?.id}
          pick={(id) => {
            choose(id === node?.id ? undefined : id);
            if (step) pick();
          }}
        />
      )}
      <RunLog {...flow} terms={terms} priced={priced} />
      {node && at && (
        <section className="strat-step" aria-label={name(node)}>
          <h3>{name(node)}</h3>
          <dl>
            <div>
              <dt>{t("Ban đầu", "Start")}</dt>
              <dd>
                {node.kind === "borrow" ? "\u2212" + coin(node.amount, node.coin) : holds(node)}
              </dd>
            </div>
            <div>
              <dt>{t("Theo kịch bản", "In this scenario")}</dt>
              <dd>{usd(at.end)} USDC</dd>
            </div>
            {at.earned !== 0 && (
              <div>
                <dt>
                  {node.kind === "borrow"
                    ? t("Lãi vay", "Loan interest")
                    : t("Lãi nhận", "Interest")}
                </dt>
                <dd>{usd(at.earned, true)} USDC</dd>
              </div>
            )}
            <div>
              <dt>{t("PnL", "P&L")}</dt>
              <dd data-sign={Math.sign(at.pnl)}>{usd(at.pnl, true)} USDC</dd>
            </div>
          </dl>
          <div className="strat-step-do">
            {node.kind === "wallet" ? (
              <Knob
                label={t("Vốn", "Capital")}
                value={amount}
                min={1}
                max={Math.max(asset === "XLM" ? 50_000 : asset === "USDC" ? 10_000 : 0, amount * 2)}
                step={asset === "XLM" ? 100 : asset === "USDC" ? 50 : amount / 50}
                most={1e9}
                unit={asset}
                change={(v) => change({ amount: v }, "amount")}
              />
            ) : (
              shares(node)
            )}
            <button
              type="button"
              className="strat-ask"
              onClick={() => pick({ id: node.id, name: name(node) })}
            >
              <ControlIcon name="chat" size={16} />
              {t("Sửa với AI", "Edit with AI")}
            </button>
            {node.kind === "buy" && order && (
              <button
                type="button"
                className="strat-ask"
                onClick={() => add({ id: "swap_" + node.id.slice(0, 14), type: "swap", ...order })}
              >
                <ControlIcon name="swap" size={16} />
                {t("Đặt lệnh", "Place order")}
              </button>
            )}
          </div>
        </section>
      )}
      <div className="strat-grid">
        <Panel kind="knobs" title={t("Kịch bản", "Scenario")}>
          <div className="knobs">
            {(many || movers.length === 1) && (
              <Knob
                label={
                  many
                    ? calm
                      ? t("Tất cả token", "All tokens")
                      : t("Toàn thị trường", "Whole market")
                    : t("Biến động ", "Move, ") + main
                }
                value={block.shock}
                min={-90}
                max={100}
                step={1}
                unit="%"
                change={(v) =>
                  many
                    ? change(
                        {
                          shock: v,
                          moves: Object.fromEntries(
                            Object.entries(block.moves).filter(
                              ([c]) => isToken(c) && !(movers as Token[]).includes(c),
                            ),
                          ),
                        },
                        "shock",
                      )
                    : move(v)
                }
              />
            )}
            {held(nodes)
              .filter((c) => many || !movers.includes(c))
              .slice(0, 5)
              .map((c) => (
                <Knob
                  key={c}
                  label={t("Giá ", "Price, ") + c}
                  live={px(priceOf(c, terms) * (1 + moveOf(block, c, block.shock, calm) / 100))}
                  value={moveOf(block, c, block.shock, calm)}
                  min={-90}
                  max={100}
                  step={1}
                  unit="%"
                  change={(v) => single(c, v)}
                />
              ))}
            {nodes
              .filter((n) => n.kind === "borrow")
              .slice(0, 2)
              .flatMap(shares)}
            <Knob
              label={t("Kỳ hạn", "Term")}
              value={block.days}
              min={1}
              max={365}
              step={1}
              unit={t("ngày", "d")}
              change={(v) => change({ days: Math.round(v) }, "days")}
            />
            {pooled && (
              <Knob
                label={t("APR phí pool", "Pool fee APR")}
                value={block.fee}
                min={0}
                max={60}
                step={1}
                unit="%"
                change={(fee) => change({ fee }, "fee")}
              />
            )}
          </div>
        </Panel>
      </div>
      <Fold open={!panel("graph")}>
        {receipts.length < nodes.length - 1 && (
          <div className="run-more">
            {!receipts.length && other("dry", t("Chạy thử, không ký", "Dry run, nothing signed"))}
            {other(
              "step",
              receipts.length
                ? t("Chỉ bước ", "Only step ") + (receipts.length + 1)
                : t("Từng bước", "Step by step"),
            )}
          </div>
        )}
        <div className="strat-grid">
          {panel("payoff") && (
            <Panel
              kind="payoff"
              title={
                many
                  ? t("PnL theo biến động chung", "P&L by shared move")
                  : t("PnL theo giá ", "P&L by price of ") + main
              }
            >
              <Payoff
                of={of}
                span={calm ? 25 : 60}
                shock={many ? block.shock : moveOf(block, main, block.shock, calm)}
                fail={
                  fail && !pinned && fail.shock > -90 && fail.shock < 100 ? fail.shock : undefined
                }
                pick={move}
                lines={[
                  {
                    name: t("Chiến lược", "Strategy"),
                    kind: "now",
                    at: (s) => run(block, nodes, terms, s).pnl,
                  },
                  {
                    name: many ? t("Hold 100% spot", "Hold 100% spot") : "Hold " + main,
                    kind: "hold",
                    at: (s) => run(block, nodes, terms, s).hold,
                  },
                  ...(old
                    ? [
                        {
                          name: t("Bản trước", "Previous"),
                          kind: "before" as const,
                          at: (s: number) => run(old.block, old.nodes, terms, s).pnl,
                        },
                      ]
                    : []),
                ]}
              />
            </Panel>
          )}
          {panel("parts") && (
            <Panel kind="parts" title={t("Tài sản / Nợ", "Assets / Debt")}>
              <ul className="strat-parts">
                {parts.map((p) => (
                  <li key={p.id} data-debt={p.value < 0}>
                    <span>{p.name}</span>
                    <b>{usd(p.value)}</b>
                    <i
                      style={{ "--w": (Math.abs(p.value) / largest) * 100 + "%" } as CSSProperties}
                      aria-hidden="true"
                    />
                  </li>
                ))}
              </ul>
              <p className="strat-sum">
                <span>{t("Giá trị ròng", "Net value")}</span>
                <b data-testid="desk-value">
                  {usd(now.equity)} <small>USDC</small>
                </b>
              </p>
            </Panel>
          )}
          {panel("shocks") && (
            <Panel kind="shocks" title={"Stress test"}>
              <table className="mini">
                <thead>
                  <tr>
                    <th scope="col">{many ? t("Biến động", "Move") : main}</th>
                    <th scope="col">{t("Giá trị ròng", "Net value")}</th>
                    <th scope="col">{t("PnL", "P&L")}</th>
                    <th scope="col">%</th>
                    {now.health !== null && <th scope="col">{"HF"}</th>}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.shock} data-now={Math.abs(r.shock - block.shock) < 0.05}>
                      <th scope="row">
                        <button type="button" onClick={() => move(r.shock)}>
                          {percent(r.shock)}
                        </button>
                      </th>
                      <td>{usd(r.equity)}</td>
                      <td data-sign={Math.sign(r.pnl)}>
                        <i
                          style={{ "--w": (Math.abs(r.pnl) / widest) * 100 + "%" } as CSSProperties}
                          aria-hidden="true"
                        />
                        {usd(r.pnl, true)}
                      </td>
                      <td>{percent(r.pnlPct)}</td>
                      {r.health !== null && (
                        <td data-bad={r.liquidated}>
                          {factor(r.health)}
                          {r.liquidated && <small> {t("thanh lý", "liquidated")}</small>}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </Panel>
          )}
          {panel("steps") && (
            <Panel kind="steps" title={t("Trình tự thực hiện", "Execution steps")}>
              <ol className="strat-steps">
                {nodes.slice(1).map((n) => (
                  <li key={n.id}>
                    <button type="button" onClick={() => choose(n.id)}>
                      {name(n)}
                    </button>
                    <p>
                      {n.kind !== "borrow" &&
                        n.kind !== "keep" &&
                        n.from.map((f) => (
                          <span key={f.id} data-sign="-1">
                            {"\u2212" + coin(f.amount, f.coin)}
                          </span>
                        ))}
                      {(n.kind === "borrow" || n.kind === "buy" || n.kind === "dca") && (
                        <span data-sign="1">{"+" + holds(n)}</span>
                      )}
                      {n.kind === "borrow" && (
                        <span data-sign="0">{t("nợ ", "owe ") + holds(n)}</span>
                      )}
                      {n.kind === "keep" && <span data-sign="0">{holds(n)}</span>}
                    </p>
                  </li>
                ))}
              </ol>
            </Panel>
          )}
        </div>
        <div className="strat-math">
          <button
            type="button"
            className="link"
            aria-expanded={math}
            onClick={() => setMath(!math)}
          >
            {t("Công thức và giả định", "Formulas and assumptions")}
          </button>
          {math && (
            <ul>
              <li>
                {t("PnL", "P&L")} ={" "}
                <code>
                  {usd(now.equity)} − {usd(now.start)} = {usd(now.pnl, true)}
                </code>
              </li>
              {now.health !== null && (
                <li>
                  {"Health factor"} ={" "}
                  <code>
                    {t("tài sản thế chấp × ", "collateral × ")}
                    {[
                      ...new Set(
                        nodes
                          .filter((n) => n.kind === "supply")
                          .map((n) => terms.counts[n.coin as Coin]),
                      ),
                    ].join(" / ")}{" "}
                    ÷ ({t("nợ ÷ ", "debt ÷ ")}
                    {[
                      ...new Set(
                        nodes
                          .filter((n) => n.kind === "borrow")
                          .map((n) => terms.owes[n.coin as Coin]),
                      ),
                    ].join(" / ")}
                    ) = {factor(now.health)}
                  </code>
                </li>
              )}
              {block.metrics.map((m, i) => (
                <li key={i}>
                  {m.label} = <code>{m.expr}</code>
                </li>
              ))}
              <li>
                {t(
                  "Chưa tính phí mạng, trượt giá và tiền phạt thanh lý. Lãi suất giữ nguyên suốt kỳ.",
                  "Leaves out network fees, slippage and the liquidation penalty. Rates stay the same throughout.",
                )}
                {nodes.some((n) => n.kind === "dca") &&
                  t(
                    " DCA mua đều khi giá đi thẳng tới kịch bản.",
                    " Repeated buys assume the price moves in a straight line to the scenario.",
                  )}
                {held(nodes).some((c) => c !== "XLM") &&
                  t(" Token kho bạc chưa gồm lợi suất.", " Treasury tokens leave out their yield.")}
                {pooled && block.fee === 0 && t(" Phí pool đang để 0.", " Pool fees are set to 0.")}
              </li>
            </ul>
          )}
        </div>
      </Fold>
    </div>
  );
}
