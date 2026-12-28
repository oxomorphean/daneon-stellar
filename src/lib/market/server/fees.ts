import { Address, Networks, TransactionBuilder, xdr } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import {
  feesSchema,
  fresh,
  HOUR,
  POOL,
  receipt,
  requireData,
  SAC,
  type Fees,
  type Receipt,
} from "../types";
import { health } from "./blend";
import { batches, cached, HORIZON, request, rpc, sourced } from "./transport";

const uint = z
  .string()
  .regex(/^[1-9]\d{0,10}$/)
  .transform(Number);

const stat = z.object({
  last_ledger: uint,
  last_ledger_base_fee: uint,
  fee_charged: z.object({ p50: uint }),
});

const current = z.object({
  history_latest_ledger: z.int().positive(),
  history_latest_ledger_closed_at: z.iso.datetime(),
  network_passphrase: z.literal("Public Global Stellar Network ; September 2015"),
});

const operations = ["supply", "withdraw"] as const;
const topics = operations.map((s) => xdr.ScVal.scvSymbol(s).toXdr("base64"));
const assetTopics = [SAC.USDC, SAC.XLM].map((a) => Address.fromString(a).toScVal().toXdr("base64"));
const hash = z.string().regex(/^[0-9a-f]{64}$/);

const event = z.object({
  type: z.literal("contract"),
  contractId: z.literal(POOL),
  ledger: z.int().positive(),
  ledgerClosedAt: z.iso.datetime(),
  txHash: hash,
  topic: z.array(z.string().max(220)).length(3),
});

const transaction = z.object({
  successful: z.literal(true),
  hash,
  ledger: z.int().positive(),
  fee_charged: uint,
  created_at: z.iso.datetime(),
  envelope_xdr: z.string().min(1).max(240_000),
});

export function verifyFee(raw: unknown, source: unknown): Receipt {
  const t = transaction.parse(raw),
    e = event.parse(source);
  const asset = assetTopics.indexOf(e.topic[1]);
  requireData(
    t.hash === e.txHash &&
      t.ledger === e.ledger &&
      t.created_at === e.ledgerClosedAt &&
      asset >= 0 &&
      topics.includes(e.topic[0]),
    "Receipt does not match the pool event.",
  );
  const tx = TransactionBuilder.fromXDR(t.envelope_xdr, Networks.PUBLIC);
  const op = tx.operations[0];
  requireData(
    Buffer.from(tx.hash()).toString("hex") === t.hash &&
      tx.operations.length === 1 &&
      op.type === "invokeHostFunction" &&
      op.func.type === "hostFunctionTypeInvokeContract",
    "The charged transaction has an unexpected envelope.",
  );
  const direct = Address.fromScAddress(op.func.value.contractAddress).toString() === POOL;
  return receipt.parse({
    hash: t.hash,
    ledger: t.ledger,
    at: Date.parse(t.created_at),
    fee: t.fee_charged,
    asset: asset === 0 ? "USDC" : "XLM",
    via: direct ? "pool" : "wrapper",
  });
}

const feeCache = cached<NonNullable<Fees["blend"]>>(900_000, 40_000, 1);

async function poolFees(signal: AbortSignal): Promise<NonNullable<Fees["blend"]>> {
  const head = await health(signal);
  // One bounded query per lookback. The sample is a pool transaction cost, including any wrapper.
  for (const width of [1800, 9000]) {
    const startLedger = head.ledger - width;
    const response = await rpc(
      "getEvents",
      {
        startLedger,
        endLedger: head.ledger,
        filters: [
          {
            type: "contract",
            contractIds: [POOL],
            topics: topics.map((t) => [t, "*", "*"]),
          },
        ],
        pagination: { limit: 1000 },
      },
      signal,
    );
    const { events } = z.object({ events: z.array(event).max(1000) }).parse(response);
    const unique = new Set<string>();
    const byAction = topics.map((topic) =>
      events
        .filter((e) => {
          const time = Date.parse(e.ledgerClosedAt);
          return (
            e.topic[0] === topic &&
            assetTopics.includes(e.topic[1]) &&
            e.ledger >= startLedger &&
            e.ledger < head.ledger &&
            fresh(time, head.at, 24 * HOUR)
          );
        })
        .sort((a, b) => b.ledger - a.ledger)
        .filter((e) => {
          if (unique.has(e.txHash)) return false;
          unique.add(e.txHash);
          return true;
        })
        .slice(0, 3),
    );
    if (byAction.some((a) => a.length < 3) && width === 1800) continue;
    requireData(
      byAction.every((a) => a.length > 0),
      "No recent deposit and withdrawal fee samples.",
    );
    const receipts = await batches(byAction.flat(), 3, async (e) =>
      verifyFee(
        await request(HORIZON + "/transactions/" + e.txHash, undefined, signal, 1_200_000),
        e,
      ),
    );
    return {
      pool: POOL,
      supply: receipts.slice(0, byAction[0].length),
      withdraw: receipts.slice(byAction[0].length),
    };
  }
  throw new Error("Missing fee observations");
}

const statsCache = cached<Omit<Fees, "blend">>(25_000, 20_000, 1);

async function classic(signal: AbortSignal) {
  const [stats, root] = await Promise.all([
    request(HORIZON + "/fee_stats", undefined, signal).then((v) => stat.parse(v)),
    request(HORIZON, undefined, signal).then((v) => current.parse(v)),
  ]);
  const at = Date.parse(root.history_latest_ledger_closed_at);
  requireData(
    fresh(at, Date.now(), 60_000) &&
      Math.abs(stats.last_ledger - root.history_latest_ledger) < 15 &&
      stats.fee_charged.p50 >= stats.last_ledger_base_fee,
    "Stale or inconsistent network fee statistics.",
  );
  return {
    ledger: stats.last_ledger,
    classic: stats.fee_charged.p50,
    base: stats.last_ledger_base_fee,
    at,
  };
}

export async function getFees(blend: boolean) {
  const [stats, pool] = await Promise.all([
    statsCache("classic", (s) => sourced("Stellar fees", () => classic(s))),
    blend ? feeCache(POOL, (s) => sourced("Blend fees", () => poolFees(s))) : null,
  ]);
  return feesSchema.parse({ ...stats, blend: pool });
}
