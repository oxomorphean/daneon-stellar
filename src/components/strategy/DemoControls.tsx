import { useEffect, useRef, useState } from "react";
import { balance, deriveStrategyRunStatus, type DemoInput, type StrategyRunRecord } from "@/lib/demo/ledger";
import type { RunAction } from "@/lib/demo/run";
import { money } from "@/lib/strategy/compiler";
import { decimal } from "@/lib/payments/amount";
import { useStrategyLanguage } from "./copy";
import { ControlIcon } from "./ControlIcon";
import { demoMessage } from "./demoCopy";
import type { DemoWallet } from "./useDemoWallet";

type Props={
  wallet:DemoWallet;
  input:DemoInput;
  disabled:boolean;
  primary:boolean;
  start:(action:RunAction)=>void;
  open:()=>void;
  review:()=>void;
  restore:(run:StrategyRunRecord)=>void;
  resize:(amount:string)=>void;
  refresh:()=>void;
  edit:(id:number)=>void;
};

type Choice={className:string;label:string;note:string;disabled:boolean;run:()=>void};
function RunMenu({choices}:{choices:Choice[]}) {
  const {t}=useStrategyLanguage();
  const [shown,setShown]=useState(false);
  const root=useRef<HTMLDivElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  useEffect(()=>{
    if (!shown) return;
    const outside=(e:PointerEvent)=>{ if (!root.current?.contains(e.target as Node)) setShown(false); };
    document.addEventListener("pointerdown",outside);
    return ()=>document.removeEventListener("pointerdown",outside);
  },[shown]);
  return <div className="demo-menu" ref={root} onKeyDown={e=>{
    if (e.key==="Escape" && shown) { e.stopPropagation();setShown(false);trigger.current?.focus(); }
  }} onBlur={e=>{ if (e.relatedTarget && !root.current?.contains(e.relatedTarget)) setShown(false); }}>
    <button ref={trigger} type="button" className="text-action demo-more" aria-expanded={shown} onClick={()=>setShown(v=>!v)}>
      {t("Tùy chọn","Options")}<ControlIcon name="chevron" size={16}/>
    </button>
    {shown && <div className="demo-menu-list" role="group" aria-label={t("Cách chạy khác","More ways to run")}>
      {choices.map(c=><button key={c.className} type="button" className={c.className} disabled={c.disabled} aria-label={c.label}
        onClick={()=>{setShown(false);c.run();}}><b>{c.label}</b><small>{c.note}</small></button>)}
    </div>}
  </div>;
}

