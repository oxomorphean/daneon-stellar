import { z } from "zod";
import { decimal, units } from "../payments/amount";
import { HOUR, requireData } from "../market/types";
import { getReserves } from "../market/server/blend";
import { batches, cached, HORIZON, request, sourced } from "../market/server/transport";
import { listed, TOKENS, type Token } from "./tokens";
import { answers, type Board, type BoardRow, type Book, type Candle, type Candles, type Earn, type Facts, type Frame, type Quoted, type Series, type Span, type TradeRequest, type Trades } from "./types";

const DAY=24*HOUR, MINUTE=60_000;
type Quote="USDC"|"XLM";
function side(prefix:string,token:Token):Record<string,string> {
  const {issuer}=TOKENS[token];
  return issuer ? {[prefix+"_asset_type"]:token.length>4 ? "credit_alphanum12" : "credit_alphanum4",[prefix+"_asset_code"]:token,[prefix+"_asset_issuer"]:issuer} : {[prefix+"_asset_type"]:"native"};
}
const get=(path:string,query:Record<string,string>,signal:AbortSignal)=>request(HORIZON+path+"?"+new URLSearchParams(query),undefined,signal);

const num=z.string().regex(/^\d{1,19}(\.\d{1,7})?$/).transform(Number);
const bars=z.object({_embedded:z.object({records:z.array(z.object({timestamp:z.string().regex(/^\d{13}$/).transform(Number),trade_count:z.string().regex(/^\d{1,12}$/).transform(Number),
  base_volume:num,counter_volume:num,open:num,high:num,low:num,close:num})).max(200)})});
export type Bar={at:number;trades:number;base:number;counter:number;open:number;high:number;low:number;close:number};
async function readBars(asset:Token,quote:Quote,step:number,from:number,to:number,signal:AbortSignal):Promise<Bar[]> {
  const raw=await get("/trade_aggregations",{...side("base",asset),...side("counter",quote),resolution:String(step),start_time:String(from),end_time:String(to),order:"asc",limit:"200"},signal);
  return bars.parse(raw)._embedded.records.filter(r=>r.base_volume>0 && r.counter_volume>0 && r.low>0)
    .map(r=>({at:r.timestamp,trades:r.trade_count,base:r.base_volume,counter:r.counter_volume,open:r.open,high:r.high,low:r.low,close:r.close}));
}

type Mark={at:number;price:number;last:number;volume:number;trades:number};
/** Joins both markets of a token into one USDC price per period, weighted by what traded. */
export function join(usdc:Bar[],xlm:Bar[],xlmPrice:Bar[]):Mark[] {
  const rates=xlmPrice.map(b=>[b.at,b.counter/b.base] as const);
  const xlmAt=(at:number)=>rates.findLast(r=>r[0]<=at)?.[1]??rates[0]?.[1];
  const all=new Map<number,{base:number;value:number;trades:number;close:number;most:number}>();
  for (const [list,own] of [[usdc,true],[xlm,false]] as const) for (const b of list) {
    const rate=own ? 1 : xlmAt(b.at);
    if (!rate) continue;
    const old=all.get(b.at)??{base:0,value:0,trades:0,close:0,most:0}, value=b.counter*rate, leads=value>old.most;
    all.set(b.at,{base:old.base+b.base,value:old.value+value,trades:old.trades+b.trades,close:leads ? b.close*rate : old.close,most:leads ? value : old.most});
  }
  return [...all].sort((a,b)=>a[0]-b[0]).map(([at,v])=>{
    // The close is the freshest price, but one stray fill can set it. Then the period average is the honest figure.
    const price=v.value/v.base;
    return {at,price,last:Math.abs(v.close/price-1)<.03 ? v.close : price,volume:v.value,trades:v.trades};
  });
}
/** `spot` is the live quote. Without one the last trade stands in. */
export function summarize(code:Token,marks:Mark[],now:number,spot?:number):BoardRow {
  const last=marks.at(-1), price=spot??last?.last??null, day=marks.filter(m=>m.at>=now-DAY), before=marks.findLast(m=>m.at<=now-DAY), first=marks[0];
  const change=(from?:Mark)=>price && from && from!==last ? (price/from.price-1)*100 : null;
  const step=Math.max(1,Math.ceil(marks.length/42));
  return {code:code as BoardRow["code"],price,day:change(before),week:first && first.at<=now-6*DAY ? change(first) : null,
    volume:last ? day.reduce((s,m)=>s+m.volume,0) : null,trades:day.reduce((s,m)=>s+m.trades,0),spark:marks.filter((_,i)=>(marks.length-1-i)%step===0).map(m=>m.price)};
}

