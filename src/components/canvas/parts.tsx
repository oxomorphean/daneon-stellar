import { useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react";
import { useLanguage } from "@/lib/language";

const grouped=new Intl.NumberFormat("en-US",{maximumFractionDigits:0}), cents=new Intl.NumberFormat("en-US",{maximumFractionDigits:2}), fine=new Intl.NumberFormat("en-US",{maximumSignificantDigits:4});
/** Enough digits to read, never a rounded zero. */
export function show(n:number) {
  if (!Number.isFinite(n)) return "—";
  const size=Math.abs(n);
  return (n<0 && size>=5e-7 ? "\u2212" : "")+(size>=10_000 ? grouped : size>=1 || size<5e-7 ? cents : fine).format(size);
}
const brief=new Intl.NumberFormat("en-US",{notation:"compact",maximumSignificantDigits:3});
export const tick=(n:number)=>Math.abs(n)>=1000 ? brief.format(n).replace("-","\u2212") : show(Number(n.toPrecision(3)));
export const withUnit=(n:number,unit:string)=>show(n)+(unit.startsWith("%") ? unit : unit ? " "+unit : "");

/** One value, dragged or typed. */
export function Knob({label,value,min,max,step,unit,live,change}:{label:string;value:number;min:number;max:number;step:number;unit:string;live?:string;change:(value:number)=>unknown}) {
  const [typed,setTyped]=useState<string>();
  const low=Math.min(min,value), high=Math.max(max,value);
  function commit() {
    const n=Number(typed?.replaceAll(",",""));
    if (typed?.trim() && Number.isFinite(n) && n>=min && n<=max) change(n);
    setTyped(undefined);
  }
  return <div className="knob" style={{"--at":(value-low)/(high-low || 1)} as CSSProperties}>
    <span>{label}{live && <em>{live}</em>}</span>
    <span className="knob-value"><input inputMode="decimal" aria-label={label+(unit ? ", "+unit : "")} value={typed??show(value).replace("\u2212","-")} size={Math.max(2,(typed??show(value)).length)}
      onFocus={event=>event.target.select()} onChange={event=>setTyped(event.target.value)} onBlur={commit} onKeyDown={event=>{if (event.key==="Enter") event.currentTarget.blur();if (event.key==="Escape") setTyped(undefined);}}/>{unit}</span>
    <input type="range" aria-label={label} aria-valuetext={withUnit(value,unit)} min={low} max={high} step={step} value={value} onChange={event=>change(Number(event.target.value))}/>
  </div>;
}

export type Point=readonly [x:number,y:number];
/** One line. Point at it to read a value, or drag along it when it drives an input. */
export function Curve({points,label,x,y,axis=y,at,pick,zero}:{points:Point[];label:string;x:(n:number)=>string;y:(n:number)=>string;axis?:(n:number)=>string;at?:number;pick?:(x:number)=>void;zero?:boolean}) {
  const area=useRef<HTMLDivElement>(null), [hover,setHover]=useState<number>();
  const clean=points.filter(p=>Number.isFinite(p[1]));
  if (clean.length<2) return <p className="curve-none">—</p>;
  const left=points[0][0], right=points.at(-1)![0], ys=clean.map(p=>p[1]);
  let low=Math.min(...ys,...(zero ? [0] : [])), high=Math.max(...ys,...(zero ? [0] : []));
  if (low===high) { low-=Math.abs(low)*.1 || 1;high+=Math.abs(high)*.1 || 1; }
  const px=(n:number)=>(n-left)/(right-left)*100, py=(n:number)=>100-(n-low)/(high-low)*100;
  const near=(n:number)=>clean.reduce((best,p)=>Math.abs(p[0]-n)<Math.abs(best[0]-n) ? p : best);
  const mark=hover!==undefined ? near(hover) : at!==undefined ? near(at) : undefined;
  const line=clean.map((p,i)=>(i ? "L" : "M")+px(p[0]).toFixed(2)+" "+py(p[1]).toFixed(2)).join(""), floor=zero ? py(0) : 100;
  function read(event:PointerEvent) {
    const box=area.current!.getBoundingClientRect();
    return left+Math.min(1,Math.max(0,(event.clientX-box.left)/box.width))*(right-left);
  }
  return <figure className="curve" data-pick={!!pick}>
    <div ref={area} role="img" aria-label={label+". "+x(clean[0][0])+": "+y(clean[0][1])+". "+x(clean.at(-1)![0])+": "+y(clean.at(-1)![1])}
      onPointerDown={event=>{if (pick && event.button===0) { event.currentTarget.setPointerCapture(event.pointerId);pick(read(event)); }}}
      onPointerMove={event=>{const n=read(event);setHover(n);if (pick && event.buttons===1) pick(n);}} onPointerLeave={()=>setHover(undefined)}>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        <path className="curve-fill" d={line+"L"+px(clean.at(-1)![0])+" "+floor+"L"+px(clean[0][0])+" "+floor+"Z"}/>
        {zero && low<0 && <path className="curve-zero" d={"M0 "+floor+"H100"}/>}
        <path className="curve-line" d={line}/>
      </svg>
      {mark && <><i className="curve-rule" style={{left:px(mark[0])+"%"}}/><i className="curve-dot" style={{left:px(mark[0])+"%",top:py(mark[1])+"%"}}/>
        <p className="curve-tip" data-side={px(mark[0])>60} style={{left:px(mark[0])+"%"}}><b>{y(mark[1])}</b> {x(mark[0])}</p></>}
      <span className="curve-high">{axis(high)}</span><span className="curve-low">{axis(low)}</span>
    </div>
    <figcaption><span>{x(left)}</span><span>{x(right)}</span></figcaption>
  </figure>;
}

/** Everything past the answer itself. It opens on request, so a block starts with one thing to look at. */
export function Fold({open:first=false,children}:{open?:boolean;children:ReactNode}) {
  const {t}=useLanguage(), [open,setOpen]=useState(first);
  return <div className="fold"><button type="button" aria-expanded={open} onClick={()=>setOpen(!open)}>{open ? t("Thu gọn","Less") : t("Chi tiết","Details")}</button>{open && children}</div>;
}
