import { useState, type CSSProperties, type ReactNode } from "react";
import { formatted, units } from "@/lib/payments/amount";
import { money, poolChange, tranches, type Drawing, type FlowNode } from "@/lib/strategy/compiler";
import { updateStep } from "@/lib/strategy/edits";
import { fraction, panelFor, type Panel as PanelName, type Plan } from "@/lib/strategy/schema";
import { ControlIcon } from "./ControlIcon";
import { useStrategyLanguage } from "./copy";
import { Parameter } from "./Widgets";

type Props = { drawing:Drawing; disabled:boolean; update:(plan:Plan,key:string)=>void };
const usable=(node:FlowNode)=>!node.issue && node.input!==undefined && node.output!==undefined;

/** The model orders the views. People paid and money owed are never left out. */
export function generatedViews(plan:Plan):PanelName[] {
  const has=(kind:string)=>plan.steps.some(s=>s.kind===kind);
  const required:PanelName[]=[...(has("pay") ? ["payouts" as const] : []),...(has("borrow") ? ["interest" as const] : [])];
  const rest=[...plan.widgets,...plan.steps.map(s=>panelFor[s.kind])].filter(p=>p!=="allocation");
  return [...new Set([...required,...rest])].slice(0,2);
}

function Panel({icon,title,value,note,children}:{icon:ReactNode;title:string;value:string;note:string;children:ReactNode}) {
  return <section className="gen-panel" aria-label={title}>
    <header><span className="gen-icon" aria-hidden="true">{icon}</span><h3>{title}</h3></header>
    <p className="gen-value">{value}</p>
    <p className="gen-note">{note}</p>
    {children}
  </section>;
}

function Slide({label,value,min,max,step=1,set,disabled}:{
  label:string;value:number;min:number;max:number;step?:number;set:(value:number)=>void;disabled:boolean;
}) {
  return <label className="gen-slide"><span>{label}</span>
    <span className="sg-rail" style={{"--portion":(value-min)/(max-min)} as CSSProperties}>
      <input type="range" min={min} max={max} step={step} value={value} disabled={disabled} onChange={e=>set(e.target.valueAsNumber)}/>
    </span>
  </label>;
}

function Payouts({drawing,disabled,update}:Props) {
  const {t,copy}=useStrategyLanguage();
  const people=drawing.nodes.filter(n=>n.step?.kind==="pay");
  const totals=new Map<string,bigint>();
  for (const n of people) if (n.input!==undefined) totals.set(n.source,(totals.get(n.source)??0n)+n.input);
  const largest=people.reduce((max,n)=>n.input!==undefined && n.input>max ? n.input : max,1n);
  const single=totals.size===1;
  return <Panel icon={<ControlIcon name="pay" size={18}/>} title={t("Danh sách nhận tiền","Payout list")}
    value={[...totals].map(([asset,sum])=>money(sum,asset)).join(" + ") || "—"}
    note={people.length+t(" người nhận. Sửa số tiền ngay tại đây."," recipients. Edit any amount here.")}>
    <ul className="gen-people">{people.map(n=><li key={n.id}>
      <span className="gen-avatar" aria-hidden="true">{n.title[0]}</span>
      <span className="gen-person"><b>{n.title}</b>
        {n.issue ? <small className="sg-amber">{copy(n.issue)}</small> :
          single && <i style={{width:Number((n.input??0n)*100n/largest)+"%"}}/>}</span>
      <Parameter label={<span className="visually-hidden">{t("Số tiền cho ","Amount for ")}{n.title}</span>}
        value={n.input===undefined ? "" : formatted(n.input).replaceAll(",","")} disabled={disabled}
        commit={value=>update(updateStep(drawing.plan,n.id,{size:value}),"pay-"+n.id)}/>
      <span className="gen-asset">{n.source}</span>
    </li>)}</ul>
  </Panel>;
}

function Loan({node,drawing,disabled,update}:Props & {node:FlowNode}) {
  const {t}=useStrategyLanguage();
  const [drop,setDrop]=useState(20);
  const deposit=drawing.nodes[node.parent];
  const share=fraction(node.step!.size);
  const ratio=usable(node) && deposit.input ? Number(node.input!*1000n/deposit.input)/10 : undefined;
  const swapped=node.children.map(id=>drawing.nodes[id]).filter(n=>n.step?.kind==="swap" && usable(n));
  const exposed=swapped.reduce((sum,n)=>sum+n.input!,0n);
  return <Panel icon={<ControlIcon name="borrow" size={18}/>} title={t("Rủi ro khoản vay","Loan risk")}
    value={ratio===undefined ? "—" : ratio+"%"}
    note={t("Nợ "+money(node.output,node.asset)+" trên "+money(deposit.input,deposit.source)+" đã gửi.",
      money(node.output,node.asset)+" owed against "+money(deposit.input,deposit.source)+" supplied.")}>
    {share && Number.isInteger(Number(share)) && <Slide label={t("Tỷ lệ vay · ","Borrowed share · ")+share+"%"} min={1} max={100} value={Number(share)} disabled={disabled}
      set={v=>update(updateStep(drawing.plan,node.id,{size:v+"%"}),"loan-"+node.id)}/>}
    {exposed>0n && <>
      <Slide label={t("Nếu "+swapped[0].asset+" giảm "+drop+"%","If "+swapped[0].asset+" falls "+drop+"%")}
        min={0} max={90} step={5} value={drop} disabled={disabled} set={setDrop}/>
      <p className="gen-outcome" role="status"><span>{t("Cần bù để trả nợ gốc","Shortfall on loan principal")}</span>
        <b className={drop ? "sg-amber" : undefined}>{money(exposed*BigInt(drop)/100n,node.asset)}</b></p>
    </>}
    {!!node.interest && <p className="gen-outcome"><span>{t("Chi phí vay "+node.step!.term+" ngày","Borrowing cost, "+node.step!.term+" days")}</span>
      <b>{money(node.interest,node.asset)}</b></p>}
    <p className="gen-note">{t("Chưa tính ngưỡng thanh lý của Blend.","Blend's liquidation threshold is not included.")}</p>
  </Panel>;
}

