import { describe, expect, it, vi } from "vitest";
import { Networks, xdr } from "@stellar/stellar-sdk/base";
import { Api } from "@stellar/stellar-sdk/rpc";
import { MAX_FEE } from "@/lib/payments/check";
import { nowSeconds } from "@/lib/stellar/network";
import { lookup, submitSigned, transactionLink, verifyReceipt } from "@/lib/stellar/receipt";
import { buildPayments } from "@/lib/stellar/transaction";
import { setup } from "./fixtures";

function result(fee: bigint, codes: xdr.PaymentResult[], failed = false) {
  const op = codes.map((code) => xdr.OperationResult.opInner(xdr.OperationResultTr.payment(code)));
  return new xdr.TransactionResult({
    feeCharged: fee,
    result: failed
      ? xdr.TransactionResultResult.txFailed(op)
      : xdr.TransactionResultResult.txSuccess(op),
    ext: xdr.TransactionResultExt.v0(),
  });
}

function signedPayment() {
  const { review, key, spec } = setup();
  const tx = buildPayments(spec);
  tx.sign(key);
  const ok = xdr.PaymentResult.paymentSuccess();
  const lineFull = xdr.PaymentResult.paymentLineFull();
  const confirmed = {
    ledger: 87425,
    txHash: review.hash,
    feeBump: false,
    status: Api.GetTransactionStatus.SUCCESS,
    envelopeXdr: tx.toEnvelope(),
    createdAt: nowSeconds(),
    resultXdr: result(200n, [ok, ok]),
  } as Api.GetSuccessfulTransactionResponse;
  const notFound: Api.GetMissingTransactionResponse = {
    status: Api.GetTransactionStatus.NOT_FOUND,
    txHash: review.hash,
    latestLedger: 87422,
    oldestLedger: 80000,
    latestLedgerCloseTime: nowSeconds(),
    oldestLedgerCloseTime: 1,
  };
  return { ok, lineFull, tx, review, confirmed, notFound };
}

describe("payment receipts", () => {
  it("verifies the entire signed transaction and both payment results, including timestamp text from RPC", () => {
    const { review, confirmed } = signedPayment();
    const expected = {
      hash: review.hash,
      ledger: 87425,
      fee: 200n,
      status: "SUCCESS",
      createdAt: confirmed.createdAt,
      resultCodes: ["paymentSuccess", "paymentSuccess"],
    };
    expect(verifyReceipt(review, confirmed)).toEqual(expected);
    const timestampText = { ...confirmed, createdAt: String(confirmed.createdAt) };
    expect(verifyReceipt(review, timestampText as unknown as Api.GetTransactionResponse)).toEqual(
      expected,
    );
    expect(transactionLink(review.hash)).toBe(
      "https://horizon-testnet.stellar.org/transactions/" + review.hash,
    );
    expect(() => transactionLink("../example")).toThrow();
  });

  it("reports atomic failure even though the first operation alone succeeded", () => {
    const { review, confirmed, ok, lineFull } = signedPayment();
    expect(
      verifyReceipt(review, {
        ...confirmed,
        status: Api.GetTransactionStatus.FAILED,
        resultXdr: result(200n, [ok, lineFull], true),
      }),
    ).toMatchObject({
      status: "FAILED",
      fee: 200n,
      resultCodes: ["paymentSuccess", "paymentLineFull"],
    });
  });

  it("does not display success for an incomplete, inconsistent, changed or unrelated result", () => {
    const { review, confirmed, ok, lineFull } = signedPayment();
    for (const change of [
      { feeBump: true },
      { ledger: 0 },
      { txHash: "1".repeat(64) },
      { createdAt: review.spec.expires + 1 },
      { status: Api.GetTransactionStatus.FAILED },
      { envelopeXdr: signedPayment().confirmed.envelopeXdr },
      { resultXdr: result(200n, [ok]) },
      { resultXdr: result(200n, [ok, lineFull]) },
      { resultXdr: result(200n, [ok, lineFull], true) },
      { resultXdr: result(MAX_FEE + 1n, [ok, ok]) },
      { resultXdr: result(-1n, [ok, ok]) },
    ])
      expect(() =>
        verifyReceipt(review, { ...confirmed, ...change } as Api.GetTransactionResponse),
      ).toThrow();
  });

  it("only looks up the saved hash and treats missing results or a different network as unverified", async () => {
    const { review, notFound } = signedPayment();
    const getTransaction = vi.fn(async () => notFound);
    const getNetwork = vi.fn(async () => ({
      protocolVersion: "30",
      passphrase: String(Networks.TESTNET),
    }));
    expect(await lookup(review, { getTransaction, getNetwork })).toBeNull();
    expect(getTransaction).toHaveBeenCalledWith(review.hash);
    getNetwork.mockResolvedValueOnce({ protocolVersion: "30", passphrase: Networks.PUBLIC });
    await expect(lookup(review, { getTransaction, getNetwork })).rejects.toThrow("Wrong network");
    expect(getTransaction).toHaveBeenCalledTimes(1);
  });

  it.each(["PENDING", "ERROR", "DUPLICATE", "TRY_AGAIN_LATER"] as const)(
    "treats %s as a submission only",
    async (status) => {
      const { review, tx } = signedPayment();
      const sendTransaction = vi.fn(async () => ({
        hash: review.hash,
        status,
        latestLedger: 87424,
        latestLedgerCloseTime: nowSeconds(),
      }));
      expect(await submitSigned(tx, { sendTransaction })).toBe(status);
      expect(sendTransaction).toHaveBeenCalledTimes(1);
    },
  );

  it("does not resubmit after a lost response or unexpected hash", async () => {
    const { tx } = signedPayment();
    const sendTransaction = vi
      .fn()
      .mockRejectedValueOnce(new Error("timed out"))
      .mockResolvedValueOnce({ hash: "0".repeat(64), status: "PENDING" });
    expect(await submitSigned(tx, { sendTransaction })).toBe("UNKNOWN");
    expect(sendTransaction).toHaveBeenCalledTimes(1);
    expect(await submitSigned(tx, { sendTransaction })).toBe("UNKNOWN");
    expect(sendTransaction).toHaveBeenCalledTimes(2);
  });
});
