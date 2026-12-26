import { useRef, useState, type CSSProperties, type ReactNode } from "react";
import { formatted, units } from "@/lib/payments/amount";
import type { Drawing, FlowNode } from "@/lib/strategy/compiler";
import { updateStep } from "@/lib/strategy/edits";
import { checkPlan, fraction, needsAsset, type Plan, type Step } from "@/lib/strategy/schema";
import { useStrategyLanguage } from "../strategy/copy";
import { toneFor } from "./sunlight";

const plain=/^\d+(?:\.\d+)?$/;
const grouped=(value:string)=>{try { return formatted(units(value,true)); } catch { return value; }};

// A market price is read, not edited here. The plan keeps every decimal.
const short=(rate:string)=>rate.replace(/^\d+\.?/,"").length<=2 ? rate : "≈ "+Number(Number(rate).toPrecision(3));

type WordProps={label:string;value:string;unit?:string;tone?:number;step?:number;max?:number;min?:number;disabled:boolean;
  commit:(value:string)=>boolean;hot?:(on:boolean)=>void};

/** A number inside the sentence. Drag it sideways, use the arrow keys or type. */
export function Word({label,value,unit="",tone,step=1,max,min=step,disabled,commit,hot}:WordProps) {
  const [draft,setDraft]=useState<string>();
  const [wrong,setWrong]=useState(false);
  const drag=useRef<{x:number;from:number;moved:boolean}|null>(null);
  const field=useRef<HTMLInputElement>(null);
  const exact=plain.test(value) ? Number(value) : NaN;
  const movable=Number.isFinite(exact) && exact<1e9 && !disabled;
  const shown=draft??grouped(value);
  function send(next:string) {
    const clean=next.replaceAll(",","").trim();
    if (clean===value) { setWrong(false);setDraft(undefined);return; }
    const good=commit(clean);
    setWrong(!good);
    setDraft(good ? undefined : next);
  }
  function move(next:number) {
    const top=max===undefined ? 1e9 : Math.max(max,min);
    const held=Math.min(top,Math.max(min,Math.round(next/step)*step));
    send(String(Number(held.toFixed(4))));
  }
  return <label className="word" data-tone={tone} data-empty={!value} data-wrong={wrong} data-drag={movable}
    onPointerEnter={()=>hot?.(true)} onPointerLeave={()=>hot?.(false)}
    onPointerDown={event=>{
      if (!movable || event.button || document.activeElement===field.current) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      drag.current={x:event.clientX,from:exact,moved:false};
    }}
    onPointerMove={event=>{
      const start=drag.current;
      if (!start) return;
      const dx=event.clientX-start.x;
      if (!start.moved && Math.abs(dx)<4) return;
      start.moved=true;
      move(start.from+Math.round(dx/5)*step);
    }}
    onPointerUp={()=>{if (drag.current && !drag.current.moved) { field.current?.focus();field.current?.select(); } drag.current=null;}}
    onPointerCancel={()=>{drag.current=null;}} onClick={event=>event.preventDefault()}>
    <input ref={field} type="text" inputMode="decimal" aria-label={label} aria-invalid={wrong} value={shown} placeholder="?" disabled={disabled}
      maxLength={20} autoComplete="off" style={{"--size":Math.max(1,shown.length)} as CSSProperties}
      onFocus={()=>{setDraft(shown);hot?.(true);}} onChange={event=>{setDraft(event.target.value);setWrong(false);}}
      onBlur={()=>{hot?.(false);if (draft!==undefined) send(draft);}}
      onKeyDown={event=>{
        if (event.key==="Enter") { event.preventDefault();send(shown); }
        else if (event.key==="Escape") { setDraft(undefined);setWrong(false); }
        else if ((event.key==="ArrowUp" || event.key==="ArrowDown") && movable) {
          event.preventDefault();
          move(Number(shown.replaceAll(",","")||exact)+(event.key==="ArrowUp" ? step : -step));
        }
      }}/>{unit}
  </label>;
}

