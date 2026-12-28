import { useMemo } from "react";
import type { Fees } from "@/lib/market/types";
import { estimates, forecast, type Forecast } from "@/lib/forecast/forecast";
import type { Drawing } from "@/lib/strategy/compiler";
import { coins, usd } from "../sim/format";
import { useStrategyLanguage } from "../strategy/copy";

export function useForecast(drawing: Drawing, fees: Fees | undefined) {
  return useMemo(() => forecast(drawing, fees && estimates(fees)), [drawing, fees]);
}

type Balance = { asset: string; amount: bigint };

const list = (balances: Balance[]) =>
  balances.map((b) => coins(b.amount) + " " + b.asset).join(", ");

function useForecastCopy() {
  const { t } = useStrategyLanguage();
  const after = (days: number) =>
    t("sau " + days + " ngày", "after " + days + (days === 1 ? " day" : " days"));
  const change = (f: Forecast, shock: number) => {
    const value = f.result(shock);
    return value === undefined ? "—" : usd(value, true) + " " + f.asset;
  };
  const resultOf = (f: Forecast) =>
    !f.complete
      ? { label: t("Dự tính", "Estimate"), value: "—" }
      : f.days || f.volatile.length
        ? {
            label: f.days
              ? t("Dự tính ", "Estimated ") + after(f.days)
              : t("Dự tính ngay sau khi chạy", "Estimated right after running"),
            value: change(f, 0),
          }
        : {
            label: f.paid.length
              ? t("Trả ", "Paying ") + list(f.paid) + t(", ví còn", ", wallet keeps")
              : t("Ví còn", "Wallet keeps"),
            value: list(f.wallet) || "0 " + f.asset,
          };
  const mover = (f: Forecast) => (f.volatile.length === 1 ? f.volatile[0] : t("Giá", "Prices"));
  return { change, resultOf, mover };
}

const signOf = (value: number | undefined) =>
  value === undefined || Math.abs(value) < 0.005 ? undefined : value < 0 ? "minus" : "plus";

/** One line under the sentence: what the plan makes, and what it loses in a fall. */
export function ForecastLine({ forecast: f }: { forecast: Forecast }) {
  const { t } = useStrategyLanguage(),
    { resultOf, change, mover } = useForecastCopy();
  if (!f.complete) return null;
  const main = resultOf(f),
    earns = f.days > 0 || f.volatile.length > 0;
  return (
    <p className="fc-line">
      <span>
        {main.label} <b data-sign={earns ? signOf(f.result(0)) : undefined}>{main.value}</b>
      </span>
      {f.volatile.length > 0 && (
        <span>
          {mover(f)} {t("rơi 30%", "down 30%")}{" "}
          <b data-sign={signOf(f.result(-30))}>{change(f, -30)}</b>
        </span>
      )}
    </p>
  );
}
