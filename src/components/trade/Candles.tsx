import { useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import type { Candle, Frame } from "@/lib/trade/types";
import { compact, px, signed } from "./parts";

const PLOT = 80;

/** Rising candles are hollow and falling ones are filled, so direction never rests on colour alone. */
export function Candles({ rows, frame, quote }: { rows: Candle[]; frame: Frame; quote: string }) {
  const { t, locale } = useLanguage(),
    area = useRef<HTMLDivElement>(null),
    [at, setAt] = useState<number>();
  if (rows.length < 2)
    return <p className="waiting">{t("Chưa đủ giao dịch để vẽ.", "Not enough trades to draw.")}</p>;
  // Thin markets print stray fills that would flatten everything else. The scale follows the middle 88% of opens
  // and closes plus the last price. What falls outside is cut at the edge, and O H L C still gives its figures.
  const bodies = rows.flatMap((r) => [r[1], r[4]]).sort((a, b) => a - b),
    last = rows.at(-1)!,
    cut = Math.floor(bodies.length * 0.06),
    top = Math.max(bodies[bodies.length - 1 - cut], last[4]),
    bottom = Math.min(bodies[cut], last[4]),
    pad = (top - bottom || top * 0.02) * 0.18,
    high = top + pad,
    low = Math.max(bottom - pad, bottom * 0.5);
  const step = 100 / rows.length,
    most = Math.max(...rows.map((r) => r[5]), 1e-9),
    y = (n: number) => Math.min(PLOT, Math.max(0, PLOT - ((n - low) / (high - low)) * PLOT)),
    x = (i: number) => (i + 0.5) * step;
  const f = (n: number) => n.toFixed(3);
  const draw = (up: boolean) => {
    let wick = "",
      body = "",
      bars = "";
    rows.forEach(([, o, h, l, c, v], i) => {
      if (c >= o !== up) return;
      const w = step * 0.34,
        a = y(Math.max(o, c)),
        b = Math.max(y(Math.min(o, c)), a + 0.35),
        cx = x(i);
      wick += "M" + f(cx) + " " + f(y(h)) + "V" + f(a) + "M" + f(cx) + " " + f(b) + "V" + f(y(l));
      body += "M" + f(cx - w) + " " + f(a) + "H" + f(cx + w) + "V" + f(b) + "H" + f(cx - w) + "Z";
      const t0 = 100 - (v / most) * 16;
      bars += "M" + f(cx - w) + " 100V" + f(t0) + "H" + f(cx + w) + "V100Z";
    });
    return (
      <g data-up={up}>
        <path className="c-vol" d={bars} />
        <path className="c-wick" d={wick} />
        <path className="c-body" d={body} />
      </g>
    );
  };
  const mean = rows.map((_, i) =>
    i < 19 ? undefined : rows.slice(i - 19, i + 1).reduce((s, r) => s + r[4], 0) / 20,
  );
  const line = mean
    .map((m, i) =>
      m === undefined ? "" : (mean[i - 1] === undefined ? "M" : "L") + f(x(i)) + " " + f(y(m)),
    )
    .join("");
  const now = rows[Math.min(at ?? rows.length - 1, rows.length - 1)],
    lang = locale === "vi" ? "vi-VN" : "en-GB";
  const stamp = (n: number, full = false) =>
    new Date(n).toLocaleString(
      lang,
      frame === "1d"
        ? { day: "numeric", month: "numeric", ...(full && { year: "numeric" }) }
        : full || frame === "4h"
          ? { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" }
          : { hour: "2-digit", minute: "2-digit" },
    );
  const marks = [0, 0.25, 0.5, 0.75, 1].map((k) => low + (high - low) * k),
    times = [0, 0.25, 0.5, 0.75].map((k) => Math.floor(k * rows.length));
  return (
    <figure className="candles">
      <p className="ohlc">
        <time>{stamp(now[0], true)}</time>
        {(
          [
            ["O", now[1]],
            ["H", now[2]],
            ["L", now[3]],
            ["C", now[4]],
          ] as const
        ).map(([k, v]) => (
          <span key={k}>
            {k} <b>{px(v)}</b>
          </span>
        ))}
        <span className="change" data-up={now[4] >= now[1]} data-down={now[4] < now[1]}>
          {signed((now[4] / now[1] - 1) * 100)}
        </span>
        <span>
          Vol <b>{compact(now[5])}</b> {quote}
        </span>
        <span className="ma">{t("TB 20 nến", "MA 20")}</span>
      </p>
      <div
        ref={area}
        className="candle-plot"
        role="img"
        aria-label={
          t("Biểu đồ nến. Giá cuối ", "Candle chart. Last price ") + px(last[4]) + " " + quote
        }
        onPointerMove={(event) => {
          const b = area.current!.getBoundingClientRect();
          setAt(
            Math.min(
              rows.length - 1,
              Math.max(0, Math.floor(((event.clientX - b.left) / b.width) * rows.length)),
            ),
          );
        }}
        onPointerLeave={() => setAt(undefined)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          {marks.map((m) => (
            <path key={m} className="c-grid" d={"M0 " + f(y(m)) + "H100"} />
          ))}
          {draw(true)}
          {draw(false)}
          <path className="c-ma" d={line} />
          <path className="c-last" d={"M0 " + f(y(last[4])) + "H100"} />
        </svg>
        {at !== undefined && <i className="curve-rule" style={{ left: x(at) + "%" }} />}
        {marks.map((m) => (
          <span key={m} className="c-tick" style={{ top: y(m) + "%" }}>
            {px(m)}
          </span>
        ))}
        <b className="c-tag" data-up={last[4] >= last[1]} style={{ top: y(last[4]) + "%" }}>
          {px(last[4])}
        </b>
      </div>
      <figcaption>
        {times.map((i) => (
          <span key={i} style={{ left: x(i) + "%" }}>
            {stamp(rows[i][0])}
          </span>
        ))}
      </figcaption>
    </figure>
  );
}
