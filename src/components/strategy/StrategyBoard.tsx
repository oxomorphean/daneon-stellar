"use client";

import Link from "next/link";
import { Brand, LanguageSelect } from "../Brand";
import { RightAiChatPane } from "./RightAiChatPane";
import { Diagram } from "./Diagram";
import { ControlIcon } from "./ControlIcon";
import { Inspector } from "./Inspector";
import { ProposalContext, SnapshotLine, WindowControls, WindowNote } from "./MarketViews";
import { Widgets } from "./Widgets";
import { Checkout } from "./Checkout";
import { GeneratedPanels } from "./GeneratedPanels";
import { testnetSettlement } from "@/lib/settlement/testnet";
import { DemoControls } from "./DemoControls";
import { DemoPortfolio, WalletButton } from "./DemoPortfolio";

import { ForecastPanel, useForecast } from "../forecast/Forecast";
import type { StrategyModel } from "./useStrategy";
import type { OpenExit } from "../exit/Exit";

/** The workbench: every step, assumption, comparison and replay. */
export function StrategyBoard({model,openStage,openExit}:{model:StrategyModel;openStage:()=>void;openExit:OpenExit}) {
  const {t,copy,engine,providers,turns,progress,history,current,text,setText,busy,selected,details,focusMode,error,answer,input,
    portfolio,setPortfolio,checkout,setCheckout,wallet,locked,data,drawing,originalPrompt,preview,index,hint,travel,update,choose,showDetails,
    setDetails,setFocusMode,pickWindow,refresh,marketProps,focusChat,suggest,cancel,submit,select,close,editor,firstIssue,demoInput,title,
    runDisabled,chatPrimary,openPortfolio,start,restore,simulated,execution,setTurns,setEngine,setError,setAnswer}=model;
  const estimate=useForecast(drawing,data.fees);
  const showPanel=details || !!preview;
  const manualOnly=!current.market && current.plan.steps.some(step=>!!step.rate);
  const toggleChat=focusMode ? t("Mở trợ lý","Show assistant") : t("Ẩn trợ lý","Hide assistant");
  const promptLabel=current.changed ? t("Yêu cầu gốc","Original prompt") : t("Dùng yêu cầu này","Use prompt");
  const origin=current.origin==="Example" ? t("Sửa mẫu","Edit example") : copy(current.origin);
  return <>
    <Brand label={<span className="demo-account">
      <WalletButton wallet={wallet} open={openPortfolio}/>
      <button type="button" className="sg-info" popoverTarget="planning-note"
        title={t("Mô phỏng","Simulation")} aria-label={t("Mô phỏng","Simulation")}>
        <ControlIcon name="info" size={17}/>
      </button>
    </span>}>
      <span className="sg-language" title={t("Tiếng Việt","English")}>
        <LanguageSelect/><ControlIcon name="language" size={19}/>
      </span>
      <button type="button" className="stage-link" onClick={openStage} disabled={busy} aria-label={t("Trang chính","Home")}><ControlIcon name="back"/><span>{t("Trang chính","Home")}</span></button>
      <button className="sg-icon sg-toggle" type="button" aria-controls="assistant" disabled={busy}
        aria-expanded={!focusMode} title={toggleChat} aria-label={toggleChat}
        onClick={()=>focusMode ? focusChat() : setFocusMode(true)}><ControlIcon name="panel" size={20}/></button>
      <button className="sg-icon sg-to-chat" type="button" aria-controls="assistant" disabled={busy}
        aria-label={t("Trò chuyện","Chat")} onClick={()=>focusChat()}><ControlIcon name="chat" size={20}/></button>
    </Brand>
    <div className="sg-board" data-focus={focusMode}>
      {portfolio && <DemoPortfolio wallet={wallet} close={()=>setPortfolio(undefined)} disabled={busy}
        initial={portfolio==="overview" ? undefined : portfolio}/>}
      {checkout && <Checkout wallet={wallet} input={demoInput} settlement={testnetSettlement} close={()=>setCheckout(false)}
        start={()=>start("batch")} openPortfolio={openPortfolio}/>}
      <div id="planning-note" className="sg-popover" popover="auto">
        <p>{t("Sơ đồ chỉ mô phỏng. DaNeon không giao dịch hay chuyển tiền.","This diagram is a simulation. DaNeon cannot trade or transfer funds here.")}</p>
        <Link href="/payments" prefetch={false}>{t("Thử chia tiền trên Stellar","Stellar payout demo")}</Link>
      </div>
      <RightAiChatPane selected={selected} engine={engine} providers={providers} input={input} turns={turns} text={text} submit={submit}
        running={wallet.busy} primary={chatPrimary} demoActive={!preview && !!(wallet.run || simulated || wallet.issue)}
        suggest={suggest} cancel={cancel} busy={busy} progress={progress} notice={answer} error={error}
        change={value=>{setText(value);setError("");setAnswer("");}}
        clear={()=>{setTurns([]);setText("");setError("");setAnswer("");focusChat();}}
        changeEngine={value=>{setEngine(value);setError("");setAnswer("");}}/>
      <section className="sg-work" id="strategy" aria-label={t("Chiến lược","Strategy")} aria-busy={busy}>
        <div className="sg-main-title">
          <h2 className="sg-title">{t("Sơ đồ dòng tiền","Your money flow")}</h2>
          <div className="sg-toolbar" data-edited={current.changed || history.future.length>0} inert={wallet.busy}>
            {preview ? <h2>{t("Xem lại lịch sử","Historical replay")}</h2> :
              !originalPrompt ? <h2>{t("Từ ví demo","From demo wallet")}</h2> :
              <h2><button type="button" className="sg-origin" disabled={busy} onClick={()=>suggest(originalPrompt)}
                title={promptLabel} aria-label={origin+" · "+promptLabel}>
                <span>{origin}</span><ControlIcon name="edit" size={15}/>
              </button></h2>}
            {current.view==="backtest" && data.result && <button type="button" disabled={busy} className="text-action"
              onClick={()=>pickWindow(index,!preview)}>{preview ? t("Quay lại chỉnh sửa","Back to editing") : t("Xem trên sơ đồ","Replay on diagram")}</button>}
            {!preview && <>
              {history.past.length > 0 && <button type="button" className="sg-icon" disabled={busy} onClick={()=>travel(false)}
                aria-label={t("Hoàn tác","Undo")} title={t("Hoàn tác","Undo")}><ControlIcon name="back"/></button>}
              {history.future.length > 0 && <button type="button" className="sg-icon" disabled={busy} onClick={()=>travel(true)}
                aria-label={t("Làm lại","Redo")} title={t("Làm lại","Redo")}><ControlIcon name="forward"/></button>}
            </>}
          </div>
        </div>
        {preview ? <WindowControls {...marketProps}/> : <>
          {current.illustrative ? <p className="sg-proposed">{t("Ví dụ chia đều giữa Blend và XLM.",
            "Example split between Blend and XLM.")}</p> :
            current.proposed && <p className="sg-proposed">{t("Tỷ lệ do AI gợi ý.","AI-suggested split.")}</p>}
          {current.inputs && <ProposalContext inputs={current.inputs}/>}
        </>}
        <Diagram drawing={drawing} selected={selected} select={select} update={update} disabled={locked} preview={preview}
          execution={execution} forecast={estimate}
          sources={data.source} manualOnly={manualOnly} loading={data.readingRates}
          outcome={data.result && current.market ? {hold:current.market.hold,median:data.result.median} : undefined} />
        {!preview && !editor && current.generated && <GeneratedPanels drawing={drawing} disabled={locked || (!!wallet.run && wallet.run.steps.length>0)} update={update}/>}
        {preview && <WindowNote trace={preview} asset={current.plan.asset}/>}
        {!preview && firstIssue && firstIssue.id!==wallet.issue?.stepId && (!data.readingRates || !firstIssue.id) && <p className="sg-warning" role="status">
          {firstIssue.id===0 ?
            copy(firstIssue.issue??"")+t(". Hãy giảm phần vốn đã chia.",". Reduce an allocation.") :
            title(firstIssue)+" · "+copy(firstIssue.issue??"")}
        </p>}
        {!locked && editor && <Inspector key={editor.id} drawing={drawing} id={editor.id} close={close}
          save={plan => { update(plan); close(); }}
          branch={parent => suggest(t("Thêm ","Add ") + (parent ? t(" từ bước "," from step ") + parent : ""),t("Thêm ","Add ").length)} />}
        {!preview && !editor && <DemoControls wallet={wallet} input={demoInput} disabled={runDisabled} primary={!chatPrimary}
          start={start} open={openPortfolio} review={()=>{wallet.clear();setCheckout(true);}} restore={restore} edit={select} refresh={refresh}
          resize={capital=>update({...current.plan,capital})}/>}
        {!preview && !editor && <ForecastPanel drawing={drawing} forecast={estimate} loading={data.readingRates} openExit={openExit}/>}
        {!preview && <div className="sg-details-bar" inert={wallet.busy}>
          {current.market && (details || !!editor || !wallet.needsRefresh) && <SnapshotLine {...marketProps} />}
          {manualOnly && <span className="sg-manual">{t("Thông số nhập tay","Manual rates")}</span>}
          <button disabled={busy} type="button" className="sg-disclose" aria-expanded={details}
            aria-controls="strategy-details" onClick={()=>details ? setDetails(false) : showDetails()}>
            {t("Chi tiết","Details")} <ControlIcon name="chevron"/>
          </button>
        </div>}
      </section>
      <div id="strategy-details" hidden={!showPanel} inert={wallet.busy} onKeyDown={event=>{
        if (event.key!=="Escape" || preview || busy || event.target instanceof HTMLInputElement || event.target instanceof HTMLSelectElement) return;
        setDetails(false);
        document.querySelector<HTMLButtonElement>(".sg-details-bar .sg-disclose")?.focus();
      }}>
        <Widgets drawing={drawing} disabled={busy} update={update} select={select} active={current.view} comparison={current.comparison}
          choose={choose} market={marketProps} />
        {!preview && <div className="sg-questions">
          {hint && <button disabled={busy} className="text-action" type="button" onClick={()=>suggest(hint)}>{t("So sánh kịch bản","Compare scenarios")}</button>}
          <button disabled={busy} className="text-action" type="button" onClick={()=>suggest(t("Tôi còn lại bao nhiêu?","How much is left?"))}>
            {t("Tôi còn lại bao nhiêu?","How much is left?")}</button>
        </div>}
      </div>
    </div>
  </>;
}
