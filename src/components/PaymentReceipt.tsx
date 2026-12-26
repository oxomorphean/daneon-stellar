"use client";

import { useEffect, useState } from "react";
import { usePayoutLanguage } from "./payout-language";
import { formatted } from "@/lib/payments/amount";
import { NAMES, PAYEES } from "@/lib/payments/plan";
import { nowSeconds, readableFailure } from "@/lib/stellar/network";
import { lookup, transactionLink, type Pending, type Receipt } from "@/lib/stellar/receipt";
import { PaymentRows, timeLabel } from "./WalletReview";
import { PaymentFlow } from "./PaymentFlow";

type Props = {
  record: Pending;
  submission?: string;
  onFinish: (hash: string) => void;
};

export function PaymentReceipt({ record, submission, onFinish }: Props) {
  const {t,label}=usePayoutLanguage();
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const [check, setCheck] = useState(0);
  const [paused, setPaused] = useState("");
  const [manual, setManual] = useState(false);
  const [confirmed, setConfirmed] = useState(false);

  useEffect(() => {
    let stopped = false;
    let timer: number | undefined;
    let attempts = 0;
    async function poll() {
      try {
        const result = await lookup(record);
        if (stopped) return;
        if (result) {
          setReceipt(result);
          return;
        }
        if (++attempts >= (check ? 1 : 12)) {
          setPaused("No final result found. Verify this hash before making another payment.");
          setManual(nowSeconds() > record.spec.expires + 60);
          return;
        }
        timer = window.setTimeout(poll, 2500);
      } catch (err) {
        if (!stopped) {
          setPaused(readableFailure(err));
          setManual(nowSeconds() > record.spec.expires + 60);
        }
      }
    }
    void poll();
    return () => { stopped = true; clearTimeout(timer); };
  }, [record, check]);

  const success = receipt?.status === "SUCCESS";
  const uncertain = submission && submission !== "PENDING" && submission !== "DUPLICATE";
  const full = receipt && PAYEES.find((_, i) => receipt.resultCodes[i] === "paymentLineFull");
  const message = receipt ? (success ? t("Stellar đã xác nhận cả hai khoản trong một giao dịch Testnet.","Stellar confirmed both payments in one Testnet transaction.") :
    full ? NAMES[full] + t(" không thể nhận "," could not receive ") + formatted(record.spec.plan[full]) +
      t(" DUSD do hạn mức trustline. Stellar đã hoàn tác cả hai khoản."," DUSD within the trustline limit. Stellar rolled back both payments.") :
      t("Stellar đã từ chối giao dịch. Xem phí ở dưới.","Stellar rejected the transaction. The fee is shown below.")) :
    label(paused) || (uncertain ? t("Chưa xác nhận việc gửi. Ứng dụng chỉ tra cứu lại cùng mã giao dịch.","Submission is unconfirmed. We’re checking the same hash without sending again.")
      : t("Đang tra cứu cùng mã giao dịch. Ứng dụng sẽ không gửi lại.","We’re looking up the same hash. Nothing will be resubmitted."));
  return <section className="screen">
    <div aria-live="polite">
      <h1>{receipt ? success ? t("Đã chuyển cả hai khoản.","Both payments went through.") : t("Cả hai khoản đều thất bại.","Neither payment went through.") :
        paused ? t("Chưa xác nhận kết quả.","Payment status is unconfirmed.") : t("Đang kiểm tra giao dịch Testnet.","Checking the transaction on Testnet.")}</h1>
      <p className={paused && !receipt ? "error" : "lead"}>{message}</p>
    </div>
    <PaymentFlow plan={record.spec.plan} status={receipt?.status ?? "PENDING"} />
    <dl className="list">
      <div><dt>{t("Mã giao dịch","Transaction hash")}</dt><dd className="address">{record.hash}</dd></div>
      {receipt && <>
        <div><dt>{t("Phí đã thu","Fee charged")}</dt><dd>{formatted(receipt.fee)} XLM</dd></div>
        <div><dt>{t("Sổ cái","Ledger")}</dt><dd>{receipt.ledger} · {timeLabel(receipt.createdAt)}</dd></div>
      </>}
    </dl>
    <details className="account-list">
      <summary>{t("Xem tài khoản và đơn vị phát hành","View accounts and issuer")}</summary>
      <dl className="list">
        <PaymentRows spec={record.spec} addressesOnly />
        {receipt && !success && <div><dt>{t("Mã kết quả từng thao tác","Operation codes")}</dt><dd>{receipt.resultCodes.join(" · ")}</dd></div>}
      </dl>
    </details>
    <div className="actions">
      {!receipt && paused && <button className="primary" onClick={() => {
        setPaused(""); setManual(false); setConfirmed(false); setCheck(n => n + 1);
      }}>{t("Kiểm tra lại","Check again")}</button>}
      <a className={receipt ? "primary" : "secondary"} target="_blank" rel="noopener noreferrer"
        href={transactionLink(record.hash)}>{t("Xem giao dịch","View transaction")}</a>
      {receipt && <button className="secondary" onClick={() => onFinish(record.hash)}>{t("Kết thúc phiên","Finish session")}</button>}
    </div>
    {receipt && <p className="note">{t("Lưu mã giao dịch trước khi kết thúc. Kết thúc phiên sẽ xóa biên nhận trên trình duyệt này.","Save the hash before finishing. Finishing clears this browser’s receipt.")}</p>}
    {!receipt && manual && <details className="reconcile">
      <summary>{t("Đối soát thủ công","Reconcile manually")}</summary>
      <p className="note">{t("Đã hết hạn ký. Giao dịch vẫn có thể đã thành công. Kiểm tra mã giao dịch và lịch sử ví nhóm từ nguồn độc lập. Chi trả lại khi chưa rõ kết quả có thể khiến khoản tiền bị chuyển hai lần.","The signing window has closed. Expiration does not prove failure.\n        Check this hash and the team wallet’s history independently. An unresolved payment could be paid twice.")}</p>
      <label className="check-label"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)} />
        {t("Tôi đã kiểm tra kết quả độc lập và lưu mã giao dịch.","I verified the outcome separately and saved this hash.")}
      </label>
      <button className="secondary" disabled={!confirmed} onClick={() => onFinish(record.hash)}>{t("Xóa bản ghi trên máy","Clear local record")}</button>
    </details>}
  </section>;
}
