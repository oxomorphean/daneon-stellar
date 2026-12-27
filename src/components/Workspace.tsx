"use client";

import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import { useLanguage } from "@/lib/language";
import type { ExitAsset } from "@/lib/market/types";
import { startLoan, type Loan } from "@/lib/sim/loan";
import { hear, type Trouble } from "@/lib/sim/sentence";
import { startOrder, valid, type Order } from "@/lib/exit/exit";
import * as wayOut from "@/lib/exit/sentence";
import type { Plan } from "@/lib/strategy/schema";
import { findToken, type Token } from "@/lib/trade/tokens";
import { Canvas } from "./canvas/Canvas";
import { useCanvas } from "./canvas/useCanvas";
import { Exit } from "./exit/Exit";
import { AccountProvider, type Signing } from "./wallet/Account";
import { Shell, type Tab } from "./Shell";
import { Room } from "./sim/Room";
import { Stage } from "./stage/Stage";
import { StrategyBoard } from "./strategy/StrategyBoard";
import { useStrategy, type StrategyOptions } from "./strategy/useStrategy";
import { EarnPage } from "./trade/EarnPage";
import { MarketPage } from "./trade/Market";
import { PortfolioPage } from "./trade/PortfolioPage";
import { TradePage } from "./trade/TradePage";

type Room="stage"|"studio"|"sim"|"exit";
const rooms:Record<string,Tab|Room>={"":"canvas",market:"market",trade:"trade",earn:"earn",portfolio:"portfolio",sign:"stage",studio:"studio",sim:"sim",exit:"exit"};
/** The address bar decides the page, so links, Back and reload all agree. */
export function place(path:string):{at:Tab|Room;token?:Token} {
  const [,page="",code=""]=path.split("/"), token=findToken(code);
  return {at:Object.hasOwn(rooms,page) ? rooms[page] : "canvas",...(token && token!=="USDC" && {token})};
}

type Options=Omit<StrategyOptions,"openStudio">;
export function Workspace({signing,...options}:Options & {signing:Signing}) {
  return <AccountProvider signing={signing}><Pages {...options}/></AccountProvider>;
}
function Pages(options:Options) {
  const {t,locale}=useLanguage(), {at,token:named}=place(usePathname());
  const [home,setHome]=useState("/"), [last,setLast]=useState<Token>("XLM");
  const [loan,setLoan]=useState(startLoan), [trouble,setTrouble]=useState<Trouble>();
  const [order,setOrder]=useState(startOrder), [puzzle,setPuzzle]=useState<wayOut.Trouble>();
  const token=at==="trade" ? named??"XLM" : last;
  if (token!==last) setLast(token);
  const canvas=useCanvas({smart:options.providers.includes("deepseek"),live:options.startWithMarket,active:!["stage","studio","sim","exit"].includes(at)});
  function go(path:string) {
    const here=window.location.pathname;
    if (path===here) return;
    if (!["studio","sim","exit"].includes(at)) setHome(here);
    window.history.pushState(null,"",path);
    window.scrollTo(0,0);
  }
  function openRoom(text?:string,known?:Loan) {
    const heard=text ? hear(text,startLoan) : undefined;
    if (heard && "loan" in heard) setLoan(heard.loan);
    else if (known) setLoan(known);
    setTrouble(heard && "trouble" in heard ? heard.trouble : undefined);
    go("/sim");
  }
  function openExit(text?:string,known?:Partial<Order>) {
    const heard=text ? wayOut.hear(text,startOrder) : undefined, next={...order,...known};
    if (heard && "order" in heard) setOrder(heard.order);
    else if (known && valid(next)) setOrder(next);
    setPuzzle(heard && "trouble" in heard ? heard.trouble : undefined);
    go("/exit");
  }
  const model=useStrategy({...options,openStudio:()=>go("/studio")});
  const openPlan=(plan:Plan)=>{model.open(plan);go("/sign");}, openToken=(code:Token)=>go("/trade/"+code), openPortfolio=()=>go("/portfolio");
  const title={canvas:"AI",market:t("Thị trường","Markets"),trade:token,earn:t("Sinh lãi","Earn"),portfolio:t("Danh mục","Portfolio"),stage:t("Kế hoạch","Plan"),studio:t("Phân tích","Analysis"),sim:t("Mô phỏng","Simulator"),exit:t("Đường thoát","Exit check")}[at];
  useEffect(()=>{ document.title=title+" · DaNeon"; },[title,locale]);
  switch(at) {
    case "studio":return <StrategyBoard model={model} openStage={()=>go("/sign")} openExit={openExit}/>;
    case "sim":return <Room loan={loan} setLoan={setLoan} trouble={trouble} setTrouble={setTrouble} live={options.startWithMarket}
      openStage={()=>go(home)} openStudio={()=>go("/studio")} openExit={()=>go("/exit")}/>;
    case "exit":return <Exit order={order} setOrder={setOrder} trouble={puzzle} setTrouble={setPuzzle} live={options.startWithMarket}
      openStage={()=>go(home)} openStudio={()=>go("/studio")} openRoom={()=>openRoom()}/>;
    case "stage":return <Stage model={model} live={options.startWithMarket} openHome={()=>go("/")} openStudio={()=>go("/studio")} openRoom={openRoom} openExit={openExit}/>;
  }
  return <Shell tab={at} token={token} go={go} canvas={canvas}>
    {at==="market" ? <MarketPage open={openToken}/> :
      at==="trade" ? <TradePage key={token} asset={token} open={openToken} portfolio={openPortfolio} openExit={(asset:ExitAsset)=>openExit(undefined,{asset})}/> :
      at==="earn" ? <EarnPage open={openToken} portfolio={openPortfolio} simulate={()=>openRoom()}/> :
      at==="portfolio" ? <PortfolioPage canvas={canvas} open={openToken} toCanvas={()=>go("/")}/> :
      <Canvas canvas={canvas} openLoan={next=>openRoom(undefined,next)} openExit={next=>openExit(undefined,next)} openPlan={openPlan} openToken={openToken} openMarket={()=>go("/market")} openPortfolio={openPortfolio}/>}
  </Shell>;
}
