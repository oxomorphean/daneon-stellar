import { exitAssets, type ExitAsset } from "../market/types";
import { amount, N, plain } from "../sim/sentence";
import { valid, type Order } from "./exit";

export type Trouble="unclear"|"asset"|"unit"|"range";
export type Heard={order:Order}|{trouble:Trouble};

const token=new RegExp("\\b("+exitAssets.join("|")+")\\b","i");
const others=/\b(btc|eth|sol|usdt|bnb|blnd|velo|yxlm|yusdc)\b/;
const wayOut=/\b(ban (lai|ra|het)|duong (thoat|ra)|thoat( ra)?|khu hoi|sell(ing)?( it| them)? back|round[ -]?trip|exit|get out)\b/;

/** Whether a sentence on the home screen asks what buying and selling back would cost. */
export function asksAboutExit(text:string) {
  const s=plain(text);
  return wayOut.test(s) && (token.test(s) || others.test(s));
}

/** Read what the sentence states and keep everything it does not mention. */
export function hear(text:string,current:Order):Heard {
  const s=plain(text), next={...current};
  let known=false;
  const named=s.match(token)?.[1];
  if (named) { next.asset=exitAssets.find(a=>a.toLowerCase()===named.toLowerCase()) as ExitAsset;known=true; }
  else if (others.test(s)) return {trouble:"asset"};
  // The order is counted in USDC, the money that has to come back.
  if (new RegExp(N+"\\s*(?:"+exitAssets.join("|")+")\\b","i").test(s)) return {trouble:"unit"};
  const limit=s.match(new RegExp(N+"\\s*%"));
  if (limit) { next.limit=amount(limit[1],limit[2]);known=true; }
  const size=s.match(new RegExp("\\$\\s*"+N))??s.match(new RegExp(N+"\\s*(?:usdc|usd|do|\\$)(?!\\w)"))??s.match(new RegExp(N+"(?!\\s*%|[\\d.,]|\\s*\\w*%)"));
  if (size) { next.amount=Number(amount(size[1],size[2]).toFixed(2));known=true; }
  if (!known) return {trouble:"unclear"};
  return valid(next) ? {order:next} : {trouble:"range"};
}
