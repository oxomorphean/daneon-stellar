import { useMemo, useState, type CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import { units } from "@/lib/payments/amount";
import type { Live } from "@/lib/market/types";
import { breakingPoints, CUSHION, lossLimit, maxLtv, outcome, resolve, safeLtv, sampleTerms, shockTable, valid, type Loan, type Terms } from "@/lib/sim/loan";
import { hear, type Trouble } from "@/lib/sim/sentence";
import { Brand, LanguageSelect } from "../Brand";
import { ControlIcon } from "../strategy/ControlIcon";
import { localizedError } from "@/lib/localized-error";
import { useRead } from "../strategy/useMarket";
import { Word } from "../stage/Sentence";
import { Dock } from "./Dock";
import { factor, percent, plainPercent, price, usd } from "./format";
import { Sky } from "./Sky";

const PROBE="1000";
function readTerms(live:Live):Terms|undefined {
  const pool=live.pool, quote=live.quotes[0];
  if (!pool || !quote || pool.XLM.collateral===undefined || pool.USDC.liability===undefined) return;
  return {price:Number(units(quote.received))/Number(units(quote.amount)),supply:Number(pool.XLM.supply),borrow:Number(pool.USDC.borrow),
    collateral:pool.XLM.collateral,liability:pool.USDC.liability};
}

export function Room({loan,setLoan,trouble,setTrouble,live,openStage,openStudio,openExit}:{loan:Loan;setLoan:(loan:Loan)=>void;trouble?:Trouble;
  setTrouble:(trouble?:Trouble)=>void;live:boolean;openStage:()=>void;openStudio:()=>void;openExit:()=>void}) {
  const {t,locale}=useLanguage();
  const [asked,setAsked]=useState(live), [version,setVersion]=useState(0);
  const [edited,setEdited]=useState<Partial<Terms>>({});
  const [text,setText]=useState(""), [past,setPast]=useState<{list:Loan[];key:string}>({list:[],key:""});

  const reading=useRead<Live>(asked ? {kind:"live",blend:true,quotes:[{id:1,from:"XLM",amount:PROBE}]} : null,version);
  // Keep the last good reading on screen while a new one loads.
  const [seen,setSeen]=useState<Live>();
  if (reading.data && reading.data!==seen) setSeen(reading.data);
  const market=useMemo(()=>seen && readTerms(seen),[seen]);
  const missing=!!seen && !market;
  const terms=useMemo(()=>({...(market??sampleTerms),...edited}),[market,edited]);

  const position=resolve(loan,terms), cap=maxLtv(terms);
  const now=outcome(position,terms), {liquidation,loss}=breakingPoints(position,terms);
  const table=shockTable(position,terms), limit=lossLimit(position,terms);
  const start=loan.xlm*terms.price, exposed=now.health!==null && (position.over || now.health<CUSHION);
  const safe=exposed ? safeLtv(position,terms) : 0;

  /** Repeated changes to one number, such as a drag, count as one step back. */
  function change(patch:Partial<Loan>,key="") {
    const next={...loan,...patch};
    if (!valid(next)) return false;
    setPast(old=>key && key===old.key ? old : {list:[...old.list.slice(-19),loan],key});
    setLoan(next);setTrouble(undefined);
    return true;
  }
  function back() {
    const previous=past.list.at(-1);
    if (!previous) return;
    setPast({list:past.list.slice(0,-1),key:""});setLoan(previous);
  }
  function say() {
    const heard=hear(text,loan);
    if ("trouble" in heard) { setTrouble(heard.trouble);return; }
    change(heard.loan);
    setText("");
  }
  const number=(key:keyof Loan,sign=1)=>(value:string)=>value!=="" && Number.isFinite(Number(value)) && change({[key]:Number(value)*sign},key);
  const assume=(key:keyof Terms,low:number,high:number)=>(value:string)=>{
    const n=Number(value);
    if (value==="" || !(n>=low && n<=high)) return false;
    setEdited(old=>({...old,[key]:n}));
    return true;
  };
  function refresh() { setEdited({});setAsked(true);setVersion(v=>v+1); }

  const verdict=position.over ? t("Blend không cho vay nhiều vậy.","Blend will not lend that much.") :
    now.health===null ? t("Không vay, không bị thanh lý.","No loan, no liquidation.") :
    now.liquidated ? t("Bị thanh lý.","Liquidated.") : t("Vẫn trụ được.","Still standing.");
  const why=position.over ? t("Với XLM, mức vay cao nhất là "+cap+"% giá trị thế chấp.","The most you can borrow against XLM is "+cap+"% of its value.") :
    now.health===null ? "" :
    now.liquidated ? liquidation!.shock>=0 ? t("Vị thế này gãy ngay ở giá hiện tại.","This position breaks at today’s price.") :
      t("XLM chỉ cần giảm "+plainPercent(liquidation!.shock)+" là Blend được quyền bán tài sản của bạn.","A fall of "+plainPercent(liquidation!.shock)+" is enough for Blend to sell your collateral.") :
    t("Từ đây XLM phải giảm thêm "+plainPercent((1-liquidation!.price/now.price)*100)+" nữa mới bị thanh lý.","From here XLM would have to fall another "+plainPercent((1-liquidation!.price/now.price)*100)+" to be liquidated.")+
      (now.pnl<-limit ? t(" Nhưng đã lỗ quá "," But the loss is past ")+usd(limit)+" USDC." : "");
  const problem=!trouble ? "" : {
    unclear:t("Phòng này tính khoản vay thế chấp bằng XLM. Thử nói: vay 35%, giá rơi 45%.","This room tests loans backed by XLM. Try: borrow 35%, price falls 45%."),
    side:t("Hiện mới tính được thế chấp XLM để vay USDC, chưa có chiều ngược lại.","Only borrowing USDC against XLM is covered so far, not the reverse."),
    asset:t("Hiện mới tính được XLM và USDC.","Only XLM and USDC are covered so far."),
    range:t("Có con số nằm ngoài giới hạn: tối đa 365 ngày, 6 vòng, giá từ −90% đến +100%.","A number is out of range: up to 365 days, 6 loops, price from −90% to +100%."),
  }[trouble];
  const source=reading.loading ? t("Đang lấy giá trên Stellar…","Reading prices on Stellar…") :
    market && seen ? t("Số liệu thật trên Stellar lúc ","Live from Stellar at ")+new Date(seen.at).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB",{hour:"2-digit",minute:"2-digit"}) :
      t("Số mẫu, không phải giá thị trường","Sample numbers, not market prices");
  const changed=Object.keys(edited).length>0;
  const paused=(seen?.pool?.status??0)>1;
  const falling=position.shock<=0;
  const buying=loan.use==="buy";

  return <div className="stage room" data-liquidated={now.liquidated}>
    <Brand label={null}>
      <button type="button" className="stage-link" onClick={openStage}>{t("Trang chính","Home")}</button>
      <button type="button" className="stage-link stage-wide" onClick={openExit}>{t("Đường thoát","Exit check")}</button>
      <button type="button" className="stage-link" onClick={openStudio}>{t("Phân tích","Analyze")}</button>
      <span className="sg-language" title={t("Tiếng Việt","English")}><LanguageSelect/><ControlIcon name="language" size={19}/></span>
    </Brand>

    <section className="room-say">
      <p className="sentence" data-length="medium">
        {t("Thế chấp","Put up")} <Word label={t("Số XLM thế chấp","XLM collateral")} value={String(loan.xlm)} unit=" XLM" tone={1} step={loan.xlm>=1000 ? 100 : 10} min={1} disabled={false}
          commit={number("xlm")}/> {t("trên Blend, vay","on Blend, borrow")}{" "}
        {loan.debt===undefined ? <Word label={t("Tỷ lệ vay","Loan percentage")} value={String(loan.ltv)} unit="%" tone={0} min={0} max={cap} disabled={false} commit={number("ltv")}/> :
          <Word label={t("Số USDC vay","USDC loan")} value={String(loan.debt)} unit=" USDC" tone={0} step={10} min={1} max={Math.floor(start*cap/100)} disabled={false} commit={number("debt")}/>}{" "}
        {t("để","to")} <button type="button" className="word-switch" onClick={()=>change({use:buying ? "keep" : "buy"})} title={t("Bấm để đổi","Click to switch")}>
          {buying ? t("mua thêm XLM","buy more XLM") : t("giữ USDC","keep USDC")}</button>
        {buying && <>, {t("lặp","looping")} <Word label={t("Số vòng","Loops")} value={String(loan.loops)} unit={t(" vòng",loan.loops===1 ? " time" : " times")} tone={2} max={6} disabled={false} commit={number("loops")}/></>}
        , {t("trong","for")} <Word label={t("Số ngày","Days")} value={String(loan.days)} unit={t(" ngày",loan.days===1 ? " day" : " days")} max={365} disabled={false} commit={number("days")}/>
        . {t("Nếu XLM","What if XLM")}{" "}
        {loan.target!==undefined ? <>{t("về","hits")} <Word label={t("Giá XLM","XLM price")} value={String(loan.target)} unit=" USDC" tone={0} step={.001} disabled={false} commit={number("target")}/></> :
          <><button type="button" className="word-switch" onClick={()=>change({shock:-loan.shock||-10})} title={t("Bấm để đổi","Click to switch")}>{falling ? t("giảm","falls") : t("tăng","rises")}</button>{" "}
            <Word label={t("Mức biến động giá","Price move")} value={String(Math.abs(loan.shock))} unit="%" tone={0} min={0} max={falling ? 90 : 100} disabled={false}
              commit={number("shock",falling ? -1 : 1)}/></>}{t(" thì sao?","?")}
      </p>
    </section>

    <div className="room-main">
      <Sky now={now} start={start} spot={terms.price} liquidation={liquidation} move={shock=>change({shock,target:undefined},"sun")}/>
      <section className="room-result" aria-label={t("Kết quả","Result")}>
        <div role="status"><h1>{verdict}</h1>{why && <p>{why}</p>}</div>
        {exposed && safe>0 && safe<position.ltv && <button type="button" className="room-fix" onClick={()=>change({ltv:safe,debt:undefined})}>
          <span>{t("Giảm vay còn "+safe+"%","Borrow "+safe+"% instead")}</span><small>{t("chịu được cú này, vẫn dư 10%","survives this move with 10% to spare")}</small></button>}
        <dl className="room-numbers">
          <div className="room-pnl"><dt>{t("Lãi lỗ sau "+loan.days+" ngày","Profit or loss after "+loan.days+(loan.days===1 ? " day" : " days"))}</dt>
            <dd data-testid="pnl" data-bad={now.pnl<0}>{usd(now.pnl,true)} <small>USDC · {percent(now.pnlPct)}</small></dd>
            <dd className="room-side">{t("Chỉ giữ XLM: ","Just holding XLM: ")}{usd(now.hold,true)}</dd></div>
          <div className="room-health"><dt>{t("Hệ số an toàn","Health factor")}</dt>
            <dd data-testid="health" data-bad={now.liquidated}>{now.health===null ? "∞" : factor(now.health)}</dd>
            <dd className="room-gauge" aria-hidden="true"><i style={{"--fill":Math.min(100,(now.health??3)/3*100)+"%"} as CSSProperties}/></dd>
            <dd className="room-side">{t("Dưới 1 là bị thanh lý","Below 1 means liquidation")}</dd></div>
        </dl>
        <h2>{t("Điểm gãy","Breaking points")}</h2>
        <ul className="room-breaks">
          <li data-testid="break-liquidation"><span>{t("Bị thanh lý","Liquidated")}</span>
            {liquidation ? <b>{price(liquidation.price)} <small>{percent(liquidation.shock)}</small></b> : <b>{t("Không có","None")}</b>}</li>
          <li data-testid="break-loss"><span>{t("Lỗ quá","Losing over")} <Word label={t("Mức lỗ chịu được","Loss limit")} value={String(Number(limit.toFixed(2)))} unit=" USDC" step={10} min={1} disabled={false}
            commit={number("loss")}/></span>
            {loss ? <b>{price(loss.price)} <small>{percent(loss.shock)}</small></b> : <b>{t("Không có","None")}</b>}</li>
        </ul>
      </section>
    </div>

    <section className="room-table">
      <h2>{t("Bảng giá sốc","Price shocks")}</h2>
      <div className="room-scroll"><table>
        <thead><tr><th scope="col">XLM</th><th scope="col">{t("Giá","Price")}</th><th scope="col">{t("Còn lại","Equity")}</th><th scope="col">{t("Lãi lỗ","P&L")}</th>
          <th scope="col">{t("Chỉ giữ XLM","Just holding")}</th><th scope="col">{t("Hệ số an toàn","Health")}</th></tr></thead>
        <tbody>{table.map(row=><tr key={row.shock} data-now={Math.abs(row.shock-now.shock)<.05} data-dead={row.liquidated}>
          <th scope="row"><button type="button" aria-pressed={Math.abs(row.shock-now.shock)<.05} onClick={()=>change({shock:row.shock,target:undefined})}>{row.shock===0 ? t("Giữ giá","Flat") : percent(row.shock)}</button></th>
          <td>{price(row.price)}</td><td>{usd(row.equity)}</td><td data-bad={row.pnl<0}>{usd(row.pnl,true)}</td><td>{usd(row.hold,true)}</td>
          <td>{row.health===null ? "∞" : factor(row.health)}{row.liquidated && <em>{t("Thanh lý","Liquidated")}</em>}</td></tr>)}</tbody>
      </table></div>
      {table.some(r=>r.liquidated) && <p>{t("Ở dòng bị thanh lý, số thật còn tùy giá lúc bán và phí phạt.","In a liquidated row, the real result also depends on the sale price and the penalty.")}</p>}
    </section>

    <section className="room-terms">
      <h2>{t("Số liệu đang dùng","Numbers in use")}</h2>
      <p role="status">{source}{seen?.pool && market && !reading.loading ? t(", sổ cái ",", ledger ")+seen.pool.ledger : ""}{changed ? t(". Bạn đã sửa vài số.",". You changed some of them.") : "."}{" "}
        <button type="button" onClick={refresh} disabled={reading.loading}>{market ? t("Lấy lại giá","Refresh") : t("Lấy giá thật","Use live prices")}</button></p>
      {(reading.error || missing) && <p role="alert">{t("Chưa lấy được số liệu thật","Live numbers are unavailable")}{market ? t(", đang giữ số lần trước.",", keeping the last reading.") : t(", đang dùng số mẫu.",", using sample numbers.")}{" "}{reading.error && localizedError(reading.error,locale)}</p>}
      {paused && <p role="alert">{t("Pool Blend này đang tạm dừng cho vay.","This Blend pool is not lending at the moment.")}</p>}
      <dl>
        <div><dt>{t("Giá XLM","XLM price")}</dt><dd><Word label={t("Giá XLM đang dùng","XLM price in use")} value={String(Number(terms.price.toFixed(6)))} unit=" USDC" step={.001} disabled={false} commit={assume("price",.0001,1000)}/></dd></div>
        <div><dt>{t("Lãi vay USDC","USDC borrow rate")}</dt><dd><Word label={t("Lãi vay","Borrow rate")} value={String(Number(terms.borrow.toFixed(2)))} unit="%" step={.5} min={0} disabled={false} commit={assume("borrow",0,200)}/></dd></div>
        <div><dt>{t("Lãi gửi XLM","XLM supply rate")}</dt><dd><Word label={t("Lãi gửi","Supply rate")} value={String(Number(terms.supply.toFixed(2)))} unit="%" step={.1} min={0} disabled={false} commit={assume("supply",0,200)}/></dd></div>
        <div><dt>{t("Blend tính XLM","Blend counts XLM at")}</dt><dd>{plainPercent(terms.collateral*100)}</dd></div>
        <div><dt>{t("Blend chia nợ cho","Blend divides debt by")}</dt><dd>{terms.liability}</dd></div>
      </dl>
      <p>{t("Đây là mô phỏng. Coi USDC luôn bằng 1 USD, lãi suất đứng yên, chưa tính phí mạng và trượt giá. Blend dùng nguồn giá riêng, có thể lệch với giá trên sàn. Chưa kiểm tra pool còn đủ USDC để vay.",
        "This is a simulation. It holds USDC at 1 USD and rates constant, and leaves out network fees and slippage. Blend uses its own price feed, which can differ from the exchange. Whether the pool has enough USDC to lend is not checked.")}</p>
    </section>

    <Dock problem={problem} text={text} setText={value=>{setText(value);setTrouble(undefined);}} say={say} back={past.list.length ? back : undefined}
      placeholder={t("Nói thêm để đổi. Ví dụ: vay 35%, giá rơi 45%","Say more to change it. Try: borrow 35%, falls 45%")}/>
  </div>;
}
