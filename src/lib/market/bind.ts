import { decimal, SCALE, units } from "../payments/amount";
import { compile, tranches, type Drawing, type QuotedValue } from "../strategy/compiler";
import { checkPlan, type Plan } from "../strategy/schema";
import {
  exitSchema, feesSchema, fresh, historySchema, HOUR, known, liveSchema, other, requireData,
  type Live, type MarketRequest, type QuoteInput, type SymbolCode,
} from "./types";

export type MarketMode={days:30|60|90;hold:number;impact:number;complete:boolean;excludeHigh?:boolean;history:boolean};
export function needsBlend(plan:Plan) {
  return plan.steps.some(s=>(s.kind==="lend" || s.kind==="borrow") && s.target==="Blend");
}

export function marketRequests(plan:Plan,raw=compile(plan)) {
  const quotes:QuoteInput[]=[];
  const warnings:string[]=[];
  if (!known(plan.asset)) warnings.push("Live markets cover XLM and Circle USDC.");
  for(const n of raw.nodes.slice(1)) {
    const s=n.step!;
    if (s.kind==="lend" || s.kind==="borrow") {
      if (s.target!=="Blend" || !known(n.source)) warnings.push("No Blend feed for "+n.title+" in "+n.source+".");
      continue;
    }
    if (s.kind==="pool") warnings.push("LP reserves and pool fees are not available.");
    if ((s.kind!=="swap" && s.kind!=="dca") || s.rate) continue;
    if (!known(n.source) || other(n.source)!==n.asset) {
      warnings.push("No path feed for "+n.source+" to "+n.asset+".");continue;
    }
    if (!n.input && n.issue?.startsWith("Waiting for")) continue;
    if (!n.input || n.issue?.startsWith("Over budget")) {
      warnings.push("A swap needs a known, funded input before it can be quoted.");continue;
    }
    if (s.kind==="dca" && (!s.term || BigInt(s.term)>n.input)) {
      warnings.push("Set a funded purchase count before requesting a rate.");continue;
    }
    const amount=s.kind==="dca" ? tranches(n.input,s.term).each : n.input;
    quotes.push({id:n.id,from:n.source,amount:decimal(amount)});
  }
  return {quotes,blend:needsBlend(plan) && known(plan.asset),warnings};
}

export type LiveRequest=Extract<MarketRequest,{kind:"live"}>;
export function checkedLive(input:LiveRequest,raw:unknown,now=Date.now()) {
  const result=liveSchema.parse(raw);
  requireData(!!result.pool===input.blend && fresh(result.at,now) &&
    (!result.pool || (fresh(result.pool.at,now) &&
      [result.pool.USDC,result.pool.XLM].every(r=>fresh(r.last,result.pool!.at,24*HOUR)))),
    "Stale or mismatched Blend data. Refresh the snapshot.");
  requireData(input.quotes.length===result.quotes.length && input.quotes.every(q=>result.quotes.some(v=>
    v.id===q.id && q.from===v.from && v.amount===q.amount && fresh(v.at,now))),
    "A quote is stale or belongs to a different amount.");
  return result;
}

export type ExitRequest=Extract<MarketRequest,{kind:"exit"}>;
export function checkedExit(input:ExitRequest,raw:unknown,now=Date.now()) {
  const result=exitSchema.parse(raw);
  requireData(result.asset===input.asset && fresh(result.at,now) && result.rows.length===input.sizes.length &&
    result.rows.every((r,i)=>r.spent===input.sizes[i] && (!r.sell || r.buy) && [r.buy,r.sell].every(l=>!l || fresh(l.at,now))),
    "A quote is stale or belongs to a different amount.");
  return result;
}

export function checkedFees(blend:boolean,raw:unknown,now=Date.now()) {
  const fees=feesSchema.parse(raw);
  const rows=fees.blend ? [...fees.blend.supply,...fees.blend.withdraw] : [];
  requireData(blend===!!fees.blend && fees.classic>=fees.base && fresh(fees.at,now) &&
    rows.every(t=>fresh(t.at,now,24*HOUR) && t.ledger<=fees.ledger+20) &&
    new Set(rows.map(r=>r.hash)).size===rows.length,"Stale or mismatched fee receipts. Retry.");
  return fees;
}

export function checkedHistory(days:number,assets:SymbolCode[],raw:unknown,now=Date.now(),reference?:SymbolCode) {
  const data=historySchema.parse(raw);
  requireData(data.end-data.start===days*24*HOUR && data.end<=now && now-data.end<2*HOUR &&
    data.usdReference?.asset===reference && data.rates.length===assets.length && assets.every(a=>data.rates.some(s=>s.asset===a)),
    "History does not match the requested period or asset.");
  return data;
}

