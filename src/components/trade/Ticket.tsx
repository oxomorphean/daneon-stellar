import { useState } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { balance } from "@/lib/demo/ledger";
import { decimal, formatted, SCALE, units } from "@/lib/payments/amount";
import type { Token } from "@/lib/trade/tokens";
import { promised } from "@/lib/trade/orders";
import { addToDemo, useBook, useOrders } from "./useBook";
import { Pills, px } from "./parts";
import { Review, type Draft } from "./Review";
import { Stale } from "./Stale";
import { FAST, useFeed } from "./useFeed";
import { useAccount } from "../wallet/Account";

export type Order = {
  side: "buy" | "sell";
  pay: "USDC" | "XLM";
  amount: string;
  /** Opens as a limit order at this price. */
  price?: number;
};

const read = (v: string) => {
  try {
    return units(v);
  } catch {
    return 0n;
  }
};

const shown = (n: bigint) => formatted(n >= SCALE * 1000n ? (n / SCALE) * SCALE : n);

export function Ticket({
  asset,
  order,
  change,
  market,
  portfolio,
}: {
  asset: Token;
  order: Order;
  change: (patch: Partial<Order>) => void;
  /** Price of the token now, in the asset it is paid with. */
  market?: number;
  portfolio?: () => void;
}) {
  const { t, locale } = useLanguage(),
    { side, amount } = order,
    pay = asset === "XLM" ? "USDC" : order.pay,
    book = useBook(),
    { orders } = useOrders();
  const [mode, setMode] = useState<"market" | "limit">(order.price ? "limit" : "market"),
    [price, setPrice] = useState(order.price ? String(order.price) : ""),
    [failed, setFailed] = useState(false),
    [slip, setSlip] = useState(0.5),
    [draft, setDraft] = useState<Draft>(),
    { signer, balances, settlement } = useAccount();
  const from: Token = side === "buy" ? pay : asset,
    to: Token = side === "buy" ? asset : pay,
    size = read(amount),
    limit = mode === "limit",
    real = signer === "wallet" && (!limit || (asset === "XLM" && !settlement?.rehearsal));
  // Undefined when the connected wallet has not told us. The service checks it again before signing.
  const held =
      side === "sell" && !real
        ? promised(orders, asset, (p) => (p === pay ? market : undefined))
        : 0n,
    kept = book ? balance(book.inventory, from) - held : 0n,
    have = real ? balances && read(balances[from] ?? "0") : kept > 0n ? kept : 0n,
    short = (real || !!book) && have !== undefined && size > have;
  // The price in the box is the price that gets signed: at most seven decimals, never a hidden longer one.
  const wanted = limit
    ? Number(
        Number(price || (market ? px(market).replaceAll(",", "") : 0)).toFixed(
          asset === "XLM" ? 7 : 12,
        ),
      )
    : 0;
  const feed = useFeed<"quote">(
      !limit && size ? { kind: "quote", from, to, amount: decimal(size) } : null,
      FAST,
      350,
    ),
    quote = feed.data;
  const got = limit
    ? wanted > 0 && size
      ? BigInt(Math.floor(side === "buy" ? Number(size) / wanted : Number(size) * wanted))
      : 0n
    : quote?.received
      ? units(quote.received)
      : 0n;
  const least = (got * BigInt(Math.round((100 - slip) * 100))) / 10_000n,
    rate =
      got && size
        ? side === "buy"
          ? Number(size) / Number(got)
          : Number(got) / Number(size)
        : undefined;
  const none = !limit && !!quote && !quote.received,
    wrong =
      limit && !!price && wanted > 0 && market && !real
        ? side === "buy"
          ? wanted > market * 1.0001
          : wanted < market * 0.9999
        : false;
  function review() {
    setDraft({
      slip,
      side,
      asset,
      pay,
      least: decimal(least),
      impact: quote?.impact ?? null,
      via: quote?.via ?? [],
      fill: { from, to, amount: decimal(size), received: decimal(got), at: quote?.at ?? 0 },
      ...(limit && { limit: wanted }),
    });
  }
  return (
    <div className="ticket" data-side={side}>
      <div className="sides" role="group" aria-label={t("Chiều giao dịch", "Side")}>
        {(["buy", "sell"] as const).map((s) => (
          <button
            type="button"
            key={s}
            data-side={s}
            aria-pressed={s === side}
            onClick={() => change({ side: s, amount: s === "buy" ? "100" : "" })}
          >
            {s === "buy" ? t("Mua", "Buy") : t("Bán", "Sell")}
          </button>
        ))}
      </div>
      <Pills
        label={t("Loại lệnh", "Order type")}
        value={mode}
        options={[
          ["market", t("Thị trường", "Market")],
          ["limit", t("Chờ giá", "Limit")],
        ]}
        pick={setMode}
      />
      <label className="field">
        <span>
          {t("Bạn trả", "You pay")}
          <small>
            {have !== undefined && (
              <>
                {t("Có ", "Have ")}
                {shown(have)} {from}
              </>
            )}
          </small>
        </span>
        <span>
          <input
            inputMode="decimal"
            value={amount}
            placeholder="0"
            aria-invalid={!!amount && !size}
            aria-label={t("Bạn trả, ", "You pay, ") + from}
            onChange={(event) =>
              change({ amount: event.target.value.replaceAll(",", "").slice(0, 20) })
            }
          />
          {side === "buy" && asset !== "XLM" ? (
            <select
              value={pay}
              aria-label={t("Trả bằng", "Pay with")}
              onChange={(event) => {
                setPrice("");
                change({ pay: event.target.value as "USDC" | "XLM" });
              }}
            >
              <option>USDC</option>
              <option>XLM</option>
            </select>
          ) : (
            <b>{from}</b>
          )}
        </span>
      </label>
      <div className="shares">
        {[25, 50, 100].map((n) => (
          <button
            type="button"
            key={n}
            disabled={!have}
            onClick={() => have && change({ amount: decimal((have * BigInt(n)) / 100n) })}
          >
            {n === 100 ? t("Tất cả", "Max") : n + "%"}
          </button>
        ))}
      </div>
      {limit && (
        <label className="field">
          <span>
            {t("Giá chờ", "Limit price")}
            {market !== undefined && (
              <small>
                {t("Đang ", "Now ")}
                {px(market)}
              </small>
            )}
          </span>
          <span>
            <input
              inputMode="decimal"
              value={price || (market ? px(market).replaceAll(",", "") : "")}
              aria-label={t("Giá chờ, ", "Limit price, ") + pay}
              onChange={(event) => setPrice(event.target.value.replace(/[^\d.]/g, "").slice(0, 16))}
            />
            <b>{pay}</b>
          </span>
        </label>
      )}
      <div className="field" data-out="true">
        <span>
          {limit ? t("Nhận khi khớp", "You receive when filled") : t("Bạn nhận", "You receive")}
        </span>
        <span>
          <output aria-live="polite" data-testid="receive">
            {got ? shown(got) : feed.loading && size ? "…" : "0"}
          </output>
          {side === "sell" && asset !== "XLM" ? (
            <select
              value={pay}
              aria-label={t("Nhận bằng", "Receive in")}
              onChange={(event) => {
                setPrice("");
                change({ pay: event.target.value as "USDC" | "XLM" });
              }}
            >
              <option>USDC</option>
              <option>XLM</option>
            </select>
          ) : (
            <b>{to}</b>
          )}
        </span>
      </div>
      {!limit && got > 0n && (
        <dl className="facts">
          <div>
            <dt>{t("Giá thực nhận", "Your price")}</dt>
            <dd>
              {px(rate)} {pay}
            </dd>
          </div>
          {quote?.impact !== null && quote?.impact !== undefined && (
            <div>
              <dt>{t("Trượt giá", "Price impact")}</dt>
              <dd data-bad={quote.impact >= 2} data-testid="impact">
                {quote.impact.toFixed(2)}%
              </dd>
            </div>
          )}
          <div>
            <dt>{t("Chấp nhận lệch", "Max slippage")}</dt>
            <dd>
              <Pills
                label={t("Chấp nhận lệch", "Max slippage")}
                value={slip}
                options={[
                  [0.1, "0.1%"],
                  [0.5, "0.5%"],
                  [1, "1%"],
                ]}
                pick={setSlip}
              />
            </dd>
          </div>
          <div>
            <dt>{t("Đường đi", "Route")}</dt>
            <dd>
              {quote?.via.length
                ? t("qua ", "via ") + quote.via.join(", ")
                : t("trực tiếp", "direct")}
            </dd>
          </div>
        </dl>
      )}
      {!limit && <Stale at={feed.since} retry={feed.retry} />}
      {feed.error && !quote && !limit && (
        <p className="review-alert" role="alert">
          {localizedError(feed.error, locale)}{" "}
          <button type="button" className="link" onClick={feed.retry}>
            {t("Thử lại", "Try again")}
          </button>
        </p>
      )}
      {none && (
        <p className="review-alert" role="alert">
          {t("Không có đường đổi cho cỡ lệnh này.", "No route for this size.")}
        </p>
      )}
      {wrong && (
        <p className="review-alert">
          {t(
            "Giá này khớp được ngay. Dùng lệnh Thị trường sẽ rõ giá hơn.",
            "This price would fill now. A market order shows the exact price.",
          )}
        </p>
      )}
      {short && !real && side === "sell" ? (
        <button
          type="button"
          className="act"
          onClick={() => {
            setFailed(false);
            addToDemo(asset, size - kept).catch(() => setFailed(true));
          }}
        >
          {t("Thêm ", "Add ") +
            shown(size - have!) +
            " " +
            asset +
            t(" vào ví demo", " to the demo wallet")}
        </button>
      ) : (
        <button
          type="button"
          className="act"
          disabled={!got || short || wrong || !book}
          onClick={review}
        >
          {short
            ? (real ? t("Ví không đủ ", "Not enough ") : t("Ví demo không đủ ", "Not enough ")) +
              from
            : limit
              ? t("Xem lại lệnh chờ", "Review order")
              : side === "buy"
                ? t("Mua ", "Buy ") + asset
                : t("Bán ", "Sell ") + asset}
        </button>
      )}
      {failed && (
        <p className="review-alert" role="alert">
          {t(
            "Chưa ghi được vào ví demo. Thử lại.",
            "The demo wallet could not be saved. Try again.",
          )}
        </p>
      )}
      {limit && signer === "wallet" && (
        <p className="note">
          {real
            ? t(
                "Lệnh nằm trên sổ lệnh Testnet, giá ở đó khác giá thị trường.",
                "The order rests on the Testnet book, where prices differ from the market.",
              )
            : t(
                "Testnet chỉ có XLM/USDC. Lệnh này ghi vào ví demo.",
                "Testnet only has XLM/USDC. This order goes to the demo wallet.",
              )}
        </p>
      )}
      {draft && <Review draft={draft} close={() => setDraft(undefined)} opened={portfolio} />}
    </div>
  );
}
