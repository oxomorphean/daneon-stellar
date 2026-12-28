import { useLanguage } from "@/lib/language";
import { formatted, units } from "@/lib/payments/amount";
import { demoOffers, reached, testnetOffers, type LimitOrder } from "@/lib/trade/orders";
import type { Token } from "@/lib/trade/tokens";
import type { Board } from "@/lib/trade/types";
import { faultMessage } from "../strategy/Checkout";
import { useAccount } from "../wallet/Account";
import { useSend } from "../wallet/useSend";
import { Mark, px } from "./parts";

/** Price of a token in the asset its order is paid in. */
export function marketFor(board: Board | undefined, asset: Token, pay: "USDC" | "XLM") {
  const usd = (code: Token) =>
      code === "USDC" ? 1 : (board?.rows.find((r) => r.code === code)?.price ?? undefined),
    a = usd(asset),
    b = usd(pay);
  return a && b ? a / b : undefined;
}

export function Orders({
  orders,
  real,
  board,
  open,
}: {
  orders: LimitOrder[];
  real: boolean;
  board?: Board;
  open: (order: LimitOrder) => void;
}) {
  const { t } = useLanguage(),
    { settlement } = useAccount(),
    { state, busy, run } = useSend(
      () =>
        void testnetOffers.refresh().catch(() => {
          /* It tries again by itself. */
        }),
    );
  // Cancelling a real order needs a signature too.
  const cancel = (id: string) =>
      void run(id, (signal, track) => testnetOffers.cancel(id, signal, track)),
    check = () => {
      if (state?.hash)
        void run(state.id, (signal) => settlement!.check(state.hash!, signal), state.hash);
    };
  return (
    <>
      {!orders.length ? (
        <p className="waiting">{t("Chưa có lệnh chờ.", "No open orders.")}</p>
      ) : (
        <ul className="orders">
          {orders.map((o) => {
            const now = real ? undefined : marketFor(board, o.asset, o.pay),
              hit = now !== undefined && reached(o, now),
              mine = state?.id === o.id ? state : undefined;
            return (
              <li key={o.id}>
                <Mark token={o.asset} />
                <p>
                  <b>
                    {o.side === "buy" ? t("Mua ", "Buy ") : t("Bán ", "Sell ")}
                    {o.asset}
                  </b>
                  <span>
                    {formatted(units(o.amount))} {o.side === "buy" ? o.pay : o.asset} ·{" "}
                    {t("giá ", "at ")}
                    {px(o.price)} {o.pay}
                  </span>
                </p>
                <span data-hit={hit}>
                  {mine?.stage
                    ? mine.stage === "signing"
                      ? t("Mở ví để ký", "Open your wallet")
                      : t("Đang hủy…", "Cancelling…")
                    : real
                      ? "Testnet #" + o.id
                      : hit
                        ? t("Đã chạm giá", "Price reached")
                        : now
                          ? t("Cách ", "Away ") +
                            Math.abs((o.price / now - 1) * 100).toFixed(1) +
                            "%"
                          : ""}
                </span>
                {hit && (
                  <button type="button" onClick={() => open(o)}>
                    {t("Khớp ngay", "Fill now")}
                  </button>
                )}
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => (real ? cancel(o.id) : demoOffers.cancel(o.id))}
                  aria-label={t("Hủy lệnh ", "Cancel order ") + o.asset}
                >
                  {t("Hủy", "Cancel")}
                </button>
              </li>
            );
          })}
        </ul>
      )}
      {state?.fault && (
        <p className="review-alert" role="alert">
          {state.hash ? (
            <>
              {t(
                "Đã gửi nhưng chưa rõ kết quả. Đừng ký lại.",
                "Sent, but the result is unknown. Do not sign again.",
              )}{" "}
              <button type="button" className="link" onClick={check}>
                {t("Kiểm tra trạng thái", "Check status")}
              </button>
            </>
          ) : (
            faultMessage(state.fault, t)
          )}
        </p>
      )}
    </>
  );
}
