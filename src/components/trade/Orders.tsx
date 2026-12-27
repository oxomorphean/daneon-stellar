import { useLanguage } from "@/lib/language";
import { formatted, units } from "@/lib/payments/amount";
import { demoOffers, reached, type LimitOrder } from "@/lib/trade/orders";
import type { Token } from "@/lib/trade/tokens";
import type { Board } from "@/lib/trade/types";
import { Mark, px } from "./parts";

/** Price of a token in the asset its order is paid in. */
export function marketFor(board:Board|undefined,asset:Token,pay:"USDC"|"XLM") {
  const usd=(code:Token)=>code==="USDC" ? 1 : board?.rows.find(r=>r.code===code)?.price??undefined, a=usd(asset), b=usd(pay);
  return a && b ? a/b : undefined;
}
export function Orders({orders,board,open}:{orders:LimitOrder[];board?:Board;open:(order:LimitOrder)=>void}) {
  const {t}=useLanguage();
  if (!orders.length) return <p className="waiting">{t("Chưa có lệnh chờ.","No open orders.")}</p>;
  return <ul className="orders">{orders.map(o=>{const now=marketFor(board,o.asset,o.pay), hit=now!==undefined && reached(o,now);return <li key={o.id}>
    <Mark token={o.asset}/><p><b>{o.side==="buy" ? t("Mua ","Buy ") : t("Bán ","Sell ")}{o.asset}</b><span>{formatted(units(o.amount))} {o.side==="buy" ? o.pay : o.asset} · {t("giá ","at ")}{px(o.price)} {o.pay}</span></p>
    <span data-hit={hit}>{hit ? t("Đã chạm giá","Price reached") : now ? t("Cách ","Away ")+Math.abs((o.price/now-1)*100).toFixed(1)+"%" : ""}</span>
    {hit && <button type="button" onClick={()=>open(o)}>{t("Khớp ngay","Fill now")}</button>}
    <button type="button" onClick={()=>demoOffers.cancel(o.id)} aria-label={t("Hủy lệnh ","Cancel order ")+o.asset}>{t("Hủy","Cancel")}</button></li>;})}</ul>;
}
