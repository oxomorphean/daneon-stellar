import { describe, expect, it, vi } from "vitest";
import {
  Account,
  Asset,
  Keypair,
  Memo,
  Networks,
  Operation,
  TransactionBuilder,
} from "@stellar/stellar-sdk/base";
import { decimal, units } from "@/lib/payments/amount";
import { STARTING_PLAN } from "@/lib/payments/plan";
import { hex, nowSeconds } from "@/lib/stellar/network";
import {
  LEGACY_PAYMENT,
  PENDING_KEY,
  clearRecord,
  readPending,
  savePending,
} from "@/lib/stellar/pending";
import { authorizePayment, signOnce } from "@/lib/stellar/sign";
import {
  buildPayments,
  prepareReview,
  recheck,
  verifyEnvelope,
  type PaymentSpec,
} from "@/lib/stellar/transaction";
import { setup } from "./fixtures";

function altered(spec: PaymentSpec, edit: string) {
  const { book, plan } = spec;
  const asset = new Asset(edit === "asset" ? "TEST" : "DUSD", book.issuer);
  const builder = new TransactionBuilder(new Account(book.source, String(spec.sequence)), {
    networkPassphrase: Networks.TESTNET,
    fee: edit === "fee" ? "1001" : "1000",
    timebounds: { minTime: edit === "minimum" ? 1 : 0, maxTime: spec.expires },
  });
  if (edit === "memo") builder.addMemo(Memo.text("other"));
  for (const name of ["an", "binh"] as const) {
    builder.addOperation(
      Operation.payment({
        destination: book[name],
        asset: edit === "native" ? Asset.native() : asset,
        amount: decimal(plan[name]),
        source: edit === "operation source" ? book.source : undefined,
      }),
    );
  }
  if (edit === "extra")
    builder.addOperation(Operation.bumpSequence({ bumpTo: String(spec.sequence + 10n) }));
  return builder.build().toXdr();
}