const PROBE=20;
const quoteList=z.object({_embedded:z.object({records:z.array(z.object({source_asset_type:z.string(),source_asset_code:z.string().optional(),source_asset_issuer:z.string().optional(),source_amount:num,
  destination_asset_type:z.string(),destination_asset_code:z.string().optional(),destination_asset_issuer:z.string().optional(),destination_amount:num})).max(400)})});
type Asked=z.infer<typeof quoteList>["_embedded"]["records"];
/** Best price each way for a small trade, then the middle. A wide gap means no fair middle, so the last trade is used. */
export function middle(buys:Asked,sells:Asked) {
  const best=new Map<Token,{ask?:number;bid?:number}>();
  const own=(code:string|undefined,issuer:string|undefined)=>{const c=code??"XLM";return listed.find(t=>t===c && TOKENS[t].issuer===(issuer??null));};
  for (const r of buys) { const c=own(r.destination_asset_code,r.destination_asset_issuer);if (!c || !r.destination_amount) continue;const p=r.source_amount/r.destination_amount, v=best.get(c)??{};best.set(c,{...v,ask:Math.min(v.ask??Infinity,p)}); }
  for (const r of sells) { const c=own(r.source_asset_code,r.source_asset_issuer);if (!c || !r.source_amount) continue;const p=r.destination_amount/r.source_amount, v=best.get(c)??{};best.set(c,{...v,bid:Math.max(v.bid??0,p)}); }
  return new Map([...best].flatMap(([c,{ask,bid}])=>ask && bid && Math.abs(ask/bid-1)<.08 ? [[c,(ask+bid)/2] as const] : []));
}
async function readSpots(signal:AbortSignal) {
  const name=(t:Token)=>TOKENS[t].issuer ? t+":"+TOKENS[t].issuer : "native", half=Math.ceil(listed.length/2), usdc="USDC:"+TOKENS.USDC.issuer;
  const parts=await Promise.all([listed.slice(0,half),listed.slice(half)].flatMap(group=>{const list=group.map(name).join();return [
    get("/paths/strict-send",{...side("source","USDC"),source_amount:String(PROBE),destination_assets:list},signal),
    get("/paths/strict-receive",{source_assets:list,destination_asset_type:"credit_alphanum4",destination_asset_code:"USDC",destination_asset_issuer:usdc.slice(5),destination_amount:String(PROBE)},signal)];}));
  const [a,b,c,d]=parts.map(p=>quoteList.parse(p)._embedded.records);
  return middle([...a,...c],[...b,...d]);
}

// The public server allows about 100 history reads in five minutes. This one takes 37, so it is read every 20 minutes.
// Four reads price all tokens at once, so the price itself stays fresh.
const histories=cached<Mark[]>(20*MINUTE,30_000,40), kept=new Map<Token,{at:number;marks:Mark[]}>();
async function history(code:Token):Promise<Mark[]> {
  try {
    const marks=await histories(code,async signal=>{
      const to=Math.floor(Date.now()/HOUR)*HOUR+HOUR, from=to-7*DAY-HOUR, xlm=await xlmHours(from,to);
      return code==="XLM" ? join(xlm,[],xlm) : join(...await Promise.all([readBars(code,"USDC",HOUR,from,to,signal),readBars(code,"XLM",HOUR,from,to,signal)]),xlm);
    });
    if (kept.get(code)?.marks!==marks) kept.set(code,{at:Date.now(),marks});
    return marks;
  } catch { const old=kept.get(code);return old && Date.now()-old.at<2*HOUR ? old.marks : []; }
}
const xlmCache=cached<Bar[]>(19*MINUTE,25_000,1);
const xlmHours=(from:number,to:number)=>xlmCache("xlm",signal=>readBars("XLM","USDC",HOUR,from,to,signal));
const boards=cached<Board>(110_000,45_000,1);
let held:Board|undefined;
/** When a refresh is refused, the last board is served with its own time for up to half an hour. */
export async function getBoard() {
  try { return held=await readBoard(); }
  catch(e) { if (held && Date.now()-held.at<28*MINUTE) return held;throw e; }
}
const readBoard=()=>boards("board",signal=>sourced("Stellar",async()=>{
  const now=Date.now(), [spots,marks]=await Promise.all([readSpots(signal).catch(()=>new Map<Token,number>()),batches(listed,6,history)]);
  const rows=listed.map((code,i)=>summarize(code,marks[i],now,spots.get(code)));
  // Without live quotes this would be old trades under a new time.
  requireData(spots.size>listed.length/2 || !held && rows.filter(r=>r.price).length>listed.length/2,"The public Stellar server has reached its limit. Prices return within five minutes.");
  return answers.board.parse({at:now,rows});
}));

