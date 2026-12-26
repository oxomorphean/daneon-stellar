import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { MAX_ASK, type Block } from "@/lib/canvas/blocks";
import type { Order } from "@/lib/exit/exit";
import type { Loan } from "@/lib/sim/loan";
import type { Plan } from "@/lib/strategy/schema";
import { Brand, LanguageSelect } from "../Brand";
import { ControlIcon } from "../strategy/ControlIcon";
import { price } from "../sim/format";
import { useSpeech } from "../stage/useSpeech";
import { CompareBlock, ExitBlock, LoanBlock, loanOf, orderOf, planOf, PlanBlock, PriceBlock, RatesBlock, ToolBlock } from "./blocks";
import { shorten } from "@/lib/wallet/wallet";
import { WalletBlock } from "./Wallet";
import type { CanvasModel, Item } from "./useCanvas";

const asks=[
  ["Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?","Borrow 40% against 10000 XLM. What if it falls 30%?"],
  ["Mua đều 50 USDC mỗi tuần, nếu XLM lên 0.3 thì sao?","If I buy 50 USDC a week, what happens if XLM hits 0.3?"],
  ["So sánh phí thoát AQUA, SHX, XLM với 5000 USDC","Compare exit costs of AQUA, SHX and XLM at 5000 USDC"],
  ["Gửi Blend bao nhiêu để lãi 100 USDC mỗi tháng?","How much on Blend earns 100 USDC a month?"],
  ["Chia 1000 USDC, ưu tiên an toàn","Split 1000 USDC, safety first"],
] as const;
// What the canvas holds before the first request: live readings to look at, or to change.
const starters:Item[]=([{id:"start_price",type:"price",title:"XLM",wide:true,days:30},{id:"start_rates",type:"rates",title:"Blend",wide:false},
  {id:"start_exit",type:"compare",title:"",wide:false,assets:["XLM","EURC","AQUA","SHX"],amount:1000}] as Block[]).map(block=>({block,assumed:false,touched:0}));
/** A half-width block with no neighbour takes the whole row. */
function arrange(items:Item[]) {
  const wide=new Set<string>();
  let open:string|undefined;
  for (const {block} of items) {
    if (block.wide) { if (open) wide.add(open);open=undefined;wide.add(block.id); }
    else open=open ? undefined : block.id;
  }
  if (open) wide.add(open);
  return wide;
}

