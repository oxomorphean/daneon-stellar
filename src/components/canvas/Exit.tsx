import { useEffect, useMemo, useRef, useState, type MouseEvent, type ReactNode } from "react";
import type { BlockOf } from "@/lib/canvas/blocks";
import { pieces, type Panel, type Part } from "@/lib/exit/asked";
import { exitOf, floorOf } from "@/lib/exit/mirror";
import {
  between,
  biggest,
  MOST,
  most,
  outs,
  parts,
  passes,
  richer,
  split,
  waiting,
  type Out,
} from "@/lib/exit/sell";
import { useLanguage } from "@/lib/language";
import type { Token } from "@/lib/trade/tokens";
import { percent, usd } from "../sim/format";
import { px, Waiting } from "../trade/parts";
import { Stale } from "../trade/Stale";
import { FAST, useFeed } from "../trade/useFeed";
import { useAccount } from "../wallet/Account";
import { Missing, share, type Props } from "./blocks";
import { ExitSign } from "./ExitSign";
import { Days, KeptBars, Ring } from "./Kept";
import { Curve, Fold, Knob, show, tick, type Point } from "./parts";
import type { Draft, Market } from "./useCanvas";

type Exit = BlockOf<"exit">;

const brief = (n: number) => (n >= 100_000 ? tick(n) : show(n)),
  portion = (n: number) => (n < 0.0005 ? "0%" : share(n)),
  minus = (n: number) => (n < 0.0005 ? "0%" : "\u2212" + share(n));

/** One closer look at where a sale stops fitting. `open` means its quotes are on their way. */
function useCloser(
  { asset, unit, limit }: Exit,
  { all, open }: { all: Out[]; open: boolean },
  rate: number | null | undefined,
  /** When the quotes it refines arrived. */
  after: number | undefined,
  wait: number,
) {
  // About ten dollars, the sale the price comes from.
  const gap = open || !rate ? [] : between(all, limit, unit === "token" ? 10 / rate : 10),
    { data, error, at } = useFeed<"exit">(
      gap.length ? { kind: "exit", asset, unit, sizes: gap } : null,
      0,
      wait,
      after,
    );
  const more = useMemo(
    () => (data ? [...all, ...outs(data)].sort((a, b) => a.size - b.size) : all),
    [all, data],
  );
  return {
    all: more,
    // Quotes from two moments are never mixed into one answer.
    open: open || (gap.length > 0 && !error && (!data || at! < after!)),
    lost: gap.length > 0 && !!error,
  };
}

/** Live quotes for a sale and what fits its limit. The block and the chat read the same ones. */
function useExit(block: Exit, market: Market) {
  const { asset, amount, unit, limit } = block,
    whole = useFeed<"exit">(
      market.asked ? { kind: "exit", asset, unit, sizes: parts(amount), aquarius: true } : null,
      FAST,
      300,
    ),
    first = useMemo(() => (whole.data ? outs(whole.data) : []), [whole.data]),
    rate = whole.data?.rate;
  // The edge is asked for in smaller and smaller steps, so the largest size is a real quote and does not depend on how much is held.
  const one = useCloser(block, { all: first, open: false }, rate, whole.at, 300),
    two = useCloser(block, one, one.lost ? null : rate, whole.at, 0),
    three = useCloser(block, two, one.lost || two.lost ? null : rate, whole.at, 0);
  // Until the edge is found there is no answer, so no figure jumps. Newer quotes for the same question take over once theirs is found.
  const key = [asset, unit, amount, limit].join(),
    [last, settle] = useState<{ key: string; first: Out[]; all: Out[]; rate?: number | null }>(),
    searching = three.open;
  if (!searching && first.length && (last?.all !== three.all || last.key !== key))
    settle({ key, first, all: three.all, rate });
  const now = searching && last?.key === key ? last : { first, all: three.all, rate },
    held = now === last;
  return {
    whole,
    first: now.first,
    all: now.all,
    rate: now.rate,
    full: now.first.at(-1),
    best: biggest(now.all, limit),
    searching: searching && !held,
  };
}

