/**
 * Explicit, opt-in integration test. This file is never imported by the app.
 * No personal accounts. All keys exist only in the process, and are discarded on exit.
 */
import { strict as assert } from "node:assert";
import { units, decimal } from "../src/lib/payments/amount";
import { checkPayments } from "../src/lib/payments/check";
import { STARTING_PLAN } from "../src/lib/payments/plan";
import { hex } from "../src/lib/stellar/network";
import { readPending } from "../src/lib/stellar/pending";
import { readSnapshot } from "../src/lib/stellar/read";
import { lookup, submitSigned, type Pending } from "../src/lib/stellar/receipt";
import { createTestSession } from "../src/lib/stellar/setup";
import { authorizePayment } from "../src/lib/stellar/sign";
import { buildPayments, prepareReview, verifyEnvelope } from "../src/lib/stellar/transaction";

async function waitForReceipt(record: Pending) {
  for (let retry = 0; retry < 18; retry++) {
    await new Promise(resolve => setTimeout(resolve, 1800));
    const receipt = await lookup(record);
    if (receipt) return receipt;
  }
  throw new Error("No final status. Reconcile by hash before any retry.");
}

async function run() {
  if (!process.argv.includes("--confirm-testnet")) {
    throw new Error("Requires --confirm-testnet. Creates temporary accounts and writes only to public Stellar Testnet.");
  }
  const { view, signer, setupHash } = await createTestSession(console.log);
  const { book } = view;
  console.log("Setup confirmed", setupHash, "ledger read", view.ledger, "issuer", book.issuer);
  const initial = checkPayments(STARTING_PLAN, view);
  assert.equal(initial.ready, false);
  assert.equal(initial.branches.binh.available, units("250"));
  assert.throws(() => prepareReview(STARTING_PLAN, view), /checks/);
  console.log("App correctly blocked 500 + 300. No signature requested.");

  // Negative protocol test on these dedicated accounts only. Exercise Stellar atomicity,
  // independently of the app's preflight. This transaction deliberately fails.
  assert(view.source);
  const badSpec = { book, plan: STARTING_PLAN, sequence: view.source.sequence, expires: view.closedAt + 120 };
  const failed = verifyEnvelope(await signer.sign(buildPayments(badSpec).toXdr()), badSpec, true);
  const bad = { hash: hex(failed.hash()), spec: badSpec };
  console.log("Negative control", bad.hash, await submitSigned(failed));
  const failReceipt = await waitForReceipt(bad);
  assert.equal(failReceipt.status, "FAILED");
  assert.deepEqual(failReceipt.resultCodes, ["paymentSuccess", "paymentLineFull"]);
  const unchanged = await readSnapshot(book);
  assert.equal(unchanged.source?.line?.balance, units("1000"));
  assert.equal(unchanged.an?.line?.balance, 0n);
  assert.equal(unchanged.binh?.line?.balance, 0n);
  assert.equal(unchanged.source?.native, view.source.native - failReceipt.fee);
  console.log("Atomic rollback confirmed", failReceipt.ledger, failReceipt.resultCodes, "fee", decimal(failReceipt.fee));

  const plan = { ...STARTING_PLAN, binh: units("250") };
  const store = new Map<string, string>();
  const storage = {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => { store.set(key, value); },
    removeItem: (key: string) => { store.delete(key); },
  };
  const review = prepareReview(plan, unchanged);
  const { record, submitted } = await authorizePayment(review, signer, storage);
  assert.equal(readPending(storage)?.hash, record.hash);
  console.log("Reviewed transaction", record.hash, submitted);
  const receipt = await waitForReceipt(record);
  assert.equal(receipt.status, "SUCCESS");
  assert.deepEqual(receipt.resultCodes, ["paymentSuccess", "paymentSuccess"]);
  const after = await readSnapshot(book);
  assert.equal(after.source?.line?.balance, units("250"));
  assert.equal(after.an?.line?.balance, units("500"));
  assert.equal(after.binh?.line?.balance, units("250"));
  assert.equal(after.source?.native, unchanged.source!.native - receipt.fee);
  console.log("Verified balances: team 250, An 500, Bình 250. Ledger", receipt.ledger, "fee", decimal(receipt.fee));
}

run().catch(error => {
  console.error(error instanceof Error ? error.message.slice(0, 500) : "Testnet integration failed.");
  process.exitCode = 1;
});
