import { decimal, MAX_AMOUNT, SCALE, units } from "../payments/amount";
import { compile, split, tranches, type Drawing, type FlowNode } from "../strategy/compiler";
import { checkPlan, type Plan } from "../strategy/schema";
import { HOUR, ISSUER, POOL, MarketError, known, other, requireData, type Fees, type HistoryData, type SymbolCode } from "./types";

export type Options = { hold:number; impact:number; complete:boolean; excludeHigh?:boolean };
export type Outcome = {
  start:number; end:number; net:bigint; cost:bigint; drag:bigint; final:bigint;
  price:bigint; close:bigint; partial:number; high:number;
  exit?: "thin" | "unknown" | "covered";
  usd?: {opening:bigint;closing:bigint;net:bigint};
};
export type Replay = {
  rows:Outcome[]; expected:number; wins:number; flat:number; excluded:Record<string,number>;
  median:bigint; worst:bigint; best:bigint; mean:bigint; medianCost:bigint; medianDrag:bigint;
  partial:number; high:number; distinct:number; independentWins:number;
  thin:number; unknown:number; usdCount:number; usdWins:number; usdMedian?:bigint;
};
// Input and output are in the step's own units. Settlement and fees are in the
// starting asset and include descendants. Only siblings can be summed.
export type StepTrace = {input:bigint;output:bigint;settled:bigint;cost:bigint};
export type WindowTrace = {row:Outcome;steps:StepTrace[]};

export function median(values:bigint[]) {
  const sorted=[...values].sort((a,b)=>a<b ? -1 : a>b ? 1 : 0);
  const mid=Math.floor(sorted.length/2);
  requireData(sorted.length>0,"No observations.");
  return sorted.length%2 ? sorted[mid] : (sorted[mid-1]+sorted[mid])/2n;
}

export function estimates(fees:Fees) {
  const center=(v:{fee:number}[])=>median(v.map(x=>BigInt(x.fee)));
  return {classic:BigInt(fees.classic), supply:fees.blend ? center(fees.blend.supply) : null,
    withdraw:fees.blend ? center(fees.blend.withdraw) : null};
}

export function replayAssets(plan:Plan):SymbolCode[] {
  const {nodes}=compile(plan);
  requireData(known(plan.asset),"Market history covers only native XLM and Circle USDC on Stellar.");
  const lending=new Set<SymbolCode>();
  let invests=false;
  for (const node of nodes.slice(1)) {
    const step=node.step!;
    requireData(known(node.source) && known(node.asset),"No historical market for "+node.asset+". Use XLM or USDC.");
    switch (step.kind) {
      case "borrow":throw new MarketError("Borrowing needs a liquidation and collateral model. No replay was run.");
      case "pool":throw new MarketError("LP positions need pool reserves and fee history. No replay was run.");
      case "pay":throw new MarketError("A payment leaves this portfolio. No replay was run for this diagram.");
      case "lend":
        requireData(step.target==="Blend","Name Blend as the lending market to use its history.");
        lending.add(node.source); invests=true; break;
      case "swap":invests=true;break;
      case "dca":
        requireData(!!step.term,"Set a purchase count to test recurring buys.");
        invests=true; break;
      case "reserve":break;
    }
  }
  requireData(invests,"Add a Blend deposit, swap or recurring buy to backtest.");
  requireData(!nodes[0].issue,nodes[0].issue??"Review the starting balance.");
  return [...lending].sort();
}

type Timeline = { log:number[]; gaps:number[]; partial:number[]; high:number[];
  available:(number|null)[]; usd:(bigint|null)[] };
