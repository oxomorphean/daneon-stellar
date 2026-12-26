import { z } from "zod";
import { decimal, units } from "../../payments/amount";
import { EXIT_ISSUERS, exitSchema, HOUR, ISSUER, liveSchema, other, positive, requireData, type ExitAsset, type ExitQuotes, type Leg, type Live, type PriceRow, type QuoteInput, type SymbolCode } from "../types";
import { getPool } from "./blend";
import { batches, cached, HORIZON, request, sourced } from "./transport";

const paths=z.object({_embedded:z.object({records:z.array(z.object({
  source_asset_type:z.string(),source_asset_code:z.string().optional(),source_asset_issuer:z.string().optional(),
  destination_asset_type:z.string(),destination_asset_code:z.string().optional(),destination_asset_issuer:z.string().optional(),
  source_amount:positive,destination_amount:positive,path:z.array(z.unknown()).max(5),
})).max(200)})});

type Traded=SymbolCode|ExitAsset;
const issuerOf=(asset:Traded)=>asset==="USDC" ? ISSUER : EXIT_ISSUERS[asset];
function matches(asset:Traded,type:string,code?:string,issuer?:string) {
  return asset==="XLM" ? type==="native" && !code && !issuer :
    type==="credit_alphanum4" && code===asset && issuer===issuerOf(asset);
}

function bestPath(from:Traded,to:Traded,amount:string,raw:unknown) {
  const rows=paths.parse(raw)._embedded.records;
  if (!rows.length) return null;
  for (const row of rows) {
    requireData(matches(from,row.source_asset_type,row.source_asset_code,row.source_asset_issuer) &&
      matches(to,row.destination_asset_type,row.destination_asset_code,row.destination_asset_issuer) &&
      units(row.source_amount)===units(amount),"Unexpected path, asset issuer or source amount.");
  }
  return rows.reduce((a,b)=>units(a.destination_amount)>=units(b.destination_amount) ? a : b);
}

export function bestQuote(input:QuoteInput,raw:unknown) {
  const best=bestPath(input.from,other(input.from),input.amount,raw);
  requireData(best,"No Stellar path for this amount.");
  return {received:decimal(units(best.destination_amount)),at:Date.now(),hops:best.path.length};
}

const quoteCache=cached<ReturnType<typeof bestQuote>>(20_000,20_000,48);
function quote(input:QuoteInput) {
  return quoteCache(input.from+":"+input.amount,signal=>sourced("Stellar paths",async()=>{
    return bestQuote(input,await readPaths(input.from,other(input.from),input.amount,signal));
  }));
}

function readPaths(from:Traded,to:Traded,amount:string,signal:AbortSignal) {
  const source=issuerOf(from), target=issuerOf(to);
  const params=new URLSearchParams({
    source_asset_type:source ? "credit_alphanum4" : "native",source_amount:amount,
    destination_assets:target ? to+":"+target : "native",
  });
  if (source) { params.set("source_asset_code",from); params.set("source_asset_issuer",source); }
  return request(HORIZON+"/paths/strict-send?"+params,undefined,signal);
}

const hop=z.object({asset_type:z.string(),asset_code:z.string().optional()});
export function legIn(from:Traded,to:Traded,amount:string,raw:unknown):Leg|null {
  const best=bestPath(from,to,amount,raw);
  return best && {received:decimal(units(best.destination_amount)),at:Date.now(),
    via:best.path.map(p=>{const {asset_type,asset_code}=hop.parse(p);return asset_type==="native" ? "XLM" : asset_code??"";})};
}
const legCache=cached<Leg|null>(20_000,20_000,96);
const readLeg=(from:Traded,to:Traded,amount:string)=>legCache([from,to,amount].join(":"),signal=>
  sourced("Stellar paths",async()=>legIn(from,to,amount,await readPaths(from,to,amount,signal))));

/** The sell leg spends the exact amount the buy leg returned, never a rounded one. */
export async function getExit(asset:ExitAsset,sizes:string[]):Promise<ExitQuotes> {
  const rows=await batches(sizes,3,async spent=>{
    const buy=await readLeg("USDC",asset,spent);
    return {spent,buy,sell:buy && await readLeg(asset,"USDC",buy.received)};
  });
  return exitSchema.parse({at:Date.now(),asset,rows});
}

export async function getLive(blend:boolean,requests:QuoteInput[]):Promise<Live> {
  const [pool,quotes]=await Promise.all([blend ? getPool() : null,batches(requests,3,async input=>({...input,...await quote(input)}))]);
  return liveSchema.parse({at:Date.now(),pool,quotes});
}

const candles=z.object({_embedded:z.object({records:z.array(z.object({
  timestamp:z.string().regex(/^\d{13}$/),avg:positive,base_volume:positive,counter_volume:positive,
  trade_count:z.string().regex(/^[1-9]\d*$/),
})).max(200)})});

export function pricesIn(raw:unknown,from:number,to:number):PriceRow[] {
  let previous=from-HOUR;
  return candles.parse(raw)._embedded.records.map(candle=>{
    const start=Number(candle.timestamp);
    requireData(start>=from && start<to && start%HOUR===0 && start>previous,"Inconsistent trade timestamps.");
    previous=start;
    // A bar can be used only once the full hour has ended.
    return [start+HOUR,candle.avg];
  });
}

const candleCache=cached<PriceRow[]>(6*HOUR,20_000,50);
export function getPrices(from:number,to:number) {
  return candleCache(from+"-"+to,signal=>sourced("Stellar XLM/USDC",async()=>{
    const params=new URLSearchParams({
      base_asset_type:"native",counter_asset_type:"credit_alphanum4",counter_asset_code:"USDC",
      counter_asset_issuer:ISSUER,resolution:String(HOUR),order:"asc",limit:"200",
      start_time:String(from),end_time:String(to),
    });
    return pricesIn(await request(HORIZON+"/trade_aggregations?"+params,undefined,signal),from,to);
  }));
}
