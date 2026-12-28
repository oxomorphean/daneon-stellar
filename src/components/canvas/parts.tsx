import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent,
  type ReactNode,
} from "react";
import { useLanguage } from "@/lib/language";
import { ControlIcon } from "../strategy/ControlIcon";

const grouped = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 }),
  cents = new Intl.NumberFormat("en-US", { maximumFractionDigits: 2 }),
  fine = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 4 });

/** Enough digits to read, never a rounded zero. */
export function show(n: number) {
  if (!Number.isFinite(n)) return "—";
  const size = Math.abs(n);
  return (
    (n < 0 && size >= 5e-7 ? "\u2212" : "") +
    (size >= 10_000 ? grouped : size >= 1 || size < 5e-7 ? cents : fine).format(size)
  );
}

const brief = new Intl.NumberFormat("en-US", { notation: "compact", maximumSignificantDigits: 3 });

export const tick = (n: number) =>
  Math.abs(n) >= 1000 ? brief.format(n).replace("-", "\u2212") : show(Number(n.toPrecision(3)));

export const withUnit = (n: number, unit: string) =>
  show(n) + (unit.startsWith("%") ? unit : unit ? " " + unit : "");

/** One value, dragged or typed. Typing reaches as far as `most`, past the end of the slider. */
export function Knob({
  label,
  value,
  min,
  max,
  most = max,
  step: pace,
  unit,
  live,
  change,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  most?: number;
  step: number;
  unit: string;
  live?: string;
  change: (value: number) => unknown;
}) {
  const { t } = useLanguage(),
    [typed, setTyped] = useState<string>(),
    [note, setNote] = useState<string>(),
    [held, hold] = useState<{ value: number; low: number; high: number; step: number }>();
  // A slider whose ends follow its value would jump back under the finger, so the ends stay put while it is dragged.
  const { low, high, step } =
    held && Math.abs(value - held.value) <= Math.abs(value) * 1e-4
      ? held
      : { low: Math.min(min, value), high: Math.max(max, value), step: pace };
  function commit() {
    const words = typed?.replaceAll(",", "").trim(),
      n = Number(words);
    setTyped(undefined);
    if (!words) return;
    if (Number.isFinite(n) && n >= min && n <= most) {
      if (n !== value) change(n);
    } else
      setNote(
        min > 0 && n <= 0
          ? t("Phải lớn hơn 0", "Must be above 0")
          : t("Nhập từ ", "Enter ") + show(min) + t(" đến ", " to ") + show(most),
      );
  }
  return (
    <div className="knob" style={{ "--at": (value - low) / (high - low || 1) } as CSSProperties}>
      <span>
        {label}
        {live && <em>{live}</em>}
      </span>
      <span className="knob-value">
        <input
          inputMode="decimal"
          aria-label={label + (unit ? ", " + unit : "")}
          value={typed ?? show(value).replace("\u2212", "-")}
          size={Math.max(2, (typed ?? show(value)).length)}
          onFocus={(event) => {
            setNote(undefined);
            event.target.select();
          }}
          onChange={(event) => setTyped(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") event.currentTarget.blur();
            if (event.key === "Escape") setTyped(undefined);
          }}
        />
        {unit}
      </span>
      <input
        type="range"
        aria-label={label}
        aria-valuetext={withUnit(value, unit)}
        min={low}
        max={high}
        step={step}
        value={value}
        onChange={(event) => {
          const n = Number(event.target.value);
          setNote(undefined);
          hold({ value: n, low, high, step });
          change(n);
        }}
      />
      {note && (
        <small className="knob-note" role="alert">
          {note}
        </small>
      )}
    </div>
  );
}

export type Point = readonly [x: number, y: number];

