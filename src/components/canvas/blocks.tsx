import { useMemo, useState, type CSSProperties } from "react";
import { useLanguage, type Translate } from "@/lib/language";
import { balance, deriveStrategyRunStatus, type DemoInput } from "@/lib/demo/ledger";
import { localizedError } from "@/lib/localized-error";
import {
  formulas,
  liveNames,
  pricedIn,
  priceNames,
  toolEnv,
  type BlockOf,
} from "@/lib/canvas/blocks";
import { most, outs, richer } from "@/lib/exit/sell";
import type { HistoryData } from "@/lib/market/types";
import { formatted, units } from "@/lib/payments/amount";
import {
  breakingPoints,
  CUSHION,
  maxLtv,
  outcome,
  resolve,
  safeLtv,
  shockTable,
  waysOut,
  type Loan,
  type Way,
} from "@/lib/sim/loan";
import { checkPlan, type Plan } from "@/lib/strategy/schema";
import { ForecastLine, useForecast } from "../forecast/Forecast";
import { factor, percent, price, usd } from "../sim/format";
import { Sky } from "../sim/Sky";
import { Checkout } from "../strategy/Checkout";
import { useStrategyLanguage } from "../strategy/copy";
import { demoMessage } from "../strategy/demoCopy";
import { DiagramFrame, toneOf } from "../strategy/Diagram";
import { StepIcon } from "../strategy/StepIcon";
import { useDemoWallet, type DemoWallet } from "../strategy/useDemoWallet";
import { useMarket, useRead } from "../strategy/useMarket";
import { BookPanel } from "../trade/Book";
import { Candles } from "../trade/Candles";
import { Lines } from "../trade/Lines";
import { MarketTable, order } from "../trade/Market";
import { marketFor } from "../trade/Orders";
import { Change, Pills, px, Waiting } from "../trade/parts";
import { Reserves } from "../trade/Reserves";
import { Ticket } from "../trade/Ticket";
import { Stale } from "../trade/Stale";
import { FAST, useFeed } from "../trade/useFeed";
import { useAccount } from "../wallet/Account";
import type { Token } from "@/lib/trade/tokens";
import { Curve, Knob, show, tick, withUnit, type Point } from "./parts";
import type { Market } from "./useCanvas";
import { usePrices } from "./useDesk";

export type Props<
  T extends
    | Parameters<typeof toolEnv>[0]["type"]
    | "loan"
    | "exit"
    | "compare"
    | "price"
    | "rates"
    | "plan"
    | "market"
    | "token"
    | "swap",
> = {
  block: BlockOf<T>;
  market: Market;
  change: (patch: object, key?: string) => boolean;
  refresh: () => void;
};

/** Almost everything is not everything: 100% is kept for exactly that. */
export const share = (n: number) =>
  (Math.abs(n) < 1
    ? n.toFixed(3).replace(/0$/, "")
    : (n < 100 ? Math.min(n, 99.99) : n).toFixed(2)) + "%";

export function Missing({
  market,
  refresh,
  error,
}: {
  market: Market;
  refresh: () => void;
  error?: string;
}) {
  const { t, locale } = useLanguage();
  if (market.asked && !error)
    return (
      <p className="block-wait" role="status">
        {t("Đang lấy giá…", "Getting prices…")}
      </p>
    );
  return (
    <p className="block-wait" role={error ? "alert" : undefined}>
      {error && localizedError(error, locale)}{" "}
      <button type="button" className="link" onClick={refresh}>
        {error ? t("Thử lại", "Try again") : t("Lấy giá thật", "Use live prices")}
      </button>
    </p>
  );
}

const loanOf = ({ xlm, ltv, debt, use, loops, days, shock }: BlockOf<"loan">): Loan => ({
  xlm,
  ltv,
  debt,
  use,
  loops,
  days,
  shock,
  lossPct: 10,
});

