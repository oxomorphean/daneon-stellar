import {
  currentRun,
  DemoError,
  deriveStrategyRunStatus,
  settleDemoStep,
  type DemoBook,
  type DemoInput,
  type StrategyRunMode,
} from "./ledger";

export type RunAction = StrategyRunMode | "dry-run";

type RunOptions = {
  signal: AbortSignal;
  beforeStep: (id: number) => Promise<void>;
  commit: (book: DemoBook) => void;
};

// Same dependency order for a button press, batch and dry run. A stopped
// batch keeps every committed receipt. A dry run uses only a private draft.
export async function runDemo(
  book: DemoBook,
  input: DemoInput,
  action: RunAction,
  options: RunOptions,
) {
  const { run, conflict } = currentRun(book, input.plan, input.revisionOf);
  if (conflict) throw new DemoError("different");
  if (run && deriveStrategyRunStatus(run) === "completed") throw new DemoError("completed");
  let draft = book;
  for (let id = (run?.steps.length ?? 0) + 1; id <= input.plan.steps.length; id++) {
    options.signal.throwIfAborted();
    await options.beforeStep(id);
    options.signal.throwIfAborted();
    draft = settleDemoStep(draft, input, id, action === "step-by-step" ? action : "batch");
    if (action !== "dry-run") {
      try {
        options.commit(draft);
      } catch (e) {
        if (e instanceof DemoError) throw new DemoError(e.code, id, e.shortfall);
        throw new DemoError("unexpected", id);
      }
    }
    if (action === "step-by-step") break;
  }
  return draft;
}
