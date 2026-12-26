import { money } from "../strategy/compiler";
import type { Bilingual } from "../strategy/conversation";
import { fold } from "../strategy/evidence";
import { balance, type DemoBook, type StrategyRunRecord } from "./ledger";

type Context={
  book?:DemoBook;
  run?:StrategyRunRecord;
  conflict?:StrategyRunRecord;
  trial?:DemoBook;
  total:number;
  blocked?:number;
};

// Only match whole questions. Amount-bearing edits, execution instructions and
// hypothetical requests never grant wallet access or authorize a run.
const progressQuestions=[
  /^(?:da )?chay (?:den|toi) (?:buoc nao|dau)(?: roi)?$/,
  /^(?:toi |minh |chung ta )?dang (?:o |chay )?buoc (?:nao|may)(?: roi)?$/,
  /^(?:da )?chay (?:may|bao nhieu) buoc(?: roi)?$/,
  /^(?:buoc tiep theo(?: la (?:gi|buoc nao))?|tien do(?: chay)?|trang thai batch)$/,
  /^(?:run status|batch status|what(?:'s| is) (?:the )?next(?: step)?|which step is next)$/,
  /^(?:what step (?:am i|are we) on|how many steps (?:have run|are done|are complete))$/,
];
const balanceQuestions=[
  /^(?:xem |cho (?:toi|minh) xem )?so du(?: (?:usdc|xlm))?(?: (?:trong |cua )?vi(?: demo)?)?(?: cua (?:toi|minh))?(?: (?:hien tai|kha dung))?(?: (?:la )?bao nhieu)?$/,
  /^(?:trong )?vi(?: demo)?(?: cua (?:toi|minh))?(?: hien tai)? (?:con |co )?(?:lai )?bao nhieu(?: tien| usdc| xlm)?$/,
  /^(?:(?:toi|minh) )?(?:co|con)(?: lai)? bao nhieu(?: tien| usdc| xlm)? trong vi(?: demo)?$/,
  /^(?:(?:toi|minh) )?(?:co|con)(?: lai)? bao nhieu (?:usdc|xlm)$/,
  /^(?:(?:what is|what's|show|show me) )?(?:my |the )?(?:demo )?(?:wallet )?(?:usdc |xlm |available )?balance$/,
  /^how much(?: usdc| xlm)? do i have(?: left)?(?: in my (?:demo )?wallet)?$/,
  /^how much(?: usdc| xlm)? is (?:left )?in (?:my |the )?(?:demo )?wallet$/,
  /^how much (?:usdc|xlm) is left$/,
];
function question(text:string) {
  const q=fold(text).trim().replace(/[.?!]+$/,"").replaceAll("’","'").trim();
  if (/^(?:(?:toi |minh )?con (?:lai |du )?bao nhieu(?: tien)?|how much is left|what(?:'s| is) left)$/.test(q))
    return "remaining";
  if (progressQuestions.some(pattern=>pattern.test(q))) return "progress";
  if (balanceQuestions.some(pattern=>pattern.test(q))) return "wallet";
}

function cash(book:DemoBook,asset?:string) {
  const assets=asset ? [asset] : ["USDC",...[...book.inventory.keys()]
    .filter(key=>key.startsWith("wallet/") && key!=="wallet/USDC").map(key=>key.slice(7))];
  return assets.map(symbol=>money(balance(book.inventory,symbol),symbol)).join(" · ");
}

export function demoQuestion(text:string,{book,run,conflict,trial,blocked,total}:Context):Bilingual|undefined {
  const kind=question(text);
  if (!kind) return;
  // On a fresh diagram the established “what is left?” shortcut explains
  // planned reserves. After a run it must not label future proceeds as cash.
  if (kind==="remaining" && book && !run && !trial && !conflict && blocked===undefined) return;
  if (!book) return {vi:"Không đọc được ví demo. Hãy kiểm tra danh mục.",en:"Demo wallet unavailable. Check your portfolio."};
  const done=run?.steps.length??0;
  if (kind==="progress") {
    if (conflict) {
      const count=conflict.steps.length+"/"+conflict.plan.steps.length;
      return {vi:"Sơ đồ này chưa chạy. Lượt khác đang dở ở "+count+" bước.",
        en:"This diagram has not run. Another run is paused at "+count+" steps."};
    }
    const count=done+"/"+total;
    const en="Completed "+count+" steps.";
    if (done===total) return {vi:"Đã hoàn tất "+count+" bước.",en};
    const vi="Đã chạy "+count+" bước. ";
    if (blocked===0) return {vi:vi+"Không thể tiếp tục. Kiểm tra thông báo dưới sơ đồ.",
      en:en+" Cannot continue. Check the message below the diagram."};
    if (blocked) return {vi:vi+"Bước "+blocked+" đang bị chặn.",en:en+" Step "+blocked+" is blocked."};
    return {vi:vi+"Tiếp theo là bước "+(done+1)+".",en:en+" Step "+(done+1)+" is next."};
  }
  const asset=text.match(/\b(?:USDC|XLM)\b/i)?.[0].toUpperCase();
  const value=cash(book,asset);
  const vi=(done ? "Sau bước "+done+"/"+total+", ví" : "Ví")+" demo có "+value+" khả dụng.";
  const en=(done ? "After step "+done+"/"+total+", the demo" : "The demo")+" wallet has "+value+" available.";
  if (!trial) return {vi,en};
  const projected=cash(trial,asset);
  return {vi:vi+"\nNếu chạy hết, dự kiến còn "+projected+".",en:en+"\nAfter all steps, the projected balance is "+projected+"."};
}
