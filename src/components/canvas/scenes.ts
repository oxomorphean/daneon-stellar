import { useEffect, useMemo, useState, type RefObject } from "react";
import { checkBlock, type Block } from "@/lib/canvas/blocks";
import { useLanguage, type Translate } from "@/lib/language";
import type { CanvasModel } from "./useCanvas";

type Patch=Record<string,object>;
/** One sentence and what it does. `move` drags a figure of the first block. `edit` rewrites blocks and keeps the old ones to compare. */
type Act={ask:string;move?:readonly [from:number,to:number];edit?:Patch;/** Plays the steps of the first block. */run?:number};
export type Scene={name:string;ask:string;blocks:Block[];acts:Act[]};
export function scenes(t:Translate):Scene[] {
  const leg=(id:string,kind:string,...from:[string,number][])=>({id,kind,from:from.map(([id,share])=>({id,share}))}), to=(token:string,l:object,times?:number)=>({...l,to:token,...(times && {times})});
  const basket=(btc:number,eth:number,ltv:number)=>[to("BTC",leg("btc","buy",["wallet",btc])),to("ETH",leg("eth","buy",["wallet",eth])),leg("lend","supply",["wallet",40]),leg("loan","borrow",["lend",ltv]),leg("hedge","buy",["loan",100]),to("AQUA",leg("aqua","dca",["wallet",10]),12),leg("cash","keep",["wallet",50-btc-eth])];
  const cover=(ltv:number)=>[leg("sell","buy",["wallet",50]),leg("lend","supply",["sell",100]),leg("loan","borrow",["lend",ltv]),leg("short","buy",["loan",100]),leg("cash","keep",["wallet",50])];
  const desk=(id:string,title:string,amount:number,asset:string,legs:object[])=>[checkBlock({id,type:"strategy",title,wide:true,amount,asset,legs})];
  const stress=(shock:number,from=0,of=t("thị trường","market")):Act=>({ask:"Stress test "+of+" "+(shock<0 ? "\u2212" : "+")+Math.abs(shock)+"%",move:[from,shock]});
  const batch=(run:number):Act=>({ask:t("Chạy batch","Run batch"),run});
  return [
    {name:t("Rổ BTC / ETH","BTC / ETH basket"),ask:t("Rổ BTC, ETH, DCA AQUA, hedge short XLM, vốn 5,000 USDC","BTC, ETH and AQUA DCA, hedged with an XLM short, 5,000 USDC"),
      blocks:desk("ex_basket",t("Rổ BTC / ETH có hedge","Hedged BTC / ETH basket"),5000,"USDC",basket(25,15,40)),
      acts:[stress(-35),{ask:t("Tăng hedge, LTV 60%","Raise the hedge, 60% LTV"),edit:{ex_basket:{legs:basket(25,15,60)}}},batch(7)]},
    {name:t("Hedge XLM","XLM hedge"),ask:t("Bán nửa, short XLM trên Blend, vốn 100 XLM","Sell half, short XLM on Blend, 100 XLM"),
      blocks:desk("ex_cover",t("Hedge túi XLM","Hedged XLM bag"),100,"XLM",cover(45)),
      acts:[stress(-40,0,"XLM"),{ask:t("Hạ LTV còn 25%","Cut LTV to 25%"),edit:{ex_cover:{legs:cover(25)}}}]},
    {name:t("Thoát USDY","Exit USDY"),ask:t("Thoát 10,000 USDY, lỗ tối đa 1%","Exit 10,000 USDY, 1% loss at most"),
      blocks:[{id:"ex_exit",type:"exit",title:t("Thoát 10,000 USDY","Exit 10,000 USDY"),wide:true,asset:"USDY",amount:10_000,limit:1},
        {id:"ex_peers",type:"compare",title:t("Chi phí thoát token kho bạc","Exit cost, treasury tokens"),wide:true,assets:["USDY","USTRY","CETES"],amount:10_000}].map(checkBlock),
      acts:[{ask:t("Nới ngưỡng lỗ lên 5%","Raise the loss limit to 5%"),edit:{ex_exit:{limit:5}}}]},
  ];
}

