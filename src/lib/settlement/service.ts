import { z } from "zod";
import { decimal } from "../payments/amount";
import { ensureTestnet } from "../stellar/network";
import type { Journal } from "../stellar/pending";
import type { Signer } from "../stellar/sign";
import { currentAccount, currentSigner, testWallet } from "./session";
import { guard, requireState } from "./errors";
import { address, balancesOf, CIRCLE, readJson, snapshot } from "./ledger";
import { blend } from "./blend";
import { createRecipients } from "./recipients";
import { build } from "./payments";
import { check, pending, review, submit, type RecordTx } from "./submission";
import type { Prepared, TestnetSettlement, TransactionReceipt } from "./testnet";

export type Runtime = {
  store: () => Journal;
  connect: () => Promise<Signer>;
  source?: () => Promise<string>;
  /** The wallet in use is a throwaway one of this tab. */
  throwaway?: () => boolean;
  issuer: (signal: AbortSignal) => Promise<string>;
  exclusive: <T>(run: () => Promise<T>) => Promise<T>;
};

export const runtime: Runtime = {
  store: () => window.localStorage,
  connect: currentSigner,
  throwaway: () => !!testWallet.address(),
  async source() {
    const account = await currentAccount();
    requireState(account?.network === "testnet", "unavailable");
    return address(account.address);
  },
  async issuer(signal) {
    const config = z
      .object({ enabled: z.boolean(), issuer: z.string().optional() })
      .parse(await readJson("/api/testnet", signal));
    requireState(config.enabled, "unavailable");
    return address(config.issuer ?? CIRCLE);
  },
  async exclusive(run) {
    requireState(typeof navigator.locks?.request === "function", "unavailable");
    return navigator.locks.request("daneon-stellar:testnet:sign", { ifAvailable: true }, (lock) => {
      requireState(lock, "unavailable");
      return run();
    });
  },
};

export function createSettlement(io: Runtime) {
  let wallet: Signer | undefined;
  type Approval = {
    record: RecordTx;
    issuer: string;
    plan: string;
    previous: string[];
    minimums: Prepared["minimums"];
  };
  const records = new WeakMap<Prepared, Approval>();
  const confirmed = new WeakMap<TransactionReceipt, Approval>();
  let active: Approval | undefined;
  function remember(receipt: TransactionReceipt) {
    if (active?.record.hash === receipt.hash) {
      confirmed.set(receipt, active);
      active = undefined;
    }
    return receipt;
  }
  return {
    connect: (signal) =>
      guard(async () => {
        await io.issuer(signal);
        const signer = await io.connect();
        address(signer.source);
        await signer.check();
        const old = pending(io.store());
        if (!old) await ensureTestnet();
        signal.throwIfAborted();
        wallet = signer;
        return { address: signer.source, ...(old && { pending: old.hash }) };
      }),
    createRecipients: (steps, signal) =>
      guard(() => io.exclusive(() => createRecipients(io, [...steps], signal))),
    balances: (signal) =>
      guard(async () => {
        const issuer = await io.issuer(signal),
          account = await currentAccount();
        requireState(account?.network === "testnet", "unavailable");
        return balancesOf(await snapshot(account.address, issuer));
      }),
    prepare: (input, signal) =>
      guard(async () => {
        const signer = wallet;
        requireState(signer && !pending(io.store()), "unavailable");
        const request = structuredClone(input),
          receipts = [...input.completed];
        const issuer = await io.issuer(signal);
        await signer.check();
        const plan = JSON.stringify([signer.source, issuer, request.plan, request.recipients]);
        const previous: string[] = [],
          prior: Prepared["minimums"] = [];
        for (const receipt of receipts) {
          const approval = confirmed.get(receipt);
          requireState(
            approval?.plan === plan &&
              JSON.stringify(approval.previous) === JSON.stringify(previous),
            "changed",
          );
          previous.push(receipt.hash);
          prior.push(...approval.minimums);
        }
        const others = request.group.steps
          .filter((id) => request.plan.steps[id - 1]?.kind === "pay")
          .map((id) => address(request.recipients[id]));
        const view = await snapshot(signer.source, issuer, others, request.group.kind === "blend");
        const { tx, minimums, inputs } =
          request.group.kind === "blend"
            ? await blend(view, request, prior)
            : await build(request, view, signal, prior);
        signal.throwIfAborted();
        requireState(
          signer === wallet && Date.now() < Number(tx.timeBounds!.maxTime) * 1000,
          "changed",
        );
        const prepared = {
          group: request.group,
          minimums,
          inputs,
          usdcIssuer: issuer,
          expiresAt: Number(tx.timeBounds!.maxTime) * 1000,
          feeXlm: decimal(BigInt(tx.fee)),
        };
        Object.freeze(prepared.group.steps);
        Object.freeze(prepared.group);
        inputs.forEach((row) => {
          if (row.via) Object.freeze(row.via);
          Object.freeze(row);
        });
        Object.freeze(inputs);
        minimums.forEach(Object.freeze);
        Object.freeze(minimums);
        records.set(prepared, { record: review(tx), issuer, plan, previous, minimums });
        return Object.freeze(prepared);
      }),
    submit: (prepared, signal, stage) =>
      guard(() =>
        io.exclusive(async () => {
          const item = records.get(prepared),
            signer = wallet;
          requireState(signer && item, "changed");
          records.delete(prepared);
          return remember(
            await submit(
              io.store(),
              item.record,
              signer,
              signal,
              (status, hash) => {
                if (status === "submitting") active = item;
                stage(status, hash);
              },
              async () => {
                requireState(
                  (await io.issuer(signal)) === item.issuer && wallet === signer,
                  "changed",
                );
              },
            ),
          );
        }),
      ),
    check: (hash, signal) =>
      guard(() =>
        io.exclusive(async () => {
          const receipt = await check(io.store(), hash, signal);
          return receipt && remember(receipt);
        }),
      ),
  } satisfies TestnetSettlement;
}

export const browser = createSettlement(runtime);
