import { checkMarketName, fold } from "../strategy/evidence";
import { checkPlan, guardPrompt, PlanError, type Plan } from "../strategy/schema";
import type { RangeDays } from "./types";

export const exampleText="With 1000 USDC, lend 60% on Blend, swap 25% to XLM and keep the rest. Backtest 60 days with 7-day holds.";
export const examplePlan=checkPlan({capital:"1000",asset:"USDC",steps:[
  {kind:"lend",parent:0,size:"60%",target:"Blend",rate:"",term:""},
  {kind:"swap",parent:0,size:"25%",target:"XLM",rate:"",term:""},
  {kind:"reserve",parent:0,size:"rest",target:"",rate:"",term:""},
],widgets:["interest","exchange","allocation"]});

export type Intent={text:string;kind:"live"|"backtest"|"scenario"|"auto";days?:RangeDays;hold?:number;inspect?:boolean};

const trigger=/\b(back[ -]?test|historical replay|replay|kiem (?:thu|tra) (?:lai )?lich su|kiem dinh lich su|thu lai lich su)\b/;
const live=/^(?:(?:get|use|refresh|show|fetch|update|lay|xem|cap nhat|dung|su dung|tu lay|tu dong lay)\s+)?(?:(?:market data|real data|live data|live rates|live prices|market rates|fees?|network fees?|transaction fees?|rates|du lieu (?:that|thuc|thi truong)|lai suat|ty gia|ti gia|phi(?: giao dich)?)(?: thuc te| hien tai| moi nhat| truc tiep| that)?(?:\s*(?:,|and|va)\s*)?)+[.!?]*$/;

function cleanTail(t:string) {
  return t.replace(/(?:\s+(?:and|then|with|using|và|rồi|sau đó|với|dùng|để|và chạy|chạy))?[,\s.;:!?]*$/iu,"").trim();
}

function liveOnly(key:string) {
  return live.test(key.replace(/\s+(?:tu|tren|from|on)\s+(?:stellar|blend)(?: (?:and|va) (?:blend|stellar))?[.!?]*$/,""));
}

