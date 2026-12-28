import { z } from "zod";
import type { Live } from "../market/types";
import { units } from "../payments/amount";
import { askFor, layout, panels } from "../exit/asked";
import { MOST, named, unitIn } from "../exit/sell";
import {
  build,
  checkDesk,
  deskEnv,
  deskNames,
  legKinds,
  MAX_LEGS,
  run,
  sampleDesk,
  tilt,
  type DeskTerms,
} from "../sim/desk";
import { sampleTerms, type Terms } from "../sim/loan";
import { amount, N, plain } from "../sim/sentence";
import { actions, checkPlan, MAX_STEPS } from "../strategy/schema";
import { listed, tokens } from "../trade/tokens";
import { frames } from "../trade/types";
import { briefSchema, walletId } from "../wallet/wallet";
import { ExprError, parse } from "./expr";

export const MAX_BLOCKS = 8,
  MAX_ASK = 600;

/** Readings a tool may start from. The browser fills them in, so the model never supplies a market price. */
export const liveNames = [
  "xlm_price",
  "xlm_supply_apr",
  "xlm_borrow_apr",
  "usdc_supply_apr",
  "usdc_borrow_apr",
] as const;

export type LiveName = (typeof liveNames)[number];

export type Readings = Record<LiveName, number> & {
  terms: Terms;
  desk: DeskTerms;
  at?: number;
  ledger?: number;
};

export const sampleReadings: Readings = {
  xlm_price: sampleTerms.price,
  xlm_supply_apr: sampleTerms.supply,
  xlm_borrow_apr: 1,
  usdc_supply_apr: 6,
  usdc_borrow_apr: sampleTerms.borrow,
  terms: sampleTerms,
  desk: sampleDesk,
};

export function readings(live: Live): Readings | undefined {
  const pool = live.pool,
    quote = live.quotes[0];
  if (
    !pool ||
    !quote ||
    pool.XLM.collateral === undefined ||
    pool.USDC.liability === undefined ||
    pool.USDC.collateral === undefined ||
    pool.XLM.liability === undefined
  )
    return;
  const price = Number(units(quote.received)) / Number(units(quote.amount));
  const pair = (key: "supply" | "borrow" | "collateral" | "liability") => ({
    XLM: Number(pool.XLM[key]),
    USDC: Number(pool.USDC[key]),
  });
  return {
    desk: {
      price,
      supply: pair("supply"),
      borrow: pair("borrow"),
      counts: pair("collateral"),
      owes: pair("liability"),
    },
    xlm_price: price,
    xlm_supply_apr: Number(pool.XLM.supply),
    xlm_borrow_apr: Number(pool.XLM.borrow),
    usdc_supply_apr: Number(pool.USDC.supply),
    usdc_borrow_apr: Number(pool.USDC.borrow),
    terms: {
      price,
      supply: Number(pool.XLM.supply),
      borrow: Number(pool.USDC.borrow),
      collateral: pool.XLM.collateral,
      liability: pool.USDC.liability,
    },
    at: live.at,
    ledger: pool.ledger,
  };
}

/** The same readings at a newer XLM price. Blend's rates move slowly and keep their own time. */
export const repriced = (old: Readings, price: number): Readings => ({
  ...old,
  xlm_price: price,
  desk: { ...old.desk, price },
  terms: { ...old.terms, price },
});

const id = z.string().regex(/^[a-z][a-z0-9_]{0,19}$/),
  title = z.string().trim().min(1).max(48);

const base = { id, title, wide: z.boolean().default(false) };
const range = (low: number, high: number) => z.number().min(low).max(high);
const unique = <T>(list: T[]) => new Set(list).size === list.length;

const text = z.string().max(28),
  unit = z.string().trim().max(10).default("");

