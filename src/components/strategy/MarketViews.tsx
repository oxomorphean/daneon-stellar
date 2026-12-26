import { useStrategyLanguage } from "./copy";
import { ControlIcon } from "./ControlIcon";
import { useMemo } from "react";
import { decimal, formatted, units } from "@/lib/payments/amount";
import { durations, ISSUER, MarketError, other, POOL, type ProposalInputs, type RangeDays } from "@/lib/market/types";
import { estimates, exportReplay, percent, replay, type Replay, type WindowTrace } from "@/lib/market/replay";
import type { MarketMode } from "@/lib/market/bind";
import type { Plan } from "@/lib/strategy/schema";
import type { MarketState } from "./useMarket";

export type MarketProps={
  data:MarketState;disabled:boolean;refresh:()=>void;change:(mode:MarketMode)=>void;
  applyRates:()=>void;hasManual:boolean;
  index:number;pickWindow:(next:number,open?:boolean)=>void;
};
const date=(at:number)=>new Date(at).toISOString().slice(0,16).replace("T"," ")+" UTC";
const short=(at:number)=>new Date(at).toISOString().slice(5,16).replace("T"," ");
const signed=(n:bigint)=>(n>0n ? "+" : "")+formatted(n);

export function ProposalContext({inputs:v}:{inputs:ProposalInputs}) {
  const {t}=useStrategyLanguage();
  return <details className="sg-sources sg-proposal-inputs">
    <summary>{t("Dữ liệu thị trường AI đã dùng","Market data given to AI")} · {date(v.at)}</summary>
    <p>Blend Fixed v2.1 · ledger {v.ledger}. {t("APR tiền gửi","Supply APR")} {v.usdcSupplyAprPercent}% {t("cho USDC và","for USDC and")} {v.xlmSupplyAprPercent}% {t("cho XLM. Giá tham chiếu Stellar","for XLM. Stellar reference")} · 1 XLM = {v.usdcPerOneXlm} USDC.</p>
    <p>{t("Phí ước tính bằng XLM · "+v.classicFeeXlm+" mỗi thao tác cơ bản, "+v.estimatedSupplyFeeXlm+" khi gửi và "+v.estimatedWithdrawFeeXlm+" khi rút. Các thẻ và dữ liệu lịch sử có báo giá riêng.",
      "Estimated fees in XLM · "+v.classicFeeXlm+" per classic operation, "+v.estimatedSupplyFeeXlm+" to supply and "+v.estimatedWithdrawFeeXlm+" to withdraw. The proposal uses this snapshot. Cards and replays are priced separately.")}</p>
  </details>;
}

export function ReplayedSplit({data,plan}:{data:MarketState;plan:Plan}) {
  const {t,problem}=useStrategyLanguage();
  const {history,fees,mode}=data;
  const summary=useMemo(()=>{
    if (!mode?.history || !history || !fees) return;
    try {
      const r=replay(plan,history,fees,mode);
      return {rate:percent(r.wins,r.rows.length),count:r.rows.length,wins:r.wins,net:signed(r.median),
        usd:r.usdCount ? percent(r.usdWins,r.usdCount) : null,usdCount:r.usdCount,thin:r.thin,unknown:r.unknown};
    } catch (e) {
      return {error:e instanceof MarketError ? e.message : "Unable to replay this split."};
    }
  },[plan,history,fees,mode]);
  if (!summary) return null;
  if (summary.error!==undefined) return <p className="sg-amber">{problem(summary.error)}</p>;
  return <div className="sg-compare-result">
    <p>{t("Trung vị ròng","Median net")} {summary.net} {plan.asset} · {summary.rate} {t("có lãi","positive")} ({summary.wins}/{summary.count})</p>
    {summary.usd && <p>{summary.usd} {t("có lãi bằng USD trong","positive in USD across")} {summary.usdCount} {t("kỳ có giá","priced windows")}</p>}
    {!!(summary.thin || summary.unknown) && <p className="sg-amber">{t("Khi rút","Exit checks")} · {summary.thin} {t("thiếu thanh khoản","low liquidity")}, {summary.unknown} {t("chưa xác định","unknown")}</p>}
  </div>;
}

