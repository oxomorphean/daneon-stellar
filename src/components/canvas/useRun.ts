import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { decimal, units } from "@/lib/payments/amount";
import { MarketError } from "@/lib/market/types";
import type { DeskTerms, Leg, Node } from "@/lib/sim/desk";
import { afterFailure, type SettlementFault, type SubmitStage } from "@/lib/settlement/testnet";
import { savedRuns, type SavedRun } from "@/lib/settlement/runJournal";
import {
  testnetRuns,
  type RunPreview,
  type RunReview,
  type Short,
} from "@/lib/settlement/strategy";
import {
  modelFill,
  orderFor,
  settle,
  type Fill,
  type Order,
  type Receipt,
} from "@/lib/sim/execute";
import { readTrade } from "../trade/useFeed";
import { useAccount } from "../wallet/Account";
import { useChain } from "./useDesk";

/** `batch` puts as many steps as it can under each signature. */
export type RunMode = "dry" | "step" | "batch";
/** `sign` is the plan the receipts belong to. Another plan starts from nothing. `on` is the demo or a Testnet address. */
export type Run = SavedRun;
const none: Run[] = [];
// Testnet runs are written by the service that sent them, so a result that arrives after a reload still lands here.
export const useRuns = () => useSyncExternalStore(savedRuns.subscribe, savedRuns.list, () => none);

const paces = { dry: 140, step: 260, batch: 620 };

function pause(ms: number, signal: AbortSignal) {
  return new Promise<void>((done) => {
    const end = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", end);
        done();
      },
      timer = setTimeout(end, ms);
    signal.addEventListener("abort", end, { once: true });
  });
}

async function quote(order: Order): Promise<Fill> {
  const amount = order.amount.toFixed(7);
  if (!/[1-9]/.test(amount)) throw new MarketError("Too small to swap.");
  const { received, via, impact } = await readTrade("quote", {
    kind: "quote",
    from: order.from,
    to: order.to,
    amount: decimal(units(amount)),
  });
  if (!received) throw new MarketError("No route for this size.");
  return { received: Number(received), via, impact, live: true };
}

/** A signature in progress. `earlier` marks a submission left over from something else. */
export type Signing = {
  mode: RunMode;
  /** The steps under review. Prices refresh meanwhile, and the next signature must follow the same steps. */
  plan?: Node[];
  review?: RunReview;
  stage?: SubmitStage;
  fault?: SettlementFault;
  hash?: string;
  earlier?: boolean;
  /** No wallet could be opened. */
  shut?: boolean;
  /** The capital is in the wallet, with the swap that brought it. */
  swap?: { hash?: string };
  /** It is not, and this much is possible. */
  short?: Short;
};

