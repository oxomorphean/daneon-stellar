import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import type { Exit } from "@/lib/exit/mirror";
import { afterFailure, explorerLink, type SettlementFault, type TransactionReceipt } from "@/lib/settlement/testnet";
import type { Replay } from "@/lib/settlement/replay";
import { usd } from "../sim/format";
import { faultMessage } from "../strategy/Checkout";
import { ControlIcon } from "../strategy/ControlIcon";
import { px } from "../trade/parts";
import { useAccount } from "../wallet/Account";
import { show } from "./parts";

type State={at:"idle"|"opening"|"ready"|"signing"|"trying"|"done";exit?:Exit;receipt?:TransactionReceipt;/** The one sale the ledger refused. */refused?:string;fault?:SettlementFault};
const Proof=({hash}:{hash:string})=><a href={explorerLink(hash)} target="_blank" rel="noreferrer">{hash.slice(0,6)}…</a>;

/** Runs the plan on Testnet with one signature, against a copy of the market the quotes came from. `floor` is for selling it all at once. */
export function ExitSign({plan,floor}:{plan:Exit;floor?:string}) {
  const {t}=useLanguage(), {tryOut}=useAccount(), [state,setState]=useState<State>({at:"idle"}), replay=useRef<Replay>(undefined), stop=useRef<AbortController>(undefined);
  useEffect(()=>()=>stop.current?.abort(),[]);
  // Signing is switched off on this server.
  if (!tryOut) return null;
  // Quotes refresh meanwhile. What is on Testnet is the market as it was when this began.
  const {at,exit=plan,receipt,refused,fault}=state, {asset,sell,wait}=exit, both=!!sell && !!wait, busy=at==="opening" || at==="signing" || at==="trying";
  async function task(during:State["at"],back:State["at"],work:(signal:AbortSignal)=>Promise<Partial<State>>) {
    const mine=stop.current=new AbortController(), signal=AbortSignal.any([mine.signal,AbortSignal.timeout(90_000)]), base:State={...state,exit,fault:undefined};
    setState({...base,at:during});
    try { const next=await work(signal);if (!mine.signal.aborted) setState({...base,at:back,...next}); }
    catch(e) { if (!mine.signal.aborted) setState({...base,at:back==="done" ? "ready" : back,fault:afterFailure(e).fault}); }
  }
  const open=()=>task("opening","idle",async signal=>{ replay.current=await (await import("@/lib/settlement/replay")).openReplay(exit,signal);return {at:"ready"}; });
  const sign=()=>task("signing","done",async signal=>({receipt:await replay.current!.sign(signal)}));
  const all=()=>task("trying","ready",async signal=>{ const tried=await replay.current!.sellAll(floor!,signal);return tried.refused ? {refused:tried.hash} : {fault:"changed"}; });
  const amount=(n:string)=>show(Number(n))+" "+asset, done=at==="done" && receipt;
  return <section className="exit-sign" aria-label={t("Ký trên Testnet","Sign on Testnet")} aria-busy={busy}>
    {at==="idle" || at==="opening" ? <div><p><b>{both ? t("Một chữ ký cho cả hai lệnh","One signature for both orders") : t("Chạy thật trên Testnet","Run it for real on Testnet")}</b>
        <span role="status">{at==="opening" ? t("Đang chép thị trường "+asset+" sang Testnet…","Copying the "+asset+" market to Testnet…") : t("Chạy trên bản sao Testnet của thị trường vừa đọc","Runs on a Testnet copy of the market just read")}</span></p>
        <button type="button" className="act" disabled={busy} onClick={()=>void open()}>{t("Ký thật trên Testnet","Sign for real on Testnet")}</button></div> :
      <><ul>{sell && <li data-done={!!done}>{done && <ControlIcon name="check" size={16}/>}<b>{t("Bán ","Sell ")+amount(sell.amount)}</b><span data-testid="exit-received">{done ? t("nhận ","received ")+usd(Number(receipt.received))+" USDC" : t("nhận ít nhất ","for at least ")+usd(Number(sell.floor))+" USDC"}</span></li>}
          {wait && <li data-done={!!done}>{done && <ControlIcon name="check" size={16}/>}<b>{(done && receipt.offer==="filled" ? t("Đã bán ","Sold ") : t("Chờ bán ","Offer "))+amount(wait.amount)}</b><span data-testid="exit-offer">{t("giá ","at ")+px(Number(wait.price))+(done && receipt.offer!=="filled" ? t(", đang chờ người mua",", waiting for a buyer") : "")}</span></li>}
          {refused && <li data-refused="true"><ControlIcon name="close" size={16}/><b>{t("Bán hết một lần","Sell it all at once")}</b><span>{t("sổ cái từ chối, dưới ngưỡng lỗ ","refused by the ledger, below the loss limit ")}<Proof hash={refused}/></span></li>}</ul>
        <div>{done ? <p><b>{t("Xong, một giao dịch ","Done, one transaction ")}<Proof hash={receipt.hash}/></b><span>{sell && t("Mainnet báo ","Mainnet quoted ")+usd(Number(sell.quoted))+" USDC. "}{t("Token thử, không phải "+asset+" thật.","Test tokens, not real "+asset+".")}</span></p> :
          <><p><span role="status">{at==="signing" ? t("Đang chờ Testnet ghi nhận…","Waiting for Testnet to record it…") : at==="trying" ? t("Đang thử bán hết…","Trying to sell it all…") : t("Ví thử, token thử. Giá xấu hơn mức này thì sổ cái từ chối.","Test wallet, test tokens. At a worse price the ledger refuses.")}</span></p>
            {floor && !refused && <button type="button" className="act" data-quiet="true" disabled={busy} onClick={()=>void all()}>{t("Thử bán hết một lần","Try selling it all")}</button>}
            <button type="button" className="act" disabled={busy} onClick={()=>void sign()}>{t("Ký","Sign")}</button></>}</div></>}
    {fault && <p className="exit-fault" role="alert">{faultMessage(fault,t)}</p>}
  </section>;
}
