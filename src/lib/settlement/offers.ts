import { Operation } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { decimal, SCALE } from "../payments/amount";
import type { LimitOrder, OfferService } from "../trade/orders";
import { currentAccount } from "./session";
import { guard, requireState, type SettlementError } from "./errors";
import { address, amount, builder, horizon, snapshot, spend, type View } from "./ledger";
import { openLine } from "./payments";
import { runtime, type Runtime } from "./service";
import { pending, review, submit, type RecordTx, type Stage } from "./submission";
import type { Signer } from "../stellar/sign";

type Input = Omit<LimitOrder, "id" | "at">;

const asset = z.object({
  asset_type: z.string(),
  asset_code: z.string().optional(),
  asset_issuer: z.string().optional(),
});

const part = z.int().positive().max(2147483647);

const page = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          id: z.string().regex(/^[1-9]\d{0,18}$/),
          seller: z.string(),
          selling: asset,
          buying: asset,
          amount: z.string(),
          price_r: z.object({ n: part, d: part }),
          last_modified_time: z.string(),
        }),
      )
      .max(200),
  }),
});

export async function readOffers(source: string, issuer: string, signal: AbortSignal) {
  const orders: LimitOrder[] = [];
  const native = (a: z.infer<typeof asset>) => a.asset_type === "native";
  const credit = (a: z.infer<typeof asset>) =>
    a.asset_type === "credit_alphanum4" && a.asset_code === "USDC" && a.asset_issuer === issuer;
  let cursor = "0";
  for (let i = 0; i < 6; i++) {
    const data = await horizon(
      "/accounts/" + address(source) + "/offers?limit=200&order=asc&cursor=" + cursor,
      signal,
    );
    const { records } = page.parse(data)._embedded;
    for (const row of records) {
      requireState(row.seller === source && BigInt(row.id) > BigInt(cursor));
      cursor = row.id;
      const buy = credit(row.selling) && native(row.buying);
      if (!buy && !(native(row.selling) && credit(row.buying))) continue;
      const { n, d } = row.price_r,
        at = Date.parse(row.last_modified_time);
      requireState(Number.isSafeInteger(at) && at > 0);
      orders.push({
        id: row.id,
        at,
        asset: "XLM",
        pay: "USDC",
        amount: decimal(amount(row.amount)),
        side: buy ? "buy" : "sell",
        price: buy ? d / n : n / d,
      });
    }
    if (records.length < 200) return orders;
  }
  requireState(false, "unavailable");
}

// Price is a ratio of signed 32-bit integers. Never approximate a limit.
function priceFor(order: Input) {
  const price = amount(String(order.price));
  let a = price,
    b = SCALE;
  while (b) [a, b] = [b, a % b];
  const n = price / a,
    d = SCALE / a;
  requireState(n <= 2147483647n && d <= 2147483647n, "changed");
  return order.side === "buy" ? { n: Number(d), d: Number(n) } : { n: Number(n), d: Number(d) };
}

export function offerTx(view: View, order: Input, cancelId?: string) {
  requireState(
    order.asset === "XLM" &&
      order.pay === "USDC" &&
      (order.side === "buy" || order.side === "sell"),
    "unavailable",
  );
  const draft = builder(view),
    buy = order.side === "buy",
    selling = buy ? "USDC" : "XLM",
    buying = buy ? "XLM" : "USDC";
  const value = cancelId ? 0n : amount(order.amount),
    price = cancelId ? { n: 1, d: 1 } : priceFor(order);
  if (!cancelId) {
    spend(view.funds, selling, value);
    spend(view.funds, "XLM", view.reserve);
    if (!buy) {
      openLine(draft, view);
      requireState(view.funds.room * BigInt(price.d) >= value * BigInt(price.n), "trustline");
    }
  }
  const tx = draft
    .addOperation(
      Operation.manageSellOffer({
        selling: view.assets[selling],
        buying: view.assets[buying],
        amount: decimal(value),
        price,
        offerId: cancelId ?? "0",
      }),
    )
    .build();
  spend(view.funds, "XLM", BigInt(tx.fee));
  return tx;
}

async function current() {
  const account = await currentAccount();
  requireState(account?.network === "testnet", "unavailable");
  return address(account.address);
}

export function createOffers(max: number, io: Runtime = runtime, sourceOf = current) {
  const listeners = new Set<() => void>();
  let rows: LimitOrder[] = [],
    version = 0,
    fault: SettlementError | undefined;
  let timer: ReturnType<typeof setInterval> | undefined;
  function update(mine: number, next: LimitOrder[], error?: SettlementError) {
    if (
      mine !== version ||
      (JSON.stringify(rows) === JSON.stringify(next) && fault?.code === error?.code)
    )
      return;
    rows = next;
    fault = error;
    listeners.forEach((fn) => fn());
  }
  async function refresh(signal = new AbortController().signal) {
    const mine = ++version;
    try {
      const next = await guard(async () => {
        const issuer = await io.issuer(signal),
          source = await sourceOf();
        return readOffers(source, issuer, signal);
      });
      update(mine, next);
    } catch (e) {
      update(mine, [], e as SettlementError);
      throw e;
    }
  }
  const poll = () => {
    void refresh().catch(() => {
      /* Exposed via error(). */
    });
  };
  type Ready = { feeXlm: string; expiresAt: number };
  const records = new WeakMap<Ready, { record: RecordTx; signer: Signer; issuer: string }>();
  /** Freezes the exact transaction, so what is reviewed is what gets signed. */
  function prepare(input: Input | string, signal = new AbortController().signal) {
    return guard(async () => {
      requireState(!pending(io.store()), "unavailable");
      const issuer = await io.issuer(signal),
        source = await sourceOf(),
        signer = await io.connect();
      requireState(source === signer.source, "changed");
      const [view, orders] = await Promise.all([
        snapshot(source, issuer),
        readOffers(source, issuer, signal),
      ]);
      const order = typeof input === "string" ? orders.find((o) => o.id === input) : input;
      requireState(order, "changed");
      requireState(typeof input === "string" || orders.length < max, "unavailable");
      const tx = offerTx(view, order, typeof input === "string" ? input : undefined);
      signal.throwIfAborted();
      const ready: Ready = Object.freeze({
        feeXlm: decimal(BigInt(tx.fee)),
        expiresAt: Number(tx.timeBounds!.maxTime) * 1000,
      });
      records.set(ready, { record: review(tx), signer, issuer });
      return ready;
    });
  }
  function send(ready: Ready, signal = new AbortController().signal, stage: Stage = () => {}) {
    return guard(() =>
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
        poll();
        return receipt;
      }),
    );
  }
  const write = async (input: Input | string, signal?: AbortSignal, stage?: Stage) =>
    send(await prepare(input, signal), signal, stage);
  const service = {
    list: () => rows,
    prepare: (order: Input, signal?: AbortSignal) => prepare({ ...order }, signal),
    send,
    place: (order: Input, signal?: AbortSignal, stage?: Stage) =>
      write({ ...order }, signal, stage),
    cancel: (id: string, signal?: AbortSignal, stage?: Stage) => write(id, signal, stage),
    subscribe(fn: () => void) {
      listeners.add(fn);
      if (!timer) {
        poll();
        timer = setInterval(poll, 15000);
      }
      return () => {
        listeners.delete(fn);
        if (!listeners.size) {
          clearInterval(timer);
          timer = undefined;
        }
      };
    },
    refresh,
    error: () => fault,
  };
  return service satisfies OfferService;
}
