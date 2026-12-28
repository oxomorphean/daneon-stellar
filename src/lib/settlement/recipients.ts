import { Keypair, Operation } from "@stellar/stellar-sdk/base";
import { ensureTestnet, FRIEND_BOT } from "../stellar/network";
import { disposableSigner } from "../stellar/sign";
import { MAX_STEPS } from "../strategy/schema";
import { requireState } from "./errors";
import { builder, readJson, snapshot, spend } from "./ledger";
import type { Runtime } from "./service";
import { pending, review, submit } from "./submission";
import type { Recipients } from "./testnet";

export async function createRecipients(io: Runtime, steps: number[], signal: AbortSignal) {
  requireState(
    steps.length > 0 &&
      new Set(steps).size === steps.length &&
      steps.every((id) => Number.isSafeInteger(id) && id >= 1 && id <= MAX_STEPS),
    "unavailable",
  );
  const issuer = await io.issuer(signal),
    made: Recipients = {},
    store = io.store();
  await ensureTestnet();
  for (const id of steps) {
    requireState(!pending(store) && (await io.issuer(signal)) === issuer, "unavailable");
    const signer = disposableSigner(Keypair.random());
    await readJson(FRIEND_BOT + "/?addr=" + signer.source, signal);
    const view = await snapshot(signer.source, issuer);
    requireState(view.canOpen, "trustline");
    const tx = builder(view)
      .addOperation(Operation.changeTrust({ asset: view.assets.USDC }))
      .build();
    spend(view.funds, "XLM", view.reserve + BigInt(tx.fee));
    await submit(
      store,
      review(tx),
      signer,
      signal,
      () => {},
      async () => {
        requireState((await io.issuer(signal)) === issuer, "changed");
      },
    );
    made[id] = signer.source;
  }
  return made;
}
