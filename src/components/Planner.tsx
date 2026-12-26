"use client";

import { useRef, useState } from "react";
import Link from "next/link";
import { applyIntent, type Intent } from "@/lib/intent/command";
import { usePayoutLanguage } from "./payout-language";
import { formatted } from "@/lib/payments/amount";
import { alternative, checkPayments, MAX_FEE, type LedgerState } from "@/lib/payments/check";
import { applyChanges, undo, type Draft } from "@/lib/payments/draft";
import { NAMES, samePlan, type Plan } from "@/lib/payments/plan";
import { PaymentComposer } from "./PaymentComposer";
import { PaymentFlow } from "./PaymentFlow";
import { Changes, Explanation } from "./PlanDetails";

type Panel =
  | { kind: "draft" }
  | { kind: "editor"; followUp: boolean }
  | { kind: "explain"; focus: Intent["focus"] }
  | { kind: "preview"; next: Plan; newRequest: boolean }
  | { kind: "sampleReview" };

type Props = {
  view: LedgerState;
  draft: Draft;
  setDraft: (draft: Draft) => void;
  onReview?: () => void;
  busy?: boolean;
};

export function Planner({ view, draft, setDraft, onReview, busy = false }: Props) {
  const {t,label,description}=usePayoutLanguage();
  const [panel, setPanel] = useState<Panel>({ kind: "draft" });
  const heading = useRef<HTMLHeadingElement>(null);
  const preview = panel.kind === "preview";
  const sampleReview = panel.kind === "sampleReview";
  const plan = preview ? panel.next : draft.plan;
  const assessment = checkPayments(plan, view);
  const { ready, branches, blocked, total, issues } = assessment;
  const suggestion = alternative(plan, view, assessment);
  const changed = !samePlan(plan, draft.original);
  const moreIssues = blocked.length + issues.length > 1;
  const primaryIssue = blocked.length ? branches[blocked[0]].explanation : issues[0];
  const title = !ready ? label(primaryIssue)
    : sampleReview ? t("Ví dụ đã sẵn sàng để thử.","This sample is ready for a test run.")
    : preview ? t("Cả hai khoản đều trong hạn mức.","Both payments would fit.")
    : t("Cả hai khoản đều qua kiểm tra.","Both payments pass the checks.");
  const subtitle = !ready ? t("Cả hai khoản đang tạm dừng vì nằm trong cùng một giao dịch Stellar.","Both payments are on hold. They share one Stellar transaction.")
    : sampleReview ? t("Ví dụ dừng tại đây. Mở phiên Testnet riêng để thử ký.","The sample ends here. Start a separate Testnet session to try signing.")
    : formatted(total) + t(" DUSD trong một giao dịch. Chưa chuyển tiền."," DUSD in one transaction. Nothing has been sent.");

  function show(next: Panel) {
    setPanel(next);
    if (next.kind !== "editor") {
      requestAnimationFrame(() => {
        heading.current?.focus({ preventScroll: true });
        window.scrollTo({ top: 0 });
      });
    }
  }
  function resetPanel() { show({ kind: "draft" }); }
  function openEditor(followUp = false) { show({ kind: "editor", followUp }); }

  function interpret(intent: Intent) {
    if (intent.kind === "explain") {
      show({ kind: "explain", focus: intent.focus });
      return;
    }
    const next = applyIntent(draft.plan, intent);
    if (samePlan(next, draft.plan)) resetPanel();
    else show({ kind: "preview", next, newRequest: intent.kind === "create" });
  }

  if (panel.kind === "editor") {
    return <PaymentComposer plan={draft.plan} followUp={panel.followUp}
      onCancel={resetPanel} onResult={interpret} />;
  }

  return (
    <section data-blocked={!ready} aria-labelledby="outcome">
      <div className="question">
        <span>{preview && <strong>{t("Xem trước","Preview")} · </strong>}{description(plan)}</span>
        {!preview && !sampleReview &&
          <button className="text-action" disabled={busy} onClick={() => openEditor()}>{t("Sửa","Edit")}</button>}
      </div>
      <div className="summary" aria-live="polite">
        <h1 id="outcome" ref={heading} tabIndex={-1}>{title}</h1>
        <p className="subtitle">{subtitle}</p>
      </div>
      <PaymentFlow assessment={assessment} plan={plan} />
      {(preview || changed || moreIssues || panel.kind === "explain" || sampleReview) &&
        <div className="detail" aria-live="polite">
          {preview ? <Changes before={draft.plan} after={plan} /> :
            changed && <Changes before={draft.original} after={plan} />}
          {panel.kind === "explain" && <Explanation focus={panel.focus} assessment={assessment} plan={plan} />}
          {moreIssues && !(panel.kind === "explain" && panel.focus === "limits") &&
            [...blocked.map(k => branches[k].explanation), ...issues].slice(1).map(text => <p key={text}>{label(text)}</p>)}
          {sampleReview && <p>{t("Dữ liệu mẫu. Tổng hai khoản là","Sample only. The two payments total")} {formatted(total)} DUSD. {t("Trần phí Testnet là","The fee limit on Testnet is")} {formatted(MAX_FEE)} XLM.</p>}
        </div>}
      <div className="actions payout-actions">
        {preview ? <>
          <button className="primary" onClick={() => {
            setDraft(applyChanges(draft, plan, panel.newRequest));
            resetPanel();
          }}>{t("Áp dụng vào bản nháp","Apply to draft")}</button>
          <button className="secondary" onClick={resetPanel}>{t("Giữ bản gốc","Keep original")}</button>
        </> : sampleReview ? <>
          <Link className="primary" href="/testnet" prefetch={false}>{t("Thử Testnet","Try Testnet")}</Link>
          <button className="secondary" onClick={resetPanel}>{t("Về bản nháp","Back to draft")}</button>
        </> : <>
          {ready
            ? <button className="primary" disabled={busy}
                onClick={onReview ?? (() => show({ kind: "sampleReview" }))}>
                {busy ? t("Đang kiểm tra…","Checking…") : onReview ? t("Xem giao dịch","Review transaction") : t("Xem bản nháp","Review draft")}
              </button>
            : suggestion
              ? <button className="primary" disabled={busy}
                  onClick={() => show({ kind: "preview", next: suggestion.next, newRequest: false })}>
                  {t("Nếu ","What if ")}{NAMES[suggestion.key]} {t("nhận","gets")} {formatted(suggestion.next[suggestion.key])}{t(" thì sao?","?")}
                </button>
              : <button className="primary" disabled={busy} onClick={() => openEditor()}>{t("Sửa số tiền","Edit amounts")}</button>}
          {panel.kind === "explain"
            ? <button className="secondary" disabled={busy} onClick={resetPanel}>{t("Đóng giải thích","Close explanation")}</button>
            : ready
              ? <button className="secondary" disabled={busy} onClick={() => openEditor(true)}>{t("Đặt câu hỏi","Ask a question")}</button>
              : <button className="secondary" disabled={busy} onClick={() => show({ kind: "explain", focus: "limits" })}>
                  {blocked.length === 1 && !issues.length
                    ? t("Vì sao ","Why is ") + (blocked[0] === "binh" ? "An" : "Bình") + t(" cũng phải chờ?"," on hold?")
                    : t("Vì sao phải chờ?","Why is this on hold?")}
                </button>}
          {draft.history.length > 0 && <button className="text-action" disabled={busy} onClick={() => {
            setDraft(undo(draft));
            resetPanel();
          }}>{t("Hoàn tác","Undo last edit")}</button>}
        </>}
      </div>
      {!onReview && !sampleReview &&
        <footer><span>{t("Số dư minh họa. Không chuyển tiền.","Sample balances. No funds will move.")}</span> <Link href="/testnet" prefetch={false}>{t("Thử Testnet","Try Testnet")}</Link></footer>}
    </section>
  );
}
