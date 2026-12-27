import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { MAX_ASK } from "@/lib/canvas/blocks";
import type { Token } from "@/lib/trade/tokens";
import type { Tab } from "../Shell";
import { ControlIcon } from "../strategy/ControlIcon";
import { useSpeech } from "../stage/useSpeech";
import { named, type CanvasModel } from "./useCanvas";

type Ask=readonly [string,string];
/** Questions that suit what is on screen. */
export function suggestions(tab:Tab,token:Token,smart:boolean):Ask[] {
  // Without a model only these are understood.
  if (!smart) return [["Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?","Borrow 40% against 10000 XLM. What if it falls 30%?"],["Mua 5000 USDC SHX rồi bán lại","Buy 5000 USDC of SHX then sell it back"],["Có 1000 USDC, gửi 60% vào Blend và giữ phần còn lại","I have 1000 USDC, lend 60% on Blend and keep the rest"]];
  const pair=token==="XLM" ? "AQUA" : "XLM";
  switch(tab) {
    case "market":return [["So sánh AQUA, SHX, VELO trong 90 ngày","Compare AQUA, SHX and VELO over 90 days"],["Token nào tăng mạnh nhất tuần này?","Which tokens rose most this week?"],["Bảng các token kho bạc","Show the treasury tokens"]];
    case "trade":return [["So "+token+" với "+pair+" 90 ngày","Compare "+token+" with "+pair+" over 90 days"],["Mua "+token+" bằng 500 USDC","Buy "+token+" with 500 USDC"],["Vào "+token+" 500 USDC, cắt lỗ 10%, chốt lời 30%","Enter "+token+" with 500 USDC, stop at 10%, take profit at 30%"]];
    case "earn":return [["Gửi Blend bao nhiêu để lãi 100 USDC mỗi tháng?","How much on Blend earns 100 USDC a month?"],["Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?","Borrow 40% against 10000 XLM. What if it falls 30%?"],["So sánh USDY, USTRY, CETES 180 ngày","Compare USDY, USTRY and CETES over 180 days"]];
    case "portfolio":return [["Chia 1000 USDC, ưu tiên an toàn","Split 1000 USDC, safety first"],["Mua đều 50 USDC mỗi tuần, nếu XLM lên 0.3 thì sao?","If I buy 50 USDC a week, what happens if XLM hits 0.3?"]];
    default:return [["Tôi nghĩ XLM sẽ giảm, có 1000 USDC thì làm gì?","I think XLM will fall. What can I do with 1000 USDC?"],["Vay vòng 10000 XLM, giá rơi 30% còn trụ không?","Loop 10000 XLM. Does it survive a 30% fall?"],["Dựng bảng theo dõi BTC: nến, sổ lệnh, lệnh mua","Build a BTC desk: candles, order book, order ticket"],["So sánh AQUA, SHX, XLM trong 90 ngày","Compare AQUA, SHX and XLM over 90 days"]];
  }
}

