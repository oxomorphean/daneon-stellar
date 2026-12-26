import { compile, money, type Drawing } from "./compiler";
import { amount, availablePanels, checkPlan, PlanError, type Plan, type Step, type topics, type QuestionContext } from "./schema";
import { decimal, units } from "../payments/amount";
import { fold } from "./evidence";

// A Vietnamese budget introduction can use dots to group thousands. Don't
// reinterpret a rate, a step, an English request or a fractional quantity.
export function openingBalance(raw:string) {
  return raw.normalize("NFC").replace(
    /^(\s*(?:(?:tôi|mình) có|có|với|vốn ban đầu(?: là)?)\s+)([1-9]\d{0,2}(?:\.000)+)(\s*(?:USDC|XLM)\b)/iu,
    (_,prefix:string,value:string,asset:string)=>prefix+value.replaceAll(".","")+asset);
}

export type Bilingual = {vi:string;en:string};

export function summarize(plan:Plan,adjusted=false):Bilingual {
  const {nodes}=compile(plan);
  const balance=money(nodes[0].output,plan.asset);
  const steps=plan.steps.length;
  return {
    vi:"Đã vẽ "+steps+" bước với "+balance+"."+(adjusted ? " Đã ẩn các mục không áp dụng." : ""),
    en:"Drew "+steps+(steps===1 ? " step" : " steps")+" with "+balance+"."+(adjusted ? " Unrelated views were hidden." : ""),
  };
}

export function describe(drawing:Drawing):Bilingual {
  const {nodes,issues}=drawing;
  const balance=money(nodes[0].output,nodes[0].asset);
  const lines=nodes.slice(1).map(node=>{
    const step=node.step!;
    const amount=node.input===undefined ? null : money(node.input,node.source);
    const changes=step.kind==="swap" || step.kind==="dca";
    const destination=changes && node.output!==undefined && !node.issue ? " → "+money(node.output,node.asset) : "";
    const target=step.kind==="lend" || step.kind==="borrow" ? step.target : "";
    const vi={lend:"Gửi",borrow:"Vay",reserve:"Dự phòng",swap:"Đổi sang "+step.target,pay:"Trả "+step.target,
      pool:"Cặp "+node.source+"/"+step.target,dca:"Mua "+step.target+" định kỳ"}[step.kind]+(target ? " trên "+target : "");
    const from=node.parent ? node.parent : null;
    return {
      vi:node.id+". "+vi+(from ? " từ bước "+from : "")+" · "+(amount??"chờ dữ liệu")+destination,
      en:node.id+". "+node.title+(from ? " from step "+from : "")+" · "+(amount??"pending")+destination,
    };
  });
  return {
    vi:["Vốn ban đầu "+balance,...lines.map(l=>l.vi),...(issues.length ? ["Kiểm tra lại nhánh nét đứt."] : [])].join("\n"),
    en:["Starting balance "+balance,...lines.map(l=>l.en),...(issues.length ? ["Check the dashed branch."] : [])].join("\n"),
  };
}

export function risks({plan,issues}:Drawing):Bilingual {
  const has=(...kinds:Step["kind"][])=>plan.steps.some(step=>kinds.includes(step.kind));
  const list:Bilingual[]=[];
  if (issues.length) list.push({vi:"Nhánh nét đứt còn thiếu dữ liệu hoặc vượt ngân sách.",en:"A dashed branch needs data or exceeds the budget."});
  if (has("lend")) list.push({vi:"Lãi suất gửi có thể thay đổi. Việc rút tiền phụ thuộc vào thanh khoản.",en:"Supply rates can change. Withdrawals depend on liquidity."});
  if (has("borrow")) list.push({vi:"Nếu giá tài sản bảo đảm giảm, khoản vay có thể bị thanh lý.",en:"A drop in collateral value can lead to liquidation."});
  if (has("dca","swap")) list.push({vi:"Tỷ giá có thể đổi trước khi khớp lệnh.",en:"The exchange rate can move before a trade settles."});
  if (has("pool")) list.push({vi:"Khi tương quan giá thay đổi, giá trị phần góp có thể thấp hơn giữ riêng hai tài sản.",en:"A pool position can lose value relative to holding both assets separately."});
  if (has("pay")) list.push({vi:"Chưa kiểm tra địa chỉ hoặc hạn mức nhận tiền.",en:"Recipient addresses and receiving limits have not been checked."});
  if (!list.length) list.push({vi:"Giữ dự phòng vẫn chịu rủi ro biến động giá tài sản.",en:"A reserve remains exposed to asset price changes."});
  return {vi:list.map(i=>i.vi).join(" "),en:list.map(i=>i.en).join(" ")};
}

