import { useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import type { Series } from "@/lib/trade/types";
import { px, signed } from "./parts";

/** Several tokens from one starting point. Each line keeps its colour and is named with its result. */
export function Lines({ series }: { series: Series }) {
  const { locale } = useLanguage(),
    area = useRef<HTMLDivElement>(null),
    [at, setAt] = useState<number>();
  const lines = series.lines
    .filter((l) => l.rows.length > 1)
    .map((l) => ({
      asset: l.asset,
      index: series.lines.indexOf(l),
      rows: l.rows.map(([d, p]) => [d, (p / l.rows[0][1] - 1) * 100, p] as const),
    }));
  if (!lines.length) return <p className="waiting">—</p>;
  const days = lines.flatMap((l) => l.rows.map((r) => r[0])),
    values = lines.flatMap((l) => l.rows.map((r) => r[1])),
    left = Math.min(...days),
    right = Math.max(...days),
    high = Math.max(0, ...values),
    low = Math.min(0, ...values),
    span = high - low || 1;
  const x = (n: number) => ((n - left) / (right - left || 1)) * 100,
    y = (n: number) => 96 - ((n - low) / span) * 92,
    date = (n: number) =>
      new Date(n).toLocaleDateString(locale === "vi" ? "vi-VN" : "en-GB", {
        day: "numeric",
        month: "numeric",
        timeZone: "UTC",
      });
  const pick = (rows: readonly (readonly [number, number, number])[], n: number) =>
    rows.reduce((b, r) => (Math.abs(r[0] - n) < Math.abs(b[0] - n) ? r : b));
  const when = at ?? right;
  return (
    <figure className="lines">
      <ul>
        {[...lines]
          .sort((a, b) => pick(b.rows, when)[1] - pick(a.rows, when)[1])
          .map((l) => {
            const r = pick(l.rows, when);
            return (
              <li key={l.asset} data-line={l.index}>
                <i aria-hidden="true" />
                <b>{l.asset}</b>
                <span>{signed(r[1])}</span>
                <small>{px(r[2])}</small>
              </li>
            );
          })}
        <li>
          <small>{date(when)}</small>
        </li>
      </ul>
      <div className="lines-plot">
        <div
          ref={area}
          role="img"
          aria-label={lines.map((l) => l.asset + " " + signed(l.rows.at(-1)![1])).join(", ")}
          onPointerMove={(event) => {
            const b = area.current!.getBoundingClientRect();
            setAt(
              left + Math.min(1, Math.max(0, (event.clientX - b.left) / b.width)) * (right - left),
            );
          }}
          onPointerLeave={() => setAt(undefined)}
        >
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
            <path className="curve-zero" d={"M0 " + y(0) + "H100"} />
            {lines.map((l) => (
              <path
                key={l.asset}
                data-line={l.index}
                d={l.rows
                  .map((r, i) => (i ? "L" : "M") + x(r[0]).toFixed(2) + " " + y(r[1]).toFixed(2))
                  .join("")}
              />
            ))}
          </svg>
          {at !== undefined && <i className="curve-rule" style={{ left: x(at) + "%" }} />}
          <span className="c-tick" style={{ top: y(high) + "%" }}>
            {signed(high)}
          </span>
          <span className="c-tick" style={{ top: y(low) + "%" }}>
            {signed(low)}
          </span>
        </div>
      </div>
      <figcaption>
        <span>{date(left)}</span>
        <span>{date(right)}</span>
      </figcaption>
    </figure>
  );
}
