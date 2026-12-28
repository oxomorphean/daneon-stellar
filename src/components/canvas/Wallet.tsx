import type { CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import type { BlockOf } from "@/lib/canvas/blocks";
import {
  breaksAt,
  loanHealth,
  risks,
  shorten,
  worth,
  walletLoan,
  type Risk,
} from "@/lib/wallet/wallet";
import { factor, percent, price } from "../sim/format";
import { Knob, show } from "./parts";
import type { Draft, Read } from "./useCanvas";

const names = (codes: string[]) =>
  codes.slice(0, 3).join(", ") + (codes.length > 3 ? " +" + (codes.length - 3) : "");

function useRiskWords() {
  const { t } = useLanguage();
  return (r: Risk): [string, string] => {
    const who = names(r.codes),
      n = r.figure ?? 0;
    switch (r.kind) {
      case "loan":
        return [
          t("Khoản vay gần thanh lý", "Loan close to liquidation"),
          r.move === undefined
            ? "Health factor " + factor(n)
            : t("Bị thanh lý khi XLM đổi ", "Liquidated if XLM moves ") + percent(r.move),
        ];
      case "partial":
        return [
          t("Khoản vay có tài sản khác", "Loan uses other assets"),
          t("App chỉ tính được USDC và XLM", "Only USDC and XLM can be measured"),
        ];
      case "lookalike":
        return [
          t("Trùng tên token lớn", "Copies a major token’s name"),
          who + t(": không phải bản chính thức", ": not the official issuer"),
        ];
      case "frozen":
        return [t("Đang bị đóng băng", "Frozen"), who];
      case "slip":
        return [
          t("Thanh khoản mỏng", "Thin liquidity"),
          who + t(": bán hết mất thêm ", ": selling it all loses another ") + n.toFixed(1) + "%",
        ];
      case "stuck":
        return [t("Không có thanh khoản", "No liquidity"), who];
      case "concentrated":
        return [t("Tập trung một token", "Concentrated"), who + ": " + Math.round(n) + "%"];
      case "clawback":
        return [t("Nhà phát hành thu hồi được", "Issuer can take it back"), who];
      case "freezable":
        return [t("Nhà phát hành đóng băng được", "Issuer can freeze it"), who];
      case "shared":
        return [
          t("Khóa khác ký thay được", "Other keys can sign"),
          t("Chuyển tiền không cần khóa chính", "Payments do not need the main key"),
        ];
      case "gas":
        return [
          t("Sắp hết XLM trả phí", "Low XLM for fees"),
          t("Còn dùng được ", "Spendable: ") + show(n) + " XLM",
        ];
    }
  };
}

export function WalletBlock({
  block,
  read,
  refresh,
  change,
  add,
}: {
  block: BlockOf<"wallet">;
  read?: Read;
  refresh: () => void;
  change: (patch: object, key?: string) => boolean;
  add: (block: Draft) => void;
}) {
  const { t, locale } = useLanguage(),
    say = useRiskWords(),
    wallet = read?.data;
  if (!wallet)
    return (
      <p className="block-wait" role={read?.error ? "alert" : "status"}>
        {read?.error ? (
          <>
            {localizedError(read.error, locale)}{" "}
            <button type="button" className="link" onClick={refresh}>
              {t("Thử lại", "Try again")}
            </button>
          </>
        ) : (
          t("Đang đọc ví…", "Reading the wallet…")
        )}
      </p>
    );
  const { rows, assets, debt, total } = worth(wallet, block.shock),
    health = loanHealth(wallet, block.shock),
    breaks = breaksAt(wallet),
    found = risks(wallet),
    loan = walletLoan(wallet);
  // Crumbs share one row, so the bars show what matters.
  const main = rows.filter((r, i) => i < 6 && r.value >= assets * 0.005),
    rest = rows.slice(main.length).reduce((sum, r) => sum + r.value, 0),
    top = Math.max(main[0]?.value ?? 0, rest, 1e-9);
  const place = { wallet: "", pool: t("bể", "pool"), blend: "Blend" },
    holdings = block.show.includes("holdings"),
    moves = rows.some((r) => r.xlm > 0) || health !== undefined;
  const bars = [
    ...main.map((r, i) => ({
      key: r.where + r.name + i,
      name: r.name,
      where: place[r.where],
      value: r.value,
    })),
    ...(rest > 0 ? [{ key: "rest", name: t("Khác", "Other"), where: "", value: rest }] : []),
  ];
  const fired = new Set(found.map((r) => r.kind));
  const clear = (
    [
      ["loan", t("Vay gần thanh lý", "Loan close to liquidation")],
      ["lookalike", t("Token giả tên", "Copied token names")],
      ["frozen", t("Bị đóng băng", "Frozen assets")],
      ["slip", t("Thanh khoản mỏng", "Thin liquidity")],
      ["stuck", t("Không có thanh khoản", "No liquidity")],
      ["concentrated", t("Tập trung một token", "Concentrated")],
      ["clawback", t("Bị thu hồi token", "Issuer clawback")],
      ["shared", t("Khóa khác ký thay", "Other signing keys")],
      ["gas", t("Thiếu XLM trả phí", "Low XLM for fees")],
    ] as const
  )
    .filter(
      ([kind]) =>
        !fired.has(kind) && (kind !== "loan" || (!wallet.blendMissing && !wallet.blend?.partial)),
    )
    .map(([, label]) => label);
  return (
    <div className="wallet-block" data-both={block.show.length === 2}>
      <div>
        <p className="wallet-who">
          {!block.title.includes(block.wallet) && (
            <>
              <code>{shorten(read.address)}</code> ·{" "}
            </>
          )}
          {t("Chỉ đọc", "Read only")} ·{" "}
          <time>
            {new Date(wallet.at).toLocaleTimeString(locale === "vi" ? "vi-VN" : "en-GB", {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </time>{" "}
          <button type="button" className="link" disabled={read.loading} onClick={refresh}>
            {read.loading ? t("Đang đọc…", "Reading…") : t("Đọc lại", "Refresh")}
          </button>
        </p>
        {read.error && <p role="alert">{localizedError(read.error, locale)}</p>}
        <dl className="stats">
          <div data-lead="true">
            <dt>
              {debt
                ? t("Giá trị thanh khoản, đã trừ nợ", "Liquidation value, net of debt")
                : t("Giá trị thanh khoản", "Liquidation value")}
            </dt>
            <dd data-testid="wallet-total" data-bad={total < 0}>
              {show(total)} <small>USDC</small>
            </dd>
          </div>
          {debt > 0 && (
            <div>
              <dt>{t("Nợ", "Debt")}</dt>
              <dd>
                {show(debt)} <small>USDC</small>
              </dd>
            </div>
          )}
          {health !== undefined && (
            <div>
              <dt>{"Health factor"}</dt>
              <dd data-testid="wallet-health" data-bad={health < 1}>
                {factor(health)}
              </dd>
            </div>
          )}
          {breaks !== undefined && (
            <div>
              <dt>{t("Giá thanh lý", "Liquidation price")}</dt>
              <dd>{price(wallet.price * (1 + breaks / 100))}</dd>
            </div>
          )}
        </dl>
        {holdings && (
          <ul className="bars">
            {bars.map((r) => (
              <li key={r.key}>
                <b>
                  {r.name}
                  {r.where && <small>{r.where}</small>}
                </b>
                <span className="bar">
                  <i
                    style={{ "--w": Math.max(0.6, (r.value / top) * 100) + "%" } as CSSProperties}
                  />
                </span>
                <span>
                  <b>{r.value < 0.01 ? "<0.01" : show(Number(r.value.toFixed(2)))}</b>{" "}
                  <small>
                    {r.value / assets < 0.005 ? "<1" : Math.round((r.value / assets) * 100)}%
                  </small>
                </span>
              </li>
            ))}
          </ul>
        )}
        {!rows.length && (
          <p>{t("Ví này không có gì bán được.", "Nothing in this wallet can be sold.")}</p>
        )}
        {moves && (
          <div className="knobs">
            <Knob
              label={t("Biến động XLM", "XLM move")}
              live={
                block.shock ? t("chỉ phần XLM và khoản vay", "XLM and the loan only") : undefined
              }
              value={block.shock}
              min={-90}
              max={100}
              step={1}
              unit="%"
              change={(shock) => change({ shock }, "shock")}
            />
          </div>
        )}
        {(wallet.more > 0 || wallet.blendMissing || wallet.blend?.partial) && (
          <p className="wallet-note">
            {wallet.more > 0 &&
              t(
                "Còn " + wallet.more + " tài sản chưa đọc. ",
                wallet.more + " more assets not read. ",
              )}
            {wallet.blendMissing &&
              t(
                "Chưa đọc được khoản vay Blend, nên tổng chưa trừ nợ.",
                "Blend loans could not be read, so the total leaves out any debt.",
              )}
            {wallet.blend?.partial &&
              t(
                "Tổng chưa gồm tài sản và nợ Blend khác USDC, XLM.",
                "The total leaves out Blend positions other than USDC and XLM.",
              )}
          </p>
        )}
      </div>
      {block.show.includes("risks") && (
        <section aria-label={t("Rủi ro", "Risks")}>
          <h3>
            {t("Rủi ro", "Risks")} <small>{found.length}</small>
          </h3>
          {found.length > 0 && (
            <ul className="risks">
              {found.map((r, i) => {
                const [head, detail] = say(r),
                  { asset, amount } = r;
                return (
                  <li key={r.kind + i} data-level={r.level} data-testid={"risk-" + r.kind}>
                    <i aria-hidden="true" />
                    <p>
                      <b>{head}</b>
                      {r.level === "high" && <em>{t("Cao", "High")}</em>}
                      <span>{detail}</span>
                    </p>
                    {asset && (
                      <button
                        type="button"
                        onClick={() =>
                          add({
                            id: "exit_" + asset.toLowerCase(),
                            type: "exit",
                            title: t("Thoát ", "Exit ") + asset,
                            wide: true,
                            asset,
                            amount,
                            unit: "token",
                          })
                        }
                      >
                        {t("Kiểm tra thoát", "Check exit")}
                      </button>
                    )}
                    {r.kind === "loan" && loan && (
                      <button
                        type="button"
                        onClick={() =>
                          add({
                            id: "wallet_loan",
                            type: "loan",
                            title: t("Khoản vay của ví", "This wallet’s loan"),
                            wide: true,
                            ...loan,
                            shock: Math.round(Math.max(-90, block.shock || -20)),
                          })
                        }
                      >
                        {t("Mô phỏng", "Simulate")}
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          {clear.length > 0 && (
            <>
              <p className="wallet-note">{t("Đã kiểm tra, chưa thấy", "Checked, nothing found")}</p>
              <ul className="clear">
                {clear.map((c) => (
                  <li key={c}>{c}</li>
                ))}
              </ul>
            </>
          )}
        </section>
      )}
    </div>
  );
}