/** One request in the sample session. Without `to` it is still being worked on. */
export type Entry={ask:string;from?:Patch;to?:Patch;ran?:number};
/** What is on screen at one moment. `rest` marks a pause that waits for the reader. `edited` names the blocks a request rewrote. */
export type Frame={ms:number;log:Entry[];count:number;patch:Patch;edited?:Patch;/** Steps already run. */ran?:number;rest?:boolean};
export function script({ask,blocks,acts}:Scene):Frame[] {
  const last=blocks.length, first=blocks[0].id, frames:Frame[]=[];
  let now:Omit<Frame,"ms">={log:[{ask}],count:0,patch:{}};
  const add=(ms:number,next:Partial<Frame>={})=>{ const {rest,...kept}={...now,...next};now=kept;frames.push({ms,...kept,...(rest && {rest})}); };
  add(700);
  for (let count=1;count<=last;count++) add(count<last ? 420 : 4600,{count,...(count===last && {rest:true,log:[{ask,to:{}}]})});
  for (const {ask,move,edit,run} of acts) {
    const {log,patch:from}=now, reach=(patch:Patch)=>({patch,log:[...log,{ask,from,to:patch}]});
    add(800,{log:[...log,{ask}],edited:undefined,ran:undefined});
    if (move) for (let i=1,steps=Math.min(50,Math.abs(move[1]-move[0]));i<=steps;i++) add(34,reach({...from,[first]:{...from[first],shock:Math.round(move[0]+(move[1]-move[0])*i/steps)}}));
    if (edit) add(300,{edited:{...from},...reach(Object.fromEntries([...new Set([...Object.keys(from),...Object.keys(edit)])].map(id=>[id,{...from[id],...edit[id]}])))});
    if (run) for (let i=0;i<=run;i++) add(i<run ? 750 : 200,{ran:i,log:[...log,{ask,from,to:from,ran:i}]});
    add(edit || run ? 6500 : 3200,{rest:true});
  }
  return frames;
}

/** Plays one example through and rests on its last frame. It opens on a finished one, waits while someone is reading, typing or away, and stops once they take over. */
export function useScenes(t:Translate,on:boolean,area:RefObject<HTMLElement|null>) {
  const all=useMemo(()=>scenes(t).map(scene=>{const frames=script(scene);return {scene,frames,ready:frames.findIndex(f=>f.rest)};}),[t]);
  const [{n,f},go]=useState({n:0,f:all[0].ready}), [mode,setMode]=useState<"once"|"off">("once");
  const {scene,frames,ready}=all[n], frame=frames[Math.min(f,frames.length-1)], end=f>=frames.length-1, playing=mode==="once" && !end;
  useEffect(()=>{
    if (!on || (frame.rest && !playing)) return;
    const still=matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (still) {
      if (f>=ready) return;
      const timer=setTimeout(()=>go({n,f:ready}));
      return ()=>clearTimeout(timer);
    }
    let timer:ReturnType<typeof setTimeout>;
    const step=()=>{
      if (frame.rest && (document.hidden || document.activeElement?.id==="ask" || area.current?.matches(":hover, :focus-within"))) timer=setTimeout(step,900);
      else if (!end) go({n,f:f+1});
    };
    timer=setTimeout(step,frame.ms);
    return ()=>clearTimeout(timer);
  },[on,playing,frame,ready,end,n,f,area]);
  const blocks=useMemo(()=>scene.blocks.slice(0,frame.count).map(b=>({...b,...frame.patch[b.id]}) as Block),[scene,frame.count,frame.patch]);
  const before=useMemo(()=>new Map(frame.edited && scene.blocks.map(b=>[b.id,{...b,...frame.edited![b.id]} as Block])),[scene,frame.edited]);
  return {names:all.map(v=>v.scene.name),n,playing,over:end,toggle:()=>setMode(playing ? "off" : "once"),log:frame.log,all:scene.blocks,ready:frame.count===scene.blocks.length,waiting:scene.blocks.slice(frame.count),blocks,before,ran:frame.ran,
    pick:(next:number)=>{setMode("once");go({n:next,f:0});}};
}

export type Play=ReturnType<typeof useScenes>;
/** The home page opens on an example. Once touched, its blocks belong to the person. */
export function useOpening(canvas:CanvasModel,home:boolean,area:RefObject<HTMLElement|null>) {
  const {t}=useLanguage(), {items,turns,busy}=canvas, [mine,setMine]=useState(false), empty=!items.length, example=empty && !busy;
  const play=useScenes(t,home && example,area);
  return {play,example,open:!busy && (empty || mine && !turns.length),
    own:(blocks:Block[])=>{setMine(true);canvas.adopt(blocks);},
    pick:(n:number)=>{if (!empty) canvas.clear();setMine(false);play.pick(n);}};
}
export type Opening=ReturnType<typeof useOpening>;
