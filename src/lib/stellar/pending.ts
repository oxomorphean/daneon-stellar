import { z } from "zod";
import { readPlan, writePlan } from "../payments/plan";
import { hex, PaymentError, requirePayment } from "./network";
import type { Pending } from "./receipt";
import { buildPayments } from "./transaction";

export const LEGACY_PAYMENT = "daneon-stellar:testnet:payment:v1";
export const PENDING_KEY = "daneon.stellar.settlement.testnet.v1";
export type Journal = Pick<Storage, "getItem" | "setItem" | "removeItem">;
const key = z.string().regex(/^G[A-Z2-7]{55}$/);

const storedRecord = z.strictObject({
  network: z.literal("testnet"),
  hash: z.string().regex(/^[a-f0-9]{64}$/),
  book: z.strictObject({ source: key, issuer: key, an: key, binh: key }),
  plan: z.strictObject({ an: z.string(), binh: z.string(), reserve: z.string() }),
  sequence: z.string().regex(/^[0-9]{1,19}$/),
  expires: z.number().int().positive(),
});

export function readPending(storage: Journal): Pending | null {
  try {
    const raw = storage.getItem(LEGACY_PAYMENT) ?? storage.getItem(PENDING_KEY);
    if (raw === null) return null;
    if (raw.length > 2048) throw new Error();
    const parsed = storedRecord.parse(JSON.parse(raw));
    const spec = {
      book: parsed.book,
      plan: readPlan(parsed.plan),
      expires: parsed.expires,
      sequence: BigInt(parsed.sequence),
    };
    if (hex(buildPayments(spec).hash()) !== parsed.hash) throw new Error();
    return { spec, hash: parsed.hash };
  } catch {
    throw new PaymentError(
      "The pending record is unavailable or invalid. Check the wallet history before another payment.",
    );
  }
}

export function savePending(storage: Journal, { hash, spec }: Pending) {
  requirePayment(!readPending(storage), "A previous payment is still being reconciled.");
  try {
    // Only public review data. No keys, signatures, full envelopes or prompts.
    storage.setItem(
      PENDING_KEY,
      JSON.stringify({
        network: "testnet",
        hash,
        plan: writePlan(spec.plan),
        sequence: String(spec.sequence),
        book: spec.book,
        expires: spec.expires,
      }),
    );
    if (readPending(storage)?.hash !== hash) throw new Error();
  } catch {
    throw new PaymentError("Could not save the transaction hash. Nothing was submitted.");
  }
}

export function clearRecord(storage: Journal, hash: string) {
  requirePayment(
    readPending(storage)?.hash === hash,
    "The pending record changed. Reload before continuing.",
  );
  storage.removeItem(storage.getItem(LEGACY_PAYMENT) === null ? PENDING_KEY : LEGACY_PAYMENT);
}
