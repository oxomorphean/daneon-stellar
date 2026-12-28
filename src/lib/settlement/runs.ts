import { z } from "zod";
import { decimal, units } from "../payments/amount";
import type { Signer } from "../stellar/sign";
import { backs, sampleDesk, type DeskTerms, type Node } from "../sim/desk";
import { orderFor, settle, type Change, type Receipt } from "../sim/execute";
import { blendPrices, simulated, submitCall, type BlendMove } from "./blend";
import { guard, requireState } from "./errors";
import { amount, builder, coin, horizon, snapshot, type View } from "./ledger";
import { openLine, swap } from "./payments";
import { poolFor } from "./pool";
import { runtime, type Runtime } from "./service";
import { isBlend, nextGroup, type RunService, type RunReview } from "./strategy";
import { check, pending, review, submit, type RecordTx } from "./submission";
import { archive, savedSchema } from "./runJournal";
import type { Journal } from "../stellar/pending";

import type { TransactionReceipt } from "./testnet";

const text = (n: number) => n.toFixed(7);

type Swapped = { step: string; pool: boolean };
type Approval = { record: RecordTx; signer: Signer; issuer: string };

/** Builds the transaction and the receipts it leads to if every conversion gives its minimum. */
export async function buildRun(
  view: View,
  nodes: Node[],
  done: Receipt[],
  single: boolean,
  signal: AbortSignal,
) {
  const steps = nextGroup(nodes, done.length, single),
    acts = steps.filter((n) => n.kind !== "keep"),
    planned: Receipt[] = [],
    swapped: Swapped[] = [];
  requireState(acts.length, "unavailable");
  // Never start what the wallet cannot finish: the whole capital must be there before the first signature.
  requireState(
    done.some((r) => r.hash) || view.funds[coin(nodes[0].coin)] >= amount(text(nodes[0].amount)),
    "funds",
  );
  const so = () => [...done, ...planned];
  if (isBlend(acts[0])) {
    if (acts.some((n) => n.kind === "borrow" && n.coin === "USDC") && !view.funds.trust) {
      const draft = builder(view);
      openLine(draft, view);
      const tx = draft.build();
      requireState(view.funds.XLM >= BigInt(tx.fee), "funds");
      return { tx, planned, swapped, setup: true };
    }
    // A loan is a share of the collateral as Blend values it, so the LTV on screen is the LTV Blend sees.
    const terms: DeskTerms = {
      ...sampleDesk,
      oracle: acts.some((n) => n.kind === "borrow") ? (await blendPrices(view)).XLM : undefined,
    };
    const moves = steps.flatMap((node): BlendMove[] => {
      const receipt = settle(node, nodes, so(), terms);
      planned.push(receipt);
      if (node.kind === "keep") return [];
      return [
        {
          kind: node.kind === "supply" ? "lend" : "borrow",
          asset: coin(node.coin),
          input: amount(text(receipt.out)),
          collateral: backs(nodes, node.id),
        },
      ];
    });
    return { tx: await simulated(view, submitCall(view, moves)), planned, swapped, setup: false };
  }
  const draft = builder(view);
  let lowest = view.funds.XLM,
    pool: Awaited<ReturnType<typeof poolFor>> | undefined;
  for (const node of steps) {
    const order = orderFor(node, nodes, so());
    let fill;
    if (order) {
      const { minimum, via } = await swap(
        draft,
        view,
        coin(order.from),
        coin(order.to),
        amount(text(order.amount)),
        planned.length,
        undefined,
        signal,
      );
      fill = {
        received: Number(minimum.amount),
        via: via.map((a) => (a === "native" ? "XLM" : a.split(":")[0])),
        live: true,
      };
      swapped.push({ step: node.id, pool: node.kind === "pool" });
    }
    const receipt = settle(node, nodes, so(), sampleDesk, fill);
    if (node.kind === "pool") {
      if (!order && !view.funds.trust) requireState(false, "trustline");
      pool ??= await poolFor(view);
      const most = (c: "XLM" | "USDC") =>
        amount(text(receipt.changes.find((x) => x.place === "pool" && x.coin === c)?.amount ?? 0));
      const fit = pool.atPrice(draft, most("XLM"), most("USDC"));
      receipt.changes = poolChanges(receipt, { XLM: decimal(fit.XLM), USDC: decimal(fit.USDC) });
    }
    planned.push(receipt);
    if (view.funds.XLM < lowest) lowest = view.funds.XLM;
  }
  const tx = draft.build();
  requireState(lowest >= BigInt(tx.fee), "funds");
  return { tx, planned, swapped, setup: false };
}