function timeline({rows,priorUsd}:HistoryData["rates"][number],data:HistoryData) {
  const result:Timeline={log:[0],gaps:[0],partial:[0],high:[0],available:[null],usd:[priorUsd ? units(priorUsd) : null]};
  let at=0;
  for(let t=data.start;t<data.end;t+=HOUR) {
    const row=rows[at]?.[0]===t ? rows[at++] : null;
    const apy=row?.[1] ?? 0;
    result.gaps.push(result.gaps.at(-1)!+Number(!row));
    result.partial.push(result.partial.at(-1)!+Number(row?.[2]===true));
    result.high.push(result.high.at(-1)!+Number(apy>1));
    result.log.push(result.log.at(-1)!+Math.log1p(apy)/(365*24));
    // At position i we have only seen completed hours strictly before i.
    result.available.push(row?.[3]??null);
    result.usd.push(row?.[4] && !row[2] ? units(row[4]) : null);
  }
  requireData(at===rows.length,"Duplicate, unordered or out-of-range yield observation.");
  return result;
}

const factorScale=1_000_000_000_000n;
function accrue(amount:bigint,log:number) {
  const growth=BigInt(Math.floor(Math.expm1(log)*Number(factorScale)));
  return amount+amount*growth/factorScale;
}

class Skip extends Error {}

// Each operation is charged at its own time. XLM fees are marked in the starting asset.
// A reserve is never lent and only the terminal funds are sold back at the end.
function run(drawing:Drawing,history:HistoryData,options:Options,prices:Map<number,bigint>,rates:Map<string,Timeline>,
  fees:ReturnType<typeof estimates>,index:number,root:SymbolCode,marksUsd?:(bigint|null)[],trace?:StepTrace[]):Outcome {
  const start=history.start+index*HOUR;
  const hours=options.hold*24;
  const end=start+hours*HOUR;
  const capital=units(drawing.plan.capital);
  const opening=prices.get(start),closing=prices.get(end);
  if (!opening || !closing) throw new Skip("Missing trade hour");
  let final=0n, cost=0n, drag=0n, partial=0,high=0;
  const withdrawals=new Map<SymbolCode,bigint>();
  const marks=(xlm:bigint,p:bigint)=>root==="XLM" ? xlm : (xlm*p+SCALE-1n)/SCALE;
  function convert(amount:bigint,asset:SymbolCode,price:bigint) {
    cost+=marks(fees.classic,price);
    const received=asset==="USDC" ? amount*SCALE/price : amount*price/SCALE;
    const spread=(received*BigInt(options.impact)+9999n)/10000n;
    if (received<=spread || received>MAX_AMOUNT) throw new Skip("Trade size outside precision");
    // Attribute impact in units of the starting asset at trade time.
    drag+=other(asset)===root ? spread : asset==="USDC" ? spread*price/SCALE : spread*SCALE/price;
    return received-spread;
  }
  function close(amount:bigint,asset:SymbolCode) {
    if (!amount) return;
    final+=asset===root ? amount : convert(amount,asset,closing!);
  }
  function branch(node:FlowNode,amount:bigint,asset:SymbolCode) {
    if (!node.children.length) {close(amount,asset);return;}
    const children=node.children.map(id=>drawing.nodes[id]);
    const group=split(amount,children.map(child=>child.step!));
    if (group.short) throw new Skip("Over budget at entry");
    close(group.residual,asset);
    children.forEach((child,i)=>{
      const step=child.step!,input=group.shares[i]!;
      if (!input && !(step.kind==="reserve" && step.size==="rest")) throw new Skip("Below asset precision");
      const priorCost=cost,priorFinal=final;
      let output=input;
      switch (step.kind) {
        case "lend": {
          const t=rates.get(asset)!;
          if (t.gaps[index+hours]!==t.gaps[index]) throw new Skip("Missing Blend hour");
          if (!withdrawals.has(asset)) {
            partial+=t.partial[index+hours]-t.partial[index];
            high+=t.high[index+hours]-t.high[index];
          }
          if (partial && options.complete) throw new Skip("Partial Blend hour");
          if (high && options.excludeHigh) throw new Skip("Supply APY above 100%");
          cost+=marks(fees.supply!,opening!)+marks(fees.withdraw!,closing!);
          output=accrue(input,t.log[index+hours]-t.log[index]);
          withdrawals.set(asset,(withdrawals.get(asset)??0n)+output);
          close(output,asset);
          break;
        }
        case "swap":
          output=convert(input,asset,opening!);
          branch(child,output,other(asset));
          break;
        case "reserve":close(input,asset);break;
        case "dca": {
          const {count,each,final:last}=tranches(input,step.term);
          let total=0n;
          for (let j=0;j<Number(count);j++) {
            const price=prices.get(start+Math.floor(j*hours/Number(count))*HOUR);
            if (!price) throw new Skip("Missing purchase hour");
            total+=convert(j===Number(count)-1 ? last : each,asset,price);
          }
          output=total;
          close(output,other(asset));
          break;
        }
        default:throw new MarketError("Unsupported historical step.");
      }
      if (trace) {
        const fee=cost-priorCost;
        trace[child.id]={input,output,cost:fee,settled:final-priorFinal-fee};
      }
    });
  }
  branch(drawing.nodes[0],capital,root);
  if (trace) trace[0]={input:capital,output:capital,cost,settled:final-cost};
  // Diagnose exit capacity without dropping difficult exits from the denominator.
  let exit:Outcome["exit"];
  for (const [asset,requested] of withdrawals) {
    const free=rates.get(asset)!.available[index+hours];
    if (free===null) exit="unknown";
    else if (Number(requested)/1e7>free) {exit="thin";break;}
    else exit??="covered";
  }
  const openUsd=marksUsd?.[index],closeUsd=marksUsd?.[index+hours];
  const usd=openUsd && closeUsd ? {opening:openUsd,closing:closeUsd,
    net:((final-cost)*closeUsd-capital*openUsd)/SCALE} : undefined;
  return {start,end,net:final-capital-cost,cost,drag,final:final-cost,price:opening,close:closing,partial,high,exit,usd};
}

