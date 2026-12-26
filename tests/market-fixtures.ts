import { HOUR, ISSUER, POOL, type Fees, type HistoryData, type Live, type SymbolCode } from "@/lib/market/types";
import { checkPlan, type Step } from "@/lib/strategy/schema";

export const hour=Date.UTC(2026,11,20,10);
// A user can still plan a larger budget than the demo wallet.
export const customProposal = "I have 1400 USDC. Suggest a split between lending on Blend, swapping to XLM and a liquid reserve.";
export const blendRow={supply:"4",borrow:"8",utilization:.625,last:hour,bRate:"1000000000000"};
export const liveData:Live={
  at:hour,pool:{id:POOL,at:hour,ledger:200,status:0,USDC:blendRow,XLM:{...blendRow,supply:"0.1"}},
  quotes:[{id:2,from:"USDC",amount:"250",received:"1100.0000001",at:hour,hops:0}],
};
export function testFees(blend:boolean,at=hour):Fees {
  const row=(key:string,fee:number)=>({asset:"USDC" as const,hash:key.repeat(64),at,ledger:198,fee,via:"pool" as const});
  return {ledger:200,at,base:100,classic:100,blend:blend ? {pool:POOL,
    supply:[row("1",150),row("2",120),row("3",320)],withdraw:[row("4",350)]} : null};
}
export function series(hours=48,assets:SymbolCode[]=[],start=hour,price="0.25",yieldRate=0):HistoryData {
  return {issuer:ISSUER,pool:POOL,start,end:start+hours*HOUR,
    prices:Array.from({length:hours+1},(_,i)=>[start+i*HOUR,price]),
    rates:assets.map(asset=>({asset,priorUsd:"1",rows:Array.from({length:hours},(_,i)=>[start+i*HOUR,yieldRate,false,5000,"1"])}))};
}
export function step(kind:Step["kind"],target="",size="100%",parent=0,rate="",term=""):Step {
  return {kind,target,size,parent,rate,term};
}
export const plan=(...steps:Step[])=>checkPlan({capital:"1000",asset:"USDC",steps,widgets:[]});
export const swap=step("swap","XLM");
export const lend=step("lend","Blend");