const steps:Record<Frame,number>={"15m":15*MINUTE,"1h":HOUR,"4h":HOUR,"1d":DAY};
/** Four one-hour bars make one four-hour candle, aligned to UTC. */
export function gather(list:Bar[],span:number):Candle[] {
  const out:Candle[]=[];
  for (const b of list) {
    const at=Math.floor(b.at/span)*span, last=out.at(-1);
    if (last?.[0]===at) { last[2]=Math.max(last[2],b.high);last[3]=Math.min(last[3],b.low);last[4]=b.close;last[5]+=b.counter; }
    else out.push([at,b.open,b.high,b.low,b.close,b.counter]);
  }
  return out;
}
const candleCache=cached<Candles>(55_000,25_000,80);
export const getCandles=(asset:Token,quote:Quote,frame:Frame)=>candleCache([asset,quote,frame].join(),signal=>sourced("Stellar",async()=>{
  const step=steps[frame], now=Date.now(), to=Math.floor(now/step)*step+step, count=frame==="1d" ? 180 : 190;
  const windows=frame==="4h" ? [[to-2*count*step,to-count*step],[to-count*step,to]] : [[to-count*step,to]];
  const parts=await Promise.all(windows.map(([a,b])=>readBars(asset,quote,step,a,b,signal)));
  return answers.candles.parse({at:now,rows:gather(parts.flat(),frame==="4h" ? 4*HOUR : step).slice(-140)});
}));

const ladder=z.array(z.object({price:num,amount:num})).max(200);
const bookShape=z.object({bids:ladder,asks:ladder});
const tradeShape=z.object({_embedded:z.object({records:z.array(z.object({id:z.string().max(60),ledger_close_time:z.string(),trade_type:z.string(),base_amount:num,base_is_seller:z.boolean(),
  price:z.object({n:z.coerce.number().positive(),d:z.coerce.number().positive()})})).max(200)})});
/** Horizon gives bid sizes in the quote asset, so they are turned into the base token here. */
export function levels(raw:unknown) {
  const {bids,asks}=bookShape.parse(raw), clean=(l:{price:number;amount:number}[])=>l.filter(v=>v.price>0 && v.amount>0);
  const merge=(l:[number,number][])=>[...l.reduce((m,[p,a])=>m.set(p,(m.get(p)??0)+a),new Map<number,number>())].slice(0,20);
  return {bids:merge(clean(bids).map(v=>[v.price,v.amount/v.price])),asks:merge(clean(asks).map(v=>[v.price,v.amount]))};
}
const bookCache=cached<Book>(18_000,20_000,60), tapeCache=cached<Trades>(18_000,20_000,60);
export const getBook=(asset:Token,quote:Quote)=>bookCache(asset+quote,signal=>sourced("Stellar",async()=>
  answers.book.parse({at:Date.now(),...levels(await get("/order_book",{...side("selling",asset),...side("buying",quote),limit:"40"},signal))})));
/** The "seller" in a Horizon trade is the resting offer, so a base seller means the taker bought. */
export const getTrades=(asset:Token,quote:Quote)=>tapeCache(asset+quote,signal=>sourced("Stellar",async()=>{
  const raw=await get("/trades",{...side("base",asset),...side("counter",quote),order:"desc",limit:"30"},signal);
  return answers.trades.parse({at:Date.now(),rows:tradeShape.parse(raw)._embedded.records.filter(t=>t.base_amount>0).map(t=>
    ({id:t.id,at:Date.parse(t.ledger_close_time),price:t.price.n/t.price.d,amount:t.base_amount,buy:t.base_is_seller,pool:t.trade_type==="liquidity_pool"}))});
}));

const paths=z.object({_embedded:z.object({records:z.array(z.object({source_asset_type:z.string(),source_asset_code:z.string().optional(),source_asset_issuer:z.string().optional(),source_amount:z.string(),
  destination_asset_type:z.string(),destination_asset_code:z.string().optional(),destination_asset_issuer:z.string().optional(),destination_amount:z.string(),
  path:z.array(z.object({asset_type:z.string(),asset_code:z.string().optional()})).max(6)})).max(200)})});
