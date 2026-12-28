import { useRef, type CSSProperties } from "react";
import { HIGH, LOW, type Break, type Outcome } from "@/lib/sim/loan";
import { useLanguage } from "@/lib/language";
import { percent, price } from "./format";

// Falls get most of the height, because that is where a loan breaks.
const high = 8,
  level = 28,
  low = 88;

const place = (shock: number) =>
  shock >= 0 ? level - (shock / HIGH) * (level - high) : level + (shock / LOW) * (low - level);

const shockAt = (y: number) =>
  y <= level ? ((level - y) / (level - high)) * HIGH : ((y - level) / (low - level)) * LOW;

/** The sun is the XLM price. The horizon is the price at which Blend sells the collateral. */
export function Sky({
  now,
  start,
  spot,
  liquidation,
  move,
}: {
  now: Outcome;
  start: number;
  spot: number;
  liquidation: Break | null;
  move: (shock: number) => void;
}) {
  const { t } = useLanguage();
  const sky = useRef<HTMLDivElement>(null),
    drag = useRef<number | null>(null);
  const horizon =
    liquidation && liquidation.shock >= LOW ? place(Math.min(HIGH, liquidation.shock)) : 100;
  // The disc keeps the area of what is left of your own money.
  const size = Math.min(1.2, Math.max(0.74, Math.sqrt(Math.max(0, now.equity) / start)));
  return (
    <div
      className="sky"
      ref={sky}
      data-dark={now.liquidated}
      style={
        {
          "--sun-y": place(now.shock) + "%",
          "--horizon": horizon + "%",
          "--size": size,
        } as CSSProperties
      }
    >
      <input
        type="range"
        className="visually-hidden sky-range"
        min={LOW}
        max={HIGH}
        step={1}
        value={Math.round(now.shock)}
        aria-label={t("Biến động giá XLM", "XLM price change")}
        aria-valuetext={percent(now.shock) + ", " + price(now.price) + " USDC"}
        onChange={(event) => move(Number(event.target.value))}
      />
      <div className="sky-glow" />
      <div className="sky-sun" />
      <div className="sky-ground" />
      <p className="sky-price">
        <b>{price(now.price)}</b>
        <span>{percent(now.shock)}</span>
      </p>
      {horizon > level + 4 && (
        <p className="sky-mark" style={{ top: level + "%" }}>
          {t("Giá bây giờ", "Price now")} <b>{price(spot)}</b>
        </p>
      )}
      {horizon < 100 && (
        <p
          className="sky-mark"
          data-below={horizon < 86}
          data-end="true"
          style={{ top: horizon + "%" }}
        >
          {t("Thanh lý", "Liquidation")} <b>{price(liquidation!.price)}</b>
        </p>
      )}
      <div
        className="sky-grip"
        title={t("Kéo mặt trời để đổi giá XLM", "Drag the sun to move the XLM price")}
        onPointerDown={(event) => {
          if (event.button) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current =
            event.clientY -
            (sky.current!.getBoundingClientRect().top +
              (sky.current!.clientHeight * place(now.shock)) / 100);
          sky.current!.dataset.drag = "true";
        }}
        onPointerMove={(event) => {
          if (drag.current === null) return;
          const box = sky.current!.getBoundingClientRect();
          const y = ((event.clientY - drag.current - box.top) / box.height) * 100;
          move(Math.round(Math.min(HIGH, Math.max(LOW, shockAt(y)))));
        }}
        onPointerUp={() => {
          drag.current = null;
          delete sky.current!.dataset.drag;
        }}
        onPointerCancel={() => {
          drag.current = null;
          delete sky.current!.dataset.drag;
        }}
      />
      {now.shock === 0 && <p className="sky-tip">{t("Kéo mặt trời xuống", "Drag the sun down")}</p>}
    </div>
  );
}
