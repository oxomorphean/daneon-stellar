import { useState } from "react";
import { useLanguage } from "@/lib/language";
import { listed, TOKENS, type Group, type Token } from "@/lib/trade/tokens";
import type { Board, BoardRow } from "@/lib/trade/types";
import { Change, compact, Mark, Pills, px, Spark, Waiting } from "./parts";
import { useFeed } from "./useFeed";

export type SortKey="volume"|"day"|"week"|"price";
export function order(rows:BoardRow[],key:SortKey,down=true) {
  return [...rows].sort((a,b)=>{const x=a[key], y=b[key];return x===null ? 1 : y===null ? -1 : down ? y-x : x-y;});
}
export function MarketTable({board,rows,sort,down=true,pick,open}:{board?:Board;rows:BoardRow[];sort:SortKey;down?:boolean;pick?:(key:SortKey)=>void;open:(token:Token)=>void}) {
  const {t}=useLanguage();
  const heads:[SortKey,string][]=[["price",t("Giá","Price")],["day",t("24 giờ","24h")],["week",t("7 ngày","7d")],["volume",t("Khối lượng 24h","24h volume")]];
  return <table className="market" aria-busy={!board}><thead><tr><th scope="col">Token</th>{heads.map(([key,label])=><th scope="col" key={key} data-col={key} aria-sort={sort===key ? down ? "descending" : "ascending" : undefined}>
    {pick ? <button type="button" onClick={()=>pick(key)}>{label}<span aria-hidden="true">{sort===key ? down ? "↓" : "↑" : ""}</span></button> : label}</th>)}<th scope="col" data-col="spark"><span className="visually-hidden">{t("Biểu đồ 7 ngày","7-day chart")}</span></th></tr></thead>
    <tbody>{rows.map(r=><tr key={r.code} data-testid={"row-"+r.code} onClick={()=>open(r.code)}>
      <th scope="row"><Mark token={r.code}/><span><a href={"/trade/"+r.code} onClick={event=>{if (event.metaKey || event.ctrlKey) { event.stopPropagation();return; } event.preventDefault();}}>{r.code}</a><small>{TOKENS[r.code].name}</small></span></th>
      <td><b>{px(r.price)}</b></td><td><Change value={r.day}/></td><td data-col="week"><Change value={r.week}/></td><td data-col="volume">{r.volume===null ? "—" : compact(r.volume)}</td>
      <td data-col="spark"><Spark points={r.spark} up={(r.week??0)>=0}/></td></tr>)}</tbody></table>;
}

const groups:[Group|"all",string,string][]=[["all","Tất cả","All"],["major","Coin lớn","Majors"],["defi","DeFi","DeFi"],["stable","Stablecoin","Stablecoins"],["yield","Kho bạc","Treasuries"]];
export function MarketPage({open}:{open:(token:Token)=>void}) {
  const {t,locale}=useLanguage(), feed=useFeed<"board">({kind:"board"},60_000);
  const [group,setGroup]=useState<Group|"all">("all"), [find,setFind]=useState(""), [sort,setSort]=useState<{key:SortKey;down:boolean}>({key:"volume",down:true});
  const all=feed.data?.rows??[], words=find.trim().toLowerCase();
  const rows=order(all.filter(r=>(group==="all" || TOKENS[r.code].group===group) && (!words || (r.code+" "+TOKENS[r.code].name).toLowerCase().includes(words))),sort.key,sort.down);
  const moved=all.filter(r=>r.day!==null), rising=order(moved,"day").slice(0,1), falling=order(moved,"day",false).slice(0,1), busy=order(all.filter(r=>r.volume),"volume").slice(0,1), waiting=all.length>0 && all.filter(r=>r.volume===null).length>3;
  const cards:[string,BoardRow|undefined,"day"|"volume"][]=[[t("Tăng mạnh nhất 24h","Top gainer, 24h"),rising[0],"day"],[t("Giảm mạnh nhất 24h","Top loser, 24h"),falling[0],"day"],[t("Giao dịch nhiều nhất","Most traded"),busy[0],"volume"]];
  return <div className="page">
    <header className="page-head"><h1>{t("Thị trường","Markets")}</h1>{feed.data && <p>{listed.length} token · {new Date(feed.data.at).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB",{hour:"2-digit",minute:"2-digit"})}</p>}</header>
    <div className="movers">{cards.map(([label,r,show])=><button type="button" key={label} disabled={!r} onClick={()=>r && open(r.code)}><span>{label}</span>{r ? <><Mark token={r.code} size={30}/><b>{r.code}</b>{show==="day" ? <Change value={r.day}/> : <em>{compact(r.volume??0)} USDC</em>}</> : <b>…</b>}</button>)}</div>
    <section className="panel">
      <div className="toolbar"><Pills label={t("Nhóm","Group")} value={group} options={groups.map(([k,a,b])=>[k,t(a,b)] as const)} pick={setGroup}/>
        <input type="search" className="find" value={find} onChange={event=>setFind(event.target.value)} placeholder={t("Tìm token","Find a token")} aria-label={t("Tìm token","Find a token")}/></div>
      {!feed.data ? <Waiting error={feed.error} retry={feed.retry} rows={9}/> : rows.length ? <MarketTable board={feed.data} rows={rows} sort={sort.key} down={sort.down} pick={key=>setSort(old=>({key,down:old.key===key ? !old.down : true}))} open={open}/> :
        <p className="waiting">{t("Không có token nào khớp.","No token matches.")}</p>}
      {waiting && <p className="note" role="status">{t("Giá đang cập nhật bình thường. Mức đổi và khối lượng sẽ có lại trong 5 phút.","Prices are live. Changes and volume return within five minutes.")}</p>}
      <p className="note">{t("Giá và khối lượng tính bằng USDC, từ giao dịch với USDC và XLM trên sàn gốc của Stellar.","Prices and volume in USDC, from trades against USDC and XLM on Stellar’s native exchange.")}</p>
    </section>
  </div>;
}
