import { units } from "../../payments/amount";
import { readQuote } from "./horizon";

/** Stellar closes a ledger about every five seconds, and no price moves between two of them. */
export const EVERY = 5_000;

export type Pulse = { price: number; at: number };
/** Hears each new price, and nothing when a read failed. */
type Listener = (pulse?: Pulse) => void;

/** One reader for everyone who watches, so a hundred visitors cost as much as one. It rests when nobody does. */
export function createPulse(read: (signal: AbortSignal) => Promise<number>, every = EVERY) {
  const listeners = new Set<Listener>();
  let last: Pulse | undefined, timer: ReturnType<typeof setTimeout> | undefined;
  let reading = false;

  async function beat() {
    const began = Date.now();
    timer = undefined;
    reading = true;
    let next: Pulse | undefined;
    try {
      next = { price: await read(AbortSignal.timeout(every * 2)), at: Date.now() };
      last = next;
    } catch {
      // Whoever is watching sees the last price grow old. The next beat tries again.
    }
    reading = false;
    for (const tell of [...listeners]) tell(next);
    if (listeners.size) timer = setTimeout(beat, Math.max(0, every - (Date.now() - began)));
  }

  return function watch(tell: Listener) {
    listeners.add(tell);
    if (last && Date.now() - last.at < every * 2) tell(last);
    if (!timer && !reading) void beat();
    return () => {
      listeners.delete(tell);
      if (listeners.size) return;
      clearTimeout(timer);
      timer = undefined;
    };
  };
}

const SIZE = "1000";

/** What one XLM brings when 1,000 are sold: the same reading the rest of the canvas starts from. */
export const watchXlm = createPulse(async (signal) => {
  const { received } = await readQuote({ from: "XLM", amount: SIZE }, signal);
  return Number(units(received)) / Number(units(SIZE));
});
