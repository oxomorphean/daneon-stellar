import { useEffect, useRef } from "react";
import { useLanguage } from "@/lib/language";
import { checkBlock } from "@/lib/canvas/blocks";
import type { Token } from "@/lib/trade/tokens";
import { ControlIcon } from "../strategy/ControlIcon";
import { CompareBlock, ExitBlock, LoanBlock, MarketBlock, PlanBlock, PriceBlock, RatesBlock, SwapBlock, TokenBlock, tokenBlocks, ToolBlock } from "./blocks";
import type { Opening } from "./scenes";
import { show } from "./parts";
import { StrategyBlock } from "./Strategy";
import { WalletBlock } from "./Wallet";
import { named as nameIn, type CanvasModel, type Draft, type Item, type Step } from "./useCanvas";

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

const reach=(id:string)=>document.getElementById("block-"+id)?.scrollIntoView({block:"start",behavior:matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth"});

export function Canvas({canvas,opening:{play,example,bare,own,remove},openPortfolio}:{canvas:CanvasModel;opening:Opening;openPortfolio:()=>void}) {
  const {t}=useLanguage(), {items,busy,coming,focus,step,setFocus,market,change}=canvas;
  const empty=!items.length;
  function point(id:string,at?:Step) { if (example) own(play.blocks);setFocus(focus===id && !at ? undefined : id,at);document.getElementById("ask")?.focus({preventScroll:true}); }
  // The first new block of an answer is brought into view when it lands below the fold.
  const known=useRef(new Set<string>()), moved=useRef(false);
  useEffect(()=>{
    const made=items.find(i=>!known.current.has(i.block.id))?.block.id;
    known.current=new Set(items.map(i=>i.block.id));
    if (!busy) { moved.current=false;return; }
    if (!made || moved.current) return;
    moved.current=true;
    if ((document.getElementById("block-"+made)?.getBoundingClientRect().top??0)>innerHeight*.5) reach(made);
  },[items,busy]);
  // So is one that a sample brings in under the first.
  const last=example && play.blocks.length>1 ? play.blocks.at(-1)!.id : undefined;
  useEffect(()=>{ if (last) reach(last); },[last]);
  /** Blocks asked for from another block join the board, and the view moves to them. */
  function grow(...values:Draft[]) {
    if (empty) own(play.blocks);
    canvas.add(...values);
    setTimeout(()=>reach(values[0].id),60);
  }
  const openToken=(asset:Token)=>grow(...tokenBlocks(asset,t));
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
      case "exit":return <ExitBlock block={block} {...props} add={grow}/>;
      case "compare":return <CompareBlock block={block} {...props}/>;
      case "price":return <PriceBlock block={block} {...props}/>;
      case "rates":return <RatesBlock block={block} {...props}/>;
      case "plan":return <PlanBlock block={block} {...props} openPortfolio={openPortfolio}/>;
      case "wallet":return <WalletBlock block={block} read={canvas.wallets[block.wallet]} refresh={()=>void canvas.readWallet(block.wallet,canvas.wallets[block.wallet].address)} change={props.change} add={grow}/>;
      case "market":return <MarketBlock block={block} {...props} open={openToken}/>;
      case "token":return <TokenBlock block={block} {...props}/>;
      case "swap":return <SwapBlock key={block.asset+block.side} block={block} {...props} portfolio={openPortfolio}/>;
      case "strategy":return <StrategyBlock sample={example} openPortfolio={openPortfolio} block={block} before={before} {...props} step={focus===block.id ? step?.id : undefined} pick={at=>at ? point(block.id,at) : setFocus(undefined)} own={()=>{if (empty) own(play.blocks);}} demo={example ? play.ran : undefined} add={grow}/>;
      case "tool":return <ToolBlock block={block} {...props}/>;
    }
  }
  return <div className="canvas-area">
      <h1 className="visually-hidden">{t("Bảng AI","AI canvas")}</h1>
      {!bare && <section className="board" aria-label={t("Các khối","Blocks")} aria-busy={busy}>
        {shown.map(item=>{const {block,assumed,touched}=item;return <article key={block.id} id={"block-"+block.id} className="block" data-type={block.type} data-wide={wide.has(block.id)} data-focus={focus===block.id}>
          <i key={touched} className="block-flash" aria-hidden="true"/>
          <header><h2>{named(block.title) || t("Thị trường","Markets")}</h2>{block.type==="strategy" && <small>{show(block.amount)+" "+block.asset+" · "+block.days+t(" ngày","d")+(block.legs.some(l=>l.kind==="supply") ? " · Blend" : "")}</small>}{assumed && <span title={t("Giá trị mặc định do AI đặt. Kéo để đổi.","Default set by AI. Drag to change it.")}>{t("Giả định của AI","AI assumption")}</span>}
            {!empty || play.resting ? <div>
              <button type="button" aria-pressed={focus===block.id} disabled={busy} onClick={()=>point(block.id)} aria-label={t("Sửa với AI: ","Edit with AI: ")+named(block.title)} title={t("Sửa với AI","Edit with AI")}><ControlIcon name="chat" size={17}/></button>
              {!empty && <button type="button" disabled={busy} onClick={()=>remove(block.id)} aria-label={t("Bỏ: ","Remove: ")+named(block.title)} title={t("Bỏ","Remove")}><ControlIcon name="close" size={17}/></button>}</div> : null}</header>
          {inside(item)}</article>;})}
        {example && play.coming && <div className="block block-ghost" data-type={play.coming.type} data-wide="true" aria-hidden="true"><i/><i/><i/></div>}
        {busy && (coming || empty) && <div className="block block-ghost" data-type={coming} data-wide="true" aria-hidden="true"><i/><i/><i/></div>}
      </section>}
  </div>;
}
