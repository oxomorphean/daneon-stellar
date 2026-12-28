import { useEffect, useRef, useState } from "react";
import { afterFailure, type SettlementFault, type SubmitStage } from "@/lib/settlement/testnet";

/** One signature in progress. A `hash` next to a `fault` means the result is unknown and nothing may be signed again. */
export type Sending = { id: string; stage?: SubmitStage; fault?: SettlementFault; hash?: string };
type Track = (stage: SubmitStage, hash?: string) => void;

/** `work` resolves to undefined while the network has no answer yet. Leaving the page before the signature cancels it. */
export function useSend(after: () => void) {
  const [state, setState] = useState<Sending>(),
    task = useRef<AbortController>(undefined);
  useEffect(() => () => task.current?.abort(), []);
  async function run(
    id: string,
    work: (signal: AbortSignal, track: Track) => Promise<unknown>,
    known?: string,
  ) {
    if (task.current) return false;
    const stop = (task.current = new AbortController());
    let hash = known,
      done = false;
    const show = (next?: Sending) => {
      if (!stop.signal.aborted) setState(next);
    };
    show({ id, hash, stage: known ? "confirming" : "signing" });
    try {
      done =
        (await work(stop.signal, (stage, value) => {
          hash = value ?? hash;
          show({ id, stage, hash });
        })) !== undefined;
      show(done ? undefined : { id, hash, fault: "network" });
    } catch (e) {
      const end = afterFailure(e, hash);
      show({
        id,
        fault: end.fault ?? "network",
        hash: end.status === "unknown" ? hash : undefined,
      });
    }
    if (task.current === stop) task.current = undefined;
    after();
    return done;
  }
  /** Also cancels a request the wallet is still showing: a signature given after this is not sent. */
  const clear = () => {
    task.current?.abort();
    task.current = undefined;
    setState(undefined);
  };
  return { state, busy: !!state?.stage, run, clear };
}
