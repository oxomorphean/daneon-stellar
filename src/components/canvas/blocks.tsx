import { useMemo, useState, type CSSProperties } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { formulas, liveNames, toolEnv, type BlockOf } from "@/lib/canvas/blocks";
import { fits, ladder, largest, sampleQuotes, trips, type Order, type Trip } from "@/lib/exit/exit";
import { exitAssets, type ExitQuotes, type HistoryData } from "@/lib/market/types";
import { formatted } from "@/lib/payments/amount";
import { breakingPoints, CUSHION, maxLtv, outcome, resolve, safeLtv, shockTable, type Loan } from "@/lib/sim/loan";
import type { MarketMode } from "@/lib/market/bind";
import { checkPlan, type Plan } from "@/lib/strategy/schema";
import { ForecastLine, useForecast } from "../forecast/Forecast";
import { Eclipse } from "../exit/Eclipse";
import { factor, percent, price, usd } from "../sim/format";
import { Sky } from "../sim/Sky";
import { useStrategyLanguage } from "../strategy/copy";
import { DiagramFrame, toneOf } from "../strategy/Diagram";
import { StepIcon } from "../strategy/StepIcon";
import { useMarket, useRead } from "../strategy/useMarket";
import { BookPanel } from "../trade/Book";
import { Candles } from "../trade/Candles";
import { Reserves } from "../trade/EarnPage";
import { Lines } from "../trade/Lines";
import { MarketTable, order } from "../trade/Market";
import { Change, Pills, px, Waiting } from "../trade/parts";
import { Ticket } from "../trade/Ticket";
import { frameNames } from "../trade/TradePage";
import { useFeed } from "../trade/useFeed";
import type { Token } from "@/lib/trade/tokens";
import { Curve, Knob, show, tick, withUnit, type Point } from "./parts";
import type { Market } from "./useCanvas";

type Props<T extends Parameters<typeof toolEnv>[0]["type"]|"loan"|"exit"|"compare"|"price"|"rates"|"plan"|"market"|"token"|"swap">={block:BlockOf<T>;market:Market;change:(patch:object,key?:string)=>boolean;refresh:()=>void};
const share=(n:number)=>(Math.abs(n)<1 ? n.toFixed(3).replace(/0$/,"") : n.toFixed(2))+"%";

function Missing({market,refresh,error}:{market:Market;refresh:()=>void;error?:string}) {
  const {t,locale}=useLanguage();
  if (market.asked && !error) return <p className="block-wait" role="status">{t("Đang lấy giá…","Getting prices…")}</p>;
  return <p className="block-wait" role={error ? "alert" : undefined}>{error && localizedError(error,locale)} <button type="button" className="link" onClick={refresh}>{error ? t("Thử lại","Try again") : t("Lấy giá thật","Use live prices")}</button></p>;
}

