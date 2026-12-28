import {
  Asset,
  Keypair,
  Networks,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import type { Api } from "@stellar/stellar-sdk/rpc";
import { decimal, units } from "../payments/amount";
import { ensureTestnet, hex, nowSeconds, testnet } from "../stellar/network";
import { LEGACY_PAYMENT, PENDING_KEY, type Journal } from "../stellar/pending";
import type { Signer } from "../stellar/sign";
import { guard, requireState, SettlementError } from "./errors";
import type { SubmitStage, TransactionReceipt } from "./testnet";
import { savedSchema, type SavedRun } from "./runJournal";
import type { Receipt } from "../sim/execute";

export const JOURNAL = PENDING_KEY;
export type RecordTx = { hash: string; unsigned: string; run?: SavedRun; offset?: number };
export type Confirmed = TransactionReceipt & { steps?: Receipt[] };
export type Stage = (stage: SubmitStage, hash?: string) => void;

/** A record that lives and dies with this page, for keys that do the same. */
export function memory(): Journal {
  const rows = new Map<string, string>();
  return {
    getItem: (key) => rows.get(key) ?? null,
    setItem: (key, value) => {
      rows.set(key, value);
    },
    removeItem: (key) => {
      rows.delete(key);
    },
  };
}

export function review(tx: Transaction): RecordTx {
  requireState(tx.networkPassphrase === Networks.TESTNET && !tx.signatures.length, "changed");
  return { hash: hex(tx.hash()), unsigned: tx.toXdr() };
}

export function pending(store: Journal): RecordTx | undefined {
  requireState(store.getItem(LEGACY_PAYMENT) === null, "unavailable");
  const raw = store.getItem(JOURNAL);
  if (raw === null) return;
  requireState(raw.length < 200000, "unavailable");
  const record = JSON.parse(raw);
  requireState(typeof record?.unsigned === "string", "unavailable");
  const tx = TransactionBuilder.fromXdr(record.unsigned, Networks.TESTNET);
  requireState(
    tx instanceof Transaction &&
      review(tx).hash === record.hash &&
      Number(tx.timeBounds?.minTime) > 0 &&
      Number(tx.timeBounds?.maxTime) > Number(tx.timeBounds?.minTime),
    "unavailable",
  );
  if (record.run) {
    const run = savedSchema.parse(record.run),
      offset = record.offset;
    requireState(
      run.on === tx.source &&
        Number.isInteger(offset) &&
        offset >= 0 &&
        offset <= run.receipts.length &&
        run.receipts.slice(offset).every((r) => r.hash === record.hash),
      "unavailable",
    );
    return { hash: record.hash, unsigned: record.unsigned, run, offset };
  }
  return { hash: record.hash, unsigned: record.unsigned };
}

export function signed(record: RecordTx, encoded: string) {
  const tx = TransactionBuilder.fromXdr(encoded, Networks.TESTNET);
  requireState(
    tx instanceof Transaction && hex(tx.hash()) === record.hash && tx.signatures.length === 1,
    "changed",
  );
  const key = Keypair.fromPublicKey(tx.source),
    sig = tx.signatures[0];
  requireState(
    hex(key.signatureHint()) === hex(sig.hint.value) && key.verify(tx.hash(), sig.signature),
    "rejected",
  );
  return tx;
}

export function reconcile(
  record: RecordTx,
  response: Api.GetTransactionResponse,
): TransactionReceipt | undefined {
  const { hash } = record;
  requireState(response.txHash === hash);
  const tx = TransactionBuilder.fromXdr(record.unsigned, Networks.TESTNET);
  requireState(tx instanceof Transaction && hex(tx.hash()) === hash);
  const start = Number(tx.timeBounds?.minTime),
    end = Number(tx.timeBounds?.maxTime);
  if (response.status === "NOT_FOUND") {
    const oldest = Number(response.oldestLedgerCloseTime),
      latest = Number(response.latestLedgerCloseTime);
    if (
      Number.isSafeInteger(oldest) &&
      oldest > 0 &&
      oldest <= start &&
      Number.isSafeInteger(latest) &&
      latest > end
    )
      throw new SettlementError("expired");
    return;
  }
  const at = Number(response.createdAt),
    { ledger } = response;
  requireState(
    response.feeBump === false &&
      Number.isSafeInteger(ledger) &&
      ledger > 0 &&
      Number.isSafeInteger(at) &&
      at >= start &&
      at <= end,
  );
  const confirmed = signed(record, response.envelopeXdr.toXdr("base64"));
  const { feeCharged, result } = response.resultXdr;
  requireState(feeCharged >= 0n && feeCharged <= BigInt(confirmed.fee));
  if (response.status === "FAILED") {
    requireState(result.type !== "txSuccess" && !result.type.startsWith("txFeeBump"));
    if (result.type === "txFailed")
      requireState(
        result.results.some((r) => r.type !== "opInner" || !r.tr.value.type.endsWith("Success")),
      );
    throw new SettlementError("failed");
  }
  requireState(
    response.status === "SUCCESS" &&
      result.type === "txSuccess" &&
      result.results.length === confirmed.operations.length,
  );
  const swaps: string[] = [];
  let offer: TransactionReceipt["offer"];
  result.results.forEach((r, i) => {
    const op = confirmed.operations[i];
    requireState(
      r.type === "opInner" && r.tr.type === op.type && r.tr.value.type.endsWith("Success"),
    );
    if (op.type === "pathPaymentStrictSend" && r.tr.type === "pathPaymentStrictSend") {
      const path = r.tr.pathPaymentStrictSendResult;
      requireState(path.type === "pathPaymentStrictSendSuccess");
      const last = path.success.last;
      requireState(
        last.amount >= units(op.destMin) &&
          Asset.fromOperation(last.asset).equals(op.destAsset) &&
          last.destination.toXdr("base64") ===
            Keypair.fromPublicKey(op.destination).xdrPublicKey().toXdr("base64"),
      );
      swaps.push(decimal(last.amount));
    }
    if (
      op.type === "manageSellOffer" &&
      units(op.amount, true) > 0n &&
      r.tr.type === "manageSellOffer"
    ) {
      const placed = r.tr.manageSellOfferResult;
      requireState(placed.type === "manageSellOfferSuccess");
      const { offersClaimed, offer: left } = placed.success;
      offer =
        left.type === "manageOfferDeleted" ? "filled" : offersClaimed.length ? "part" : "open";
    }
  });
  return {
    hash,
    ledger,
    at: at * 1000,
    feeXlm: decimal(feeCharged),
    ...(swaps.length === 1 && { received: swaps[0] }),
    ...(swaps.length > 1 && { swaps }),
    ...(offer && { offer }),
  };
}

type Observe = (response: Api.GetTransactionResponse) => void;

export async function check(store: Journal, hash: string, signal: AbortSignal, observe?: Observe) {
  const record = pending(store);
  requireState(record?.hash === hash, "changed");
  signal.throwIfAborted();
  await ensureTestnet();
  const response = await testnet.getTransaction(hash);
  signal.throwIfAborted();
  let receipt: Confirmed | undefined;
  try {
    receipt = reconcile(record, response);
    if (!receipt) return;
  } catch (e) {
    if (!(e instanceof SettlementError) || (e.code !== "failed" && e.code !== "expired"))
      throw new SettlementError("network");
    clear();
    throw e;
  }
  observe?.(response);
  if (record.run)
    receipt.steps = await (await import("./runs")).recover(store, record, receipt, signal);
  clear();
  return Object.freeze(receipt);

  function clear() {
    requireState(pending(store)?.hash === hash);
    store.removeItem(JOURNAL);
  }
}

export async function submit(
  store: Journal,
  record: RecordTx,
  signer: Signer,
  signal: AbortSignal,
  stage: Stage,
  enabled: () => Promise<void>,
  observe?: Observe,
) {
  const tx = TransactionBuilder.fromXdr(record.unsigned, Networks.TESTNET);
  requireState(
    tx instanceof Transaction && tx.source === signer.source && review(tx).hash === record.hash,
    "changed",
  );
  const fresh = () => {
    signal.throwIfAborted();
    requireState(!pending(store), "unavailable");
    requireState(nowSeconds() < Number(tx.timeBounds?.maxTime), "changed");
  };
  fresh();
  await Promise.all([enabled(), signer.check(), ensureTestnet()]);
  fresh();
  stage("signing");
  signal.throwIfAborted();
  const encoded = await guard(() => signer.sign(record.unsigned), "rejected");
  signal.throwIfAborted();
  const approved = await guard(async () => signed(record, encoded), "changed");
  const [account] = await Promise.all([
    testnet.getAccount(tx.source),
    enabled(),
    signer.check(),
    ensureTestnet(),
  ]);
  requireState(BigInt(account.sequenceNumber()) + 1n === BigInt(tx.sequence), "changed");
  fresh();
  store.setItem(JOURNAL, JSON.stringify(record));
  requireState(
    pending(store)?.hash === record.hash && store.getItem(JOURNAL) === JSON.stringify(record),
    "unavailable",
  );
  stage("submitting", record.hash);
  signal.throwIfAborted();
  // A transport error or duplicate response is never permission to submit again.
  try {
    await testnet.sendTransaction(approved);
  } catch {
    stage("confirming", record.hash);
    throw new SettlementError("network");
  }
  stage("confirming", record.hash);
  for (let i = 0; i < 10; i++) {
    const receipt = await check(store, record.hash, signal, observe);
    if (receipt) return receipt;
    await new Promise((resolve) => setTimeout(resolve, 1400));
  }
  throw new SettlementError("network");
}
