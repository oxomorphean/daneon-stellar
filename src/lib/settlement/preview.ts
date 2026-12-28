import { Address, Networks } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { config, data, factors, fixed, rates } from "../market/blendRates";
import { decimal, SCALE, units } from "../payments/amount";
import { backs, blendValue, type DeskTerms, type Node } from "../sim/desk";
import { orderFor, settle, type Receipt } from "../sim/execute";
import { ensureTestnet, nowSeconds } from "../stellar/network";
import { BLEND, blendPrices, readContract, verifyPool } from "./blend";
import { requireState, SettlementError } from "./errors";
import { builder, coin, pair, snapshot, spend, type Coin } from "./ledger";
import { openLine, quote, swap } from "./payments";
import { heldOnly, supply } from "./fund";
import { poolFor } from "./pool";
import { poolChanges } from "./runs";
import { nextGroup } from "./strategy";
import type { Runtime } from "./service";
import type { RunPreview } from "./strategy";

export const precision = 1_000_000_000_000n;
export const ceil = (n: bigint, d: bigint) => (n + d - 1n) / d;

const reserveSchema = z.object({
  asset: z.string(),
  config: config.extend({ ...factors.shape, max_util: fixed.max(1e7) }),
  data,
});

export function capacity(supply: bigint, debt: bigint, max: number) {
  const left = (supply * BigInt(max)) / SCALE - debt;
  return left > 0n ? left : 0n;
}

export async function markets(issuer: string, signal: AbortSignal) {
  signal.throwIfAborted();
  const assets = pair(issuer),
    reader = { source: issuer, sequence: 0n, bid: 100n, closed: nowSeconds() };
  requireState(assets.USDC.contractId(Networks.TESTNET) === BLEND.USDC, "unavailable");
  await Promise.all([ensureTestnet(), verifyPool()]);
  const load = async (c: Coin) => {
    const r = reserveSchema.parse(
      await readContract(reader, BLEND.pool, "get_reserve", Address.fromString(BLEND[c]).toScVal()),
    );
    requireState(r.asset === BLEND[c], "unavailable");
    const d = r.data;
    return {
      ...r,
      supplied: (d.b_rate * d.b_supply) / precision,
      debt: ceil(d.d_rate * d.d_supply, precision),
    };
  };
  const [XLM, USDC, prices, spot, cfg] = await Promise.all([
    load("XLM"),
    load("USDC"),
    blendPrices(reader),
    quote(assets.XLM, assets.USDC, SCALE, signal),
    readContract(reader, BLEND.pool, "get_config"),
  ]);
  signal.throwIfAborted();
  const { bstop_rate } = z.object({ bstop_rate: fixed.max(1e7) }).parse(cfg);
  const both = (fn: (r: typeof XLM) => number) => ({ XLM: fn(XLM), USDC: fn(USDC) });
  const apr = (kind: "borrow" | "supply") =>
    both((r) => Number(rates(r.config, r.data, bstop_rate)[kind]));
  const terms = {
    price: Number(decimal(spot.output)),
    oracle: prices.XLM,
    supply: apr("supply"),
    borrow: apr("borrow"),
    counts: both((r) => r.config.c_factor / 1e7),
    owes: both((r) => r.config.l_factor / 1e7),
  };
  return { terms, XLM, USDC };
}

export type Markets = Awaited<ReturnType<typeof markets>>;

export async function termsFor(io: Runtime, signal: AbortSignal): Promise<DeskTerms> {
  return (await markets(await io.issuer(signal), signal)).terms;
}

export const sourceOf = async (io: Runtime) =>
  io.source ? io.source() : (await io.connect()).source;

const size = (n: number) => units(n.toFixed(7));

