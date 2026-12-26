import { useId, useMemo, useState, type CSSProperties } from "react";
import { estimates } from "@/lib/market/replay";
import { exitAssets, type ExitAsset, type Fees } from "@/lib/market/types";
import { decimal, units } from "@/lib/payments/amount";
import { forecast, type Change, type Forecast } from "@/lib/forecast/forecast";
import type { Drawing } from "@/lib/strategy/compiler";
import { coins, percent, plainPercent, usd } from "../sim/format";
import { useStrategyLanguage } from "../strategy/copy";
import type { OpenExit } from "../exit/Exit";
import { StepIcon } from "../strategy/StepIcon";

export function useForecast(drawing:Drawing,fees:Fees|undefined) {
  return useMemo(()=>forecast(drawing,fees && estimates(fees)),[drawing,fees]);
}

type Balance={asset:string;amount:bigint};
const list=(balances:Balance[])=>balances.map(b=>coins(b.amount)+" "+b.asset).join(", ");

/** The words shared by the cards, the home page and the table. */
export function useForecastCopy() {
  const {t}=useStrategyLanguage();
  const after=(days:number)=>t("sau "+days+" ngày","after "+days+(days===1 ? " day" : " days"));
  const change=(f:Forecast,shock:number)=>{
    const value=f.result(shock);
    return value===undefined ? "—" : usd(value,true)+" "+f.asset;
  };
  const resultOf=(f:Forecast)=>!f.complete ? {label:t("Dự tính","Estimate"),value:"—"} : f.days || f.volatile.length ?
    {label:f.days ? t("Dự tính ","Estimated ")+after(f.days) : t("Dự tính ngay sau khi chạy","Estimated right after running"),value:change(f,0)} :
    {label:f.paid.length ? t("Trả ","Paying ")+list(f.paid)+t(", ví còn",", wallet keeps") : t("Ví còn","Wallet keeps"),value:list(f.wallet) || "0 "+f.asset};
  const mover=(f:Forecast)=>f.volatile.length===1 ? f.volatile[0] : t("Giá","Prices");
  return {after,change,resultOf,mover};
}

const signOf=(value:number|undefined)=>value===undefined || Math.abs(value)<.005 ? undefined : value<0 ? "minus" : "plus";

/** One line under the sentence: what the plan makes, and what it loses in a fall. */
export function ForecastLine({forecast:f,plain}:{forecast:Forecast;plain?:boolean}) {
  const {t}=useStrategyLanguage(), {resultOf,change,mover}=useForecastCopy();
  if (!f.complete) return null;
  const main=resultOf(f), earns=f.days>0 || f.volatile.length>0;
  return <p className="fc-line">
    <span>{main.label} <b data-sign={earns ? signOf(f.result(0)) : undefined}>{main.value}</b></span>
    {f.volatile.length>0 && <span>{mover(f)} {t("rơi 30%","down 30%")} <b data-sign={signOf(f.result(-30))}>{change(f,-30)}</b></span>}
    {!plain && <a href="#forecast">{t("Dự tính từng bước","Step estimates")}</a>}
  </p>;
}

function Chip({change}:{change:Change}) {
  const {t}=useStrategyLanguage();
  const where=change.place==="supplied" ? t(" trên Blend"," on Blend") : change.place==="pool" ? t(" trong pool"," in the pool") : "";
  return <span className="fc-chip" data-sign={change.place==="debt" ? "debt" : change.amount<0n ? "minus" : "plus"}>
    {change.place==="debt" && t("Nợ ","Debt ")}{coins(change.amount,true)} {change.asset}{where}</span>;
}

