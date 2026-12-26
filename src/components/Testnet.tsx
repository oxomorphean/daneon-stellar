"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePayoutLanguage } from "./payout-language";
import { initialDraft } from "@/lib/payments/draft";
import { readableFailure, requirePayment } from "@/lib/stellar/network";
import { PENDING_KEY, clearRecord, readPending } from "@/lib/stellar/pending";
import { readSnapshot, type Snapshot } from "@/lib/stellar/read";
import { type Pending } from "@/lib/stellar/receipt";
import { createTestSession } from "@/lib/stellar/setup";
import { connectVarial, signOnce, type Signer } from "@/lib/stellar/sign";
import { prepareReview, sameAccounts, type Review } from "@/lib/stellar/transaction";
import { ConnectTestnet, type Contacts } from "./ConnectTestnet";
import { LedgerDetails } from "./LedgerDetails";
import { PaymentReceipt } from "./PaymentReceipt";
import { Planner } from "./Planner";
import { WalletReview } from "./WalletReview";

type Session = { view: Snapshot; signer: Signer; setupHash?: string };
type Stage =
  | { kind: "opening" }
  | { kind: "setup" }
  | { kind: "invalid" }
  | { kind: "draft"; session: Session; updated?: boolean }
  | { kind: "unverified"; session: Session }
  | { kind: "review"; session: Session; review: Review }
  | { kind: "receipt"; record: Pending; submission?: string };

function recover(): Stage {
  try {
    const record = readPending(window.localStorage);
    return record ? { kind: "receipt", record } : { kind: "setup" };
  } catch {
    return { kind: "invalid" };
  }
}

