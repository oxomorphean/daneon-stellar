import { Address, Keypair, Operation, type Transaction } from "@stellar/stellar-sdk/base";
import type { Api } from "@stellar/stellar-sdk/rpc";
import { z } from "zod";
import { decimal, units } from "../payments/amount";
import type { Change } from "../sim/execute";
import type { Signer } from "../stellar/sign";
import { BLEND, readContract, simulated, submitCall, type BlendMove } from "./blend";
import { guard, requireState } from "./errors";
import { amount, builder, coin, snapshot, spend, type Coin, type View } from "./ledger";
import { poolFor } from "./pool";
import type { ExitAction, ExitReview, Position, PositionService } from "./positions";
import { ceil, markets, precision, sourceOf, type Markets } from "./preview";
import { runtime, type Runtime } from "./service";
import { check, pending, review, submit, type RecordTx } from "./submission";

const amounts = z
  .record(z.string(), z.bigint().nonnegative())
  .or(z.map(z.int(), z.bigint().nonnegative()).transform((m) => Object.fromEntries(m)));

const positions = z.object({ supply: amounts, liabilities: amounts, collateral: amounts });
type Holding = Exclude<Position, { kind: "pool" }>;
const coins = ["XLM", "USDC"] as const;

export function decodePositions(raw: unknown, m: Markets) {
  const p = positions.parse(raw),
    rows: Holding[] = [];
  for (const [kind, map] of [
    ["debt", p.liabilities],
    ["supply", p.supply],
    ["collateral", p.collateral],
  ] as const) {
    for (const [index, n] of Object.entries(map)) {
      if (!n) continue;
      const c = coins.find((c) => String(m[c].config.index) === index);
      requireState(c, "unavailable");
      const d = m[c].data,
        value = kind === "debt" ? ceil(n * d.d_rate, precision) : (n * d.b_rate) / precision;
      rows.push({ kind, coin: c, amount: decimal(value) });
    }
  }
  return rows;
}

export function health(rows: Holding[], m: Markets) {
  let back = 0,
    debt = 0;
  for (const r of rows) {
    const value = Number(r.amount) * (r.coin === "XLM" ? m.terms.oracle : 1);
    if (r.kind === "debt") debt += value / m.terms.owes[r.coin];
    if (r.kind === "collateral") back += value * m.terms.counts[r.coin];
  }
  return debt ? back / debt : null;
}

async function load(source: string, issuer: string, signal: AbortSignal, blend: boolean) {
  const view = await snapshot(source, issuer, [], blend);
  const [m, pool, raw] = await Promise.all([
    markets(issuer, signal),
    poolFor(view),
    readContract(view, BLEND.pool, "get_positions", Address.fromString(source).toScVal()),
  ]);
  signal.throwIfAborted();
  const held = decodePositions(raw, m),
    rows: Position[] = [...held];
  if (pool.shares) {
    const { XLM, USDC } = pool.portion(pool.shares);
    rows.push({
      kind: "pool",
      shares: decimal(pool.shares),
      XLM: decimal(XLM),
      USDC: decimal(USDC),
    });
  }
  return {
    view,
    m,
    pool,
    held,
    report: {
      rows,
      health: health(held, m),
      market: m.terms.price,
      oracle: m.terms.oracle,
      at: view.closed * 1000,
    },
  };
}

type State = Awaited<ReturnType<typeof load>>;

function movements(c: Coin, n: bigint, place: Change["place"]): Change[] {
  const amount = Number(decimal(n));
  return [
    { coin: c, place: "wallet", amount },
    { coin: c, place, amount: place === "debt" ? amount : -amount },
  ];
}

export function requireCushion(value: number | null) {
  requireState(value === null || value >= 1.05, "changed");
}

