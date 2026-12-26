import { z } from "zod";
import { decimal, units } from "../payments/amount";

export const POOL = "CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO";
export const ISSUER = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
export const SAC = {
  USDC:"CCW67TSZV3SSS2HXMBQ5JFGCKJNXKZM7UQUWUZPUTHXSTZLEO7SJMI75",
  XLM:"CAS3J7GYLGXMF6TDJBBYYSE3HQ6BBSMLNUQ34T6TZMYMW2EVH34XOWMA",
} as const;
/** Tokens with a round-trip check. Each issuer is listed in the stellar.toml of the domain set on its account. */
export const EXIT_ISSUERS = {
  XLM:null,
  EURC:"GDHU6WRG4IEQXM5NZ4BMPKOXHW76MZM4Y2IEMFDVXBSDP6SJY4ITNPP2",
  AQUA:"GBNZILSTVQZ4R7IKQDGHYGY2QXL5QOFJYQMXPKWRRM5PAV7Y4M67AQUA",
  SHX:"GDSTRSHXHGJ7ZIVRBXEYE5Q74XUVCUSEKEBR7UCHEUUEK72N7I7KJ6JH",
  yBTC:"GBUVRNH4RW4VLHP4C5MOF46RRIRZLAVHYGX45MVSTKA2F6TMR7E7L6NW",
} as const;
export type ExitAsset = keyof typeof EXIT_ISSUERS;
export const exitAssets = Object.keys(EXIT_ISSUERS) as ExitAsset[];
export const HOUR = 3_600_000;
export const MAX_AGE = 90_000;
export const durations = [30,60,90] as const;
export type RangeDays = typeof durations[number];
export type SymbolCode = keyof typeof SAC;
export const other = (asset:SymbolCode):SymbolCode => asset === "XLM" ? "USDC" : "XLM";
export function known(asset:string):asset is SymbolCode { return asset === "XLM" || asset === "USDC"; }

export class MarketError extends Error {}
export function requireData(ok:unknown, message:string):asserts ok {
  if (!ok) throw new MarketError(message);
}
export function fresh(at:number, now = Date.now(), age = MAX_AGE) {
  return Number.isSafeInteger(at) && at > 0 && now-at <= age && at-now <= 15_000;
}
export const positive = z.string().max(22).refine(v=>{
  try { units(v); return true; } catch { return false; }
});
const code = z.enum(["USDC","XLM"]);
const exitCode = z.enum(exitAssets as [ExitAsset,...ExitAsset[]]);
const timestamp = z.int().positive();
const id = z.int().min(1).max(12);
const quoteRequest = z.strictObject({ id, from:code, amount:positive.transform(v=>decimal(units(v))) });
const assets = z.array(code).max(2).refine(a=>a.length === new Set(a).size);
export const marketInput = z.discriminatedUnion("kind",[
  z.strictObject({kind:z.literal("live"), blend:z.boolean(), quotes:z.array(quoteRequest).max(6)
    .refine(q=>new Set(q.map(v=>v.id)).size===q.length)}),
  z.strictObject({kind:z.literal("exit"), asset:exitCode, sizes:z.array(positive.transform(v=>decimal(units(v)))).min(1).max(6)
    .refine(s=>new Set(s).size===s.length)}),
  z.strictObject({kind:z.literal("fees"), blend:z.boolean()}),
  z.strictObject({kind:z.literal("history"), assets, days:z.union([z.literal(30),z.literal(60),z.literal(90)]),
    usdReference:code.optional()}),
]);
export type MarketRequest = z.infer<typeof marketInput>;
export type QuoteInput = z.infer<typeof quoteRequest>;
const viewRate = z.string().max(22).regex(/^(0|[1-9]\d{0,2})(\.\d{1,7})?$/);
export const proposalInputs=z.strictObject({
  at:timestamp,ledger:z.int().positive(),pool:z.literal(POOL),
  usdcSupplyAprPercent:viewRate,xlmSupplyAprPercent:viewRate,usdcPerOneXlm:positive,
  classicFeeXlm:positive,estimatedSupplyFeeXlm:positive,estimatedWithdrawFeeXlm:positive,
});
export type ProposalInputs=z.infer<typeof proposalInputs>;
export const reserve = z.strictObject({
  supply:viewRate, borrow:viewRate, utilization:z.number().min(0).max(1),
  last:timestamp, bRate:z.string().regex(/^\d{1,30}$/),
  collateral:z.number().min(0).max(1).optional(), liability:z.number().positive().max(1).optional(),
});
export const poolState = z.strictObject({
  id:z.literal(POOL), ledger:z.int().positive(), at:timestamp, status:z.int().min(0).max(3),
  USDC:reserve, XLM:reserve,
});
export type PoolState = z.infer<typeof poolState>;
export const liveSchema = z.strictObject({
  at:timestamp, pool:poolState.nullable(), quotes:z.array(z.strictObject({
    id, from:code, amount:positive, received:positive, at:timestamp, hops:z.int().min(0).max(5),
  })).max(6),
});
export type Live = z.infer<typeof liveSchema>;

// Assets a path goes through between the two ends, by code.
const leg = z.strictObject({received:positive, via:z.array(z.string().regex(/^[a-zA-Z0-9]{1,12}$/)).max(5), at:timestamp});
export type Leg = z.infer<typeof leg>;
/** Buy with USDC, then sell everything received. A leg is null when no path exists for that amount. */
export const exitSchema = z.strictObject({
  at:timestamp, asset:exitCode, rows:z.array(z.strictObject({spent:positive, buy:leg.nullable(), sell:leg.nullable()})).min(1).max(6),
});
export type ExitQuotes = z.infer<typeof exitSchema>;

export const receipt = z.strictObject({
  hash:z.string().regex(/^[a-f0-9]{64}$/), ledger:z.int().positive(), at:timestamp,
  fee:z.int().positive().max(1_000_000_000), asset:code,via:z.enum(["pool","wrapper"]),
});
export type Receipt = z.infer<typeof receipt>;
const receipts = z.array(receipt).min(1).max(5);
export const feesSchema = z.strictObject({
  at:timestamp, ledger:z.int().positive(), classic:z.int().positive().max(100_000_000),
  base:z.int().positive().max(100_000_000),
  blend:z.strictObject({pool:z.literal(POOL), supply:receipts, withdraw:receipts}).nullable(),
});
export type Fees = z.infer<typeof feesSchema>;

const time = timestamp.refine(n=>n%HOUR===0);
const usd = positive.nullable();
// Opening timestamp, annual supply APY, partial flag, unused supply estimate
// in whole asset units, USD mark from the completed hour.
const hourly = z.tuple([time,z.number().min(0).max(200),z.boolean(),z.number().nonnegative().nullable(),usd]);
export const historySchema = z.strictObject({
  pool:z.literal(POOL), issuer:z.literal(ISSUER), start:time, end:time,
  prices:z.array(z.tuple([time,positive])).max(2161),
  usdReference:z.strictObject({asset:code,prices:z.array(z.tuple([time,positive])).max(2161)}).optional(),
  rates:z.array(z.strictObject({
    asset:code, priorUsd:usd, rows:z.array(hourly).max(2160),
  })).max(2),
});
export type HistoryData = z.infer<typeof historySchema>;
export type RateRow = HistoryData["rates"][number]["rows"][number];
export type PriceRow = HistoryData["prices"][number];
