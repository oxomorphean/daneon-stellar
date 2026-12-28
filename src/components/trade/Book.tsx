import type { CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import type { Book } from "@/lib/trade/types";
import { compact, px } from "./parts";

const ROWS = 8;

export function BookPanel({ book, quote, asset }: { book: Book; quote: string; asset: string }) {
  const { t } = useLanguage();
  const grow = (list: Book["bids"]) =>
    list
      .slice(0, ROWS)
      .reduce<[number, number, number][]>(
        (out, [p, a]) => [...out, [p, a, (out.at(-1)?.[2] ?? 0) + a]],
        [],
      );
  const bids = grow(book.bids),
    asks = grow(book.asks),
    most = Math.max(bids.at(-1)?.[2] ?? 0, asks.at(-1)?.[2] ?? 0, 1e-9);
  const best = book.bids[0]?.[0],
    ask = book.asks[0]?.[0],
    gap = best && ask ? (ask / best - 1) * 100 : undefined;
  const row = (kind: "bid" | "ask", [p, a, sum]: [number, number, number]) => (
    <li key={p} data-kind={kind} style={{ "--d": (sum / most) * 100 + "%" } as CSSProperties}>
      <span>
        <span className="visually-hidden">
          {kind === "bid" ? t("Mua ở ", "Bid ") : t("Bán ở ", "Ask ")}
        </span>
        {px(p)}
      </span>
      <span>{compact(a)}</span>
      <span>{compact(sum)}</span>
    </li>
  );
  if (!bids.length && !asks.length)
    return <p className="waiting">{t("Sổ lệnh đang trống.", "The order book is empty.")}</p>;
  return (
    <div className="book">
      <p className="book-head">
        <span>
          {t("Giá", "Price")} ({quote})
        </span>
        <span>
          {t("Lượng", "Size")} ({asset})
        </span>
        <span>{t("Cộng dồn", "Total")}</span>
      </p>
      <ol>{[...asks].reverse().map((l) => row("ask", l))}</ol>
      <p className="book-mid">
        <b>{best && ask ? px((best + ask) / 2) : px(best ?? ask)}</b>
        {gap !== undefined && (
          <span>
            {t("Chênh ", "Spread ")}
            {Math.max(0, gap).toFixed(2)}%
          </span>
        )}
      </p>
      <ol>{bids.map((l) => row("bid", l))}</ol>
    </div>
  );
}