export const loanOf=({xlm,ltv,use,loops,days,shock}:BlockOf<"loan">):Loan=>({xlm,ltv,use,loops,days,shock,lossPct:10});
export function LoanBlock({block,market,change}:Props<"loan">) {
  const {t}=useLanguage(), terms=market.now.terms;
  const position=resolve(loanOf(block),terms), now=outcome(position,terms), {liquidation}=breakingPoints(position,terms), cap=maxLtv(terms);
  const exposed=now.health!==null && (position.over || now.health<CUSHION), safe=exposed ? safeLtv(position,terms) : 0;
  const knobs={shock:<Knob key="shock" label={t("Giá XLM đổi","XLM price move")} value={block.shock} min={-90} max={100} step={1} unit="%" change={shock=>change({shock},"shock")}/>,
    ltv:<Knob key="ltv" label={t("Tỷ lệ vay","Borrowed")} value={block.ltv} min={0} max={cap} step={1} unit="%" change={ltv=>change({ltv},"ltv")}/>,
    xlm:<Knob key="xlm" label={t("Thế chấp","Collateral")} value={block.xlm} min={1} max={Math.max(100_000,block.xlm*2)} step={100} unit="XLM" change={xlm=>change({xlm},"xlm")}/>,
    loops:<Knob key="loops" label={t("Số vòng","Loops")} value={block.loops} min={1} max={6} step={1} unit="" change={loops=>change({loops:Math.round(loops)},"loops")}/>,
    days:<Knob key="days" label={t("Số ngày","Days")} value={block.days} min={1} max={365} step={1} unit="" change={days=>change({days:Math.round(days)},"days")}/>};
  const scene=block.show.includes("scene");
  return <div className="loan-block" data-scene={scene}>
    {scene && <Sky now={now} start={block.xlm*terms.price} spot={terms.price} liquidation={liquidation} move={shock=>change({shock},"shock")}/>}
    <div>
      <p className="verdict" role="status" data-bad={now.liquidated || position.over}>{position.over ? t("Blend không cho vay nhiều vậy","Over Blend’s limit") : now.liquidated ? t("Bị thanh lý","Liquidated") : t("Vẫn trụ được","Still standing")}</p>
      {block.show.includes("numbers") && <dl className="stats">
        <div><dt>{t("Lãi lỗ","Profit or loss")}</dt><dd data-testid="pnl" data-bad={now.pnl<0}>{usd(now.pnl,true)} <small>USDC</small></dd></div>
        <div><dt>{t("Giá thanh lý","Liquidation price")}</dt><dd>{liquidation ? price(liquidation.price) : "—"} {liquidation && <small>{percent(liquidation.shock)}</small>}</dd></div>
        <div><dt>{t("Hệ số an toàn","Health factor")}</dt><dd data-testid="health" data-bad={now.liquidated}>{now.health===null ? "∞" : factor(now.health)}</dd></div>
        <div><dt>{t("Khoản vay","Loan")}</dt><dd>{usd(now.debt)} <small>USDC</small></dd></div>
      </dl>}
      <div className="knobs">{block.controls.map(c=>knobs[c])}</div>
      {safe>0 && safe<block.ltv && <button type="button" className="act" onClick={()=>change({ltv:safe})}>{t("Giảm vay còn "+safe+"%","Borrow "+safe+"% instead")}</button>}
    </div>
    {block.show.includes("shocks") && <table className="mini"><thead><tr><th scope="col">XLM</th><th scope="col">{t("Lãi lỗ","P&L")}</th><th scope="col">{t("Hệ số","Health")}</th></tr></thead>
      <tbody>{shockTable(position,terms).map(row=><tr key={row.shock} data-now={Math.abs(row.shock-now.shock)<.05}>
        <th scope="row"><button type="button" onClick={()=>change({shock:row.shock})}>{percent(row.shock)}</button></th><td>{usd(row.pnl,true)}</td>
        <td data-bad={row.liquidated}>{row.health===null ? "∞" : factor(row.health)}{row.liquidated && " "+t("thanh lý","liquidated")}</td></tr>)}</tbody></table>}
  </div>;
}

export const orderOf=({asset,amount,limit}:BlockOf<"exit">):Order=>({asset,amount,limit});
export function ExitBlock({block,market,change,refresh}:Props<"exit">) {
  const {t}=useLanguage(), {asset,amount,limit}=block;
  const sizes=useMemo(()=>ladder(amount),[amount]);
  const reading=useRead<ExitQuotes>(market.asked ? {kind:"exit",asset,sizes} : null,market.version);
  const quotes=useMemo(()=>reading.data??(market.asked ? undefined : sampleQuotes(asset,sizes)),[reading.data,market.asked,asset,sizes]);
  const rows=useMemo(()=>quotes && trips(quotes),[quotes]);
  if (!rows) return <Missing market={market} refresh={refresh} error={reading.error}/>;
  const now=rows.find(r=>r.spent===amount)??rows[0], best=largest(rows,limit), inside=fits(now,limit);
  return <div className="exit-block">
    <div className="corona" data-total={!inside}>
      <div className="corona-sun"><Eclipse cost={now.cost??Infinity} limit={limit}/><p><b>{now.cost===undefined ? t("Không ra","No exit") : share(now.cost)}</b><span>{now.lost===undefined ? "" : "\u2212"+show(now.lost)+" USDC"}</span></p></div>
      <ol>{rows.map(r=><li key={r.spent}><button type="button" aria-pressed={r===now} aria-label={show(r.spent)+" USDC, "+(r.cost===undefined ? t("không có đường ra","no way out") : share(r.cost))} onClick={()=>change({amount:r.spent})}>
        <Eclipse cost={r.cost??Infinity} limit={limit}/><b>{r.spent>=100_000 ? r.spent/1000+"K" : show(r.spent)}</b><span>{r.cost===undefined ? "—" : share(r.cost)}</span></button></li>)}</ol>
    </div>
    <div className="knobs"><Knob label={t("Chịu mất tối đa","Accepted loss")} value={limit} min={.1} max={20} step={.1} unit="%" change={n=>change({limit:Number(n.toFixed(2))},"limit")}/></div>
    {!inside && best && <button type="button" className="act" onClick={()=>change({amount:best.spent})}>{t("Giảm lệnh còn ","Cut the order to ")+show(best.spent)+" USDC"}</button>}
  </div>;
}