/** `wallet` asks the browser to fill in the real collateral and debt of an account it has read. */
const loan = z.strictObject({
  ...base,
  type: z.literal("loan"),
  wallet: walletId.optional(),
  xlm: range(1, 1e9),
  ltv: range(0, 100).default(40),
  /** USDC already owed. It stands in for the percentage, which then follows the live price. */
  debt: range(0.01, 1e9).optional(),
  use: z.enum(["keep", "buy"]).default("keep"),
  loops: z.int().min(1).max(6).default(1),
  days: z.int().min(1).max(365).default(30),
  shock: range(-90, 100).default(-30),
  controls: z
    .array(z.enum(["shock", "ltv", "xlm", "loops", "days"]))
    .max(5)
    .refine(unique)
    .default(["shock", "ltv"]),
  show: z
    .array(z.enum(["scene", "numbers", "shocks", "rescue"]))
    .min(1)
    .max(4)
    .refine(unique)
    .default(["scene", "numbers"]),
});

const exit = z.strictObject({
  ...base,
  type: z.literal("exit"),
  asset: z.enum(listed),
  amount: range(0.0000001, MOST),
  /** Whether the amount counts tokens or their worth in USDC. */
  unit: z.enum(["token", "USDC"]).default("token"),
  limit: range(0.05, 50).default(1),
  /** The parts on screen, the one that answers first. */
  show: z.array(z.enum(panels)).min(1).max(3).refine(unique).default(["sizes"]),
  /** The person's words that decided the layout. */
  because: z.string().trim().max(48).optional(),
  /** The sentence behind the block, filled in by the app. Figures in braces follow the screen. */
  ask: z.string().max(180).optional(),
});

const compare = z.strictObject({
  ...base,
  type: z.literal("compare"),
  assets: z.array(z.enum(listed)).min(2).max(5).refine(unique),
  amount: range(1, 1e6),
});

const price = z.strictObject({
  ...base,
  type: z.literal("price"),
  assets: z.array(z.enum(listed)).min(1).max(4).refine(unique).default(["XLM"]),
  days: z.union([z.literal(30), z.literal(60), z.literal(90), z.literal(180)]).default(30),
});

const rates = z.strictObject({ ...base, type: z.literal("rates") });

const plan = z.strictObject({
  ...base,
  type: z.literal("plan"),
  capital: text,
  asset: text,
  steps: z
    .array(
      z.strictObject({
        parent: z
          .int()
          .min(0)
          .max(MAX_STEPS - 1)
          .default(0),
        kind: z.enum(actions),
        size: text,
        target: text.default(""),
        rate: text.default(""),
        term: text.default(""),
      }),
    )
    .min(1)
    .max(MAX_STEPS),
});

const key = z.string().regex(/^[a-z][a-z0-9_]{0,23}$/),
  expr = z.string().trim().min(1).max(240);

const input = z.strictObject({
  key,
  label: title,
  value: z.union([z.number(), z.enum(liveNames)]),
  min: z.number(),
  max: z.number(),
  step: z.number().positive().optional(),
  unit,
});

const tool = z.strictObject({
  ...base,
  type: z.literal("tool"),
  inputs: z.array(input).min(1).max(6),
  outputs: z
    .array(z.strictObject({ label: title, expr, unit }))
    .min(1)
    .max(6),
  plot: z.strictObject({ x: key, expr, label: title, unit }).optional(),
});

const wallet = z.strictObject({
  ...base,
  type: z.literal("wallet"),
  wallet: walletId,
  shock: range(-90, 100).default(0),
  show: z
    .array(z.enum(["holdings", "risks"]))
    .min(1)
    .max(2)
    .refine(unique)
    .default(["holdings", "risks"]),
});

const pay = z.enum(["USDC", "XLM"]);

const market = z.strictObject({
  ...base,
  type: z.literal("market"),
  assets: z.array(z.enum(listed)).max(listed.length).refine(unique).default([]),
  sort: z.enum(["volume", "day", "week", "price"]).default("volume"),
  down: z.boolean().default(true),
  count: z.int().min(3).max(listed.length).default(8),
});

const token = z.strictObject({
  ...base,
  type: z.literal("token"),
  asset: z.enum(listed),
  quote: pay.default("USDC"),
  frame: z.enum(frames).default("1h"),
  view: z.enum(["chart", "book"]).default("chart"),
});