/** Wallet and pool movements from what the pool really took. */
export function poolChanges(
  { fill }: Pick<Receipt, "fill">,
  put: { XLM: string; USDC: string },
): Change[] {
  return (["XLM", "USDC"] as const)
    .flatMap((c): Change[] => {
      const swapped =
          fill?.from === c
            ? -units(text(fill.spent))
            : fill?.to === c
              ? units(text(fill.received))
              : 0n,
        amount = units(put[c]);
      return [
        { place: "wallet", coin: c, amount: Number(decimal(swapped - amount)) },
        { place: "pool", coin: c, amount: Number(decimal(amount)) },
      ];
    })
    .filter((c) => c.amount !== 0);
}

/** Replaces each promised minimum with what the network paid out. */
export function settled(
  planned: Receipt[],
  swapped: Swapped[],
  receipt: TransactionReceipt,
  deposits: { XLM: string; USDC: string }[],
): Receipt[] {
  const got = receipt.swaps ?? (receipt.received ? [receipt.received] : []);
  requireState(got.length === swapped.length);
  let pools = 0;
  return planned.map((old) => {
    const at = swapped.findIndex((s) => s.step === old.id),
      fill = at >= 0 && old.fill ? { ...old.fill, received: Number(got[at]) } : old.fill;
    const base = { ...old, at: receipt.at, hash: receipt.hash, ...(fill && { fill }) };
    if (old.changes.some((c) => c.place === "pool")) {
      const put = deposits[pools++] ?? {
        XLM: text(old.changes.find((c) => c.place === "pool" && c.coin === "XLM")?.amount ?? 0),
        USDC: text(old.changes.find((c) => c.place === "pool" && c.coin === "USDC")?.amount ?? 0),
      };
      return {
        ...base,
        ...(pools > deposits.length ? { estimated: true as const } : {}),
        changes: poolChanges(base, put),
      };
    }
    if (!fill || at < 0) return base;
    return {
      ...base,
      out: fill.received,
      changes: old.changes.map((c) =>
        c.coin === fill.to && c.amount > 0 ? { ...c, amount: fill.received } : c,
      ),
    };
  });
}

const deposited = z.string().refine((s) => {
  try {
    return units(s) > 0n;
  } catch {
    return false;
  }
});

const effects = z.object({
  _embedded: z.object({
    records: z.array(
      z.object({
        type: z.string(),
        reserves_deposited: z
          .array(z.object({ asset: z.string(), amount: deposited }))
          .length(2)
          .optional(),
      }),
    ),
  }),
});

/** Horizon follows the ledger by a few seconds. Without it the planned deposit is shown. */
async function depositsOf(hash: string, signal: AbortSignal) {
  for (let i = 0; i < 5; i++) {
    try {
      const { records } = effects.parse(
        await horizon("/transactions/" + hash + "/effects?limit=50", signal),
      )._embedded;
      return records.flatMap((r) =>
        r.type === "liquidity_pool_deposited" && r.reserves_deposited
          ? [
              {
                XLM: r.reserves_deposited.find((x) => x.asset === "native")!.amount,
                USDC: r.reserves_deposited.find((x) => x.asset !== "native")!.amount,
              },
            ]
          : [],
      );
    } catch {
      if (signal.aborted) break;
      await new Promise((done) => setTimeout(done, 1200));
    }
  }
  return [];
}