export function CompareBlock({block,market,change,refresh}:Props<"compare">) {
  const {t}=useLanguage(), {assets,amount}=block, size=String(amount);
  // One fixed reader for each supported token keeps the order of hooks stable.
  const query=(i:number)=>market.asked && assets.includes(exitAssets[i]) ? {kind:"exit" as const,asset:exitAssets[i],sizes:[size]} : null;
  const a=useRead<ExitQuotes>(query(0),market.version), b=useRead<ExitQuotes>(query(1),market.version), c=useRead<ExitQuotes>(query(2),market.version),
    d=useRead<ExitQuotes>(query(3),market.version), e=useRead<ExitQuotes>(query(4),market.version);
  const reads=[a,b,c,d,e];
  const rows=assets.map(asset=>{
    const read=reads[exitAssets.indexOf(asset)], quotes=read.data??(market.asked ? undefined : sampleQuotes(asset,[size]));
    return {asset,error:read.error,trip:quotes && trips(quotes)[0] as Trip|undefined};
  }).sort((x,y)=>(x.trip?.cost??Infinity)-(y.trip?.cost??Infinity) || 0);
  const top=Math.max(...rows.map(r=>r.trip?.cost??0),1e-9);
  return <div>
    <ul className="bars">{rows.map(({asset,trip,error})=><li key={asset} data-testid={"bar-"+asset}><b>{asset}</b>
      <span className="bar"><i style={{"--w":(trip?.cost===undefined ? 0 : Math.max(.6,Math.max(0,trip.cost)/top*100))+"%"} as CSSProperties}/></span>
      <span>{!trip ? error ? "!" : "…" : trip.cost===undefined ? t("Không có đường ra","No way out") : <><b>{share(trip.cost)}</b> <small>{"\u2212"+show(trip.lost!)} USDC</small></>}</span></li>)}</ul>
    {rows.some(r=>r.error) && <Missing market={market} refresh={refresh} error={rows.find(r=>r.error)!.error}/>}
    <div className="knobs"><Knob label={t("Cỡ lệnh","Order size")} value={amount} min={10} max={Math.max(50_000,amount)} step={10} unit="USDC" change={n=>change({amount:Math.max(1,Number(n.toFixed(2)))},"amount")}/></div>
  </div>;
}

const dayPills=[30,60,90,180] as const;
export function PriceBlock({block,market,change,refresh}:Props<"price">) {
  const {t,locale}=useLanguage(), {assets,days}=block, hourly=assets.length===1 && assets[0]==="XLM" && days!==180;
  const reading=useRead<HistoryData>(market.asked && hourly ? {kind:"history",assets:[],days} : null,market.version);
  const feed=useFeed<"series">(market.asked && !hourly ? {kind:"series",assets,days} as never : null);
  const line=feed.data?.lines[0]?.rows;
  const points=useMemo(()=>hourly ? reading.data?.prices.filter((_,i,all)=>i%Math.ceil(all.length/240)===0 || i===all.length-1).map(([at,p]):Point=>[at,Number(p)]) : line,[reading.data,hourly,line]);
  const date=(n:number)=>new Date(n).toLocaleDateString(locale==="vi" ? "vi-VN" : "en-GB",{day:"numeric",month:"numeric"});
  const move=points && points.length>1 ? (points.at(-1)![1]/points[0][1]-1)*100 : undefined, last=hourly && market.real ? market.now.xlm_price : points?.at(-1)?.[1];
  const pills=<Pills label={t("Khoảng thời gian","Period")} value={days} options={dayPills.map(d=>[d,d+t(" ngày","d")] as const)} pick={d=>change({days:d})}/>;
  if (assets.length>1) return <div><div className="price-head">{pills}</div>{feed.data ? <Lines series={feed.data}/> : market.asked ? <Waiting error={feed.error} retry={feed.retry} rows={5}/> : <Missing market={market} refresh={refresh}/>}</div>;
  return <div>
    <div className="price-head"><p className="big">{px(last)} <small>USDC</small></p>{move!==undefined && <Change value={move}/>}{pills}</div>
    {points && points.length>1 ? <Curve points={points} label={t("Giá ","Price of ")+assets[0]} x={date} y={px}/> : <Missing market={market} refresh={hourly ? refresh : market.asked ? feed.retry : refresh} error={hourly ? reading.error : feed.error}/>}
  </div>;
}