export function SnapshotLine({data,refresh,disabled}:MarketProps) {
  const {t,problem:message}=useStrategyLanguage();
  // An unfunded swap is explained by the budget warning next to the graph.
  // Keep any independent feed or fee failures visible.
  const errors=data.drawing.nodes[0].issue ?
    data.errors.filter(error=>error!=="A swap needs a known, funded input before it can be quoted.") : data.errors;
  const problem=errors.length>0;
  const stamp=data.asOf ? date(data.asOf) : undefined;
  const refreshLabel=t("Cập nhật","Refresh");
  return <div className="sg-asof">
    <button className="sg-icon" type="button" disabled={disabled} onClick={refresh} aria-label={refreshLabel}
      title={refreshLabel}><ControlIcon name="refresh"/></button>
    <span role="status" className={problem || data.stale ? "sg-amber" : ""} title={stamp}>
      {data.loading ? t("Đang lấy dữ liệu…","Reading rates…") :
        (problem ? t("Thiếu dữ liệu","Incomplete data") : data.stale ? t("Dữ liệu cũ","Older snapshot") : t("Cập nhật","Market snapshot"))+
        (stamp ? " "+(data.stale ? stamp : stamp.slice(11).replace(" ","\u00a0")) : "")}
    </span>
    {errors.map(error=><p key={error} className="sg-amber">{message(error)}</p>)}
  </div>;
}

function Sources({data}:{data:MarketState}) {
  const {t}=useStrategyLanguage();
  const {fees,live,history}=data;
  return <details className="sg-sources">
    <summary>{t("Nguồn và phí","Sources and fees")}</summary>
    {live?.pool && <p>Blend <a href={"https://stellar.expert/explorer/public/contract/"+POOL} target="_blank" rel="noreferrer">Fixed v2.1</a>
      {" · "}ledger {live.pool.ledger} · {date(live.pool.at)}. {t("APR tiền gửi đã trừ phần dành cho quỹ dự phòng, chưa tính thưởng BLND.","Supply APR excludes BLND rewards and reflects the backstop deduction.")}</p>}
    <p><a href="https://horizon.stellar.org/" target="_blank" rel="noreferrer">Stellar Horizon</a> · {t("XLM gốc và","native XLM and")}
      {" "}<a href={"https://stellar.expert/explorer/public/asset/USDC-"+ISSUER} target="_blank" rel="noreferrer">Circle USDC</a>.
      {t("Báo giá theo đúng số tiền gửi và có thể thay đổi. Sơ đồ không thực hiện giao dịch.","Quotes use the exact send amount and can change. The diagram cannot execute trades.")}</p>
    {fees && <p><a href="https://horizon.stellar.org/fee_stats" target="_blank" rel="noreferrer">{t("Phí mạng","Network fees")}</a>
      {" · "}ledger {fees.ledger} · {date(fees.at)}. {t("Trung vị","Classic p50")} {fees.classic} {t("stroop mỗi thao tác. Phí cơ sở","stroop per operation. Base fee")} {fees.base} stroop.</p>}
    {fees?.blend && <>
      <p>{t("Phí Blend dựa trên trung vị tổng phí của các giao dịch Fixed v2.1 gần đây có sự kiện tương ứng. Mẫu của cả pool có thể gồm phí hợp đồng trung gian hoặc thao tác khác.",
        "Blend estimates use the median full fee charged for recent Fixed v2.1 transactions with each event. The sample spans the pool and may include wrappers or other actions.")}</p>
      <ul>{(["supply","withdraw"] as const).flatMap(action=>fees.blend![action].map(r=>
        <li key={r.hash}><a href={"https://horizon.stellar.org/transactions/"+r.hash} target="_blank" rel="noreferrer">
          {action==="supply" ? t("Gửi","Supply") : t("Rút","Withdraw")} {r.asset} · {r.hash.slice(0,8)}…</a>
          {" · "}{r.via==="pool" ? t("Trực tiếp","Direct call") : t("Qua hợp đồng khác","Via another contract")} · {r.fee.toLocaleString("en-US")} stroop · {date(r.at)}</li>))}</ul>
    </>}
    {history && <>
      <p>{t("Giá XLM/USDC trung bình theo giờ trên Stellar","Stellar hourly XLM/USDC trade averages")} · {history.prices.length.toLocaleString("en-US")}{" "}
        {t("mốc giá. Dùng giờ hoàn tất gần nhất cho từng giao dịch. Không có báo giá và độ sâu thị trường trong quá khứ.",
          "price marks. The most recent completed hour determines each trade price. Historical quotes and market depth are unavailable.")}</p>
      {!!history.rates.length && <p>Blend Fixed v2.1 {t("qua","via")} <a href="https://lendwise.fi/docs/guide/methodology" target="_blank" rel="noreferrer">Lendwise</a>.
        {" "}{history.rates.map(s=>s.asset+" · "+s.rows.length+t(" giờ ("," hours (")+s.rows.filter(r=>r[2]).length+t(" chưa đủ)"," partial)")).join(". ")}.
        {t("Mức tăng theo giờ dùng APY sau phí giao thức và chưa tính thưởng BLND. Giữ trống giờ thiếu dữ liệu. Cảnh báo nếu tiền rút vượt phần vốn chưa cho vay theo giờ. Số trung bình không bảo đảm giao dịch thực hiện được.",
          "Hourly growth uses the supplier APY after protocol fees, excluding BLND rewards. Missing hours are never filled. An exit is flagged if the withdrawal exceeds hourly supply times one minus utilization. These averages cannot establish execution.")}</p>}
      <p>{t("Thay đổi theo USD dùng hai mốc giá theo giờ đã hoàn tất của","USD changes use two completed hourly marks for")} {data.drawing.plan.asset} {t("từ Blend qua","from the Blend reserve via")}
        {" "}<a href="https://lendwise.fi/docs/guide/methodology" target="_blank" rel="noreferrer">Lendwise</a>.
        {t("Mốc giá thiếu hoặc chưa đầy đủ chỉ loại kỳ đó khỏi phép tính USD.","A missing or partial mark excludes that window only from the USD calculation.")}</p>
    </>}
  </details>;
}

