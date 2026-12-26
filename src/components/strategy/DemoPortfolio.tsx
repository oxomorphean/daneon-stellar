import { useEffect, useMemo, useRef, useState } from "react";
import { balance, deriveStrategyRunStatus, reviewDemoRun, type DemoAccount, type StrategyRunRecord } from "@/lib/demo/ledger";
import { formatted, units } from "@/lib/payments/amount";
import { compile, titleFor } from "@/lib/strategy/compiler";
import { ControlIcon } from "./ControlIcon";
import { useStrategyLanguage } from "./copy";
import type { DemoWallet } from "./useDemoWallet";
import { demoMessage } from "./demoCopy";
import { DemoReviewPanel, type ReceiptTarget } from "./DemoReview";

function RunHistory({run,number,review}:{run:StrategyRunRecord;number:number;review:()=>void}) {
  const {t,copy}=useStrategyLanguage();
  const status=deriveStrategyRunStatus(run);
  const {nodes}=compile(run.plan);
  const day=new Date(run.steps[0].at).toISOString().slice(0,16).replace("T"," ")+" UTC";
  const labels:Record<DemoAccount,string>={
    wallet:t("Ví","Wallet"),debt:t("Nợ","Debt"),supply:t("Tiền gửi","Supplied"),
    lp:t("Trong pool","Pool"),payment:t("Đã trả","Paid"),
  };
  return <details className="demo-history">
    <summary>
      <span>{t("Lượt ","Run ")}{number} · {formatted(units(run.plan.capital))} {run.plan.asset}
        <small>{day} · {run.steps.length}/{run.plan.steps.length} {t("bước","steps")}</small>
      </span>
      <span>{status==="completed" ? t("Hoàn tất","Complete") : status==="closed" ? t("Đã dừng","Ended") : t("Đang chạy dở","In progress")}</span>
      <ControlIcon name="chevron" size={16}/>
    </summary>
    <button type="button" className="text-action demo-open-review" onClick={review}>
      {t("Xem trên sơ đồ","View on diagram")}
    </button>
    <ol>
      {run.steps.map(r=>{
        const step=run.plan.steps[r.stepId-1];
        const title=titleFor(step);
        return <li key={r.stepId}>
          <b>{step.kind==="pay" ? title : copy(title)}</b>
          <small>{r.mode==="batch" ? "Batch" : t("Từng bước","Step by step")}
            {r.feed ? " · "+r.feed.name+" · "+new Date(r.feed.at).toISOString().slice(0,19).replace("T"," ")+" UTC" :
              step.rate ? " · "+t("Nhập tay","Manual") : ""}</small>
          {step.kind==="reserve" && <span>{formatted(units(r.input,true))} {nodes[r.stepId].source} {t("giữ trong ví","kept in wallet")}</span>}
          {step.kind==="dca" && <span>{t("Mô phỏng "+step.term+" lần mua cùng tỷ giá.",step.term+" purchases at the same rate.")}</span>}
          {r.changes.map(c=><span key={c.account+c.asset}>
            {labels[c.account]} {c.amount.startsWith("-") ? "−" : "+"}{formatted(units(c.amount.replace(/^-/,"")))} {c.asset}
          </span>)}
        </li>;
      })}
    </ol>
  </details>;
}

export function WalletButton({wallet,open}:{wallet:DemoWallet;open:()=>void}) {
  const {t}=useStrategyLanguage();
  const amount=wallet.book ? formatted(balance(wallet.book.inventory,"USDC"))+" USDC" : "—";
  return <button type="button" className="demo-wallet" aria-haspopup="dialog" data-long={amount.length>12}
    aria-label={t("Ví demo","Demo wallet")+" · "+amount+" · "+t("Xem danh mục","View portfolio")}
    onClick={open}>
    <ControlIcon name="wallet" size={18}/>
    <span>{t("Ví demo","Demo wallet")}</span>
    <strong>{amount}</strong><ControlIcon name="chevron" size={15}/>
  </button>;
}

const positionIcons:Record<string,"wallet"|"borrow"|"lend"|"pool">={wallet:"wallet",debt:"borrow",supply:"lend",lp:"pool"};

