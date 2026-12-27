import { useEffect, useMemo, useState, type RefObject } from "react";
import { checkBlock, type Block } from "@/lib/canvas/blocks";
import type { Translate } from "@/lib/language";

type Patch=Record<string,object>;
/** One sentence and what it does. `move` drags a figure of the first block. `edit` rewrites blocks and keeps the old ones to compare. */
type Act={ask:string;move?:readonly [from:number,to:number];edit?:Patch};
export type Scene={name:string;ask:string;blocks:Block[];acts:Act[]};
export function scenes(t:Translate):Scene[] {
  const usdc={unit:"USDC"}, pc={unit:"%"};
  const trade=(stop:number)=>[{key:"von",label:t("Vốn vào","Size"),value:500,min:50,max:5000,step:50,...usdc},{key:"cat",label:t("Cắt lỗ","Stop"),value:stop,min:1,max:50,step:1,...pc},{key:"chot",label:t("Chốt lời","Target"),value:30,min:1,max:100,step:1,...pc}];
  const leg=(id:string,kind:string,...from:[string,number][])=>({id,kind,from:from.map(([id,share])=>({id,share}))});
  const yields=(ltv:number,pair:number)=>[leg("lend","supply",["wallet",80]),leg("loan","borrow",["lend",ltv]),leg("pair","pool",["loan",pair],["wallet",20]),leg("cash","keep",["loan",100-pair])];
  const neutral=(ltv:number,side:number)=>[leg("lend","supply",["wallet",60]),leg("loan","borrow",["lend",ltv]),leg("pair","pool",["loan",100],["wallet",side]),leg("cash","keep",["wallet",40-side])];
  const loop=[leg("lend","supply",["wallet",100]),leg("loan","borrow",["lend",50]),leg("more","buy",["loan",100]),leg("again","supply",["more",100]),leg("last","borrow",["again",40])];
  const short=(ltv:number)=>[leg("lend","supply",["wallet",80]),leg("loan","borrow",["lend",ltv]),leg("sold","buy",["loan",100]),leg("cash","keep",["sold",100]),leg("spare","keep",["wallet",20])];
  const desk=(id:string,title:string,amount:number,asset:string,legs:object[])=>[checkBlock({id,type:"strategy",title,wide:true,amount,asset,legs})];
  return [
    {name:t("Trung hòa giá","Price neutral"),ask:t("Có 2,000 USDC, làm thanh khoản mà không ngại giá XLM","Provide liquidity with 2,000 USDC, without betting on XLM"),
      blocks:desk("ex_neutral",t("Thanh khoản trung hòa giá","Price-neutral liquidity"),2000,"USDC",neutral(50,30)),
      acts:[{ask:t("XLM rơi 45% thì sao?","What if XLM falls 45%?"),move:[0,-45]},{ask:t("Còn nếu tăng 60%?","And if it rises 60%?"),move:[-45,60]},{ask:t("Giảm vay một nửa","Halve the loan"),edit:{ex_neutral:{legs:neutral(25,15)}}}]},
    {name:t("Vay làm thanh khoản","Borrow and pool"),ask:t("Thế chấp XLM, vay USDC, đưa một nửa vào pool","Post XLM, borrow USDC, put half in the pool"),
      blocks:desk("ex_pool",t("Vay để làm thanh khoản","Borrow to provide liquidity"),10_000,"XLM",yields(45,50)),
      acts:[{ask:t("XLM rơi 45% thì sao?","What if XLM falls 45%?"),move:[0,-45]},{ask:t("Sửa lại cho trụ được","Rework it to survive that"),edit:{ex_pool:{legs:yields(25,70)}}}]},
    {name:t("Đòn bẩy","Leverage"),ask:t("Vay vòng để tăng đòn bẩy XLM","Loop a loan to lever up on XLM"),
      blocks:desk("ex_loop",t("Vay vòng XLM","Looped XLM"),10_000,"XLM",loop),
      acts:[{ask:t("XLM rơi 40% thì sao?","What if XLM falls 40%?"),move:[0,-40]},{ask:t("Bỏ vòng hai, chỉ vay 30%","Drop the second loop, borrow 30%"),edit:{ex_loop:{legs:[loop[0],leg("loan","borrow",["lend",30]),loop[2]]}}}]},
    {name:t("Bán khống","Short"),ask:t("Bán khống XLM với 1,000 USDC","Short XLM with 1,000 USDC"),
      blocks:desk("ex_short",t("Bán khống XLM","Short XLM"),1000,"USDC",short(35)),
      acts:[{ask:t("XLM rơi 30% thì lãi bao nhiêu?","What do I make if XLM falls 30%?"),move:[0,-30]},{ask:t("Vay mạnh hơn, 55%","Push the loan to 55%"),edit:{ex_short:{legs:short(55)}}}]},
    {name:t("Vào lệnh","Trade"),ask:t("Vào AQUA 500 USDC, cắt lỗ 10%, chốt lời 30%","Enter AQUA with 500 USDC, stop 10%, target 30%"),
      blocks:[{id:"ex_chart",type:"token",title:"AQUA / USDC",wide:true,asset:"AQUA",frame:"4h"},
        {id:"ex_risk",type:"tool",title:t("Lãi và lỗ","Reward and risk"),inputs:trade(10),outputs:[{label:t("Lãi trên rủi ro","Reward to risk"),expr:"chot/cat",unit:t("lần","×")},{label:t("Lãi khi chốt","Gain at target"),expr:"von*chot/100",...usdc},{label:t("Lỗ khi cắt","Loss at stop"),expr:"von*cat/100",...usdc}]},
        {id:"ex_swap",type:"swap",title:t("Mua AQUA","Buy AQUA"),asset:"AQUA",amount:500}].map(checkBlock),
      acts:[{ask:t("Cắt lỗ 5% thôi","Tighten the stop to 5%"),edit:{ex_risk:{inputs:trade(5)}}}]},
  ];
}

