import { useMemo, useState } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { fits, ladder, LARGEST, largest, SAMPLE_DATE, sampleQuotes, trips, valid, type Order } from "@/lib/exit/exit";
import { hear, type Trouble } from "@/lib/exit/sentence";
import { exitAssets, type ExitAsset, type ExitQuotes } from "@/lib/market/types";
import { Brand, LanguageSelect } from "../Brand";
import { Dock } from "../sim/Dock";
import { Word } from "../stage/Sentence";
import { ControlIcon } from "../strategy/ControlIcon";
import { useRead } from "../strategy/useMarket";
import { Eclipse } from "./Eclipse";

export type OpenExit=(text?:string,known?:Partial<Order>)=>void;
const whole=new Intl.NumberFormat("en-US",{maximumFractionDigits:2}), fine=new Intl.NumberFormat("en-US",{maximumSignificantDigits:5});
const brief=(n:number)=>n>=100_000 ? new Intl.NumberFormat("en-US",{notation:"compact",maximumFractionDigits:2}).format(n) : whole.format(n);
const cents=new Intl.NumberFormat("en-US",{minimumFractionDigits:2,maximumFractionDigits:2});
const tokens=(n:number)=>(n>=1000 ? whole : fine).format(n);
// Two decimals can hide a cost that is just past the limit, so small ones get three.
const share=(n:number)=>(Math.abs(n)<1 ? n.toFixed(3).replace(/0$/,"") : n.toFixed(2))+"%";