function FeeRow({data}:{data:MarketState}) {
  const {t}=useStrategyLanguage();
  if (!data.fees) return null;
  const fees=estimates(data.fees);
  const receipts=data.fees.blend ? [...data.fees.blend.supply,...data.fees.blend.withdraw] : [];
  const wrappers=receipts.filter(r=>r.via==="wrapper").length;
  return <p className="sg-fee-line">{t("Phí dự kiến bằng XLM","Fee estimates in XLM")} · {decimal(fees.classic)} {t("mỗi thao tác cơ bản","per classic operation")}
    {fees.supply!==null && fees.withdraw!==null && " · "+decimal(fees.supply)+t(" khi gửi · "," to supply · ")+decimal(fees.withdraw)+t(" khi rút"," to withdraw")}
    {wrappers>0 && <span className="sg-fee-note">{wrappers} {t("trên","of")} {receipts.length} {t("mẫu Blend bao gồm phí hợp đồng khác.","Blend samples include another contract’s costs.")}</span>}</p>;
}

export function MarketView({data,applyRates,hasManual,disabled}:MarketProps) {
  const {t}=useStrategyLanguage();
  const pool=data.live?.pool;
  return <div className="sg-current">
    <h2>{t("Dữ liệu thị trường hiện tại","Current market inputs")}</h2>
    {data.loading && <p>{t("Đang lấy lãi suất, tỷ giá và phí…","Reading the latest rates and fees…")}</p>}
    <dl className="sg-table">
      {data.reference && <div><dt>Stellar · 1 XLM<small>{t("Chỉ để tham khảo","Reference only")} · {date(data.reference.at)}</small></dt>
        <dd>{data.reference.received} USDC</dd></div>}
      {pool && (["USDC","XLM"] as const).map(asset=><div key={asset}><dt>Blend Fixed v2.1 · {asset}
        <small>{t("Cập nhật dự trữ","Reserve updated")} {date(pool[asset].last)}</small></dt>
        <dd>{pool[asset].supply}% {t("APR gửi","supply APR")}<small>{pool[asset].borrow}% {t("APR vay","borrow APR")}</small></dd></div>)}
      {data.live?.quotes.map(q=><div key={q.id}><dt>{t("Bước","Step")} {q.id} · {formatted(units(q.amount))} {q.from}
        <small>{q.hops ? q.hops+t(" tài sản trung gian"," intermediate assets") : t("Trực tiếp","Direct path")} · {date(q.at)}</small></dt>
        <dd>{formatted(units(q.received))} {other(q.from)}
          <small>{decimal(units(q.received)*10_000_000n/units(q.amount))} {other(q.from)} {t("mỗi","per")} {q.from}</small></dd></div>)}
    </dl>
    <FeeRow data={data} />
    {hasManual && <p>{t("Một số bước đang dùng thông số bạn nhập.","Some steps use manual rates.")}{" "}
      <button type="button" className="text-action" disabled={disabled} onClick={applyRates}>{t("Dùng tỷ lệ thị trường","Use market rates")}</button>
    </p>}
    <Sources data={data} />
  </div>;
}

