import { useEffect, useMemo, useState } from "react";
import { bind, checkedExit, checkedFees, checkedHistory, checkedLive, marketRequests, quoteBranches, type MarketMode } from "@/lib/market/bind";
import { prepareReplay, replayAssets } from "@/lib/market/replay";
import { HOUR, known, MarketError, MAX_AGE, type Fees, type HistoryData, type Live, type MarketRequest } from "@/lib/market/types";
import { PlanError, type Plan } from "@/lib/strategy/schema";
import { compile, type QuotedValue } from "@/lib/strategy/compiler";
import { pinDemoPlan, type StrategyRunRecord } from "@/lib/demo/ledger";

type Result<T>={key:string;data?:T;error?:string};
type Read=MarketRequest|{kind:"branches";plan:Plan;booked:Array<[number,QuotedValue]>};
function message(e:unknown) {
  return e instanceof MarketError || e instanceof PlanError ? e.message : "No verified response. Refresh to try again.";
}

async function fetchData(query:MarketRequest,signal:AbortSignal) {
  const res=await fetch("/api/market",{
    method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(query),cache:"no-store",
    signal:AbortSignal.any([signal,AbortSignal.timeout(query.kind==="history" ? 65_000 : 45_000)]),
  });
  const raw=await res.json();
  if (!res.ok) throw new MarketError(typeof raw?.message==="string" ? raw.message.slice(0,220) : "The market source did not respond.");
  switch(query.kind) {
    case "live":return checkedLive(query,raw);
    case "exit":return checkedExit(query,raw);
    case "fees":return checkedFees(query.blend,raw);
    case "history":return checkedHistory(query.days,query.assets,raw,Date.now(),query.usdReference);
  }
}

export function useRead<T>(query:Read|null,version:number) {
  const key=query ? JSON.stringify([version,query],(_,value)=>typeof value==="bigint" ? String(value) : value) : "";
  const [result,setResult]=useState<Result<T>>();
  useEffect(()=>{
    if (!key) return;
    const [,payload]=JSON.parse(key) as [number,Read];
    const controller=new AbortController();
    // Sliders move through many amounts. Wait for the last one before asking for an exact quote.
    const timer=setTimeout(()=>{
      const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(68_000)]);
      const response=payload.kind==="branches" ?
        quoteBranches(payload.plan,q=>fetchData(q,signal) as Promise<Live>,
          new Map(payload.booked.map(([id,q])=>[id,{...q,amount:BigInt(q.amount),received:BigInt(q.received)}]))) :
        fetchData(payload,signal);
      response.then(data=>{
        if (!controller.signal.aborted) setResult({key,data:data as T});
      }).catch(e=>{ if (!controller.signal.aborted) setResult({key,error:message(e)}); });
    },["live","branches","exit"].includes(payload.kind) ? 280 : 60);
    return ()=>{clearTimeout(timer);controller.abort();};
  },[key]);
  const active=key && result?.key===key ? result : undefined;
  return {data:active?.data,error:active?.error,loading:Boolean(key && !active)};
}

export function useMarket(plan:Plan,mode:MarketMode|undefined,refresh:number,showMarket:boolean,run?:StrategyRunRecord) {
  // Completed steps keep their exact fills. Only pending branches are repriced.
  // A requested historical replay below always uses the original plan.
  const pinned=useMemo(()=>run ? pinDemoPlan(plan,run.steps) : undefined,[plan,run]);
  const priced=pinned?.plan??plan;
  const requests=useMemo(()=>marketRequests(priced,compile(priced,pinned?.quotes)),[priced,pinned]);
  const nested=priced.steps.some(s=>s.parent && !s.rate && (s.kind==="swap" || s.kind==="dca"));
  const pool=useRead<Live>(mode && (requests.blend || showMarket) ? {kind:"live",blend:true,quotes:[]} : null,refresh);
  // A one-XLM reference is informational. It must never fund an actual branch.
  const reference=useRead<Live>(mode && showMarket ?
    {kind:"live",blend:false,quotes:[{id:1,amount:"1",from:"XLM"}]} : null,refresh);
  const quotes=useRead<Live>(mode && requests.quotes.length ?
    nested ? {kind:"branches",plan:priced,booked:Array.from(pinned?.quotes??[])} :
      {kind:"live",blend:false,quotes:requests.quotes} : null,refresh);
  const live=useMemo(()=>pool.data || quotes.data ? {
    pool:pool.data?.pool??null, quotes:quotes.data?.quotes??[],
    at:Math.min(pool.data?.at??Infinity,quotes.data?.at??Infinity),
  } : undefined,[pool.data,quotes.data]);
  const fees=useRead<Fees>(mode ? {kind:"fees",blend:requests.blend} : null,refresh);
  const market=useMemo(()=>{
    if (!mode?.history) return {};
    try { return {assets:replayAssets(plan)}; }
    catch (e) { return {error:message(e)}; }
  },[plan,mode?.history]);
  const history=useRead<HistoryData>(mode?.history && market.assets ?
    {kind:"history",assets:market.assets,days:mode.days,
      usdReference:known(plan.asset) && !market.assets.includes(plan.asset) ? plan.asset : undefined} : null,refresh);
  const hold=mode?.history ? mode.hold : undefined;
  const bound=useMemo(()=>{
    try {
      const result=bind(priced,live,hold,pinned?.quotes);
      pinned?.sources.forEach((source,id)=>result.source.set(id,source));
      return result;
    } catch(e) {return {...bind(priced,undefined,undefined,pinned?.quotes),warnings:[message(e)]};}
  },[priced,live,hold,pinned]);
  const calculation=useMemo(()=>{
    if (!mode?.history || !history.data || !fees.data || market.error) return {};
    try { return {replay:prepareReplay(plan,history.data,fees.data,mode)}; }
    catch (e) { return {error:message(e)}; }
  },[mode,plan,fees.data,history.data,market.error]);
  const asOf=Math.min(...[live?.pool?.at,fees.data?.at,reference.data?.quotes[0]?.at,...(live?.quotes.map(q=>q.at)??[])]
    .filter((t):t is number=>t!==undefined));
  const [now,setNow]=useState(0);
  const enabled=!!mode;
  useEffect(()=>{
    if (!enabled) return;
    const update=()=>setNow(Date.now());
    const timer=setInterval(update,15_000);
    window.addEventListener("focus",update);
    return ()=>{clearInterval(timer);window.removeEventListener("focus",update);};
  },[enabled]);
  const stale=now-asOf>MAX_AGE || (history.data && now-history.data.end>=2*HOUR);
  return {
    ...bound,mode,live,fees:fees.data,history:history.data,reference:reference.data?.quotes[0],
    stale:!!stale,asOf:Number.isFinite(asOf) ? asOf : undefined,
    readingRates:pool.loading||quotes.loading, loading:pool.loading||quotes.loading||fees.loading||reference.loading, running:fees.loading||history.loading,
    result:calculation.replay?.result, inspect:calculation.replay?.inspect,
    replayError:market.error??calculation.error??history.error??fees.error,
    errors:mode ? [...new Set([...requests.warnings,...bound.warnings,pool.error,quotes.error,fees.error,reference.error]
      .filter((s):s is string=>!!s))] : [],
  };
}
export type MarketState=ReturnType<typeof useMarket>;