export function Exit({order,setOrder,trouble,setTrouble,live,openStage,openStudio,openRoom}:{order:Order;setOrder:(order:Order)=>void;trouble?:Trouble;
  setTrouble:(trouble?:Trouble)=>void;live:boolean;openStage:()=>void;openStudio:()=>void;openRoom:()=>void}) {
  const {t,locale}=useLanguage();
  const [asked,setAsked]=useState(live), [version,setVersion]=useState(0);
  const [text,setText]=useState(""), [past,setPast]=useState<{list:Order[];key:string}>({list:[],key:""});
  const {asset,amount,limit}=order;
  const sizes=useMemo(()=>ladder(amount),[amount]);
  const reading=useRead<ExitQuotes>(asked ? {kind:"exit",asset,sizes} : null,version);
  // Keep the last good reading of this same order while a new one loads.
  const [seen,setSeen]=useState<ExitQuotes>();
  if (reading.data && reading.data!==seen) setSeen(reading.data);
  const current=seen?.asset===asset && seen.rows.map(r=>r.spent).join()===sizes.join() ? seen : undefined;
  const sample=useMemo(()=>asked ? undefined : sampleQuotes(asset,sizes),[asked,asset,sizes]);
  const quotes=current??sample;
  const rows=useMemo(()=>quotes ? trips(quotes) : sizes.map(s=>({spent:Number(s)} as ReturnType<typeof trips>[number])),[quotes,sizes]);
  const now=rows.find(r=>r.spent===amount)??rows[0], best=largest(rows,limit);
  const known=!!quotes, inside=fits(now,limit), stuck=known && now.returned===undefined;

  /** Repeated changes to one number, such as a drag, count as one step back. */
  function change(patch:Partial<Order>,key="") {
    const next={...order,...patch};
    if (!valid(next)) return false;
    setPast(old=>key && key===old.key ? old : {list:[...old.list.slice(-19),order],key});
    setOrder(next);setTrouble(undefined);
    return true;
  }
  function back() {
    const previous=past.list.at(-1);
    if (!previous) return;
    setPast({list:past.list.slice(0,-1),key:""});setOrder(previous);
  }
  function say() {
    const heard=hear(text,order);
    if ("trouble" in heard) { setTrouble(heard.trouble);return; }
    change(heard.order);
    setText("");
  }
  const number=(key:"amount"|"limit")=>(value:string)=>value!=="" && Number.isFinite(Number(value)) && change({[key]:Number(Number(value).toFixed(2))},key);
  function refresh() { setAsked(true);setVersion(v=>v+1); }

  const waiting=!known && !reading.error;
  const verdict=waiting ? t("Đang hỏi giá hai chiều…","Asking for both prices…") : !known ? t("Chưa có giá.","No prices yet.") :
    stuck ? t("Không có đường ra.","No way out.") : inside ? t("Thoát được.","You can get out.") : t("Thoát quá đắt.","Too costly to exit.");
  const why=!known ? "" : stuck ? now.bought===undefined ? t("Sàn Stellar không nhận lệnh mua cỡ này.","The Stellar exchange has no route for a purchase this large.") :
      t("Mua thì được, nhưng không ai mua lại hết số "+asset+" đó.","You can buy, but nobody is there to take all that "+asset+" back.") :
    t("Mua "+whole.format(amount)+" USDC "+asset+" rồi bán lại, bạn nhận về "+cents.format(now.returned!)+" USDC.","Buy "+whole.format(amount)+" USDC of "+asset+", sell it back, and "+cents.format(now.returned!)+" USDC returns.");
  const problem=!trouble ? "" : {
    unclear:t("Phòng này tính chi phí mua rồi bán lại. Thử nói: mua 5000 USDC SHX, chịu mất 2%.","This room prices buying and selling back. Try: buy 5000 USDC of SHX, limit 2%."),
    asset:t("Hiện mới kiểm tra được "+exitAssets.join(", ")+".","Only "+exitAssets.join(", ")+" can be checked so far."),
    unit:t("Hãy nói cỡ lệnh bằng USDC. Ví dụ: mua 1000 USDC "+asset+".","Give the order size in USDC. For example: buy 1000 USDC of "+asset+"."),
    range:t("Có con số nằm ngoài giới hạn: lệnh từ 1 đến 1,000,000 USDC, mức chịu mất từ 0.05% đến 50%.","A number is out of range: orders from 1 to 1,000,000 USDC, limits from 0.05% to 50%."),
  }[trouble];
  const source=current ? t("Báo giá thật trên Stellar lúc ","Live Stellar quotes from ")+new Date(current.at).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB",{hour:"2-digit",minute:"2-digit",second:"2-digit"}) :
    asked ? t("Đang hỏi giá trên Stellar","Asking Stellar for prices") : t("Số mẫu ghi lại ngày ","Sample recorded on ")+new Date(SAMPLE_DATE).toLocaleDateString(locale==="vi" ? "vi-VN" : "en-GB",{timeZone:"UTC"})+t(", không phải giá lúc này",", not current prices");
  const path=(list?:string[])=>list?.join(" → ")??"—";

  return <div className="stage room exit" data-fits={inside}>
    <Brand label={null}>
      <button type="button" className="stage-link" onClick={openStage}>{t("Trang chính","Home")}</button>
      <button type="button" className="stage-link stage-wide" onClick={openRoom}>{t("Mô phỏng","Simulate")}</button>
      <button type="button" className="stage-link" onClick={openStudio}>{t("Phân tích","Analyze")}</button>
      <span className="sg-language" title={t("Tiếng Việt","English")}><LanguageSelect/><ControlIcon name="language" size={19}/></span>
    </Brand>

    <section className="room-say">
      <p className="sentence" data-length="medium">
        {t("Mua","Buy")} <Word label={t("Cỡ lệnh","Order size")} value={String(amount)} unit=" USDC" tone={1} step={amount>=1000 ? 100 : 10} min={1} max={LARGEST} disabled={false} commit={number("amount")}/>{" "}
        {t("","of ")}<select className="word-switch" aria-label={t("Token muốn mua","Token to buy")} value={asset} onChange={event=>change({asset:event.target.value as ExitAsset})}>
          {exitAssets.map(a=><option key={a}>{a}</option>)}</select>{" "}
        {t("rồi bán lại. Mình chịu mất tối đa","and sell it back. I accept losing up to")} <Word label={t("Mức chịu mất","Accepted loss")} value={String(limit)} unit="%" tone={0} step={.1} min={.1} max={50} disabled={false} commit={number("limit")}/>.
      </p>
    </section>

    <div className="room-main">
      <section className="corona" data-total={known && !inside} data-waiting={waiting} aria-label={t("Các cỡ lệnh","Order sizes")}>
        <div className="corona-sun"><Eclipse cost={known ? now.cost??Infinity : undefined} limit={limit}/>
          <p><b>{now.cost===undefined ? known ? t("Không ra","No exit") : "…" : share(now.cost)}</b><span>{t("mất khi mua rồi bán lại","lost on the round trip")}</span></p></div>
        <ol>{rows.map(r=><li key={r.spent}><button type="button" aria-pressed={r===now} onClick={()=>change({amount:r.spent})}
          aria-label={whole.format(r.spent)+" USDC, "+(r.cost===undefined ? known ? t("không có đường ra","no way out") : t("đang hỏi giá","asking") : t("mất ","loses ")+share(r.cost))}>
          <Eclipse cost={known ? r.cost??Infinity : undefined} limit={limit}/><b>{brief(r.spent)}</b><span>{r.cost===undefined ? known ? t("Không ra","No exit") : "…" : share(r.cost)}</span></button></li>)}</ol>
        <p className="corona-key">{t("Bóng che là chi phí. Che kín khi chạm mức "+limit+"% bạn chịu được.","The shadow is the cost. It covers the sun at your "+limit+"% limit.")}</p>
      </section>
      <section className="room-result" aria-label={t("Kết quả","Result")}>
        <div role="status"><h1>{verdict}</h1>{why && <p>{why}</p>}</div>
        {known && !inside && best && <button type="button" className="room-fix" onClick={()=>change({amount:best.spent})}>
          <span>{t("Giảm lệnh còn "+whole.format(best.spent)+" USDC","Cut the order to "+whole.format(best.spent)+" USDC")}</span><small>{t("chỉ mất "+share(best.cost!),"loses only "+share(best.cost!))}</small></button>}
        <dl className="room-numbers">
          <div><dt>{t("Mất","Lost")}</dt><dd data-testid="lost" data-bad={known && !inside}>{now.lost===undefined ? "—" : <>{now.lost>0 ? "−" : "+"}{cents.format(Math.abs(now.lost))} <small>USDC</small></>}</dd></div>
          <div><dt>{t(asset+" phải tăng để hòa vốn",asset+" must rise to break even")}</dt><dd data-testid="even">{now.breakEven===undefined ? "—" : "+"+share(Math.max(0,now.breakEven))}</dd></div>
        </dl>
        <ul className="room-breaks">
          <li data-testid="best"><span>{t("Lệnh lớn nhất đã thử trong ngưỡng","Largest tested order within the limit")}</span><b>{!known ? "—" : best ? whole.format(best.spent)+" USDC" : t("Không có","None")}</b></li>
          <li><span>{t("Đường mua","Way in")}</span><b>{path(now.buyPath)}</b></li>
          <li><span>{t("Đường bán","Way out")}</span><b>{path(now.sellPath)}</b></li>
        </ul>
      </section>
    </div>

    <section className="room-table exit-table">
      <h2>{t("Theo từng cỡ lệnh","By order size")}</h2>
      <table>
        <thead><tr><th scope="col">{t("Lệnh, USDC","Order, USDC")}</th><th scope="col">{t("Mua được","You get")}, {asset}</th><th scope="col">{t("Bán lại được","Sells back for")}</th>
          <th scope="col">{t("Mất","Lost")}</th><th scope="col">{t("Chi phí","Cost")}</th></tr></thead>
        <tbody>{rows.map(r=><tr key={r.spent} data-now={r===now} data-dead={known && !fits(r,limit)}>
          <th scope="row"><button type="button" aria-pressed={r===now} onClick={()=>change({amount:r.spent})}>{whole.format(r.spent)}</button></th>
          <td>{r.bought===undefined ? "—" : tokens(r.bought)}</td><td>{r.returned===undefined ? "—" : cents.format(r.returned)}</td>
          <td>{r.lost===undefined ? "—" : (r.lost>0 ? "−" : "+")+cents.format(Math.abs(r.lost))}</td>
          <td>{r.cost===undefined ? known ? t("Không có đường ra","No way out") : "…" : share(r.cost)}</td></tr>)}</tbody>
      </table>
    </section>

    <section className="room-terms">
      <h2>{t("Giá lấy từ đâu","Where prices come from")}</h2>
      <p role="status">{source}.{" "}<button type="button" onClick={refresh} disabled={reading.loading}>{asked ? t("Hỏi lại giá","Ask again") : t("Lấy giá thật","Use live prices")}</button></p>
      {reading.error && <p role="alert">{t("Chưa lấy được báo giá thật","Live quotes are unavailable")}{current ? t(", đang giữ số lần trước.",", keeping the last reading.") : "."}{" "}{localizedError(reading.error,locale)}</p>}
      <p>{t("Mỗi cỡ lệnh cần hai báo giá: mua bằng USDC, rồi bán đúng số "+asset+" vừa nhận. Giả định khi bạn bán, thanh khoản đã trở lại như lúc hỏi giá. Chưa tính phí mạng và biến động giá ở giữa.",
        "Each size takes two quotes: buy with USDC, then sell exactly the "+asset+" received. It assumes the order book has recovered by the time you sell, and leaves out network fees and price moves in between.")}{" "}
        {t("Chỉ gồm sổ lệnh và pool gốc của Stellar. Các sàn trên Soroban như Aquarius hay Soroswap có thể cho giá tốt hơn.",
          "It covers the Stellar order book and native pools only. Soroban exchanges such as Aquarius or Soroswap may offer better prices.")}</p>
    </section>

    <Dock problem={problem} text={text} setText={value=>{setText(value);setTrouble(undefined);}} say={say} back={past.list.length ? back : undefined}
      placeholder={t("Nói thêm để đổi. Ví dụ: 5000 USDC SHX, chịu mất 2%","Say more to change it. Try: 5000 USDC of SHX, limit 2%")}/>
  </div>;
}