const swap = z.strictObject({
  ...base,
  type: z.literal("swap"),
  side: z.enum(["buy", "sell"]).default("buy"),
  asset: z.enum(listed),
  pay: pay.default("USDC"),
  amount: range(0.0000001, 1e9),
  /** Set for a limit order, in the pay asset. */
  price: range(1e-9, 1e9).optional(),
});

/** Steps that feed each other. `metrics` are extra figures the model writes as formulas. */
const strategy = z.strictObject({
  ...base,
  type: z.literal("strategy"),
  amount: range(0.000001, 1e9),
  asset: z.enum(tokens),
  legs: z
    .array(
      z.strictObject({
        id,
        kind: z.enum(legKinds),
        from: z
          .array(z.strictObject({ id, share: range(1, 100) }))
          .min(1)
          .max(2),
        to: z.enum(tokens).optional(),
        times: z.int().min(2).max(60).optional(),
      }),
    )
    .min(1)
    .max(MAX_LEGS),
  /** What the model meant this to gain from. The server compares it with the legs. */
  view: z.enum(["up", "down", "flat"]).optional(),
  shock: range(-90, 100).default(0),
  /** Tokens moved apart from the rest. */
  moves: z.partialRecord(z.enum(listed), range(-90, 100)).default({}),
  days: z.int().min(1).max(365).default(30),
  fee: range(0, 200).default(0),
  show: z
    .array(z.enum(["numbers", "graph", "payoff", "parts", "shocks", "steps"]))
    .min(1)
    .max(6)
    .refine(unique)
    .default(["numbers", "graph", "payoff", "parts", "shocks", "steps"]),
  metrics: z
    .array(z.strictObject({ label: title, expr, unit }))
    .max(3)
    .default([]),
});

export const blockSchema = z.discriminatedUnion("type", [
  loan,
  exit,
  compare,
  price,
  rates,
  plan,
  tool,
  wallet,
  market,
  token,
  swap,
  strategy,
]);

export type Block = z.infer<typeof blockSchema>;
export type BlockOf<T extends Block["type"]> = Extract<Block, { type: T }>;

export const blockTypes = [
  "loan",
  "exit",
  "compare",
  "price",
  "rates",
  "plan",
  "tool",
  "wallet",
  "market",
  "token",
  "swap",
  "strategy",
] as const;

/** A tool also needs every formula to parse and give a finite answer at its starting values. */
export function checkBlock(value: unknown): Block {
  const block = blockSchema.parse(value);
  if (
    (block.type === "token" && block.asset === block.quote) ||
    (block.type === "swap" && block.asset === block.pay)
  )
    throw new Error("asset and its quote must differ; XLM trades against USDC");
  if (block.type === "plan")
    checkPlan({ capital: block.capital, asset: block.asset, steps: block.steps, widgets: [] });
  if (block.type === "strategy") {
    checkDesk(block);
    const nodes = build(block, sampleDesk),
      env = {
        ...sampleReadings,
        ...deskEnv(block, nodes, run(block, nodes, sampleDesk), sampleDesk),
      } as unknown as Record<string, number>;
    for (const formula of metrics(block))
      if (!Number.isFinite(formula(env))) throw new ExprError("a metric has no finite result");
  }
  if (block.type === "tool") {
    if (
      !unique(block.inputs.map((i) => i.key)) ||
      block.inputs.some((i) => (liveNames as readonly string[]).includes(i.key))
    )
      throw new ExprError("repeated input key");
    if (
      block.inputs.some(
        (i) =>
          i.max <= i.min || (typeof i.value === "number" && (i.value < i.min || i.value > i.max)),
      )
    )
      throw new ExprError("a value is outside its range");
    if (block.plot && !block.inputs.some((i) => i.key === block.plot!.x))
      throw new ExprError("plot.x is not an input");
    const env = toolEnv(block, sampleReadings);
    for (const run of formulas(block))
      if (!Number.isFinite(run(env))) throw new ExprError("a formula has no finite result");
  }
  return block;
}