/** Every step as money out and money in, then the whole plan under a price change. */
export function ForecastPanel({drawing,forecast:f,loading,openExit}:{drawing:Drawing;forecast:Forecast;loading:boolean;openExit:OpenExit}) {
  const {t,title,copy}=useStrategyLanguage(), {after,change,resultOf,mover}=useForecastCopy();
  const [shock,setShock]=useState(-30);
  const slider=useId();
  const earns=f.days>0, main=resultOf(f), start=drawing.nodes[0].output??0n;
  // The round trip is counted in USDC, so only a purchase made with USDC can be checked.
  const bought=drawing.nodes.find(n=>(n.step?.kind==="swap" || n.step?.kind==="dca") && n.source==="USDC" && !n.issue && (n.input??0n)>=units("1") && exitAssets.some(a=>a===n.asset));
  const fees=f.steps.some(s=>s.fee), stress=f.result(shock);
  const ratio=stress===undefined || !start ? undefined : stress/(Number(start)/1e7)*100;
  return <section id="forecast" className="fc" aria-labelledby={slider+"-title"}>
    <header className="fc-head">
      <h2 id={slider+"-title"}>{t("Dự tính từng bước","Step estimates")}</h2>
      {!f.complete && <p>{loading ? t("Đang lấy giá…","Getting prices…") : t("Điền đủ lãi suất và tỷ giá để có kết quả chung.","Fill in every rate to see the overall result.")}</p>}
    </header>
    <div className="fc-table" role="table" aria-label={t("Dự tính từng bước","Step estimates")} data-later={earns} data-fees={fees}>
      <div role="row" className="fc-row fc-names">
        <span role="columnheader">{t("Bước","Step")}</span><span role="columnheader">{t("Ra và vào","Out and in")}</span>
        {earns && <span role="columnheader">{t("Tiền lãi","Interest")}</span>}
        {fees && <span role="columnheader">{t("Phí mạng","Network fee")}</span>}
        <span role="columnheader">{t("Ví còn","Wallet after")}</span>
      </div>
      <div role="row" className="fc-row" data-start="true">
        <span role="cell" className="fc-step"><b>{t("Bắt đầu","Start")}</b></span><span role="cell" className="fc-moves"/>
        {earns && <span role="cell" className="fc-blank"/>}{fees && <span role="cell" className="fc-blank"/>}
        <span role="cell" className="fc-wallet" data-name={t("Ví có","Wallet has")}>{coins(start)} {f.asset}</span>
      </div>
      {f.steps.map(s=>{
        const node=drawing.nodes[s.id];
        return <div role="row" className="fc-row" key={s.id} data-bad={!!s.issue && !loading}>
          <span role="cell" className="fc-step"><i aria-hidden="true"><StepIcon node={node}/></i><b>{title(node)}</b></span>
          <span role="cell" className="fc-moves">{s.issue ? loading ? t("Đang lấy giá…","Getting prices…") : copy(s.issue) :
            s.changes.length ? s.changes.map((c,i)=><Chip key={i} change={c}/>) : <span className="fc-still">{t("Giữ nguyên ","Stays put, ")}{coins(node.input??0n)} {node.asset}</span>}</span>
          {earns && <span role="cell" className={s.later || s.unrated ? "fc-later" : "fc-blank"} data-name={t("Tiền lãi","Interest")} data-sign={s.later && (s.later.amount<0n ? "minus" : "plus")}>
            {s.later ? <><b>{coins(s.later.amount,true)} {s.later.asset}</b> <small>{after(s.later.days)}</small></> : s.unrated ? t("Cần lãi suất","Needs a rate") : ""}</span>}
          {fees && <span role="cell" className={s.kind==="reserve" ? "fc-blank" : undefined} data-name={t("Phí mạng","Network fee")}>
            {s.kind==="reserve" ? "" : s.fee===undefined ? t("chưa đo","not measured") : decimal(s.fee)+" XLM"}</span>}
          <span role="cell" className="fc-wallet" data-name={t("Ví còn","Wallet after")}>{s.issue ? "—" : list(s.wallet) || "0 "+f.asset}</span>
        </div>;
      })}
    </div>
    {f.complete && <div className="fc-result" data-stress={f.volatile.length>0}>
      <div><span>{main.label}{f.volatile.length>0 && t(", giá đứng yên",", prices flat")}</span>
        <strong data-sign={earns || f.volatile.length ? signOf(f.result(0)) : undefined}>{main.value}</strong></div>
      {f.volatile.length>0 && <div className="fc-stress">
        <label htmlFor={slider}>{t("Nếu "+mover(f)+" ","If "+mover(f)+" ")}{shock ? shock<0 ? t("rơi ","falls ") : t("tăng ","rises ") : t("đứng yên","stays flat")}{shock ? plainPercent(shock) : ""}</label>
        <strong data-sign={signOf(stress)}>{change(f,shock)} {ratio!==undefined && !!signOf(stress) && <small>{percent(ratio)}</small>}</strong>
        <span className="fc-rail" style={{"--portion":(shock+80)/160} as CSSProperties}>
          <input id={slider} type="range" min="-80" max="80" step="5" value={shock} aria-valuetext={percent(shock)+", "+change(f,shock)}
            onChange={event=>setShock(event.target.valueAsNumber)}/></span>
      </div>}
    </div>}
    <p className="fc-note">{f.assumed && t("Kế hoạch chưa ghi số ngày nên tiền lãi tạm tính cho 30 ngày. ","The plan has no term, so interest assumes 30 days. ")}
      {t("Ước tính theo giá và lãi suất đang hiện, chưa trừ phí mạng và chênh lệch khi bán lại.","Estimated at the prices and rates shown, before network fees and the cost of selling back.")}
      {f.fees!==undefined && f.fees>0n && " "+t("Tổng phí mạng khoảng ","Network fees total about ")+decimal(f.fees)+" XLM."}
      {f.steps.some(s=>s.kind==="pool") && " "+t("Phí thu từ pool chưa được tính.","Pool fee income is not included.")}
      {bought && <>{" "}<button type="button" onClick={()=>openExit(undefined,{asset:bought.step!.target as ExitAsset,amount:Number((Number(bought.input)/1e7).toFixed(2))})}>
        {t("Xem bán lại "+bought.step!.target+" mất bao nhiêu","See what selling "+bought.step!.target+" back costs")}</button></>}</p>
  </section>;
}