export function WindowControls({data,disabled,index,pickWindow}:MarketProps) {
  const {t}=useStrategyLanguage();
  const r=data.result;
  if (!r) return null;
  const item=r.rows[index];
  return <div className="sg-time">
    <div className="sg-row">
      <span><time>{date(item.start).slice(0,16)}</time> → <time>{date(item.end)}</time></span>
      <div className="sg-questions">
        <button type="button" className="text-action" disabled={disabled}
          onClick={()=>pickWindow(r.rows.findIndex(v=>v.net===r.worst))}>{t("Thấp nhất","Worst")}</button>
        <button type="button" className="text-action" disabled={disabled}
          onClick={()=>pickWindow(r.rows.findIndex(v=>v.net===r.best))}>{t("Cao nhất","Best")}</button>
        <button type="button" className="text-action" disabled={disabled}
          onClick={()=>pickWindow(r.rows.length-1)}>{t("Gần nhất","Latest")}</button>
      </div>
    </div>
    <input type="range" aria-label={t("Giờ bắt đầu trên sơ đồ","Diagram entry hour")} aria-valuetext={date(item.start)+t(", ròng ",", net ")+signed(item.net)+" "+data.drawing.plan.asset}
      min={0} max={r.rows.length-1} value={index} disabled={disabled || r.rows.length===1}
      onChange={e=>pickWindow(e.target.valueAsNumber)}/>
  </div>;
}

export function WindowNote({trace,asset}:{trace:WindowTrace;asset:string}) {
  const {t}=useStrategyLanguage();
  const item=trace.row;
  return <div className="sg-trace-note">
    <p>1 XLM · {decimal(item.price)} → {decimal(item.close)} USDC. {t("Phí mạng ước tính","Estimated network fees")} · {formatted(item.cost)} {asset}.
      {item.drag>0n && t(" Tác động giá giả định · "," Modeled impact · ")+formatted(item.drag)+" "+asset+"."}
      {item.usd && t(" Ròng theo USD · "," Net in USD · ")+signed(item.usd.net)+"."}</p>
    <p>{t("Số tiền cuối kỳ đã tính phí từng nhánh và các bước phụ thuộc.","Exit amounts include each branch’s fees and any steps it funds.")}</p>
    {item.exit && <p className={item.exit==="covered" ? "" : "sg-amber"}>
      {item.exit==="thin" ? t("Tiền rút vượt thanh khoản ước tính. ","Withdrawal exceeds estimated liquidity. ") : item.exit==="unknown" ? t("Chưa biết thanh khoản khi rút. ","Unknown exit liquidity. ") : ""}
      {t("Kết quả giả định rút tiền thành công.","This replay assumes a successful withdrawal.")}</p>}
    {(item.partial>0 || item.high>0) && <p className="sg-amber">
      {item.partial>0 && item.partial+t(" giờ Blend thiếu dữ liệu. "," partial Blend "+(item.partial===1?"hour. ":"hours. "))}
      {item.high>0 && item.high+t(" giờ có APY gửi trên 100%.",(item.high===1?" hour":" hours")+" above 100% supply APY.")}</p>}
  </div>;
}