/** The request, written back from the plan. What you read here is exactly what runs. */
export function Sentence({drawing,draft,update,disabled,hot,setHot}:{drawing:Drawing;draft:Plan;update:(plan:Plan,key:string)=>void;
  disabled:boolean;hot?:number;setHot:(id?:number)=>void}) {
  const {t}=useStrategyLanguage();
  const {plan,nodes}=drawing;
  const tryUpdate=(make:()=>Plan,key:string)=>{
    try { update(make(),key);return true; } catch { return false; }
  };
  const whole=Number(plan.capital);
  const nudge=(top:number)=>top>=1000 ? 10 : top>=100 ? 5 : 1;

  // Dragging stops where the source runs out, so a sentence cannot overspend by accident.
  function limit(node:FlowNode,percent:boolean) {
    const parent=nodes[node.parent];
    if (parent.output===undefined || node.step!.kind==="borrow") return percent ? 100 : undefined;
    const others=parent.children.filter(id=>id!==node.id && nodes[id].step!.kind!=="borrow" && !["rest","equal"].includes(nodes[id].step!.size))
      .reduce((sum,id)=>sum+(nodes[id].input??0n),0n);
    const room=parent.output-others;
    return Math.max(0,percent ? Math.floor(Number(room*10_000n/parent.output)/100) : Math.floor(Number(room)/1e7));
  }
  function size(node:FlowNode):ReactNode {
    const step=node.step!, percent=fraction(step.size);
    if (step.size==="rest") return t("phần còn lại","the rest");
    if (step.size==="equal") return t("một phần bằng nhau","an equal share");
    const top=limit(node,percent!==undefined);
    return <Word label={t("Số tiền bước ","Amount for step ")+node.id} value={percent??step.size} unit={percent!==undefined ? "%" : " "+node.source}
      tone={toneFor(node.id)} step={percent!==undefined ? 1 : nudge(Number(nodes[node.parent].output??0n)/1e7)} max={top} disabled={disabled}
      hot={on=>setHot(on ? node.id : undefined)}
      commit={value=>tryUpdate(()=>updateStep(plan,node.id,{size:percent!==undefined ? value+"%" : value}),"size"+node.id)}/>;
  }
  function detail(node:FlowNode,field:"rate"|"term",label:string,unit="") {
    const step=node.step!, live=field==="rate" && !draft.steps[node.id-1]?.rate && !!step.rate;
    if (live) return <span className="word-live" title={step.rate+unit}>{short(step.rate)}{unit}</span>;
    const fine=field==="rate" ? .1 : 1;
    return <Word label={label+t(" bước "," for step ")+node.id} value={step[field]} unit={unit} step={fine} min={fine} max={field==="term" ? 365 : 1000}
      disabled={disabled} commit={value=>tryUpdate(()=>updateStep(plan,node.id,{[field]:value} as Partial<Step>),field+node.id)}/>;
  }
  function phrase(node:FlowNode):ReactNode {
    const step=node.step!, {target}=step;
    const name=<b className="word-name" data-tone={toneFor(node.id)} data-hot={hot===node.id}>{target || "Blend"}</b>;
    const price=needsAsset(step.kind) && <> {t("tỷ giá","at")}{"\u00a0"}{detail(node,"rate",t("Tỷ giá","Rate"),t(""," per "+node.source))}</>;
    const yields=<> {t("lãi","at")}{"\u00a0"}{detail(node,"rate","APR","%")}{step.term && <> {t("trong","for")} {detail(node,"term",t("Số ngày","Days"),t(" ngày"," days"))}</>}</>;
    switch(step.kind) {
      case "pay":return <>{t("trả","pay")} {name} {size(node)}</>;
      case "swap":return <>{t("đổi","swap")} {size(node)} {t("sang","to")} {name}{price}</>;
      case "lend":return <>{t("gửi","lend")} {size(node)} {t("vào","on")} {name}{yields}</>;
      case "borrow":return <>{t("vay","borrow")} {size(node)}{yields}</>;
      case "pool":return <>{t("góp","add")} {size(node)} {t("vào pool","to the pool with")} {name}{price}</>;
      case "dca":return <>{t("mua","buy")} {name} {t("bằng","with")} {size(node)} {t("trong","over")} {detail(node,"term",t("Số lần mua","Buys"),t(" lần"," buys"))}{price}</>;
      case "reserve":return <>{t("giữ","keep")} {step.size==="rest" ? t("phần còn lại","the rest") : size(node)}</>;
    }
  }
  // A rate and a term make a clause longer.
  const wordy=plan.steps.filter(s=>["lend","borrow","swap","pool","dca"].includes(s.kind)).length>1;
  const weight=Math.max(plan.steps.length,wordy ? 4 : 0);
  return <p className="sentence" data-length={weight>5 ? "long" : weight>3 ? "medium" : "short"}>
    {t("Có","With")} <Word label={t("Vốn ban đầu","Starting balance")} value={plan.capital} unit={" "+plan.asset} step={nudge(whole)} disabled={disabled}
      commit={value=>tryUpdate(()=>checkPlan({...plan,capital:value}),"capital")}/>
    {nodes.slice(1).map((node,i)=><span key={node.id}>{", "}{i>0 && i===nodes.length-2 ? t("rồi ","then ") : ""}
      {node.parent>0 && node.step!.kind!=="borrow" && node.parent!==node.id-1 && t("từ ","from ")+nodes[node.parent].asset+" "}{phrase(node)}</span>)}.
  </p>;
}
