import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { fillInput, type DemoInput, type Fill } from "@/lib/demo/ledger";
import { formatted, SCALE, units } from "@/lib/payments/amount";
import { rehearse, scenarios, type Scenario } from "@/lib/settlement/rehearsal";
import type { Prepared } from "@/lib/settlement/testnet";
import type { SigningGroup } from "@/lib/settlement/groups";
import { compile } from "@/lib/strategy/compiler";
import { checkPlan, type Plan } from "@/lib/strategy/schema";
import { demoOffers, MAX_ORDERS } from "@/lib/trade/orders";
import type { Token } from "@/lib/trade/tokens";
import { HoldToSign } from "../stage/HoldToSign";
import { faultMessage, HashLine } from "../strategy/Checkout";
import { demoMessage } from "../strategy/demoCopy";
import { useDemoWallet } from "../strategy/useDemoWallet";
import { useTestnet } from "../strategy/useTestnet";
import { brief, useAccount } from "../wallet/Account";
import { Mark, px } from "./parts";

export type Swap={kind:"swap";side:"buy"|"sell";asset:Token;pay:"USDC"|"XLM";fill:Fill;least:string;impact:number|null;via:string[];
  /** Set for a limit order. The fill then holds what it would give at that price. */
  limit?:number};
export type Supply={kind:"supply";asset:"USDC"|"XLM";amount:string;rate:number;days:number;gain:number};
export type Draft=Swap|Supply;
const nice=(v:string)=>formatted(units(v,true));
/** Rounded down, so a large amount fits on one line and never reads as more than it is. */
const short=(v:string)=>{ const n=units(v,true);return formatted(n>=SCALE*1000n ? n/SCALE*SCALE : n); };
type Fact={label:string;value:ReactNode;bad?:boolean};

/** One order as one plan step, so the demo ledger and the Testnet service read the same thing. */
function jobFor(draft:Draft):{plan:Plan;input:DemoInput;group:SigningGroup;minimums?:Prepared["minimums"]} {
  if (draft.kind==="supply") {
    const plan=checkPlan({capital:draft.amount,asset:draft.asset,steps:[{parent:0,kind:"lend",size:"100%",target:"Blend",rate:draft.rate.toFixed(2),term:String(draft.days)}],widgets:[]});
    return {plan,input:{plan,market:false,drawing:compile(plan)},group:{id:1,kind:"blend",steps:[1]}};
  }
  const {fill}=draft, plan=checkPlan({capital:fill.amount,asset:fill.from,steps:[{parent:0,kind:"swap",size:"100%",target:fill.to,rate:"",term:""}],widgets:[]});
  return {plan,input:fillInput(plan,fill),group:{id:1,kind:"payments",steps:[1]},minimums:[{stepId:1,amount:draft.least,asset:fill.to}]};
}

