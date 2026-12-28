import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import {
  closeRun,
  currentRun,
  DemoError,
  newBook,
  readBook,
  type DemoInput,
  type StrategyRunRecord,
} from "@/lib/demo/ledger";
import { runDemo } from "@/lib/demo/run";
import { readSnapshot, serializeDemoWrite, subscribeDemo, unavailable } from "@/lib/demo/storage";
import type { Plan } from "@/lib/strategy/schema";

type Operation = { id: number; original?: StrategyRunRecord };
const serverSnapshot = () => undefined;

function load(raw: ReturnType<typeof readSnapshot> | undefined) {
  if (raw === undefined) return {};
  if (raw === unavailable) return { fault: new DemoError("storage") };
  try {
    return { book: readBook(raw) };
  } catch {
    return { fault: new DemoError("corrupt") };
  }
}

function failure(e: unknown) {
  return e instanceof DemoError ? e : new DemoError("unexpected");
}

// Pace the highlight so each local settlement can be followed and paused.
// A tab close or a stop during this interval cancels the unbooked step.
function highlight(ms: number, signal: AbortSignal) {
  return new Promise<void>((resolve) => {
    function finish() {
      clearTimeout(timer);
      signal.removeEventListener("abort", finish);
      resolve();
    }
    const timer = setTimeout(finish, ms);
    signal.addEventListener("abort", finish, { once: true });
  });
}

export function useDemoWallet(plan: Plan) {
  const raw = useSyncExternalStore(subscribeDemo, readSnapshot, serverSnapshot);
  const { book, fault } = useMemo(() => load(raw), [raw]);
  const { run, conflict } = useMemo(() => (book ? currentRun(book, plan) : {}), [plan, book]);
  const pending = useRef<AbortController | null>(null);
  const [operation, setOperation] = useState<Operation>();
  const [problem, setProblem] = useState<{ error: DemoError; raw: typeof raw }>();
  const issue = problem?.raw === raw ? problem?.error : undefined;
  function report(error: DemoError) {
    setProblem({ error, raw: readSnapshot() });
  }
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const stop = () => pending.current?.abort();
    window.addEventListener("pagehide", stop);
    return () => {
      window.removeEventListener("pagehide", stop);
      stop();
      pending.current = null;
    };
  }, []);

  async function start(input: DemoInput) {
    if (
      pending.current ||
      !book ||
      conflict ||
      raw === undefined ||
      raw === unavailable ||
      input.plan !== plan
    )
      return;
    const controller = new AbortController();
    pending.current = controller;
    setProblem(undefined);
    setOperation({ id: (run?.steps.length ?? 0) + 1, original: run });
    try {
      await serializeDemoWrite(raw, (commit) =>
        runDemo(book, input, "batch", {
          signal: controller.signal,
          commit,
          beforeStep: async (id) => {
            setOperation({ id, original: run });
            await highlight(660, controller.signal);
          },
        }),
      );
    } catch (e) {
      if (!controller.signal.aborted) report(failure(e));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setOperation(undefined);
      }
    }
  }

  async function manage(action: "close" | "reset", expected: string | null | undefined | symbol) {
    if (pending.current || raw === undefined || raw === unavailable) return;
    if (raw !== expected) {
      report(new DemoError("changed"));
      return;
    }
    const controller = new AbortController();
    pending.current = controller;
    setSaving(true);
    setProblem(undefined);
    try {
      await serializeDemoWrite(raw, async (commit) => {
        controller.signal.throwIfAborted();
        if (action === "reset") commit(newBook());
        else if (book) commit(closeRun(book));
      });
      return true;
    } catch (e) {
      if (!controller.signal.aborted) report(failure(e));
    } finally {
      if (pending.current === controller) {
        pending.current = null;
        setSaving(false);
      }
    }
  }

  return {
    book,
    run,
    conflict,
    raw,
    operation,
    issue,
    fault,
    pinned: operation ? operation.original : run,
    busy: !!operation || saving,
    start,
    stop: () => pending.current?.abort(),
    manage,
  };
}

export type DemoWallet = ReturnType<typeof useDemoWallet>;
