import { useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import { checkBlock, type Block } from "@/lib/canvas/blocks";
import type { Order } from "@/lib/exit/exit";
import type { Loan } from "@/lib/sim/loan";
import type { Plan } from "@/lib/strategy/schema";
import type { Token } from "@/lib/trade/tokens";
import { Pills } from "../trade/parts";
import { ControlIcon } from "../strategy/ControlIcon";
import { CompareBlock, ExitBlock, LoanBlock, loanOf, MarketBlock, orderOf, planOf, PlanBlock, PriceBlock, RatesBlock, SwapBlock, TokenBlock, ToolBlock } from "./blocks";
import { useScenes } from "./scenes";
import { StrategyBlock } from "./Strategy";
import { WalletBlock } from "./Wallet";
import { named as nameIn, type CanvasModel, type Item, type Step } from "./useCanvas";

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

export function Canvas({canvas,openLoan,openExit,openPlan,openToken,openMarket,openPortfolio}:{canvas:CanvasModel;openLoan:(loan:Loan)=>void;openExit:(order:Order)=>void;openPlan:(plan:Plan)=>void;openToken:(token:Token)=>void;openMarket:()=>void;openPortfolio:()=>void}) {
  const {t}=useLanguage(), {items,turns,busy,coming,focus,step,setFocus,market,change,remove}=canvas;
  // An example plays until it is touched. From then on its blocks belong to the person, under the same sentence.
  const [mine,setMine]=useState(false), area=useRef<HTMLDivElement>(null);
  const empty=!items.length, example=empty && !busy, opening=!turns.length && !busy && (empty || mine);
  const play=useScenes(t,example,area);
  function own(blocks:Block[]) { setMine(true);canvas.adopt(blocks); }
  function point(id:string,at?:Step) { if (example) own(play.blocks);setFocus(focus===id && !at ? undefined : id,at);document.getElementById("ask")?.focus({preventScroll:true}); }
  const named=(words:string)=>nameIn(canvas.wallets,words);
  const shown=example ? play.blocks.map((block):Item=>({block,assumed:false,touched:0,before:play.before.get(block.id)})) : items, wide=arrange(shown);

  function inside({block,before}:Item) {
    const props={market,refresh:canvas.refresh,change:(patch:object,key?:string)=>{
      if (!empty) return change(block.id,patch,key);
      if (busy) return false;
      try { own(play.blocks.map(b=>b.id===block.id ? checkBlock({...b,...patch}) : b));return true; } catch { return false; }
    }};
    switch(block.type) {
      case "loan":return <LoanBlock block={block} {...props}/>;
      case "exit":return <ExitBlock block={block} {...props}/>;
      case "compare":return <CompareBlock block={block} {...props}/>;
      case "price":return <PriceBlock block={block} {...props}/>;
      case "rates":return <RatesBlock block={block} {...props}/>;
      case "plan":return <PlanBlock block={block} {...props} sign={openPlan}/>;
      case "wallet":return <WalletBlock block={block} read={canvas.wallets[block.wallet]} refresh={()=>void canvas.readWallet(block.wallet,canvas.wallets[block.wallet].address)} change={props.change} add={canvas.add}/>;
      case "market":return <MarketBlock block={block} {...props} open={openToken}/>;
      case "token":return <TokenBlock block={block} {...props}/>;
      case "swap":return <SwapBlock key={block.asset+block.side} block={block} {...props} portfolio={openPortfolio}/>;
      case "strategy":return <StrategyBlock block={block} before={before} {...props} step={focus===block.id ? step?.id : undefined} pick={at=>at ? point(block.id,at) : setFocus(undefined)} add={value=>{if (empty) own(play.blocks);canvas.add(value);}}/>;
      case "tool":return <ToolBlock block={block} {...props}/>;
    }
  }
  const expand=(block:Block)=>block.type==="loan" ? ()=>openLoan(loanOf(block)) : block.type==="exit" ? ()=>openExit(orderOf(block)) : block.type==="plan" ? ()=>openPlan(planOf(block)) :
    block.type==="market" ? openMarket : block.type==="token" || block.type==="swap" ? ()=>openToken(block.asset) : undefined;
  return <div ref={area} className="canvas-area">
      <h1 className="visually-hidden">{t("Bảng AI","AI canvas")}</h1>
      {opening && <header className="opening">
        <p className="opening-ask"><span className="visually-hidden">{play.full}</span><span aria-hidden="true">{play.words}<i/></span></p>
        <div><span>{t("Ví dụ","Examples")}</span><Pills label={t("Ví dụ","Examples")} value={play.n} options={play.names.map((name,i)=>[i,name] as const)} pick={n=>{if (!empty) canvas.clear();setMine(false);play.pick(n);}}/>
          {example && <button type="button" onClick={play.toggle} aria-label={play.playing ? t("Dừng ví dụ","Pause examples") : t("Chạy ví dụ","Play examples")}><ControlIcon name={play.playing ? "pause" : "play"} size={16}/></button>}</div></header>}
      <section className="board" data-opening={opening} aria-label={t("Các khối","Blocks")} aria-busy={busy}>
        {shown.map(item=>{const {block,assumed,touched}=item;return <article key={block.id} id={"block-"+block.id} className="block" data-type={block.type} data-wide={wide.has(block.id)} data-focus={focus===block.id}>
          <i key={touched} className="block-flash" aria-hidden="true"/>
          <header><h2>{named(block.title) || t("Thị trường","Markets")}</h2>{assumed && <span title={t("Bạn chưa nói con số này. Kéo để đổi.","You did not give this figure. Drag to change it.")}>{t("Số do AI chọn","AI picked figures")}</span>}
            {!empty || play.ready ? <div>
              <button type="button" aria-pressed={focus===block.id} disabled={busy} onClick={()=>point(block.id)} aria-label={t("Sửa bằng lời: ","Edit by chat: ")+named(block.title)} title={t("Sửa bằng lời","Edit by chat")}><ControlIcon name="chat" size={17}/></button>
              {expand(block) && <button type="button" onClick={expand(block)} aria-label={t("Mở rộng: ","Expand: ")+named(block.title)} title={t("Mở rộng","Expand")}><ControlIcon name="external" size={17}/></button>}
              {!empty && <button type="button" disabled={busy} onClick={()=>remove(block.id)} aria-label={t("Bỏ: ","Remove: ")+named(block.title)} title={t("Bỏ","Remove")}><ControlIcon name="close" size={17}/></button>}</div> : null}</header>
          {inside(item)}</article>;})}
        {example && play.waiting.map(b=><div key={b.id} className="block block-ghost" data-type={b.type} data-wide={play.waiting.length===1 && !play.blocks.length} aria-hidden="true"><i/><i/><i/></div>)}
        {busy && (coming || empty) && <div className="block block-ghost" data-type={coming} data-wide="true" aria-hidden="true"><i/><i/><i/></div>}
      </section>
  </div>;
}
