import type { CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { TOKENS, type Token } from "@/lib/trade/tokens";

const two = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
  short = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

/** Four figures that matter, whatever the size of the price. */
export function px(n?: number | null) {
  if (n === undefined || n === null || !Number.isFinite(n)) return "—";
  return n >= 1000
    ? two.format(n)
    : n >= 1
      ? n.toFixed(4)
      : n.toFixed(Math.min(9, 3 - Math.floor(Math.log10(n || 1))));
}

export const compact = (n: number) =>
  n < 1000
    ? n < 1 && n > 0
      ? n.toPrecision(2)
      : two.format(n).replace(/\.00$/, "")
    : short.format(n);

export const signed = (n: number) =>
  (n > 0 ? "+" : n < 0 ? "\u2212" : "") + Math.abs(n).toFixed(2) + "%";

export function Change({ value }: { value: number | null | undefined }) {
  if (value === null || value === undefined) return <span className="change">—</span>;
  const flat = Math.abs(value) < 0.005;
  return (
    <span className="change" data-up={!flat && value > 0} data-down={!flat && value < 0}>
      {flat ? "0.00%" : signed(value)}
    </span>
  );
}

/** A mark drawn from the token code. No third-party image is loaded. */
export function Mark({ token, size = 34 }: { token: string; size?: number }) {
  const group = Object.hasOwn(TOKENS, token) ? TOKENS[token as Token].group : "defi";
  return (
    <i
      className="mark"
      data-group={group}
      style={{ "--s": size + "px" } as CSSProperties}
      aria-hidden="true"
    >
      {token.replace(/^y(?=[A-Z])/, "").slice(0, token.length > 4 ? 2 : 1)}
    </i>
  );
}

export function Spark({ points, up }: { points: number[]; up: boolean }) {
  if (points.length < 2) return <span className="spark" />;
  const low = Math.min(...points),
    high = Math.max(...points),
    y = (n: number) => (high === low ? 14 : 26 - ((n - low) / (high - low)) * 24);
  return (
    <svg
      className="spark"
      data-up={up}
      viewBox="0 0 100 28"
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      <path
        d={points
          .map(
            (p, i) =>
              (i ? "L" : "M") +
              ((i / (points.length - 1)) * 100).toFixed(1) +
              " " +
              y(p).toFixed(1),
          )
          .join("")}
      />
    </svg>
  );
}

export function Waiting({
  error,
  retry,
  rows = 4,
}: {
  error?: string;
  retry: () => void;
  rows?: number;
}) {
  const { t, locale } = useLanguage();
  if (error)
    return (
      <p className="waiting" role="alert">
        {localizedError(error, locale)}{" "}
        <button type="button" className="link" onClick={retry}>
          {t("Thử lại", "Try again")}
        </button>
      </p>
    );
  return (
    <div className="waiting-rows" role="status" aria-label={t("Đang lấy giá…", "Getting prices…")}>
      {Array.from({ length: rows }, (_, i) => (
        <i key={i} />
      ))}
    </div>
  );
}

export function Pills<T extends string | number>({
  label,
  value,
  options,
  pick,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string])[];
  pick: (value: T) => void;
}) {
  return (
    <div className="pills" role="group" aria-label={label}>
      {options.map(([v, text]) => (
        <button type="button" key={v} aria-pressed={v === value} onClick={() => pick(v)}>
          {text}
        </button>
      ))}
    </div>
  );
}
