"use client";

import { useEffect, useState } from "react";
import { usePayoutLanguage } from "./payout-language";
import { formatted } from "@/lib/payments/amount";
import { checkPayments, MAX_FEE } from "@/lib/payments/check";
import { PAYEES, NAMES } from "@/lib/payments/plan";
import { nowSeconds } from "@/lib/stellar/network";
import { type PaymentSpec, type Review } from "@/lib/stellar/transaction";

export function PaymentRows({ spec, addressesOnly = false }: { spec: PaymentSpec; addressesOnly?: boolean }) {
  const {t}=usePayoutLanguage();
  const { plan, book } = spec;
  return <>
    <div><dt>{t("Ví nhóm","Team wallet")}</dt><dd className="address">{book.source}</dd></div>
    {PAYEES.map(key => <div key={key}>
      <dt>{NAMES[key]}</dt>
      <dd>
        {!addressesOnly && <p className="amounts">{formatted(plan[key])} DUSD</p>}
        <span className="address">{book[key]}</span>
      </dd>
    </div>)}
    <div><dt>{t("Đơn vị phát hành DUSD","DUSD issuer")}</dt><dd className="address">{book.issuer}</dd></div>
  </>;
}

export function timeLabel(timestamp: number) {
  return new Date(timestamp * 1000).toISOString().slice(0,19).replace("T"," ") + " UTC";
}

type Props = {
  review: Review;
  temporary: boolean;
  progress: string;
  onBack: () => void;
  onSign: () => void;
};

export function WalletReview({ review, temporary, progress, onBack, onSign }: Props) {
  const {t,label}=usePayoutLanguage();
  const [expired, setExpired] = useState(() => nowSeconds() >= review.spec.expires);
  const [checked, setChecked] = useState(false);
  const { view, spec } = review;
  const { total, spendableAfter } = checkPayments(spec.plan, view);
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), Math.max(0, spec.expires * 1000 - Date.now()));
    return () => clearTimeout(timer);
  }, [spec.expires]);

  return <section className="screen">
    <h1>{t("Kiểm tra","Review")} {formatted(total)} DUSD {t("trên Testnet.","on Testnet.")}</h1>
    <p>{t("Hai khoản nằm trong một giao dịch công khai. Kiểm tra từng địa chỉ và số tiền trước khi ký.","Two payments in one public transaction. Confirm every address and amount before you sign.")}</p>
    <dl className="list">
      <PaymentRows spec={spec} />
      <div><dt>{t("Dự phòng của nhóm","Team reserve")}</dt><dd>{spendableAfter === null ? t("Chưa xác minh","Unverified") : formatted(spendableAfter)} DUSD{" "}
        {t("khả dụng sau chi trả","spendable after payment")} · {formatted(spec.plan.reserve)} DUSD {t("tối thiểu","minimum")}</dd></div>
      <div><dt>{t("Phí mạng tối đa","Maximum network fee")}</dt><dd>{formatted(MAX_FEE)} XLM · {t("Giao dịch thất bại vẫn có thể mất phí XLM.","A failed transaction can still cost XLM.")}</dd></div>
      <div><dt>{t("Hiệu lực đến","Valid until")}</dt><dd>{timeLabel(spec.expires)} · {t("Đã kiểm tra tại sổ cái","Checked at ledger")} {view.ledger}</dd></div>
      <div><dt>{t("Mã giao dịch","Transaction hash")}</dt><dd className="address">{review.hash}</dd></div>
    </dl>
    {expired && !progress ? <p role="alert" className="error">{t("Phiên kiểm tra đã hết hạn. Quay lại để kiểm tra tài khoản.","This review expired. Go back to check the accounts again.")}</p> :
      <label className="check-label">
        <input type="checkbox" checked={checked} disabled={Boolean(progress)} onChange={e => setChecked(e.target.checked)} />
        {t("Tôi đã kiểm tra hai người nhận, đơn vị phát hành và số tiền trên Stellar Testnet.","I verified both recipients, the issuer and the amounts on Stellar Testnet.")}
      </label>}
    <div className="actions">
      {(!expired || progress) && <button className="primary" disabled={Boolean(progress) || !checked || expired} onClick={onSign}>
        {progress ? t("Đang xác minh…","Verifying…") : temporary ? t("Ký và gửi trên Testnet","Sign and send on Testnet") : t("Ký và gửi bằng Varial","Sign and send with Varial")}
      </button>}
      <button className={expired && !progress ? "primary" : "secondary"} disabled={Boolean(progress)} onClick={onBack}>
        {t("Về bản nháp","Back to draft")}
      </button>
    </div>
    {progress && <p role="status">{label(progress)}</p>}
    <p className="note">{t("Ứng dụng đọc lại sổ cái trước khi gửi. Mạng vẫn có thể từ chối giao dịch. Trình duyệt lưu thông tin công khai của khoản chi và mã giao dịch để bạn kiểm tra sau khi tải lại.","We check the ledger again before sending. The network can still reject the transaction.\n      This browser stores the public payment details and hash so you can check the result after reloading.")}</p>
  </section>;
}