export function DemoPortfolio({wallet,close,disabled,initial}:{
  wallet:DemoWallet;close:()=>void;disabled:boolean;initial?:ReceiptTarget;
}) {
  const {t}=useStrategyLanguage();
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{dialog.current?.showModal();},[]);
  const {book,run,conflict,fault,issue}=wallet;
  const [target,setTarget]=useState(initial);
  const runId=target?.runId;
  const review=useMemo(()=>book && runId ? reviewDemoRun(book,runId) : undefined,[book,runId]);
  const step=target?.step;
  const reviewing=!!(step && review?.frames[step-1]);
  const overview=useRef<HTMLDivElement>(null);
  const opener=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    const el=dialog.current;
    if (!el) return;
    if (reviewing) {
      el.scrollTop=0;
      el.querySelector<HTMLElement>("#demo-receipt-title")?.focus({preventScroll:true});
    } else if (opener.current?.isConnected) {
      opener.current.focus();
    } else {
      overview.current?.querySelector<HTMLButtonElement>(".sg-icon")?.focus();
    }
  },[reviewing]);
  const [confirm,setConfirm]=useState<"reset"|"close">();
  const expected=useRef(wallet.raw);
  const active=conflict??run;
  const positions=book ? [...book.inventory.entries()].filter(([key])=>key!=="wallet/USDC" && !key.startsWith("payment/")) : [];
  const titles:Record<string,string>={
    wallet:t("Khả dụng","Available"),debt:t("Nợ gốc","Debt principal"),
    supply:t("Đã gửi","Supplied"),lp:t("Trong pool","Pool holdings"),
  };
  function ask(action:"reset"|"close") {
    expected.current=wallet.raw;
    setConfirm(action);
  }
  return <dialog className="demo-portfolio" data-review={reviewing}
    aria-labelledby={reviewing ? "demo-receipt-title" : "demo-title"} ref={dialog}
    onClose={close}
    onClick={event=>{if (event.target===event.currentTarget) dialog.current?.close();}}>
    {reviewing && review && target && <DemoReviewPanel review={review} step={target.step}
      select={step=>setTarget({...target,step})} back={()=>setTarget(undefined)} close={()=>dialog.current?.close()}/>}
    <div hidden={reviewing} ref={overview}>
      <div className="sg-row">
        <h2 id="demo-title">{t("Ví demo","Demo wallet")}</h2>
        <button type="button" className="sg-icon" aria-label={t("Đóng","Close")} onClick={()=>dialog.current?.close()}>
          <ControlIcon name="close"/>
        </button>
      </div>
      {target && !reviewing && <p role="status" className="sg-amber">{t("Lượt này không còn trong ví.","This run is no longer in the wallet.")}</p>}
      {book && <>
        <p className="demo-muted">{t("Số dư khả dụng","Available balance")}</p>
        <div className="sg-start"><b>{formatted(balance(book.inventory,"USDC"))}</b> USDC</div>
        <h3>{t("Vị thế","Positions")}</h3>
        {positions.length===0 && <p className="demo-muted">{t("Chưa có vị thế. Tiền gửi, tài sản đã đổi và khoản vay sẽ hiện ở đây.",
          "No positions yet. Deposits, converted assets and loans appear here.")}</p>}
        <dl>
          {positions.map(([key,value])=>{
            const [bucket,asset]=key.split("/");
            return <div className="sg-row" key={key}>
              <dt><ControlIcon name={positionIcons[bucket]}/>{titles[bucket]}</dt><dd className={bucket==="debt" ? "sg-amber" : undefined}>{formatted(value)} {asset}</dd>
            </div>;
          })}
        </dl>
        <p className="demo-muted">{t("Dự phòng vẫn nằm trong ví. Số dư chưa tính lãi và phí mạng.",
          "Reserves stay in your wallet. Balances exclude interest and network fees.")}</p>
        <h3>{t("Hoạt động","Activity")}</h3>
        {book.runs.length===0 && <p className="demo-muted">{t("Chưa chạy chiến lược nào.","No runs yet.")}</p>}
        {book.runs.toReversed().map((r,i)=><RunHistory key={r.id} run={r} number={book.runs.length-i}
          review={()=>{
            opener.current=document.activeElement as HTMLElement;
            setConfirm(undefined);
            setTarget({runId:r.id,step:r.steps.length});
          }}/>)}
      </>}
      {fault && <p className="sg-amber" role="alert">{demoMessage(fault,t)}</p>}
      <p className="demo-muted demo-privacy">{t("Chỉ lưu trên trình duyệt này. Không có giao dịch thật.",
        "Stored in this browser only. No real transfers.")}</p>
      {issue && ["lock","storage","busy","changed","unexpected"].includes(issue.code) &&
        <p className="sg-amber" role="alert">{demoMessage(issue,t)}</p>}
      {confirm ? <div className="demo-confirm">
        <p>{confirm==="reset" ? t("Xóa lịch sử và các vị thế demo để về 1,000 USDC?",
          "Clear demo history and positions and return to 1,000 USDC?") :
          t("Kết thúc lượt này? Các bước đã chạy vẫn được giữ trong danh mục.",
            "End this run? Completed steps will remain in your portfolio.")}</p>
        <div>
          <button type="button" className="secondary" disabled={wallet.busy} onClick={()=>setConfirm(undefined)}>{t("Hủy","Cancel")}</button>
          <button type="button" className="primary" disabled={disabled || wallet.busy}
            onClick={async()=>{if (await wallet.manage(confirm,expected.current)) dialog.current?.close();else setConfirm(undefined);}}>
            {confirm==="reset" ? t("Đặt lại ví","Reset wallet") : t("Kết thúc lượt","End run")}
          </button>
        </div>
      </div> : <div className="demo-options">
        {active && deriveStrategyRunStatus(active)==="in_progress" &&
          <button type="button" className="text-action" disabled={disabled || wallet.busy}
            onClick={()=>ask("close")}>{t("Kết thúc lượt đang dở","End current run")}</button>}
        {(!!book?.runs.length || fault?.code==="corrupt") &&
          <button type="button" className="text-action" disabled={disabled || wallet.busy}
            onClick={()=>ask("reset")}>{t("Đặt lại ví demo","Reset demo wallet")}</button>}
      </div>}
    </div>
  </dialog>;
}