export function Chat({canvas,tab,token,open}:{canvas:CanvasModel;tab:Tab;token:Token;open:()=>void}) {
  const {t,locale}=useLanguage(), {items,turns,busy,focus,step,setFocus,undo,wallets}=canvas;
  const [text,setText]=useState(""), input=useRef<HTMLTextAreaElement>(null), thread=useRef<HTMLDivElement>(null);
  const speech=useSpeech(locale,setText), latest=turns.at(-1), empty=!items.length, home=tab==="canvas";
  useEffect(()=>{thread.current?.scrollTo({top:thread.current.scrollHeight});},[turns,busy,tab]);
  function send(words=text) {
    if (busy) return;
    if (!words.trim()) { input.current?.focus();return; }
    setText("");void canvas.ask(words,tab==="trade" ? token : undefined);
    if (!home) open();
  }
  function reveal(id:string) {
    if (!home) open();
    requestAnimationFrame(()=>document.getElementById("block-"+id)?.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"}));
  }
  const pointed=home ? items.find(i=>i.block.id===focus)?.block : undefined;
  return <aside className="chat" data-home={home} aria-label={t("Trò chuyện với AI","Chat with AI")}>
      <header><b>{canvas.smart ? "DeepSeek" : t("Chưa nối AI","AI offline")}</b><i data-on={canvas.smart} aria-hidden="true"/>
        <button type="button" disabled={!undo} onClick={undo} aria-label={t("Hoàn tác","Undo")} title={t("Hoàn tác","Undo")}><ControlIcon name="back" size={18}/></button>
        <button type="button" disabled={busy || !turns.length && empty} onClick={canvas.clear} aria-label={t("Làm mới","Start over")} title={t("Làm mới","Start over")}><ControlIcon name="clear" size={18}/></button></header>
      <div className="chat-thread" ref={thread} role="log" aria-live="polite">
        {(!turns.length || !home) && <div className="chat-asks">{(home || tab==="portfolio") && <button type="button" onClick={()=>{setText(t("Kiểm tra ví ","Check wallet "));input.current?.focus();}}>{t("Dán địa chỉ ví để xem rủi ro","Paste a wallet address to see its risks")}</button>}{suggestions(tab,token,canvas.smart).map(a=><button type="button" key={a[1]} onClick={()=>send(t(a[0],a[1]))}>{t(a[0],a[1])}</button>)}</div>}
        {home && turns.map(turn=><div className="chat-turn" key={turn.id} data-last={turn===latest}>
          <p className="chat-ask">{turn.ask}</p>
          {turn.say ? <p>{named(wallets,turn.say)}</p> : busy && turn===latest && <p className="chat-dots" role="status"><span className={turn.reading ? undefined : "visually-hidden"}>{turn.reading ? t("Đang đọc ví trên Stellar","Reading the wallet on Stellar") : t("Đang dựng","Building")}</span><i/><i/><i/></p>}
          {turn.made.length>0 && <ul>{turn.made.map(m=>{const now=items.find(i=>i.block.id===m.id);return <li key={m.id}><button type="button" disabled={!now} onClick={()=>reveal(m.id)}>{named(wallets,m.title)}</button></li>;})}</ul>}
          {turn.error && <p role="alert">{localizedError(turn.error,locale)}</p>}
        </div>)}
      </div>
      <form className="chat-say" data-listening={speech.listening} onSubmit={event=>{event.preventDefault();send();}}>
        {pointed && <p className="chat-focus">{step ? step.name : named(wallets,pointed.title)}<button type="button" onClick={()=>setFocus(undefined)} aria-label={t("Bỏ chọn khối","Clear selection")}><ControlIcon name="close" size={14}/></button></p>}
        <label className="visually-hidden" htmlFor="ask">{t("Hỏi AI","Ask AI")}</label>
        <textarea id="ask" ref={input} rows={1} value={text} maxLength={MAX_ASK} enterKeyHint="send" onChange={event=>setText(event.target.value)}
          placeholder={speech.listening ? t("Mình đang nghe…","Listening…") : pointed ? step ? t("Đổi bước này thế nào?","Change this step how?") : t("Đổi khối này thế nào?","How should this change?") : t("Hỏi, hoặc dán địa chỉ ví…","Ask, or paste a wallet address…")}
          onKeyDown={event=>{if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault();send(); }}}/>
        <div>{speech.supported && <button type="button" aria-pressed={speech.listening} onClick={speech.toggle} aria-label={speech.listening ? t("Dừng nghe","Stop listening") : t("Nói bằng giọng","Speak")}><ControlIcon name="mic" size={19}/></button>}
          {busy ? <button type="button" className="chat-go" onClick={canvas.stop} aria-label={t("Dừng","Stop")}><ControlIcon name="close" size={18}/></button> :
            <button className="chat-go" aria-label={t("Gửi","Send")}><ControlIcon name="up" size={18}/></button>}</div>
        {speech.denied && <p role="status">{t("Không dùng được micro.","The microphone is unavailable.")}</p>}
      </form>
    </aside>;
}
