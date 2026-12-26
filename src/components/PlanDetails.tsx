import { usePayoutLanguage } from "./payout-language";
import { formatted } from "@/lib/payments/amount";
import { type Assessment, MAX_FEE } from "@/lib/payments/check";
import { FIELDS, NAMES, PAYEES, type Plan } from "@/lib/payments/plan";
import type { Intent } from "@/lib/intent/command";

export function Changes({ before, after }: { before: Plan; after: Plan }) {
  const {t}=usePayoutLanguage();
  return FIELDS.filter(k => before[k] !== after[k]).map(key => {
    const delta = after[key] - before[key];
    return (
      <p key={key}>
        <strong>{key === "reserve" ? t("Dự phòng","Reserve") : NAMES[key]}</strong>
        {" "}{formatted(before[key])} → {formatted(after[key])} DUSD.{" "}
        {formatted(delta < 0n ? -delta : delta)} DUSD {delta < 0n ? t("ít hơn","less") : t("nhiều hơn","more")} {t("so với yêu cầu.","than requested.")}
      </p>
    );
  });
}

export function Explanation({ focus, assessment, plan }: {
  focus: Intent["focus"]; assessment: Assessment; plan: Plan;
}) {
  const {t,label}=usePayoutLanguage();
  const { branches, ready, total, spendableAfter, blocked, xlmAvailable, issues } = assessment;
  if (focus === "fees") return <>
    <p>{t("Trần phí cho cả hai khoản là","Both payments share a fee limit of")} {formatted(MAX_FEE)} XLM. {t("Mạng quyết định phí cuối cùng.","The network sets the final fee.")}</p>
    <p>{xlmAvailable !== null && formatted(xlmAvailable) + t(" XLM khả dụng sau dự trữ và lệnh đang mở. "," XLM available after reserves and open offers. ")}
      {t("Giao dịch thất bại vẫn có thể mất phí XLM.","A failed transaction can still cost XLM.")}</p>
  </>;
  if (focus === "balance") return <>
    <p>{t("Tổng hai khoản là","The payments total")} {formatted(total)} DUSD. {t("Nhóm cần giữ ít nhất","The team wants to keep at least")} {formatted(plan.reserve)} DUSD.</p>
    <p>{spendableAfter === null ? t("Chưa xác minh được số dư nhóm.","The team balance could not be verified.")
      : spendableAfter < 0n ? t("Nhóm thiếu ","The team is short ") + formatted(-spendableAfter) + t(" DUSD trước khi trừ dự phòng."," DUSD before the reserve.")
      : formatted(spendableAfter) + t(" DUSD sẽ còn khả dụng sau chi trả và lệnh đang mở."," DUSD would remain available after payments and open offers.")} {t("Chưa chuyển tiền.","Nothing has been sent.")}</p>
  </>;
  return <>
    <p>{t("Stellar xử lý hai khoản cùng lúc. Nếu một khoản thất bại, cả hai người đều không nhận được tiền.","Stellar processes both payments together. If one fails, neither recipient gets paid.")}</p>
    {blocked.map(key => <p key={key}>
      {label(branches[key].explanation)} {branches[key].reason === "limit" &&
        (t("Để nhận đủ tiền, ","To receive the full amount, ") + NAMES[key] + t(" cần nâng hạn mức trustline hoặc giải phóng hạn mức hiện có."," needs to raise the trustline limit or free up capacity."))}
    </p>)}
    {issues.map(issue => <p key={issue}>{label(issue)}</p>)}
    {ready && <p>{PAYEES.map(k => NAMES[k] + t(" có thể nhận tối đa "," can receive up to ") +
      formatted(branches[k].available) + " DUSD.").join(" ")} {t("Chưa chuyển tiền.","Nothing has been sent.")}</p>}
  </>;
}
