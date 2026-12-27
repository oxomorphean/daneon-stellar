import type { DeskTerms, Node } from "../sim/desk";
import type { Receipt } from "../sim/execute";
import { guard } from "./errors";
import type { SubmitStage } from "./testnet";

/** One transaction of a strategy, frozen. `planned` holds what its steps do if every conversion gives its minimum. */
export type RunReview=Readonly<{address:string;/** Only opens the wallet to USDC. No step runs yet. */setup:boolean;planned:Receipt[];feeXlm:string;expiresAt:number}>;
export type RunKey={id:string;sign:string;title:string};
export type RunPreview={receipts:Receipt[];groups:string[][];setup:boolean;
  problem?:{id:string;code:"funds"|"liquidity"|"ltv"|"trustline"|"route"|"network";available?:string;coin?:"XLM"|"USDC"}};
export interface RunService {
  terms(signal:AbortSignal):Promise<DeskTerms>;
  preview(ask:{nodes:Node[]},signal:AbortSignal):Promise<RunPreview>;
  /** An earlier submission whose result is unknown. It blocks every new signature. */
  pending():Promise<string|undefined>;
  prepare(ask:{nodes:Node[];done:Receipt[];single:boolean;run?:RunKey},signal:AbortSignal):Promise<RunReview>;
  /** The receipts of the steps it covered. */
  submit(ready:RunReview,signal:AbortSignal,onStage:(stage:SubmitStage,hash?:string)=>void):Promise<Receipt[]>;
  /** Undefined while still unknown. Empty when the submission belonged to something else. */
  check(hash:string,signal:AbortSignal):Promise<Receipt[]|undefined>;
}
/** Testnet has one USDC and XLM. Every other token stays on the demo wallet. */
export const missingOnTestnet=(nodes:Node[])=>[...new Set(nodes.flatMap(n=>[n.coin,...(n.pair ? [n.pair] : [])]))].filter(c=>c!=="XLM" && c!=="USDC");

const service=()=>guard(async()=>(await import("./runs")).browser,"unavailable");
export const testnetRuns:RunService={
  terms:async signal=>(await service()).terms(signal),
  preview:async(ask,signal)=>(await service()).preview(ask,signal),
  pending:async()=>(await service()).pending(),
  prepare:async(ask,signal)=>(await service()).prepare(ask,signal),
  submit:async(ready,signal,stage)=>(await service()).submit(ready,signal,stage),
  check:async(hash,signal)=>(await service()).check(hash,signal),
};