export async function previewFor(
  io: Runtime,
  nodes: Node[],
  signal: AbortSignal,
): Promise<RunPreview> {
  const receipts: Receipt[] = [],
    groups: string[][] = [],
    result: RunPreview = { receipts, groups, setup: false };
  let id = nodes[1]?.id ?? "wallet";
  const fail = (code: NonNullable<RunPreview["problem"]>["code"], c?: Coin, n?: bigint) => ({
    ...result,
    problem: { id, code, coin: c, available: n === undefined ? undefined : decimal(n) },
  });
  try {
    const issuer = await io.issuer(signal),
      source = await sourceOf(io);
    const [view, m] = await Promise.all([snapshot(source, issuer), markets(issuer, signal)]);
    const { funds } = view,
      start = coin(nodes[0].coin);
    const missing = size(nodes[0].amount) - funds[start];
    if (missing > 0n) {
      const { paid, short } =
          start === "USDC" && io.throwaway?.()
            ? await supply(view, nodes, m.terms, signal)
            : { paid: undefined, short: heldOnly(start, funds[start]) },
        stopped = fail("funds", start, funds[start]);
      if (!paid) return { ...stopped, problem: { ...stopped.problem, short } };
      // Signing starts by buying this much, so the dry run counts it as bought.
      openLine(builder(view), view);
      spend(funds, "XLM", paid + view.bid);
      funds.USDC += missing;
      funds.room -= missing;
    }
    let backing = 0,
      owing = 0,
      pool: Awaited<ReturnType<typeof poolFor>> | undefined;
    while (receipts.length < nodes.length - 1) {
      const steps = nextGroup(nodes, receipts.length, false),
        acts = steps.filter((n) => n.kind !== "keep");
      id = acts[0]?.id ?? steps[0].id;
      const draft = builder(view);
      if (acts.length) {
        groups.push(acts.map((n) => n.id));
        spend(funds, "XLM", view.bid);
      }
      if (!funds.trust && acts.some((n) => n.kind === "borrow" && n.coin === "USDC")) {
        openLine(builder(view), view);
        spend(funds, "XLM", view.bid);
        result.setup = true;
      }
      for (const node of steps) {
        signal.throwIfAborted();
        id = node.id;
        const order = orderFor(node, nodes, receipts),
          c = coin(node.coin);
        let fill;
        if (order) {
          const from = coin(order.from);
          if (funds[from] < size(order.amount)) return fail("funds", from, funds[from]);
          const { minimum, via } = await swap(
            draft,
            view,
            from,
            coin(order.to),
            size(order.amount),
            receipts.length,
            undefined,
            signal,
          );
          fill = {
            received: Number(minimum.amount),
            live: true,
            via: via.map((a) => (a === "native" ? "XLM" : a.split(":")[0])),
          };
        }
        const r = settle(node, nodes, receipts, m.terms, fill),
          reserve = m[c];
        if (node.kind === "supply") {
          const input = size(r.out);
          if (funds[c] < input) return fail("funds", c, funds[c]);
          spend(funds, c, input);
          reserve.supplied += input;
          if (backs(nodes, id)) backing += r.out * blendValue(c, m.terms) * m.terms.counts[c];
        }
        if (node.kind === "borrow") {
          const input = size(r.out),
            left = capacity(reserve.supplied, reserve.debt, reserve.config.max_util);
          if (input > left) return fail("liquidity", c, left);
          owing += (r.out * blendValue(c, m.terms)) / m.terms.owes[c];
          if (owing > backing) return fail("ltv", c);
          if (c === "USDC") {
            if (!funds.authorized || funds.room < input) return fail("trustline", c);
            funds.room -= input;
          }
          reserve.debt += input;
          funds[c] += input;
        }
        if (node.kind === "pool") {
          pool ??= await poolFor(view);
          const part = (asset: Coin) =>
            size(r.changes.find((x) => x.place === "pool" && x.coin === asset)?.amount ?? 0);
          const put = pool.atPrice(draft, part("XLM"), part("USDC"));
          r.changes = poolChanges(r, { XLM: decimal(put.XLM), USDC: decimal(put.USDC) });
          r.estimated = true;
        }
        receipts.push(r);
      }
    }
    return result;
  } catch (e) {
    signal.throwIfAborted();
    const code = e instanceof SettlementError ? e.code : "network";
    return fail(
      code === "funds" || code === "trustline" ? code : code === "changed" ? "route" : "network",
    );
  }
}