/** The sentence, still in charge. Its words lead to the part they made, and its figures follow the screen. */
export function Asked({ block, named }: { block: Exit; named: (words: string) => string }) {
  const { t } = useLanguage(),
    to: Record<Exclude<Part, "past">, string> = {
      amount: t("Tới lượng đang giữ", "Go to the holding"),
      limit: t("Tới ngưỡng lỗ", "Go to the loss limit"),
      lead: t("Tới phần này tạo ra", "Go to the part this made"),
    };
  function light(event: MouseEvent<HTMLElement>, part: Part) {
    const at = event.currentTarget
      .closest("article")
      ?.querySelector<HTMLElement>('[data-part="' + part + '"]');
    at?.querySelector("input")?.focus({ preventScroll: true });
    at?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    at?.animate(
      [
        { boxShadow: "0 0 0 6px #FFD98F", background: "#FFF1D6" },
        { boxShadow: "0 0 0 6px transparent", background: "transparent" },
      ],
      { duration: 1400, easing: "ease-out" },
    );
  }
  return (
    <p className="asked">
      {pieces(block, show).map(({ text, part }, i) =>
        part === "past" ? (
          <s key={i}>{text}</s>
        ) : part ? (
          <button
            type="button"
            key={i}
            data-to={part}
            title={to[part]}
            onClick={(event) => light(event, part)}
          >
            {named(text)}
          </button>
        ) : (
          <span key={i}>{named(text)}</span>
        ),
      )}
    </p>
  );
}

const idle = { asked: false } as Market;

/** The answer in a sentence, for the chat. Once something else was asked, it stays as it was said. */
export function ExitFacts({ block, market, live }: { block: Exit; market: Market; live: boolean }) {
  const { t } = useLanguage(),
    { asset, limit } = block,
    { full, best, searching } = useExit(block, live ? market : idle),
    line = useRef<HTMLParagraphElement>(null),
    ready = !!full && !searching,
    [said, keep] = useState<string>();
  // The quotes arrive after the reply, so the thread moves down once more.
  useEffect(() => {
    const thread = line.current?.closest(".chat-thread");
    thread?.scrollTo({ top: thread.scrollHeight });
  }, [ready]);
  const words = live && full && !searching ? answer(full) : undefined;
  if (words && words !== said) keep(words);
  const text = words ?? (live ? undefined : said);
  return text ? (
    <p className="exit-said" ref={line} data-testid={live ? "exit-said" : undefined}>
      {text}
    </p>
  ) : null;
  function answer(full: Out) {
    const { got, cost } = most(full),
      there = !!richer(full),
      all =
        cost === undefined
          ? t(
              "Không ai mua hết " + show(full.sold) + " " + asset + " một lần.",
              "Nobody buys all " + show(full.sold) + " " + asset + " at once.",
            )
          : (there
              ? t("Bán hết một lần trên Aquarius mất ", "Selling it all on Aquarius loses ")
              : t("Bán hết một lần mất ", "Selling it all at once loses ")) +
            share(cost) +
            t(", còn ", ", leaving ") +
            show(got!) +
            " USDC.";
    return cost !== undefined && cost <= limit
      ? t(
          "Bán hết " + show(full.sold) + " " + asset + (there ? " trên Aquarius" : ""),
          "All " + show(full.sold) + " " + asset + " sells" + (there ? " on Aquarius" : ""),
        ) +
          t(" vẫn trong ngưỡng " + limit + "%, nhận ", " inside the " + limit + "% limit, for ") +
          show(got!) +
          " USDC."
      : (best
          ? t(
              "Trong ngưỡng " +
                limit +
                "%, bán ngay được " +
                show(best.sold) +
                " " +
                asset +
                ", nhận ",
              "Inside the " +
                limit +
                "% limit, " +
                show(best.sold) +
                " " +
                asset +
                " sells now for ",
            ) +
            show(best.got!) +
            " USDC. "
          : t(
              "Chưa có lượng nào vừa ngưỡng " + limit + "%. ",
              "No size fits the " + limit + "% limit. ",
            )) +
          // Laid out for a hurry, the block weighs two routes as well and may do better than one sale.
          (block.show[0] === "routes" ? "" : all);
  }
}

