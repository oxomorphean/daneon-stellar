import { useLanguage } from "@/lib/language";
import { TOKENS, type Token } from "@/lib/trade/tokens";
import type { Board, BoardRow } from "@/lib/trade/types";
import { Change, compact, Mark, px, Spark } from "./parts";

export type SortKey = "volume" | "day" | "week" | "price";

export function order(rows: BoardRow[], key: SortKey, down = true) {
  return [...rows].sort((a, b) => {
    const x = a[key],
      y = b[key];
    return x === null ? 1 : y === null ? -1 : down ? y - x : x - y;
  });
}

export function MarketTable({
  board,
  rows,
  sort,
  down = true,
  pick,
  open,
}: {
  board?: Board;
  rows: BoardRow[];
  sort: SortKey;
  down?: boolean;
  pick: (key: SortKey) => void;
  open: (token: Token) => void;
}) {
  const { t } = useLanguage();
  const heads: [SortKey, string][] = [
    ["price", t("Giá", "Price")],
    ["day", t("24 giờ", "24h")],
    ["week", t("7 ngày", "7d")],
    ["volume", t("Khối lượng 24h", "24h volume")],
  ];
  return (
    <table className="market" aria-busy={!board}>
      <thead>
        <tr>
          <th scope="col">Token</th>
          {heads.map(([key, label]) => (
            <th
              scope="col"
              key={key}
              data-col={key}
              aria-sort={sort === key ? (down ? "descending" : "ascending") : undefined}
            >
              <button type="button" onClick={() => pick(key)}>
                {label}
                <span aria-hidden="true">{sort === key ? (down ? "↓" : "↑") : ""}</span>
              </button>
            </th>
          ))}
          <th scope="col" data-col="spark">
            <span className="visually-hidden">{t("Biểu đồ 7 ngày", "7-day chart")}</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.code} data-testid={"row-" + r.code} onClick={() => open(r.code)}>
            <th scope="row">
              <Mark token={r.code} />
              <span>
                <button type="button">{r.code}</button>
                <small>{TOKENS[r.code].name}</small>
              </span>
            </th>
            <td>
              <b>{px(r.price)}</b>
            </td>
            <td>
              <Change value={r.day} />
            </td>
            <td data-col="week">
              <Change value={r.week} />
            </td>
            <td data-col="volume">{r.volume === null ? "—" : compact(r.volume)}</td>
            <td data-col="spark">
              <Spark points={r.spark} up={(r.week ?? 0) >= 0} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