export function RatesBlock({market,refresh}:Props<"rates">) {
  const feed=useFeed<"earn">(market.asked ? {kind:"earn"} : null,60_000);
  if (!feed.data) return <Missing market={market} refresh={market.asked ? feed.retry : refresh} error={feed.error}/>;
  return <Reserves earn={feed.data}/>;
}

type Opens={open:(token:Token)=>void};
export function MarketBlock({block,market,change,refresh,open}:Props<"market">&Opens) {
  const feed=useFeed<"board">(market.asked ? {kind:"board"} : null,60_000), {assets,sort,down,count}=block;
  if (!feed.data) return <Missing market={market} refresh={market.asked ? feed.retry : refresh} error={feed.error}/>;
  const rows=order(feed.data.rows.filter(r=>!assets.length || assets.includes(r.code)),sort,down).slice(0,assets.length || count);
  return <MarketTable board={feed.data} rows={rows} sort={sort} down={down} pick={key=>change({sort:key,down:key===sort ? !down : true})} open={open}/>;
}
export function TokenBlock({block,market,change,refresh}:Props<"token">) {
  const {t}=useLanguage(), {asset,quote,frame,view}=block;
  const board=useFeed<"board">(market.asked ? {kind:"board"} : null,60_000), feed=useFeed<"candles">(market.asked && view==="chart" ? {kind:"candles",asset,quote,frame} as never : null,60_000), book=useFeed<"book">(market.asked && view==="book" ? {kind:"book",asset,quote} as never : null,20_000);
  const row=board.data?.rows.find(r=>r.code===asset), spot=row?.price??(quote==="USDC" ? feed.data?.rows.at(-1)?.[4] : undefined);
  if (!market.asked) return <Missing market={market} refresh={refresh}/>;
  return <div><div className="price-head"><p className="big">{px(spot)} <small>USDC</small></p><Change value={row?.day}/><Pills label={t("Xem","View")} value={view} options={[["chart",t("Nến","Candles")],["book",t("Sổ lệnh","Book")]]} pick={v=>change({view:v})}/></div>
    {view==="chart" ? <><Pills label={t("Khung giờ","Interval")} value={frame} options={frameNames} pick={f=>change({frame:f})}/>{feed.data ? <Candles key={asset+quote+frame} rows={feed.data.rows} frame={frame} quote={quote}/> : <Waiting error={feed.error} retry={feed.retry} rows={6}/>}</> :
      book.data ? <BookPanel book={book.data} quote={quote} asset={asset}/> : <Waiting error={book.error} retry={book.retry} rows={8}/>}</div>;
}
export function SwapBlock({block,market,change,refresh,portfolio}:Props<"swap">&{portfolio:()=>void}) {
  // Typing passes through states like "" or "0." that a stored block must not hold.
  const [typed,setTyped]=useState<string>(), {asset,side,pay}=block, plain=String(Number(block.amount.toFixed(7)));
  if (!market.asked) return <Missing market={market} refresh={refresh}/>;
  return <Ticket asset={asset} order={{side,pay,amount:typed??plain}} portfolio={portfolio} change={patch=>{
    if (patch.amount!==undefined) { setTyped(patch.amount);const n=Number(patch.amount);if (n>0) change({...patch,amount:n},"amount");else if (patch.side) change({side:patch.side}); }
    else change(patch);
  }}/>;
}
export const planOf=({capital,asset,steps}:BlockOf<"plan">):Plan=>checkPlan({capital,asset,steps,widgets:[]});
const liveMode:MarketMode={days:30,hold:7,impact:0,complete:false,history:false};
export function PlanBlock({block,market,change,sign}:Props<"plan">&{sign:(plan:Plan)=>void}) {
  const {t}=useLanguage(), {title,copy}=useStrategyLanguage();
  const plan=useMemo(()=>planOf(block),[block]);
  const data=useMarket(plan,market.asked ? liveMode : undefined,market.version,false), {drawing}=data;
  const estimate=useForecast(drawing,data.fees);
  const loose=plan.steps.map((s,i)=>({s,i})).filter(({s})=>!s.parent && s.size.endsWith("%"));
  const fixed=plan.steps.some(s=>!s.parent && !s.size.endsWith("%"));
  const used=loose.reduce((sum,{s})=>sum+parseFloat(s.size),0);
  const issue=drawing.issues[0];
  /** Shares stay within the whole. When one grows past what is free, the others give way in proportion. */
  function weigh(index:number,wanted:number) {
    const rest=loose.filter(({i})=>i!==index), others=rest.reduce((sum,{s})=>sum+parseFloat(s.size),0);
    const share=Math.round(Math.min(wanted,100-rest.length)), whole=used>=99.99, room=whole ? 100-share : Math.min(others,100-share-(fixed ? 1 : 0));
    const next=new Map([[index,share]]);
    let left=room;
    rest.forEach(({s,i},at)=>{const n=at===rest.length-1 ? left : Math.max(1,Math.min(left-(rest.length-1-at),Math.round(parseFloat(s.size)/others*room)));next.set(i,n);left-=n;});
    return change({steps:block.steps.map((old,i)=>next.has(i) ? {...old,size:Number(next.get(i)!.toFixed(2))+"%"} : old)},"step"+index);
  }
  return <div>
    <DiagramFrame drawing={drawing} selected={null} label={t("Tiền đi đâu","Where the money goes")} loading={data.readingRates} renderCard={node=>
      <div className="flow-card" data-node={node.id} data-tone={node.id ? toneOf(node,drawing) : undefined} data-source={!node.id}>
        {node.id>0 && <i aria-hidden="true"><StepIcon node={node}/></i>}
        <span>{node.id ? title(node) : t("Ví của bạn","Your wallet")}</span>
        <b>{node.id ? node.input===undefined ? "?" : formatted(node.input)+" "+node.source : formatted(node.output??0n)+" "+node.asset}</b></div>}/>
    <ForecastLine forecast={estimate} plain/>
    {loose.length>0 && <div className="knobs">{loose.map(({s,i})=><Knob key={i} label={title(drawing.nodes[i+1])} value={parseFloat(s.size)} min={1} max={100-(loose.length-1)-(fixed ? 1 : 0)} step={1} unit="%" change={n=>weigh(i,n)}/>)}</div>}
    {issue && !data.readingRates && <p className="block-wait" role="status">{copy(issue.issue??"")}</p>}
    <button type="button" className="act" onClick={()=>sign(plan)}>{t("Mở màn ký","Review and sign")}</button>
  </div>;
}