async function buildExit({ view, m, pool, held, report }: State, action: ExitAction) {
  let tx: Transaction,
    after = report.health;
  const changes: Change[] = [];
  if (action.kind === "leave") {
    requireState(
      Number.isFinite(action.share) && action.share >= 1 && action.share <= 100,
      "changed",
    );
    const shares = (pool.shares * units(String(action.share))) / units("100"),
      put = pool.portion(shares);
    const low = (n: bigint) => decimal((n * 995n) / 1000n);
    requireState(put.XLM > 1n && put.USDC > 1n, "changed");
    requireState(view.funds.authorized && view.funds.room >= put.USDC, "trustline");
    tx = builder(view)
      .addOperation(
        Operation.liquidityPoolWithdraw({
          liquidityPoolId: pool.id,
          amount: decimal(shares),
          minAmountA: low(put.XLM),
          minAmountB: low(put.USDC),
        }),
      )
      .build();
    spend(view.funds, "XLM", BigInt(tx.fee));
    for (const c of coins) changes.push(...movements(c, put[c], "pool"));
  } else {
    requireState(action.kind === "repay" || action.kind === "withdraw", "changed");
    const c = coin(action.coin),
      repay = action.kind === "repay",
      all = action.amount === "all";
    const rows = held.filter((r) => r.coin === c && (r.kind === "debt") === repay);
    const total = rows.reduce((s, r) => s + amount(r.amount), 0n),
      wanted = all ? total : amount(action.amount);
    requireState(wanted > 0n && wanted <= total, "changed");
    const moves: BlendMove[] = [];
    let left = wanted;
    for (const row of rows) {
      if (!left) break;
      const balance = amount(row.amount),
        take = left < balance ? left : balance;
      // Bound the extra interest through expiry. Blend refunds excess repayment and caps withdrawals.
      const cap =
        take +
        ceil(take * units(String(m.terms.borrow[c]), true) * 90n, units("100") * 31536000n) +
        2n;
      const input = all ? cap : take;
      moves.push({ kind: action.kind, asset: c, input, collateral: row.kind === "collateral" });
      row.amount = decimal(balance - take);
      left -= take;
    }
    if (!repay) requireCushion(health(held, m));
    const call = submitCall(view, moves);
    tx = await simulated(view, call, (value) => {
      const final = decodePositions(value, m);
      after = health(final, m);
      if (!repay) requireCushion(after);
      if (all)
        requireState(!final.some((r) => r.coin === c && (r.kind === "debt") === repay), "changed");
    });
    changes.push(...movements(c, repay ? -moves[0].input : wanted, repay ? "debt" : "supply"));
  }
  return { tx, changes, health: after };
}

// Read the net transfer from operation metadata, excluding transaction fees and repayment refunds.
function actual(response: Api.GetTransactionResponse, view: View, action: ExitAction) {
  requireState(response.status === "SUCCESS");
  const meta = response.resultMetaXdr;
  requireState(meta.type === "v4" || meta.type === "v3");
  const source = Keypair.fromPublicKey(view.source).xdrPublicKey().toXdr("base64");
  const line = view.assets.USDC.toTrustLineXdrObject().toXdr("base64"),
    delta = { XLM: 0n, USDC: 0n };
  for (const change of meta.value.operations[0].changes) {
    if (change.type !== "ledgerEntryState" && change.type !== "ledgerEntryUpdated") continue;
    const d = change.value.data,
      sign = change.type === "ledgerEntryState" ? -1n : 1n;
    if (d.type === "account" && d.value.accountId.toXdr("base64") === source)
      delta.XLM += sign * d.value.balance;
    if (
      d.type === "trustline" &&
      d.value.accountId.toXdr("base64") === source &&
      d.value.asset.toXdr("base64") === line
    )
      delta.USDC += sign * d.value.balance;
  }
  const list = action.kind === "leave" ? coins : [action.coin];
  return list.flatMap((c) => {
    requireState(action.kind === "repay" ? delta[c] < 0n : delta[c] > 0n);
    return movements(
      c,
      delta[c],
      action.kind === "leave" ? "pool" : action.kind === "repay" ? "debt" : "supply",
    );
  });
}

export function createPositions(io: Runtime): PositionService {
  const records = new WeakMap<
    ExitReview,
    { record: RecordTx; signer: Signer; issuer: string; view: View; action: ExitAction }
  >();
  return {
    read: (signal) =>
      guard(
        async () => (await load(await sourceOf(io), await io.issuer(signal), signal, false)).report,
      ),
    prepare: (input, signal) =>
      guard(async () => {
        requireState(!pending(io.store()), "unavailable");
        const action = { ...input },
          issuer = await io.issuer(signal),
          signer = await io.connect();
        await signer.check();
        const state = await load(signer.source, issuer, signal, action.kind !== "leave");
        const { tx, changes, health } = await buildExit(state, action);
        signal.throwIfAborted();
        const expiresAt = Number(tx.timeBounds!.maxTime) * 1000;
        requireState(Date.now() < expiresAt, "changed");
        changes.forEach(Object.freeze);
        Object.freeze(changes);
        const ready = Object.freeze({
          address: signer.source,
          changes,
          health,
          feeXlm: decimal(BigInt(tx.fee)),
          expiresAt,
        });
        records.set(ready, { record: review(tx), signer, issuer, view: state.view, action });
        return ready;
      }),
    submit: (ready, signal, stage) =>
      guard(() =>
        io.exclusive(async () => {
          const item = records.get(ready);
          requireState(item, "changed");
          records.delete(ready);
          let changes: Change[] = [];
          const { hash, at } = await submit(
            io.store(),
            item.record,
            item.signer,
            signal,
            stage,
            async () => {
              requireState((await io.issuer(signal)) === item.issuer, "changed");
            },
            (response) => {
              changes = actual(response, item.view, item.action);
            },
          );
          return { hash, at, changes };
        }),
      ),
    check: (hash, signal) =>
      guard(() =>
        io.exclusive(async () => {
          const found = await check(io.store(), hash, signal);
          return found && { hash, at: found.at };
        }),
      ),
  };
}

export const browser = createPositions(runtime);
