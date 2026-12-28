import type { Block } from "@/lib/canvas/blocks";
import { TOKENS } from "@/lib/trade/tokens";
import type { Translate } from "@/lib/language";

/** Sentences that would change what is on the board, so the person sees that words are how it changes. Two at most. */
export function followUps(blocks:Block[],asked:string[],t:Translate):string[] {
  const block=blocks.findLast(b=>b.type==="strategy" || b.type==="exit" || b.type==="loan"), has=(type:Block["type"])=>blocks.some(b=>b.type===type), out:string[]=[];
  if (block?.type==="exit") {
    const peers=(TOKENS[block.asset].group==="yield" ? ["USTRY","CETES","USDY"] : ["XLM","BTC","AQUA"]).filter(a=>a!==block.asset).slice(0,2);
    out.push(block.rest ? t("Nếu chỉ bán một phần mười?","What if I sell only a tenth?") : t("Phần không bán được thì sao?","What about the part that does not sell?"));
    if (!has("compare")) out.push(t("So phí thoát với ","Compare exit cost with ")+peers.join(t(" và "," and ")));
  }
  if (block?.type==="strategy") out.push(block.legs.some(l=>l.kind==="borrow") ? t("Làm an toàn hơn","Make it safer") : t("Thêm hedge short XLM","Add an XLM short as a hedge"),block.shock>-20 ? t("Nếu thị trường giảm 30%?","What if the market falls 30%?") : t("Nếu thị trường tăng 20%?","What if the market rises 20%?"));
  if (block?.type==="loan") out.push(t("Làm an toàn hơn","Make it safer"),...(block.show.includes("rescue") ? [] : [t("Chỉ lối thoát khoản vay này","Show the ways out of this loan")]));
  return out.filter(words=>!asked.includes(words));
}