export type Bound={drawing:Drawing;source:Map<number,string>;warnings:string[]};
export function bind(plan:Plan,live:Live|undefined,hold?:number,booked?:ReadonlyMap<number,QuotedValue>):Bound {
  const source=new Map<number,string>(),warnings:string[]=[];
  const drawing=compile(plan,booked);
  if (!live) return {drawing,source,warnings};
  const quotes=new Map<number,QuotedValue>(booked);
  const steps=plan.steps.map((step,i)=>{
    const n=drawing.nodes[i+1],{kind}=step;
    if (step.rate) return kind==="lend" && !step.term && hold ? {...step,term:String(hold)} : step;
    if (step.target==="Blend" && (kind==="lend" || kind==="borrow") && live.pool && known(n.source)) {
      if (kind==="borrow" && live.pool.status>1) {
        warnings.push("This Blend pool is not accepting new loans.");return step;
      }
      source.set(n.id,"Blend");
      return {...step,rate:kind==="lend" ? live.pool[n.source].supply : live.pool[n.source].borrow,
        term:step.term || (kind==="lend" && hold ? String(hold) : "")};
    }
    const quote=live.quotes.find(q=>q.id===n.id);
    if (!quote || (kind!=="swap" && kind!=="dca")) return step;
    const amount=units(quote.amount),received=units(quote.received);
    requireData(quote.from===n.source && other(quote.from)===n.asset,"Quote no longer matches this branch.");
    const rate=received*SCALE/amount;
    requireData(rate>0n,"Quoted rate falls below display precision.");
    if (kind==="swap") quotes.set(n.id,{amount,received,source:n.source,target:n.asset});
    source.set(n.id,"Stellar");
    return {...step,rate:decimal(rate)};
  });
  const resolved=compile({...plan,steps},quotes);
  for (const quote of live.quotes) {
    const node=resolved.nodes[quote.id];
    requireData(source.get(quote.id)==="Stellar" && node?.input,"Quote belongs to another diagram.");
    const step=node.step!;
    const amount=step.kind==="swap" ? node.input : step.term ? tranches(node.input,step.term).each : 0n;
    requireData(amount===units(quote.amount),"Quote no longer matches this branch.");
  }
  return {drawing:resolved,source,warnings};
}

// Only sized quote requests leave the browser. A downstream trade is sized using
// the exact output of its parent, never a guessed exchange rate or a rounded UI value.
export async function quoteBranches(plan:Plan,read:(input:LiveRequest)=>Promise<Live>,booked?:ReadonlyMap<number,QuotedValue>) {
  const result:Live={pool:null,at:0,quotes:[]};
  for (let depth=0;depth<plan.steps.length;depth++) {
    const {drawing}=bind(plan,result,undefined,booked);
    const {quotes}=marketRequests(plan,drawing);
    if (!quotes.length) break;
    const batch=await read({kind:"live",blend:false,quotes});
    result.quotes.push(...batch.quotes);
    result.at=result.at ? Math.min(result.at,batch.at) : batch.at;
  }
  return result;
}

// A change to a sibling, amount, or time period must not save a transient quote as a fixed rate.
export function restoreBindings(original:Plan,bound:Drawing,next:Plan) {
  const kept=new Map<number,number>([[0,0]]);
  const used=new Set<number>();
  const steps=next.steps.map((step,i)=>{
    const previous=bound.plan.steps.findIndex((s,k)=>!used.has(k) && s.parent===kept.get(step.parent) &&
      s.kind===step.kind && (s.target===step.target || (s.kind==="pay" && k===i)));
    if (previous<0) return step;
    kept.set(i+1,previous+1);
    used.add(previous);
    const prior=original.steps[previous],shown=bound.plan.steps[previous];
    return {...step,
      rate:step.rate===shown.rate ? prior.rate : step.rate,
      term:step.term===shown.term ? prior.term : step.term};
  });
  return checkPlan({...next,steps});
}

export function supportsRate(node:Drawing["nodes"][number]) {
  const s=node.step;
  return s && known(node.source) && (
    ((s.kind==="lend" || s.kind==="borrow") && s.target==="Blend") ||
    ((s.kind==="swap" || s.kind==="dca") && node.asset===other(node.source)));
}

export function clearRates(plan:Plan):Plan {
  const {nodes}=compile(plan);
  return checkPlan({...plan,steps:plan.steps.map((s,i)=>supportsRate(nodes[i+1]) ? {...s,rate:""} : s)});
}
