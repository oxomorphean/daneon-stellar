import { useMemo, useSyncExternalStore } from "react";
import { readBook } from "@/lib/demo/ledger";
import { readSnapshot, subscribeDemo } from "@/lib/demo/storage";
import { demoOffers, noOrders } from "@/lib/trade/orders";

const server=()=>undefined;
/** The demo wallet, read only. Undefined while loading or when its record cannot be verified. */
export function useBook() {
  const raw=useSyncExternalStore(subscribeDemo,readSnapshot,server);
  return useMemo(()=>{ if (raw===undefined || typeof raw==="symbol") return; try { return readBook(raw); } catch { return; } },[raw]);
}
export const useOrders=()=>useSyncExternalStore(demoOffers.subscribe,demoOffers.list,noOrders);