function Frame({title,draft,done,received,facts,locked,leave,children,actions,foot}:{title:string;draft:Draft;done:boolean;received?:{label:string;amount:string};facts:Fact[];locked:boolean;leave:()=>void;children?:ReactNode;actions:ReactNode;foot?:ReactNode}) {
  const {t}=useLanguage(), box=useRef<HTMLDialogElement>(null);
  useEffect(()=>{ const el=box.current;el?.showModal();return ()=>el?.close(); },[]);
  const from=draft.kind==="swap" ? draft.fill.from : draft.asset, amount=draft.kind==="swap" ? draft.fill.amount : draft.amount;
  return <dialog ref={box} className="review" aria-labelledby="review-title" onCancel={event=>{event.preventDefault();if (!locked) leave();}} onClick={event=>{if (event.target===event.currentTarget && !locked) leave();}}>
    <div>
      <h2 id="review-title">{title}</h2>
      <div className="review-flow" data-done={done}><p><Mark token={from}/><span>{draft.kind==="swap" ? t("Trả","Pay") : t("Gửi","Supply")}</span><b>{short(amount)}</b> {from}</p><i aria-hidden="true">↓</i>
        {draft.kind==="swap" ? <p><Mark token={draft.fill.to}/><span>{received?.label ?? t("Nhận","Receive")}</span><b>{short(received?.amount ?? draft.fill.received)}</b> {draft.fill.to}</p> :
          <p><Mark token="BLND"/><span>Blend</span><b>{draft.rate.toFixed(2)}%</b> {t("mỗi năm","a year")}</p>}</div>
      {facts.length>0 && <dl className="facts">{facts.map(f=><div key={f.label}><dt>{f.label}</dt><dd data-bad={f.bad}>{f.value}</dd></div>)}</dl>}
      {children}
      <div className="review-actions">{actions}</div>
      {foot}
    </div>
  </dialog>;
}
function useCopy(draft:Draft) {
  const {t}=useLanguage();
  const facts:Fact[]=draft.kind==="supply" ? [{label:t("Lãi dự tính ","Estimated interest, ")+draft.days+t(" ngày"," days"),value:"+"+px(draft.gain)+" "+draft.asset}] : draft.limit ? [{label:t("Khi giá chạm","When price reaches"),value:px(draft.limit)+" "+draft.pay}] :
    [...(draft.impact!==null ? [{label:t("Trượt giá do cỡ lệnh","Price impact"),value:draft.impact.toFixed(2)+"%",bad:draft.impact>=2}] : []),{label:t("Đường đi","Route"),value:[draft.fill.from,...draft.via,draft.fill.to].join(" → ")}];
  return draft.kind==="supply" ? {facts,ask:t("Xác nhận gửi","Confirm deposit"),over:t("Đã gửi vào Blend","Deposit complete")} : draft.limit ? {facts,ask:t("Đặt lệnh chờ","Place limit order"),over:t("Đã đặt lệnh chờ","Order placed")} :
    {facts,ask:t("Xác nhận đổi","Confirm swap"),over:t("Đã đổi xong","Swap complete")};
}

/** The last look before signing. Figures are frozen here, so what is signed is what was read. */
export function Review(props:{draft:Draft;close:()=>void;opened?:()=>void}) {
  const {signer}=useAccount();
  // Changing wallets elsewhere must not swap the one under an open review.
  const [real]=useState(signer==="wallet" && !(props.draft.kind==="swap" && props.draft.limit));
  return real ? <LiveReview {...props}/> : <DemoReview {...props}/>;
}

function DemoReview({draft,close,opened}:{draft:Draft;close:()=>void;opened?:()=>void}) {
  const {t}=useLanguage(), copy=useCopy(draft), [placed,setPlaced]=useState<"done"|"full">(), [signed,setSigned]=useState(false);
  const {plan,input}=useMemo(()=>jobFor(draft),[draft]), limit=draft.kind==="swap" && !!draft.limit;
  const wallet=useDemoWallet(plan), {book,run,conflict,busy,raw,manage}=wallet, fault=wallet.issue??wallet.fault, ready=!!book && !conflict && !run;
  // A finished run of the same trade would read as "already done". Close it so this one is its own record.
  const finished=!signed && !!run;
  useEffect(()=>{ if (finished) void manage("close",raw); },[finished]); // eslint-disable-line react-hooks/exhaustive-deps
  const done=placed==="done" || signed && !!run;
  function sign() {
    if (draft.kind==="swap" && draft.limit) {
      try { demoOffers.place({side:draft.side,asset:draft.asset,pay:draft.pay,amount:draft.fill.amount,price:draft.limit});setPlaced("done"); } catch { setPlaced("full"); }
      return;
    }
    setSigned(true);void wallet.start("batch",input);
  }
  function leave() { if (signed && run) void manage("close",raw);close(); }
  const least=draft.kind==="swap" && !limit ? [{label:t("Nhận ít nhất","Receive at least"),value:nice(draft.least)+" "+draft.fill.to}] : [];
  return <Frame title={done ? copy.over : copy.ask} draft={draft} done={done} locked={busy} leave={leave}
    facts={done ? [] : [...least,...copy.facts,{label:t("Ví","Wallet"),value:t("Demo, chưa gửi lên mạng","Demo, nothing is sent")}]}
    actions={<><button type="button" className="quiet" disabled={busy} onClick={leave}>{done ? t("Đóng","Close") : t("Quay lại","Back")}</button>
      {done ? opened && <button type="button" className="act" onClick={()=>{leave();opened();}}>{t("Xem danh mục","View portfolio")}</button> : <HoldToSign disabled={busy || !ready} charge={()=>{}} sign={sign}/>}</>}>
    {conflict && <p className="review-alert" role="alert">{t("Một kế hoạch khác đang chạy dở.","Another plan is unfinished.")} <button type="button" className="link" onClick={()=>void manage("close",raw)}>{t("Dừng kế hoạch đó","End that plan")}</button></p>}
    {fault && !done && <p className="review-alert" role="alert">{demoMessage(fault,t)}{(fault.code==="stale" || fault.code==="missing") && <> <button type="button" className="link" onClick={leave}>{t("Lấy báo giá mới","Get a new quote")}</button></>}</p>}
    {placed==="full" && <p className="review-alert" role="alert">{t("Tối đa "+MAX_ORDERS+" lệnh chờ. Hủy bớt trước.","Up to "+MAX_ORDERS+" open orders. Cancel one first.")}</p>}
  </Frame>;
}

