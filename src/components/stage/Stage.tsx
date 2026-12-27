import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type FormEvent } from "react";
import { Brand, LanguageSelect } from "../Brand";
import { balance, deriveStrategyRunStatus } from "@/lib/demo/ledger";
import { formatted, units } from "@/lib/payments/amount";
import { signingGroups } from "@/lib/settlement/groups";
import { explorerLink } from "@/lib/settlement/testnet";
import { money, type FlowNode } from "@/lib/strategy/compiler";
import { parseOffline } from "@/lib/strategy/offline";
import { asksAboutExit } from "@/lib/exit/sentence";
import { asksAboutLoan } from "@/lib/sim/sentence";
import { arrange, keptIn, movesMoney, moving } from "@/lib/strategy/scene";
import { Checkout, type NetworkProgress } from "../strategy/Checkout";
import { ControlIcon } from "../strategy/ControlIcon";
import { demoMessage } from "../strategy/demoCopy";
import { DemoPortfolio, WalletButton } from "../strategy/DemoPortfolio";
import type { StrategyModel } from "../strategy/useStrategy";
import type { OpenExit } from "../exit/Exit";
import { ForecastLine, ForecastPanel, useForecast, useForecastCopy } from "../forecast/Forecast";
import { coins } from "../sim/format";
import { HoldToSign } from "./HoldToSign";
import { Sentence } from "./Sentence";
import { createSunlight, toneFor, type Light, type Progress } from "./sunlight";
import { useSpeech } from "./useSpeech";
import { useAccount } from "../wallet/Account";

const loans=[
  {vi:"Thế chấp 10000 XLM, vay 40% giữ USDC, giá rơi 30% thì sao?",en:"Put up 10000 XLM as collateral, borrow 40% and keep USDC. What if XLM falls 30%?",label:["Vay USDC, XLM rơi 30%","Borrow USDC, XLM falls 30%"]},
  {vi:"Thế chấp 10000 XLM, vay 50% mua thêm XLM, lặp 3 vòng, giá rơi 20% thì sao?",en:"Put up 10000 XLM as collateral, borrow 50% to buy more XLM, 3 loops. What if XLM falls 20%?",label:["Đòn bẩy XLM 3 vòng","Loop XLM 3 times"]},
] as const;
const wayOut={vi:"Mua 5000 USDC SHX rồi bán lại thì mất bao nhiêu?",en:"If I buy 5000 USDC of SHX and sell it back, what do I lose?",label:["Mua SHX, thoát ra mất bao nhiêu","Buy SHX, what does it cost to exit"]} as const;
// Live prices fill the gaps. Without them the sentence has to carry its own.
const split={label:["Gửi Blend và mua XLM","Lend on Blend, buy XLM"],
  live:{vi:"Có 1000 USDC, gửi 60% vào Blend trong 90 ngày, đổi 25% sang XLM và giữ phần còn lại.",en:"With 1000 USDC, lend 60% on Blend for 90 days, swap 25% to XLM and keep the rest."},
  fixed:{vi:"Có 1000 USDC, gửi 60% vào Blend với lãi suất 5% trong 90 ngày, đổi 25% sang XLM với tỷ giá 8.6 XLM mỗi USDC và giữ phần còn lại.",
    en:"With 1000 USDC, lend 60% on Blend at 5% APR for 90 days, swap 25% to XLM at 8.6 XLM per USDC and keep the rest."}} as const;
const reducedMotion="(prefers-reduced-motion: reduce)";

function shareOf(value:bigint|undefined,capital:bigint) {
  return value===undefined || !capital ? 0 : Math.max(0,Number(value*1_000_000n/capital)/1_000_000);
}