export function DemoControls({wallet,input,disabled,primary,start,open,review,restore,resize,refresh,edit}:Props) {
  const {t,title}=useStrategyLanguage();
  const {book,conflict,run,operation,issue,fault,raw}=wallet;
  const {plan,drawing}=input;
  const trial=wallet.trial?.input.drawing===drawing ? wallet.trial.book : undefined;
  const completed=run?.steps.length??0;
  const next=completed+1, total=plan.steps.length;
  const ended=run && deriveStrategyRunStatus(run)==="completed";
  const count=completed+"/"+total;
  const blocked=disabled || wallet.busy || !book;
  const focus=primary ? "primary" : "secondary";
  const available=book ? balance(book.inventory,plan.asset) : 0n;
  const faultStep=issue?.stepId ? drawing.nodes[issue.stepId] : undefined;
  const problem=fault??issue;
  const repair=wallet.needsRefresh ? {label:t("Lấy giá mới","Refresh rates"),apply:refresh} :
    issue?.code==="funds" && !issue.stepId && available>0n ?
      {label:t("Dùng ","Use ")+money(available,plan.asset),apply:()=>resize(decimal(available))} :
    issue?.code==="branch" && faultStep ?
      {label:t("Sửa bước ","Edit step ")+faultStep.id,apply:()=>edit(faultStep.id)} : undefined;
  const trialCash=trial && money(balance(trial.inventory,plan.asset),plan.asset);
  return <div className="demo-controls" role="group" aria-label={t("Chạy với ví demo","Run with demo wallet")}>
    {problem && <div className={repair ? "demo-actions demo-fault" : "demo-fault"} role="alert">
      <span>{faultStep && t("Dừng ở bước ","Stopped at step ")+faultStep.id+" · "}{demoMessage(problem,t)}</span>
      {repair ? <button type="button" disabled={blocked} className={focus} onClick={repair.apply}>{repair.label}</button> :
        <button type="button" className="text-action" onClick={open}>{t("Xem ví","View wallet")}</button>}
    </div>}
    {repair ? null : conflict ? <div className="demo-actions">
      <span>{t("Còn lượt đang dở","Unfinished run")} · {conflict.steps.length}/{conflict.plan.steps.length}</span>
      <button className="text-action" type="button" onClick={open}>{t("Danh mục","Portfolio")}</button>
      <button type="button" className={focus} disabled={disabled || wallet.busy} onClick={()=>restore(conflict)}>
        {t("Mở lại sơ đồ","Restore diagram")}</button>
    </div> : ended && !operation ? <div className="demo-actions">
      <span className="demo-complete" role="status"><ControlIcon name="check"/>{t("Hoàn tất ","Completed ")+count}</span>
      <button type="button" className="text-action" disabled={disabled || wallet.busy}
        onClick={()=>void wallet.manage("close",raw)}>{t("Lượt mới","New run")}</button>
      <button type="button" className={focus} onClick={open}>{t("Xem danh mục","View portfolio")}</button>
    </div> : operation ? <div className="demo-actions">
      <span role="status">{operation.action==="dry-run" ? t("Đang thử","Dry run") : t("Đang chạy","Running")} {operation.id}/{total}
        {" · "}{title(drawing.nodes[operation.id])}</span>
      <button type="button" className={focus} onClick={wallet.stop}>
        <ControlIcon name="pause"/>{operation.action==="batch" ? t("Tạm dừng","Pause batch") : t("Dừng","Stop")}</button>
    </div> : <>
      {trial && <div className="demo-trial">
        <p role="status">{t("Chạy thử xong. Dự kiến còn "+trialCash+" trong ví. Số dư chưa đổi.",
          "Dry run complete. Projected cash "+trialCash+". Wallet unchanged.")}</p>
        <button type="button" className="sg-icon" onClick={wallet.clear} aria-label={t("Đóng kết quả chạy thử","Dismiss dry run")}>
          <ControlIcon name="close"/>
        </button>
      </div>}
      <div className="demo-actions" data-idle={completed===0}>
        <span className="demo-counter" role="status">{completed ?
          t("Đã chạy ","Completed ")+count : total+t(" bước",total===1 ? " step" : " steps")}</span>
        <RunMenu choices={[
          {className:"demo-dry",label:t("Chạy thử","Dry run"),note:t("Xem kết quả, số dư không đổi","See the result, balance unchanged"),
            disabled:disabled || wallet.busy || !!fault,run:()=>start("dry-run")},
          {className:"demo-step",label:completed ? t("Bước ","Step ")+next : t("Từng bước","Step by step"),
            note:title(drawing.nodes[next]),disabled:blocked,run:()=>start("step-by-step")},
          {className:"demo-batch",label:completed ? t("Tiếp tục batch","Resume batch") : t("Chạy batch","Run batch"),
            note:t("Chạy liền các bước, có thể tạm dừng","Run every step, pause any time"),disabled:blocked,run:()=>start("batch")},
        ]}/>
        <button type="button" className={focus+" demo-review-open"} disabled={blocked} onClick={review}>
          {completed ? t("Kiểm tra và tiếp tục","Review and continue") : t("Kiểm tra và ký","Review and sign")}</button>
      </div>
    </>}
  </div>;
}
