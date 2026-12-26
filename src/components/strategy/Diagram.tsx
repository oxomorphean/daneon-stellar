import { useEffect, useId, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { useStrategyLanguage } from "./copy";
import { explain, isInterest, money, type Drawing, type FlowNode } from "@/lib/strategy/compiler";
import { fraction, type Plan } from "@/lib/strategy/schema";
import { formatted, SCALE, units } from "@/lib/payments/amount";
import { ControlIcon } from "./ControlIcon";
import { StepIcon } from "./StepIcon";
import { updateStep } from "@/lib/strategy/edits";
import type { WindowTrace } from "@/lib/market/replay";
import type { StrategyStepExecState } from "@/lib/demo/ledger";
import type { Forecast } from "@/lib/forecast/forecast";
import { coins } from "../sim/format";
import { useForecastCopy } from "../forecast/Forecast";

type Execution = {
  completed:number;
  running?:number;
  simulated:boolean;
  needsRefresh:boolean;
  failed?:number;
  runStep:()=>void;
  receipt:(id:number)=>void;
};

function stepState(id:number,run:Execution):StrategyStepExecState|"running" {
  if (id<=run.completed) return "executed";
  if (id===run.running) return "running";
  if (id===run.failed) return "blocked";
  return run.simulated ? "simulated" : "pending";
}

type Wire = { from:number; to:number; path:string; x:number; endX:number; width:number; tone:number };

/** Siblings run from flame to sun. Money that stays put gets the palest tone. */
export function toneOf(node:FlowNode,drawing:Drawing) {
  return node.step?.kind==="reserve" ? 3 : Math.max(0,drawing.nodes[node.parent]?.children.indexOf(node.id)??0)%3;
}
const tones=["var(--flame)","var(--amber)","var(--sun)","var(--glow)"];

function waitingForRate(node:FlowNode,drawing:Drawing,loading:boolean) {
  if (!loading) return false;
  let source=node;
  while (source.issue?.startsWith("Waiting for ") && source.parent>=0) source=drawing.nodes[source.parent];
  const step=source.step;
  return !!step && !step.rate && (!source.issue || source.issue.startsWith("Set ")) &&
    (step.target==="Blend" || step.kind==="swap" || step.kind==="dca");
}

// A ribbon is as thick as its share of the money. Side by side, the ribbons
// leaving a card add up to the amount in that card.
function measure(container: HTMLDivElement, drawing: Drawing): Wire[] {
  const bounds = container.getBoundingClientRect();
  const boxes = drawing.nodes.map(n => container.querySelector('[data-node="' + n.id + '"]')?.getBoundingClientRect());
  const first=drawing.nodes[0].children.map(id=>boxes[id]?.left??0);
  const room=Math.min(...first)-(boxes[0]?.right??0);
  const thickness = [Math.min(92,(boxes[0]?.height??0)*.66,room>0 ? room*.55 : 92)];
  const wires: Wire[] = [];
  for (const parent of drawing.nodes) {
    const a = boxes[parent.id];
    if (!a) continue;
    const total=thickness[parent.id]??3;
    const widths=parent.children.map(id=>{
      const {input,issue}=drawing.nodes[id];
      const share=!issue && input!==undefined && parent.output ? Number(input*1000n/parent.output)/1000 : 0;
      return thickness[id]=Math.max(3,total*Math.min(1,share));
    });
    let offset=-widths.reduce((sum,w)=>sum+w,0)/2;
    for (const [i,id] of parent.children.entries()) {
      const b = boxes[id];
      if (!b) continue;
      const down = b.left < a.right;
      const x = down ? a.left - bounds.left + Math.max(6, (b.left - a.left) / 2) : a.right - bounds.left;
      const y = down ? a.bottom - bounds.top : a.top + a.height / 2 - bounds.top + offset + widths[i]/2;
      offset+=widths[i];
      const endX = b.left - bounds.left, endY = b.top - bounds.top + b.height / 2;
      const d = endX - x, turn=Math.min(18,Math.max(0,endY-y));
      const path = down ?
        "M" + x + "," + y + " V" + (endY - turn) + " Q" + x + "," + endY + " " + endX + "," + endY :
        "M" + x + "," + y + " C" + (x + d * .5) + "," + y + " " + (x + d * .5) + "," + endY + " " + endX + "," + endY;
      wires.push({ from:parent.id, to:id, path, x, endX, width:down ? 4+6*widths[i]/total : widths[i], tone:toneOf(drawing.nodes[id],drawing) });
    }
  }
  return wires;
}

function Connectors({ frame, drawing, historical, loading, selected, execution,recorded }: {
  frame:RefObject<HTMLDivElement|null>; drawing:Drawing; historical:boolean; loading:boolean; selected:number|null;
  execution?:Execution;
  recorded?:number;
}) {
  const [wires,setWires] = useState<Wire[]>([]);
  const gradient=useId();
  useEffect(() => {
    const element = frame.current;
    if (!element) return;
    let pending = 0;
    const redraw = () => {
      cancelAnimationFrame(pending);
      pending = requestAnimationFrame(() => setWires(measure(element,drawing)));
    };
    const observer = new ResizeObserver(redraw);
    observer.observe(element);
    for (const card of element.querySelectorAll("[data-node]")) observer.observe(card);
    redraw();
    return () => { observer.disconnect(); cancelAnimationFrame(pending); };
  },[drawing,frame,historical]);
  const funding=new Set<number>();
  if (!historical && selected!==null) {
    for (let id=selected; id>0 && drawing.nodes[id]; id=drawing.nodes[id].parent) funding.add(id);
  }
  return <svg className="sg-wires" aria-hidden="true" width="100%" height="100%">
    {wires.map(w => {
      const node=drawing.nodes[w.to];
      if (!node || node.parent!==w.from) return null;
      const pending=recorded!==undefined ? w.to>recorded : !historical && waitingForRate(node,drawing,loading);
      return <g key={w.to} data-from={w.from} data-to={w.to} data-muted={funding.size>0 && !funding.has(w.to)}
        data-funding={funding.has(w.to)}
        data-state={execution && stepState(w.to,execution)}
        data-pending={pending} data-blocked={!historical && !pending && (!!node.issue || execution?.failed===w.to)}>
        <linearGradient id={gradient+w.to} gradientUnits="userSpaceOnUse" x1={w.x} x2={Math.max(w.endX,w.x+1)} y1="0" y2="0">
          <stop stopColor={tones[w.from ? toneOf(drawing.nodes[w.from],drawing) : 0]}/><stop offset="1" stopColor={tones[w.tone]}/>
        </linearGradient>
        <path d={w.path} fill="none" stroke={"url(#"+gradient+w.to+")"} strokeWidth={w.width}/>
        {[0,1,2].map(i=><circle key={i} className="sg-spark" r={Math.min(3.5,Math.max(1.6,w.width/5))}
          style={{offsetPath:'path("'+w.path+'")',animationDelay:(-i*1.1-w.to*.37)+"s"} as CSSProperties}/>)}
      </g>;
    })}
  </svg>;
}

// Only the secondary preview is abbreviated. Never round a funding amount,
// show an approximation as exact, or turn a small positive quote into zero.
function previewNumber(value:bigint) {
  const cent=SCALE/100n;
  if (value<cent || value%cent===0n) return formatted(value);
  return "≈ "+formatted((value+cent/2n)/cent*cent);
}

type Options = {
  drawing:Drawing;
  selected:number | null;
  select:(id:number)=>void;
  update:(next:Plan,key:string)=>void;
  disabled:boolean;
  sources?:Map<number,string>;
  manualOnly?:boolean;
  loading?:boolean;
  outcome?:{hold:number;median:bigint};
  preview?:WindowTrace;
  execution?:Execution;
  forecast?:Forecast;
};

// No live amounts, APR, editing controls or current quote errors in a historical window.
function HistoricalCard({node,trace,asset}:{node:FlowNode;trace:WindowTrace;asset:string}) {
  const {t,title}=useStrategyLanguage();
  const {row,steps}=trace;
  const step=steps[node.id],kind=node.step?.kind;
  const output=money(step.output,node.asset);
  const net=step.settled-step.input;
  if (!node.step) {
    const unspent=step.input-node.children.reduce((n,id)=>n+steps[id].input,0n);
    return <div className="sg-card" data-node={0} data-kind="source">
      <div className="sg-pick" data-long={output.length>17}>
        <span className="sg-caption">{t("Vốn ban đầu","Starting balance")}</span>
        <span className="sg-start"><b>{formatted(step.input)}</b> {asset}</span>
        {unspent>0n && <span className="sg-status">{money(unspent,asset)} {t("chưa phân bổ","unallocated")}</span>}
        <span className="sg-brief">
          <span>{t("Khi kết thúc","At exit")} · {money(row.final,asset)}</span>
          <b className={net<0n?"sg-amber":""}>{t("Ròng","Net")} {net>0n?"+":""}{money(net,asset)}</b>
        </span>
      </div>
    </div>;
  }
  const note=kind==="reserve" ? t("Giữ nguyên suốt kỳ","Held throughout") : money(step.input,node.source)+
    (kind==="lend" ? t(" đã gửi"," supplied") : kind==="dca" ? " · "+node.step.term+t(" lần mua"," buys") : t(" đã đổi"," exchanged"));
  return <div className="sg-card" data-node={node.id} data-kind={kind}>
    <div className="sg-pick" data-long={output.length>17}>
      <span className="sg-avatar" aria-hidden="true"><StepIcon node={node}/></span>
      <span className="sg-about"><b>{title(node)}</b><span className="sg-status sg-feed">{note}</span></span>
      <span className="sg-value">{output}</span>
    </div>
    {(kind!=="reserve" || node.asset!==asset) && <div className="sg-settlement">
      <span>{t("Khi kết thúc","At exit")} · {money(step.settled,asset)}</span>
      {node.parent===0 && <b className={net<0n?"sg-amber":""}>{t("Ròng","Net")} {net>0n?"+":""}{money(net,asset)}</b>}
    </div>}
  </div>;
}

function Card({ node, options }: { node:FlowNode; options:Options }) {
  const {after,resultOf}=useForecastCopy();
  const {t,title,copy}=useStrategyLanguage();
  const { drawing, selected, select, update, disabled } = options;
  if (options.preview) return <HistoricalCard node={node} trace={options.preview} asset={drawing.plan.asset}/>;
  const run=options.execution;
  const estimate=options.forecast?.steps[node.id-1], later=estimate?.later;
  const state=run && node.id ? stepState(node.id,run) : undefined;
  const booked=state==="executed";
  const next=run && node.id===run.completed+1 && !run.running && !node.issue && state!=="blocked";
  const parent = drawing.nodes[node.parent];
  const pct = node.step && fraction(node.step.size);
  const places = pct?.split(".")[1]?.length ?? 0;
  const increment = places ? "0." + "0".repeat(places - 1) + "1" : "1";
  const waiting=waitingForRate(node,drawing,!!options.loading);
  const blockedBySource=!!parent?.issue && !!node.issue && (node.issue.startsWith("Over budget at ") || node.issue.startsWith("Waiting for "));
  const kind = node.step?.kind;
  const provider=node.step?.rate && (options.sources?.get(node.id)??"Manual");
  const converted=(kind==="swap" || kind==="dca") && node.output!==undefined && !node.issue;
  const amount=copy(money(node.input,node.source));
  const detail=converted ? money(node.output,node.asset) : copy(explain(node));
  let summary=detail;
  if (waiting) summary=t("Đang lấy dữ liệu…","Getting rates…");
  else if (converted) {
    const purchases=kind==="dca" ? node.step!.term+t(" lần · "," buys · ") : "";
    summary=purchases+previewNumber(node.output!).replace(/^(≈ )?/,"$1+")+" "+node.asset;
  } else if (!node.issue && provider==="Blend" && node.step?.rate) {
    summary=previewNumber(units(node.step.rate,true))+"% APR"+(node.step.term ? " · "+node.step.term+t(" ngày"," days") : "");
  }
  if (provider==="Manual" && !options.manualOnly && !node.issue) summary+=" · "+copy(provider);
  const sign=node.issue || !node.input ? "" : kind==="reserve" ? "" : kind==="borrow" ? "+" : "\u2212";
  const needsRefresh=state==="blocked" && run?.needsRefresh;
  if (needsRefresh) summary=kind==="swap" || kind==="dca" ? t("Báo giá Stellar","Stellar quote") : t("Lãi suất Blend","Blend rate");
  const exact=needsRefresh ? summary : provider && !node.issue ? detail+" · "+copy(provider) : detail;
  const share=pct ?? (node.step?.size==="rest" && parent?.output && node.input!==undefined && !node.issue &&
    (node.input*100n)%parent.output===0n ? String(node.input*100n/parent.output) : undefined);
  return <div className="sg-card" data-node={node.id} data-kind={kind ?? "source"} data-tone={node.id ? toneOf(node,drawing) : undefined}
    data-state={state} data-bad={!waiting && (!!node.issue || state==="blocked")}
    data-active={selected === node.id} data-pending={waiting}>
    <button type="button" disabled={disabled} className="sg-pick" data-long={amount.length > 17}
      aria-expanded={booked ? undefined : node.id === selected} aria-controls={node.id === selected ? "node-editor" : undefined}
      aria-haspopup={booked ? "dialog" : undefined}
      title={booked ? t("Xem biên nhận","View receipt") : undefined}
      onClick={() => booked ? run!.receipt(node.id) : select(node.id)}>
      {node.id === 0 ? <>
        <span className="sg-caption">{t("Vốn ban đầu","Starting balance")} <ControlIcon name="edit" size={16}/></span>
        <span className="sg-start"><b>{formatted(node.output!)}</b> {node.asset}</span>
        {run && <span className="demo-progress">
          {run.simulated ? t("Đã chạy thử","Dry run") : t("Tiến độ","Progress")} · {run.simulated ? drawing.plan.steps.length : run.completed}/{drawing.plan.steps.length}
          <progress max={drawing.plan.steps.length} value={run.simulated ? drawing.plan.steps.length : run.completed}
            aria-label={t("Tiến độ chạy","Run progress")}/>
        </span>}
        {!!node.free && <span className="sg-status">{summary}</span>}
        {!options.outcome && !run && options.forecast && <span className="sg-brief fc-brief">
          <span>{resultOf(options.forecast).label}</span><b>{resultOf(options.forecast).value}</b>
        </span>}
        {options.outcome && <span className="sg-brief">
          <span>{t("Trung vị ròng · "+options.outcome.hold+" ngày","Backtest · "+options.outcome.hold+"-day median net")}</span>
          <b className={options.outcome.median<0n?"sg-amber":""}>
            {options.outcome.median>0n?"+":""}{money(options.outcome.median,node.asset)}
          </b>
        </span>}
      </> : <>
        <span className="sg-avatar" aria-hidden="true">{booked ? <ControlIcon name="check" size={22}/> : run ? node.id : <StepIcon node={node}/>}</span>
        <span className="sg-about">
          <b>{title(node)}</b>
          <span className={blockedBySource && !waiting ? "visually-hidden" : "sg-status"} data-sign={converted && !waiting && !needsRefresh ? "plus" : undefined}
            title={waiting ? undefined : exact}>{summary}</span>
        </span>
        <span className="sg-amount">
          <span className="sg-value">{node.input!==undefined ? <>{sign}{formatted(node.input)} <span>{node.source}</span></> : amount}</span>
          {state ? <span className="sg-share demo-state">
            {booked ? t("Đã chạy","Done") : state==="simulated" ? t("Đã thử","Simulated") :
              state==="running" ? t("Đang chạy","Running") : state==="blocked" ? t("Đã dừng","Stopped") :
                t("Chờ","Pending")}
          </span> : share!==undefined && <span className="sg-share">{share}%</span>}
        </span>
        {!waiting && summary!==exact && <span className="visually-hidden">{exact}</span>}
        <span className="visually-hidden">{t("Bước ","Step ")}{node.id}{t(", lấy từ ",", funded by ")}{title(parent)}. {booked ? t("Xem biên nhận.","View receipt.") : t("Chỉnh sửa bước.","Edit step.")}</span>
      </>}
    </button>
    {/* An empty line keeps the slider still while an overage is corrected. */}
    {estimate && isInterest(estimate.kind) && !!node.step!.rate && !waiting && !booked &&
      <p className="sg-later" data-sign={later && later.amount<0n ? "minus" : "plus"}>
        {later ? coins(later.amount,true)+" "+later.asset+" "+after(later.days) : "\u00a0"}</p>}
    {next ? <button type="button" className="demo-node-step" disabled={disabled || selected!==null || options.loading} onClick={run.runStep}
      aria-label={t("Chạy bước ","Run step ")+node.id+" · "+title(node)}>
      <ControlIcon name="play" size={16}/>{t("Chạy bước ","Run step ")+node.id}
    </button> : !run && pct !== undefined && <div className="sg-slider">
      <div className="sg-rail" style={{ "--portion":(Number(pct)-Number(increment))/(100-Number(increment)) } as CSSProperties}>
        <input type="range" min={increment} max="100" step={increment} aria-label={t("Tỷ lệ cho " + title(node),node.title + " allocation")}
          aria-valuetext={pct + t("% của ","% of ") + title(parent)}
          value={pct} disabled={disabled}
          onChange={e => update(updateStep(drawing.plan,node.id,
            { size:e.target.valueAsNumber.toFixed(places) + "%" }),"share-"+node.id)} />
      </div>
    </div>}
  </div>;
}

type BranchProps={drawing:Drawing;renderCard:(node:FlowNode)=>ReactNode};

function Branch({ id, drawing, renderCard }: BranchProps & {id:number}) {
  const node = drawing.nodes[id];
  return <div className="sg-branch">
    {renderCard(node)}
    {node.children.length > 0 && <div className="sg-children">
      {node.children.map(child => <Branch key={child} id={child} drawing={drawing} renderCard={renderCard} />)}
    </div>}
  </div>;
}

// Read-only receipts reuse the canvas geometry without mounting the editor,
// live data reader, sliders or any execution buttons.
export function DiagramFrame({drawing,selected,renderCard,label,execution,historical=false,loading=false,recorded}:
  BranchProps & {label:string;selected:number|null;execution?:Execution;historical?:boolean;loading?:boolean;recorded?:number}) {
  const frame = useRef<HTMLDivElement>(null);
  const depth = drawing.depth;
  const running=execution?.running;
  useEffect(()=>{
    if (!running) return;
    const node=frame.current?.querySelector<HTMLElement>('[data-node="'+running+'"]');
    const controls=document.querySelector<HTMLElement>(".demo-controls");
    if (!node || !controls || getComputedStyle(controls).position!=="sticky") return;
    const bounds=node.getBoundingClientRect();
    if (bounds.top<0 || bounds.bottom>controls.getBoundingClientRect().top) node.scrollIntoView({block:"center"});
  },[running]);
  return <figure aria-label={label} className="sg-frame">
    <div ref={frame} className="sg-diagram" data-depth={Math.min(depth,4)} style={{ "--levels":depth } as CSSProperties}>
      <Branch id={0} drawing={drawing} renderCard={renderCard}/>
      <Connectors frame={frame} drawing={drawing} selected={selected}
        historical={historical} loading={loading} execution={execution} recorded={recorded}/>
    </div>
  </figure>;
}

export function Diagram(options: Options) {
  const {t}=useStrategyLanguage();
  return <DiagramFrame drawing={options.drawing} selected={options.selected} execution={options.execution}
    historical={!!options.preview} loading={options.loading} renderCard={node=><Card node={node} options={options}/>}
    label={options.preview ? t("Sơ đồ lịch sử","Historical strategy diagram") : t("Sơ đồ chiến lược tương tác","Interactive strategy diagram")}/>;
}
