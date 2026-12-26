import { useEffect, useRef, useState, type FormEvent } from "react";
import { clearRates, restoreBindings, supportsRate, type MarketMode } from "@/lib/market/bind";
import { autoMarket, examplePlan, marketIntent, marketTerms, type Intent } from "@/lib/market/intent";
import { fresh, MarketError, proposalInputs, type ProposalInputs } from "@/lib/market/types";
import type { Replay, WindowTrace } from "@/lib/market/replay";
import { comparisonHint, requestedComparison, separateComparison, type Comparison } from "@/lib/strategy/comparisons";
import { extend, interpret, type Decision } from "@/lib/strategy/edits";
import { normalizedRequest, verifyDrawing, wantsProposal } from "@/lib/strategy/evidence";
import { initial, introduction, introductionVi, marketPrompt, marketPromptVi } from "@/lib/strategy/examples";
import { cardQuestion, inspectReply, localQuestion, needsInspection, openingBalance, questionShape, reserveChange, summarize } from "@/lib/strategy/conversation";
import type { Engine, Provider } from "@/lib/strategy/providers";
import { readStrategy, streamType, type Progress } from "@/lib/strategy/stream";
import { type Reply, type Turn } from "./RightAiChatPane";
import { sourceLabel, useStrategyLanguage } from "./copy";
import { parseOffline } from "@/lib/strategy/offline";
import { PlanError, topicResult, type Plan, type QuestionContext } from "@/lib/strategy/schema";
import { useMarket } from "./useMarket";
import { type View } from "./Widgets";
import type { ReceiptTarget } from "./DemoReview";
import { useDemoWallet } from "./useDemoWallet";
import { demoQuestion } from "@/lib/demo/questions";
import type { RunAction } from "@/lib/demo/run";
import type { StrategyRunRecord } from "@/lib/demo/ledger";

type Snapshot = { plan:Plan; prompt:string; origin:string; view:View; market?:MarketMode; comparison?:Comparison;
  proposed?:boolean; inputs?:ProposalInputs; changed?:boolean; illustrative?:boolean; revisionOf?:string; generated?:boolean };
type History = { past:Snapshot[]; current:Snapshot; future:Snapshot[] };
const example: Snapshot = { plan:initial, prompt:introduction, origin:"Example", view:"interest" };
const marketExample:Snapshot={ plan:examplePlan, prompt:marketPrompt, origin:"Example", view:"allocation",
  market:{days:60,hold:7,impact:0,complete:false,history:false} };

function marketFor(plan:Plan,intent:Intent,automatic:boolean,previous?:MarketMode):MarketMode|undefined {
  if (intent.kind==="scenario") return;
  if (intent.kind==="auto" && previous) return previous;
  if (intent.kind==="auto" && !(automatic && autoMarket(plan))) return;
  const defaults=marketTerms(plan,intent);
  return {
    days:intent.days??previous?.days??defaults.days,hold:intent.hold??previous?.hold??defaults.hold,
    complete:previous?.complete??false,impact:previous?.impact??0,excludeHigh:previous?.excludeHigh,
    history:intent.kind==="backtest" || !!previous?.history,
  };
}

function marketView(mode:MarketMode|undefined,plan:Plan):View {
  return mode ? mode.history ? "backtest" : "allocation" : plan.widgets[0];
}

async function requestModel(text:string,provider:Engine,signal:AbortSignal,onStep:(step:Progress)=>void,
  options:{market?:true;context?:QuestionContext}) {
  const timeout=AbortSignal.any([signal,AbortSignal.timeout(options.market ? 90_000 : 50_000)]);
  const response = await fetch("/api/strategy", {
    method:"POST", cache:"no-store", headers:{ "Content-Type":"application/json",Accept:streamType },
    body:JSON.stringify({text,provider,...options}),
    signal:timeout,
  });
  const payload=await readStrategy(response,timeout,onStep);
  timeout.throwIfAborted();
  if (payload.provider !== provider) throw new PlanError("The selected model changed. Reload and try again.");
  return payload;
}