export function Testnet({ writesEnabled }: { writesEnabled: boolean }) {
  const {t,label}=usePayoutLanguage();
  const [stage, setStage] = useState<Stage>({ kind: "opening" });
  const [draft, setDraft] = useState(initialDraft);
  const [error, setError] = useState("");
  const [progress, setProgress] = useState("");
  const task = useRef<AbortController | null>(null);
  const busy = Boolean(progress);

  useEffect(() => {
    let active = true;
    function restore() {
      if (!active) return;
      task.current?.abort();
      task.current = null;
      setStage(recover());
      setDraft(initialDraft());
      setProgress("");
      setError("");
    }
    const onStorage = (e: StorageEvent) => {
      if (e.key === PENDING_KEY || e.key === null) restore();
    };
    const onShow = (e: PageTransitionEvent) => { if (e.persisted) restore(); };
    void Promise.resolve().then(restore);
    window.addEventListener("storage", onStorage);
    window.addEventListener("pageshow", onShow);
    return () => {
      active = false;
      task.current?.abort();
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);

  function move(next: Stage) {
    setStage(next);
    setError("");
    window.scrollTo({ top: 0 });
  }

  async function run(message: string, action: (signal: AbortSignal) => Promise<Stage>) {
    if (!writesEnabled || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setProgress(message);
    setError("");
    try {
      const prior = recover();
      if (prior.kind !== "setup") { move(prior); return; }
      const result = await action(controller.signal);
      if (controller.signal.aborted) return;
      move(result);
    } catch (err) {
      if (controller.signal.aborted) return;
      const saved = recover();
      if (saved.kind !== "setup") move(saved);
      else {
        if ("session" in stage) move({ kind: "unverified", session: stage.session });
        setError(readableFailure(err));
      }
    } finally {
      if (task.current === controller) {
        task.current = null;
        setProgress("");
      }
    }
  }

  function start(contacts?: Contacts) {
    void run(contacts ? "Checking Varial and Testnet…" : "Checking Stellar Testnet…", async signal => {
      if (!contacts) {
        const session = await createTestSession(caption => { if (!signal.aborted) setProgress(caption); });
        return { kind: "draft", session };
      }
      const signer = await connectVarial();
      signal.throwIfAborted();
      const view = await readSnapshot({ ...contacts, source: signer.source });
      await signer.check();
      return { kind: "draft", session: { view, signer } };
    });
  }

  function refresh(session: Session, forReview = false) {
    void run("Reading current Testnet balances…", async signal => {
      await session.signer.check();
      signal.throwIfAborted();
      const view = await readSnapshot(session.view.book);
      requirePayment(view.ledger >= session.view.ledger && view.closedAt >= session.view.closedAt,
        "The ledger moved backwards. Refresh the Testnet accounts.");
      const updated = { ...session, view };
      const changed = !sameAccounts(session.view, view);
      if (!forReview || changed) {
        return { kind: "draft", session: updated, updated: changed };
      }
      return { kind: "review", session: updated, review: prepareReview(draft.plan, view) };
    });
  }

  function sign() {
    if (stage.kind !== "review") return;
    const { review, session } = stage;
    void run("Checking the wallet, signature and ledger…", async signal => {
      const { record, submitted } = await signOnce(review, session.signer, signal);
      return { kind: "receipt", record, submission: submitted };
    });
  }

  function finish(hash?: string) {
    if (task.current) return;
    try {
      if (hash) clearRecord(window.localStorage, hash);
      setDraft(initialDraft());
      move(recover());
    } catch {
      setError("Could not clear this record. Save the hash and reload to check the current status.");
    }
  }

  let screen;
  switch (stage.kind) {
    case "opening":
      screen = <section className="screen"><p role="status">{t("Đang tìm khoản chi Testnet trước đó…","Checking for a previous Testnet payment…")}</p></section>;
      break;
    case "invalid":
      screen = <section className="screen">
        <h1>{t("Chưa thể xem lịch sử chi trả.","Payment history is unavailable.")}</h1>
        <p role="alert">{t("Trình duyệt đã tắt lưu trữ hoặc bản ghi đang chờ không hợp lệ. Kiểm tra lịch sử ví Testnet trước khi chi trả lần nữa.","Local storage is disabled or a pending record is invalid. Check your Testnet wallet history before paying again.")}</p>
        <div className="actions"><button className="primary" onClick={() => finish()}>{t("Kiểm tra lại","Check again")}</button></div>
      </section>;
      break;
    case "setup":
      screen = writesEnabled
        ? <ConnectTestnet progress={progress} error={error} start={start} />
        : <section className="screen"><h1>{t("Đã tạm dừng ký trên Testnet.","Testnet signing is paused.")}</h1><p>{t("Bạn vẫn có thể xem biên nhận hiện có trên thiết bị này.","Existing receipts can still be checked on this device.")}</p></section>;
      break;
    case "draft":
      screen = <>
        {stage.updated && <p className="error" role="status">
          {t("Thông tin tài khoản đã thay đổi. Kiểm tra bản kế hoạch mới trước khi tiếp tục.","Account details changed. Check the updated plan before reviewing again.")}
        </p>}
        <Planner draft={draft} setDraft={setDraft} view={stage.session.view} busy={busy}
          onReview={() => refresh(stage.session, true)} />
        {progress && <p role="status" className="lead">{label(progress)}</p>}
        <LedgerDetails view={stage.session.view} setupHash={stage.session.setupHash} busy={busy}
          onRefresh={() => refresh(stage.session)} />
      </>;
      break;
    case "unverified":
      screen = <section className="screen">
        <h1>{t("Cần kiểm tra lại trước khi ký.","Review required before signing.")}</h1>
        <p className="error" role="alert">{label(error)}</p>
        <p>{t("Lần kiểm tra trước bị gián đoạn. Hãy tải lại thông tin tài khoản trước khi tiếp tục.","The last check did not complete. Read the accounts again before continuing.")}</p>
        <div className="actions">
          <button className="primary" disabled={busy} onClick={() => refresh(stage.session)}>
            {busy ? t("Đang kiểm tra…","Checking…") : t("Tải lại tài khoản","Refresh accounts")}
          </button>
        </div>
      </section>;
      break;
    case "review":
      screen = <WalletReview review={stage.review} temporary={stage.session.signer.kind === "disposable"}
        progress={progress} onSign={sign} onBack={() => move({ kind: "draft", session: stage.session })} />;
      break;
    case "receipt":
      screen = <>
        <PaymentReceipt key={stage.record.hash} record={stage.record} submission={stage.submission} onFinish={finish} />
        {error && <p className="error" role="alert">{label(error)}</p>}
      </>;
  }

  return <>
    {screen}
    {!busy && <div className="controls">
      {"session" in stage
        ? <button className="text-action" onClick={() => finish()}>{t("Kết thúc phiên ví","End wallet session")}</button>
        : <Link href="/payments" prefetch={false}>{t("Về ví dụ","Back to sample")}</Link>}
    </div>}
  </>;
}
