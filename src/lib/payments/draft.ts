import { type Plan, samePlan, STARTING_PLAN } from "./plan";

type Revision = { readonly plan: Plan; readonly original: Plan };
export type Draft = Revision & { readonly history: readonly Revision[] };

export function initialDraft(): Draft {
  return { plan: STARTING_PLAN, original: STARTING_PLAN, history: [] };
}

/** A complete new request establishes a new comparison. A correction keeps the initial target. */
export function applyChanges(draft: Draft, plan: Plan, newRequest: boolean): Draft {
  if (samePlan(draft.plan, plan)) return draft;
  return {
    plan,
    original: newRequest ? plan : draft.original,
    history: [...draft.history.slice(-9), { plan: draft.plan, original: draft.original }],
  };
}

export function undo(draft: Draft): Draft {
  const last = draft.history.at(-1);
  return last ? { ...last, history: draft.history.slice(0,-1) } : draft;
}
