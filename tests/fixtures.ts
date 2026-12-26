import { Keypair } from "@stellar/stellar-sdk/base";
import { units } from "@/lib/payments/amount";
import { STARTING_PLAN } from "@/lib/payments/plan";
import { SAMPLE } from "@/lib/payments/sample";
import { nowSeconds } from "@/lib/stellar/network";
import type { Snapshot } from "@/lib/stellar/read";
import { disposableSigner } from "@/lib/stellar/sign";
import { prepareReview } from "@/lib/stellar/transaction";

// All ephemeral identities are generated per test. No account is funded and no network is contacted.
export function setup() {
  const key = Keypair.random();
  const book = {
    source: key.publicKey(),
    issuer: Keypair.random().publicKey(), an: Keypair.random().publicKey(), binh: Keypair.random().publicKey(),
  };
  const view: Snapshot = {
    ...structuredClone(SAMPLE), origin: "testnet", ledger: 87421, closedAt: nowSeconds(),
    book, baseReserve: units("0.5"),
  };
  view.source!.sequence = 987654321012345n;
  const plan = { ...STARTING_PLAN, binh: units("250") };
  const review = prepareReview(plan, view);
  const signer = disposableSigner(key);
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  const io = {
    read: async () => view,
    send: async () => "PENDING" as const,
    ensureNetwork: async () => {},
  };
  return { view, book, signer, key, plan, review, spec: review.spec, storage, store, io };
}