export function localQuestion(text:string,drawing:Drawing) {
  const key=fold(text).replace(/[!?.]+$/,"").trim();
  if (/^(?:(?:hay|ban|please|giup toi|cho toi)\s+)*(?:giai thich|mo ta|tom tat|explain|summarize|describe|how does)(?: (?:giup toi|so do|nay|chien luoc|hien tai|dong tien|hoat dong|nhu the nao|this|the|my|diagram|flow|strategy|work|plan|it))*$/.test(key))
    return describe(drawing);
  if (/^(?:what are the risks?|risks?|is this risky|(?:so do nay |chien luoc nay )?(?:co )?(?:nhung )?rui ro(?: nao| gi| khong| la gi| the nao)?(?: khi dung (?:so do|chien luoc) nay)?)$/.test(key))
    return risks(drawing);
}

// Reallocate only top-level percentage branches. Keep exact amounts, named
// payees, nested flows and explicit rates out of inferred changes.
export function reserveChange(text:string,plan:Plan) {
  const key=fold(text).replace(/[.!?]+$/,"").trim();
  const match=key.match(/^(?:giu(?: lai)?|de lai|keep|hold|reserve|set (?:the )?reserve to|(?:doi |tang |giam )?(?:du phong|du tru)(?: len| xuong| thanh)?) (\d+(?:\.\d+)?)%(?: (?:lam |de |in |as |as a )?(?:du phong|du tru|reserve|liquid))?((?:,? (?:phan con lai )?chia (?:deu )?(?:phan con lai )?(?:thanh |cho )?(?:hai|2) (?:nhanh|chien luoc))|(?:,? (?:and )?split the rest (?:into|between) (?:two|2) (?:branches|strategies)))?$/);
  if (!match) return;
  const target=units(amount(match[1]));
  const total=units("100");
  if (target>=total) throw new PlanError("Choose a reserve smaller than 100%.");
  const investments=plan.steps.filter(step=>step.kind!=="reserve");
  const invalid="Choose a flat percentage split with a reserve before adjusting it.";
  if (!plan.steps.some(s=>s.kind==="reserve") || !investments.length ||
      plan.steps.some(s=>s.parent!==0 || s.kind==="pay" || s.kind==="borrow") ||
      investments.some(s=>!s.size.endsWith("%"))) throw new PlanError(invalid);
  const two=!!match[2];
  const addSwap=two && investments.length===1 && plan.asset==="USDC" && investments[0].kind==="lend" && investments[0].target==="Blend";
  if (two && !addSwap && investments.length!==2) throw new PlanError(invalid);
  const steps=[...plan.steps];
  if (addSwap) steps.splice(steps.findIndex(s=>s.kind==="reserve"),0,{kind:"swap",target:"XLM",parent:0,size:"1%",term:"",rate:""});
  const pool=total-target;
  const weight=(s:Step)=>two ? 1n : units(s.size.slice(0,-1));
  const sum=steps.reduce((n,s)=>s.kind==="reserve" ? n : n+weight(s),0n);
  let used=0n;
  let remaining=steps.length-1;
  const updated=steps.map(s=>{
    if (s.kind==="reserve") return {...s,size:"rest"};
    const share=--remaining ? pool*weight(s)/sum : pool-used;
    if (share<=0n) throw new PlanError(invalid);
    used+=share;
    return {...s,size:decimal(share)+"%"};
  });
  const next=checkPlan({...plan,steps:updated,widgets:[...new Set([...plan.widgets,...availablePanels(updated)])]});
  const kept=decimal(target)+"%";
  const reply:Bilingual=two ? {
    vi:"Giữ dự phòng "+kept+". "+(addSwap ? "Mình minh họa hai nhánh gửi Blend và đổi sang XLM, mỗi nhánh nhận một nửa phần còn lại." :
      "Hai nhánh chia đều phần còn lại."),
    en:"Reserved "+kept+". "+(addSwap ? "This example splits the rest equally between Blend and an XLM swap." :
      "The two branches split the rest equally."),
  } : {vi:"Đã giữ "+kept+" dự phòng và điều chỉnh các nhánh theo tỷ lệ cũ.",
    en:"Reserved "+kept+" and scaled the other branches proportionally."};
  return {plan:next,reply,illustrative:addSwap};
}