describe("the exact transaction being authorized", () => {
  it("round trips both operation amounts, time bounds, bid ceiling, issuer and signature", async () => {
    const { review, spec, signer, book } = setup();
    const unsigned = buildPayments(spec);
    expect(unsigned.networkPassphrase).toBe(Networks.TESTNET);
    expect(unsigned.sequence).toBe(String(spec.sequence + 1n));
    expect(unsigned.fee).toBe("2000");
    expect(unsigned.timeBounds).toEqual({ minTime: "0", maxTime: String(spec.expires) });
    expect(unsigned.memo.type).toBe("none");
    expect(unsigned.operations).toHaveLength(2);
    const signed = verifyEnvelope(await signer.sign(unsigned.toXdr()), spec, true);
    expect(hex(signed.hash())).toEqual(review.hash);
    expect(
      signed.operations.map((op) => {
        if (op.type !== "payment") throw new Error("not a payment");
        return [op.destination, op.asset.code, op.asset.issuer, units(op.amount)];
      }),
    ).toEqual([
      [book.an, "DUSD", book.issuer, units("500")],
      [book.binh, "DUSD", book.issuer, units("250")],
    ]);
  });

  it.each(["asset", "native", "fee", "memo", "extra", "operation source", "minimum"])(
    "blocks changed %s",
    (edit) => {
      const { spec } = setup();
      expect(() => verifyEnvelope(altered(spec, edit), spec, false)).toThrow();
    },
  );

  it("rejects new contacts, swapped amounts, issuer look-alikes, sequence drift and a longer deadline", () => {
    const { book, plan, spec } = setup();
    const other = Keypair.random().publicKey();
    for (const change of [
      { book: { ...book, source: other } },
      { book: { ...book, issuer: other } },
      { book: { ...book, an: other } },
      { book: { ...book, binh: other } },
      { plan: { ...plan, an: plan.binh, binh: plan.an } },
      { plan: { ...plan, binh: plan.binh + 1n } },
      { sequence: spec.sequence + 1n },
      { expires: spec.expires + 1 },
    ]) {
      const modified = buildPayments({ ...spec, ...change });
      expect(() => verifyEnvelope(modified.toXdr(), spec, false)).toThrow("does not match");
    }
    expect(() => verifyEnvelope("not xdr", spec, false)).toThrow();
  });

  it("rejects missing, foreign, duplicated, extra or wrong-network signatures", () => {
    const { key, spec } = setup();
    const unsigned = buildPayments(spec);
    expect(() => verifyEnvelope(unsigned.toXdr(), spec, true)).toThrow("signature count");
    const other = Keypair.random();
    unsigned.sign(other);
    expect(() => verifyEnvelope(unsigned.toXdr(), spec, true)).toThrow("signature does not match");
    unsigned.sign(key);
    expect(() => verifyEnvelope(unsigned.toXdr(), spec, true)).toThrow("signature count");
    const wrongNetwork = TransactionBuilder.fromXdr(buildPayments(spec).toXdr(), Networks.PUBLIC);
    wrongNetwork.sign(key);
    expect(() => verifyEnvelope(wrongNetwork.toXdr(), spec, true)).toThrow(
      "signature does not match",
    );
    const signed = buildPayments(spec);
    signed.sign(key);
    expect(() => verifyEnvelope(signed.toXdr(), spec, false)).toThrow("signature count");
    signed.sign(key);
    expect(() => verifyEnvelope(signed.toXdr(), spec, true)).toThrow("signature count");
  });

  it("requires a current live view, revoking approval even if new balances still suffice", () => {
    const { review, view, plan } = setup();
    expect(() => prepareReview(STARTING_PLAN, view)).toThrow("checks");
    expect(() => prepareReview(plan, { ...view, closedAt: nowSeconds() - 36 })).toThrow("Refresh");
    expect(() => recheck(review, view, review.spec.expires)).toThrow("expired");
    expect(() => recheck(review, { ...view, ledger: view.ledger - 1 })).toThrow("stale");
    expect(() => recheck(review, { ...view, ledger: view.ledger + 4 })).not.toThrow();
    expect(() => recheck({ ...review, hash: "0".repeat(64) }, view)).toThrow("changed");
    for (const field of ["an", "binh", "source"] as const) {
      const latest = structuredClone(view);
      latest[field]!.line!.limit += 1n;
      expect(() => recheck(review, latest)).toThrow("changed");
    }
    view.source!.native += 1n;
    expect(() => recheck(review, view)).toThrow("changed");
  });
});