export function toolEnv(block: BlockOf<"tool">, now: Readings): Record<string, number> {
  return {
    ...Object.fromEntries(liveNames.map((n) => [n, now[n]])),
    ...Object.fromEntries(
      block.inputs.map((i) => [i.key, typeof i.value === "number" ? i.value : now[i.value]]),
    ),
  };
}

/** Compiled outputs in order, then the plot when there is one. */
export function formulas(block: BlockOf<"tool">) {
  const names = new Set<string>([...liveNames, ...block.inputs.map((i) => i.key)]);
  return [...block.outputs.map((o) => o.expr), ...(block.plot ? [block.plot.expr] : [])].map((e) =>
    parse(e, names),
  );
}

/** Legs that do the opposite of what was meant are the one mistake a schema cannot see. */
export function checkView(block: BlockOf<"strategy">) {
  if (!block.view) return;
  const start = { ...block, shock: 0, moves: {} },
    nodes = build(start, sampleDesk),
    lean = tilt(start, nodes, sampleDesk) / nodes[0].value;
  const fits =
    block.view === "up" ? lean > 0.1 : block.view === "down" ? lean < -0.05 : Math.abs(lean) < 0.3;
  if (!fits)
    throw new Error(
      'view is "' +
        block.view +
        '" but these legs behave like ' +
        lean.toFixed(2) +
        " times the capital held in market tokens; positive gains when they rise, negative when they fall. Change the legs to match",
    );
}

/** What the person wrote decides which token leaves and what the figure counts. A model that disagrees is corrected or refused. */
export function checkWords(
  block: Block,
  words: string,
  locale: "vi" | "en",
  before?: Block,
): Block {
  if (locale === "en" && VIETNAMESE.test(labels(block).join(" ")) && !VIETNAMESE.test(words))
    throw new Error("LANG is en, so every title, label and unit must be in English");
  if (block.type !== "exit" && block.type !== "compare") return block;
  const asked = named(words),
    known =
      before?.type === "exit" ? [before.asset] : before?.type === "compare" ? before.assets : [];
  const chosen = block.type === "exit" ? [block.asset] : block.assets;
  if (asked.length && !chosen.some((a) => asked.includes(a) || known.includes(a)))
    throw new Error("the person named " + asked.join(", ") + ", not " + chosen.join(", "));
  if (block.type !== "exit") return block;
  const old = before?.type === "exit" ? before : undefined;
  return blockSchema.parse({
    ...block,
    unit: unitIn(words, block.asset, block.amount) ?? block.unit,
    ...layout(block, words, old),
    ask: askFor(words, block, old?.ask),
  });
}

const VIETNAMESE = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/iu;

// Words that mean something in only one of the two languages, even typed without accents. "the", "can" and "to" are both.
const ENGLISH =
  /(?<![\p{L}])(what|how|which|should|make|some|money|sell|buy|exit|borrow|lend|earn|and|all|at|with|if|loss|from|have|my|is|it|of|for|safest|against|between|today|now|much)(?!\p{L})/giu;

const PLAIN =
  /(?<![\p{L}])(toi|cua|het|muon|lai|vay|thoat|giu|tien|gap|khong|nao|neu|gui|bao|nhieu|mua|roi|voi|cho|dang|sao)(?!\p{L})/giu;

const kinds = (words: string, of: RegExp) => new Set(words.toLowerCase().match(of) ?? []).size;

/** The language of a request. The page's own one decides when the words do not. */
export function tongue(words: string, locale: "vi" | "en"): "vi" | "en" {
  if (VIETNAMESE.test(words)) return "vi";
  const en = kinds(words, ENGLISH),
    vi = kinds(words, PLAIN);
  return en > 1 && en > vi ? "en" : vi > 1 && vi > en ? "vi" : locale;
}

const labels = (block: Block) => [
  block.title,
  ...(block.type === "tool"
    ? [...block.inputs, ...block.outputs, ...(block.plot ? [block.plot] : [])].flatMap((i) => [
        i.label,
        i.unit,
      ])
    : block.type === "strategy"
      ? block.metrics.flatMap((m) => [m.label, m.unit])
      : []),
];

