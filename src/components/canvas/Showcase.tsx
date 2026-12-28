import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import type { BlockOf } from "@/lib/canvas/blocks";
import { outs } from "@/lib/exit/sell";
import { lossOf, survey } from "@/lib/exit/survey";
import { breaking, build, run } from "@/lib/sim/desk";
import { factor, percent, price, usd } from "../sim/format";
import { ControlIcon } from "../strategy/ControlIcon";
import { FAST, useFeed } from "../trade/useFeed";
import { KeptBars } from "./Kept";
import { Knob } from "./parts";
import { cut, type Opening, type Scene } from "./scenes";
import { Graph } from "./Strategy";
import type { Market } from "./useCanvas";
import { useDesk } from "./useDesk";

const still = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

const TYPED = 2,
  SLIDE = 26;

/** The opening view: a sentence is typed, and its words fly out and become the interface. The same examples stand beside it in the chat. */
export function Showcase({ opening, market }: { opening: Opening; market: Market }) {
  const { t, locale } = useLanguage(),
    { play, shown, preview, pick } = opening,
    scene = play.samples[shown],
    [paused, pause] = useState(false);
  return (
    <section
      className="show"
      aria-label={t("Một câu biến thành giao diện", "A sentence becomes an interface")}
      onPointerEnter={() => pause(true)}
      onPointerLeave={() => pause(false)}
    >
      <Story
        key={shown + locale}
        scene={scene}
        market={market}
        paused={paused}
        next={() => preview((shown + 1) % play.samples.length)}
      />
      <button
        type="button"
        className="act"
        onFocus={() => pause(true)}
        onBlur={() => pause(false)}
        onClick={() => pick(shown)}
      >
        {t("Thử câu này", "Try this sentence")}
      </button>
    </section>
  );
}

function Story({
  scene,
  market,
  paused,
  next,
}: {
  scene: Scene;
  market: Market;
  paused: boolean;
  next: () => void;
}) {
  const {
      ask,
      cues,
      blocks: [block],
      acts,
    } = scene,
    parts = useMemo(() => cut(ask, cues), [ask, cues]),
    typing = Math.ceil(ask.length / TYPED),
    last = typing + cues.length + 2 + (block.type === "strategy" ? SLIDE : 0);
  const lanes =
    block.type === "strategy"
      ? block.legs.filter((l) => l.from.some((x) => x.id === "wallet")).length
      : 1;
  const [f, go] = useState(0),
    root = useRef<HTMLDivElement>(null),
    born = Math.max(0, Math.min(cues.length + 1, f - typing)),
    done = f >= last;
  // The pointer holds the finished picture still. What is being built still finishes.
  useEffect(() => {
    if (done && (paused || still())) return;
    const timer = setTimeout(
      () => {
        if (done) next();
        else go((n) => (still() ? last : n + 1));
      },
      done
        ? 3200
        : f < typing
          ? 42
          : f <= typing + cues.length
            ? 720
            : f === typing + cues.length + 1
              ? 1100
              : 38,
    );
    return () => clearTimeout(timer);
  }, [f, done, paused, last, typing, cues.length, next]);
  const visible = useMemo(() => new Set(cues.slice(0, born).flatMap((c) => c.makes)), [cues, born]);
  useLayoutEffect(() => {
    const cue = cues[born - 1],
      word = root.current?.querySelector('[data-word="' + (born - 1) + '"]');
    if (!cue || !word || still()) return;
    const from = word.getBoundingClientRect(),
      made = root.current!.querySelector<HTMLElement>(".show-made")!,
      scale = made.getBoundingClientRect().width / made.offsetWidth;
    for (const [i, id] of cue.makes.entries()) {
      const piece = root.current!.querySelector('[data-piece="' + id + '"]'),
        to = piece?.getBoundingClientRect();
      if (to)
        piece!.animate(
          [
            {
              opacity: 0,
              transform:
                "translate(" +
                (from.x + from.width / 2 - to.x - to.width / 2) / scale +
                "px," +
                (from.y + from.height / 2 - to.y - to.height / 2) / scale +
                "px) scale(.25)",
            },
            { opacity: 1, offset: 0.3 },
            { opacity: 1, transform: "none" },
          ],
          {
            duration: 760,
            delay: i * 110,
            fill: "backwards",
            easing: "cubic-bezier(.3,.7,.2,1.04)",
          },
        );
    }
  }, [born, cues]);
  // The whole picture always fits: it is drawn at one width and scaled to the room that is left.
  const [size, resize] = useState({ fit: 1, wide: 900, tall: 0 });
  useLayoutEffect(() => {
    const el = root.current!,
      ask = el.firstElementChild as HTMLElement,
      made = el.querySelector<HTMLElement>(".show-made")!;
    const measure = () => {
      const wide = el.clientWidth >= 560 ? 900 : lanes > 3 ? 540 : 400,
        room = el.clientHeight - ask.offsetHeight - parseFloat(getComputedStyle(el).rowGap);
      made.style.width = wide + "px";
      const tall = made.offsetHeight,
        fit = Math.min(1.08, el.clientWidth / wide, Math.max(120, room) / tall);
      resize((old) =>
        Math.abs(old.fit - fit) < 0.002 && old.wide === wide && old.tall === tall
          ? old
          : { fit, wide, tall },
      );
    };
    const watch = new ResizeObserver(measure);
    [el, ask, made].forEach((e) => watch.observe(e));
    measure();
    return () => watch.disconnect();
  }, [lanes]);
  const props = { visible, result: born > cues.length };
  return (
    <div className="show-story" ref={root} inert>
      <p className="show-ask" data-typing={f < typing} aria-hidden="true">
        {parts.map(({ at, text, cue }, i) => {
          const now = text.slice(0, Math.max(0, f * TYPED - at)),
            rest = text.slice(now.length);
          return (
            <span key={i} data-word={cue} data-lit={cue !== undefined && cue < born}>
              {now}
              <i>{rest}</i>
            </span>
          );
        })}
      </p>
      <div className="show-fit" style={{ height: size.tall * size.fit }}>
        <div
          className="block show-made"
          data-type={block.type}
          data-on={born > 0}
          style={{ width: size.wide, transform: "translateX(-50%) scale(" + size.fit + ")" }}
        >
          <header>
            <h2>{block.title}</h2>
          </header>
          {block.type === "strategy" ? (
            <Desk
              block={block}
              market={market}
              shock={Math.round(
                (acts[0].move?.[1] ?? 0) *
                  Math.max(0, Math.min(1, (f - typing - cues.length - 2) / SLIDE)),
              )}
              {...props}
            />
          ) : (
            <Exit {...props} market={market} />
          )}
        </div>
      </div>
    </div>
  );
}