type Topic=(typeof topics)[number];
const help:Bilingual={
  vi:"Nêu số vốn và điều bạn muốn làm, như “Có 1000 USDC, gửi 60% vào Blend và giữ phần còn lại.” Sau đó chọn thẻ hoặc yêu cầu đổi một tỷ lệ.",
  en:"Give a budget and goal, such as “With 1000 USDC, lend 60% on Blend and keep the rest.” Then select a card or ask to change a percentage.",
};
const explanations: Record<Step["kind"],Bilingual>={
  reserve:{vi:"Khoản dự phòng để bạn có tiền sẵn khi cần, không phải rút từ nhánh khác. Nếu chọn phần còn lại, số này tự đổi theo các thanh tỷ lệ.",
    en:"A reserve keeps funds available without requiring a withdrawal from another branch. A remainder adjusts as you move the other sliders."},
  lend:{vi:"Đây là tiền gửi để nhận lãi. APR là lãi suất theo năm. Chọn mục Tiền lãi và nhập số ngày để xem ước tính trước phí.",
    en:"This deposit earns interest. APR is an annual rate. Choose Interest and enter a duration for a gross estimate."},
  borrow:{vi:"Khoản vay dựa trên tiền gửi ở bước trước. Sơ đồ chưa kiểm tra hạn mức vay hoặc ngưỡng thanh lý.",
    en:"The loan uses the preceding deposit as collateral. Borrowing limits and liquidation thresholds have not been checked."},
  swap:{vi:"Nhánh này đổi một tài sản sang tài sản khác. Nhãn Stellar cho biết báo giá theo số tiền đổi. Tỷ giá nhập tay chỉ là giả định.",
    en:"This branch converts one asset to another. A Stellar label means the quote is sized to the input. A manually entered rate is an assumption."},
  pay:{vi:"Khoản chi lấy tiền từ bước được nối vào thẻ. Tên dùng để minh họa và chưa có lệnh chuyển tiền.",
    en:"This payment draws from the connected step. Names are illustrative and no transfer has been made."},
  pool:{vi:"Mô phỏng chia đôi vốn theo giá trị giữa hai tài sản. Bạn có thể thay đổi giá tương đối trong mục Rủi ro thanh khoản.",
    en:"The model splits value evenly between two assets. Use Pool risk to change their relative price."},
  dca:{vi:"Vốn được chia theo số lần mua. Mỗi lần dùng cùng một tỷ giá giả định và phần dư do làm tròn vào lần cuối.",
    en:"The budget is divided across purchases at one assumed rate. The final purchase absorbs rounding."},
};

export function questionShape(plan:Plan,selected:number|null):QuestionContext {
  return {steps:plan.steps.map(s=>s.kind),selected};
}

export function needsInspection(raw:string) {
  const key=fold(raw);
  if (/\d/.test(key) || /^(?:what if|neu|how much|what is the interest|why (?:is .+ )?blocked|tai sao (?:bi chan|thieu)|vi sao (?:bi chan|thieu))\b/.test(key)) return false;
  if (/\b(?:con (?:lai |du )?bao nhieu|lai bao nhieu|so sanh|compare|how much is left|what would i earn|what is left)\b/.test(key)) return false;
  return /^(?:why|what|when|how|can you|could you|help me understand|explain|describe|tai sao|vi sao|giai thich|cho (?:toi|minh) hoi|toi chua hieu|minh chua hieu|y nghia|muc dich)\b/.test(key) ||
    /\b(?:de lam gi|co y nghia gi|dung de lam gi|la gi|ra sao|nhu the nao|the nao|co can thiet khong|hoat dong sao|la sao)\b/.test(key);
}

export function inspectReply(topic:Topic,drawing:Drawing,selected:number|null):Bilingual {
  if (topic==="flow") return describe(drawing);
  if (topic==="risk") return risks(drawing);
  if (topic==="fees") return {vi:"Mở Thị trường để xem phí mạng ước tính bằng XLM và mẫu giao dịch Blend. Số tiền trên thẻ chưa trừ phí.",
    en:"Open Market data for fee estimates in XLM and sample Blend transactions. Card amounts exclude fees."};
  if (topic==="help") return help;
  if (topic==="unavailable") return {
    vi:"Mình có thể giải thích các nhánh trong sơ đồ Stellar, số dư, phí và rủi ro. Hãy hỏi về một bước cụ thể.",
    en:"I can explain the current Stellar flow, balance, fees and risks. Ask about one of its steps.",
  };
  const nodes=drawing.nodes.filter(n=>n.step?.kind===topic);
  if (!nodes.length) return {vi:"Sơ đồ hiện tại không có bước đó. Hãy chọn một thẻ để hỏi về bước cụ thể.",
    en:"This diagram has no matching step. Select a card to ask about a specific step."};
  const node=nodes.find(n=>n.id===selected) ?? (nodes.length===1 ? nodes[0] : undefined);
  const explanation=explanations[topic];
  if (!node || node.input===undefined || node.issue) return explanation;
  const value=money(node.input,node.source);
  return {vi:"Bước "+node.id+" dùng "+value+". "+explanation.vi,en:"Step "+node.id+" uses "+value+". "+explanation.en};
}

export function cardQuestion(raw:string,drawing:Drawing,selected:number|null) {
  const key=fold(raw).replace(/[!?.]+$/,"").trim();
  if (/^(?:hello|hi|help|xin chao|chao ban|tro giup|ban lam duoc gi)$/.test(key)) return help;
  const card=key.match(/^(?:explain|describe|giai thich)(?: (?:buoc|step|nhanh|the) (\d+|nay)| this (?:step|branch|card))$/);
  if (!card) return;
  const id=card[1] && card[1]!=="nay" ? Number(card[1]) : selected;
  if (id===null || !drawing.nodes[id]) throw new PlanError("Choose an existing step.");
  return inspectReply(drawing.nodes[id].step?.kind??"flow",drawing,id);
}
