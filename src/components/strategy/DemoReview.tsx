import { useRef, type KeyboardEvent } from "react";
import { balance, type DemoAccount, type DemoReview } from "@/lib/demo/ledger";
import { formatted, units } from "@/lib/payments/amount";
import { money, type FlowNode } from "@/lib/strategy/compiler";
import { ControlIcon } from "./ControlIcon";
import { useStrategyLanguage } from "./copy";
import { DiagramFrame } from "./Diagram";

export type ReceiptTarget={runId:string;step:number};

type ViewProps={
  review:DemoReview;
  step:number;
  select:(step:number)=>void;
  back:()=>void;
  close:()=>void;
};

function RecordedCard({node,review,step,select}:Pick<ViewProps,"review"|"step"|"select"> & {node:FlowNode}) {
  const {t,title}=useStrategyLanguage();
  const {id,source}=node;
  if (!node.step) return <div className="sg-card" data-node={0} data-kind="source">
    <div className="sg-pick" data-long={money(node.output,node.asset).length>17}>
      <span className="sg-caption">{t("Vốn kế hoạch","Plan budget")}</span>
      <span className="sg-start"><b>{formatted(node.output!)}</b> {node.asset}</span>
    </div>
  </div>;
  const receipt=review.frames[id-1]?.receipt;
  const caption=t("Bước ","Step ")+id;
  return <div className="sg-card" data-kind={node.step.kind} data-node={id} data-active={step===id} data-pending={!receipt}>
    {receipt ? <button type="button" className="sg-pick" aria-pressed={step===id}
      data-long={money(units(receipt.input,true),source).length>17} onClick={()=>select(id)}>
      <span className="sg-about">
        <span className="sg-status">{caption}</span>
        <b>{title(node)}</b>
      </span>
      <span className="sg-value">{formatted(units(receipt.input,true))} <span>{source}</span></span>
    </button> : <div className="sg-pick">
      <span className="sg-about"><span className="sg-status">{caption}</span><b>{title(node)}</b></span>
      <span className="sg-status">{t("Chưa chạy","Not run")}</span>
    </div>}
  </div>;
}

function StepBalances({review,step}:Pick<ViewProps,"review"|"step">) {
  const {t}=useStrategyLanguage();
  const {receipt,before,after}=review.frames[step-1];
  const node=review.drawing.nodes[step];
  const labels:Record<DemoAccount,string>={
    wallet:t("Ví","Wallet"),supply:t("Tiền gửi","Supplied"),debt:t("Nợ gốc","Debt principal"),
    lp:t("Trong pool","In pool"),payment:t("Đã trả","Paid"),
  };
  // The payment bucket is a cumulative outflow for all recipients, not a
  // balance held by the payee. A reserve has no delta and stays in cash.
  const rows=receipt.changes.length ? receipt.changes.filter(c=>c.account!=="payment") :
    [{account:"wallet" as const,asset:node.source}];
  return <table className="demo-balances">
    <caption className="visually-hidden">{t("Số dư khi chạy bước ","Balances at step ")}{step}</caption>
    <thead><tr>
      <th scope="col">{t("Tài khoản","Account")}</th>
      <th scope="col">{t("Trước","Before")}</th>
      <th scope="col">{t("Sau","After")}</th>
    </tr></thead>
    <tbody>{rows.map(({account,asset})=><tr key={account+"/"+asset}>
      <th scope="row">{labels[account]} · {asset}</th>
      <td>{formatted(balance(before,asset,account))}</td>
      <td className={account==="debt" ? "sg-amber" : undefined}>{formatted(balance(after,asset,account))}</td>
    </tr>)}</tbody>
  </table>;
}

export function DemoReviewPanel({review,step,select,back,close}:ViewProps) {
  const {t,title}=useStrategyLanguage();
  const heading=useRef<HTMLHeadingElement>(null);
  const {drawing,frames,run}=review;
  const node=drawing.nodes[step], {receipt}=frames[step-1];
  const kind=node.step!.kind;
  const amount=money(units(receipt.input,true),node.source);
  const mode=receipt.mode==="batch" ? "Batch" : t("Từng bước","Step by step");
  const provider=receipt.feed?.name || (node.step!.rate ? t("Nhập tay","Manual") : "");
  const when=new Date(receipt.at).toISOString();
  const caption=kind==="swap" || kind==="dca" ? amount+" → "+money(units(receipt.output),node.asset) :
    kind==="reserve" ? amount+t(" giữ trong ví"," kept in the wallet") :
    kind==="pay" ? t("Trả ","Pay ")+node.title+" · "+amount : title(node)+" · "+amount;
  function move(id:number) {
    if (!frames[id-1]) return;
    select(id);
    // Keep the header and navigation reachable on a long, narrow diagram.
    const dialog=heading.current?.closest("dialog");
    if (dialog?.scrollTop) {
      dialog.scrollTop=0;
      heading.current?.focus({preventScroll:true});
    }
  }
  function navigate(event:KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
    if (event.key!=="ArrowLeft" && event.key!=="ArrowRight") return;
    event.preventDefault();
    move(step+(event.key==="ArrowRight" ? 1 : -1));
  }
  return <div className="demo-review" onKeyDown={navigate}>
    <header className="demo-review-head">
      <button type="button" className="text-action" onClick={back}>
        <ControlIcon name="chevron" size={16}/>{t("Danh mục","Portfolio")}
      </button>
      <span>{t("Lượt ","Run ")}{review.number} · {frames.length}/{run.plan.steps.length} {t("đã chạy","done")}</span>
      <button type="button" className="sg-icon" onClick={close} aria-label={t("Đóng","Close")}><ControlIcon name="close"/></button>
    </header>
    <div className="demo-review-info">
      <p className="demo-muted">{t("Bước ","Step ")}{step} · {mode}{provider && " · "+provider}
        {kind==="dca" && " · "+node.step!.term+t(" lần mua"," buys")}
        {" · "}<time dateTime={when}>{when.slice(0,19).replace("T"," ")} UTC</time>
      </p>
      <h2 id="demo-receipt-title" ref={heading} tabIndex={-1} aria-live="polite">{caption}</h2>
      {frames.length>1 && <div className="demo-review-nav">
        <button type="button" aria-label={t("Bước trước","Previous step")} disabled={step===1}
          onClick={()=>move(step-1)}><ControlIcon name="chevron" size={17}/></button>
        <button type="button" aria-label={t("Bước sau","Next step")} disabled={step===frames.length}
          onClick={()=>move(step+1)}><ControlIcon name="chevron" size={17}/></button>
      </div>}
    </div>
    <StepBalances review={review} step={step}/>
    <DiagramFrame drawing={drawing} selected={step} recorded={frames.length}
      label={t("Sơ đồ lượt demo","Recorded demo diagram")}
      renderCard={card=><RecordedCard node={card} review={review} step={step} select={move}/>}/>
    <p className="demo-muted">{t("Biên nhận mô phỏng. Xem lại không làm thay đổi số dư.",
      "Demo receipt. Reviewing it leaves the wallet unchanged.")}</p>
  </div>;
}
