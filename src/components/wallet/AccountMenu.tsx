import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import { balance } from "@/lib/demo/ledger";
import { formatted } from "@/lib/payments/amount";
import type { WalletFault } from "@/lib/wallet/extension";
import { ControlIcon } from "../strategy/ControlIcon";
import { useBook } from "../trade/useBook";
import { brief, useAccount } from "./Account";

export function AccountMenu({ portfolio }: { portfolio: () => void }) {
  const { t } = useLanguage(),
    { account, busy, fault, connect, disconnect, settlement, signer, choose, tryOut, trial } =
      useAccount(),
    book = useBook();
  const box = useRef<HTMLDetailsElement>(null),
    [copied, setCopied] = useState<string>();
  const faults: Record<WalletFault | "trial", string> = {
    trial: t(
      "Chưa mở được ví thử. Thử lại sau vài giây.",
      "The test wallet could not be opened. Try again in a few seconds.",
    ),
    missing: t(
      "Chưa thấy Varial. Cài hoặc bật tiện ích rồi thử lại.",
      "Varial was not found. Install or enable it, then try again.",
    ),
    rejected: t("Bạn đã từ chối kết nối.", "You declined the connection."),
    silent: t(
      "Varial không trả lời. Mở khóa ví rồi thử lại.",
      "Varial did not answer. Unlock it and try again.",
    ),
  };
  const practice = !!settlement?.rehearsal,
    network =
      account &&
      (practice
        ? t("Diễn tập", "Rehearsal")
        : { testnet: "Testnet", mainnet: "Mainnet", other: t("Mạng khác", "Other network") }[
            account.network
          ]);
  const ready = !!settlement && account?.network === "testnet";
  const shut = () => box.current?.removeAttribute("open");
  // Connecting removes the button that had focus, so the menu listens on the page instead.
  useEffect(() => {
    const away = (event: PointerEvent) => {
      if (!box.current?.contains(event.target as Node)) box.current?.removeAttribute("open");
    };
    const key = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !box.current?.open) return;
      box.current.removeAttribute("open");
      box.current.querySelector("summary")?.focus();
    };
    document.addEventListener("pointerdown", away);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", away);
      document.removeEventListener("keydown", key);
    };
  }, []);
  return (
    <details
      ref={box}
      className="account"
      onBlur={(event) => {
        if (event.relatedTarget && !event.currentTarget.contains(event.relatedTarget)) shut();
      }}
    >
      <summary
        data-on={!!account}
        aria-label={
          account ? t("Ví ", "Wallet ") + brief(account.address) : t("Kết nối ví", "Connect wallet")
        }
      >
        <ControlIcon name="wallet" size={17} />
        <span>{account ? brief(account.address) : t("Kết nối ví", "Connect wallet")}</span>
      </summary>
      <div>
        {account ? (
          <>
            <p className="account-id">
              <b>{brief(account.address)}</b>
              <span className="tag">{network}</span>
              <button
                type="button"
                className="sg-icon"
                aria-label={t("Sao chép địa chỉ", "Copy address")}
                onClick={() =>
                  void navigator.clipboard?.writeText(account.address).then(
                    () => setCopied(account.address),
                    () => {},
                  )
                }
              >
                <ControlIcon name={copied === account.address ? "check" : "copy"} size={16} />
              </button>
              {!practice && account.network !== "other" && (
                <a
                  className="sg-icon"
                  aria-label={t("Xem trên explorer", "View on explorer")}
                  target="_blank"
                  rel="noreferrer"
                  href={
                    "https://stellar.expert/explorer/" +
                    (account.network === "mainnet" ? "public" : "testnet") +
                    "/account/" +
                    account.address
                  }
                >
                  <ControlIcon name="external" size={16} />
                </a>
              )}
            </p>
            <fieldset>
              <legend>{t("Ký bằng", "Sign with")}</legend>
              <label>
                <input
                  type="radio"
                  name="signer"
                  checked={signer === "demo"}
                  onChange={() => choose("demo")}
                />
                <span>{t("Ví demo", "Demo wallet")}</span>
              </label>
              <label>
                <input
                  type="radio"
                  name="signer"
                  checked={signer === "wallet"}
                  disabled={!ready}
                  onChange={() => choose("wallet")}
                />
                <span>{t("Ví này", "This wallet")}</span>
              </label>
            </fieldset>
            {trial && (
              <p className="note">
                {t(
                  "Ví thử, khóa chỉ ở tab này. Tải lại trang là mất ví.",
                  "A test wallet. Its key lives in this tab and is gone on reload.",
                )}
              </p>
            )}
            {!ready && (
              <p className="note">
                {!settlement
                  ? t(
                      "Ký bằng ví thật chưa mở. Lệnh vẫn ghi vào ví demo.",
                      "Signing with a real wallet is not open yet. Orders still go to the demo wallet.",
                    )
                  : t("Chuyển Varial sang Testnet để ký.", "Switch Varial to Testnet to sign.")}
              </p>
            )}
          </>
        ) : (
          <>
            <button type="button" className="act" disabled={busy} onClick={connect}>
              {busy
                ? t("Đang chờ ví…", "Waiting for wallet…")
                : practice
                  ? t("Kết nối ví diễn tập", "Connect rehearsal wallet")
                  : t("Kết nối Varial", "Connect Varial")}
            </button>
            {tryOut && (
              <button type="button" className="quiet" disabled={busy} onClick={tryOut}>
                {t("Ví Testnet dùng thử", "Throwaway Testnet wallet")}
                <small>
                  {t("10,000 XLM thử, mất khi tải lại trang", "10,000 test XLM, gone on reload")}
                </small>
              </button>
            )}
            {fault && (
              <p className="review-alert" role="alert">
                {faults[fault]}
              </p>
            )}
            <p className="account-id">
              <b>{t("Ví demo", "Demo wallet")}</b>
              <span>{book ? formatted(balance(book.inventory, "USDC")) + " USDC" : "…"}</span>
            </p>
          </>
        )}
        <div className="account-foot">
          <button
            type="button"
            onClick={() => {
              shut();
              portfolio();
            }}
          >
            {t("Danh mục", "Portfolio")}
          </button>
          {account && (
            <button type="button" onClick={disconnect}>
              {t("Ngắt kết nối", "Disconnect")}
            </button>
          )}
        </div>
      </div>
    </details>
  );
}
