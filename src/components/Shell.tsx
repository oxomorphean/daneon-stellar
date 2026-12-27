import { useEffect, useRef, type MouseEvent, type ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { Brand, LanguageSelect } from "./Brand";
import { Chat } from "./canvas/Chat";
import type { CanvasModel } from "./canvas/useCanvas";
import { price } from "./sim/format";
import { ControlIcon } from "./strategy/ControlIcon";
import type { Token } from "@/lib/trade/tokens";
import { AccountMenu } from "./wallet/AccountMenu";

export type Tab="canvas"|"market"|"trade"|"earn"|"portfolio";
/** One frame for every main page. The chat stays beside it, so any page can be turned into a new tool. */
export function Shell({tab,token,go,canvas,children}:{tab:Tab;token:Token;go:(path:string)=>void;canvas:CanvasModel;children:ReactNode}) {
  const {t,locale}=useLanguage(), {market,busy}=canvas;
  const nav=useRef<HTMLElement>(null);
  // On a phone the tabs scroll sideways, so the current one is brought into view.
  useEffect(()=>{ const el=nav.current, on=el?.querySelector<HTMLElement>("[aria-current]");if (el && on) el.scrollLeft=on.offsetLeft-(el.clientWidth-on.offsetWidth)/2; },[tab]);
  const main:[Tab,string,string][]=[["canvas","/","AI"],["market","/market",t("Thị trường","Markets")],["trade","/trade/"+token,t("Giao dịch","Trade")],["earn","/earn",t("Sinh lãi","Earn")],["portfolio","/portfolio",t("Danh mục","Portfolio")]];
  const more:[string,string][]=[["/sim",t("Mô phỏng khoản vay","Loan simulator")],["/exit",t("Đường thoát","Exit check")],["/sign",t("Kế hoạch nhiều bước","Multi-step plan")],["/studio",t("Phân tích","Analysis")]];
  function open(event:MouseEvent<HTMLAnchorElement>,path:string) {
    if (event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();go(path);
    event.currentTarget.closest("details")?.removeAttribute("open");
  }
  return <div className="canvas" data-busy={busy} data-tab={tab}>
    <div className="canvas-main">
      <Brand label={null}>
        <nav ref={nav} className="tabs" aria-label={t("Trang","Pages")}>{main.map(([id,path,label])=><a key={id} href={path} aria-current={id===tab ? "page" : undefined} onClick={event=>open(event,path)}>{label}</a>)}
          <details onBlur={event=>{if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.removeAttribute("open");}}><summary>{t("Thêm","More")}<ControlIcon name="chevron" size={14}/></summary><div>{more.map(([path,label])=><a key={path} href={path} onClick={event=>open(event,path)}>{label}</a>)}</div></details></nav>
        <button type="button" className="canvas-live" data-real={market.real} onClick={canvas.refresh} disabled={market.loading} title={t("Cập nhật giá","Refresh prices")}>
          {market.real ? <>XLM <b>{price(market.now.xlm_price)}</b> <time>{new Date(market.now.at!).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB",{hour:"2-digit",minute:"2-digit"})}</time></> :
            market.loading ? t("Đang lấy giá…","Getting prices…") : t("Giá mẫu","Sample prices")}<ControlIcon name="refresh" size={15}/></button>
        <AccountMenu portfolio={()=>go("/portfolio")}/>
        <span className="sg-language" title={t("Tiếng Việt","English")}><LanguageSelect/><ControlIcon name="language" size={19}/></span>
      </Brand>
      {children}
    </div>
    <Chat canvas={canvas} tab={tab} token={token} open={()=>go("/")}/>
  </div>;
}