async function route(from:Token,to:Token,amount:bigint,signal:AbortSignal) {
  const target=TOKENS[to].issuer;
  const rows=paths.parse(await get("/paths/strict-send",{...side("source",from),source_amount:decimal(amount),destination_assets:target ? to+":"+target : "native"},signal))._embedded.records;
  requireData(rows.every(r=>(r.source_asset_issuer??null)===TOKENS[from].issuer && (r.source_asset_code??"XLM")===from &&
    (r.destination_asset_issuer??null)===target && (r.destination_asset_code??"XLM")===to && units(r.source_amount)===amount),"Unexpected path, asset issuer or source amount.");
  const live=rows.filter(r=>units(r.destination_amount,true)>0n);
  return live.length ? live.map(r=>({got:units(r.destination_amount),via:r.path.map(p=>p.asset_type==="native" ? "XLM" : p.asset_code??"?")})).reduce((a,b)=>b.got>a.got ? b : a) : null;
}
const quoteCache=cached<Quoted>(12_000,20_000,120);
export const getQuote=(from:Token,to:Token,amount:string)=>quoteCache([from,to,amount].join(),signal=>sourced("Stellar paths",async()=>{
  const size=units(amount), small=size/100n;
  const [full,part]=await Promise.all([route(from,to,size,signal),small>0n ? route(from,to,small,signal) : null]);
  const impact=full && part ? Math.min(100,Math.max(0,(1-Number(full.got)/Number(size)/(Number(part.got)/Number(small)))*100)) : null;
  return answers.quote.parse({at:Date.now(),received:full ? decimal(full.got) : null,via:full?.via??[],impact});
}));

const dailyCache=cached<Bar[]>(3*HOUR,25_000,60);
const daily=(asset:Token,quote:Quote)=>dailyCache(asset+quote,signal=>{const to=Math.floor(Date.now()/DAY)*DAY+DAY;return readBars(asset,quote,DAY,to-181*DAY,to,signal);});
export const getSeries=(assets:Token[],days:Span):Promise<Series>=>sourced("Stellar",async()=>{
  const xlm=await daily("XLM","USDC"), now=Date.now();
  const lines=await Promise.all(assets.map(async asset=>{
    const marks=asset==="XLM" ? join(xlm,[],xlm) : join(...await Promise.all([daily(asset,"USDC"),daily(asset,"XLM")]),xlm);
    return {asset,rows:marks.filter(m=>m.at>=now-(days+1)*DAY).map(m=>[m.at,m.price])};
  }));
  return answers.series.parse({at:now,lines});
});

const assetShape=z.object({_embedded:z.object({records:z.array(z.object({asset_code:z.string(),asset_issuer:z.string(),accounts:z.object({authorized:z.int().nonnegative()}),
  balances:z.object({authorized:num}),flags:z.object({auth_required:z.boolean(),auth_revocable:z.boolean(),auth_clawback_enabled:z.boolean()})})).max(1)})});
const factCache=cached<Facts>(1.5*HOUR,20_000,30);
export const getFacts=(asset:Token)=>factCache(asset,signal=>sourced("Stellar",async()=>{
  const {issuer}=TOKENS[asset], none={at:Date.now(),holders:null,supply:null,domain:null,freeze:false,clawback:false,approval:false};
  if (!issuer) return none;
  const [raw,owner]=await Promise.all([get("/assets",{asset_code:asset,asset_issuer:issuer},signal),request(HORIZON+"/accounts/"+issuer,undefined,signal)]);
  const row=assetShape.parse(raw)._embedded.records[0], home=z.object({home_domain:z.string().max(64).optional()}).parse(owner).home_domain;
  requireData(row?.asset_code===asset && row.asset_issuer===issuer,"Unexpected asset in the response.");
  return answers.facts.parse({...none,holders:row.accounts.authorized,supply:row.balances.authorized,domain:home || null,freeze:row.flags.auth_revocable,clawback:row.flags.auth_clawback_enabled,approval:row.flags.auth_required});
}));

export const getEarn=async():Promise<Earn>=>answers.earn.parse(await getReserves());

export function answer(input:TradeRequest) {
  switch(input.kind) {
    case "board":return getBoard();
    case "candles":return getCandles(input.asset,input.quote,input.frame);
    case "book":return getBook(input.asset,input.quote);
    case "trades":return getTrades(input.asset,input.quote);
    case "quote":return getQuote(input.from,input.to,input.amount);
    case "series":return getSeries(input.assets,input.days);
    case "facts":return getFacts(input.asset);
    case "earn":return getEarn();
  }
}
