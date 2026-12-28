import { type Transaction } from "@stellar/stellar-sdk/base";
import type { Api, Server } from "@stellar/stellar-sdk/rpc";
import { MAX_FEE } from "../payments/check";
import { ensureTestnet, hex, requirePayment, testnet } from "./network";
import { type PaymentSpec, verifyEnvelope } from "./transaction";

export type Pending = { hash: string; spec: PaymentSpec };

export type Receipt = {
  status: "SUCCESS" | "FAILED";
  hash: string;
  fee: bigint;
  ledger: number;
  createdAt: number;
  resultCodes: string[];
};

export function transactionLink(hash: string) {
  requirePayment(/^[0-9a-f]{64}$/.test(hash), "Invalid transaction hash.");
  return "https://horizon-testnet.stellar.org/transactions/" + hash;
}

export function verifyReceipt(
  record: Pending,
  response: Api.GetTransactionResponse,
): Receipt | null {
  if (response.status === "NOT_FOUND") return null;
  requirePayment(
    response.status === "SUCCESS" || response.status === "FAILED",
    "Unknown network status.",
  );
  // RPC protocol 30 returns decimal text here even though SDK 17 also types it as a number.
  const timestamp: unknown = response.createdAt;
  const createdAt =
    typeof timestamp === "string" && /^[1-9][0-9]{0,11}$/.test(timestamp)
      ? Number(timestamp)
      : timestamp;
  requirePayment(
    response.feeBump === false &&
      response.txHash === record.hash &&
      Number.isSafeInteger(response.ledger) &&
      response.ledger > 0 &&
      typeof createdAt === "number" &&
      Number.isSafeInteger(createdAt) &&
      createdAt > 0 &&
      createdAt <= record.spec.expires,
    "Transaction identifiers could not be reconciled.",
  );
  const envelope = verifyEnvelope(response.envelopeXdr.toXdr("base64"), record.spec, true);
  requirePayment(
    hex(envelope.hash()) === record.hash,
    "The receipt does not match the submitted transaction.",
  );
  const { result, feeCharged } = response.resultXdr;
  requirePayment(
    typeof feeCharged === "bigint" && feeCharged >= 0n && feeCharged <= MAX_FEE,
    "The reported fee is outside the reviewed limit.",
  );
  const results = result.type === "txSuccess" || result.type === "txFailed" ? result.results : [];
  const resultCodes = results.map((op) =>
    op.type !== "opInner"
      ? op.type
      : op.tr.type === "payment"
        ? op.tr.paymentResult.type
        : op.tr.type,
  );
  if (response.status === "SUCCESS") {
    requirePayment(
      result.type === "txSuccess" &&
        resultCodes.length === 2 &&
        resultCodes.every((code) => code === "paymentSuccess"),
      "The two payment results were not confirmed.",
    );
  } else {
    requirePayment(
      result.type !== "txSuccess" &&
        !result.type.startsWith("txFeeBump") &&
        !(resultCodes.length && resultCodes.every((code) => code === "paymentSuccess")),
      "Inconsistent transaction status.",
    );
  }
  return {
    status: response.status,
    hash: record.hash,
    fee: feeCharged,
    ledger: response.ledger,
    createdAt,
    resultCodes: resultCodes.length ? resultCodes : [result.type],
  };
}

export async function lookup(
  record: Pending,
  server: Pick<Server, "getNetwork" | "getTransaction"> = testnet,
) {
  await ensureTestnet(server);
  return verifyReceipt(record, await server.getTransaction(record.hash));
}

export async function submitSigned(
  tx: Transaction,
  server: Pick<Server, "sendTransaction"> = testnet,
) {
  // Even a transport timeout can mean the network received it. Never create a second transaction here.
  try {
    const response = await server.sendTransaction(tx);
    return response.hash === hex(tx.hash()) ? response.status : "UNKNOWN";
  } catch {
    return "UNKNOWN";
  }
}
