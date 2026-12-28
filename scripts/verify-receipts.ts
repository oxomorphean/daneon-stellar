import { strict as assert } from "node:assert";
import { decimal } from "../src/lib/payments/amount";
import { hex } from "../src/lib/stellar/network";
import { lookup, transactionLink } from "../src/lib/stellar/receipt";
import { buildPayments } from "../src/lib/stellar/transaction";
import { PUBLIC_RECORDS } from "./public-records";

async function verify() {
  for (const record of PUBLIC_RECORDS) {
    assert.equal(
      hex(buildPayments(record.spec).hash()),
      record.hash,
      "Public payment details do not reproduce the hash",
    );
    const receipt = await lookup(record);
    assert(
      receipt,
      "No RPC result. It may have expired or Testnet may have reset. This is not proof of failure.",
    );
    assert.equal(receipt.status, record.status);
    assert.equal(receipt.ledger, record.ledger);
    assert.equal(receipt.fee, 200n);
    assert.deepEqual(receipt.resultCodes, [
      "paymentSuccess",
      record.status === "FAILED" ? "paymentLineFull" : "paymentSuccess",
    ]);
    console.log(
      receipt.status,
      receipt.ledger,
      decimal(receipt.fee),
      "XLM",
      transactionLink(receipt.hash),
    );
  }
}

verify().catch((error) => {
  console.error(
    error instanceof Error ? error.message.slice(0, 400) : "Could not verify Testnet receipts",
  );
  process.exitCode = 1;
});
