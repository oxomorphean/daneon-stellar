import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  closeRun, currentRun, DemoError, newBook, readBook,
  type DemoBook, type DemoInput, type StrategyRunRecord,
} from "@/lib/demo/ledger";
import { runDemo, type RunAction } from "@/lib/demo/run";
import { readSnapshot, serializeDemoWrite, subscribeDemo, unavailable } from "@/lib/demo/storage";
import type { Plan } from "@/lib/strategy/schema";

type Operation = {action:RunAction; id:number; original?:StrategyRunRecord};
type Trial = {book:DemoBook;input:DemoInput;raw:string|null};
const serverSnapshot=()=>undefined;

function load(raw:ReturnType<typeof readSnapshot>|undefined) {
  if (raw===undefined) return {};
  if (raw===unavailable) return {fault:new DemoError("storage")};
  try { return {book:readBook(raw)}; }
  catch { return {fault:new DemoError("corrupt")}; }
}

function failure(e:unknown) {
  return e instanceof DemoError ? e : new DemoError("unexpected");
}

// Pace the highlight so each local settlement can be followed and paused.
// A tab close or a stop during this interval cancels the unbooked step.
function highlight(ms:number,signal:AbortSignal) {
  return new Promise<void>(resolve=>{
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort",finish);
      resolve();
    }
    const timer=setTimeout(finish,ms);
    signal.addEventListener("abort",finish,{once:true});
  });
}

export function useDemoWallet(plan:Plan,revisionOf?:string) {
  const raw=useSyncExternalStore(subscribeDemo,readSnapshot,serverSnapshot);
  const {book,fault}=useMemo(()=>load(raw),[raw]);
  const {run,conflict}=useMemo(()=>book ? currentRun(book,plan,revisionOf) : {},[plan,book,revisionOf]);
  const pending=useRef<AbortController|null>(null);
  const [operation,setOperation]=useState<Operation>();
  const [trial,setTrial]=useState<Trial>();
  const [problem,setProblem]=useState<{error:DemoError;raw:typeof raw}>();
  const issue=problem?.raw===raw ? problem?.error : undefined;
  const needsRefresh=issue?.code==="missing" || issue?.code==="stale" || issue?.code==="pool";
  function report(error:DemoError) {
    setProblem({error,raw:readSnapshot()});
  }
  const [saving,setSaving]=useState(false);

  useEffect(()=>{
    const stop=()=>pending.current?.abort();
    window.addEventListener("pagehide",stop);
    return ()=>{
      window.removeEventListener("pagehide",stop);
      stop();
      pending.current=null;
    };
  },[]);

  function clear() {
    setTrial(undefined);
    setProblem(undefined);
  }

  async function start(action:RunAction,input:DemoInput) {
    if (pending.current || !book || conflict || raw===undefined || raw===unavailable || input.plan!==plan) return;
    const controller=new AbortController();
    pending.current=controller;
    clear();
    const play=(commit:(next:DemoBook)=>void)=>runDemo(book,input,action,{
      signal:controller.signal,commit,
      beforeStep:async id=>{
        setOperation({action,id,original:run});
        await highlight(action==="dry-run" ? 155 : action==="batch" ? 660 : 320,controller.signal);
      },
    });
    setOperation({action,id:(run?.steps.length??0)+1,original:run});
    try {
      if (action==="dry-run") {
        const preview=await play(()=>{throw new DemoError("unexpected");});
        if (!controller.signal.aborted) setTrial({book:preview,input,raw});
      } else {
        await serializeDemoWrite(raw,play);
      }
    } catch (e) {
      if (!controller.signal.aborted) report(failure(e));
    } finally {
      if (pending.current===controller) {
        pending.current=null;
        setOperation(undefined);
      }
    }
  }

  async function manage(action:"close"|"reset",expected:string|null|undefined|symbol) {
    if (pending.current || raw===undefined || raw===unavailable) return;
    if (raw!==expected) { report(new DemoError("changed"));return; }
    const controller=new AbortController();
    pending.current=controller;
    setSaving(true);
    clear();
    try {
      await serializeDemoWrite(raw,async commit=>{
        controller.signal.throwIfAborted();
        if (action==="reset") commit(newBook());
        else if (book) commit(closeRun(book));
      });
      return true;
    } catch (e) {
      if (!controller.signal.aborted) report(failure(e));
    } finally {
      if (pending.current===controller) {
        pending.current=null;
        setSaving(false);
      }
    }
  }

  return {book,run,conflict,raw,operation,issue,fault,needsRefresh,trial:trial?.raw===raw ? trial : undefined,
    pinned:operation ? operation.original : run,busy:!!operation || saving,
    clear,start,stop:()=>pending.current?.abort(),manage};
}
export type DemoWallet=ReturnType<typeof useDemoWallet>;
