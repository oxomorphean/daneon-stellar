import { Address, Asset, Networks, scValToNative, xdr } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { decimal, SCALE } from "../../payments/amount";
import { fresh, ISSUER, POOL, poolState, requireData, SAC, type PoolState } from "../types";
import { cached, rpc, sourced } from "./transport";

const BACKSTOP = "CCS4AZ5ORM6VLLPJTJUFRNXWBMHOO3L5WHHRPL2ZMILE35ZDMQFHOQMJ";
const HASH = "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e";
const ledger = z.int().positive();
const meta = z.object({status:z.literal("healthy"),latestLedger:ledger,latestLedgerCloseTime:z.string().regex(/^\d{10}$/)});
const publicNetwork = z.object({passphrase:z.literal(Networks.PUBLIC)});
const entries = z.object({latestLedger:ledger,entries:z.array(z.object({
  key:z.string().max(500),xdr:z.string().max(24_000),lastModifiedLedgerSeq:ledger,
})).length(6)});
const fixed = z.int().min(0).max(0xffff_ffff);
const config = z.object({
  decimals:z.literal(7),enabled:z.literal(true),index:fixed,util:fixed.max(9_500_000),
  r_base:fixed,r_one:fixed,r_two:fixed,r_three:fixed,
});
// How much of a deposit counts as collateral, and what a debt is divided by.
const factors = z.object({c_factor:fixed.max(1e7),l_factor:fixed.min(1).max(1e7)});
const data = z.object({
  b_rate:z.bigint().positive(),d_rate:z.bigint().positive(),b_supply:z.bigint().positive(),d_supply:z.bigint().nonnegative(),
  ir_mod:z.bigint().positive(),last_time:z.bigint().positive(),
});

function key(value:xdr.ScVal) {
  return xdr.LedgerKey.contractData(new xdr.LedgerKeyContractData({
    contract:Address.fromString(POOL).toScAddress(),key:value,durability:xdr.ContractDataDurability.persistent,
  })).toXdr("base64");
}
const expected = [
  xdr.ScVal.scvLedgerKeyContractInstance(), xdr.ScVal.scvSymbol("ResList"),
  ...[SAC.USDC,SAC.XLM].flatMap(asset=>["ResConfig","ResData"].map(k=>
    xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(k),Address.fromString(asset).toScVal()]))),
].map(key);

const networkCache = cached<true>(3_600_000,15_000,1);
export async function health(signal:AbortSignal) {
  const [,state] = await Promise.all([
    networkCache("network",async s=>{
      publicNetwork.parse(await rpc("getNetwork",{},s));
      requireData(Asset.native().contractId(Networks.PUBLIC)===SAC.XLM &&
        new Asset("USDC",ISSUER).contractId(Networks.PUBLIC)===SAC.USDC,"Unexpected asset contract.");
      return true as const;
    }),
    rpc("getHealth",{},signal).then(v=>meta.parse(v)),
  ]);
  const at=Number(state.latestLedgerCloseTime)*1000;
  requireData(fresh(at,Date.now(),60_000),"Stellar RPC is behind the current ledger.");
  return {at,ledger:state.latestLedger};
}

// Fixed v2.1 uses 12 decimals for b/d token conversion and 7 for rates.
// Follow Blend's ReserveV2.setRates fixed-point rounding, including its 95% kink.
export function rates(rawConfig:unknown,rawData:unknown,take:number) {
  const c=config.parse(rawConfig), d=data.parse(rawData);
  const ceil=(n:bigint,den:bigint)=>(n+den-1n)/den;
  const scaled=(x:bigint,y:bigint)=>ceil(x*y,SCALE);
  const supplied=d.b_supply*d.b_rate/1_000_000_000_000n;
  const debt=ceil(d.d_supply*d.d_rate,1_000_000_000_000n);
  requireData(supplied>0n && Number.isSafeInteger(take) && take>=0 && take<=1e7,"Invalid reserve totals.");
  const use=debt>=supplied ? SCALE : ceil(debt*SCALE,supplied);
  const target=BigInt(c.util);
  const base=BigInt(c.r_base),one=BigInt(c.r_one),two=BigInt(c.r_two);
  let borrow:bigint;
  if (use<=target) {
    borrow=scaled(base+scaled(one,target ? ceil(use*SCALE,target) : 0n),d.ir_mod);
  } else if (use<=9_500_000n) {
    borrow=scaled(base+one+scaled(two,ceil((use-target)*SCALE,9_500_000n-target)),d.ir_mod);
  } else {
    borrow=scaled(base+one+two,d.ir_mod)+scaled(BigInt(c.r_three),ceil((use-9_500_000n)*SCALE,500_000n));
  }
  const supplierShare=(SCALE-BigInt(take))*use/SCALE;
  return {
    supply:decimal((borrow*supplierShare/SCALE)*100n),borrow:decimal(borrow*100n),
    utilization:Number(use)/1e7,last:Number(d.last_time)*1000,bRate:String(d.b_rate),
  };
}