/** One line. Point at it to read a value, or drag along it when it drives an input. */
export function Curve({
  points,
  label,
  x,
  y,
  axis = y,
  at,
  pick,
  zero,
}: {
  points: Point[];
  label: string;
  x: (n: number) => string;
  y: (n: number) => string;
  axis?: (n: number) => string;
  at?: number;
  pick?: (x: number) => void;
  zero?: boolean;
}) {
  const area = useRef<HTMLDivElement>(null),
    [hover, setHover] = useState<number>();
  const clean = points.filter((p) => Number.isFinite(p[1]));
  if (clean.length < 2) return <p className="curve-none">—</p>;
  const left = points[0][0],
    right = points.at(-1)![0],
    ys = clean.map((p) => p[1]);
  let low = Math.min(...ys, ...(zero ? [0] : [])),
    high = Math.max(...ys, ...(zero ? [0] : []));
  if (low === high) {
    low -= Math.abs(low) * 0.1 || 1;
    high += Math.abs(high) * 0.1 || 1;
  }
  const px = (n: number) => ((n - left) / (right - left)) * 100,
    py = (n: number) => 100 - ((n - low) / (high - low)) * 100;
  const near = (n: number) =>
    clean.reduce((best, p) => (Math.abs(p[0] - n) < Math.abs(best[0] - n) ? p : best));
  const mark = hover !== undefined ? near(hover) : at !== undefined ? near(at) : undefined;
  const line = clean
      .map((p, i) => (i ? "L" : "M") + px(p[0]).toFixed(2) + " " + py(p[1]).toFixed(2))
      .join(""),
    floor = zero ? py(0) : 100;
  function read(event: PointerEvent) {
    const box = area.current!.getBoundingClientRect();
    return left + Math.min(1, Math.max(0, (event.clientX - box.left) / box.width)) * (right - left);
  }
  return (
    <figure className="curve" data-pick={!!pick}>
      <div
        ref={area}
        role="img"
        aria-label={
          label +
          ". " +
          x(clean[0][0]) +
          ": " +
          y(clean[0][1]) +
          ". " +
          x(clean.at(-1)![0]) +
          ": " +
          y(clean.at(-1)![1])
        }
        onPointerDown={(event) => {
          if (pick && event.button === 0) {
            event.currentTarget.setPointerCapture(event.pointerId);
            pick(read(event));
          }
        }}
        onPointerMove={(event) => {
          const n = read(event);
          setHover(n);
          if (pick && event.buttons === 1) pick(n);
        }}
        onPointerLeave={() => setHover(undefined)}
      >
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
          <path
            className="curve-fill"
            d={
              line +
              "L" +
              px(clean.at(-1)![0]) +
              " " +
              floor +
              "L" +
              px(clean[0][0]) +
              " " +
              floor +
              "Z"
            }
          />
          {zero && low < 0 && <path className="curve-zero" d={"M0 " + floor + "H100"} />}
          <path className="curve-line" d={line} />
        </svg>
        {mark && (
          <>
            <i className="curve-rule" style={{ left: px(mark[0]) + "%" }} />
            <i className="curve-dot" style={{ left: px(mark[0]) + "%", top: py(mark[1]) + "%" }} />
            <p
              className="curve-tip"
              data-side={px(mark[0]) > 60}
              style={{ left: px(mark[0]) + "%" }}
            >
              <b>{y(mark[1])}</b> {x(mark[0])}
            </p>
          </>
        )}
        <span className="curve-high">{axis(high)}</span>
        <span className="curve-low">{axis(low)}</span>
      </div>
      <figcaption>
        <span>{x(left)}</span>
        <span>{x(right)}</span>
      </figcaption>
    </figure>
  );
}

/** What a long wait is doing right now. `done` holds the finished steps, each with a link when it reached the ledger. */
export function Progress({ steps, done }: { steps: string[]; done: ReactNode[] }) {
  const { t } = useLanguage(),
    [seconds, setSeconds] = useState(0),
    at = done.length;
  useEffect(() => {
    const timer = setInterval(() => setSeconds((n) => n + 1), 1000);
    return () => clearInterval(timer);
  }, []);
  return (
    <>
      <ol className="progress" aria-label={t("Tiến trình", "Progress")}>
        {steps.map((label, i) => (
          <li
            key={label}
            data-state={i < at ? "done" : i === at ? "active" : "waiting"}
            aria-current={i === at ? "step" : undefined}
          >
            <i aria-hidden="true">{i < at && <ControlIcon name="check" size={13} />}</i>
            <span>{label}</span>
            {i < at
              ? done[i]
              : i === at && (
                  <small aria-hidden="true">
                    {seconds}
                    {t(" giây", "s")}
                  </small>
                )}
          </li>
        ))}
      </ol>
      <p className="visually-hidden" role="status">
        {steps[at]}
      </p>
    </>
  );
}

/** Everything past the answer itself. It opens on request, so a block starts with one thing to look at. */
export function Fold({ open: first = false, children }: { open?: boolean; children: ReactNode }) {
  const { t } = useLanguage(),
    [open, setOpen] = useState(first);
  return (
    <div className="fold">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? t("Thu gọn", "Less") : t("Chi tiết", "Details")}
      </button>
      {open && children}
    </div>
  );
}