const metricNames = new Set<string>([...liveNames, ...deskNames]);

export const metrics = (block: BlockOf<"strategy">) =>
  block.metrics.map((m) => parse(m.expr, metricNames));

function figures(block: Block): number[] {
  switch (block.type) {
    case "loan":
      return [block.xlm, block.debt ?? block.ltv, ...(block.shock ? [Math.abs(block.shock)] : [])];
    case "exit":
      return [block.amount];
    case "swap":
      return [block.amount, ...(block.price ? [block.price] : [])];
    case "compare":
      return [block.amount];
    case "plan":
      return [block.capital, ...block.steps.flatMap((s) => [s.size, s.rate, s.term])]
        .map((s) => parseFloat(s))
        .filter(Number.isFinite);
    case "tool":
      return block.inputs.flatMap((i) => (typeof i.value === "number" ? [i.value] : []));
    case "strategy":
      return [
        block.amount,
        ...(block.shock ? [Math.abs(block.shock)] : []),
        ...block.legs.flatMap((l) => (l.kind === "borrow" ? l.from.map((f) => f.share) : [])),
      ];
    case "wallet":
      return block.shock ? [Math.abs(block.shock)] : [];
    default:
      return [];
  }
}

/** Whether the model filled in a figure that the person never gave. */
export function assumes(block: Block, words: string, before?: Block) {
  const said = [...plain(words).matchAll(new RegExp(N, "g"))].map((m) => amount(m[1], m[2]));
  const known = [...said, ...(before ? figures(before) : [])];
  return figures(block).some((n) => !known.some((k) => Math.abs(k - n) < 1e-9));
}

export const turnSchema = z.strictObject({
  role: z.enum(["user", "assistant"]),
  text: z.string().max(MAX_ASK),
});

const quantity = z
  .string()
  .max(20)
  .refine((s) => {
    try {
      units(s, true);
      return true;
    } catch {
      return false;
    }
  });

const position = z.union([
  z.strictObject({ kind: z.enum(["supply", "collateral", "debt"]), coin: pay, amount: quantity }),
  z.strictObject({ kind: z.literal("pool"), shares: quantity, XLM: quantity, USDC: quantity }),
]);

const ran = z
  .strictObject({ id, done: z.int().nonnegative(), total: z.int().positive().max(MAX_LEGS) })
  .refine((r) => r.done <= r.total);

export const askSchema = z.strictObject({
  text: z.string().trim().min(1).max(MAX_ASK),
  locale: z.enum(["vi", "en"]),
  focus: id.optional(),
  step: id.optional(),
  /** The blocks are the app's example, not the person's work. */
  sample: z.boolean().optional(),
  positions: z.array(position).max(6).optional(),
  ran: z.array(ran).max(6).optional(),
  turns: z.array(turnSchema).max(8),
  blocks: z.array(blockSchema).max(MAX_BLOCKS),
  wallets: z.array(briefSchema).max(3).default([]),
});

export type Ask = z.infer<typeof askSchema>;

export const eventSchema = z.discriminatedUnion("type", [
  z.strictObject({ type: z.literal("say"), text: z.string().max(400) }),
  z.strictObject({ type: z.literal("put"), block: blockSchema }),
  z.strictObject({ type: z.literal("start"), kind: z.enum(blockTypes) }),
  z.strictObject({ type: z.literal("remove"), ids: z.array(id).max(MAX_BLOCKS) }),
  z.strictObject({ type: z.literal("done") }),
  z.strictObject({ type: z.literal("error"), message: z.string().max(240) }),
]);

export type CanvasEvent = z.infer<typeof eventSchema>;

/** Never let a key or a recovery phrase leave the browser or the server. */
export const holdsSecret = (words: string) =>
  /\bS[A-Z2-7]{55}\b/.test(words) ||
  (/(?:\b[a-z]{3,8}\b[\s,]+){11,}\b[a-z]{3,8}\b/.test(words) &&
    /\b(seed|phrase|mnemonic|khôi phục|recovery)\b/iu.test(words));