type Made = { visible: Set<string>; result: boolean };

const USDY = {
  kind: "exit" as const,
  asset: "USDY" as const,
  unit: "USDC" as const,
  sizes: survey.sizes.map(String),
};

function Exit({ visible, result, market }: Made & { market: Market }) {
  const { t } = useLanguage(),
    off = (id: string) => ({ "data-piece": id, "data-off": !visible.has(id) });
  // Quotes of this moment. The dated survey stands in until they arrive, and says so.
  const { data } = useFeed<"exit">(market.asked ? USDY : null, FAST),
    live = useMemo(
      () => (data?.rows.length === survey.sizes.length ? outs(data) : undefined),
      [data],
    ),
    day = new Date(survey.at).toLocaleDateString("en-GB", { timeZone: "UTC" });
  return (
    <div className="show-exit">
      <div {...off("bars")}>
        <h3>{t("Bán một lần thì nhận lại bao nhiêu", "What comes back when sold at once")}</h3>
        <KeptBars
          limit={1}
          at={10_000}
          bars={survey.sizes.map((size, i) => {
            const cost = live ? live[i].cost : lossOf("USDY", size);
            return {
              key: size,
              size: size.toLocaleString("en-US"),
              cost,
              text:
                cost === undefined
                  ? t("Không ai mua", "No buyers")
                  : "\u2212" + cost.toFixed(1) + "%",
            };
          })}
        />
        <small data-testid="show-source">
          {live
            ? t(
                "Giá USDY trên Stellar lúc này, tính theo USDC",
                "Live USDY quotes on Stellar, in USDC",
              )
            : t("USDY tính theo USDC, Mainnet ", "USDY in USDC, Mainnet ") + day}
        </small>
      </div>
      <div className="show-side">
        <div {...off("hold")}>
          <Knob
            label={t("Đang giữ", "Holding")}
            value={10_000}
            min={0}
            max={20_000}
            step={1}
            unit="USDY"
            change={() => {}}
          />
        </div>
        <div {...off("limit")}>
          <Knob
            label={t("Ngưỡng lỗ", "Loss limit")}
            value={1}
            min={0}
            max={10}
            step={1}
            unit="%"
            change={() => {}}
          />
        </div>
        <ul className="show-result" data-off={!result}>
          <li>
            <ControlIcon name="check" size={16} />
            {t("Bán ngay phần vừa ngưỡng", "Sell what fits the limit now")}
          </li>
          <li>
            <ControlIcon name="check" size={16} />
            {t("Phần còn lại chờ giá", "Leave the rest waiting at a price")}
          </li>
          <li>
            <span className="act">{t("Một chữ ký", "One signature")}</span>
          </li>
        </ul>
      </div>
    </div>
  );
}

function Desk({
  block,
  market,
  shock,
  visible,
  result,
}: Made & { block: BlockOf<"strategy">; market: Market; shock: number }) {
  const { t } = useLanguage(),
    { terms, priced } = useDesk(market, block),
    { amount, asset, legs } = block,
    nodes = useMemo(() => build({ amount, asset, legs }, terms), [amount, asset, legs, terms]),
    now = run(block, nodes, terms, shock),
    fail = breaking(block, nodes, terms);
  return (
    <div className="strat">
      <Graph
        id="g-show"
        nodes={nodes}
        now={now}
        receipts={[]}
        active={[]}
        visible={visible}
        pick={() => {}}
      />
      <div className="show-result" data-off={!result}>
        <dl className="strat-kpi">
          <div data-lead="true">
            <dt>
              {t("PnL", "P&L")}{" "}
              <small>{t("giá ", "price ") + (shock ? percent(shock) : "0%")}</small>
            </dt>
            <dd data-sign={Math.sign(now.pnl)}>
              {usd(now.pnl, true)} <small>USDC</small>
            </dd>
          </div>
          {now.health !== null && (
            <div>
              <dt>Health factor</dt>
              <dd>{factor(now.health)}</dd>
            </div>
          )}
          {fail && (
            <div>
              <dt>{t("Giá thanh lý", "Liquidation price")}</dt>
              <dd>{price(fail.price)}</dd>
            </div>
          )}
        </dl>
        <div className="show-knob">
          <Knob
            label={t("Nếu giá đổi", "If the price moves")}
            value={shock}
            min={-60}
            max={60}
            step={1}
            unit="%"
            change={() => {}}
          />
          <small>
            {priced
              ? t("Giá Stellar lúc này", "Live Stellar prices")
              : t("Giá mẫu", "Sample prices")}
          </small>
        </div>
      </div>
    </div>
  );
}