/** Ways out of the loan at the price on screen. */
function Rescue({ ways, price: at }: { ways: Way[]; price: number }) {
  const { t } = useLanguage(),
    names = {
      repay: t("Trả bằng USDC có sẵn", "Repay with USDC on hand"),
      sell: t("Bán bớt thế chấp để trả", "Sell part of the collateral"),
      close: t("Đóng khoản vay", "Close the loan"),
    };
  return (
    <section className="ways" aria-label={t("Lối thoát", "Ways out")}>
      <h3>
        {t("Lối thoát", "Ways out")} <small>XLM {price(at)}</small>
      </h3>
      {!ways.length ? (
        <p>
          {t(
            "Thế chấp không đủ trả nợ ở giá này.",
            "The collateral does not cover the debt at this price.",
          )}
        </p>
      ) : (
        <ul>
          {ways.map((w) => (
            <li key={w.kind} data-testid={"way-" + w.kind}>
              <p>
                <b>{names[w.kind]}</b>
                <span>
                  {w.rounds === null
                    ? t(
                        "Khoản vay quá sát, cần thêm USDC trước",
                        "Too close to liquidation, add USDC first",
                      )
                    : w.rounds > 1
                      ? w.rounds + t(" lượt rút, bán, trả", " rounds: withdraw, sell, repay")
                      : w.rounds
                        ? t("Rút, bán, trả", "Withdraw, sell, repay")
                        : t("Không bán XLM", "No XLM sold")}
                </span>
              </p>
              <p>
                <b>{w.xlm ? "\u2212" + show(w.xlm) + " XLM" : "\u2212" + show(w.usdc) + " USDC"}</b>
                <span>
                  {w.health === null
                    ? t("còn ", "keeps ") + show(w.left) + " XLM"
                    : "HF " + factor(w.health)}
                </span>
              </p>
            </li>
          ))}
        </ul>
      )}
      <p className="wallet-note">
        {t("Chưa tính trượt giá khi bán.", "Slippage on the sale is not included.")}
      </p>
    </section>
  );
}