export function Canvas({canvas,openLoan,openExit,openPlan}:{canvas:CanvasModel;openLoan:(loan:Loan)=>void;openExit:(order:Order)=>void;openPlan:(plan:Plan)=>void}) {
  const {t,locale}=useLanguage(), {items,turns,busy,coming,focus,setFocus,market,change,remove,undo}=canvas;
  const [text,setText]=useState(""), input=useRef<HTMLTextAreaElement>(null), thread=useRef<HTMLDivElement>(null);
  const [opening,setOpening]=useState(starters);
  const speech=useSpeech(locale,setText), latest=turns.at(-1);
  useEffect(()=>{thread.current?.scrollTo({top:thread.current.scrollHeight});},[turns,busy]);
  function send(words=text) {
    if (busy) return;
    if (!words.trim()) { input.current?.focus();return; }
    setText("");void canvas.ask(words);
  }
  function point(id:string) { setFocus(focus===id ? undefined : id);input.current?.focus({preventScroll:true}); }
  const reveal=(id:string)=>document.getElementById("block-"+id)?.scrollIntoView({block:"center",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});
  /** The model knows wallets as w1, w2. People see the start and end of the address. */
  const named=(words:string)=>words.replace(/\bw[1-9]\d?\b/g,id=>canvas.wallets[id] ? shorten(canvas.wallets[id].address) : id);
  const empty=!items.length;
  const shown=empty && !busy ? opening : items, wide=arrange(shown);

  function inside(block:Block) {
    const props={market,refresh:canvas.refresh,change:(patch:object,key?:string)=>{
      if (!empty) return change(block.id,patch,key);
      setOpening(old=>old.map(i=>i.block.id===block.id ? {...i,block:{...i.block,...patch} as Block} : i));
      return true;
    }};
    switch(block.type) {
      case "loan":return <LoanBlock block={block} {...props}/>;
      case "exit":return <ExitBlock block={block} {...props}/>;
      case "compare":return <CompareBlock block={block} {...props}/>;
      case "price":return <PriceBlock block={block} {...props}/>;
      case "rates":return <RatesBlock block={block} {...props}/>;
      case "plan":return <PlanBlock block={block} {...props} sign={openPlan}/>;
      case "wallet":return <WalletBlock block={block} read={canvas.wallets[block.wallet]} refresh={()=>void canvas.readWallet(block.wallet,canvas.wallets[block.wallet].address)} change={props.change} add={canvas.add}/>;
      case "tool":return <ToolBlock block={block} {...props}/>;
    }
  }
  const expand=(block:Block)=>block.type==="loan" ? ()=>openLoan(loanOf(block)) : block.type==="exit" ? ()=>openExit(orderOf(block)) : block.type==="plan" ? ()=>openPlan(planOf(block)) : undefined;
  const pointed=items.find(i=>i.block.id===focus)?.block;

  return <div className="canvas" data-busy={busy}>
    <div className="canvas-main">
      <Brand label={null}>
        <button type="button" className="canvas-live" data-real={market.real} onClick={canvas.refresh} disabled={market.loading} title={t("Cập nhật giá","Refresh prices")}>
          {market.real ? <>XLM <b>{price(market.now.xlm_price)}</b> <time>{new Date(market.now.at!).toLocaleTimeString(locale==="vi" ? "vi-VN" : "en-GB",{hour:"2-digit",minute:"2-digit"})}</time></> :
            market.loading ? t("Đang lấy giá…","Getting prices…") : t("Giá mẫu","Sample prices")}<ControlIcon name="refresh" size={15}/></button>
        <span className="sg-language" title={t("Tiếng Việt","English")}><LanguageSelect/><ControlIcon name="language" size={19}/></span>
      </Brand>
      <h1 className="visually-hidden">{t("Bảng AI","AI canvas")}</h1>
      <section className="board" aria-label={t("Các khối","Blocks")} aria-busy={busy}>
        {shown.map(({block,assumed,touched})=><article key={block.id} id={"block-"+block.id} className="block" data-type={block.type} data-wide={wide.has(block.id)} data-focus={focus===block.id}>
          <i key={touched} className="block-flash" aria-hidden="true"/>
          <header><h2>{named(block.title) || t("Phí mua rồi bán lại","Cost to buy and sell back")}</h2>{assumed && <span title={t("Bạn chưa nói con số này. Kéo để đổi.","You did not give this figure. Drag to change it.")}>{t("Số do AI chọn","AI picked figures")}</span>}
            {!empty && <div>
              <button type="button" aria-pressed={focus===block.id} disabled={busy} onClick={()=>point(block.id)} aria-label={t("Sửa bằng lời: ","Edit by chat: ")+named(block.title)} title={t("Sửa bằng lời","Edit by chat")}><ControlIcon name="chat" size={17}/></button>
              {expand(block) && <button type="button" onClick={expand(block)} aria-label={t("Mở rộng: ","Expand: ")+named(block.title)} title={t("Mở rộng","Expand")}><ControlIcon name="external" size={17}/></button>}
              <button type="button" disabled={busy} onClick={()=>remove(block.id)} aria-label={t("Bỏ: ","Remove: ")+named(block.title)} title={t("Bỏ","Remove")}><ControlIcon name="close" size={17}/></button></div>}</header>
          {inside(block)}</article>)}
        {busy && (coming || empty) && <div className="block block-ghost" data-type={coming} data-wide="true" aria-hidden="true"><i/><i/><i/></div>}
      </section>
    </div>

    <aside className="chat" aria-label={t("Trò chuyện với AI","Chat with AI")}>
      <header><b>{canvas.smart ? "DeepSeek" : t("Chưa nối AI","AI offline")}</b><i data-on={canvas.smart} aria-hidden="true"/>
        <button type="button" disabled={!undo} onClick={undo} aria-label={t("Hoàn tác","Undo")} title={t("Hoàn tác","Undo")}><ControlIcon name="back" size={18}/></button>
        <button type="button" disabled={busy || !turns.length && empty} onClick={canvas.clear} aria-label={t("Làm mới","Start over")} title={t("Làm mới","Start over")}><ControlIcon name="clear" size={18}/></button></header>
      <div className="chat-thread" ref={thread} role="log" aria-live="polite">
        {!turns.length && <div className="chat-asks"><button type="button" onClick={()=>{setText(t("Kiểm tra ví ","Check wallet "));input.current?.focus();}}>{t("Dán địa chỉ ví để xem rủi ro","Paste a wallet address to see its risks")}</button>{asks.map(a=><button type="button" key={a[1]} onClick={()=>send(t(a[0],a[1]))}>{t(a[0],a[1])}</button>)}</div>}
        {turns.map(turn=><div className="chat-turn" key={turn.id} data-last={turn===latest}>
          <p className="chat-ask">{turn.ask}</p>
          {turn.say ? <p>{named(turn.say)}</p> : busy && turn===latest && <p className="chat-dots" role="status"><span className={turn.reading ? undefined : "visually-hidden"}>{turn.reading ? t("Đang đọc ví trên Stellar","Reading the wallet on Stellar") : t("Đang dựng","Building")}</span><i/><i/><i/></p>}
          {turn.made.length>0 && <ul>{turn.made.map(m=>{const now=items.find(i=>i.block.id===m.id);return <li key={m.id}><button type="button" disabled={!now} onClick={()=>reveal(m.id)}>{named(m.title)}</button></li>;})}</ul>}
          {turn.error && <p role="alert">{localizedError(turn.error,locale)}</p>}
        </div>)}
      </div>
      <form className="chat-say" data-listening={speech.listening} onSubmit={event=>{event.preventDefault();send();}}>
        {pointed && <p className="chat-focus">{named(pointed.title)}<button type="button" onClick={()=>setFocus(undefined)} aria-label={t("Bỏ chọn khối","Clear selection")}><ControlIcon name="close" size={14}/></button></p>}
        <label className="visually-hidden" htmlFor="ask">{t("Hỏi AI","Ask AI")}</label>
        <textarea id="ask" ref={input} rows={1} value={text} maxLength={MAX_ASK} enterKeyHint="send" onChange={event=>setText(event.target.value)}
          placeholder={speech.listening ? t("Mình đang nghe…","Listening…") : pointed ? t("Đổi khối này thế nào?","How should this change?") : t("Hỏi, hoặc dán địa chỉ ví…","Ask, or paste a wallet address…")}
          onKeyDown={event=>{if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault();send(); }}}/>
        <div>{speech.supported && <button type="button" aria-pressed={speech.listening} onClick={speech.toggle} aria-label={speech.listening ? t("Dừng nghe","Stop listening") : t("Nói bằng giọng","Speak")}><ControlIcon name="mic" size={19}/></button>}
          {busy ? <button type="button" className="chat-go" onClick={canvas.stop} aria-label={t("Dừng","Stop")}><ControlIcon name="close" size={18}/></button> :
            <button className="chat-go" aria-label={t("Gửi","Send")}><ControlIcon name="up" size={18}/></button>}</div>
        {speech.denied && <p role="status">{t("Không dùng được micro.","The microphone is unavailable.")}</p>}
      </form>
    </aside>
  </div>;
}
