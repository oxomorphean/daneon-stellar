import { asksAboutExit, hear as hearExit } from "../exit/sentence";
import { startOrder } from "../exit/exit";
import { startLoan } from "../sim/loan";
import { asksAboutLoan, hear as hearLoan } from "../sim/sentence";
import { parseOffline } from "../strategy/offline";
import { checkBlock, type Block } from "./blocks";

/** The three questions the browser can answer without a model. */
export function composeLocally(text:string,vi:boolean):Block|undefined {
  if (asksAboutExit(text)) {
    const heard=hearExit(text,startOrder);
    if ("order" in heard) return checkBlock({id:"exit",type:"exit",title:(vi ? "Thoát " : "Exit ")+heard.order.asset,wide:true,...heard.order});
  }
  if (asksAboutLoan(text)) {
    const heard=hearLoan(text,startLoan);
    if ("loan" in heard && heard.loan.debt===undefined && heard.loan.target===undefined) {
      const {xlm,ltv,use,loops,days,shock}=heard.loan;
      return checkBlock({id:"loan",type:"loan",title:vi ? "Vay thế chấp XLM" : "XLM-backed loan",wide:true,xlm,ltv,use,loops,days,shock});
    }
  }
  try {
    const {capital,asset,steps}=parseOffline(text);
    return checkBlock({id:"plan",type:"plan",title:(vi ? "Chia " : "Split ")+capital+" "+asset,wide:true,capital,asset,steps});
  } catch { return; }
}