export function LoanBlock({ block, market, change }: Props<"loan">) {
  const { t } = useLanguage(),
    terms = market.now.terms;
  const rescue = block.show.includes("rescue"),
    resolved = resolve(loanOf(block), terms);
  // A loan to get out of is read as it stands today, with no interest added ahead of time.
  const position = rescue ? { ...resolved, days: 0 } : resolved,
    now = outcome(position, terms),
    { liquidation } = breakingPoints(position, terms),
    cap = maxLtv(terms);
  const exposed = now.health !== null && (position.over || now.health < CUSHION),
    safe = exposed && block.debt === undefined ? safeLtv(position, terms) : 0;
  const knobs = {
    shock: (
      <Knob
        key="shock"
        label={t("Biến động XLM", "XLM move")}
        value={block.shock}
        min={-90}
        max={100}
        step={1}
        unit="%"
        change={(shock) => change({ shock }, "shock")}
      />
    ),
    ltv: (
      <Knob
        key="ltv"
        label={"LTV"}
        value={Number(position.ltv.toFixed(1))}
        min={0}
        max={cap}
        step={1}
        unit="%"
        change={(ltv) => change({ ltv, debt: undefined }, "ltv")}
      />
    ),
    xlm: (
      <Knob
        key="xlm"
        label={t("Thế chấp", "Collateral")}
        value={block.xlm}
        min={1}
        max={Math.max(100_000, block.xlm * 2)}
        step={100}
        unit="XLM"
        change={(xlm) => change({ xlm }, "xlm")}
      />
    ),
    loops: (
      <Knob
        key="loops"
        label={t("Số vòng", "Loops")}
        value={block.loops}
        min={1}
        max={6}
        step={1}
        unit=""
        change={(loops) => change({ loops: Math.round(loops) }, "loops")}
      />
    ),
    days: (
      <Knob
        key="days"
        label={t("Kỳ hạn", "Term")}
        value={block.days}
        min={1}
        max={365}
        step={1}
        unit=""
        change={(days) => change({ days: Math.round(days) }, "days")}
      />
    ),
  };
  const scene = block.show.includes("scene");
  return (
    <div className="loan-block" data-scene={scene}>
      {scene && (
        <Sky
          now={now}
          start={block.xlm * terms.price}
          spot={terms.price}
          liquidation={liquidation}
          move={(shock) => change({ shock }, "shock")}
        />
      )}
      <div>
        <p className="verdict" role="status" data-bad={now.liquidated || exposed}>
          {position.over
            ? t("Vượt hạn mức vay", "Over Blend’s limit")
            : now.liquidated
              ? t("Bị thanh lý", "Liquidated")
              : exposed
                ? t("Sát mức thanh lý", "Close to liquidation")
                : t("An toàn", "Safe")}
        </p>
        {block.show.includes("numbers") && (
          <dl className="stats">
            {!rescue && (
              <div>
                <dt>{t("PnL", "P&L")}</dt>
                <dd data-testid="pnl" data-bad={now.pnl < 0}>
                  {usd(now.pnl, true)} <small>USDC</small>
                </dd>
              </div>
            )}
            <div>
              <dt>{t("Giá thanh lý", "Liquidation price")}</dt>
              <dd>
                {liquidation ? price(liquidation.price) : "—"}{" "}
                {liquidation && <small>{percent(liquidation.shock)}</small>}
              </dd>
            </div>
            <div>
              <dt>{"Health factor"}</dt>
              <dd data-testid="health" data-bad={now.liquidated}>
                {now.health === null ? "∞" : factor(now.health)}
              </dd>
            </div>
            <div>
              <dt>{t("Khoản vay", "Loan")}</dt>
              <dd>
                {usd(now.debt)} <small>USDC</small>
              </dd>
            </div>
          </dl>
        )}
        <div className="knobs">
          {block.controls.filter((c) => !rescue || c !== "days").map((c) => knobs[c])}
        </div>
        {safe > 0 && safe < block.ltv && (
          <button type="button" className="act" onClick={() => change({ ltv: safe })}>
            {t("Giảm vay còn " + safe + "%", "Borrow " + safe + "% instead")}
          </button>
        )}
      </div>
      {rescue && now.debt > 0 && (
        <Rescue
          ways={waysOut(now.collateral / now.price, now.debt, now.price, terms)}
          price={now.price}
        />
      )}
      {block.show.includes("shocks") && (
        <table className="mini">
          <thead>
            <tr>
              <th scope="col">XLM</th>
              <th scope="col">{t("PnL", "P&L")}</th>
              <th scope="col">{"HF"}</th>
            </tr>
          </thead>
          <tbody>
            {shockTable(position, terms).map((row) => (
              <tr key={row.shock} data-now={Math.abs(row.shock - now.shock) < 0.05}>
                <th scope="row">
                  <button type="button" onClick={() => change({ shock: row.shock })}>
                    {percent(row.shock)}
                  </button>
                </th>
                <td>{usd(row.pnl, true)}</td>
                <td data-bad={row.liquidated}>
                  {row.health === null ? "∞" : factor(row.health)}
                  {row.liquidated && " " + t("thanh lý", "liquidated")}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}

export function CompareBlock({ block, market, change, refresh }: Props<"compare">) {
  const { t } = useLanguage(),
    { assets, amount } = block;
  // At most five tokens, each with a reader of its own, so the order of hooks never changes.
  const query = (i: number) =>
    market.asked && assets[i]
      ? {
          kind: "exit" as const,
          asset: assets[i],
          unit: "USDC" as const,
          sizes: [String(amount)],
          aquarius: true as const,
        }
      : null;
  const reads = [
    useFeed<"exit">(query(0), FAST, 300),
    useFeed<"exit">(query(1), FAST, 300),
    useFeed<"exit">(query(2), FAST, 300),
    useFeed<"exit">(query(3), FAST, 300),
    useFeed<"exit">(query(4), FAST, 300),
  ];
  if (!market.asked) return <Missing market={market} refresh={refresh} />;
  const rows = assets
    .map((asset, i) => ({
      asset,
      error: reads[i].error,
      retry: reads[i].retry,
      known: !!reads[i].data,
      since: reads[i].since,
      out: reads[i].data && outs(reads[i].data!)[0],
    }))
    .map((r) => ({ ...r, paid: r.out && most(r.out), there: !!r.out && !!richer(r.out) }))
    .sort((x, y) => (x.paid?.cost ?? Infinity) - (y.paid?.cost ?? Infinity) || 0);
  const top = Math.max(...rows.map((r) => r.paid?.cost ?? 0), 1e-9),
    failed = rows.filter((r) => r.error && !r.known),
    since = rows.flatMap((r) => r.since ?? []);
  return (
    <div>
      <Stale
        at={since.length ? Math.min(...since) : undefined}
        retry={() => rows.forEach((r) => r.retry())}
      />
      <ul className="bars">
        {rows.map(({ asset, paid, there, known, error }) => (
          <li key={asset} data-testid={"bar-" + asset}>
            <b>{asset}</b>
            <span className="bar">
              <i
                style={
                  {
                    "--w":
                      (paid?.cost === undefined ? 0 : Math.max(0.6, (paid.cost / top) * 100)) + "%",
                  } as CSSProperties
                }
              />
            </span>
            <span>
              {!known ? (
                error ? (
                  "!"
                ) : (
                  "…"
                )
              ) : paid?.cost === undefined ? (
                t("Không có người mua", "No buyers")
              ) : (
                <>
                  <b>{share(paid.cost)}</b>{" "}
                  <small>
                    {"\u2212" + show(Number(paid.lost!.toFixed(2)))} USDC
                    {there && ", Aquarius"}
                  </small>
                </>
              )}
            </span>
          </li>
        ))}
      </ul>
      {rows.some((r) => r.out && r.out.aqua === undefined) && (
        <p className="wallet-note">
          {t(
            "Aquarius chưa trả lời, giá trên là sàn gốc của Stellar.",
            "Aquarius did not answer. These are Stellar’s own exchange.",
          )}
        </p>
      )}
      {failed.length > 0 && (
        <Missing
          market={market}
          refresh={() => failed.forEach((r) => r.retry())}
          error={failed[0].error}
        />
      )}
      <div className="knobs">
        <Knob
          label={t("Giá trị bán", "Worth sold")}
          value={amount}
          min={10}
          max={Math.max(50_000, amount)}
          step={10}
          unit="USDC"
          change={(n) => change({ amount: Math.max(1, Number(n.toFixed(2))) }, "amount")}
        />
      </div>
    </div>
  );
}

const dayPills = [30, 60, 90, 180] as const;

export function PriceBlock({ block, market, change, refresh }: Props<"price">) {
  const { t, locale } = useLanguage(),
    { assets, days } = block,
    hourly = assets.length === 1 && assets[0] === "XLM" && days !== 180;
  const reading = useRead<HistoryData>(
    market.asked && hourly ? { kind: "history", assets: [], days } : null,
    market.version,
  );
  const feed = useFeed<"series">(
    market.asked && !hourly ? ({ kind: "series", assets, days } as never) : null,
  );
  const line = feed.data?.lines[0]?.rows;
  const points = useMemo(
    () =>
      hourly
        ? reading.data?.prices
            .filter((_, i, all) => i % Math.ceil(all.length / 240) === 0 || i === all.length - 1)
            .map(([at, p]): Point => [at, Number(p)])
        : line,
    [reading.data, hourly, line],
  );
  const date = (n: number) =>
    new Date(n).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-GB", {
      day: "numeric",
      month: "numeric",
    });
  const move =
      points && points.length > 1 ? (points.at(-1)![1] / points[0][1] - 1) * 100 : undefined,
    last = hourly && market.real ? market.now.xlm_price : points?.at(-1)?.[1];
  const pills = (
    <Pills
      label={t("Khoảng thời gian", "Period")}
      value={days}
      options={dayPills.map((d) => [d, d + t(" ngày", "d")] as const)}
      pick={(d) => change({ days: d })}
    />
  );
  if (assets.length > 1)
    return (
      <div>
        <div className="price-head">{pills}</div>
        {feed.data ? (
          <Lines series={feed.data} />
        ) : market.asked ? (
          <Waiting error={feed.error} retry={feed.retry} rows={5} />
        ) : (
          <Missing market={market} refresh={refresh} />
        )}
      </div>
    );
  return (
    <div>
      <div className="price-head">
        <p className="big">
          {px(last)} <small>USDC</small>
        </p>
        {move !== undefined && <Change value={move} />}
        {pills}
      </div>
      {points && points.length > 1 ? (
        <Curve points={points} label={t("Giá ", "Price of ") + assets[0]} x={date} y={px} />
      ) : (
        <Missing
          market={market}
          refresh={hourly ? refresh : market.asked ? feed.retry : refresh}
          error={hourly ? reading.error : feed.error}
        />
      )}
    </div>
  );
}

export function RatesBlock({ market, refresh }: Props<"rates">) {
  const feed = useFeed<"earn">(market.asked ? { kind: "earn" } : null, 60_000);
  if (!feed.data)
    return (
      <Missing market={market} refresh={market.asked ? feed.retry : refresh} error={feed.error} />
    );
  return <Reserves earn={feed.data} />;
}

/** A token opened from a table: its candles, and an order ticket beside them. */
export const tokenBlocks = (asset: Token, t: (vi: string, en: string) => string) => [
  { id: "chart_" + asset.toLowerCase(), type: "token", title: asset + " / USDC", asset },
  {
    id: "order_" + asset.toLowerCase(),
    type: "swap",
    title: t("Mua ", "Buy ") + asset,
    asset,
    amount: 100,
  },
];

type Opens = { open: (token: Token) => void };

export function MarketBlock({ block, market, change, refresh, open }: Props<"market"> & Opens) {
  const feed = useFeed<"board">(market.asked ? { kind: "board" } : null, FAST),
    { assets, sort, down, count } = block;
  if (!feed.data)
    return (
      <Missing market={market} refresh={market.asked ? feed.retry : refresh} error={feed.error} />
    );
  const rows = order(
    feed.data.rows.filter((r) => !assets.length || assets.includes(r.code)),
    sort,
    down,
  ).slice(0, assets.length || count);
  return (
    <>
      <Stale at={feed.since} retry={feed.retry} />
      <MarketTable
        board={feed.data}
        rows={rows}
        sort={sort}
        down={down}
        pick={(key) => change({ sort: key, down: key === sort ? !down : true })}
        open={open}
      />
    </>
  );
}

const frameNames = [
  ["15m", "15m"],
  ["1h", "1H"],
  ["4h", "4H"],
  ["1d", "1D"],
] as const;

export function TokenBlock({ block, market, change, refresh }: Props<"token">) {
  const { t } = useLanguage(),
    { asset, quote, frame, view } = block;
  const board = useFeed<"board">(market.asked ? { kind: "board" } : null, FAST),
    feed = useFeed<"candles">(
      market.asked && view === "chart" ? ({ kind: "candles", asset, quote, frame } as never) : null,
      60_000,
    ),
    book = useFeed<"book">(
      market.asked && view === "book" ? ({ kind: "book", asset, quote } as never) : null,
      5_000,
    );
  const row = board.data?.rows.find((r) => r.code === asset),
    spot = row?.price ?? (quote === "USDC" ? feed.data?.rows.at(-1)?.[4] : undefined);
  if (!market.asked) return <Missing market={market} refresh={refresh} />;
  return (
    <div>
      <Stale at={board.since} retry={board.retry} />
      <div className="price-head">
        <p className="big">
          {px(spot)} <small>USDC</small>
        </p>
        <Change value={row?.day} />
        <Pills
          label={t("Xem", "View")}
          value={view}
          options={[
            ["chart", t("Nến", "Candles")],
            ["book", t("Sổ lệnh", "Book")],
          ]}
          pick={(v) => change({ view: v })}
        />
      </div>
      {view === "chart" ? (
        <>
          <Pills
            label={t("Khung giờ", "Interval")}
            value={frame}
            options={frameNames}
            pick={(f) => change({ frame: f })}
          />
          {feed.data ? (
            <Candles
              key={asset + quote + frame}
              rows={feed.data.rows}
              frame={frame}
              quote={quote}
            />
          ) : (
            <Waiting error={feed.error} retry={feed.retry} rows={6} />
          )}
        </>
      ) : book.data ? (
        <BookPanel book={book.data} quote={quote} asset={asset} />
      ) : (
        <Waiting error={book.error} retry={book.retry} rows={8} />
      )}
    </div>
  );
}

export function SwapBlock({
  block,
  market,
  change,
  refresh,
  portfolio,
}: Props<"swap"> & { portfolio: () => void }) {
  // Typing passes through states like "" or "0." that a stored block must not hold.
  const [typed, setTyped] = useState<string>(),
    { asset, side, pay, want } = block;
  const board = useFeed<"board">(market.asked ? { kind: "board" } : null, FAST),
    now = marketFor(board.data, asset, asset === "XLM" ? "USDC" : pay),
    // The table takes a few seconds on a cold start. The plain prices come sooner.
    { prices } = usePrices(market.asked && !!want && asset !== "XLM", [asset]),
    xlm = market.real ? market.now.xlm_price : undefined,
    usd = asset === "XLM" ? xlm : prices?.[asset],
    unit = asset === "XLM" || pay === "USDC" ? 1 : xlm,
    soon = usd && unit ? usd / unit : now,
    // The first price heard sets the cost, so the amount does not move while it is being read.
    [first, setFirst] = useState<{ pay: string; price: number }>();
  if (want && soon && first?.pay !== pay) setFirst({ pay, price: soon });
  const rate = block.price ?? (first?.pay === pay ? first.price : undefined),
    cost = want && rate ? Math.max(1e-7, want * rate) : undefined,
    plain = want
      ? cost
        ? String(Number(cost.toFixed(cost < 1 ? 7 : 2)))
        : ""
      : String(Number(block.amount.toFixed(7)));
  if (!market.asked) return <Missing market={market} refresh={refresh} />;
  return (
    <Ticket
      key={asset + (block.price ?? "")}
      asset={asset}
      market={now}
      order={{ side, pay, amount: typed ?? plain, price: block.price }}
      portfolio={portfolio}
      change={(patch) => {
        if (patch.amount !== undefined) {
          setTyped(patch.amount);
          const n = Number(patch.amount);
          if (n > 0) change({ ...patch, amount: n, want: undefined }, "amount");
          else if (patch.side) change({ side: patch.side, want: undefined });
        } else change(patch);
      }}
    />
  );
}

export const planOf = ({ capital, asset, steps }: BlockOf<"plan">): Plan =>
  checkPlan({ capital, asset, steps, widgets: [] });

/** What keeps the demo wallet from running this plan, and the one way past it. */
function planTrouble(wallet: DemoWallet, plan: Plan, t: Translate) {
  const fault = wallet.issue ?? wallet.fault,
    done = wallet.run?.steps.length ?? 0,
    held = wallet.book ? balance(wallet.book.inventory, plan.asset) : 0n;
  const reset = {
    label: t("Làm mới ví, xóa lịch sử demo", "Reset wallet and demo history"),
    act: () => void wallet.manage("reset", wallet.raw),
  };
  if (wallet.conflict)
    return {
      text: t("Ví còn một lượt đang dở.", "The wallet has an unfinished run."),
      label: t("Đóng lượt đó", "Close it"),
      act: () => void wallet.manage("close", wallet.raw),
    };
  if (fault) return { text: demoMessage(fault, t), ...(wallet.fault && reset) };
  if (wallet.book && !done && held < units(plan.capital))
    return {
      text:
        t("Ví demo chỉ còn ", "The demo wallet only has ") +
        formatted(held) +
        " " +
        plan.asset +
        ".",
      ...reset,
    };
}

export function PlanBlock({
  block,
  market,
  change,
  refresh,
  openPortfolio,
}: Props<"plan"> & { openPortfolio: () => void }) {
  const { t } = useLanguage(),
    { title, copy } = useStrategyLanguage();
  const plan = useMemo(() => planOf(block), [block]);
  const { settlement } = useAccount(),
    wallet = useDemoWallet(plan),
    [signing, setSigning] = useState(false);
  const data = useMarket(plan, market.asked, market.version, wallet.pinned),
    { drawing } = data;
  const input: DemoInput = { plan, market: market.asked, drawing, live: data.live },
    over = !!wallet.run && deriveStrategyRunStatus(wallet.run) === "completed",
    trouble = planTrouble(wallet, plan, t);
  const estimate = useForecast(drawing, data.fees);
  const loose = plan.steps
    .map((s, i) => ({ s, i }))
    .filter(({ s }) => !s.parent && s.size.endsWith("%"));
  const fixed = plan.steps.some((s) => !s.parent && !s.size.endsWith("%"));
  const used = loose.reduce((sum, { s }) => sum + parseFloat(s.size), 0);
  const issue = drawing.issues[0];
  /** Shares stay within the whole. When one grows past what is free, the others give way in proportion. */
  function weigh(index: number, wanted: number) {
    const rest = loose.filter(({ i }) => i !== index),
      others = rest.reduce((sum, { s }) => sum + parseFloat(s.size), 0);
    const share = Math.round(Math.min(wanted, 100 - rest.length)),
      whole = used >= 99.99,
      room = whole ? 100 - share : Math.min(others, 100 - share - (fixed ? 1 : 0));
    const next = new Map([[index, share]]);
    let left = room;
    rest.forEach(({ s, i }, at) => {
      const n =
        at === rest.length - 1
          ? left
          : Math.max(
              1,
              Math.min(
                left - (rest.length - 1 - at),
                Math.round((parseFloat(s.size) / others) * room),
              ),
            );
      next.set(i, n);
      left -= n;
    });
    return change(
      {
        steps: block.steps.map((old, i) =>
          next.has(i) ? { ...old, size: Number(next.get(i)!.toFixed(2)) + "%" } : old,
        ),
      },
      "step" + index,
    );
  }
  return (
    <div>
      <DiagramFrame
        drawing={drawing}
        label={t("Phân bổ vốn", "Allocation")}
        loading={data.readingRates}
        renderCard={(node) => (
          <div
            className="flow-card"
            data-node={node.id}
            data-tone={node.id ? toneOf(node, drawing) : undefined}
            data-source={!node.id}
          >
            {node.id > 0 && (
              <i aria-hidden="true">
                <StepIcon node={node} />
              </i>
            )}
            <span>{node.id ? title(node) : t("Ví của bạn", "Your wallet")}</span>
            <b>
              {node.id
                ? node.input === undefined
                  ? "?"
                  : formatted(node.input) + " " + node.source
                : formatted(node.output ?? 0n) + " " + node.asset}
            </b>
          </div>
        )}
      />
      <ForecastLine forecast={estimate} />
      {loose.length > 0 && (
        <div className="knobs">
          {loose.map(({ s, i }) => (
            <Knob
              key={i}
              label={title(drawing.nodes[i + 1])}
              value={parseFloat(s.size)}
              min={1}
              max={100 - (loose.length - 1) - (fixed ? 1 : 0)}
              step={1}
              unit="%"
              change={(n) => weigh(i, n)}
            />
          ))}
        </div>
      )}
      {issue && !data.readingRates && (
        <p className="block-wait" role="status">
          {copy(issue.issue ?? "")}
        </p>
      )}
      {issue && !market.asked && (
        <button type="button" className="link" onClick={refresh}>
          {t("Lấy giá thật", "Use live prices")}
        </button>
      )}
      {trouble && !signing && (
        <p className="review-alert" role="alert">
          {trouble.text}{" "}
          {trouble.label && (
            <button type="button" className="link" onClick={trouble.act}>
              {trouble.label}
            </button>
          )}
        </p>
      )}
      <button
        type="button"
        className="act"
        disabled={data.readingRates || wallet.busy}
        onClick={() => setSigning(true)}
      >
        {over ? t("Xem biên nhận", "View receipt") : t("Xem lại và ký", "Review and sign")}
      </button>
      {over && (
        <button
          type="button"
          className="link plan-again"
          disabled={wallet.busy}
          onClick={() => void wallet.manage("close", wallet.raw)}
        >
          {t("Ký lại từ đầu", "Sign again")}
        </button>
      )}
      {signing && (
        <Checkout
          wallet={wallet}
          input={input}
          settlement={settlement}
          start={() => void wallet.start(input)}
          close={() => setSigning(false)}
          openPortfolio={openPortfolio}
        />
      )}
    </div>
  );
}

export function ToolBlock({ block, market, change, refresh }: Props<"tool">) {
  const { t } = useLanguage(),
    [open, setOpen] = useState(false);
  const wanted = useMemo(() => pricedIn(block), [block]),
    feed = usePrices(market.asked, wanted),
    real = market.real && feed.priced;
  const env = toolEnv(
      block,
      feed.prices
        ? { ...market.now, desk: { ...market.now.desk, prices: feed.prices } }
        : market.now,
    ),
    runs = useMemo(() => formulas(block), [block]),
    plot = block.plot;
  const axis = plot && block.inputs.find((i) => i.key === plot.x)!;
  const points = axis
    ? Array.from({ length: 81 }, (_, i): Point => {
        const x = axis.min + ((axis.max - axis.min) * i) / 80;
        return [x, runs.at(-1)!({ ...env, [axis.key]: x })];
      })
    : [];
  function set(key: string, value: number) {
    const input = block.inputs.find((i) => i.key === key)!,
      step = input.step ?? (input.max - input.min) / 100;
    const snapped = Number(
      (Math.round((value - input.min) / step) * step + input.min).toPrecision(10),
    );
    change(
      {
        inputs: block.inputs.map((i) =>
          i.key === key ? { ...i, value: Math.min(i.max, Math.max(i.min, snapped)) } : i,
        ),
      },
      key,
    );
  }
  // Figures from sample prices would pass for live ones.
  if (wanted.length && !feed.priced)
    return (
      <Missing
        market={market}
        refresh={market.asked ? feed.retry : refresh}
        error={
          feed.loading ? undefined : (feed.error ?? "No verified response. Refresh to try again.")
        }
      />
    );
  return (
    <div className="tool-block" data-plot={!!plot}>
      <div>
        <dl className="stats">
          {block.outputs.map((o, i) => {
            const n = runs[i](env);
            return (
              <div key={i} data-lead={!i}>
                <dt>{o.label}</dt>
                <dd data-bad={n < 0}>
                  {show(n)} <small>{o.unit}</small>
                </dd>
              </div>
            );
          })}
        </dl>
        <div className="knobs">
          {block.inputs.map((i) => (
            <Knob
              key={i.key}
              label={i.label}
              value={env[i.key]}
              min={i.min}
              max={i.max}
              step={i.step ?? (i.max - i.min) / 100}
              unit={i.unit}
              live={typeof i.value === "string" && real ? t("giá thật", "live") : undefined}
              change={(n) =>
                change(
                  {
                    inputs: block.inputs.map((old) =>
                      old.key === i.key ? { ...old, value: n } : old,
                    ),
                  },
                  i.key,
                )
              }
            />
          ))}
        </div>
      </div>
      {plot && axis && (
        <div className="tool-plot">
          <p>{plot.label}</p>
          <Curve
            points={points}
            label={plot.label}
            x={(n) => withUnit(n, axis.unit)}
            y={(n) => withUnit(n, plot.unit)}
            axis={tick}
            at={env[axis.key]}
            pick={(n) => set(axis.key, n)}
            zero
          />
        </div>
      )}
      <div className="formula">
        <button type="button" className="link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {t("Công thức", "Formulas")}
        </button>
        {open && (
          <ul>
            {block.outputs.map((o, i) => (
              <li key={i}>
                {o.label} ={" "}
                <code>
                  {block.inputs
                    .reduce(
                      (s, input) =>
                        s.replace(
                          new RegExp("\\b" + input.key + "\\b", "g"),
                          "[" + input.label + "]",
                        ),
                      o.expr,
                    )
                    .replace(
                      new RegExp(
                        "\\b(" + [...liveNames, ...priceNames.keys()].join("|") + ")\\b",
                        "g",
                      ),
                      "[$1]",
                    )}
                </code>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
