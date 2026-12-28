import type { ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { LanguageSelect, Wordmark } from "./Brand";
import { Chat } from "./canvas/Chat";
import type { Opening } from "./canvas/scenes";
import type { CanvasModel } from "./canvas/useCanvas";
import { ControlIcon } from "./strategy/ControlIcon";
import { ago, useAge } from "./trade/Stale";
import { AccountMenu } from "./wallet/AccountMenu";

/** Four ledgers without a price, and it is no longer called live. */
export const SILENT = 20_000;

/** The one screen. What the AI builds is on the left and the chat stays on the right. Before anything is asked, the left shows a sentence becoming an interface. */
export function Shell({
  canvas,
  opening,
  home,
  openPortfolio,
  children,
}: {
  canvas: CanvasModel;
  opening: Opening;
  home: () => void;
  openPortfolio: () => void;
  children: ReactNode;
}) {
  const { t } = useLanguage(),
    { market, busy } = canvas,
    age = useAge(market.at, SILENT);
  return (
    <div className="canvas" data-busy={busy} data-bare={opening.bare}>
      <div className="canvas-main">
        <header className="topbar">
          <button
            type="button"
            className="brand"
            onClick={() => {
              home();
              opening.reset();
            }}
            aria-label={t("DaNeon, về trang chủ", "DaNeon, home")}
            title={t("Về trang chủ", "Home")}
          >
            <Wordmark />
          </button>
          {!opening.bare && (
            <button
              type="button"
              className="canvas-live"
              data-real={market.real}
              onClick={canvas.refresh}
              disabled={market.loading}
              data-old={age !== undefined}
              title={
                market.real && age === undefined
                  ? t("Giá trực tiếp từ Stellar", "Live from Stellar")
                  : t("Cập nhật giá", "Refresh prices")
              }
            >
              {market.real ? (
                <>
                  {age === undefined && (
                    <i key={market.at} className="live-dot" aria-hidden="true" />
                  )}
                  XLM <b>{market.now.xlm_price.toFixed(5)}</b>
                  {age !== undefined && <time>{t("cũ ", "old ") + ago(age, t)}</time>}
                </>
              ) : market.loading ? (
                t("Đang lấy giá…", "Getting prices…")
              ) : (
                t("Giá mẫu", "Sample prices")
              )}
              {(!market.real || age !== undefined) && <ControlIcon name="refresh" size={15} />}
            </button>
          )}
          <AccountMenu portfolio={openPortfolio} />
          <span className="sg-language" title={t("Tiếng Việt", "English")}>
            <LanguageSelect />
            <ControlIcon name="language" size={19} />
          </span>
        </header>
        {children}
      </div>
      <Chat canvas={canvas} opening={opening} home={home} />
    </div>
  );
}