export function replay(input:Plan,data:HistoryData,fees:Fees,options:Options):Replay {
  return prepareReplay(input,data,fees,options).result;
}

export function prepareReplay(input:Plan,data:HistoryData,fees:Fees,options:Options) {
  const plan=checkPlan(input);
  const assets=replayAssets(plan);
  requireData(data.pool===POOL && data.issuer===ISSUER && (!fees.blend || fees.blend.pool===POOL),
    "Wrong market or issuer. No replay was run.");
  const drawing=compile(plan);
  const length=(data.end-data.start)/HOUR;
  requireData(Number.isInteger(length) && length>=24 && length<=2160 && data.start%HOUR===0,
    "Invalid historical range.");
  requireData(Number.isInteger(options.hold) && options.hold>=1 && options.hold*24<=length,
    "Choose a holding period within the selected date range.");
  requireData(Number.isInteger(options.impact) && options.impact>=0 && options.impact<=500,"Use 0 to 500 basis points.");
  requireData(!plan.steps.some(s=>s.kind==="dca" && Number(s.term)>options.hold*24),
    "Recurring buys need at least one hour per purchase.");
  const times=new Map(data.rates.map(group=>[group.asset,timeline(group,data)]));
  requireData(data.rates.length===assets.length && assets.every(asset=>times.has(asset)),
    "The market history does not match the diagram.");
  let marksUsd=times.get(plan.asset as SymbolCode)?.usd;
  if (data.usdReference) {
    requireData(data.usdReference.asset===plan.asset && !marksUsd,"Invalid USD reference asset.");
    marksUsd=Array<bigint|null>(length+1).fill(null);
    let prior=data.start-HOUR;
    for (const [time,price] of data.usdReference.prices) {
      requireData(time>prior && time%HOUR===0 && time<=data.end,"Inconsistent USD marks.");
      prior=time;
      marksUsd[(time-data.start)/HOUR]=units(price);
    }
  }
  const charges=estimates(fees);
  requireData(!assets.length || (charges.supply!==null && charges.withdraw!==null),"Missing Blend fee observations.");
  const prices=new Map(data.prices.map(([hour,price])=>[hour,units(price)]));
  requireData(prices.size===data.prices.length && data.prices.every(([t])=>t>=data.start && t<=data.end && t%HOUR===0),
    "Duplicate or out-of-range price.");
  const expected=length-options.hold*24+1;
  const simulate=(index:number,trace?:StepTrace[])=>run(drawing,data,options,prices,times,charges,index,
    plan.asset as SymbolCode,marksUsd,trace);
  const rows:Outcome[]=[],excluded:Record<string,number>={};
  let wins=0,flat=0,sum=0n,partial=0,high=0,worst=0n,best=0n,distinct=0,independentWins=0,lastEnd=0;
  for (let i=0;i<expected;i++) {
    try {
      const row=simulate(i);
      if (!rows.length || row.net<worst) worst=row.net;
      if (!rows.length || row.net>best) best=row.net;
      sum+=row.net;
      if (row.net>0n) wins++;
      if (row.net===0n) flat++;
      if (row.partial) partial++;
      if (row.high) high++;
      if (lastEnd<=row.start) {distinct++;lastEnd=row.end;if (row.net>0n) independentWins++;}
      rows.push(row);
    } catch (error) {
      if (!(error instanceof Skip)) throw error;
      excluded[error.message]=(excluded[error.message]??0)+1;
    }
  }
  requireData(rows.length>0,"No complete window. "+Object.keys(excluded).join(", ")+". Try a shorter hold or a longer history.");
  const dollars=rows.flatMap(r=>r.usd ? [r.usd.net] : []);
  const result:Replay={expected,rows,wins,flat,partial,high,worst,best,distinct,independentWins,excluded,
    thin:rows.filter(r=>r.exit==="thin").length,unknown:rows.filter(r=>r.exit==="unknown").length,
    usdCount:dollars.length,usdWins:dollars.filter(n=>n>0n).length,usdMedian:dollars.length ? median(dollars) : undefined,
    median:median(rows.map(r=>r.net)),mean:sum/BigInt(rows.length),
    medianCost:median(rows.map(r=>r.cost)),medianDrag:median(rows.map(r=>r.drag))};
  // Only materialize a branch breakdown for the selected eligible hour. A
  // filtered array index is not a time offset when the data has gaps.
  function inspect(index:number):WindowTrace {
    const row=rows[index];
    requireData(Number.isInteger(index) && row,"Choose an available historical window.");
    const steps:StepTrace[]=[];
    const checked=simulate((row.start-data.start)/HOUR,steps);
    const total=drawing.nodes[0].children.reduce((sum,id)=>sum+steps[id].settled-steps[id].input,0n);
    requireData(checked.end===row.end && checked.cost===row.cost && checked.final===row.final && total===row.net,
      "Branch amounts do not match this window.");
    return {row,steps};
  }
  return {result,inspect};
}

export function percent(count:number,total:number) {
  const value=100*count/total;
  return value>99.9 && count<total ? ">99.9%" : value>0 && value<0.1 ? "<0.1%" : Number(value.toFixed(1))+"%";
}

export function exportReplay(results:Replay,asset:string) {
  const header="entry_utc,exit_utc,entry_usdc_per_xlm,exit_usdc_per_xlm,net_"+asset+",terminal_"+asset+
    ",network_estimate_"+asset+",impact_estimate_"+asset+",partial_rate_hours,high_rate_hours,exit_liquidity_proxy"+
    ",entry_usd_per_"+asset+",exit_usd_per_"+asset+",estimated_net_usd";
  return [header,...results.rows.map(row=>[
    new Date(row.start).toISOString(),new Date(row.end).toISOString(),decimal(row.price),decimal(row.close),
    decimal(row.net),decimal(row.final),decimal(row.cost),decimal(row.drag),row.partial,row.high,
    row.exit??"",row.usd ? decimal(row.usd.opening) : "",row.usd ? decimal(row.usd.closing) : "",row.usd ? decimal(row.usd.net) : "",
  ].join(","))].join("\n");
}