export function Stage({model,live:prices,openHome,openStudio,openRoom,openExit}:{model:StrategyModel;live:boolean;openHome:()=>void;openStudio:()=>void;openRoom:(text?:string)=>void;openExit:OpenExit}) {
  const {t,copy,title,problem,locale,current,drawing,wallet,busy,text,setText,setError,setAnswer,data,execution,input,send,restart,history,travel,
    turns,answer:notice,error:failure,progress:step,firstIssue,runDisabled,locked,refresh,update,start,cancel,demoInput,
    portfolio,setPortfolio,openPortfolio,checkout,setCheckout}=model;
  const {settlement}=useAccount();
  const root=useRef<HTMLDivElement>(null), stage=useRef<HTMLDivElement>(null), canvas=useRef<HTMLCanvasElement>(null);
  const engine=useRef<ReturnType<typeof createSunlight>|null>(null);
  const [box,setBox]=useState({width:0,height:0,sceneWidth:0,sceneHeight:0,x:0,y:0});
  const [hot,setHot]=useState<number>();
  const [network,setNetwork]=useState<NetworkProgress>();
  const {plan,nodes}=drawing;
  const welcome=!current.generated && !current.changed;
  const live=network?.plan===current.plan ? network : undefined;
  const {run,operation,conflict,book}=wallet;
  const finished=!welcome && (live ? live.finished : !!run && deriveStrategyRunStatus(run)==="completed");
  const phase=welcome ? "welcome" : finished ? "done" : operation || live?.active.length ? "sign" : "plan";
  const speech=useSpeech(locale,heard=>{setText(heard);setError("");});

  const scene=useMemo(()=>welcome || !box.sceneWidth ? undefined : arrange(drawing,box.sceneWidth,box.sceneHeight),[welcome,drawing,box.sceneWidth,box.sceneHeight]);
  const completed=live ? 0 : run?.steps.length??0;
  const stateOf=useCallback((id:number):Progress=>live ? live.done.includes(id) ? "done" : live.active.includes(id) ? "active" : "waiting" :
    id<=completed ? "done" : operation?.id===id ? "active" : "waiting",[live,completed,operation?.id]);
  // What the wallet still holds after the steps that have settled.
  const left=nodes[0].children.reduce((sum,id)=>stateOf(id)==="done" && movesMoney(nodes[id]) ? sum-(nodes[id].input??0n) : sum,units(plan.capital));
  const kept=keptIn(drawing,0);
  const rays=useMemo(()=>{
    if (!welcome || !text.trim()) return [];
    try {
      const guess=parseOffline(text), total=units(guess.capital);
      let rest=1;
      return guess.steps.filter(s=>!s.parent && s.kind!=="reserve").map(s=>{
        const share=s.size.endsWith("%") ? Number(s.size.slice(0,-1))/100 : ["rest","equal"].includes(s.size) ? s.size==="rest" ? rest : 1/guess.steps.length : shareOf(units(s.size),total);
        rest=Math.max(0,rest-share);
        return Math.min(1,share);
      });
    } catch { return []; }
  },[welcome,text]);

  useLayoutEffect(()=>{
    const page=root.current, area=stage.current;
    if (!page || !area) return;
    const measure=()=>{
      const a=page.getBoundingClientRect(), b=area.getBoundingClientRect();
      // What the first screen has left once the words and the controls have their room.
      const frame=area.parentElement!.clientHeight, screen=parseFloat(getComputedStyle(page).minHeight) || window.innerHeight;
      const next={width:a.width,height:a.height,sceneWidth:b.width,sceneHeight:Math.max(330,Math.min(frame,screen-(a.height-frame))),x:b.left-a.left,y:b.top-a.top};
      setBox(old=>Object.keys(next).every(k=>Math.abs(old[k as keyof typeof old]-next[k as keyof typeof next])<.5) ? old : next);
    };
    const watch=new ResizeObserver(measure);
    watch.observe(page);watch.observe(area);watch.observe(area.parentElement!);
    measure();
    return ()=>watch.disconnect();
  },[]);
  useEffect(()=>{
    if (!canvas.current) return;
    const motion=window.matchMedia(reducedMotion);
    const begin=()=>{
      engine.current?.stop();
      engine.current=createSunlight(canvas.current!,motion.matches);
      setBox(old=>({...old}));
    };
    begin();
    motion.addEventListener("change",begin);
    return ()=>{motion.removeEventListener("change",begin);engine.current?.stop();engine.current=null;};
  },[]);
  useEffect(()=>{
    const holds=new Map<number,number>(), progress=new Map<number,Progress>(), capital=units(plan.capital);
    for (const node of nodes) {
      if (node.id) progress.set(node.id,stateOf(node.id));
      const spot=scene?.spots.find(s=>s.id===node.id);
      if (!spot) continue;
      // A disc shrinks by exactly what has flowed out of it.
      const out=moving(drawing,node.id).filter(id=>nodes[id].step!.kind!=="borrow" && stateOf(id)==="done")
        .reduce((sum,id)=>sum+shareOf(nodes[id].input,nodes[node.id].output??0n),0);
      holds.set(node.id,node.id ? spot.share*Math.max(0,1-out) : shareOf(left,capital));
    }
    const light:Light={mode:phase==="welcome" ? "welcome" : phase==="done" ? "done" : "plan",scene,offset:[box.x,box.y],holds,progress,rays,busy:busy || speech.listening,hot};
    engine.current?.resize(box.width,box.height);
    engine.current?.show(light,nodes.map(n=>n.parent+n.title).join("|"));
  },[box,scene,phase,drawing,nodes,plan.capital,stateOf,left,rays,busy,speech.listening,hot]);

  function say(event:FormEvent) {
    event.preventDefault();
    const words=text.trim();
    if (!words) { input.current?.focus();return; }
    if (asksAboutExit(words)) { setText("");openExit(words);return; }
    if (asksAboutLoan(words)) { setText("");openRoom(words);return; }
    if (!welcome) { void send(words);return; }
    // Without a stated balance, the sentence is about the money in the wallet.
    const own=book ? balance(book.inventory,"USDC") : 0n;
    const amount=/\b(USDC|XLM|EURC|DUSD|USDT)\b/i.test(words.replace(/(?:sang|to|vào|into)\s+\w+/giu,"")) || !own ? "" :
      locale==="vi" ? "Có "+formatted(own).replaceAll(",","")+" USDC, " : "With "+formatted(own).replaceAll(",","")+" USDC, ";
    void send(amount ? amount+words[0].toLowerCase()+words.slice(1) : words,{fresh:true});
  }
  function show() {
    const words=split[prices ? "live" : "fixed"][locale];
    setText(words);
    void send(words,{fresh:true,engine:"offline"});
  }
  async function again() {
    // Closing the finished run lets the same sentence be signed again as a new one.
    if (run && !live) await wallet.manage("close",wallet.raw);
    setNetwork(undefined);
    restart();
    requestAnimationFrame(()=>input.current?.focus({preventScroll:true}));
  }

  const estimate=useForecast(drawing,data.fees);
  const {after}=useForecastCopy();
  const available=book ? balance(book.inventory,plan.asset) : 0n;
  const short=!completed && !!book && available<units(plan.capital);
  const issue=firstIssue;
  const fault=wallet.issue??wallet.fault;
  const signatures=useMemo(()=>signingGroups(drawing),[drawing]);
  const missing=plan.steps.some(s=>!s.rate && ["lend","borrow","swap","pool","dca"].includes(s.kind));
  const trouble=conflict ? {text:t("Ví còn một lượt đang dở.","The wallet has an unfinished run."),label:t("Đóng lượt đó","Close it"),act:()=>void wallet.manage("close",wallet.raw)} :
    fault ? {text:demoMessage(fault,t),...(wallet.needsRefresh ? {label:t("Cập nhật giá","Refresh quote"),act:refresh} : {})} :
    short ? {text:t("Ví demo chỉ còn ","The demo wallet only has ")+money(available,plan.asset)+".",label:t("Làm mới ví, xóa lịch sử demo","Reset wallet and demo history"),act:()=>void wallet.manage("reset",wallet.raw)} :
    issue ? {text:(issue.id ? title(issue)+": " : "")+copy(issue.issue??"")+(missing ? t(". Điền vào dấu ? trong câu.",". Fill in the ? in the sentence.") : ".")} : undefined;
  const ready=!trouble && !!book && !runDisabled && !wallet.busy && !live;
  const latest=turns.at(-1), reply=latest?.drawn ? undefined : latest?.reply;
  const answer=failure ? "" : notice ? copy(notice) : !reply ? "" : typeof reply==="string" ? copy(reply) : reply[locale];
  const error=failure ? problem(failure) : "";
  const working=busy ? step==="market" ? t("Đang xem giá trên Stellar…","Checking prices on Stellar…") : t("Đang hiểu câu của bạn…","Working out your sentence…") : "";
  const at=live?.at??run?.steps.at(-1)?.at;
  const signed=signatures.groups.length;

  const about=(node:FlowNode)=>{
    const kind=node.step!.kind, rest=moving(drawing,node.id).length || node.children.length ? keptIn(drawing,node.id) : undefined;
    const later=estimate.steps[node.id-1]?.later;
    const interest=later && coins(later.amount,true)+" "+later.asset+(scene?.vertical ? " · "+later.days+t(" ngày"," days") : " "+after(later.days));
    const base=node.issue ? copy(node.issue) : node.input===undefined ? t("Chưa đủ thông tin","Needs more detail") :
      ["swap","dca","pool"].includes(kind) ? node.output===undefined ? t("Cần tỷ giá","Needs a rate") : coins(node.output,true)+" "+node.asset :
      kind==="lend" ? interest??t("Cần lãi suất","Needs a rate") : kind==="borrow" ? interest && scene?.vertical ? interest : t("Khoản nợ","Debt")+(interest ? ", "+interest : "") : "";
    return rest && rest>0n && node.output!==rest && kind!=="lend" ? base+t(", giữ ",", keep ")+money(rest,node.asset) : base;
  };
  const spotOf=(id:number)=>scene?.spots.find(s=>s.id===id);
  const sun=spotOf(0), small=!!sun && sun.r*Math.sqrt(shareOf(left,units(plan.capital)))<52;
  const composer=<form className="say" onSubmit={say} data-listening={speech.listening}>
    <label className="visually-hidden" htmlFor="say">{t("Câu của bạn","Your sentence")}</label>
    <textarea id="say" ref={input} rows={1} value={text} maxLength={750} disabled={busy || wallet.busy} enterKeyHint="send"
      placeholder={speech.listening ? t("Mình đang nghe…","Listening…") : welcome ? t("Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?","Borrow 40% against 10000 XLM. What if it falls 30%?") : t("Nói thêm để đổi. Ví dụ: giảm Blend còn 40%","Say more to change it. Try: set Blend to 40%")}
      onChange={event=>{setText(event.target.value);setError("");setAnswer("");}}
      onKeyDown={event=>{if (event.key==="Enter" && !event.shiftKey && !event.nativeEvent.isComposing) { event.preventDefault();event.currentTarget.form?.requestSubmit(); }}}/>
    {speech.supported && !busy && <button type="button" className="say-mic" aria-pressed={speech.listening} onClick={speech.toggle}
      title={t("Trình duyệt chuyển giọng nói thành chữ và có thể dùng dịch vụ của hãng","Your browser turns speech into text and may use its vendor’s service")}
      aria-label={speech.listening ? t("Dừng nghe","Stop listening") : t("Nói bằng giọng","Speak")}><ControlIcon name="mic" size={20}/></button>}
    {busy ? <button type="button" className="say-go" onClick={cancel} aria-label={t("Dừng","Stop")}><ControlIcon name="close" size={20}/></button> :
      <button className="say-go" disabled={wallet.busy} aria-label={welcome ? t("Cho tiền chạy","Let it flow") : t("Gửi","Send")}><ControlIcon name="up" size={20}/></button>}
  </form>;
  const messages=<div className="stage-message">
    {error ? <p role="alert">{error}</p> : <p role="status">{working || (speech.denied ? t("Không dùng được micro. Bạn có thể gõ câu này.","The microphone is unavailable. You can type instead.") : !welcome && !trouble ? answer : "")}</p>}
  </div>;

  return <><div className="stage" ref={root} data-phase={phase} data-busy={busy}>
    <canvas ref={canvas} aria-hidden="true"/>
    <Brand label={<span className="demo-account"><WalletButton wallet={wallet} open={openPortfolio}/></span>}>
      <button type="button" className="stage-link" onClick={openHome} disabled={busy || wallet.busy}>{t("Bảng AI","AI canvas")}</button>
      <button type="button" className="stage-link stage-wide" onClick={()=>openRoom()} disabled={busy || wallet.busy}>{t("Mô phỏng","Simulate")}</button>
      <button type="button" className="stage-link stage-wide" onClick={()=>openExit()} disabled={busy || wallet.busy}>{t("Đường thoát","Exit check")}</button>
      <button type="button" className="stage-link" onClick={openStudio} disabled={busy || wallet.busy}>{t("Phân tích","Analyze")}</button>
      <span className="sg-language" title={t("Tiếng Việt","English")}><LanguageSelect/><ControlIcon name="language" size={19}/></span>
    </Brand>
    {portfolio && <DemoPortfolio wallet={wallet} close={()=>setPortfolio(undefined)} disabled={busy}
      initial={portfolio==="overview" ? undefined : portfolio}/>}
    {checkout && <Checkout wallet={wallet} input={demoInput} settlement={settlement} close={()=>setCheckout(false)}
      start={()=>start("batch")} openPortfolio={openPortfolio} report={setNetwork}/>}

    <section className="stage-say">
      {welcome ? <>
        <h1>{t("Kế hoạch mới","New plan")}</h1>
        {composer}{messages}
        <div className="stage-samples">{loans.map(s=><button type="button" key={s.label[1]} disabled={busy} onClick={()=>openRoom(s[locale])}>{t(s.label[0],s.label[1])}</button>)}
          <button type="button" disabled={busy} onClick={()=>openExit(wayOut[locale])}>{t(wayOut.label[0],wayOut.label[1])}</button>
          <button type="button" disabled={busy} onClick={show}>{t(split.label[0],split.label[1])}</button></div>
      </> : finished ? <>
        <h1 tabIndex={-1}>{t("Tiền đã tới nơi.","The money has arrived.")}</h1>
        <p className="stage-receipt">{signed} {t("chữ ký",signed===1 ? "signature" : "signatures")}, {plan.steps.filter(s=>s.kind!=="reserve").length} {t("khoản đã chuyển","transfers settled")}
          {at && <>, <time dateTime={new Date(at).toISOString()}>{new Date(at).toLocaleString(locale==="vi" ? "vi-VN" : "en-GB",{dateStyle:"short",timeStyle:"short"})}</time></>}.{" "}
          {live?.hash && settlement?.rehearsal ? t("Đây là lượt diễn tập, chưa có gì gửi lên mạng.","This was a rehearsal. Nothing was sent to the network.") : live?.hash ? <a href={explorerLink(live.hash)} target="_blank" rel="noreferrer">{t("Xem trên Stellar Testnet","View on Stellar Testnet")}</a> :
            t("Đây là ví demo, chưa có gì gửi lên mạng.","This is a demo wallet. Nothing was sent to the network.")}</p>
      </> : <>
        <h1 className="visually-hidden">{t("Kế hoạch của bạn","Your plan")}</h1>
        <Sentence drawing={drawing} draft={current.plan} update={update} disabled={locked || completed>0 || !!live} hot={hot} setHot={setHot}/>
        {current.proposed && <p className="stage-note">{t("Tỷ lệ do AI gợi ý. Bạn có thể kéo từng con số.","AI suggested this split. Drag any number to change it.")}</p>}
        <ForecastLine forecast={estimate}/>
      </>}
    </section>

    <div className="stage-area"><div className="stage-map" ref={stage} style={{minHeight:scene?.height}}>
      {welcome ? <p className="stage-balance"><b>{book ? formatted(balance(book.inventory,"USDC")) : "—"} USDC</b><span>{t("trong ví demo của bạn","in your demo wallet")}</span></p> :
        scene && sun && <>
          <div className="spot-sun" data-small={small} data-vertical={scene.vertical}
            style={{left:sun.x,top:sun.y,"--r":sun.r+"px","--now":Math.sqrt(shareOf(left,units(plan.capital)))*sun.r+"px"} as CSSProperties}>
            <b data-long={formatted(left).length>9}>{formatted(left)}</b><span>{plan.asset}</span></div>
          {!!kept && kept>0n && phase!=="done" && left!==kept && !(scene.vertical && small) && <p className="spot-kept" data-vertical={scene.vertical} style={{left:scene.vertical ? sun.x+sun.r+16 : sun.x,top:scene.vertical ? sun.y : sun.y+sun.r+16}}>
            {t("Giữ lại ","Keeping ")}<b>{money(kept,plan.asset)}</b></p>}
          <ol className="spots" aria-label={t("Tiền đi đâu","Where the money goes")}>{scene.spots.filter(s=>s.id).map(s=>{
            const node=nodes[s.id], inner=moving(drawing,s.id).length>0 && !scene.vertical, state=stateOf(s.id);
            const failed=wallet.issue?.stepId===s.id;
            const mark=node.step!.kind==="pay" ? node.title[0] : node.step!.target && node.step!.kind!=="borrow" ? node.step!.target : t("Vay","Loan");
            return <li key={s.id} data-node={s.id} data-state={failed ? "failed" : state} data-tone={toneFor(s.id)} data-below={inner} style={{left:s.x,top:s.y,"--r":s.r+"px","--at":s.id*70+"ms",...(scene.vertical && {"--room":box.sceneWidth-s.x-s.r-10+"px"})} as CSSProperties}
              onPointerEnter={()=>setHot(s.id)} onPointerLeave={()=>setHot(undefined)}>
              {s.r>=22 && <i aria-hidden="true" style={{fontSize:Math.min(s.r*(mark.length>1 ? .42 : .8),mark.length>1 ? 24 : 46)}}>{state==="done" ? <ControlIcon name="check" size={Math.min(40,s.r*.8)}/> : mark}</i>}
              <span className="spot-label"><span>{title(node)}</span><b>{node.input===undefined ? "?" : (node.issue ? "" : node.step!.kind==="borrow" ? "+" : "\u2212")+formatted(node.input)} <small>{node.source}</small></b>
                {about(node) && <span className="spot-more" data-bad={!!node.issue} data-sign={estimate.steps[node.id-1]?.later || ["swap","dca"].includes(node.step!.kind) ? node.step!.kind==="borrow" ? "minus" : "plus" : undefined}>{about(node)}</span>}</span>
              <span className="visually-hidden">{failed ? t("Đã dừng","Stopped") : state==="done" ? t("Đã tới","Arrived") : state==="active" ? t("Đang chạy","On its way") : ""}</span>
            </li>;})}</ol>
        </>}
    </div></div>

    {!welcome && <footer className="stage-dock">
      {phase==="done" ? <div className="stage-end">
        <button type="button" className="stage-again" onClick={()=>void again()}>{t("Nói câu khác","Say something else")}</button>
        <button type="button" className="stage-quiet" onClick={openPortfolio}>{t("Xem vị thế","View positions")}</button>
      </div> : <>
        {trouble && !operation && <div className="stage-trouble" role="alert"><p>{trouble.text}</p>
          {trouble.act && <button type="button" onClick={trouble.act}>{trouble.label}</button>}</div>}
        {messages}
        <div className="stage-row">
          <button type="button" className="stage-round" disabled={locked} onClick={()=>history.past.length ? travel(false) : void again()}
            aria-label={t("Quay lại","Back")} title={t("Quay lại","Back")}><ControlIcon name="back" size={20}/></button>
          {composer}
          {operation ? <button type="button" className="hold-button" data-state="running" onClick={wallet.stop}><span>{t("Tạm dừng","Pause")}</span></button> :
            live ? <button type="button" className="hold-button" onClick={()=>setCheckout(true)}><span>{t("Mở lại màn ký","Reopen signing")}</span></button> :
              <HoldToSign disabled={!ready} charge={on=>engine.current?.hold(on)} sign={()=>start("batch")}/>}
        </div>
        <p className="stage-foot"><span>{signed} {t("chữ ký",signed===1 ? "signature" : "signatures")}. {t("Ví demo, chưa gửi lên mạng.","Demo wallet, nothing is sent.")}</span>{" "}
          <button type="button" onClick={()=>{wallet.clear();setCheckout(true);}} disabled={locked || !!execution?.running}>{t("Kiểm tra từng bước","Review each step")}</button></p>
      </>}
    </footer>}
    {data.readingRates && !welcome && <span className="visually-hidden" role="status">{t("Đang đọc giá","Reading prices")}</span>}
  </div>
  {!welcome && !finished && <ForecastPanel drawing={drawing} forecast={estimate} loading={data.readingRates} openExit={openExit}/>}</>;
}