function Distribution({results,asset,index:active,pickWindow,disabled}:{results:Replay;asset:string}&Pick<MarketProps,"index"|"pickWindow"|"disabled">) {
  const {t}=useStrategyLanguage();
  const rows=results.rows;
  const item=rows[active];
  const shape=useMemo(()=>{
    const lo=Number(results.worst<0n ? results.worst : 0n),hi=Number(results.best>0n ? results.best : 0n);
    const y=(v:bigint)=>9+(hi-Number(v))/Math.max(1,hi-lo)*90;
    const x=(i:number)=>rows.length===1 ? 320 : 6+628*i/(rows.length-1);
    const path=rows.map((r,i)=>(!i||r.start-rows[i-1].start>3600000 ? "M":"L")+x(i).toFixed(2)+","+y(r.net).toFixed(2)).join(" ");
    return {x,y,path};
  },[results,rows]);
  const csv=useMemo(()=>exportReplay(results,asset),[asset,results]);
  function download() {
    const href=URL.createObjectURL(new Blob([csv],{type:"text/csv;charset=utf-8"}));
    const link=document.createElement("a");
    link.href=href;link.download="daneon-"+asset+"-"+new Date(rows.at(-1)!.end).toISOString().slice(0,10)+".csv";
    link.click();
    setTimeout(()=>URL.revokeObjectURL(href),5000);
  }
  return <>
    <div className="sg-chart-title"><span>{t("Kết quả ròng theo giờ bắt đầu","Net result by entry hour")} · {asset}</span>
      <button type="button" className="text-action" onClick={download}>{t("Tải CSV","Download CSV")}</button></div>
    <figure className="sg-chart" aria-label={t("Lãi lỗ ròng theo giờ bắt đầu","Net profit or loss by historical entry")}>
      <svg viewBox="0 0 640 110" preserveAspectRatio="none" aria-hidden="true">
        <path d={"M4,"+shape.y(0n)+" H636"} stroke="var(--line)" strokeDasharray="4 4" fill="none"/>
        <path d={shape.path} stroke="var(--source)" strokeWidth="1.8" vectorEffect="non-scaling-stroke" fill="none"/>
        <path d={"M"+shape.x(active)+",0 V110"} stroke="var(--source)" strokeOpacity=".55"/>
        <circle cx={shape.x(active)} cy={shape.y(item.net)} r="4" fill="var(--source)"/>
      </svg>
      <label><span className="visually-hidden">{t("Giờ bắt đầu trong lịch sử","Historical entry hour")}</span>
        <input aria-label={t("Giờ bắt đầu trong lịch sử","Historical entry hour")} aria-valuetext={date(item.start)} type="range" min="0" max={rows.length-1}
          value={active} disabled={disabled || rows.length===1} onChange={e=>pickWindow(e.target.valueAsNumber)}/>
      </label>
      <figcaption><span>{short(item.start)} → {short(item.end)} UTC</span><strong>{signed(item.net)} {asset}</strong></figcaption>
    </figure>
    <details className="sg-sources">
      <summary>{t("Kỳ đang chọn","Selected window")}</summary>
      <button className="text-action" type="button" disabled={disabled} onClick={()=>pickWindow(active,true)}>{t("Xem trên sơ đồ","Show on diagram")}</button>
      <p>{date(item.start)} {t("đến","to")} {date(item.end)} · {formatted(item.final)} {asset} {t("cuối kỳ.","at exit.")}</p>
      <p>{t("Giá XLM theo USDC","XLM price in USDC")} · {decimal(item.price)} → {decimal(item.close)}. {t("Phí mạng dự kiến","Network estimate")} {formatted(item.cost)} {asset}.{" "}
        {t("Tác động giá giả định","Modeled trading impact")} {formatted(item.drag)} {asset} {t("khi giao dịch.","at trade time.")}</p>
      {item.usd && <p>{asset} {t("tính theo USD","price in USD")} · {decimal(item.usd.opening)} → {decimal(item.usd.closing)}.
        {" "}{t("Ước tính ròng","Estimated net")} {signed(item.usd.net)} USD.</p>}
      {item.exit && <p>{item.exit==="thin" ? t("Số tiền rút vượt thanh khoản dự kiến.","Withdrawal exceeded estimated available liquidity.") :
        item.exit==="unknown" ? t("Chưa ước tính được thanh khoản khi rút.","No withdrawal liquidity estimate.") : t("Số tiền rút trong mức thanh khoản dự kiến.","Withdrawal within estimated available liquidity.")}</p>}
      {(item.partial>0 || item.high>0) && <p>{item.partial} {t("giờ thiếu dữ liệu và","partial and")} {item.high} {t("giờ APY trên 100% trong kỳ này.","above-100% APY reserve hours in this window.")}</p>}
    </details>
  </>;
}

