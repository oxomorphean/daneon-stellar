import type { CSSProperties } from "react";
import { useLanguage } from "@/lib/language";

/** How much of the money comes back: the filled part of the ring. */
export const Ring = ({ cost, limit }: { cost: number; limit: number }) => (
  <i
    className="kept-ring"
    aria-hidden="true"
    data-over={cost > limit}
    style={{ "--kept": Math.max(0, 100 - cost) } as CSSProperties}
  />
);

export type Bar = {
  key: number;
  size: string;
  /** Percent lost. Nothing when nobody buys. */
  cost?: number;
  text: string;
  label?: string;
};

/** One column for each size sold. The filled part comes back, the striped part is lost. */
export function KeptBars({
  bars,
  limit,
  at,
  pick,
}: {
  bars: Bar[];
  limit: number;
  at?: number;
  pick?: (key: number) => void;
}) {
  return (
    <ol className="kept-bars">
      {bars.map(({ key, size, cost, text, label }) => {
        const inside = (
          <>
            <i
              aria-hidden="true"
              data-over={cost === undefined || cost > limit}
              style={
                { "--kept": cost === undefined ? 0 : Math.max(0, 100 - cost) } as CSSProperties
              }
            />
            <b>{size}</b>
            <span>{text}</span>
          </>
        );
        return (
          <li key={key}>
            {pick ? (
              <button
                type="button"
                aria-pressed={key === at}
                aria-label={label}
                onClick={() => pick(key)}
              >
                {inside}
              </button>
            ) : (
              <div data-at={key === at}>{inside}</div>
            )}
          </li>
        );
      })}
    </ol>
  );
}

/** How much of the holding is sold by each day, if the usual trades keep coming. */
export function Days({
  first,
  total,
  days,
  show,
}: {
  first: number;
  total: number;
  /** Unknown while trades are counted. The place is kept, so nothing below moves later. */
  days?: number;
  show: (n: number) => string;
}) {
  const { t } = useLanguage();
  if (days === undefined)
    return (
      <ol className="exit-days" aria-hidden="true">
        {[0, 25, 50, 75, 100].map((n) => (
          <li key={n}>
            <i style={{ "--sold": 0 } as CSSProperties} />
            <b>…</b>
            <span>…</span>
          </li>
        ))}
      </ol>
    );
  const stops = [0, ...new Set([0.25, 0.5, 0.75, 1].map((s) => Math.max(1, Math.round(days * s))))];
  return (
    <ol className="exit-days">
      {stops.map((day) => {
        const sold = first + ((total - first) * day) / days;
        return (
          <li key={day}>
            <i aria-hidden="true" style={{ "--sold": (sold / total) * 100 } as CSSProperties} />
            <b>{show(sold >= 1000 ? Math.round(sold / 10) * 10 : sold)}</b>
            <span>{day ? t("Ngày ", "Day ") + day : t("Bây giờ", "Now")}</span>
          </li>
        );
      })}
    </ol>
  );
}
