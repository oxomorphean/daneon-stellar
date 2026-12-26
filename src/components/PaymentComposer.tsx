"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { usePayoutLanguage } from "./payout-language";
import { CommandError, evidence, localIntent, MAX_PROMPT, verifyProposal, type Intent } from "@/lib/intent/command";
import { intentSchema } from "@/lib/intent/schema";
import type { Plan } from "@/lib/payments/plan";

type Props = {
  plan: Plan;
  followUp: boolean;
  onCancel: () => void;
  onResult: (intent: Intent) => void;
};

export function PaymentComposer({ plan, followUp, onCancel, onResult }: Props) {
  const {t,label,description}=usePayoutLanguage();
  const [text, setText] = useState(followUp ? "" : description(plan));
  const [modelAvailable, setModelAvailable] = useState(false);
  const [useModel, setUseModel] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const input = useRef<HTMLTextAreaElement>(null);
  const request = useRef<AbortController | null>(null);
  const prompts = [t("Nếu Bình nhận 250 thì sao?","What if Bình gets 250?"),t("Còn bao nhiêu tiền?","How much is left?"),t("Phí là bao nhiêu?","What is the fee?")];

  useEffect(() => {
    input.current?.focus();
    const controller = new AbortController();
    fetch("/api/intent", { cache: "no-store", signal: controller.signal })
      .then(res => res.ok ? res.json() : undefined)
      .then(data => { if (!controller.signal.aborted) setModelAvailable(data?.modelAvailable === true); })
      .catch(() => { if (!controller.signal.aborted) setModelAvailable(false); });
    return () => {
      controller.abort();
      request.current?.abort();
    };
  }, []);

  function update(value: string) {
    request.current?.abort();
    request.current = null;
    setBusy(false);
    setError("");
    setText(value);
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setError("");
    try {
      if (!useModel) {
        onResult(localIntent(text));
        return;
      }
      evidence(text, true);
      setBusy(true);
      const result = await fetch("/api/intent", {
        method: "POST", cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20_000)]),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text, engine: "model" }),
      });
      const data = await result.json();
      if (controller.signal.aborted) return;
      if (!result.ok && typeof data?.message === "string") throw new CommandError(data.message);
      if (!result.ok || data?.engine !== "model") throw new Error();
      onResult(verifyProposal(text, intentSchema.parse(data.intent)));
    } catch (err) {
      if (!controller.signal.aborted) setError(err instanceof CommandError ? err.message :
        "AI did not return a verified plan. Retry or select local commands.");
    } finally {
      if (request.current === controller) {
        request.current = null;
        setBusy(false);
      }
    }
  }

  return (
    <form className="compose" onSubmit={submit}>
      <h1>{t("Kiểm tra khoản chi trước khi ký.","Check your Stellar payouts before you sign.")}</h1>
      <p>{t("Nhập khoản trả cho An, Bình và mức dự phòng, hoặc hỏi về bản nháp.","Use An and Bình, set a reserve or ask about the current draft.")}</p>
      <label className="field" htmlFor="question">{t("Yêu cầu thanh toán hoặc câu hỏi","Payment request or question")}</label>
      <textarea id="question" value={text} onChange={e => update(e.target.value)} ref={input}
        maxLength={MAX_PROMPT} aria-invalid={Boolean(error)} aria-describedby={error ? "composer-error" : "engine"}
        placeholder={prompts[0]} rows={2} spellCheck={false} autoComplete="off"
        onKeyDown={e => {
          if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }} />
      <div className="examples">
        {prompts.map(prompt => (
          <button type="button" className="text-action" key={prompt}
            onClick={() => { update(prompt); input.current?.focus(); }}>{prompt}</button>
        ))}
      </div>
      {modelAvailable && <label className="check-label">
        <input type="checkbox" checked={useModel} onChange={e => { update(text); setUseModel(e.target.checked); }} />
        {t("Dùng AI cho yêu cầu này","Use AI for this request")}
      </label>}
      <p className="helper" id="engine">{useModel
        ? t("Câu hỏi được gửi đến nhà cung cấp AI đã chọn. Hãy bỏ địa chỉ và thông tin bí mật.","Your question goes to the configured AI provider. Leave out addresses and secrets.")
        : t("Lệnh tiếng Việt và tiếng Anh được xử lý trong trình duyệt.","Local commands in English or Vietnamese. Your question stays in this browser.")}</p>
      {error && <p id="composer-error" className="error" role="alert">{label(error)}</p>}
      <div className="actions">
        <button type="submit" className="primary" disabled={!text.trim() || busy}>
          {busy ? t("Đang kiểm tra…","Checking…") : t("Vẽ sơ đồ thanh toán","Draw payment plan")}
        </button>
        <button type="button" className="secondary" onClick={() => {
          request.current?.abort();
          onCancel();
        }}>{t("Về bản nháp","Back to draft")}</button>
      </div>
    </form>
  );
}