export function BacktestView({data,change,disabled,refresh,index,pickWindow}:MarketProps) {
  const {t,problem}=useStrategyLanguage();
  const {mode,result,history}=data;
  if (!mode) return null;
  const asset=data.drawing.plan.asset;
  const choices=[...new Set([1,3,7,14,30,60,90,mode.hold])].sort((a,b)=>a-b);
  return <div className="sg-backtest">
    <div className="sg-horizon">
      <label>{t("Lịch sử","History")}<select value={mode.days} disabled={disabled} onChange={e=>change({...mode,days:Number(e.target.value) as RangeDays})}>
        {durations.map(d=><option value={d} key={d}>{d} {t("ngày","days")}</option>)}
      </select></label>
      <label>{t("Thời gian giữ","Hold")}<select value={mode.hold} disabled={disabled} onChange={e=>change({...mode,hold:Number(e.target.value)})}>
        {choices.map(d=><option key={d} value={d}>{d} {t("ngày",d===1?"day":"days")}</option>)}
      </select></label>
      <label>{t("Tác động giá mỗi lần đổi","Impact per swap")}<select disabled={disabled} value={mode.impact} onChange={e=>change({...mode,impact:Number(e.target.value)})}>
        {[0,5,10,25,50,100,200,500].map(n=><option key={n} value={n}>{n ? (n/100)+"%" : t("Bỏ qua","Excluded")}</option>)}
      </select></label>
    </div>
    {data.replayError ? <p role="alert" className="sg-amber">{problem(data.replayError)}{" "}
      <button className="text-action" type="button" disabled={disabled} onClick={refresh}>{t("Thử lại","Retry")}</button></p> :
      data.running ? <p role="status">{t("Đang đọc dữ liệu theo giờ và kiểm tra phí…","Reading completed hours and checking fees…")}</p> :
      result && history ? <>
        <div className="sg-stats">
          <div><span>{t("Kỳ có lãi sau phí","Positive net")} · {asset}</span><strong>{percent(result.wins,result.rows.length)}</strong>
            <small>{result.wins.toLocaleString("en-US")} {t("trên","of")} {result.rows.length.toLocaleString("en-US")} {t("kỳ","windows")}</small></div>
          <div><span>{t("Trung vị ròng","Median net")} · {asset}</span><strong>{signed(result.median)}</strong>
            <small>{t("Trung bình","Mean")} {signed(result.mean)}</small></div>
          <div><span>{t("Thấp nhất","Worst net")} · {asset}</span><strong className={result.worst<0n ? "sg-amber" : ""}>{signed(result.worst)}</strong>
            <small>{t("Cao nhất","Best")} {signed(result.best)}</small></div>
        </div>
        {result.usdCount>0 ? <p className="sg-usd">{t("Theo USD,","In USD,")} {percent(result.usdWins,result.usdCount)} {t("có lãi","were positive")}
          {" "}({result.usdWins.toLocaleString("en-US")} {t("trên","of")} {result.usdCount.toLocaleString("en-US")} {t("kỳ có giá). Trung vị","priced windows). Median")} {signed(result.usdMedian!)} USD.</p> :
          <p className="sg-amber">{t("Thiếu dữ liệu USD. Chỉ có kết quả bằng "+asset+".","No complete USD marks. Results are in "+asset+" only.")}</p>}
        <p className="sg-method">{date(history.start)} – {date(history.end)}. {t("Đã trừ phí ước tính. Các kỳ theo giờ có chồng lấn.","Net of estimated fees. Hourly entries overlap.")}
          {" "}{result.independentWins} {t("trên","of")} {result.distinct} {t("kỳ độc lập có lãi. Kết quả quá khứ không dự báo lợi nhuận tương lai.","non-overlapping windows were positive. Past results do not predict future returns.")}</p>
        {!!history.rates.length && <p className={result.thin || result.unknown || result.wins===result.rows.length ? "sg-amber" : "sg-method"}>
          {result.thin>0 && result.thin+t(" lần rút vượt thanh khoản ước tính. ",(result.thin===1?" exit":" exits")+" exceeded estimated available liquidity. ")}
          {result.unknown>0 && result.unknown+t(" lần rút thiếu dữ liệu thanh khoản. ",(result.unknown===1?" exit":" exits")+" lacked liquidity data. ")}
          {t("Tất cả các kỳ giả định rút tiền thành công và không mất vốn do hợp đồng.","All windows assume successful withdrawals and no contract losses.")}
        </p>}
        <Distribution results={result} asset={asset} index={index} pickWindow={pickWindow} disabled={disabled}/>
        <p className="sg-method">{result.expected-result.rows.length} {t("trên","of")} {result.expected} {t("mốc bị loại","entries excluded")}
          {Object.entries(result.excluded).map(([k,v])=>" · "+problem(k)+" ("+v+")")}. {result.flat} {t("kỳ hòa vốn.","broke even.")}
          {history.rates.length>0 && " "+result.partial+t(" kỳ thiếu dữ liệu giờ. "," included partial hours. ")+result.high+t(" kỳ có APY gửi trên 100%."," included supply APY above 100%.")}</p>
      </> : null}
    {history && history.rates.length>0 && <div className="sg-filter">
      <label className="sg-strict">
        <input type="checkbox" checked={mode.complete} disabled={disabled} onChange={e=>change({...mode,complete:e.target.checked})}/>
        {t("Chỉ dùng giờ có đủ dữ liệu Blend","Require complete Blend hours")}
      </label>
      <label className="sg-strict">
        <input type="checkbox" checked={mode.excludeHigh??false} disabled={disabled} onChange={e=>change({...mode,excludeHigh:e.target.checked})}/>
        {t("Loại kỳ có APY gửi trên 100%","Exclude windows with supply APY above 100%")}
      </label>
    </div>}
    <FeeRow data={data}/>
    <p className="sg-method">{t("Mỗi kỳ dùng giá và lãi suất lịch sử, cuối kỳ quy về "+asset+". Phí dựa trên ước tính gần đây và giả định có XLM riêng để trả.",
      "Historical prices and rates replace the diagram’s current inputs for each replay. Return to "+asset+" at exit. Fees assume a separate XLM balance and use recent estimates for every window.")}
      {mode.impact ? t(" Tác động giá do bạn chọn."," Trading impact is your assumption.") : t(" Chưa tính trượt giá và tác động giá."," Slippage and price impact are excluded.")} {t("Không bảo đảm khớp lệnh hoặc rút tiền.","No guarantee of fills or withdrawals.")}</p>
    <Sources data={data}/>
  </div>;
}
