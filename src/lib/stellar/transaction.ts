import {
  Account,
  Asset,
  Keypair,
  Networks,
  Operation,
  Transaction,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import { decimal, MAX_AMOUNT, units } from "../payments/amount";
import { ASSET_CODE, BID_PER_OPERATION, checkPayments, MAX_FEE } from "../payments/check";
import { checkPlan, PAYEES, type Plan } from "../payments/plan";
import { type Directory, hex, nowSeconds, requirePayment, validateDirectory } from "./network";
import { isFresh, type Snapshot } from "./read";

export const REVIEW_DURATION = 180;

export interface PaymentSpec {
  readonly book: Directory;
  readonly plan: Plan;
  readonly sequence: bigint; // Account sequence immediately before the payment.
  readonly expires: number;
}

export interface Review {
  readonly spec: PaymentSpec;
  readonly view: Snapshot;
  readonly hash: string;
}

export function buildPayments(spec: PaymentSpec) {
  const { book, plan, sequence, expires } = spec;
  validateDirectory(book);
  checkPlan(plan);
  requirePayment(
    sequence >= 0n && sequence < MAX_AMOUNT && Number.isSafeInteger(expires) && expires > 0,
    "Invalid transaction sequence or expiration.",
  );
  const asset = new Asset(ASSET_CODE, book.issuer);
  const builder = new TransactionBuilder(new Account(book.source, sequence.toString()), {
    fee: String(BID_PER_OPERATION),
    networkPassphrase: Networks.TESTNET,
    timebounds: { minTime: 0, maxTime: expires },
  });
  for (const key of PAYEES) {
    builder.addOperation(
      Operation.payment({ destination: book[key], amount: decimal(plan[key]), asset }),
    );
  }
  return builder.build();
}

export function prepareReview(plan: Plan, view: Snapshot, now = nowSeconds()): Review {
  requirePayment(
    view.origin === "testnet" && isFresh(view.closedAt, now),
    "Refresh the Testnet accounts before review.",
  );
  requirePayment(
    view.source && checkPayments(plan, view).ready,
    "Resolve all payment checks before review.",
  );
  const spec = Object.freeze({
    book: Object.freeze({ ...view.book }),
    plan: Object.freeze({ ...plan }),
    sequence: view.source.sequence,
    expires: view.closedAt + REVIEW_DURATION,
  });
  // Preserve the displayed ledger even if the caller later updates its copy in place.
  return Object.freeze({
    spec,
    view: structuredClone(view),
    hash: hex(buildPayments(spec).hash()),
  });
}

// Ledger numbers advance normally. An economic or signing change invalidates approval.
function facts(s: Snapshot) {
  return JSON.stringify(
    [
      s.book.source,
      s.book.issuer,
      s.book.an,
      s.book.binh,
      s.baseReserve,
      s.baseFee,
      s.issuerExists,
      s.source,
      s.an,
      s.binh,
    ],
    (_, v) => (typeof v === "bigint" ? v.toString() : v),
  );
}

export function sameAccounts(a: Snapshot, b: Snapshot) {
  return b.ledger >= a.ledger && b.closedAt >= a.closedAt && facts(a) === facts(b);
}

export function recheck(review: Review, fresh: Snapshot, now = nowSeconds()) {
  requirePayment(
    now < review.spec.expires && fresh.closedAt < review.spec.expires,
    "The review expired. Review a new transaction.",
  );
  requirePayment(
    fresh.origin === "testnet" &&
      isFresh(fresh.closedAt, now) &&
      fresh.ledger >= review.view.ledger &&
      fresh.closedAt >= review.view.closedAt,
    "The ledger is stale. Refresh and review again.",
  );
  requirePayment(
    sameAccounts(review.view, fresh) &&
      checkPayments(review.spec.plan, fresh).ready &&
      hex(buildPayments(review.spec).hash()) === review.hash,
    "The balances, contacts or signing conditions changed. Review the new plan.",
  );
}

/** Decode independently. The body hash also binds preconditions, extensions, operation order and network. */
export function verifyEnvelope(encoded: string, spec: PaymentSpec, signed: boolean): Transaction {
  const tx = TransactionBuilder.fromXdr(encoded, Networks.TESTNET);
  const expected = buildPayments(spec);
  requirePayment(
    tx instanceof Transaction &&
      tx.source === spec.book.source &&
      tx.sequence === (spec.sequence + 1n).toString() &&
      tx.fee === String(MAX_FEE) &&
      tx.memo.type === "none" &&
      tx.timeBounds?.minTime === "0" &&
      tx.timeBounds.maxTime === String(spec.expires) &&
      tx.operations.length === PAYEES.length &&
      hex(tx.hash()) === hex(expected.hash()),
    "The transaction does not match this review.",
  );
  PAYEES.forEach((key, i) => {
    const op = tx.operations[i];
    requirePayment(
      op.type === "payment" &&
        !op.source &&
        op.destination === spec.book[key] &&
        op.asset.code === ASSET_CODE &&
        op.asset.issuer === spec.book.issuer &&
        units(op.amount) === spec.plan[key],
      "Unexpected operation, recipient, asset or amount.",
    );
  });
  requirePayment(tx.signatures.length === (signed ? 1 : 0), "Unexpected signature count.");
  if (signed) {
    const signer = Keypair.fromPublicKey(spec.book.source);
    const sig = tx.signatures[0];
    requirePayment(
      hex(sig.hint.value) === hex(signer.signatureHint()) &&
        signer.verify(tx.hash(), sig.signature),
      "The signature does not match this Testnet wallet.",
    );
  }
  return tx;
}
