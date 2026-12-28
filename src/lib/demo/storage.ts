import { DemoError, encodeBook, type DemoBook } from "./ledger";

export const DEMO_KEY = "daneon.stellar.demo.wallet.v1";
const changeEvent = "daneon-stellar-demo-change";
export const unavailable = Symbol("unavailable");

export function readSnapshot() {
  try {
    return window.localStorage.getItem(DEMO_KEY);
  } catch {
    return unavailable;
  }
}

function notify() {
  window.dispatchEvent(new Event(changeEvent));
}

export function subscribeDemo(update: () => void) {
  const sync = (event: StorageEvent) => {
    if (!event.key || event.key === DEMO_KEY) update();
  };
  window.addEventListener("storage", sync);
  window.addEventListener("pageshow", update);
  window.addEventListener(changeEvent, update);
  return () => {
    window.removeEventListener("storage", sync);
    window.removeEventListener("pageshow", update);
    window.removeEventListener(changeEvent, update);
  };
}

// Port of demo/reconcile.ts. All writers (including reset) share one
// Stellar-only exclusive Web Lock. A second tab must never queue a stale run.
export function hasDemoWriteLock() {
  try {
    return typeof navigator !== "undefined" && typeof navigator.locks?.request === "function";
  } catch {
    return false;
  }
}

export async function serializeDemoWrite<T>(
  expected: string | null,
  work: (commit: (next: DemoBook) => void) => Promise<T>,
): Promise<T> {
  if (!hasDemoWriteLock()) throw new DemoError("lock");
  let entered = false;
  try {
    return await navigator.locks.request(
      DEMO_KEY,
      { mode: "exclusive", ifAvailable: true },
      async (lock) => {
        if (!lock) throw new DemoError("busy");
        entered = true;
        function check() {
          const raw = readSnapshot();
          if (raw === unavailable) throw new DemoError("storage");
          if (raw !== expected) {
            notify();
            throw new DemoError("changed");
          }
        }
        check();
        return work((next) => {
          check();
          const raw = encodeBook(next);
          if (raw.length > 1_000_000) throw new DemoError("limit");
          try {
            window.localStorage.setItem(DEMO_KEY, raw);
          } catch {
            throw new DemoError("storage");
          }
          expected = raw;
          notify();
        });
      },
    );
  } catch (e) {
    if (!entered && !(e instanceof DemoError)) throw new DemoError("lock");
    throw e;
  }
}
