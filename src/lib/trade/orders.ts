import { z } from "zod";
import { createOffers } from "../settlement/offers";
import { units } from "../payments/amount";
import { tokens, type Token } from "./tokens";

/** Resting limit orders. The demo keeps them in this browser. A backend can replace this with Stellar offers. */
const order = z.strictObject({
  id: z.string().max(40),
  at: z.int().positive(),
  side: z.enum(["buy", "sell"]),
  asset: z.enum(tokens),
  pay: z.enum(["USDC", "XLM"]),
  /** What is spent: the pay asset for a buy, the token for a sale. */
  amount: z.string().max(22),
  price: z.number().positive(),
});

export type LimitOrder = z.infer<typeof order>;

export interface OfferService {
  list(): LimitOrder[];
  place(order: Omit<LimitOrder, "id" | "at">): void;
  cancel(id: string): void;
  subscribe(update: () => void): () => void;
}

export const MAX_ORDERS = 20;

const KEY = "daneon.stellar.demo.orders.v1",
  event = "daneon-stellar-orders",
  none: LimitOrder[] = [];

let raw: string | null = null,
  held = none;

function list() {
  let now: string | null = null;
  try {
    now = localStorage.getItem(KEY);
  } catch {
    return none;
  }
  if (now !== raw) {
    raw = now;
    try {
      held = now ? z.array(order).max(MAX_ORDERS).parse(JSON.parse(now)) : none;
    } catch {
      held = none;
    }
  }
  return held;
}

function save(next: LimitOrder[]) {
  localStorage.setItem(KEY, JSON.stringify(next));
  dispatchEvent(new Event(event));
}

export const demoOffers: OfferService = {
  list,
  place(value) {
    if (list().length >= MAX_ORDERS) throw new Error("full");
    save([{ ...value, id: crypto.randomUUID(), at: Date.now() }, ...list()]);
  },
  cancel(id) {
    save(list().filter((o) => o.id !== id));
  },
  subscribe(update) {
    addEventListener(event, update);
    addEventListener("storage", update);
    return () => {
      removeEventListener(event, update);
      removeEventListener("storage", update);
    };
  },
};

/** A buy waits below the market and a sale above it. */
export const reached = (o: Pick<LimitOrder, "side" | "price">, market: number) =>
  o.side === "buy" ? market <= o.price : market >= o.price;

/** Tokens promised to sell orders that still wait. As on Stellar, they cannot be sold twice. */
export const promised = (
  orders: LimitOrder[],
  asset: Token,
  price: (pay: LimitOrder["pay"]) => number | undefined,
) =>
  orders.reduce((sum, o) => {
    const now = price(o.pay);
    return o.side === "sell" && o.asset === asset && !(now && reached(o, now))
      ? sum + units(o.amount)
      : sum;
  }, 0n);

export const noOrders = () => none;

export const testnetOffers = createOffers(MAX_ORDERS);
