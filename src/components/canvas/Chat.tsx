import { useEffect, useRef, useState, type ReactNode } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { MAX_ASK, type Block } from "@/lib/canvas/blocks";
import { Wordmark } from "../Brand";
import { ControlIcon } from "../strategy/ControlIcon";
import { useSpeech } from "../stage/useSpeech";
import { Facts } from "./Facts";
import { followUps } from "./followUps";
import type { Entry, Opening } from "./scenes";
import { named, type CanvasModel, type Market } from "./useCanvas";

type Ask=readonly [string,string];
/** Without a model only these are understood. They are offered once something else was typed. */
export const offline:Ask[]=[["Thế chấp 10000 XLM, vay 40%, giá rơi 30%","Borrow 40% against 10000 XLM, price falls 30%"],["Thoát 200,000 AQUA, lỗ tối đa 1%","Exit 200,000 AQUA, 1% loss at most"],["Có 1000 USDC, gửi 60% vào Blend và giữ phần còn lại","I have 1000 USDC, lend 60% on Blend and keep the rest"]];

const Working=({children}:{children:ReactNode})=><p className="chat-dots" role="status">{children}<i/><i/><i/></p>;

/** One request of the sample session, with the figures it moved. */
function Sample({entry:{ask,say,from,to,made,ran},blocks,market}:{entry:Entry;blocks:Block[];market:Market}) {
  const {t}=useLanguage(), at=(patch:Entry["to"],b:Block)=>({...b,...patch?.[b.id]}) as Block;
  const touched=ran!==undefined ? [] : blocks.filter(b=>made?.includes(b.id) || from && from[b.id]!==to?.[b.id]);
  return <div className="chat-turn"><p className="chat-ask">{ask}</p>
    {!to ? <Working><span className="visually-hidden">{t("Đang dựng","Building")}</span></Working> : say ? <p>{say}</p> : touched.map(b=>{const now=at(to,b), old=from && at(from,b);
      return now.type==="strategy" ? <Facts key={b.id} block={now} before={old?.type==="strategy" ? old : undefined} market={market}/> : <p key={b.id} className="chat-made">{b.title}</p>;})}
    {ran!==undefined && <p className="chat-made">{t("Đã chạy ","Ran ")+ran+t(" bước"," steps")}</p>}</div>;
}

