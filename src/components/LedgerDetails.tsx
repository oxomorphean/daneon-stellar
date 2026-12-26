import { usePayoutLanguage } from "./payout-language";
import { formatted } from "@/lib/payments/amount";
import { NAMES, PAYEES } from "@/lib/payments/plan";
import { transactionLink } from "@/lib/stellar/receipt";
import { type Snapshot } from "@/lib/stellar/read";
import { timeLabel } from "./WalletReview";

type Props = { view: Snapshot; setupHash?: string; busy: boolean; onRefresh: () => void };

export function LedgerDetails({ view, setupHash, busy, onRefresh }: Props) {
  const {t}=usePayoutLanguage();
  const { source, book } = view;
  return <div className="network-info">
    <div className="meta">
      <span>Stellar Testnet · Ledger {view.ledger} · {timeLabel(view.closedAt)}</span>
      <button className="text-action" disabled={busy} onClick={onRefresh}>{t("Cập nhật","Refresh")}</button>
    </div>
    <details>
      <summary>{t("Tài khoản và hạn mức","Accounts and limits")}</summary>
      <dl className="list">
        <div><dt>{t("Đơn vị phát hành DUSD","DUSD issuer")}</dt><dd className="address">{book.issuer}</dd></div>
        <div><dt>{t("Ví nhóm","Team wallet")}</dt><dd>
          <span className="address">{book.source}</span>
          {source && <p>{formatted(source.native)} XLM · {formatted(source.minimum)} {t("dự trữ","reserved")} · {formatted(source.nativeSelling)} {t("trong lệnh bán","in sell offers")}</p>}
          {source?.line && <p>{formatted(source.line.selling)} DUSD {t("trong lệnh bán","in sell offers")}</p>}
        </dd></div>
        {PAYEES.map(key => {
          const line = view[key]?.line;
          return <div key={key}><dt>{NAMES[key]}</dt><dd>
            <span className="address">{book[key]}</span>
            {line && <p>{formatted(line.limit)} {t("DUSD hạn mức","DUSD limit")} · {formatted(line.balance)} {t("đang giữ","held")} · {formatted(line.buying)} {t("trong lệnh mua","in buy offers")}</p>}
          </dd></div>;
        })}
      </dl>
      {setupHash && <a href={transactionLink(setupHash)} target="_blank" rel="noopener noreferrer">{t("Xem giao dịch tạo ví","View wallet setup")}</a>}
    </details>
  </div>;
}