/** What is on screen at one moment. `rest` marks a pause that waits for the reader. `edited` names the blocks a sentence rewrote. */
export type Frame={ms:number;words:string;count:number;patch:Patch;edited?:Patch;rest?:boolean};
export function script({ask,blocks,acts}:Scene):Frame[] {
  const last=blocks.length, first=blocks[0].id, frames:Frame[]=[];
  let now:Omit<Frame,"ms">={words:"",count:0,patch:{}};
  const add=(ms:number,next:Partial<Frame>={})=>{ const {rest,...kept}={...now,...next};now=kept;frames.push({ms,...kept,...(rest && {rest})}); };
  const type=(words:string)=>{ for (let i=2;i<words.length+2;i+=2) add(38,{words:words.slice(0,i)}); };
  type(ask);add(500);
  for (let count=1;count<=last;count++) add(count<last ? 420 : 4600,{count,...(count===last && {rest:true})});
  for (const {ask:words,move,edit} of acts) {
    type(words);add(300);
    if (move) for (let i=1,steps=Math.min(50,Math.abs(move[1]-move[0]));i<=steps;i++) add(34,{patch:{...now.patch,[first]:{...now.patch[first],shock:Math.round(move[0]+(move[1]-move[0])*i/steps)}}});
    if (edit) add(300,{edited:{...now.patch},patch:Object.fromEntries([...new Set([...Object.keys(now.patch),...Object.keys(edit)])].map(id=>[id,{...now.patch[id],...edit[id]}]))});
    add(edit ? 6500 : 3200,{rest:true});
  }
  return frames;
}

/** Plays the examples in turn. It opens on a finished one, waits while someone is reading, typing or away, and stops once they take over. */
export function useScenes(t:Translate,on:boolean,area:RefObject<HTMLElement|null>) {
  const all=useMemo(()=>scenes(t).map(scene=>{const frames=script(scene);return {scene,frames,ready:frames.findIndex(f=>f.rest)};}),[t]);
  const [{n,f},go]=useState({n:0,f:all[0].ready}), [mode,setMode]=useState<"loop"|"once"|"off">("loop");
  const {scene,frames,ready}=all[n], frame=frames[Math.min(f,frames.length-1)], end=f>=frames.length-1, playing=mode==="loop" || mode==="once" && !end;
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
      else go(end ? {n:(n+1)%all.length,f:0} : {n,f:f+1});
    };
    timer=setTimeout(step,frame.ms);
    return ()=>clearTimeout(timer);
  },[on,playing,frame,ready,end,n,f,all.length,area]);
  const blocks=useMemo(()=>scene.blocks.slice(0,frame.count).map(b=>({...b,...frame.patch[b.id]}) as Block),[scene,frame.count,frame.patch]);
  const before=useMemo(()=>new Map(frame.edited && scene.blocks.map(b=>[b.id,{...b,...frame.edited![b.id]} as Block])),[scene,frame.edited]);
  return {names:all.map(v=>v.scene.name),n,playing,toggle:()=>setMode(playing ? "off" : "loop"),words:frame.words,full:scene.ask,ready:frame.count===scene.blocks.length,waiting:scene.blocks.slice(frame.count),blocks,before,
    pick:(next:number)=>{setMode("once");go({n:next,f:0});}};
}