describe("authorization and the durable reconciliation guard", () => {
  it("persists only public data before sending, and cannot repeat the request until cleared", async () => {
    const { review, signer, storage, io, key, store } = setup();
    const sign = vi.spyOn(signer, "sign");
    const send = vi.fn(async () => {
      expect(readPending(storage)?.hash).toBe(review.hash);
      return "DUPLICATE" as const;
    });
    const result = await authorizePayment(review, signer, storage, { ...io, send });
    expect(result.submitted).toBe("DUPLICATE");
    expect(readPending(storage)).toEqual(result.record);
    const raw = store.get(PENDING_KEY)!;
    expect(raw).not.toContain(key.secret());
    expect(Object.keys(JSON.parse(raw)).sort()).toEqual([
      "book",
      "expires",
      "hash",
      "network",
      "plan",
      "sequence",
    ]);
    await expect(authorizePayment(review, signer, storage, { ...io, send })).rejects.toThrow(
      "previous payment",
    );
    expect(send).toHaveBeenCalledTimes(1);
    expect(sign).toHaveBeenCalledTimes(1);
    expect(() => clearRecord(storage, "b".repeat(64))).toThrow("changed");
    clearRecord(storage, review.hash);
    expect(readPending(storage)).toBeNull();
  });

  it("blocks new settlement against legacy payouts and shares the pending slot for new writes", async () => {
    const { JOURNAL, pending } = await import("@/lib/settlement/submission");
    const { review, signer, storage, io, store } = setup();
    expect(JOURNAL).toBe(PENDING_KEY);
    await authorizePayment(review, signer, storage, {
      ...io,
      send: async () => "DUPLICATE" as const,
    });
    expect(() => pending(storage)).toThrow();
    store.set(LEGACY_PAYMENT, store.get(PENDING_KEY)!);
    store.delete(PENDING_KEY);
    expect(() => pending(storage)).toThrow();
    expect(readPending(storage)?.hash).toBe(review.hash);
    clearRecord(storage, review.hash);
    expect(pending(storage)).toBeUndefined();
  });

  it("never signs a stale review and checks sequence again after the wallet returns", async () => {
    for (const after of [true, false]) {
      const { review, view, signer, storage, io } = setup();
      const stale = structuredClone(view);
      stale.source!.sequence++;
      const read = vi
        .fn()
        .mockResolvedValueOnce(after ? view : stale)
        .mockResolvedValueOnce(stale);
      const send = vi.fn(io.send);
      const sign = vi.spyOn(signer, "sign");
      await expect(
        authorizePayment(review, signer, storage, { ...io, read, send }),
      ).rejects.toThrow("changed");
      expect(sign).toHaveBeenCalledTimes(after ? 1 : 0);
      expect(send).not.toHaveBeenCalled();
      expect(readPending(storage)).toBeNull();
    }
  });

  it("requires storage, refuses cancellation or network changes, and stops abandoned work", async () => {
    for (const issue of [
      "no storage",
      "quota",
      "cancel",
      "account",
      "network",
      "abandon",
      "tamper",
    ]) {
      const { review, spec, signer, storage, io } = setup();
      const stop = new AbortController();
      if (issue === "no storage")
        storage.getItem = () => {
          throw new Error("disabled");
        };
      if (issue === "quota")
        storage.setItem = () => {
          throw new Error("full");
        };
      if (issue === "cancel") signer.sign = vi.fn().mockRejectedValue(new Error("cancelled"));
      if (issue === "account")
        signer.check = vi
          .fn()
          .mockResolvedValueOnce(undefined)
          .mockRejectedValue(new Error("switched"));
      if (issue === "network")
        io.ensureNetwork = vi.fn().mockRejectedValue(new Error("network changed"));
      if (issue === "abandon") io.ensureNetwork = async () => stop.abort();
      if (issue === "tamper") signer.sign = vi.fn().mockResolvedValue(altered(spec, "extra"));
      const send = vi.fn(io.send);
      await expect(
        authorizePayment(review, signer, storage, { ...io, send }, stop.signal),
      ).rejects.toThrow();
      expect(send).not.toHaveBeenCalled();
    }
  });

  it("retains the exact hash if the sender unexpectedly throws and detects corrupted records", async () => {
    const { review, signer, storage, store, io } = setup();
    const send = vi.fn().mockRejectedValue(new Error("dropped"));
    await expect(authorizePayment(review, signer, storage, { ...io, send })).rejects.toThrow(
      "dropped",
    );
    expect(readPending(storage)?.hash).toBe(review.hash);
    const original = JSON.parse(store.get(PENDING_KEY)!);
    for (const extra of [
      { network: "public" },
      { plan: { ...original.plan, binh: "5" } },
      { hash: "a".repeat(64) },
      { signed: "XDR" },
      { sequence: "0" },
      { expires: 123 },
      { book: { ...original.book, an: original.book.binh } },
    ]) {
      store.set(PENDING_KEY, JSON.stringify({ ...original, ...extra }));
      expect(() => readPending(storage)).toThrow("invalid");
      expect(() => savePending(storage, review)).toThrow("invalid");
    }
  });

  it("declines concurrent submissions if the browser lock is busy", async () => {
    const { review, signer } = setup();
    const sign = vi.spyOn(signer, "sign");
    const request = vi.fn(
      async (_: string, opts: LockOptions, work: LockGrantedCallback<unknown>) => {
        expect(opts.ifAvailable).toBe(true);
        return work(null);
      },
    );
    vi.stubGlobal("navigator", { locks: { request } });
    await expect(signOnce(review, signer)).rejects.toThrow("Another tab");
    expect(sign).not.toHaveBeenCalled();
    vi.stubGlobal("navigator", {});
    await expect(signOnce(review, signer)).rejects.toThrow("Web Locks");
  });
});