export function decodePool(raw:unknown,head:{ledger:number;at:number}) {
  const response=entries.parse(raw);
  requireData(Math.abs(head.ledger-response.latestLedger)<=15,"The pool and network ledgers disagree.");
  const values=new Map<string,xdr.ScVal>();
  for (const row of response.entries) {
    const v=xdr.LedgerEntryData.fromXdr(row.xdr,"base64");
    requireData(v.type==="contractData" && row.lastModifiedLedgerSeq<=response.latestLedger &&
      v.value.durability.value===xdr.ContractDataDurability.persistent.value &&
      Address.fromScAddress(v.value.contract).toString()===POOL && key(v.value.key)===row.key &&
      expected.includes(row.key) && !values.has(row.key),"Mismatched contract data.");
    values.set(row.key,v.value.val);
  }
  const instance=values.get(expected[0])!;
  requireData(instance.type==="scvContractInstance" && instance.value.executable.type==="contractExecutableWasm" &&
    instance.value.executable.value.toString()===HASH,"Fixed v2.1 contract code changed.");
  const storage=new Map(instance.value.storage?.map(item=>[scValToNative(item.key),scValToNative(item.val)]));
  requireData(storage.get("Name")==="Fixed v2.1" && storage.get("Backstop")===BACKSTOP,"Unexpected pool identity.");
  const a=z.object({bstop_rate:fixed.max(1e7),status:fixed.max(3)}).parse(storage.get("Config"));
  const native=(i:number)=>scValToNative(values.get(expected[i])!);
  const list=z.array(z.string()).parse(native(1));
  function reserveAt(i:number,asset:string) {
    const settings=config.parse(native(i));
    requireData(list[settings.index]===asset,"Blend reserve and asset index disagree.");
    const observed=rates(settings,native(i+1),a.bstop_rate);
    requireData(fresh(observed.last,head.at,24*3_600_000),"Stale Blend reserve. Retry when the pool updates.");
    const risk=factors.parse(native(i));
    return {...observed,collateral:risk.c_factor/1e7,liability:risk.l_factor/1e7};
  }
  return poolState.parse({id:POOL,ledger:response.latestLedger,at:head.at,status:a.status,
    USDC:reserveAt(2,SAC.USDC),XLM:reserveAt(4,SAC.XLM)});
}

const stateCache=cached<PoolState>(35_000,21_000,1);
export const getPool=()=>stateCache(POOL,signal=>sourced("Blend Fixed v2.1",async()=>{
  const [head,raw]=await Promise.all([health(signal),rpc("getLedgerEntries",{keys:expected},signal)]);
  return decodePool(raw,head);
}));