export function Chat({canvas,opening,home}:{canvas:CanvasModel;opening:Opening;home:()=>void}) {
  const {t,locale}=useLanguage(), {items,turns,busy,focus,step,setFocus,undo,wallets}=canvas;
  const [text,setText]=useState(""), input=useRef<HTMLTextAreaElement>(null), thread=useRef<HTMLDivElement>(null);
  const speech=useSpeech(locale,setText), latest=turns.at(-1), {bare,example,play}=opening, sample=play.on && !turns.length && !bare, entries=play.log.length+(play.log.at(-1)?.to ? .5 : 0);
  useEffect(()=>{thread.current?.scrollTo({top:thread.current.scrollHeight});},[turns,busy,entries]);
  // One or two sentences to try next. In an example they are played at once, otherwise the model answers them.
  const next:{ask:string;act:()=>void}[]=busy ? [] : example ? play.next.slice(0,2) : canvas.smart && !bare ? followUps(items.map(i=>i.block),turns.map(turn=>turn.ask),t).map(ask=>({ask,act:()=>send(ask)})) : [];
  function send(words=text) {
    if (busy) return;
    if (!words.trim()) { input.current?.focus();return; }
    setText("");void canvas.ask(words,example ? play.blocks : []);home();
  }
  function reveal(id:string) {
    home();
    requestAnimationFrame(()=>document.getElementById("block-"+id)?.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"}));
  }
  const pointed=items.find(i=>i.block.id===focus)?.block;
  return <aside className="chat" aria-label={t("Trò chuyện với AI","Chat with AI")}>
      <header><Wordmark/>{(!bare || !canvas.smart) && <><b>{canvas.smart ? "DeepSeek" : t("Chưa nối AI","AI offline")}</b><i data-on={canvas.smart} aria-hidden="true"/></>}
        <button type="button" disabled={!undo} onClick={undo} aria-label={t("Hoàn tác","Undo")} title={t("Hoàn tác","Undo")}><ControlIcon name="back" size={18}/></button>
        <button type="button" disabled={busy || bare && !turns.length} onClick={()=>{setText("");opening.reset();}} aria-label={t("Làm mới","Start over")} title={t("Làm mới","Start over")}><ControlIcon name="clear" size={18}/></button></header>
      <div className="chat-thread" ref={thread} {...(!sample && {role:"log","aria-live":"polite"})}>
        {sample && <><p className="chat-tag">{t("Ví dụ","Example")}</p>{play.log.map((entry,i)=><Sample key={i} entry={entry} blocks={play.all} market={canvas.market}/>)}</>}
        {turns.map(turn=><div className="chat-turn" key={turn.id} data-last={turn===latest}>
          <p className="chat-ask">{turn.ask}</p>
          {turn.say ? <p>{named(wallets,turn.say)}</p> : busy && turn===latest && <Working><span className={turn.reading ? undefined : "visually-hidden"}>{turn.reading ? t("Đang đọc ví trên Stellar","Reading the wallet on Stellar") : t("Đang dựng","Building")}</span></Working>}
          {turn.made.length>0 && <ul>{turn.made.map(m=>{const now=items.find(i=>i.block.id===m.id);return <li key={m.id}><button type="button" disabled={!now} onClick={()=>reveal(m.id)}>{named(wallets,m.title)}</button></li>;})}</ul>}
          {turn===latest && turn.made.map(m=>{const now=items.find(i=>i.block.id===m.id);return now?.block.type==="strategy" && <Facts key={m.id} block={now.block} before={now.before?.type==="strategy" ? now.before : undefined} market={canvas.market}/>;})}
          {turn.error && <p role="alert">{localizedError(turn.error,locale)}</p>}
        </div>)}
      </div>
      {next.length>0 && <div className="chat-next" role="group" aria-label={t("Thử tiếp","Try next")}><span aria-hidden="true">{t("Thử tiếp","Try next")}</span>{next.map(({ask,act})=><button type="button" key={ask} onClick={act}>{ask}</button>)}</div>}
      <form className="chat-say" data-listening={speech.listening} onSubmit={event=>{event.preventDefault();send();}}>
        {pointed && <p className="chat-focus">{step ? step.name : named(wallets,pointed.title)}<button type="button" onClick={()=>setFocus(undefined)} aria-label={t("Bỏ chọn khối","Clear selection")}><ControlIcon name="close" size={14}/></button></p>}
        <label className="visually-hidden" htmlFor="ask">{t("Hỏi AI","Ask AI")}</label>
        <textarea id="ask" ref={input} rows={1} value={text} maxLength={MAX_ASK} enterKeyHint="send" onChange={event=>setText(event.target.value)}
          placeholder={speech.listening ? t("Đang nghe…","Listening…") : pointed ? step ? t("Thay đổi ở bước này…","Change to this step…") : t("Thay đổi ở khối này…","Change to this block…") : t("Nhập chiến lược hoặc địa chỉ ví…","Enter a strategy or a wallet address…")}
          onKeyDown={event=>{if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault();send(); }}}/>
        <div>{speech.supported && <button type="button" aria-pressed={speech.listening} onClick={speech.toggle} aria-label={speech.listening ? t("Dừng nghe","Stop listening") : t("Nói bằng giọng","Speak")}><ControlIcon name="mic" size={19}/></button>}
          {busy ? <button type="button" className="chat-go" onClick={canvas.stop} aria-label={t("Dừng","Stop")}><ControlIcon name="close" size={18}/></button> :
            <button className="chat-go" aria-label={t("Gửi","Send")}><ControlIcon name="up" size={18}/></button>}</div>
        {speech.denied && <p role="status">{t("Không dùng được micro.","The microphone is unavailable.")}</p>}
      </form>
      {bare && <div className="chat-tries" role="group" aria-label={t("Ví dụ","Examples")}>{!canvas.smart && turns.length>0 ? offline.map(a=><button type="button" key={a[1]} onClick={()=>send(t(a[0],a[1]))}>{t(a[0],a[1])}</button>) :
        play.names.map((name,n)=><button type="button" key={name} onClick={()=>opening.pick(n)}>{name}</button>)}</div>}
    </aside>;
}