/** Selling a holding. The answer comes first, then the parts chosen for what the person wants. */
export function ExitBlock({
  block,
  market,
  change,
  refresh,
  add,
}: Props<"exit"> & { add: (block: Draft) => void }) {
  const { t } = useLanguage(),
    { asset, amount, unit, limit } = block,
    coin = unit === "token" ? asset : "USDC",
    key = [asset, unit, amount].join(),
    real = !!useAccount().tryOut;
  const [picked, pick] = useState<{ key: string; size: number }>(),
    { whole, first, all, rate: paid, full, best, searching } = useExit(block, market);
  const now = all.find((o) => picked?.key === key && o.size === picked.size) ?? full,
    inside = !!now && passes(now, limit),
    fits = !!full && passes(full, limit);
  // A smaller size that fits becomes the first sale.
  const lead = inside ? now : best,
    plan = full && !fits && !searching ? split(full, lead) : undefined;
  const paced = block.show.some((p) => p === "schedule" || p === "options"),
    pace = useFeed<"pace">(market.asked && paced ? { kind: "pace", asset } : null, 30_000);
  const newest = useFeed<"rest">(
      market.asked && plan
        ? {
            kind: "rest",
            asset: asset as Exclude<Token, "USDC">,
            amount: plan.left,
            past: plan.past,
          }
        : null,
      30_000,
      300,
    ),
    [kept, keep] = useState<{ key: string; data: NonNullable<typeof newest.data> }>(),
    question = [key, limit].join();
  // When the market moves, what is left changes a little and is asked for anew. The last answer stands until then.
  if (newest.data && newest.data !== kept?.data) keep({ key: question, data: newest.data });
  const before = plan && kept?.key === question ? kept.data : undefined,
    rest = { ...newest, data: newest.data ?? before, loading: newest.loading && !before };
  // The sliders stay while new quotes load, and so does the height above them, so nothing moves under the finger.
  const above = useRef(null as HTMLDivElement | null),
    [tall, setTall] = useState(0),
    move = (patch: Partial<Exit>, part: string) => {
      setTall(above.current?.offsetHeight ?? 0);
      change(patch, part);
    };
  const frame = (body: ReactNode, moving: boolean, more?: ReactNode) => (
    <div className="exit-block">
      <div key="above" ref={above} style={moving ? { minHeight: tall } : undefined}>
        {body}
      </div>
      {market.asked && (
        <div key="knobs" className="knobs">
          <div data-part="amount">
            <Knob
              label={t("Đang giữ", "Holding")}
              value={amount}
              min={Math.min(amount, 1e-7)}
              max={Math.min(MOST, amount * 2)}
              most={MOST}
              step={amount / 50}
              unit={coin}
              change={(n) => n > 0 && move({ amount: Number(n.toPrecision(6)) }, "amount")}
            />
          </div>
          <div data-part="limit">
            <Knob
              label={t("Ngưỡng lỗ", "Loss limit")}
              value={limit}
              min={0.1}
              max={20}
              step={0.1}
              unit="%"
              change={(n) => move({ limit: Number(n.toFixed(2)) }, "limit")}
            />
          </div>
        </div>
      )}
      {more}
    </div>
  );
  if (!whole.data)
    return frame(
      <Missing
        market={market}
        refresh={market.asked ? whole.retry : refresh}
        error={whole.error}
      />,
      !whole.error,
    );
  if (!full || !now)
    return frame(
      <p className="verdict" role="status" data-bad="true">
        {t("Không có người mua ", "No buyers for ") + asset}
      </p>,
      false,
    );
  const rate = paid!,
    left = Number(plan?.left ?? 0),
    wait = plan && rest.data && waiting(left, rate, rest.data, pace.data?.daily),
    urgent = block.show[0] === "routes";
  const lost = (cost?: number) => (cost === undefined ? "—" : minus(cost)),
    sum = (n: number) => usd(n) + " USDC";
  const days =
    wait?.days === undefined
      ? pace.loading
        ? "…"
        : t("chưa rõ bao lâu", "time unknown")
      : wait.days === Infinity
        ? t("30 ngày qua không ai mua bán", "no trades in 30 days")
        : wait.days > 365
          ? t("hơn một năm", "over a year")
          : t("ít nhất ", "at least ") + wait.days + t(" ngày", wait.days === 1 ? " day" : " days");

  // Out today is the better of one sale and two routes, so the answer waits for both.
  const away = plan && rest.data?.detour,
    pair = away && lead ? lead.got! + Number(away.received) : undefined,
    there = full.aqua ?? undefined,
    today = Math.max(full.got ?? 0, pair ?? 0, there?.got ?? 0),
    // Too much for Stellar's own exchange, but not for Aquarius.
    elsewhere = !fits && !!there && there.cost <= limit,
    gains = richer(full),
    asking = searching || (urgent && !!plan && rest.loading);
  const answer = asking
    ? t("Đang tìm đường bán…", "Finding the way out…")
    : fits
      ? t("Bán hết ngay ", "Sell all ") + show(full.sold) + " " + asset + t("", " now")
      : elsewhere
        ? t("Bán hết ngay trên Aquarius", "Sell it all on Aquarius now")
        : urgent
          ? !today
            ? t("Không ai mua hết ngay", "Nobody buys it all now")
            : t("Ra hết ngay còn ", "All out now: ") + show(today) + " USDC"
          : lead
            ? t("Bán ngay ", "Sell ") +
              show(lead.sold) +
              t(", chờ bán ", " now, leave ") +
              show(left) +
              t("", " waiting")
            : t("Chờ bán cả ", "Leave all ") + show(full.sold) + " " + asset + t("", " waiting");
  const sale = fits ? full : lead;
  const under = asking
    ? undefined
    : elsewhere
      ? [
          t("Nhận ", "Get ") + sum(there.got) + t(", mất ", ", losing ") + portion(there.cost),
          t(
            "Lệnh bên dưới dùng sàn gốc của Stellar, nơi ",
            "The orders below use Stellar’s own exchange, where ",
          ) +
            (lead
              ? t("chỉ " + show(lead.sold) + " vừa ngưỡng", "only " + show(lead.sold) + " fits")
              : t("chưa lượng nào vừa ngưỡng", "nothing fits")),
        ]
      : urgent && !fits
        ? [
            !!today &&
              t("Mất ", "Loses ") +
                portion(Math.max(0, (1 - today / (full.sold * rate)) * 100)) +
                (today === there?.got ? t(" trên Aquarius", " on Aquarius") : ""),
            t("Trong ngưỡng " + limit + "% ", "Inside the " + limit + "% limit ") +
              (lead
                ? t("chỉ bán được ", "only ") + show(lead.sold) + " " + asset + t("", " sells")
                : t("chưa bán được gì", "nothing sells")),
          ]
        : [
            sale
              ? t("Nhận ", "Get ") +
                sum(sale.got!) +
                t(" ngay, mất ", " now, losing ") +
                portion(sale.cost!)
              : t(
                  "Chưa có lượng nào vừa ngưỡng " + limit + "%",
                  "No size fits the " + limit + "% limit",
                ),
          ];

  const order = {
      type: "swap" as const,
      wide: true,
      side: "sell" as const,
      asset,
      pay: "USDC" as const,
    },
    low = asset.toLowerCase();
  // One wallet and one market copy per question. It stays through newer quotes for the same one, and even while they load.
  const offer = wait && !urgent ? { amount: plan!.left, price: wait.price } : undefined,
    soon = fits ? (inside ? now : full) : lead,
    ready = !searching && (fits || (urgent ? !!lead : !!offer));
  // With a real signature on offer, one button does both orders. The demo wallet steps in only without it.
  const act = real ? (
    <ExitSign
      key={[
        asset,
        unit,
        amount,
        limit,
        urgent,
        inside && picked?.key === key && picked.size,
      ].join()}
      plan={ready ? exitOf({ asset, full, all, first: soon, rate, limit, wait: offer }) : undefined}
      floor={offer && floorOf(full.sold, rate, limit)}
    />
  ) : searching ? null : (
    <div className="exit-acts">
      {sale && (
        <button
          type="button"
          className="act"
          onClick={() =>
            add({
              ...order,
              id: "sell_" + low,
              title: t("Bán ", "Sell ") + asset,
              amount: sale.sold,
            })
          }
        >
          {t("Đặt lệnh bán ", "Order: sell ") + show(sale.sold) + " " + asset}
        </button>
      )}
      {wait && !urgent && (
        <button
          type="button"
          className="act"
          data-quiet="true"
          onClick={() =>
            add({
              ...order,
              id: "wait_" + low,
              title: t("Chờ bán ", "Waiting to sell ") + asset,
              amount: left,
              price: wait.price,
            })
          }
        >
          {t("Đặt lệnh chờ ", "Limit order: ") + show(left) + " " + asset}
        </button>
      )}
    </div>
  );

  const row = (
    id: string,
    cost: number | undefined,
    name: string,
    note: string,
    got: string,
    tail: string,
  ) => (
    <li key={id} data-testid={id}>
      <Ring cost={cost ?? 100} limit={limit} />
      <p>
        <b>{name}</b>
        <span>{note}</span>
      </p>
      <p>
        <b>{got}</b>
        <span data-bad={cost === undefined || cost > limit}>{tail}</span>
      </p>
    </li>
  );
  const waitingFor = <Waiting error={rest.error} retry={rest.retry} rows={2} />,
    whole1 = t(
      "Bán hết một lần vẫn trong ngưỡng, không cần chia nhỏ.",
      "It all sells inside the limit, so there is nothing to spread out.",
    );
  const panel: Record<Panel, () => readonly [title: string, body: ReactNode]> = {
    sizes: () => {
      const sizes = [
        ...first.filter((o) => o !== best).slice(best ? -5 : -6),
        ...(best ? [best] : []),
      ].sort((a, b) => a.size - b.size);
      return [
        t("Bán một lần thì nhận lại bao nhiêu", "What comes back when sold at once"),
        <>
          <KeptBars
            limit={limit}
            at={now.size}
            pick={(size) => pick({ key, size })}
            bars={sizes.map((o) => ({
              key: o.size,
              size: brief(o.size),
              cost: o.cost,
              text: lost(o.cost),
              label:
                show(o.size) +
                " " +
                coin +
                ", " +
                (o.cost === undefined ? t("không có người mua", "no buyers") : share(o.cost)),
            }))}
          />
          <p className="exit-warn" data-bad={!inside}>
            <span data-testid="exit-got">
              {t("Bán ", "Sell ") +
                show(unit === "token" ? now.size : Number(now.sold.toPrecision(5))) +
                " " +
                asset +
                t(" một lần", " at once")}
              {now.got !== undefined && t(", nhận ", ", get ") + show(now.got) + " USDC"}
            </span>{" "}
            <b data-testid="exit-cost">
              {now.cost === undefined ? t("không bán được", "no buyers") : lost(now.cost)}
            </b>
          </p>
          {now.size === full.size && (
            <p
              className="exit-warn"
              data-testid="exit-aqua"
              data-bad={!!there && there.cost > limit}
            >
              {there ? (
                <>
                  {t("Aquarius trả ", "Aquarius pays ") + show(there.got) + " USDC"}{" "}
                  <b>{lost(there.cost)}</b>
                </>
              ) : full.aqua === null ? (
                t("Aquarius không có đường bán " + asset, "Aquarius has no route for " + asset)
              ) : (
                t("Aquarius chưa trả lời", "Aquarius did not answer")
              )}
            </p>
          )}
        </>,
      ];
    },
    routes: () => {
      const ways = [
        {
          id: "route-all",
          got: full.got,
          name: t("Bán hết một lần", "Sell it all at once"),
          note: full.path?.join(" → ") ?? t("không có đường nào", "no route"),
        },
        ...(pair !== undefined && pair > (full.got ?? 0)
          ? [
              {
                id: "route-pair",
                got: pair,
                name: t("Chia hai đường", "Split over two routes"),
                note: lead!.path!.join(" → ") + t(" và ", " and ") + away!.path.join(" → "),
              },
            ]
          : []),
        ...(there
          ? [
              {
                id: "route-aqua",
                got: there.got,
                name: t("Bán hết trên Aquarius", "Sell it all on Aquarius"),
                note: t("chỉ báo giá", "quote only"),
              },
            ]
          : []),
      ].sort((a, b) => (b.got ?? 0) - (a.got ?? 0));
      return [
        t("Các đường ra ngay lúc này", "Ways out right now"),
        <>
          <ul className="ways">
            {ways.map((w) => {
              const cost =
                w.got === undefined
                  ? undefined
                  : Math.max(0, (1 - w.got / (full.sold * rate)) * 100);
              return row(
                w.id,
                cost,
                w.name,
                w.note,
                w.got === undefined ? "—" : sum(w.got),
                lost(cost),
              );
            })}
            {!fits &&
              lead &&
              row(
                "route-inside",
                lead.cost,
                t("Chỉ bán phần vừa ngưỡng", "Only what fits the limit"),
                t("còn giữ ", "keeps ") + show(left) + " " + asset,
                sum(lead.got!),
                lost(lead.cost),
              )}
          </ul>
          {plan && !rest.data && waitingFor}
        </>,
      ];
    },
    schedule: () => [
      t("Bán dần theo ngày", "Sold over time"),
      fits ? (
        <p className="wallet-note">{whole1}</p>
      ) : !wait ? (
        <>
          {!rest.error && <Days first={0} total={1} show={brief} />}
          {waitingFor}
        </>
      ) : (
        <div data-testid="plan-wait">
          {pace.loading && <Days first={0} total={1} show={brief} />}
          {wait.days !== undefined && wait.days <= 365 && (
            <Days first={lead?.sold ?? 0} total={full.sold} days={wait.days} show={brief} />
          )}
          <ul className="ways">
            {row(
              "plan-rest",
              0,
              t("Chờ bán ", "Offer ") + show(left) + " " + asset,
              t("giá ", "at ") + px(wait.price) + " USDC, " + days,
              sum(wait.got),
              t("khi bán hết", "once all is sold"),
            )}
          </ul>
          {pace.loading && (
            <p className="wallet-note">
              {t("Đang đếm giao dịch 30 ngày qua…", "Counting 30 days of trades…")}
            </p>
          )}
          {!!pace.data?.daily && (
            <p className="wallet-note">
              {t(
                "Số ngày tính theo " +
                  usd(pace.data.daily) +
                  " USDC giao dịch mỗi ngày, trung bình 30 ngày.",
                "Days follow " + usd(pace.data.daily) + " USDC traded a day, a 30-day average.",
              )}
            </p>
          )}
        </div>
      ),
    ],
    options: () => {
      const worth = full.sold * rate,
        one = most(full),
        together = wait && (lead?.got ?? 0) + wait.got,
        trend =
          typeof pace.data?.trend === "number"
            ? percent(pace.data.trend)
            : pace.loading
              ? "…"
              : "—";
      const card = (
        id: string,
        name: string,
        got: string,
        cost: number | undefined,
        when: string,
        note: string,
      ) => (
        <li key={id} data-testid={id}>
          <b>{name}</b>
          <strong>{got}</strong>
          <dl>
            <div>
              <dt>{t("Mất", "Lost")}</dt>
              <dd data-bad={cost === undefined || cost > limit}>{lost(cost)}</dd>
            </div>
            <div>
              <dt>{t("Khi nào", "When")}</dt>
              <dd>{when}</dd>
            </div>
          </dl>
          <span>{note}</span>
        </li>
      );
      return [
        t("Đặt cạnh nhau", "Side by side"),
        <ul className="exit-cards" key="cards">
          {plan &&
            (together === undefined ? (
              <li key="wait">{waitingFor}</li>
            ) : (
              card(
                "option-parts",
                t("Bán dần", "Sell in parts"),
                sum(together),
                Math.max(0, (1 - together / worth) * 100),
                days,
                t("Cần có người mua ở giá chờ", "Needs buyers at the waiting price"),
              )
            ))}
          {card(
            "option-now",
            t("Bán hết ngay", "Sell it all now"),
            one.got === undefined ? "—" : sum(one.got),
            one.cost,
            t("ngay", "now"),
            gains
              ? t("trên Aquarius", "on Aquarius")
              : (full.path?.join(" → ") ?? t("không ai mua hết", "nobody buys it all")),
          )}
          {card(
            "option-hold",
            t("Giữ tiếp", "Keep holding"),
            "≈ " + sum(worth),
            0,
            t("chưa bán", "not sold"),
            t("Giá 90 ngày qua ", "Price over 90 days ") + trend,
          )}
        </ul>,
      ];
    },
  };
  const quote =
      block.because && !pieces(block, show).some((p) => p.part === "lead")
        ? block.because
        : undefined,
    curve = all.flatMap((o): Point[] => (o.got === undefined ? [] : [[o.size, o.got]]));
  return frame(
    <>
      <Stale at={whole.since} retry={whole.retry} />
      <div className="exit-answer" role="status" data-bad={urgent && !fits && !elsewhere}>
        <p data-testid="exit-answer">{answer}</p>
        {under && (
          <p>
            {under.filter(Boolean).join(". ")}
            <span>{"1 " + asset + " ≈ " + px(rate) + " USDC"}</span>
          </p>
        )}
        {!asking && !elsewhere && !urgent && gains && (
          <p data-testid="exit-there">
            {t("Aquarius mua hết, trả ", "Aquarius takes it all for ") +
              sum(gains.got) +
              t(", mất ", ", losing ") +
              portion(gains.cost)}
          </p>
        )}
      </div>
      {act}
      {block.show.map((name, i) => {
        const [title, body] = panel[name]();
        return (
          <section
            key={name}
            className="exit-part"
            aria-label={title}
            data-part={i ? undefined : "lead"}
            data-panel={name}
          >
            <h3>
              {title}
              {!i && quote && <q>{quote}</q>}
            </h3>
            {body}
          </section>
        );
      })}
    </>,
    asking || (!!plan && rest.loading),
    <Fold key="more">
      <div className="exit-more">
        <dl className="stats">
          <div>
            <dt>{t("Mất", "Lost")}</dt>
            <dd data-testid="exit-lost" data-bad={!inside}>
              {now.lost === undefined ? "—" : show(Number(now.lost.toFixed(2)))} <small>USDC</small>
            </dd>
          </div>
          <div>
            <dt>{t("Bán được trong ngưỡng", "Fits the limit")}</dt>
            <dd data-testid="exit-best">
              {best
                ? show(best.size)
                : searching
                  ? "…"
                  : all[0].cost === undefined
                    ? "0"
                    : "< " + show(all[0].size)}{" "}
              <small>{coin}</small>
            </dd>
          </div>
          <div>
            <dt>{t("Đường bán", "Route")}</dt>
            <dd className="exit-path">{now.path?.join(" → ") ?? "—"}</dd>
          </div>
        </dl>
        {curve.length > 1 && (
          <div className="tool-plot">
            <p>{t("USDC nhận được theo lượng bán", "USDC received by size sold")}</p>
            <Curve
              points={[[0, 0], ...curve]}
              label={t("USDC nhận được theo lượng bán", "USDC received by size sold")}
              x={(n) => show(n) + " " + coin}
              y={(n) => show(n) + " USDC"}
              axis={tick}
              at={now.size}
              zero
            />
          </div>
        )}
      </div>
      <p className="wallet-note">
        {t(
          "So với giá khi bán lượng nhỏ. Chữ ký chạy trên sàn và pool gốc của Stellar, giá Aquarius chỉ để so.",
          "Against the price of a small sale. Signing uses Stellar’s own exchange and pools. Aquarius is quoted to compare.",
        )}
        {!real &&
          asset !== "XLM" &&
          " " +
            t(
              "Testnet không có " + asset + ", nên lệnh chạy trong ví demo theo giá Mainnet.",
              "Testnet has no " + asset + ", so orders run in the demo wallet at Mainnet prices.",
            )}
      </p>
    </Fold>,
  );
}
