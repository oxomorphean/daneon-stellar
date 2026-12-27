import { useMemo, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { metrics, type Block, type BlockOf } from "@/lib/canvas/blocks";
import { breaking, build, deskEnv, exposure, layout, maxShare, reshare, run, safer, type DeskTerms, type Node, type Result, type Spot } from "@/lib/sim/desk";
import { factor, percent, price, usd } from "../sim/format";
import { ControlIcon } from "../strategy/ControlIcon";
import { Knob, show } from "./parts";
import type { Market, Step } from "./useCanvas";

type Strategy=BlockOf<"strategy">;
const icons={supply:"lend",borrow:"borrow",buy:"swap",pool:"pool",keep:"reserve",wallet:"wallet"} as const;
const coin=(n:number,name:string)=>show(n)+" "+name;
/** A pool has no coin of its own, so it is counted in USDC. */
const holds=(node:Node)=>node.kind==="pool" ? coin(node.value,"USDC") : coin(node.amount,node.coin);

function useNames() {
  const {t}=useLanguage();
  return ({kind,coin}:Pick<Node,"kind"|"coin">)=>kind==="wallet" ? t("Ví","Wallet") : kind==="supply" ? t("Gửi Blend","Blend deposit") : kind==="borrow" ? t("Vay ","Borrow ")+coin : kind==="buy" ? t("Đổi sang ","Swap to ")+coin : kind==="pool" ? "Pool XLM/USDC" : t("Giữ ","Keep ")+coin;
}

/** One smooth ribbon through its lanes. `turn` draws it downwards for narrow screens. */
function ribbon(points:Spot[],turn:boolean) {
  const at=(p:Spot)=>turn ? [p.y,p.x] : [p.x,p.y], n=(v:number)=>v.toFixed(2);
  return points.map((p,i)=>{
    const [x,y]=at(p);
    if (!i) return "M"+n(x)+" "+n(y);
    const [a,b]=at(points[i-1]);
    return turn ? "C"+[a,(b+y)/2,x,(b+y)/2,x,y].map(n).join(" ") : "C"+[(a+x)/2,b,(a+x)/2,y,x,y].map(n).join(" ");
  }).join("");
}
function Graph({id,nodes,now,picked,pick}:{id:string;nodes:Node[];now:Result;picked?:string;pick:(id:string)=>void}) {
  const {t}=useLanguage(), name=useNames(), {cols,rows,at,wires}=useMemo(()=>layout(nodes),[nodes]);
  const total=nodes[0].value, broken=(wire:string)=>now.liquidated && ["supply","borrow"].includes(nodes.find(n=>n.id===wire)!.kind);
  const draw=(turn:boolean)=><svg className="strat-wires" data-turn={turn} viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
    <defs><linearGradient id={id+(turn ? "-down" : "-across")} gradientUnits="userSpaceOnUse" x1="0" y1="0" x2={turn ? 0 : 100} y2={turn ? 100 : 0}><stop stopColor="#FF6A00"/><stop offset=".5" stopColor="#FF9500"/><stop offset="1" stopColor="#FFBE0B"/></linearGradient></defs>
    {wires.map(wire=>{const d=ribbon(wire.points,turn), size=Math.max(3,Math.min(1,wire.value/total)*26);return <g key={wire.id} data-bad={broken(wire.to)}>
      <path d={d} style={{d:'path("'+d+'")',strokeWidth:size} as CSSProperties} stroke={"url(#"+id+(turn ? "-down" : "-across")+")"}/><path className="strat-run" d={d} style={{d:'path("'+d+'")',strokeWidth:Math.min(5,size*.4+1.6)} as CSSProperties}/></g>;})}
  </svg>;
  return <div className="strat-graph" role="group" aria-label={t("Sơ đồ dòng tiền","Money flow")} style={{"--cols":cols,"--rows":rows} as CSSProperties}>
    {draw(false)}{draw(true)}
    {nodes.map(node=>{
      const spot=at.get(node.id)!, part=now.parts.find(p=>p.id===node.id)!, bad=now.liquidated && (node.kind==="supply" || node.kind==="borrow"), flat=Math.abs(part.pnl)<.005;
      return <button type="button" key={node.id} className="strat-node" data-kind={node.kind} data-bad={bad} aria-pressed={picked===node.id} onClick={()=>pick(node.id)} style={{"--x":spot.x+"%","--y":spot.y+"%","--d":node.depth} as CSSProperties}>
        <i aria-hidden="true"><ControlIcon name={icons[node.kind]} size={17}/></i><span>{name(node)}</span><b>{node.kind==="borrow" ? "+" : ""}{holds(node)}</b>
        <em data-sign={flat ? 0 : Math.sign(part.pnl)}>{node.kind==="wallet" ? node.coin==="XLM" ? usd(node.value)+" USDC" : t("số vốn","capital") : bad && node.kind==="supply" ? t("bị thanh lý","liquidated") : flat ? "±0" : usd(part.pnl,true)}</em></button>;
    })}
  </div>;
}

type Line={name:string;kind:"now"|"hold"|"before";at:(shock:number)=>number};
/** Profit or loss at every price. Dragging along it moves the price for the whole strategy. */
function Payoff({lines,shock,fail,pick}:{lines:Line[];shock:number;fail?:number;pick:(shock:number)=>void}) {
  const {t}=useLanguage(), area=useRef<HTMLDivElement>(null), [hover,setHover]=useState<number>();
  const left=Math.max(-90,Math.floor(Math.min(-60,shock-5,(fail??0)-8))), right=Math.min(100,Math.ceil(Math.max(60,shock+5,fail && fail>0 ? fail+8 : 0)));
  const xs=Array.from({length:61},(_,i)=>left+(right-left)*i/60), values=lines.map(l=>xs.map(l.at)), all=values.flat();
  const low=Math.min(0,...all), high=Math.max(0,...all), span=high-low || 1, px=(x:number)=>(x-left)/(right-left)*100, py=(y:number)=>100-(y-low)/span*100;
  const mark=hover??shock, now=lines[0].at(mark), over=fail===undefined ? undefined : fail<0 ? {left:0,width:Math.max(0,px(fail))} : {left:px(fail),width:Math.max(0,100-px(fail))};
  const read=(event:PointerEvent)=>{const box=area.current!.getBoundingClientRect();return Math.round(left+Math.min(1,Math.max(0,(event.clientX-box.left)/box.width))*(right-left));};
  return <figure className="curve payoff" data-pick="true">
    <div ref={area} role="img" aria-label={t("Lãi lỗ theo giá XLM. ","Profit and loss by XLM price. ")+[left,0,right].map(x=>percent(x)+": "+usd(lines[0].at(x),true)).join(". ")}
      onPointerDown={event=>{if (event.button===0) { event.currentTarget.setPointerCapture(event.pointerId);pick(read(event)); }}}
      onPointerMove={event=>{const x=read(event);setHover(x);if (event.buttons===1) pick(x);}} onPointerLeave={()=>setHover(undefined)}>
      {over && over.width>0 && <p className="payoff-over" data-low={fail!<0} style={{left:over.left+"%",width:over.width+"%"}}><span>{over.width>17 && t("Thanh lý","Liquidated")}</span></p>}
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="curve-zero" d={"M0 "+py(0)+"H100"}/>
        {lines.map((line,i)=>({line,i})).reverse().map(({line,i})=><path key={line.kind} className="payoff-line" data-kind={line.kind} d={values[i].map((y,k)=>(k ? "L" : "M")+px(xs[k]).toFixed(2)+" "+py(y).toFixed(2)).join("")}/>)}
      </svg>
      <i className="curve-rule" style={{left:px(mark)+"%"}}/><i className="curve-dot" style={{left:px(mark)+"%",top:py(now)+"%"}}/>
      <p className="curve-tip payoff-tip" data-side={px(mark)>55} style={{left:px(mark)+"%"}}><b>{usd(now,true)}</b> {t("khi XLM ","at XLM ")+percent(mark)}<small>{t("Chỉ giữ XLM ","Holding XLM ")+usd(lines[1].at(mark),true)}</small></p>
      <span className="curve-high">{usd(high,true)}</span><span className="curve-low">{usd(low,true)}</span>
    </div>
    <figcaption><span>{percent(left)}</span><span>XLM</span><span>{percent(right)}</span></figcaption>
    {/* One line has no legend. The names carry the identity, the colour only repeats it. */}
    <ul className="payoff-key">{lines.map(l=><li key={l.kind} data-kind={l.kind}><i aria-hidden="true"/>{l.name}</li>)}</ul>
  </figure>;
}

function Panel({kind,title,children}:{kind:string;title:string;children:ReactNode}) { return <section className="strat-panel" data-kind={kind}><h3>{title}</h3>{children}</section>; }

const levels=[-50,-30,-15,0,20,40];
export function StrategyBlock({block,before,market,change,pick,step,add}:{block:Strategy;before?:Block;market:Market;change:(patch:object,key?:string)=>boolean;pick:(step?:Step)=>void;step?:string;add:(value:object)=>void}) {
  const {t}=useLanguage(), name=useNames(), terms:DeskTerms=market.now.desk, [math,setMath]=useState(false), [chosen,choose]=useState<string>();
  const {amount,asset,legs}=block, nodes=useMemo(()=>build({amount,asset,legs},terms),[amount,asset,legs,terms]);
  const now=run(block,nodes,terms), fail=breaking(block,nodes,terms), over=(run({...block,days:0},nodes,terms,0).health??9)<1, fix=now.health!==null && !over ? safer(block,terms) : undefined;
  const old=before?.type==="strategy" && before.asset===asset ? {block:before,nodes:build(before,terms)} : undefined;
  const past=old && run({...old.block,shock:block.shock},old.nodes,terms);
  const env={...market.now,...deskEnv(block,nodes,now,terms)} as unknown as Record<string,number>, extra=metrics(block);
  const node=nodes.find(n=>n.id===(step??chosen)), at=node && now.parts.find(p=>p.id===node.id), panel=(key:Strategy["show"][number])=>block.show.includes(key);
  const move=(shock:number)=>change({shock},"shock"), yearly=now.earned/now.start/block.days*36500, pooled=nodes.some(n=>n.kind==="pool");
  const shares=(n:Node)=>n.from.map(f=>{const source=nodes.find(x=>x.id===f.id)!;return <Knob key={n.id+f.id} label={n.kind==="borrow" ? t("Tỷ lệ vay","Borrowed") : name(n)+(n.from.length>1 ? ", "+t("từ ","from ")+name(source) : "")} value={f.share} min={1} max={n.kind==="borrow" ? maxShare(f.coin,terms) : 100} step={1} unit="%" change={v=>change({legs:reshare(legs,n.id,f.id,v)},n.id+f.id)}/>;});
  const was=(value:string,then:string|undefined)=>then!==undefined && then!==value && <s aria-label={t("trước đó ","before ")+then}>{then}</s>;
  const shocks=levels.some(s=>Math.abs(s-block.shock)<.05) ? levels : [...levels,block.shock].sort((a,b)=>a-b), rows=shocks.map(s=>run(block,nodes,terms,s)), widest=Math.max(...rows.map(r=>Math.abs(r.pnl)),1e-9);
  const parts=nodes.flatMap(n=>{const p=now.parts.find(x=>x.id===n.id)!;return n.kind==="borrow" ? [...(Math.abs(p.end+debtOf(n))>.005 ? [{id:n.id+"_cash",name:n.coin+t(" đang giữ"," on hand"),value:p.end+debtOf(n)}] : []),{id:n.id,name:t("Nợ ","Debt ")+n.coin,value:-debtOf(n)}] : p.end>.005 ? [{id:n.id,name:n.kind==="wallet" || n.kind==="buy" ? n.coin+t(" trong ví"," in wallet") : name(n),value:p.end}] : [];});
  function debtOf(n:Node) { return n.amount*(1+terms.borrow[n.coin]/36500*block.days)*(n.coin==="XLM" ? now.price : 1); }
  const largest=Math.max(...parts.map(p=>Math.abs(p.value)),1e-9);
  return <div className="strat" data-bad={now.liquidated || over}>
    {panel("numbers") && <dl className="strat-kpi">
      <div data-lead="true"><dt>{t("Lãi lỗ","Profit or loss")} <small>{t("XLM ","XLM ")+percent(block.shock)}</small></dt><dd data-testid="desk-pnl" data-sign={Math.sign(now.pnl)}>{usd(now.pnl,true)} <small>USDC</small>{was(usd(now.pnl,true),past && usd(past.pnl,true))}</dd></div>
      <div><dt>{t("Hệ số an toàn","Health factor")}</dt><dd data-testid="desk-health" data-bad={now.liquidated || over}>{now.health===null ? "∞" : factor(now.health)}{was(now.health===null ? "∞" : factor(now.health),past && (past.health===null ? "∞" : factor(past.health)))}</dd>
        {now.health!==null && <i className="strat-health" data-bad={now.health<1.15} style={{"--w":Math.min(100,now.health/3*100)+"%"} as CSSProperties} aria-hidden="true"/>}</div>
      <div><dt>{t("Giá thanh lý","Liquidation price")}</dt><dd>{fail && fail.shock<=100 && fail.shock>=-90 ? <button type="button" onClick={()=>move(Number(fail.shock.toFixed(1)))} title={t("Kéo giá tới đây","Move the price here")}>{price(fail.price)}</button> : fail ? price(fail.price) : "—"} {fail && <small>{percent(fail.shock)}</small>}</dd></div>
      <div><dt>{t("Lãi suất ròng","Net interest")}</dt><dd>{percent(yearly)} <small>{t("một năm","a year")}</small></dd></div>
      <div><dt>{t("Nhạy với XLM","XLM exposure")}</dt><dd data-testid="desk-exposure">{show(Math.round(exposure(block,nodes,terms)))} <small>XLM</small></dd></div>
      {block.metrics.map((m,i)=>{const n=extra[i](env);return <div key={i} data-made="true"><dt>{m.label}</dt><dd title={m.expr} data-sign={n<0 ? -1 : 0}>{show(n)} <small>{m.unit}</small></dd></div>;})}
    </dl>}
    {(over || now.liquidated) && <p className="strat-alert" role="status"><ControlIcon name="info" size={17}/>{over ? t("Blend không cho vay nhiều vậy","Over Blend’s limit") : t("Bị thanh lý khi XLM ","Liquidated at XLM ")+percent(fail?.shock??block.shock)}
      {fix && <button type="button" onClick={()=>change({legs:fix},"fix")}>{t("Giảm vay cho trụ được","Borrow less to survive")}</button>}</p>}
    {panel("graph") && <Graph id={"g-"+block.id} nodes={nodes} now={now} picked={node?.id} pick={id=>{choose(id===node?.id ? undefined : id);if (step) pick();}}/>}
    {node && at && <section className="strat-step" aria-label={name(node)}><h3>{name(node)}</h3>
      <dl><div><dt>{t("Lúc đầu","Start")}</dt><dd>{node.kind==="borrow" ? "\u2212"+coin(node.amount,node.coin) : holds(node)}</dd></div><div><dt>{t("Khi XLM ","At XLM ")+percent(block.shock)}</dt><dd>{usd(at.end)} USDC</dd></div>{at.earned!==0 && <div><dt>{node.kind==="borrow" ? t("Lãi vay","Loan interest") : t("Lãi nhận","Interest")}</dt><dd>{usd(at.earned,true)} USDC</dd></div>}<div><dt>{t("Lãi lỗ","P&L")}</dt><dd data-sign={Math.sign(at.pnl)}>{usd(at.pnl,true)} USDC</dd></div></dl>
      <div className="strat-step-do">{node.kind==="wallet" ? <Knob label={t("Số vốn","Capital")} value={amount} min={1} max={Math.max(asset==="XLM" ? 50_000 : 10_000,amount*2)} step={asset==="XLM" ? 100 : 50} unit={asset} change={v=>change({amount:v},"amount")}/> : shares(node)}
        <button type="button" className="strat-ask" onClick={()=>pick({id:node.id,name:name(node)})}><ControlIcon name="chat" size={16}/>{t("Sửa bằng lời","Edit by chat")}</button>
        {node.kind==="buy" && node.coin==="XLM" && <button type="button" className="strat-ask" onClick={()=>add({id:"swap_"+node.id.slice(0,14),type:"swap",title:t("Mua XLM","Buy XLM"),asset:"XLM",pay:"USDC",amount:Number(node.value.toFixed(2))})}><ControlIcon name="swap" size={16}/>{t("Đặt lệnh này","Place this order")}</button>}</div></section>}
    <div className="strat-grid">
      <Panel kind="knobs" title={t("Thử","Try")}><div className="knobs">
        <Knob label={t("Giá XLM đổi","XLM price move")} value={block.shock} min={-90} max={100} step={1} unit="%" change={move}/>
        {nodes.filter(n=>n.kind==="borrow").slice(0,2).flatMap(shares)}
        <Knob label={t("Số ngày","Days")} value={block.days} min={1} max={365} step={1} unit="" change={v=>change({days:Math.round(v)},"days")}/>
        {pooled && <Knob label={t("Phí pool một năm","Pool fees a year")} value={block.fee} min={0} max={60} step={1} unit="%" change={fee=>change({fee},"fee")}/>}</div></Panel>
      {panel("payoff") && <Panel kind="payoff" title={t("Lãi lỗ theo giá","Profit and loss by price")}><Payoff shock={block.shock} fail={fail && fail.shock>-90 && fail.shock<100 ? fail.shock : undefined} pick={move} lines={[{name:t("Chiến lược","Strategy"),kind:"now",at:s=>run(block,nodes,terms,s).pnl},{name:t("Chỉ giữ XLM","Just hold XLM"),kind:"hold",at:s=>run(block,nodes,terms,s).hold},...(old ? [{name:t("Trước khi sửa","Before the edit"),kind:"before" as const,at:(s:number)=>run(old.block,old.nodes,terms,s).pnl}] : [])]}/></Panel>}
      {panel("parts") && <Panel kind="parts" title={t("Tài sản và nợ","Assets and debt")}><ul className="strat-parts">{parts.map(p=><li key={p.id} data-debt={p.value<0}><span>{p.name}</span><b>{usd(p.value)}</b><i style={{"--w":Math.abs(p.value)/largest*100+"%"} as CSSProperties} aria-hidden="true"/></li>)}</ul><p className="strat-sum"><span>{t("Còn lại","Net value")}</span><b data-testid="desk-value">{usd(now.equity)} <small>USDC</small></b></p></Panel>}
      {panel("shocks") && <Panel kind="shocks" title={t("Bảng giá sốc","Price shocks")}><table className="mini"><thead><tr><th scope="col">XLM</th><th scope="col">{t("Còn lại","Value")}</th><th scope="col">{t("Lãi lỗ","P&L")}</th><th scope="col">%</th><th scope="col">{t("Hệ số","Health")}</th></tr></thead>
        <tbody>{rows.map(r=><tr key={r.shock} data-now={Math.abs(r.shock-block.shock)<.05}><th scope="row"><button type="button" onClick={()=>move(r.shock)}>{percent(r.shock)}</button></th><td>{usd(r.equity)}</td><td data-sign={Math.sign(r.pnl)}><i style={{"--w":Math.abs(r.pnl)/widest*100+"%"} as CSSProperties} aria-hidden="true"/>{usd(r.pnl,true)}</td><td>{percent(r.pnlPct)}</td><td data-bad={r.liquidated}>{r.health===null ? "∞" : factor(r.health)}{r.liquidated && <small> {t("thanh lý","liquidated")}</small>}</td></tr>)}</tbody></table></Panel>}
      {panel("steps") && <Panel kind="steps" title={t("Các bước","Steps")}><ol className="strat-steps">{nodes.slice(1).map(n=><li key={n.id}><button type="button" onClick={()=>choose(n.id)}>{name(n)}</button><p>{n.kind!=="borrow" && n.kind!=="keep" && n.from.map(f=><span key={f.id} data-sign="-1">{"\u2212"+coin(f.amount,f.coin)}</span>)}{(n.kind==="borrow" || n.kind==="buy") && <span data-sign="1">{"+"+holds(n)}</span>}{n.kind==="borrow" && <span data-sign="0">{t("nợ ","owe ")+holds(n)}</span>}{n.kind==="keep" && <span data-sign="0">{holds(n)}</span>}</p></li>)}</ol></Panel>}
    </div>
    <div className="strat-math"><button type="button" className="link" aria-expanded={math} onClick={()=>setMath(!math)}>{t("Cách tính","The math")}</button>
      {math && <ul>
        <li>{t("Lãi lỗ","Profit or loss")} = <code>{usd(now.equity)} − {usd(now.start)} = {usd(now.pnl,true)}</code></li>
        {now.health!==null && <li>{t("Hệ số an toàn","Health factor")} = <code>{t("tài sản thế chấp × ","collateral × ")}{[...new Set(nodes.filter(n=>n.kind==="supply").map(n=>terms.counts[n.coin]))].join(" / ")} ÷ ({t("nợ ÷ ","debt ÷ ")}{[...new Set(nodes.filter(n=>n.kind==="borrow").map(n=>terms.owes[n.coin]))].join(" / ")}) = {factor(now.health)}</code></li>}
        {block.metrics.map((m,i)=><li key={i}>{m.label} = <code>{m.expr}</code></li>)}
        <li>{t("Chưa tính phí mạng, trượt giá và tiền phạt thanh lý. Lãi suất giữ nguyên suốt kỳ.","Leaves out network fees, slippage and the liquidation penalty. Rates stay the same throughout.")}{pooled && block.fee===0 && t(" Phí pool đang để 0."," Pool fees are set to 0.")}</li></ul>}</div>
  </div>;
}
