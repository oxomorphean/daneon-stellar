import { useState, type CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import { known } from "@/lib/market/types";
import { balance } from "@/lib/demo/ledger";
import { decimal, units } from "@/lib/payments/amount";
import type { Token } from "@/lib/trade/tokens";
import type { Earn } from "@/lib/trade/types";
import { Knob, show } from "../canvas/parts";
import { compact, Mark, Pills, px, signed, Waiting } from "./parts";
import { useFeed } from "./useFeed";
import { useBook } from "./useBook";
import { Review, type Draft } from "./Review";
import { useAccount } from "../wallet/Account";

const rate=(n:number)=>n.toFixed(2)+"%";
export function Reserves({earn,choose,chosen}:{earn:Earn;choose?:(asset:"XLM"|"USDC"|"EURC")=>void;chosen?:string}) {
  const {t}=useLanguage();
  return <table className="market reserves"><thead><tr><th scope="col">{t("Tài sản","Asset")}</th><th scope="col">{t("Gửi","Supply")}</th><th scope="col">{t("Vay","Borrow")}</th><th scope="col">{t("Đang dùng","In use")}</th><th scope="col" data-col="volume">{t("Còn rút được","Available")}</th></tr></thead>
    <tbody>{[...earn.rows].sort((a,b)=>b.supply-a.supply).map(r=><tr key={r.asset} data-on={chosen===r.asset} onClick={choose && (()=>choose(r.asset))}><th scope="row"><Mark token={r.asset}/>{choose ? <button type="button" aria-pressed={chosen===r.asset}>{r.asset}</button> : <b>{r.asset}</b>}</th>
      <td><b>{rate(r.supply)}</b></td><td><b>{rate(r.borrow)}</b></td><td><span className="used" style={{"--u":r.used*100+"%"} as CSSProperties}>{(r.used*100).toFixed(r.used<.01 ? 1 : 0)}%</span></td><td data-col="volume">{compact(Math.max(0,r.supplied-r.borrowed))}</td></tr>)}</tbody></table>;
}

const notes:[Token,string,string][]=[["USDY","Kho bạc Mỹ, USD","US Treasuries, USD"],["USTRY","Kho bạc Mỹ, USD","US Treasuries, USD"],["CETES","Kho bạc Mexico, theo peso","Mexican bills, in pesos"],["TESOURO","Kho bạc Brazil, theo real","Brazilian bills, in reais"]];
export function EarnPage({open,portfolio,simulate}:{open:(token:Token)=>void;portfolio:()=>void;simulate:()=>void}) {
  const {t}=useLanguage(), earn=useFeed<"earn">({kind:"earn"},60_000), [days,setDays]=useState<30|90|180>(90);
  const series=useFeed<"series">({kind:"series",assets:["USDY","USTRY","CETES","TESOURO"],days} as never);
  const [asset,setAsset]=useState<"XLM"|"USDC"|"EURC">("USDC"), [amount,setAmount]=useState(500), [term,setTerm]=useState(90);
  const now=earn.data?.rows.find(r=>r.asset===asset), gain=now ? amount*now.supply/100*term/365 : undefined;
  const {signer,balances}=useAccount(), book=useBook(), real=signer==="wallet", [draft,setDraft]=useState<Draft>(), size=units(amount.toFixed(7));
  const have=real ? balances && units(balances[asset]??"0",true) : book && balance(book.inventory,asset), short=have!==undefined && size>have;
  return <div className="page">
    <header className="page-head"><h1>{t("Sinh lãi","Earn")}</h1></header>
    <div className="desk" data-kind="earn">
      <section className="panel"><h2>{t("Gửi và vay trên Blend","Lend and borrow on Blend")}</h2>
        {earn.data ? <Reserves earn={earn.data} chosen={asset} choose={setAsset}/> : <Waiting error={earn.error} retry={earn.retry} rows={3}/>}
        <p className="note">{t("Lãi suất hiện tại, thay đổi liên tục. Chưa gồm thưởng BLND.","Current rates, which move all the time. BLND rewards are not included.")}</p></section>
      <section className="panel"><h2>{t("Gửi ","Supply ")}{asset}</h2>
        <dl className="stats"><div data-lead="true"><dt>{t("Lãi dự tính","Estimated interest")}</dt><dd data-testid="earn-gain">{gain===undefined ? "—" : "+"+show(gain)} <small>{asset}</small></dd></div></dl>
        <div className="knobs"><Knob label={t("Số tiền","Amount")} value={amount} min={10} max={Math.max(10_000,amount)} step={10} unit={asset} change={setAmount}/><Knob label={t("Số ngày","Days")} value={term} min={1} max={365} step={1} unit="" change={n=>setTerm(Math.round(n))}/></div>
        <button type="button" className="act" disabled={!known(asset) || !now || short || !real && !book} onClick={()=>{if (known(asset) && now) setDraft({kind:"supply",asset,amount:decimal(size),rate:now.supply,days:term,gain:gain??0});}}>{!known(asset) ? t("Chưa hỗ trợ gửi EURC","EURC deposits are not supported yet") : short ? (real ? t("Ví không đủ ","Not enough ") : t("Ví demo không đủ ","Not enough "))+asset : t("Gửi ","Supply ")+asset}</button>
        <button type="button" className="quiet" onClick={simulate}>{t("Vay USDC bằng XLM","Borrow USDC against XLM")}</button>
        {draft && <Review draft={draft} close={()=>setDraft(undefined)} opened={portfolio}/>}</section>
      <section className="panel" data-wide="true"><div className="toolbar"><h2>{t("Token kho bạc","Treasury tokens")}</h2><Pills label={t("Khoảng thời gian","Period")} value={days} options={([30,90,180] as const).map(d=>[d,d+t(" ngày","d")] as const)} pick={setDays}/></div>
        {!series.data ? <Waiting error={series.error} retry={series.retry} rows={4}/> : <ul className="treasury">{notes.map(([code,vi,en])=>{const rows=series.data!.lines.find(l=>l.asset===code)?.rows??[], first=rows[0]?.[1], last=rows.at(-1)?.[1], move=first && last ? (last/first-1)*100 : undefined;
          return <li key={code}><button type="button" onClick={()=>open(code)}><Mark token={code}/><span><b>{code}</b><small>{t(vi,en)}</small></span><span><b data-up={(move??0)>=0} className="change">{move===undefined ? "—" : signed(move)}</b><small>{px(last)} USDC</small></span></button></li>;})}</ul>}
        <p className="note">{t("Mức đổi giá thật theo USDC, gồm cả tỷ giá peso và real. Không phải lãi suất cam kết.","Actual price change in USDC, including peso and real exchange rates. Not a promised yield.")}</p></section>
    </div>
  </div>;
}