export async function recover(
  store: Journal,
  record: RecordTx,
  receipt: TransactionReceipt,
  signal: AbortSignal,
) {
  const run = record.run!,
    done = run.receipts.slice(0, record.offset),
    planned = run.receipts.slice(record.offset);
  const pools = planned.some((r) => r.changes.some((c) => c.place === "pool"));
  const swapped = planned
    .filter((r) => r.fill)
    .map((r) => ({ step: r.id, pool: r.changes.some((c) => c.place === "pool") }));
  const deposits = pools ? await depositsOf(receipt.hash, signal) : [];
  const count = planned.filter((r) => r.changes.some((c) => c.place === "pool")).length;
  const made = settled(planned, swapped, receipt, deposits.length === count ? deposits : []);
  if (made.length) archive(store, { ...run, at: receipt.at, receipts: [...done, ...made] });
  return made;
}

export function createRuns(io: Runtime) {
  const records = new WeakMap<RunReview, Approval>();
  return {
    terms: (signal) => guard(async () => (await import("./preview")).termsFor(io, signal)),
    preview: ({ nodes }, signal) =>
      guard(async () => (await import("./preview")).previewFor(io, nodes, signal)),
    pending: () => guard(async () => pending(io.store())?.hash),
    fund: (ask, signal) => guard(async () => (await import("./fund")).fundFor(io, ask, signal)),
    prepare: (ask, signal) =>
      guard(async () => {
        const { nodes, done, single, run } = structuredClone(ask);
        requireState(!pending(io.store()), "unavailable");
        const issuer = await io.issuer(signal),
          signer = await io.connect();
        await signer.check();
        const view = await snapshot(
          signer.source,
          issuer,
          [],
          nextGroup(nodes, done.length, single).some(isBlend),
        );
        const { tx, planned, setup } = await buildRun(view, nodes, done, single, signal);
        signal.throwIfAborted();
        requireState(Date.now() < Number(tx.timeBounds!.maxTime) * 1000, "changed");
        for (const r of planned) {
          r.changes.forEach(Object.freeze);
          Object.freeze(r.changes);
          if (r.fill) {
            Object.freeze(r.fill.via);
            Object.freeze(r.fill);
          }
          Object.freeze(r);
        }
        Object.freeze(planned);
        const ready: RunReview = Object.freeze({
          address: signer.source,
          setup,
          planned,
          feeXlm: decimal(BigInt(tx.fee)),
          expiresAt: Number(tx.timeBounds!.maxTime) * 1000,
        });
        const record = review(tx);
        const key = run ?? {
          id: "run_" + record.hash.slice(0, 16),
          sign: record.hash,
          title: "Testnet",
        };
        record.offset = done.length;
        record.run = savedSchema.parse({
          ...key,
          v: 1,
          on: signer.source,
          nodes,
          at: Date.now(),
          receipts: [...done, ...planned.map((r) => ({ ...r, hash: record.hash }))],
        });
        records.set(ready, { record, signer, issuer });
        return ready;
      }),
    submit: (ready, signal, stage) =>
      guard(() =>
        io.exclusive(async () => {
          const item = records.get(ready);
          requireState(item, "changed");
          records.delete(ready);
          const receipt = await submit(
            io.store(),
            item.record,
            item.signer,
            signal,
            stage,
            async () => {
              requireState((await io.issuer(signal)) === item.issuer, "changed");
            },
          );
          requireState(receipt.steps);
          return receipt.steps;
        }),
      ),
    check: (hash, signal) =>
      guard(() =>
        io.exclusive(async () => {
          const receipt = await check(io.store(), hash, signal);
          return receipt && (receipt.steps ?? []);
        }),
      ),
  } satisfies RunService;
}

export const browser = createRuns(runtime);
