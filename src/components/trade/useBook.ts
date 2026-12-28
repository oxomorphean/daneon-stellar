import { useEffect, useMemo, useSyncExternalStore } from "react";
import { addToBook, DemoError, readBook } from "@/lib/demo/ledger";
import { readSnapshot, serializeDemoWrite, subscribeDemo } from "@/lib/demo/storage";
import type { Token } from "@/lib/trade/tokens";
import { demoOffers, noOrders, testnetOffers } from "@/lib/trade/orders";
import { useAccount } from "../wallet/Account";

const server = () => undefined;

/** The demo wallet, read only. Undefined while loading or when its record cannot be verified. */
export function useBook() {
  const raw = useSyncExternalStore(subscribeDemo, readSnapshot, server);
  return useMemo(() => {
    if (raw === undefined || typeof raw === "symbol") return;
    try {
      return readBook(raw);
    } catch {
      return;
    }
  }, [raw]);
}

/** Puts a holding in the demo wallet, so selling it can be tried. */
export async function addToDemo(asset: Token, amount: bigint) {
  const raw = readSnapshot();
  if (typeof raw === "symbol") throw new DemoError("storage");
  await serializeDemoWrite(raw, async (commit) => commit(addToBook(readBook(raw), asset, amount)));
}

/** Orders of whichever wallet signs. `real` ones rest on Stellar Testnet. */
export function useOrders() {
  const { signer, settlement, account } = useAccount(),
    real = signer === "wallet" && !settlement?.rehearsal,
    service = real ? testnetOffers : demoOffers,
    address = account?.address;
  const orders = useSyncExternalStore(service.subscribe, service.list, noOrders);
  useEffect(() => {
    if (real && address)
      void testnetOffers.refresh().catch(() => {
        /* The list stays empty and tries again by itself. */
      });
  }, [real, address]);
  return { orders, real };
}
