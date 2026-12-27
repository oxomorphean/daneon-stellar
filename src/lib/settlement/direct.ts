import type { Asset } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { amount, horizon } from "./ledger";

const level=z.object({price_r:z.object({n:z.coerce.bigint().positive(),d:z.coerce.bigint().positive()}),amount:z.string()});
const book=z.object({asks:z.array(level).max(200)});
const pools=z.object({_embedded:z.object({records:z.array(z.object({fee_bp:z.literal(30),
  reserves:z.array(z.object({asset:z.string(),amount:z.string()})).length(2)})).max(10)})});

/** What the offers alone pay for `input`, or nothing when they cannot take all of it. An offer’s size is in the asset sold. */
export function fill(asks:z.infer<typeof level>[],input:bigint) {
  let left=input, out=0n;
  for (const {price_r:{n,d},amount:size} of asks) {
    const has=amount(size), cost=(has*n+d-1n)/d;
    if (cost>=left) return out+left*d/n;
    left-=cost;out+=has;
  }
}
/** Constant product after the 0.30% fee, rounded down like the network does. */
export function trade(input:bigint,x:bigint,y:bigint) {
  return x>0n && y>0n ? y*input*9970n/(x*10_000n+input*9970n) : 0n;
}

const side=(name:string,asset:Asset):Record<string,string>=>asset.isNative() ? {[name+"_asset_type"]:"native"} :
  {[name+"_asset_type"]:asset.getAssetType(),[name+"_asset_code"]:asset.code,[name+"_asset_issuer"]:asset.issuer!};
const label=(asset:Asset)=>asset.isNative() ? "native" : asset.toString();

/**
 * The pair’s own market. Horizon lists only the few best routes, so detours through stray
 * offers can push the direct one off its list. Stellar fills one hop from the book or from the pool, whichever pays more.
 */
export async function direct(from:Asset,to:Asset,input:bigint,signal:AbortSignal):Promise<bigint> {
  const [offers,pool]=await Promise.all([
    horizon("/order_book?"+new URLSearchParams({...side("selling",to),...side("buying",from),limit:"200"}),signal),
    horizon("/liquidity_pools?"+new URLSearchParams({reserves:[from,to].map(label).join(",")}),signal)]);
  const held=pools.parse(pool)._embedded.records.map(r=>{
    const of=(asset:Asset)=>amount(r.reserves.find(x=>x.asset===label(asset))?.amount??"0");
    return trade(input,of(from),of(to));
  });
  return [fill(book.parse(offers).asks,input)??0n,...held].reduce((a,b)=>a>b ? a : b);
}
