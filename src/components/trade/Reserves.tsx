import type { CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import type { Earn } from "@/lib/trade/types";
import { compact, Mark } from "./parts";

const rate = (n: number) => n.toFixed(2) + "%";

export function Reserves({ earn }: { earn: Earn }) {
  const { t } = useLanguage();
  return (
    <table className="market reserves">
      <thead>
        <tr>
          <th scope="col">{t("Tài sản", "Asset")}</th>
          <th scope="col">{t("Gửi", "Supply")}</th>
          <th scope="col">{t("Vay", "Borrow")}</th>
          <th scope="col">{t("Đang dùng", "In use")}</th>
          <th scope="col" data-col="volume">
            {t("Còn rút được", "Available")}
          </th>
        </tr>
      </thead>
      <tbody>
        {[...earn.rows]
          .sort((a, b) => b.supply - a.supply)
          .map((r) => (
            <tr key={r.asset}>
              <th scope="row">
                <Mark token={r.asset} />
                <b>{r.asset}</b>
              </th>
              <td>
                <b>{rate(r.supply)}</b>
              </td>
              <td>
                <b>{rate(r.borrow)}</b>
              </td>
              <td>
                <span className="used" style={{ "--u": r.used * 100 + "%" } as CSSProperties}>
                  {(r.used * 100).toFixed(r.used < 0.01 ? 1 : 0)}%
                </span>
              </td>
              <td data-col="volume">{compact(Math.max(0, r.supplied - r.borrowed))}</td>
            </tr>
          ))}
      </tbody>
    </table>
  );
}