const tokens=z.map(fixed,z.bigint().nonnegative()).or(z.record(z.string(),z.bigint().nonnegative()).transform(o=>new Map(Object.entries(o).map(([k,v])=>[Number(k),v]))));
const held=z.object({collateral:tokens,liabilities:tokens,supply:tokens});
const positionCache=cached<Awaited<ReturnType<typeof readPositions>>>(30_000,21_000,24);
/** What one account has supplied to and borrowed from the Fixed pool, in whole tokens. */
async function readPositions(address:string,signal:AbortSignal) {
  const own=key(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Positions"),Address.fromString(address).toScVal()]));
  const [head,raw]=await Promise.all([health(signal),rpc("getLedgerEntries",{keys:[...expected,own]},signal)]);
  const all=z.object({latestLedger:ledger,entries:z.array(z.object({key:z.string(),xdr:z.string().max(24_000)}).loose()).max(7)}).parse(raw);
  const pool=decodePool({...all,entries:all.entries.filter(e=>e.key!==own)},head), mine=all.entries.find(e=>e.key===own);
  if (!mine) return null;
  function value(at:string) {
    const entry=xdr.LedgerEntryData.fromXdr(all.entries.find(e=>e.key===at)!.xdr,"base64");
    requireData(entry.type==="contractData" && Address.fromScAddress(entry.value.contract).toString()===POOL && key(entry.value.key)===at,"Mismatched contract data.");
    return scValToNative(entry.value.val) as unknown;
  }
  const mineNow=held.parse(value(own)), list=z.array(z.string()).parse(value(expected[1])), covered=new Set<number>();
  const reserves=([["USDC",3],["XLM",5]] as const).map(([code,at])=>{
    const index=list.indexOf(SAC[code]), {b_rate,d_rate}=data.parse(value(expected[at]));
    covered.add(index);
    const whole=(n:bigint|undefined,rate:bigint)=>(n??0n)*rate/1_000_000_000_000n, backing=whole(mineNow.collateral.get(index),b_rate);
    return {code,supplied:decimal(backing+whole(mineNow.supply.get(index),b_rate)),backing:decimal(backing),debt:decimal(whole(mineNow.liabilities.get(index),d_rate)),
      collateral:pool[code].collateral!,liability:pool[code].liability!};
  }).filter(r=>Number(r.supplied)>0 || Number(r.debt)>0);
  const partial=[mineNow.collateral,mineNow.liabilities,mineNow.supply].some(m=>[...m].some(([i,n])=>n>0n && !covered.has(i)));
  return reserves.length || partial ? {reserves,partial} : null;
}
export const getPositions=(address:string)=>positionCache(address,signal=>sourced("Blend Fixed v2.1",()=>readPositions(address,signal)));

const EURC="GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2";
const reserveCache=cached<Awaited<ReturnType<typeof readReserves>>>(30_000,21_000,1);
/** Every reserve of the Fixed pool with its size in whole tokens. The pool itself is verified by decodePool. */
async function readReserves(signal:AbortSignal) {
  const euro=new Asset("EURC",EURC).contractId(Networks.PUBLIC);
  const extra=["ResConfig","ResData"].map(k=>key(xdr.ScVal.scvVec([xdr.ScVal.scvSymbol(k),Address.fromString(euro).toScVal()])));
  const [head,raw]=await Promise.all([health(signal),rpc("getLedgerEntries",{keys:[...expected,...extra]},signal)]);
  const all=z.object({latestLedger:ledger,entries:z.array(z.object({key:z.string(),xdr:z.string().max(24_000)}).loose()).length(8)}).parse(raw);
  const pool=decodePool({...all,entries:all.entries.filter(e=>!extra.includes(e.key))},head);
  function value(at:string) {
    const entry=xdr.LedgerEntryData.fromXdr(all.entries.find(e=>e.key===at)!.xdr,"base64");
    requireData(entry.type==="contractData" && Address.fromScAddress(entry.value.contract).toString()===POOL && key(entry.value.key)===at,"Mismatched contract data.");
    return entry.value.val;
  }
  const native=(at:string)=>scValToNative(value(at)) as unknown, instance=value(expected[0]);
  requireData(instance.type==="scvContractInstance","Mismatched contract data.");
  const take=z.object({bstop_rate:fixed.max(1e7)}).parse(new Map(instance.value.storage?.map(i=>[scValToNative(i.key),scValToNative(i.val)])).get("Config")).bstop_rate;
  requireData(z.array(z.string()).parse(native(expected[1]))[config.parse(native(extra[0])).index]===euro,"Blend reserve and asset index disagree.");
  const rows=([["USDC",expected[2],expected[3]],["XLM",expected[4],expected[5]],["EURC",...extra]] as [("USDC"|"XLM"|"EURC"),string,string][]).map(([asset,c,d])=>{
    const state=data.parse(native(d)), now=rates(native(c),native(d),take), whole=(n:bigint,r:bigint)=>Number(n*r/1_000_000_000_000n)/1e7;
    return {asset,supply:Number(now.supply),borrow:Number(now.borrow),used:Math.min(1,now.utilization),supplied:whole(state.b_supply,state.b_rate),borrowed:whole(state.d_supply,state.d_rate),collateral:factors.parse(native(c)).c_factor/1e7};
  });
  return {at:head.at,ledger:pool.ledger,rows};
}
export const getReserves=()=>reserveCache("reserves",signal=>sourced("Blend Fixed v2.1",()=>readReserves(signal)));
