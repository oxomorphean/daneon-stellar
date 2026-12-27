import { z } from "zod";
import { fresh, positive, requireData } from "../market/types";
import { decimal, units } from "../payments/amount";
import { listed, tokens } from "./tokens";

export const frames=["15m","1h","4h","1d"] as const;
export type Frame=typeof frames[number];
export const spans=[30,60,90,180] as const;
export type Span=typeof spans[number];
const token=z.enum(tokens), base=z.enum(listed), quote=z.enum(["USDC","XLM"]);
const apart=(v:{asset:string;quote:string})=>v.asset!==v.quote;
export const tradeInput=z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("board")}),
  z.strictObject({kind:z.literal("candles"),asset:base,quote,frame:z.enum(frames)}).refine(apart),
  z.strictObject({kind:z.literal("book"),asset:base,quote}).refine(apart),
  z.strictObject({kind:z.literal("trades"),asset:base,quote}).refine(apart),
  z.strictObject({kind:z.literal("quote"),from:token,to:token,amount:positive.transform(v=>decimal(units(v)))}).refine(v=>v.from!==v.to),
  z.strictObject({kind:z.literal("series"),assets:z.array(base).min(1).max(4).refine(a=>new Set(a).size===a.length),days:z.union([z.literal(30),z.literal(60),z.literal(90),z.literal(180)])}),
  z.strictObject({kind:z.literal("facts"),asset:base}),
  z.strictObject({kind:z.literal("earn")}),
]);
export type TradeRequest=z.infer<typeof tradeInput>;
export type Kind=TradeRequest["kind"];

const at=z.int().positive(), size=z.number().nonnegative(), rate=z.number().positive();
const board=z.strictObject({at,rows:z.array(z.strictObject({code:base,
  /** Latest price in USDC from the busier pair, or the hour average when that fill was a stray. Null when the source did not answer. */
  price:rate.nullable(),day:z.number().nullable(),week:z.number().nullable(),volume:size.nullable(),trades:z.int().nonnegative(),spark:z.array(rate).max(48)})).max(listed.length)});
export type Board=z.infer<typeof board>;
export type BoardRow=Board["rows"][number];
/** Opening time, open, high, low, close, volume in the quote asset. */
const candle=z.tuple([at,rate,rate,rate,rate,size]);
export type Candle=z.infer<typeof candle>;
const candles=z.strictObject({at,rows:z.array(candle).max(200)});
export type Candles=z.infer<typeof candles>;
/** Price, then the amount in the base token. Best price first. */
const level=z.tuple([rate,size]);
const book=z.strictObject({at,bids:z.array(level).max(20),asks:z.array(level).max(20)});
export type Book=z.infer<typeof book>;
const trades=z.strictObject({at,rows:z.array(z.strictObject({id:z.string().max(60),at,price:rate,amount:size,buy:z.boolean(),pool:z.boolean()})).max(30)});
export type Trades=z.infer<typeof trades>;
const quoted=z.strictObject({at,received:positive.nullable(),via:z.array(z.string().max(12)).max(6),
  /** Percent lost against the rate for one hundredth of the size. */
  impact:z.number().min(0).max(100).nullable()});
export type Quoted=z.infer<typeof quoted>;
const series=z.strictObject({at,lines:z.array(z.strictObject({asset:base,rows:z.array(z.tuple([at,rate])).max(190)})).max(4)});
export type Series=z.infer<typeof series>;
const facts=z.strictObject({at,holders:z.int().nonnegative().nullable(),supply:size.nullable(),domain:z.string().max(64).nullable(),freeze:z.boolean(),clawback:z.boolean(),approval:z.boolean()});
export type Facts=z.infer<typeof facts>;
const earn=z.strictObject({at,ledger:at,rows:z.array(z.strictObject({asset:z.enum(["XLM","USDC","EURC"]),supply:size,borrow:size,used:z.number().min(0).max(1),supplied:size,borrowed:size,collateral:z.number().min(0).max(1)})).length(3)});
export type Earn=z.infer<typeof earn>;

export const answers={board,candles,book,trades,quote:quoted,series,facts,earn};
export type Answer<K extends Kind>=z.infer<typeof answers[K]>;
const ages:Record<Kind,number>={board:1_800_000,candles:300_000,book:90_000,trades:90_000,quote:60_000,series:7_200_000,facts:7_200_000,earn:180_000};
export function checkAnswer<K extends Kind>(kind:K,raw:unknown,now=Date.now()):Answer<K> {
  const value=answers[kind].parse(raw) as Answer<K>;
  requireData(fresh(value.at,now,ages[kind]),"No verified response. Refresh to try again.");
  return value;
}