const periods=[30,90,180,365];
function Earnings({node}:{node:FlowNode}) {
  const {t}=useStrategyLanguage();
  const planned=Number(node.step!.term)||90;
  const [days,setDays]=useState(planned);
  const rate=node.step!.rate;
  const earned=usable(node) && rate ? node.input!*units(rate,true)*BigInt(days)/(units("100")*365n) : undefined;
  return <Panel icon={<ControlIcon name="lend" size={18}/>} title={t("Lãi dự kiến","Projected interest")}
    value={earned===undefined ? "—" : "+"+money(earned,node.source)}
    note={rate ? t(money(node.input,node.source)+" với "+rate+"% APR, chưa trừ phí.",money(node.input,node.source)+" at "+rate+"% APR, before fees.") :
      t("Chưa có lãi suất cho bước này.","No rate for this step yet.")}>
    <div className="gen-periods" role="group" aria-label={t("Thời gian gửi","Holding period")}>
      {[...new Set([...periods,planned])].sort((a,b)=>a-b).map(d=>
        <button key={d} type="button" aria-pressed={days===d} onClick={()=>setDays(d)}>{d} {t("ngày","days")}</button>)}
    </div>
  </Panel>;
}

function Exchange({node,disabled}:{node:FlowNode;disabled:boolean}) {
  const {t}=useStrategyLanguage();
  const [move,setMove]=useState(0);
  const value=usable(node) ? node.input!*BigInt(100+move)/100n : undefined;
  return <Panel icon={<ControlIcon name="swap" size={18}/>} title={t("Biến động "+node.asset,node.asset+" price move")}
    value={money(value,node.source)==="Pending" ? "—" : money(value,node.source)}
    note={t("Giá trị của "+(node.output===undefined ? node.asset : money(node.output,node.asset))+" sau biến động.",
      "Value of "+(node.output===undefined ? node.asset : money(node.output,node.asset))+" after the move.")}>
    <Slide label={t("Giá thay đổi ","Price change ")+(move>0 ? "+" : "")+move+"%"} min={-50} max={50} step={5} value={move}
      disabled={disabled || value===undefined} set={setMove}/>
  </Panel>;
}

function Schedule({node,drawing,disabled,update}:Props & {node:FlowNode}) {
  const {t}=useStrategyLanguage();
  const count=Number(node.step!.term);
  const each=node.input && count && node.input>=BigInt(count) ? tranches(node.input,node.step!.term).each : undefined;
  return <Panel icon={<ControlIcon name="dca" size={18}/>} title={t("Lịch mua "+node.asset,node.asset+" buying plan")}
    value={each===undefined ? "—" : count+" × "+money(each,node.source)}
    note={node.output===undefined ? t("Cần tỷ giá và số lần mua.","Needs a rate and a purchase count.") :
      t("Nhận khoảng ","About ")+money(node.output,node.asset)+t(" nếu tỷ giá không đổi."," if the rate holds.")}>
    <div className="gen-ticks" aria-hidden="true">{Array.from({length:Math.min(count||0,30)},(_,i)=><i key={i}/>)}</div>
    <Parameter integer label={t("Số lần mua","Number of buys")} value={node.step!.term} disabled={disabled}
      commit={term=>update(updateStep(drawing.plan,node.id,{term}),"buys-"+node.id)}/>
  </Panel>;
}

function PoolRisk({node,disabled}:{node:FlowNode;disabled:boolean}) {
  const {t}=useStrategyLanguage();
  const [move,setMove]=useState(50);
  return <Panel icon={<ControlIcon name="pool" size={18}/>} title={t("Rủi ro thanh khoản","Pool risk")} value={poolChange(move)+"%"}
    note={t("So với việc giữ riêng hai tài sản, chưa tính phí nhận được.","Compared with holding both assets, before fees earned.")}>
    <Slide label={t("Giá "+node.asset+" thay đổi ",node.asset+" price change ")+(move>0 ? "+" : "")+move+"%"} min={-90} max={200} step={5}
      value={move} disabled={disabled} set={setMove}/>
  </Panel>;
}

export function GeneratedPanels(props:Props) {
  const {t}=useStrategyLanguage();
  const {drawing}=props;
  const first=(kind:string)=>drawing.nodes.find(n=>n.step?.kind===kind);
  function view(panel:PanelName) {
    if (panel==="payouts") return <Payouts key={panel} {...props}/>;
    const node=panel==="interest" ? first("borrow")??first("lend") : panel==="exchange" ? first("swap") :
      panel==="schedule" ? first("dca") : first("pool");
    if (!node) return;
    const key=panel+node.id;
    switch(panel) {
      case "interest":return node.step!.kind==="borrow" ? <Loan key={key} {...props} node={node}/> : <Earnings key={key} node={node}/>;
      case "exchange":return <Exchange key={key} node={node} disabled={props.disabled}/>;
      case "schedule":return <Schedule key={key} {...props} node={node}/>;
      default:return <PoolRisk key={key} node={node} disabled={props.disabled}/>;
    }
  }
  const views=generatedViews(drawing.plan).map(view).filter(Boolean);
  return views.length ? <section className="gen" aria-label={t("Công cụ cho yêu cầu này","Tools for this request")}>
    <h2>{t("Công cụ cho yêu cầu này","Tools for this request")}</h2>
    <div className="gen-grid">{views}</div>
  </section> : null;
}
