import { decimal } from "../../payments/amount";
import { checkedFees, checkedLive, type LiveRequest } from "../bind";
import { estimates } from "../replay";
import { proposalInputs, requireData } from "../types";
import { getFees } from "./fees";
import { getLive } from "./horizon";
import { sourced } from "./transport";

// No user text, balance, addresses or unconstrained model-specified parameters enter a market API.
const reference:LiveRequest={kind:"live",blend:true,quotes:[{id:1,amount:"1",from:"XLM"}]};
export async function getProposalInputs() {
  return sourced("Market inputs for AI",async()=>{
    const [snapshot,charged]=await Promise.all([getLive(true,reference.quotes),getFees(true)]);
    const {pool,quotes}=checkedLive(reference,snapshot);
    const fees=estimates(checkedFees(true,charged));
    requireData(pool && fees.supply!==null && fees.withdraw!==null,"Missing rates or fee receipts.");
    return proposalInputs.parse({
      at:Math.min(pool.at,quotes[0].at,charged.at),ledger:pool.ledger,pool:pool.id,
      usdcSupplyAprPercent:pool.USDC.supply,xlmSupplyAprPercent:pool.XLM.supply,
      usdcPerOneXlm:quotes[0].received,classicFeeXlm:decimal(fees.classic),
      estimatedSupplyFeeXlm:decimal(fees.supply),estimatedWithdrawFeeXlm:decimal(fees.withdraw),
    });
  });
}