export function ToolBlock({block,market,change}:Props<"tool">) {
  const {t}=useLanguage(), [open,setOpen]=useState(false);
  const env=toolEnv(block,market.now), runs=useMemo(()=>formulas(block),[block]), plot=block.plot;
  const axis=plot && block.inputs.find(i=>i.key===plot.x)!;
  const points=axis ? Array.from({length:81},(_,i):Point=>{const x=axis.min+(axis.max-axis.min)*i/80;return [x,runs.at(-1)!({...env,[axis.key]:x})];}) : [];
  function set(key:string,value:number) {
    const input=block.inputs.find(i=>i.key===key)!, step=input.step??(input.max-input.min)/100;
    const snapped=Number((Math.round((value-input.min)/step)*step+input.min).toPrecision(10));
    change({inputs:block.inputs.map(i=>i.key===key ? {...i,value:Math.min(i.max,Math.max(i.min,snapped))} : i)},key);
  }
  return <div className="tool-block" data-plot={!!plot}>
    <div>
      <dl className="stats">{block.outputs.map((o,i)=>{const n=runs[i](env);return <div key={i} data-lead={!i}><dt>{o.label}</dt><dd data-bad={n<0}>{show(n)} <small>{o.unit}</small></dd></div>;})}</dl>
      <div className="knobs">{block.inputs.map(i=><Knob key={i.key} label={i.label} value={env[i.key]} min={i.min} max={i.max} step={i.step??(i.max-i.min)/100} unit={i.unit}
        live={typeof i.value==="string" && market.real ? t("giá thật","live") : undefined} change={n=>change({inputs:block.inputs.map(old=>old.key===i.key ? {...old,value:n} : old)},i.key)}/>)}</div>
    </div>
    {plot && axis && <div className="tool-plot"><p>{plot.label}</p><Curve points={points} label={plot.label} x={n=>withUnit(n,axis.unit)} y={n=>withUnit(n,plot.unit)} axis={tick} at={env[axis.key]} pick={n=>set(axis.key,n)} zero/></div>}
    <div className="formula"><button type="button" className="link" aria-expanded={open} onClick={()=>setOpen(!open)}>{t("Công thức","Formulas")}</button>
      {open && <ul>{block.outputs.map((o,i)=><li key={i}>{o.label} = <code>{block.inputs.reduce((s,input)=>s.replace(new RegExp("\\b"+input.key+"\\b","g"),"["+input.label+"]"),o.expr).replace(new RegExp("\\b("+liveNames.join("|")+")\\b","g"),"[$1]")}</code></li>)}</ul>}</div>
  </div>;
}
