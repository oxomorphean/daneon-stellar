import { decimal, SCALE, units } from "../payments/amount";
import type { ExitAsset, ExitQuotes } from "../market/types";

export type Order={asset:ExitAsset;amount:number;limit:number};
export const startOrder:Order={asset:"AQUA",amount:1000,limit:1};
export const LARGEST=1_000_000;
export const valid=(o:Order)=>o.amount>=1 && o.amount<=LARGEST && Number.isFinite(o.amount) && o.limit>=.05 && o.limit<=50;

/** The order itself, two smaller sizes and up to three larger ones, as exact amounts. */
export function ladder(amount:number) {
  const sizes=[.1,.5,1,5,10,50].map(k=>Number((amount*k).toFixed(2))).filter((n,i)=>i===2 || n>=1 && n<=LARGEST);
  return [...new Set(sizes)].map(n=>decimal(units(n.toFixed(2))));
}

export type Trip={
  spent:number;
  bought?:number;returned?:number;
  /** USDC missing after selling everything back, and its share of the order in percent. */
  lost?:number;cost?:number;
  /** How far the token has to rise before selling returns the whole order. */
  breakEven?:number;
  buyPath?:string[];sellPath?:string[];
};
const plain=(value:bigint)=>Number(value)/Number(SCALE);

export function trips(quotes:ExitQuotes):Trip[] {
  return quotes.rows.map(({spent,buy,sell})=>{
    const paid=units(spent), trip:Trip={spent:plain(paid)};
    if (!buy) return trip;
    trip.bought=plain(units(buy.received));
    trip.buyPath=["USDC",...buy.via,quotes.asset];
    if (!sell) return trip;
    const back=units(sell.received);
    trip.returned=plain(back);
    trip.lost=plain(paid-back);
    trip.cost=Number((paid-back)*100_000_000n/paid)/1_000_000;
    trip.breakEven=(Number(paid)/Number(back)-1)*100;
    trip.sellPath=[quotes.asset,...sell.via,"USDC"];
    return trip;
  });
}

export const fits=(trip:Trip,limit:number)=>trip.cost!==undefined && trip.cost<=limit;
/** The largest size that was actually quoted within the limit. Sizes in between are not guessed. */
export function largest(all:Trip[],limit:number) {
  return all.filter(t=>fits(t,limit)).reduce<Trip|undefined>((best,t)=>!best || t.spent>best.spent ? t : best,undefined);
}

// Round trips recorded from Horizon on 26 December 2026, as percent of 100, 500, 1,000, 5,000, 10,000 and 50,000 USDC.
export const SAMPLE_DATE="2026-12-26";
const at=[100,500,1000,5000,10000,50000];
const recorded:Record<ExitAsset,{price:number;via:string[];cost:number[]}>={
  XLM:{price:.1154,via:[],cost:[.161,.182,.191,.198,.404,.874]},
  EURC:{price:1.068,via:[],cost:[.077,.093,.101,.17,.293,1.189]},
  AQUA:{price:.0001908,via:["XLM"],cost:[.92,1.177,1.211,1.501,2.177,4.918]},
  SHX:{price:.00276,via:["XLM"],cost:[.313,.988,1.212,4.94,8.903,31.3]},
  yBTC:{price:49_000,via:["BTC","XLM"],cost:[1.365,3.625,5.748,20.739,33.555,70.583]},
};
/** Between two recorded sizes the cost follows a straight line on a logarithmic scale. */
export function sampleQuotes(asset:ExitAsset,sizes:string[]):ExitQuotes {
  const {price,via,cost}=recorded[asset], now=Date.now();
  return {at:now,asset,rows:sizes.map(spent=>{
    const size=Number(spent);
    let i=0;
    while (i<at.length-2 && size>at[i+1]) i++;
    const along=Math.log(size/at[i])/Math.log(at[i+1]/at[i]);
    const pct=Math.min(99,Math.max(cost[0]/2,cost[i]+(cost[i+1]-cost[i])*along));
    const keep=1-pct/100, exact=(n:number)=>decimal(units(n.toFixed(7)));
    return {spent,buy:{received:exact(size/price*Math.sqrt(keep)),via,at:now},sell:{received:exact(size*keep),via:[...via].reverse(),at:now}};
  })};
}