function useClock(on:boolean) {
  const [now,setNow]=useState(()=>Date.now());
  useEffect(()=>{ if (!on) return;const timer=setInterval(()=>setNow(Date.now()),500);return ()=>clearInterval(timer); },[on]);
  return now;
}
const stages=["signing","submitting","confirming"] as const;
function LiveReview({draft,close}:{draft:Draft;close:()=>void}) {
  const {t,locale}=useLanguage(), copy=useCopy(draft), {settlement,account,reload}=useAccount();
  const [job]=useState(()=>jobFor(draft)), [groups]=useState(()=>[job.group]);
  const live=useTestnet(settlement,job.plan,groups,job.minimums), {prepared,busy,fault,address,earlier}=live, state=live.states[0];
  const now=useClock(!!prepared), [asked,setAsked]=useState(false);
  useEffect(()=>{ void live.connect(); },[]); // eslint-disable-line react-hooks/exhaustive-deps
  const done=state.status==="done", at=stages.findIndex(s=>s===state.status), working=at>=0, stuck=!!live.unknown || live.blocked, practice=!!settlement?.rehearsal;
  useEffect(()=>{ if (done) reload(); },[done,reload]);
  const switched=!!address && !working && !done && !stuck && account?.address!==address;
  const left=prepared ? Math.max(0,Math.ceil((prepared.expiresAt-now)/1000)) : 0, ready=!!prepared && left>0 && !busy && !switched;
  const receipt=state.receipt, hash=state.hash??(stuck ? earlier?.hash : undefined), swap=draft.kind==="swap" ? draft : undefined;
  // Only the network knows the final amount. Without it, the promise is shown rather than the quote.
  const received=done && swap ? receipt?.received ? {label:t("Đã nhận","Received"),amount:receipt.received} : {label:t("Nhận ít nhất","Received at least"),amount:swap.least} : undefined;
  const least=prepared?.minimums.find(m=>m.stepId===1);
  const facts:Fact[]=done && receipt ? [...(practice ? [] : [{label:t("Sổ cái","Ledger"),value:receipt.ledger.toLocaleString("en-US")}]),{label:t("Phí mạng","Network fee"),value:receipt.feeXlm+" XLM"},{label:t("Lúc","Time"),value:new Date(receipt.at).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB")}] :
    working || stuck ? [] : [...(swap ? [{label:t("Nhận ít nhất","Receive at least"),value:nice(least?.amount??swap.least)+" "+swap.fill.to}] : []),...copy.facts,
      {label:t("Phí mạng tối đa","Maximum network fee"),value:prepared ? prepared.feeXlm+" XLM" : "…"},{label:t("Ví","Wallet"),value:(address ? brief(address)+" · " : "")+(practice ? t("Diễn tập","Rehearsal") : "Testnet")},
      ...(ready ? [{label:t("Còn hiệu lực","Valid for"),value:Math.floor(left/60)+":"+String(left%60).padStart(2,"0")}] : [])];
  const message=stuck ? asked && !busy ? t("Vẫn chưa có kết quả. Đợi vài giây rồi kiểm tra lại. Đừng ký lại.","Still no result. Wait a few seconds and check again. Do not sign again.") : t("Đã gửi nhưng chưa rõ kết quả. Đừng ký lại.","Sent, but the result is unknown. Do not sign again.") :
    earlier?.settled && !prepared ? earlier.settled==="done" ? t("Lệnh trước đã được ghi. Xem lại để tránh làm hai lần.","The earlier order was recorded. Check it so you do not repeat it.") : t("Lệnh trước không được thực hiện. Bạn có thể ký lại.","The earlier order was not applied. You can sign again.") :
    switched ? t("Ví trong Varial đã đổi. Kiểm tra lại trước khi ký.","The wallet in Varial changed. Review again before signing.") :
    fault==="trustline" ? t("Ví chưa mở nhận token này.","This wallet does not accept this token yet.") : fault==="unavailable" ? t("Testnet chưa hỗ trợ lệnh này.","Testnet does not support this order yet.") : fault ? faultMessage(fault,t) :
    prepared && !left ? t("Đã quá thời gian ký. Kiểm tra lại để lấy số mới.","The time to sign has passed. Review again for fresh figures.") : "";
  const labels=[t("Ký trong ví","Sign in wallet"),t("Gửi","Send"),t("Xác nhận","Confirm")];
  const title=done ? copy.over : stuck ? t("Chưa rõ kết quả","Result unknown") : working ? [t("Mở ví để ký","Open your wallet to sign"),t("Đang gửi","Sending"),t("Đang xác nhận","Confirming")][at] : copy.ask;
  const check=()=>{ setAsked(false);void (live.unknown ? live.recheck() : live.recheckEarlier()).then(()=>setAsked(true)); };
  return <Frame title={title} draft={draft} done={done} received={received} facts={facts} locked={working} leave={close} foot={practice && !done && <Rehearse locked={working || stuck}/>}
    actions={done ? <button type="button" className="act" onClick={close}>{t("Xong","Done")}</button> :
      working ? at ? <p className="note">{t("Đừng đóng cửa sổ này.","Keep this window open.")}</p> : <button type="button" className="quiet" onClick={close}>{t("Hủy","Cancel")}</button> :
      <><button type="button" className="quiet" onClick={close}>{stuck ? t("Đóng","Close") : t("Quay lại","Back")}</button>
        {stuck ? <button type="button" className="act" disabled={busy} onClick={check}>{busy ? t("Đang kiểm tra…","Checking…") : t("Kiểm tra trạng thái","Check status")}</button> :
          ready ? <HoldToSign disabled={false} charge={()=>{}} sign={()=>void live.sign()}/> :
          <button type="button" className="act" disabled={busy} onClick={()=>void (address && !switched ? live.prepare() : live.connect())}>{busy ? t("Đang chuẩn bị…","Preparing…") : t("Kiểm tra lại","Review again")}</button>}</>}>
    {(working || done) && <ol className="track" aria-label={t("Tiến trình","Progress")}>{labels.map((label,i)=><li key={label} data-state={done || i<at ? "done" : i===at ? "active" : "waiting"} aria-current={i===at ? "step" : undefined}>{label}</li>)}</ol>}
    <p role="status" className="visually-hidden">{title}</p>
    {message && <p className="review-alert" role="alert">{message}</p>}
    {hash && <HashLine hash={hash} practice={practice}/>}
  </Frame>;
}

/** Lets each outcome be seen before a backend exists. It never appears outside a rehearsal. */
function Rehearse({locked}:{locked:boolean}) {
  const {t}=useLanguage(), scenario=useSyncExternalStore(rehearse.subscribe,rehearse.now,rehearse.now);
  const names:Record<Scenario,string>={done:t("Thành công","Success"),rejected:t("Từ chối ký","Declined"),changed:t("Giá đổi","Price changed"),funds:t("Thiếu số dư","Low balance"),trustline:t("Chưa mở token","No trustline"),failed:t("Stellar từ chối","Rejected by Stellar"),expired:t("Hết hạn","Expired"),lost:t("Mất kết quả","Result lost")};
  return <label className="rehearse"><span>{t("Diễn tập, chưa gửi gì","Rehearsal, nothing is sent")}</span>
    <select value={scenario} disabled={locked} aria-label={t("Tình huống diễn tập","Rehearsal outcome")} onChange={event=>rehearse.choose(event.target.value as Scenario)}>{scenarios.map(s=><option key={s} value={s}>{names[s]}</option>)}</select></label>;
}