function marketQuestion(key:string):Intent|undefined {
  const topic=key.replace(/[?.!]+$/,"").trim()
    .replace(/^(?:(?:what is|what are|what's|show me|how much is|how much are|the|current|latest|cho toi xem|cho minh xem|xem)\s+)+/,"")
    .replace(/(?:\s+(?:after fees|sau (?:khi tru )?phi|now|today|hien tai|bay gio|hom nay|la bao nhieu|bao nhieu|the nao))+$/,"");
  if (/^(?:win rate|profitable windows|ty le thang|ti le thang|ty le co lai)$/.test(topic))
    return {text:"",kind:"backtest",inspect:true};
  if (/^(?:(?:blend|stellar|usdc|xlm|network|transaction|supply|borrow|giao dich)\s+)*(?:rates?|apr|fees?|lai suat(?: gui| vay)?|phi(?: giao dich| mang)?|ty gia|ti gia|gia xlm|xlm price|exchange rate)(?:\s+(?:usdc|xlm|xlm\/usdc|usdc\/xlm|on blend|blend|stellar|tren blend|tren stellar|cua blend|in usdc))*$/.test(topic))
    return {text:"",kind:"live",inspect:true};
}

// Remove only recognized market directives. Free-form leftovers are never interpreted
// as permission to backtest the current graph for a different strategy.
export function marketIntent(raw:string):Intent {
  let text=guardPrompt(raw);
  let key=fold(text);
  checkMarketName(text);
  const question=marketQuestion(key);
  if (question) return question;
  const intent:Intent={text,kind:"auto"};
  const action=trigger.exec(key);
  if (action) {
    intent.kind="backtest";
    let suffix=key.slice(action.index+action[0].length);
    const before=key.slice(0,action.index);
    const prefix=/^(?:(?:please|hay|chay|thu|run|a|giup toi|cho toi|lam|cho minh)\s+)*$/.test(before);
    const range=suffix.match(/^\s*(?:(?:for|over|the|last|past|trong|vong|khoang|du lieu|lich su|tren|tu|voi)\s+)*(\d+)\s*[- ]?\s*(?:days?|ngay)\b(?:\s+(?:gan day|qua|truoc|lich su))?/);
    if (range) {
      if (!["30","60","90"].includes(range[1])) throw new PlanError("Choose 30, 60 or 90 days of history. You can set the holding period separately.");
      intent.days=Number(range[1]) as RangeDays;
      suffix=suffix.slice(range[0].length);
    }
    const hold=suffix.match(/^[\s.,;:!-]*(?:(?:with|a|and|hold(?:ing)?(?: for)?|moi ky|ky han|giu(?: trong)?|nam giu|thoi gian giu|voi|moi lenh|trong|moi lan|va)\s+)+(\d+)\s*[- ]?\s*(?:days?|ngay)\b(?:\s+(?:holds?|holding period|moi ky|moi lenh))?/);
    if (hold) {
      intent.hold=Number(hold[1]);
      if (!intent.hold || intent.hold>(intent.days??90)) throw new PlanError("Use a holding period between one day and the selected history.");
      suffix=suffix.slice(hold[0].length);
    }
    if (/^[\s.,;:!?]*(?:(?:this(?: strategy| diagram| plan)?|(?:on )?(?:the )?current (?:strategy|diagram|plan)|(?:tren )?(?:so do|chien luoc) (?:nay|hien tai)|sau phi|sau khi tru phi|after fees|including fees|voi du lieu that|giup toi|giup minh|nhe|di)[\s.,;:!?]*)*$/.test(suffix)) {
      text=prefix ? "" : cleanTail(text.slice(0,action.index));
    } else if (prefix && /\d[\d.]*\s*(?:xlm|usdc)\b/.test(suffix)) {
      text=text.slice(text.length-suffix.length).replace(/^[\s.,:;-]*(?:(?:with|for|cho|với|chiến lược)\s+)?/iu,"");
    } else throw new PlanError("Describe the complete strategy first, then add “Backtest 60 days with 7-day holds”.");
    key=fold(text);
  }
  if (liveOnly(key)) return {...intent,text:"",kind:action ? "backtest" : "live"};
  // Accept a standalone directive on either side of a full strategy.
  for (const hit of key.matchAll(/(?:[.;!?]\s+|,?\s+(?:roi|sau do|then|and then|de)\s+)/g)) {
    if (!liveOnly(key.slice(0,hit.index))) continue;
    text=text.slice(hit.index+hit[0].length).trim();
    key=fold(text);
    if (!action) intent.kind="live";
    break;
  }
  const separator=/(?:[,.;!?]\s+|\s+(?:and|va)\s+)(?=(?:get|use|refresh|fetch|show|real|live|market|lay|dung|su dung|tu lay|tu dong lay|cap nhat|du lieu|xem)\b)/g;
  for (const hit of key.matchAll(separator)) {
    if (!liveOnly(key.slice(hit.index+hit[0].length))) continue;
    text=text.slice(0,hit.index).trim();
    if (!action) intent.kind="live";
    break;
  }
  if (!action && /\b(scenario only|manual rates|gia dinh|mo phong thoi)\b/.test(key)) {
    intent.kind="scenario";
    text=text.replace(/(?:(?:use|dùng)\s+)?(?:scenario only|manual rates|giả định|mô phỏng thôi)[.!]?$/iu,"").trim();
  }
  if (!text && intent.kind==="auto") throw new PlanError("Describe a strategy or name a step.");
  return {...intent,text};
}

export function marketTerms(plan:Plan,intent:Intent) {
  const terms=[...new Set(plan.steps.filter(s=>s.kind==="lend" && s.term).map(s=>Number(s.term)))];
  const hold=intent.hold??(terms.length===1 ? terms[0] : 7);
  const days=intent.days??(hold>=60 ? 90 : 60);
  return {days,hold};
}

export function autoMarket(plan:Plan) {
  return plan.steps.some(s=>!s.rate && (s.kind==="swap" || s.kind==="dca" ||
    (s.target==="Blend" && (s.kind==="lend" || s.kind==="borrow"))));
}