async function ask(text:string,provider:Provider,signal:AbortSignal,useMarket:boolean,onStep:(step:Progress)=>void) {
  if (provider==="offline") return {plan:parseOffline(text),adjusted:false};
  const payload=await requestModel(text,provider,signal,onStep,{market:useMarket || undefined});
  const inputs=useMarket ? proposalInputs.safeParse(payload.inputs).data : undefined;
  if (useMarket && (!inputs || !fresh(inputs.at))) throw new PlanError("Missing or stale inputs for this proposal. Try again.");
  return { plan:verifyDrawing(text,payload.plan), adjusted:payload.adjusted === true,inputs };
}

export type StrategyOptions={providers:Engine[];preferred:Provider;startWithMarket:boolean;openStudio?:()=>void};

/** One conversation, one plan and one wallet, whichever screen shows them. */
export function useStrategy(options:StrategyOptions) {
  const {providers,preferred,startWithMarket}=options;
  const {t,copy,title,problem,locale}=useStrategyLanguage();
  const [chosen,setEngine] = useState<Provider>(preferred);
  const [turns,setTurns] = useState<Turn[]>([]);
  const [progress,setProgress]=useState<Progress>();
  const sequence=useRef(0);
  const [history,setHistory] = useState<History>({ past:[], current:startWithMarket ? marketExample : example, future:[] });
  const [version,setVersion] = useState(0);
  const [cursor,setCursor] = useState<{result:Replay;index:number;preview?:WindowTrace}>();
  const [text,setText] = useState("");
  const [busy,setBusy] = useState(false);
  const [selected,setSelected] = useState<number|null>(null);
  const [details,setDetails] = useState(false);
  const [focusMode,setFocusMode] = useState(false);
  const [error,setError] = useState("");
  const [answer,setAnswer] = useState("");
  const pending = useRef<AbortController | null>(null);
  const lastChange = useRef({ key:"", time:0 });
  const input = useRef<HTMLTextAreaElement>(null);
  const current = history.current;
  const [portfolio,setPortfolio]=useState<"overview"|ReceiptTarget>();
  const [checkout,setCheckout]=useState(false);
  const wallet=useDemoWallet(current.plan,current.revisionOf);
  const locked=busy || wallet.busy;
  const data = useMarket(current.plan,current.market,version,current.view==="market",wallet.pinned);
  const {drawing}=data;
  const originalPrompt=current.prompt===marketPrompt ? t(marketPromptVi,marketPrompt) :
    current.prompt===introduction ? t(introductionVi,introduction) : current.prompt;
  // The same index in a new series can refer to a completely different hour.
  const picked=current.view==="backtest" && cursor?.result===data.result ? cursor : undefined;
  const preview=picked?.preview;
  const index=picked?.index??((data.result?.rows.length??1)-1);
  const hint = current.market?.history && current.plan.steps.filter(s=>s.kind==="lend").length===1
    ? t("So sánh tỷ lệ gửi 30%, 50% và 70%","Compare lending allocations of 30%, 50% and 70%") : comparisonHint(current.plan,locale);

  useEffect(() => () => {
    pending.current?.abort();
    pending.current=null;
  },[]);

  function remember(next:Snapshot, key = "") {
    if (wallet.busy) return;
    wallet.clear();
    setCursor(undefined);
    const time = Date.now();
    const merge = key && lastChange.current.key === key && time - lastChange.current.time < 1400;
    lastChange.current = { key,time };
    setHistory(h => ({
      past:merge ? h.past : [...h.past,h.current].slice(-24),
      current:next, future:[],
    }));
    setError(""); setAnswer(""); setSelected(null);
  }

  function travel(forward:boolean) {
    if (wallet.busy) return;
    wallet.clear();
    setCursor(undefined);
    lastChange.current.key = "";
    setSelected(null); setError(""); setAnswer("");
    setHistory(h => {
      const to = forward ? h.future[0] : h.past.at(-1);
      if (!to) return h;
      return {
        current:to,
        past:forward ? [...h.past,h.current] : h.past.slice(0,-1),
        future:forward ? h.future.slice(1) : [h.current,...h.future],
      };
    });
  }

  function unbind(next:Plan) {
    return current.market ? restoreBindings(current.plan,drawing,next) : next;
  }

  function update(next:Plan,key = "") {
    const plan=unbind(next);
    if (pending.current || JSON.stringify(plan) === JSON.stringify(current.plan)) { setSelected(null); return; }
    const sameSteps = plan.steps.length === current.plan.steps.length;
    const keepView = current.view === "market" || current.view === "backtest" ||
      (current.view === "comparison" ? sameSteps : plan.widgets.includes(current.view));
    remember({ ...current, plan, changed:true, revisionOf:wallet.run?.id, comparison:sameSteps ? current.comparison : undefined,
      origin:"Edited", view:keepView ? current.view : plan.widgets[0] },key);
  }

  function choose(view:View) {
    if (locked) return;
    wallet.clear();
    setCursor(undefined);
    const market=view==="market" || view==="backtest" ?
      marketFor(current.plan,{text:"",kind:view==="market" ? "live" : "backtest"},false,current.market) : current.market;
    setHistory(h=>({...h,current:{...h.current,view,market}}));
  }

  function showDetails() {
    options.openStudio?.();
    setDetails(true);
    requestAnimationFrame(()=>{
      const region=document.getElementById("strategy-details");
      if (region) region.scrollIntoView({block:region.clientHeight>window.innerHeight ? "start" : "nearest"});
    });
  }

  function applyRates() {
    const plan=clearRates(current.plan);
    remember({...current,plan,changed:true,revisionOf:wallet.run?.id,origin:"Edited",market:marketFor(plan,{text:"",kind:"live"},false,current.market)});
    setVersion(v=>v+1);
  }
  function pickWindow(next:number,show?:boolean) {
    if (locked || !data.result || !data.inspect || !data.result.rows[next]) return;
    try {
      const trace=(show??!!preview) ? data.inspect(next) : undefined;
      setCursor({result:data.result,index:next,preview:trace});
      if (show) {
        setSelected(null);
        requestAnimationFrame(()=>{
          document.querySelector(".sg-work")?.scrollIntoView({block:"start"});
          document.querySelector<HTMLInputElement>(".sg-time input")?.focus({preventScroll:true});
        });
      }
    } catch (e) {
      setCursor(undefined);
      setError(e instanceof MarketError ? e.message : "Unable to verify this historical window.");
    }
  }
  function refresh() { wallet.clear();setVersion(v=>v+1); }
  const marketProps={data,disabled:locked,index,pickWindow,refresh,applyRates,
    hasManual:current.plan.steps.some((s,i)=>s.rate && supportsRate(drawing.nodes[i+1])),
    change:(market:MarketMode)=>remember({...current,market})};

  function focusChat(position?:number) {
    setFocusMode(false);
    requestAnimationFrame(() => {
      const el=input.current;
      if (!el) return;
      el.focus({preventScroll:true});
      if (position!==undefined) el.setSelectionRange(position,position);
      el.form?.scrollIntoView({block:"nearest"});
    });
  }

  function suggest(prompt:string, position=prompt.length) {
    setText(prompt); setError(""); setAnswer("");
    focusChat(position);
  }

  function cancel() {
    pending.current?.abort();
    pending.current = null;
    setBusy(false); setProgress(undefined); setAnswer("Drawing cancelled. Your diagram is unchanged.");
  }

  function submit(event:FormEvent) {
    event.preventDefault();
    const prompt=text.trim();
    if (prompt) void send(prompt);
    else if (!pending.current && !wallet.busy) focusChat();
  }

  // A fresh sentence never builds on the sample that was open before it.
  async function send(prompt:string,{engine=chosen,fresh:first=false}:{engine?:Provider;fresh?:boolean}={}) {
    if (pending.current || wallet.busy) return;
    const operation = new AbortController();
    pending.current = operation;
    setError(""); setAnswer(""); setProgress(undefined);
    function trace(step:Progress) {
      if (pending.current===operation) setProgress(step);
    }
    function finish(reply:Reply,via?:Provider,drawn=false) {
      if (pending.current!==operation) return;
      const turn={id:++sequence.current, question:prompt,reply,via,drawn};
      setTurns(previous=>[...previous,turn].slice(-16));
      setText("");
    }
    try {
      const intent=marketIntent(openingBalance(prompt));
      if (!intent.text && !first) {
        if (intent.kind==="scenario") {
          remember({...current,market:undefined,view:current.plan.widgets[0]});
        } else {
          const plan=intent.kind==="live" && !intent.inspect ? clearRates(current.plan) : current.plan;
          const market=marketFor(plan,intent,false,current.market);
          remember({...current,plan,market,revisionOf:wallet.run?.id,view:intent.kind==="live" ? "market" : "backtest",
            changed:current.changed || plan.steps.some((s,i)=>s.rate!==current.plan.steps[i].rate)});
          setVersion(v=>v+1);
        }
        finish(intent.kind==="scenario" ? {vi:"Đang dùng thông số bạn nhập.",en:"Using your scenario inputs."} :
          intent.kind==="live" ? {vi:"Đã mở dữ liệu thị trường cho sơ đồ này.",en:"Opened market data for this diagram."} :
            {vi:"Đã mở mục kiểm tra lịch sử cho sơ đồ này.",en:"Opened historical replay for this diagram."});
        showDetails();
        return;
      }
      const parts = separateComparison(intent.text);
      const comparison = first ? undefined : requestedComparison(parts.request,current.plan);
      if (comparison) {
        if (intent.kind==="backtest" && comparison.axis!=="share")
          throw new PlanError("Compare percentage allocations to backtest multiple splits. Historical rates are fixed by the data.");
        const market=marketFor(current.plan,intent,startWithMarket,current.market);
        remember({ ...current,market, view:"comparison", comparison });
        finish({vi:"Đã mở bảng so sánh. Chọn một hàng để cập nhật sơ đồ.",en:"Opened the comparison. Select a row to update your diagram."});
        showDetails();
        return;
      }
      if (!first && !parts.comparison && intent.kind==="auto") {
        const reply=demoQuestion(parts.request,{
          book:wallet.book,run:wallet.run,conflict:wallet.conflict,blocked:wallet.issue?.stepId,
          trial:wallet.trial?.input.drawing===drawing ? wallet.trial.book : undefined,total:current.plan.steps.length,
        })??cardQuestion(parts.request,drawing,selected)??localQuestion(parts.request,drawing);
        if (reply) { finish(reply);return; }
        if (engine==="deepseek" && needsInspection(parts.request)) {
          setBusy(true);
          trace("explain");
          const context=questionShape(current.plan,selected);
          const payload=await requestModel(parts.request,engine,operation.signal,trace,{context});
          if (pending.current!==operation) return;
          const {topic}=topicResult.parse(payload.inspection);
          finish(inspectReply(topic,drawing,selected),engine);
          return;
        }
        const reserve=reserveChange(parts.request,current.plan);
        if (reserve) {
          const market=marketFor(reserve.plan,intent,startWithMarket,current.market);
          remember({...current,generated:true,plan:reserve.plan,market,origin:"Edited",changed:true,revisionOf:wallet.run?.id,
            illustrative:current.illustrative || reserve.illustrative,comparison:undefined,view:"allocation"});
          finish(reserve.reply);
          return;
        }
      }
      const decision:Decision = first ? {type:"generate",text:normalizedRequest(parts.request)} : interpret(parts.request,drawing.plan,drawing,selected);
      if (decision.type === "answer") {
        if (intent.kind==="backtest") throw new PlanError("Ask “Backtest” to replay the current diagram.");
        if (parts.comparison) throw new PlanError("Ask the question and compare scenarios in two separate requests.");
        setCursor(undefined); finish(decision.text); return;
      }
      if (decision.type === "edit") {
        const extra = parts.comparison ? requestedComparison(parts.comparison,decision.plan) : undefined;
        const plan=unbind(decision.plan);
        const market=marketFor(plan,intent,startWithMarket,current.market);
        const panel=decision.detail==="View updated" ? plan.widgets[0] : marketView(market,plan);
        remember({ ...current,generated:true,plan,market,origin:"Edited",changed:true,revisionOf:wallet.run?.id,view:extra ? "comparison" : panel,
          comparison:extra ?? (decision.plan.steps.length === current.plan.steps.length ? current.comparison : undefined) });
        if (extra || decision.detail==="View updated" || intent.kind==="backtest") showDetails();
        finish(decision.detail + "."); return;
      }
      setBusy(true);
      const proposed=wantsProposal(decision.text);
      const withMarket=proposed && (intent.kind==="live" || intent.kind==="backtest" ||
        (intent.kind==="auto" && startWithMarket && /\d\s*(?:USDC|XLM)\b/i.test(decision.text)));
      const result = await ask(decision.text,engine,operation.signal,withMarket,trace);
      if (pending.current !== operation) return;
      const adding = decision.parent !== undefined;
      const plan = adding ? unbind(extend(drawing.plan,decision.parent!,result.plan,drawing)) : result.plan;
      const market=marketFor(plan,intent,startWithMarket,adding ? current.market : undefined);
      const table = parts.comparison ? requestedComparison(parts.comparison,plan) : undefined;
      remember({ generated:true,plan,market, prompt:adding ? current.prompt : prompt, origin:sourceLabel[engine], view:table ? "comparison" : marketView(market,plan), comparison:table,
        changed:adding, proposed:proposed || (adding && current.proposed),inputs:result.inputs??(adding ? current.inputs : undefined) });
      if (current.market && (data.stale || withMarket)) setVersion(v=>v+1);
      finish(adding && !result.adjusted ? "Branch added. All amounts have been recalculated." :
        summarize(plan,result.adjusted),engine,!result.adjusted);
      if (table || intent.kind==="backtest") showDetails();
      else if (!adding) setDetails(false);
      if (!table && intent.kind!=="backtest") requestAnimationFrame(() => {
        if (window.matchMedia("(max-width: 899px)").matches) document.querySelector(".sg-work")?.scrollIntoView({block:"start"});
      });
    } catch (e) {
      if (pending.current === operation) {
        setError(e instanceof PlanError ? e.message : "The model did not respond. Your diagram is unchanged.");
      }
    } finally {
      if (pending.current === operation) { pending.current = null; setBusy(false); setProgress(undefined); }
    }
  }

  function select(id:number) {
    setSelected(previous => previous === id ? null : id);
  }
  function close() {
    setSelected(null);
    document.querySelector<HTMLButtonElement>('[data-node="' + selected + '"] button')?.focus();
  }
  const editor = selected !== null && drawing.nodes[selected];
  const firstIssue=drawing.issues[0];
  const demoInput={plan:current.plan,market:!!current.market,drawing,live:data.live,revisionOf:current.revisionOf};
  const runDisabled=busy || !!editor || data.readingRates;
  const chatPrimary=!!preview || !!editor || (!!text.trim() && !wallet.busy && !focusMode);
  const openPortfolio=()=>setPortfolio("overview");
  function start(action:RunAction) {
    if (pending.current || runDisabled || preview || wallet.busy || wallet.conflict) return;
    void wallet.start(action,demoInput);
  }
  function restore(run:StrategyRunRecord) {
    remember({plan:run.plan,origin:t("Ví demo","Demo wallet"),prompt:"",view:"allocation",
      market:run.market ? marketFor(run.plan,{text:"",kind:"live"},false) : undefined});
    setDetails(false);
  }
  const simulated=wallet.trial?.input.drawing===drawing;
  const execution=!preview && (wallet.run || wallet.operation || simulated || wallet.issue?.stepId) ? {
    completed:wallet.run?.steps.length??0, simulated, failed:wallet.issue?.stepId, running:wallet.operation?.id,
    needsRefresh:wallet.needsRefresh,runStep:()=>start("step-by-step"),
    receipt:(step:number)=>{if(wallet.run?.steps[step-1]) setPortfolio({runId:wallet.run.id,step});},
  } : undefined;
  /** A plan built elsewhere, ready to review and sign here. */
  function open(plan:Plan) {
    remember({plan,generated:true,changed:true,prompt:"",origin:"Edited",view:plan.widgets[0],market:marketFor(plan,{text:"",kind:"auto"},startWithMarket)});
    setTurns([]);setText("");setDetails(false);
  }
  function restart() {
    remember(startWithMarket ? marketExample : example);
    setText("");setTurns([]);setDetails(false);
  }
  return {t,copy,title,problem,locale,engine:chosen,providers,turns,progress,history,current,text,setText,busy,selected,details,focusMode,error,answer,input,
    portfolio,setPortfolio,checkout,setCheckout,wallet,locked,data,drawing,originalPrompt,preview,index,hint,travel,update,choose,showDetails,
    setDetails,setFocusMode,pickWindow,refresh,marketProps,focusChat,suggest,cancel,submit,send,select,close,editor,firstIssue,demoInput,
    runDisabled,chatPrimary,openPortfolio,start,restore,simulated,execution,setTurns,setEngine,setError,setAnswer,restart,open};
}
export type StrategyModel=ReturnType<typeof useStrategy>;
