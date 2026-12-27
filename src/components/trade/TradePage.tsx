import { useState } from "react";
import { useLanguage } from "@/lib/language";
import { balance } from "@/lib/demo/ledger";
import { exitAssets, type ExitAsset } from "@/lib/market/types";
import { listed, TOKENS, type Token } from "@/lib/trade/tokens";
import type { Frame } from "@/lib/trade/types";
import { shorten } from "@/lib/wallet/wallet";
import { BookPanel, TradesPanel } from "./Book";
import { Candles } from "./Candles";
import { marketFor, Orders } from "./Orders";
import { Change, compact, Mark, Pills, px, Waiting } from "./parts";
import { Ticket, type Order } from "./Ticket";
import { useBook, useOrders } from "./useBook";
import { useFeed } from "./useFeed";

export const frameNames:readonly (readonly [Frame,string])[]=[["15m","15m"],["1h","1H"],["4h","4H"],["1d","1D"]];
export function TradePage({asset,open,openExit,portfolio}:{asset:Token;open:(token:Token)=>void;openExit:(asset:ExitAsset)=>void;portfolio:()=>void}) {
  const {t}=useLanguage(), info=TOKENS[asset];
  const [pair,setPair]=useState<"USDC"|"XLM">("USDC"), [frame,setFrame]=useState<Frame>("1h"), [side,setSide]=useState<"book"|"trades">("book");
  const [order,setOrder]=useState<Order>({side:"buy",pay:"USDC",amount:"100"}), [price,setPrice]=useState("");
  const quote=asset==="XLM" ? "USDC" : pair;
  const board=useFeed<"board">({kind:"board"},60_000), candles=useFeed<"candles">({kind:"candles",asset,quote,frame} as never,60_000), book=useFeed<"book">(side==="book" ? {kind:"book",asset,quote} as never : null,20_000), tape=useFeed<"trades">(side==="trades" ? {kind:"trades",asset,quote} as never : null,20_000), facts=useFeed<"facts">({kind:"facts",asset} as never);
  const row=board.data?.rows.find(r=>r.code===asset), wallet=useBook(), orders=useOrders().filter(o=>o.asset===asset), f=facts.data;
  const held=wallet ? Number(balance(wallet.inventory,asset))/1e7 : 0, spot=marketFor(board.data,asset,asset==="XLM" ? "USDC" : order.pay);
  const flags=f ? [f.approval && t("Cần nhà phát hành duyệt","Needs issuer approval"),f.freeze && t("Có thể bị đóng băng","Issuer can freeze"),f.clawback && t("Có thể bị thu hồi","Issuer can claw back")].filter(Boolean) as string[] : [];
  return <div className="page">
    <header className="token-head"><Mark token={asset} size={46}/>
      <div><h1><select value={asset} aria-label={t("Chọn token","Choose a token")} onChange={event=>open(event.target.value as Token)}>{listed.map(c=><option key={c}>{c}</option>)}</select></h1><p>{info.name}</p></div>
      <p className="big" data-testid="token-price">{px(row?.price)} <small>USDC</small></p><Change value={row?.day}/>
      <dl><div><dt>{t("7 ngày","7 days")}</dt><dd><Change value={row?.week}/></dd></div><div><dt>{t("Khối lượng 24h","24h volume")}</dt><dd>{row?.volume==null ? "—" : compact(row.volume)} <small>USDC</small></dd></div>
        {f?.holders ? <div><dt>{t("Ví nắm giữ","Holders")}</dt><dd>{compact(f.holders)}</dd></div> : null}</dl></header>
    <div className="desk"><div>
      <section className="panel" aria-label={t("Biểu đồ","Chart")}><div className="toolbar">{asset!=="XLM" && <Pills label={t("Cặp","Pair")} value={pair} options={[["USDC",asset+"/USDC"],["XLM",asset+"/XLM"]]} pick={next=>{setPair(next);setOrder(old=>({...old,pay:next}));setPrice("");}}/>}<Pills label={t("Khung giờ","Interval")} value={frame} options={frameNames} pick={setFrame}/></div>
        {candles.data ? <Candles key={asset+quote+frame} rows={candles.data.rows} frame={frame} quote={quote}/> : <Waiting error={candles.error} retry={candles.retry} rows={7}/>}</section>
      <section className="panel" aria-label={t("Sổ lệnh","Order book")}><div className="toolbar"><Pills label={t("Dữ liệu","View")} value={side} options={[["book",t("Sổ lệnh","Order book")],["trades",t("Vừa khớp","Trades")]]} pick={setSide}/></div>
        {side==="trades" ? tape.data ? <TradesPanel trades={tape.data.rows} asset={asset}/> : <Waiting error={tape.error} retry={tape.retry} rows={9}/> : !book.data ? <Waiting error={book.error} retry={book.retry} rows={9}/> : <BookPanel book={book.data} quote={quote} asset={asset} pick={quote===(asset==="XLM" ? "USDC" : order.pay) ? p=>setPrice(px(p).replaceAll(",","")) : undefined}/>}</section>
      </div><div>
      <section className="panel" aria-label={t("Đặt lệnh","Order")}><Ticket key={asset} asset={asset} order={order} change={patch=>setOrder(old=>({...old,...patch}))} price={price} setPrice={setPrice} market={spot} portfolio={portfolio}/></section>
      <section className="panel" aria-label={t("Thông tin","Details")}>
        <h2>{t("Của bạn","Yours")}</h2><dl className="facts"><div><dt>{t("Ví demo","Demo wallet")}</dt><dd>{compact(held)} {asset}</dd></div>{held>0 && row?.price ? <div><dt>{t("Giá trị","Value")}</dt><dd>{compact(held*row.price)} USDC</dd></div> : null}</dl>
        <Orders orders={orders} board={board.data} open={o=>setOrder({side:o.side,pay:o.pay,amount:o.amount})}/>
        <h2>Token</h2><dl className="facts">
          {f?.supply && row?.price ? <div><dt>{t("Giá trị trên Stellar","Value on Stellar")}</dt><dd>{compact(f.supply*row.price)} USDC</dd></div> : null}
          <div><dt>{t("Nhà phát hành","Issuer")}</dt><dd>{info.issuer ? <a href={"https://stellar.expert/explorer/public/asset/"+asset+"-"+info.issuer} target="_blank" rel="noreferrer">{f?.domain??shorten(info.issuer)}</a> : t("Đồng gốc của mạng","Native to the network")}</dd></div>
          {info.issuer && f && <div><dt>{t("Quyền của họ","Their powers")}</dt><dd>{flags.length ? flags.join(", ") : t("Không đóng băng, không thu hồi","No freeze, no clawback")}</dd></div>}</dl>
        {(exitAssets as string[]).includes(asset) && <button type="button" className="quiet" onClick={()=>openExit(asset as ExitAsset)}>{t("Xem đường thoát theo cỡ lệnh","Check the exit at larger sizes")}</button>}
      </section></div>
    </div>
  </div>;
}
