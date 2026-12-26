import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { examples, marketPrompt, marketPromptVi, proposalPrompt, proposalPromptVi } from "@/lib/strategy/examples";
import { openingBalance } from "@/lib/strategy/conversation";
import type { Engine, Provider } from "@/lib/strategy/providers";
import { MAX_TEXT } from "@/lib/strategy/schema";
import type { Progress } from "@/lib/strategy/stream";
import { sourceLabel, useStrategyLanguage } from "./copy";
import { ControlIcon } from "./ControlIcon";

export type Reply = {vi:string;en:string} | string;
export type Turn = { id:number; question:string; reply:Reply; via?:Provider; drawn?:boolean };

type Props = {
  running:boolean; primary:boolean; demoActive:boolean;
  selected:number|null; engine:Provider; providers:Engine[]; changeEngine:(value:Provider)=>void;
  text:string; change:(text:string)=>void; input:RefObject<HTMLTextAreaElement|null>;
  suggest:(prompt:string)=>void; submit:(event:FormEvent)=>void; cancel:()=>void;
  turns:Turn[]; clear:()=>void; busy:boolean; progress?:Progress; error:string; notice:string;
};

// The canvas is authoritative. Turns are a short, in-memory transcript only.
export function RightAiChatPane({selected,engine,providers,changeEngine,text,change,input,suggest,submit,cancel,running,primary,demoActive,
  turns,clear,busy,progress,error,notice}:Props) {
  const {t,copy,problem,locale}=useStrategyLanguage();
  const [more,setMore]=useState(false);
  const feed=useRef<HTMLDivElement>(null);
  const pinned=useRef(true);
  const normalized=openingBalance(text);
  const grouped=normalized!==text.normalize("NFC") ? normalized.match(/\d+\s*(?:USDC|XLM)\b/i)?.[0] : undefined;
  useEffect(()=>{
    const element=feed.current;
    if (!element) return;
    const observer=new ResizeObserver(()=>{
      if (pinned.current && element.querySelector(".sg-turn, [role=alert], .sg-notice")) element.scrollTop=element.scrollHeight;
    });
    observer.observe(element);
    return ()=>observer.disconnect();
  },[]);
  useEffect(()=>{
    const element=feed.current;
    if (element) {
      pinned.current=true;
      element.scrollTop=turns.length || error || busy || notice ? element.scrollHeight : 0;
    }
  },[turns,busy,progress,error,notice,locale]);
  const stage=progress==="market" ? t("Đang đọc dữ liệu Stellar và Blend…","Reading Stellar and Blend data…")
    : progress==="validate" ? t("Đang kiểm tra từng nhánh…","Checking each branch…")
    : progress==="explain" ? t("Đang xem sơ đồ hiện tại…","Reading your diagram…")
    : t("Đang dựng sơ đồ…","Drawing your strategy…");
  const external=engine==="remote" || engine==="deepseek";
  const name=copy(sourceLabel[engine]);
  function prefill(value:string) { setMore(false); suggest(value); }
  const welcome=turns.length===0;
  const clearLabel=t("Xóa trò chuyện","Clear chat");
  return <aside id="assistant" className="sg-hero" data-welcome={welcome} inert={running} aria-label={t("Trợ lý chiến lược","Strategy assistant")}>
    <div className="sg-chat-heading">
      <h1 className={welcome ? undefined : "visually-hidden"}>{t("Phân tích","Analysis")}</h1>
      {!welcome && <button className="sg-icon" type="button" disabled={busy} onClick={clear}
        aria-label={clearLabel} title={clearLabel+t(" và giữ sơ đồ"," and keep the diagram")}><ControlIcon name="clear"/></button>}
    </div>
    <div className="sg-thread" ref={feed} onScroll={e=>{
      const el=e.currentTarget;
      pinned.current=el.scrollHeight-el.scrollTop-el.clientHeight<12;
    }}>
      <div role="log" aria-label={t("Cuộc trò chuyện","Conversation")} aria-live="polite" aria-relevant="additions">
        {turns.map((turn,index)=><div className="sg-turn" key={turn.id}>
          <span className="sg-speaker">{t("Bạn","You")}</span>
          <p className={index===turns.length-1 ? "sg-last" : undefined}>{turn.question}</p>
          <span className="sg-speaker sg-assistant-name">{turn.via ? copy(sourceLabel[turn.via]) : "DaNeon"}</span>
          <p>{typeof turn.reply==="string" ? copy(turn.reply) : turn.reply[locale]}</p>
        </div>)}
      </div>
      {error && <p className="error" role="alert">{problem(error)}</p>}
      <div role="status" aria-live="polite">
        {busy ? <p className="sg-notice" data-progress={progress??"plan"}>{stage}</p> :
          notice && <p className="sg-notice">{copy(notice)}</p>}
      </div>
    </div>
    <div className="sg-chat-bottom">
      {(!welcome || selected!==null || demoActive) && <div className="sg-chat-actions">
        {(!welcome || selected!==null) && <button type="button" className="text-action" disabled={busy}
          onClick={()=>prefill(selected ? t("Giải thích bước ","Explain step ")+selected : t("Giải thích sơ đồ này","Explain this diagram"))}>
          {selected ? t("Giải thích bước ","Explain step ")+selected : t("Giải thích sơ đồ","Explain diagram")}
          <ControlIcon name="prompt" size={16}/>
        </button>}
        {demoActive && selected===null && <button type="button" className="text-action" disabled={busy}
          onClick={()=>prefill(t("Số dư ví demo?","What's my demo wallet balance?"))}>
          {t("Số dư ví","Wallet balance")}<ControlIcon name="prompt" size={16}/>
        </button>}
      </div>}
      <form className="sg-prompt" onSubmit={submit}>
        <textarea ref={input} aria-label={t("Mô tả chiến lược hoặc hỏi tiếp","Describe a strategy or ask a follow-up")} maxLength={MAX_TEXT} rows={2}
          placeholder={turns.length ? t("Hỏi tiếp hoặc chỉnh sơ đồ…","Ask a question or edit the flow…") :
            t("Gửi 60% vào Blend, đổi 25% sang XLM, giữ phần còn lại…","Lend 60% on Blend, swap 25% to XLM, keep the rest…")} value={text} disabled={busy}
          required aria-describedby={external ? "sharing-note" : undefined}
          autoCapitalize="sentences" spellCheck="false" onChange={e=>change(e.target.value)}
          onKeyDown={e=>{
            if (e.key==="Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
              if (e.repeat || !text.trim()) { e.preventDefault(); return; }
              e.preventDefault(); e.currentTarget.form?.requestSubmit();
            }
          }}/>
        {grouped && <p role="status">{t("Vốn ban đầu được hiểu là ","Starting balance read as ")}{grouped}.</p>}
        {text.length>600 && <p>{text.length} / {MAX_TEXT}</p>}
        <div className="sg-compose-actions">
          {providers.length ? <label className="sg-mode">
            <span className="visually-hidden">{t("Chế độ tạo sơ đồ","Generation mode")}</span>
            <select disabled={busy} value={engine} onChange={event=>changeEngine(event.target.value as Provider)}>
              {providers.map(value=><option value={value} key={value}>{copy(sourceLabel[value])}</option>)}
              <option value="offline">{copy(sourceLabel.offline)}</option>
            </select>
            <ControlIcon name="chevron" size={16}/>
          </label> : <span>{name}</span>}
          {busy ? <button type="button" key="cancel" className="secondary" onClick={cancel}>{t("Dừng","Cancel")}</button> :
            <button key="draw" type="submit" className={primary ? "primary" : "secondary"}>{turns.length ? t("Gửi","Ask") : t("Vẽ sơ đồ","Draw strategy")}</button>}
        </div>
      </form>
      {external && <details className="sg-privacy">
        <summary><ControlIcon name="info" size={15}/>{t("Không nhập thông tin riêng tư.","Keep private data out of chat.")}</summary>
        <p id="sharing-note">{t(name+" nhận yêu cầu và ngữ cảnh cần thiết. Lịch sử trò chuyện chỉ lưu trong thẻ này.",
          name+" receives the request and relevant context. Your chat history stays in this tab.")}</p>
      </details>}
    </div>
    {welcome && <div className="sg-starters">
      <div className="sg-starter-heading">
        <h3>{t("Gợi ý","Suggestions")}</h3>
        <button type="button" className="sg-disclose" aria-controls="starter-list" aria-expanded={more}
          onClick={()=>setMore(v=>!v)}>{more ? t("Thu gọn","Less") : t("Xem thêm","More")}<ControlIcon name="chevron" size={16}/></button>
      </div>
      <div id="starter-list">
        <button type="button" disabled={busy} onClick={()=>prefill(engine==="offline" ?
          t(marketPromptVi,marketPrompt) : t(proposalPromptVi,proposalPrompt))}>
          {engine==="offline" ? t("Chia vốn giữa Blend và XLM","Split between Blend and XLM") : t("Phân bổ 1,000 USDC","Suggest a split")}
          <ControlIcon name="prompt"/>
        </button>
        {examples.filter((_,i)=>more || i===0 || i===3).map(item=>
          <button key={item.label} type="button" disabled={busy} onClick={()=>prefill(t(item.promptVi,item.text))}>
            {t(item.vi,item.label)} <ControlIcon name="prompt"/>
          </button>)}
      </div>
    </div>}
  </aside>;
}