/** Runs the steps in order. A stop, a failed quote or a closed page keeps every step already done. */
export function useRun(
  block: { id: string; title: string; amount: number; asset: string; legs: Leg[] },
  nodes: Node[],
  terms: DeskTerms,
  live: boolean,
  /** Testnet prices are on their way. */
  waiting: boolean,
) {
  const sign = JSON.stringify([block.amount, block.asset, block.legs]),
    all = useRuns(),
    { reload, tryOut, busy: joining, fault: refused, trial: throwaway } = useAccount(),
    { wallet, missing, real } = useChain(block as Parameters<typeof useChain>[0]),
    on = real ?? "demo";
  const kept = all.find((r) => r.id === block.id && r.sign === sign && r.on === on),
    [signing, setSigning] = useState<Signing & { key: string }>(),
    key = on + sign,
    now = signing?.key === key ? signing : undefined;
  const [at, setAt] = useState<{ mode: RunMode; id: string }>(),
    [trial, setTrial] = useState<{
      /** The plan and where it was tried. */
      key: string;
      receipts: Receipt[];
      preview?: RunPreview;
    }>(),
    [problem, setProblem] = useState<{ sign: string; id: string; message: string }>();
  const working = useRef<AbortController>(undefined);
  /** Asked to sign before there was a wallet. It starts by itself once the wallet is open and Testnet prices are in. */
  const [wanted, want] = useState<{
      sign: string;
      mode: RunMode;
      fresh: boolean;
      /** A wallet was open already. */
      joined: boolean;
    }>(),
    launched = useRef<object>(undefined),
    signable = !missing.length && !!(real || tryOut);
  /** Friendbot gives XLM only, so a throwaway wallet first swaps some for the USDC a strategy starts with. */
  const buys = nodes[0].coin === "USDC" && (throwaway || !real);
  if (wanted && (wanted.sign !== sign || (!real && !joining))) {
    want(undefined);
    if (wanted.sign === sign && refused)
      setSigning({ mode: wanted.mode, fault: "network", shut: true, key });
  }
  useEffect(() => () => working.current?.abort(), [key]);
  const receipts = kept?.receipts ?? [],
    total = nodes.length - 1;
  /** An earlier version of this strategy that stopped halfway. Editing must not hide what already happened. */
  const earlier = kept
    ? undefined
    : all.find(
        (r) =>
          r.id === block.id &&
          r.on === on &&
          r.receipts.length > 0 &&
          r.receipts.length < r.nodes.length - 1,
      );
  const save = (plan: Node[], done: Receipt[]) =>
    savedRuns.save({ id: block.id, on, sign, title: block.title, nodes: plan, receipts: done });
  /** One task at a time. A changed plan, a stop or a closed page aborts it, and nothing is sent after that. */
  async function hold(work: (signal: AbortSignal) => Promise<void>) {
    if (working.current && !working.current.signal.aborted) return;
    const stop = (working.current = new AbortController());
    try {
      await work(stop.signal);
    } finally {
      if (working.current === stop) working.current = undefined;
    }
  }
  /** Freezes the next transaction and shows it. Steps that move nothing need no signature. */
  async function review(mode: RunMode, plan: Node[], from: Receipt[], signal: AbortSignal) {
    let done = from,
      swap: Signing["swap"];
    const show = (next: Signing | undefined) => {
      if (!signal.aborted) setSigning(next && { ...next, key });
    };
    /** Before anything is signed, the capital has to be there. */
    async function lacks() {
      const got = await testnetRuns.fund({ nodes: plan, terms }, signal);
      if (got.ready) {
        swap = { hash: got.hash };
        if (got.hash) reload();
        return false;
      }
      show({ mode, fault: "funds", short: got });
      return true;
    }
    try {
      while (plan[done.length + 1]?.kind === "keep") {
        done = [...done, settle(plan[done.length + 1], plan, done, terms)];
        save(plan, done);
        if (mode === "step") return show(undefined);
      }
      if (done.length >= total) return show(undefined);
      show({ mode });
      const waiting = await testnetRuns.pending();
      if (waiting) return show({ mode, hash: waiting, earlier: true });
      const first = !done.some((r) => r.hash);
      if (first && plan[0].coin === "USDC") {
        if (await lacks()) return;
        show({ mode, swap });
      }
      let ready: RunReview;
      try {
        ready = await testnetRuns.prepare(
          {
            nodes: plan,
            done,
            single: mode === "step",
            run: { id: block.id, sign, title: block.title },
          },
          signal,
        );
      } catch (e) {
        if (first && !swap && afterFailure(e).fault === "funds" && (await lacks())) return;
        throw e;
      }
      if (ready.address !== real) return show({ mode, fault: "changed" });
      show({ mode, plan, review: ready, swap });
    } catch (e) {
      show({ mode, fault: afterFailure(e).fault });
    }
  }
  async function confirmed(
    mode: RunMode,
    plan: Node[],
    done: Receipt[],
    setup: boolean,
    signal: AbortSignal,
  ) {
    reload();
    if (mode === "batch" || setup) await review(mode, plan, done, signal);
    else setSigning(undefined);
  }
  const approve = () =>
    hold(async (signal) => {
      const ready = now?.review,
        mode = now?.mode ?? "step",
        plan = kept?.nodes ?? now?.plan ?? nodes;
      if (!ready || !now) return;
      let hash: string | undefined;
      const show = (next: Signing) => {
        if (!signal.aborted) setSigning({ ...next, key });
      };
      try {
        const made = await testnetRuns.submit(ready, signal, (stage, value) => {
          hash = value ?? hash;
          show({ mode, plan, review: ready, stage, hash });
        });
        const done = [...receipts, ...made];
        if (!signal.aborted) await confirmed(mode, plan, done, ready.setup, signal);
      } catch (e) {
        const after = afterFailure(e, hash);
        show({ mode, fault: after.fault, ...(after.status === "unknown" && { hash }) });
      }
    });
  const check = () =>
    hold(async (signal) => {
      const lost = now?.hash,
        mode = now?.mode ?? "step";
      if (!lost) return;
      const show = (next: Signing) => {
        if (!signal.aborted) setSigning({ ...next, key });
      };
      show({ mode, hash: lost, stage: "confirming" });
      try {
        const made = await testnetRuns.check(lost, signal);
        if (!made) return show({ mode, hash: lost, fault: "network" });
        reload();
        if (!signal.aborted) setSigning(undefined);
      } catch (e) {
        const after = afterFailure(e, lost);
        show({
          mode,
          fault: after.fault ?? "network",
          ...(after.status === "unknown" && { hash: lost }),
        });
      }
    });
  /** The whole strategy at Testnet prices, with nothing signed. */
  async function rehearse(signal: AbortSignal) {
    setAt({ mode: "dry", id: nodes[1].id });
    try {
      const preview = await testnetRuns.preview({ nodes }, signal);
      if (!signal.aborted) setTrial({ key, receipts: preview.receipts, preview });
    } catch (e) {
      if (!signal.aborted) setSigning({ mode: "dry", fault: afterFailure(e).fault, key });
    }
    setAt(undefined);
  }
  /** `fresh` starts over, for a sample that someone ran before. */
  async function start(mode: RunMode, fresh = false, launching = false) {
    const before = fresh ? [] : receipts;
    setTrial(undefined);
    setProblem(undefined);
    if (!launching && signable && mode !== "dry" && !before.length && (!real || waiting || buys)) {
      setSigning(undefined);
      want({ sign, mode, fresh, joined: !!real });
      if (!real) tryOut!();
      return;
    }
    if (fresh) savedRuns.remove(block.id, on);
    if (real)
      return hold((signal) =>
        mode === "dry"
          ? rehearse(signal)
          : review(mode, !fresh && kept ? kept.nodes : nodes, before, signal),
      );
    if ((working.current && !working.current.signal.aborted) || before.length >= total) return;
    const stop = (working.current = new AbortController()),
      { signal } = stop;
    // The amounts stay as they were when the run began, even if the price has moved since.
    const plan = !fresh && kept ? kept.nodes : nodes;
    let done = before;
    for (const node of plan.slice(done.length + 1)) {
      setAt({ mode, id: node.id });
      try {
        const order = orderFor(node, plan, done);
        const [fill] = await Promise.all([
          order && (live ? quote(order) : modelFill(order, terms)),
          pause(paces[mode], signal),
        ]);
        if (signal.aborted) break;
        done = [...done, settle(node, plan, done, terms, fill)];
      } catch (e) {
        if (!signal.aborted)
          setProblem({
            sign,
            id: node.id,
            message: e instanceof MarketError ? e.message : "The market source did not respond.",
          });
        break;
      }
      if (mode !== "dry") save(plan, done);
      if (mode === "step") break;
    }
    if (mode === "dry" && !signal.aborted && done.length === total)
      setTrial({ key, receipts: done });
    if (working.current === stop) {
      working.current = undefined;
      setAt(undefined);
    }
  }
  useEffect(() => {
    if (!wanted || launched.current === wanted || !real || waiting) return;
    launched.current = wanted;
    void start(wanted.mode, wanted.fresh, true).finally(() =>
      want((old) => (old === wanted ? undefined : old)),
    );
  });
  /** The way to the first signature, and how much of it is done. */
  const opening =
    !wanted || (now && (now.review || now.fault || now.hash))
      ? undefined
      : {
          joined: wanted.joined,
          buys,
          swap: now?.swap,
          done: (!real ? 0 : waiting ? 1 : buys && now?.swap ? 3 : 2) - (wanted.joined ? 1 : 0),
        };
  const covered = opening
    ? []
    : now && !now.earlier
      ? (now.review?.planned.map((r) => r.id) ??
        (now.fault || now.hash ? [] : [(kept?.nodes ?? nodes)[receipts.length + 1]?.id]))
      : undefined;
  return {
    receipts,
    total,
    active: covered ?? (at ? [at.id] : []),
    busy:
      !!at ||
      opening !== undefined ||
      !!now?.stage ||
      (!!now && !now.review && !now.fault && !now.hash),
    signing: now,
    approve,
    check,
    real,
    wallet,
    missing,
    signable,
    opening,
    trial: trial?.key === key ? trial.receipts : undefined,
    preview: trial?.key === key ? trial.preview : undefined,
    earlier,
    problem: problem?.sign === sign ? problem : undefined,
    plan: kept?.nodes ?? nodes,
    start,
    /** Goes on with less capital. The caller changes the block in the same event. */
    lower: (amount: number) =>
      want({
        sign: JSON.stringify([amount, block.asset, block.legs]),
        mode: now?.mode ?? "batch",
        fresh: false,
        joined: !!real,
      }),
    stop: () => {
      working.current?.abort();
      setSigning(undefined);
      want(undefined);
    },
    closeTrial: () => setTrial(undefined),
    reset: () => {
      setTrial(undefined);
      setProblem(undefined);
      setSigning(undefined);
      savedRuns.remove(block.id, on);
    },
  };
}

export type RunModel = ReturnType<typeof useRun>;
