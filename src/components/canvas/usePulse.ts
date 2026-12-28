import { useSyncExternalStore } from "react";
import { z } from "zod";

const beat = z.strictObject({ price: z.number().positive(), age: z.number().nonnegative() });

export type Pulse = { price: number; at: number };

// One connection for the whole page.
const listeners = new Set<() => void>();
let last: Pulse | undefined, source: EventSource | undefined;
let retry: ReturnType<typeof setTimeout> | undefined;

function close() {
  clearTimeout(retry);
  source?.close();
  source = undefined;
}

function open() {
  if (source || document.hidden || !listeners.size) return;
  const now = (source = new EventSource("/api/price"));
  now.onmessage = ({ data }) => {
    try {
      const { price, age } = beat.parse(JSON.parse(data));
      last = { price, at: Date.now() - age };
    } catch {
      return;
    }
    listeners.forEach((tell) => tell());
  };
  now.onerror = () => {
    // The browser reconnects by itself after a lost line, but gives up on a refusal.
    if (now.readyState !== EventSource.CLOSED) return;
    close();
    retry = setTimeout(open, 15_000);
  };
}

const seen = () => (document.hidden ? close() : open());

function subscribe(tell: () => void) {
  listeners.add(tell);
  if (listeners.size === 1) document.addEventListener("visibilitychange", seen);
  open();
  return () => {
    listeners.delete(tell);
    if (listeners.size) return;
    document.removeEventListener("visibilitychange", seen);
    close();
  };
}

const never = () => () => {};

/** The XLM price, pushed by the server with every ledger. A hidden page hangs up and calls again when it is back. */
export const usePulse = (on: boolean) =>
  useSyncExternalStore(
    on ? subscribe : never,
    () => (on ? last : undefined),
    () => undefined,
  );
