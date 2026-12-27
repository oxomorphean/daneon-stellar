import type { ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { LanguageSelect, Wordmark } from "./Brand";
import { Chat } from "./canvas/Chat";
import type { Opening } from "./canvas/scenes";
import type { CanvasModel } from "./canvas/useCanvas";
import { price } from "./sim/format";
import { ControlIcon } from "./strategy/ControlIcon";
import { Pills } from "./trade/parts";
import { AccountMenu } from "./wallet/AccountMenu";

/** The one screen: the chat asks, the board beside it is what comes back. */
export function Shell({canvas,opening,home,openPortfolio,children}:{canvas:CanvasModel;opening:Opening;home:()=>void;openPortfolio:()=>void;children:ReactNode}) {
  const {t,locale}=useLanguage(), {market,busy}=canvas, {play,example,pick}=opening;
  return <div className="canvas" data-busy={busy}>
    <Chat canvas={canvas} opening={opening} home={home}/>
    <div className="canvas-main">
      <header className="topbar"><Wordmark/>
        {opening.open && <div className="opening"><Pills label={t("Chiến lược mẫu","Sample strategies")} value={play.n} options={play.names.map((name,i)=>[i,name] as const)} pick={pick}/>
          {example && !play.over && <button type="button" onClick={play.toggle} aria-label={play.playing ? t("Tạm dừng","Pause samples") : t("Chạy tiếp","Play samples")}><ControlIcon name={play.playing ? "pause" : "play"} size={16}/></button>}</div>}
        <button type="button" className="canvas-live" data-real={market.real} onClick={canvas.refresh} disabled={market.loading} title={t("Cập nhật giá","Refresh prices")}>
          {market.real ? <>XLM <b>{price(market.now.xlm_price)}</b> <time>{new Date(market.now.at!).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB",{hour:"2-digit",minute:"2-digit"})}</time></> :
            market.loading ? t("Đang lấy giá…","Getting prices…") : t("Giá mẫu","Sample prices")}<ControlIcon name="refresh" size={15}/></button>
        <AccountMenu portfolio={openPortfolio}/>
        <span className="sg-language" title={t("Tiếng Việt","English")}><LanguageSelect/><ControlIcon name="language" size={19}/></span>
      </header>
      {children}
    </div>
  </div>;
}
