"use client";

import { useState } from "react";
import { startLoan, type Loan } from "@/lib/sim/loan";
import { hear, type Trouble } from "@/lib/sim/sentence";
import { startOrder, valid, type Order } from "@/lib/exit/exit";
import * as wayOut from "@/lib/exit/sentence";
import { Canvas } from "./canvas/Canvas";
import { useCanvas } from "./canvas/useCanvas";
import { Exit } from "./exit/Exit";
import { Room } from "./sim/Room";
import { Stage } from "./stage/Stage";
import { StrategyBoard } from "./strategy/StrategyBoard";
import { useStrategy, type StrategyOptions } from "./strategy/useStrategy";

export type View="canvas"|"stage"|"studio"|"sim"|"exit";
const paths={canvas:"/",stage:"/sign",studio:"/studio",sim:"/sim",exit:"/exit"};

/** The canvas is home. A block opens at full size in its room, and a plan opens where it can be signed. */
export function Workspace({view,...options}:{view:View}&Omit<StrategyOptions,"openStudio">) {
  const [at,setAt]=useState(view);
  const [home,setHome]=useState<"canvas"|"stage">("canvas");
  const [loan,setLoan]=useState(startLoan);
  const [trouble,setTrouble]=useState<Trouble>();
  const [order,setOrder]=useState(startOrder);
  const [puzzle,setPuzzle]=useState<wayOut.Trouble>();
  const canvas=useCanvas({smart:options.providers.includes("deepseek"),live:options.startWithMarket,active:at==="canvas"});
  function go(next:View) {
    if (at==="canvas" || at==="stage") setHome(at);
    setAt(next);
    window.history.replaceState(null,"",paths[next]);
    window.scrollTo(0,0);
  }
  function openRoom(text?:string,known?:Loan) {
    const heard=text ? hear(text,startLoan) : undefined;
    if (heard && "loan" in heard) setLoan(heard.loan);
    else if (known) setLoan(known);
    setTrouble(heard && "trouble" in heard ? heard.trouble : undefined);
    go("sim");
  }
  function openExit(text?:string,known?:Partial<Order>) {
    const heard=text ? wayOut.hear(text,startOrder) : undefined, next={...order,...known};
    if (heard && "order" in heard) setOrder(heard.order);
    else if (known && valid(next)) setOrder(next);
    setPuzzle(heard && "trouble" in heard ? heard.trouble : undefined);
    go("exit");
  }
  const model=useStrategy({...options,openStudio:()=>{if (at!=="studio") go("studio");}});
  switch(at) {
    case "studio":return <StrategyBoard model={model} openStage={()=>go("stage")} openExit={openExit}/>;
    case "sim":return <Room loan={loan} setLoan={setLoan} trouble={trouble} setTrouble={setTrouble} live={options.startWithMarket}
      openStage={()=>go(home)} openStudio={()=>go("studio")} openExit={()=>go("exit")}/>;
    case "exit":return <Exit order={order} setOrder={setOrder} trouble={puzzle} setTrouble={setPuzzle} live={options.startWithMarket}
      openStage={()=>go(home)} openStudio={()=>go("studio")} openRoom={()=>openRoom()}/>;
    case "stage":return <Stage model={model} live={options.startWithMarket} openHome={()=>go("canvas")} openStudio={()=>go("studio")} openRoom={openRoom} openExit={openExit}/>;
    default:return <Canvas canvas={canvas} openLoan={next=>openRoom(undefined,next)} openExit={next=>openExit(undefined,next)}
      openPlan={plan=>{model.open(plan);go("stage");}}/>;
  }
}
