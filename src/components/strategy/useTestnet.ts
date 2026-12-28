import { useEffect, useRef, useState } from "react";
import type { SigningGroup } from "@/lib/settlement/groups";
import {
  afterFailure,
  keeps,
  SettlementError,
  type GroupState,
  type Prepared,
  type Recipients,
  type SettlementFault,
  type TestnetSettlement,
} from "@/lib/settlement/testnet";
import type { Plan } from "@/lib/strategy/schema";

// One signature at a time. The next group is prepared from confirmed receipts only.
export function useTestnet(
  service: TestnetSettlement | undefined,
  plan: Plan,
  groups: SigningGroup[],
  minimums?: Prepared["minimums"],
  slippage?: number,
) {
  const [address, setAddress] = useState<string>();
  const [prepared, setPrepared] = useState<Prepared>();
  const [states, setStates] = useState<GroupState[]>(() =>
    groups.map(() => ({ status: "waiting" })),
  );
  const [recipients, setRecipients] = useState<Recipients>({});
  // A submission from a closed window or another diagram. It is never matched to a group here.
  const [earlier, setEarlier] = useState<{ hash: string; settled?: "done" | "failed" }>();
  const [busy, setBusy] = useState(false);
  const [fault, setFault] = useState<SettlementFault>();
  const task = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      task.current?.abort();
      task.current = null;
    },
    [],
  );
  const next = states.findIndex((s) => s.status !== "done");
  const blocked = !!earlier && !earlier.settled;
  const unknown = states.find((s) => s.status === "unknown");

  async function perform(
    action: (service: TestnetSettlement, signal: AbortSignal) => Promise<void>,
  ) {
    if (!service || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setBusy(true);
    setFault(undefined);
    try {
      await action(service, controller.signal);
    } catch (e) {
      if (!controller.signal.aborted) setFault(e instanceof SettlementError ? e.code : "network");
    } finally {
      if (task.current === controller) {
        task.current = null;
        setBusy(false);
      }
    }
  }
  function put(index: number, state: GroupState) {
    setStates((all) => all.map((old, i) => (i === index ? state : old)));
  }
  async function prepareNext(service: TestnetSettlement, signal: AbortSignal, done = states) {
    setPrepared(undefined);
    const index = done.findIndex((s) => s.status !== "done");
    if (index < 0) return;
    const draft = await service.prepare(
      {
        plan,
        group: groups[index],
        recipients,
        ...(minimums && { minimums }),
        ...(slippage !== undefined && { slippage }),
        completed: done.flatMap((s) => (s.receipt ? [s.receipt] : [])),
      },
      signal,
    );
    if (minimums && !keeps(minimums, draft.minimums)) throw new SettlementError("changed");
    if (!signal.aborted) setPrepared(draft);
  }

  const connect = () =>
    perform(async (service, signal) => {
      const account = await service.connect(signal);
      if (signal.aborted) return;
      setAddress(account.address);
      if (account.pending) {
        setEarlier({ hash: account.pending });
        return;
      }
      await prepareNext(service, signal);
    });
  const prepare = () => perform((service, signal) => prepareNext(service, signal));
  const sign = () =>
    perform(async (service, signal) => {
      if (!prepared || unknown || blocked || next < 0) return;
      let hash: string | undefined;
      try {
        put(next, { status: "signing" });
        const receipt = await service.submit(prepared, signal, (status, value) => {
          hash = value ?? hash;
          if (!signal.aborted) put(next, { status, hash });
        });
        if (signal.aborted) return;
        const done = states.map((s, i): GroupState =>
          i === next ? { status: "done", hash: receipt.hash, receipt } : s,
        );
        setStates(done);
        await prepareNext(service, signal, done);
      } catch (e) {
        if (signal.aborted) return;
        // A failure while preparing the following group leaves this receipt intact.
        setStates((all) =>
          all[next].status === "done"
            ? all
            : all.map((s, i) => (i === next ? afterFailure(e, hash) : s)),
        );
        setPrepared(undefined);
        throw e;
      }
    });
  const recheck = () =>
    perform(async (service, signal) => {
      if (!unknown?.hash) return;
      const index = states.indexOf(unknown);
      let receipt;
      try {
        receipt = await service.check(unknown.hash, signal);
      } catch (e) {
        if (!signal.aborted) put(index, afterFailure(e, unknown.hash));
        throw e;
      }
      if (!receipt || signal.aborted) return;
      const done = states.map((s, i): GroupState =>
        i === index ? { status: "done", hash: receipt.hash, receipt } : s,
      );
      setStates(done);
      await prepareNext(service, signal, done);
    });
  // Stay on the review after an earlier payment resolves, so nobody repeats it by reflex.
  const recheckEarlier = () =>
    perform(async (service, signal) => {
      if (!earlier) return;
      try {
        const receipt = await service.check(earlier.hash, signal);
        if (receipt && !signal.aborted) setEarlier({ ...earlier, settled: "done" });
      } catch (e) {
        if (!signal.aborted && afterFailure(e, earlier.hash).status === "failed")
          setEarlier({ ...earlier, settled: "failed" });
        else throw e;
      }
    });
  const createRecipients = (steps: number[]) =>
    perform(async (service, signal) => {
      const made = await service.createRecipients?.(steps, signal);
      if (made && !signal.aborted) setRecipients(made);
    });
  return {
    earlier,
    blocked,
    recipients,
    setRecipients,
    createRecipients,
    recheckEarlier,
    address,
    prepared,
    states,
    busy,
    fault,
    next,
    unknown,
    finished: next < 0 && states.length > 0,
    connect,
    prepare,
    sign,
    recheck,
  };
}
