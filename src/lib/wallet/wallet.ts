import { z } from "zod";
import { TOKEN_ISSUERS, ISSUER } from "../market/types";
import { isToken, TOKENS, type Token } from "../trade/tokens";

/** A classic account. Its checksum is verified on the server. */
const LOOSE = /\b[GMC][A-Z2-7]{39,}\b/giu;
export const holdsAddress = (words: string) => words.search(LOOSE) >= 0;

/** Swaps every address for a short name before the words go to the model. */
export function hideAddresses(
  words: string,
  name: (address: string) => string,
): { text: string; ids: string[]; wrong: boolean } {
  const ids: string[] = [];
  let wrong = false;
  const text = words.replace(LOOSE, (found) => {
    const address = found.toUpperCase();
    if (!/^G[A-Z2-7]{55}$/.test(address)) {
      wrong = true;
      return "?";
    }
    const id = name(address);
    if (!ids.includes(id)) ids.push(id);
    return id;
  });
  return { text, ids, wrong };
}

const mine = /(?<!\p{L})(?:ví(?!\s+dụ)|danh mục|tài khoản|wallet|portfolio|account)(?!\p{L})/iu;

/** A question about an account that nobody has pasted yet. Figures mean the person is describing a plan instead. */
export const needsAddress = (words: string) =>
  mine.test(words) &&
  !/\d/.test(words) &&
  !/(?<!\p{L})(?:là gì|what is|what's an?)(?!\p{L})/iu.test(words);

export const maskAddresses = (words: string) => words.replace(LOOSE, shorten);
export const shorten = (address: string) => address.slice(0, 4) + "…" + address.slice(-4);

const quantity = z.string().regex(/^\d{1,19}(\.\d{1,7})?$/),
  code = z.string().regex(/^[a-zA-Z0-9]{1,12}$/),
  account = z.string().regex(/^G[A-Z2-7]{55}$/);

const holding = z.strictObject({
  code,
  issuer: account.nullable(),
  balance: quantity,
  locked: quantity,
  /** USDC received for selling all of it now. Null when no route exists, absent when it was not asked. */
  value: quantity.nullable().optional(),
  /** Percent lost against the rate for one hundredth of the balance. */
  slip: z.number().min(0).max(100).optional(),
  frozen: z.boolean(),
  clawback: z.boolean(),
  freezable: z.boolean().optional(),
  domain: z.string().max(64).optional(),
});

const pool = z.strictObject({
  codes: z.tuple([code, code]),
  amounts: z.tuple([quantity, quantity]),
  value: quantity.nullable(),
});

const reserve = z.strictObject({
  code: z.enum(["USDC", "XLM"]),
  supplied: quantity,
  debt: quantity,
  backing: quantity,
  collateral: z.number().min(0).max(1),
  liability: z.number().positive().max(1),
});

export const walletSchema = z.strictObject({
  at: z.int().positive(),
  ledger: z.int().positive(),
  price: z.number().positive(),
  spendable: quantity,
  /** Another key can sign payments without the owner's. */
  shared: z.boolean(),
  holdings: z.array(holding).max(24),
  pools: z.array(pool).max(6),
  /** Assets and pools beyond the ones read here. */
  more: z.int().nonnegative(),
  blend: z.strictObject({ reserves: z.array(reserve).max(2), partial: z.boolean() }).nullable(),
  /** The Blend pool could not be read, which is different from having no position. */
  blendMissing: z.boolean(),
});

export type Wallet = z.infer<typeof walletSchema>;
export type Holding = Wallet["holdings"][number];

const stable = new Set(["USDC", "EURC"]);
const issuers: Record<string, string | null> = { USDC: ISSUER, ...TOKEN_ISSUERS };
const official = (h: Holding) => Object.hasOwn(issuers, h.code) && issuers[h.code] === h.issuer;

/** A holding the app can quote a sale for: a listed token from its own issuer. */
export const exitable = (h: Holding): h is Holding & { code: Token } =>
  h.code !== "USDC" && isToken(h.code) && TOKENS[h.code].issuer === h.issuer;

export type Row = { name: string; where: "wallet" | "pool" | "blend"; value: number; xlm: number };

/** What the wallet is worth at a price move of XLM, counted as USDC from selling it now. */
export function worth(wallet: Wallet, shock = 0) {
  const factor = 1 + shock / 100,
    rows: Row[] = [];
  for (const h of wallet.holdings) {
    const value = Number(h.value ?? 0);
    if (value > 0)
      rows.push({
        name: h.code,
        where: "wallet",
        value: h.issuer ? value : value * factor,
        xlm: h.issuer ? 0 : value,
      });
  }
  for (const p of wallet.pools)
    if (Number(p.value) > 0)
      rows.push({ name: p.codes.join("/"), where: "pool", value: Number(p.value), xlm: 0 });
  let debt = 0;
  for (const r of wallet.blend?.reserves ?? []) {
    const price = r.code === "XLM" ? wallet.price * factor : 1,
      supplied = Number(r.supplied) * price;
    if (supplied > 0)
      rows.push({
        name: r.code,
        where: "blend",
        value: supplied,
        xlm: r.code === "XLM" ? Number(r.supplied) * wallet.price : 0,
      });
    debt += Number(r.debt) * price;
  }
  rows.sort((a, b) => b.value - a.value);
  const assets = rows.reduce((sum, r) => sum + r.value, 0);
  return { rows, assets, debt, total: assets - debt };
}

export function loanHealth(wallet: Wallet, shock = 0): number | undefined {
  const blend = wallet.blend;
  if (!blend || blend.partial) return;
  let backing = 0,
    owed = 0;
  for (const r of blend.reserves) {
    const price = r.code === "XLM" ? wallet.price * (1 + shock / 100) : 1;
    backing += Number(r.backing) * price * r.collateral;
    owed += (Number(r.debt) * price) / r.liability;
  }
  return owed > 0 ? backing / owed : undefined;
}

/** The XLM price move, in percent, at which Blend may sell the collateral. */
export function breaksAt(wallet: Wallet): number | undefined {
  if (loanHealth(wallet) === undefined) return;
  let slope = 0,
    fixed = 0;
  for (const r of wallet.blend!.reserves) {
    const net = Number(r.backing) * r.collateral - Number(r.debt) / r.liability;
    if (r.code === "XLM") slope += net;
    else fixed += net;
  }
  const price = -fixed / slope;
  return Number.isFinite(price) && price > 0 ? (price / wallet.price - 1) * 100 : undefined;
}

/** The same loan as a loan block, when it is plain USDC against XLM. */
export function walletLoan(wallet: Wallet) {
  const [usdc, xlm] = (["USDC", "XLM"] as const).map((code) =>
    wallet.blend?.reserves.find((r) => r.code === code),
  );
  if (!usdc || !xlm || Number(usdc.backing) || Number(xlm.debt) || wallet.blend!.partial) return;
  const amount = Number(xlm.backing),
    ltv = (Number(usdc.debt) / (amount * wallet.price)) * 100;
  return amount >= 1 && ltv <= 100
    ? { xlm: Math.round(amount), ltv: Number(ltv.toFixed(1)) }
    : undefined;
}

export type Risk = {
  kind:
    | "loan"
    | "partial"
    | "lookalike"
    | "frozen"
    | "slip"
    | "stuck"
    | "concentrated"
    | "clawback"
    | "freezable"
    | "shared"
    | "gas";
  level: "high" | "watch";
  codes: string[];
  figure?: number;
  move?: number;
  /** The sale to look at, in tokens. */
  asset?: Token;
  amount?: number;
};

/** Facts read from the ledger and quotes, worst first. None of these comes from the model. */
export function risks(wallet: Wallet): Risk[] {
  const out: Risk[] = [],
    { rows, assets } = worth(wallet),
    health = loanHealth(wallet);
  const priced = wallet.holdings.filter((h) => Number(h.value ?? 0) >= 1),
    codes = (list: Holding[]) => [...new Set(list.map((h) => h.code))];
  if (health !== undefined && health < 1.6)
    out.push({
      kind: "loan",
      level: health < 1.2 ? "high" : "watch",
      codes: [],
      figure: health,
      move: breaksAt(wallet),
    });
  if (wallet.blend?.partial) out.push({ kind: "partial", level: "watch", codes: [] });
  const fake = wallet.holdings.filter((h) => Object.hasOwn(issuers, h.code) && !official(h));
  if (fake.length) out.push({ kind: "lookalike", level: "high", codes: codes(fake) });
  const frozen = wallet.holdings.filter((h) => h.frozen);
  if (frozen.length) out.push({ kind: "frozen", level: "high", codes: codes(frozen) });
  for (const h of priced)
    if ((h.slip ?? 0) >= 2)
      out.push({
        kind: "slip",
        level: h.slip! >= 10 ? "high" : "watch",
        codes: [h.code],
        figure: h.slip,
        ...(exitable(h) && { asset: h.code, amount: Number(h.balance) }),
      });
  const stuck = wallet.holdings.filter((h) => h.value === null && !fake.includes(h));
  if (stuck.length) out.push({ kind: "stuck", level: "watch", codes: codes(stuck) });
  const sums = new Map<string, number>();
  for (const r of rows) if (r.where !== "pool") sums.set(r.name, (sums.get(r.name) ?? 0) + r.value);
  const [name, value] = [...sums]
    .filter(([n]) => !stable.has(n))
    .sort((a, b) => b[1] - a[1])[0] ?? ["", 0];
  if (assets >= 1 && value / assets >= 0.6)
    out.push({
      kind: "concentrated",
      level: value / assets >= 0.9 && name !== "XLM" ? "high" : "watch",
      codes: [name],
      figure: (value / assets) * 100,
    });
  const claw = priced.filter((h) => h.clawback),
    freeze = priced.filter((h) => h.freezable && !h.clawback);
  if (claw.length) out.push({ kind: "clawback", level: "watch", codes: codes(claw) });
  if (freeze.length) out.push({ kind: "freezable", level: "watch", codes: codes(freeze) });
  if (wallet.shared) out.push({ kind: "shared", level: "watch", codes: [] });
  if (Number(wallet.spendable) < 1)
    out.push({ kind: "gas", level: "watch", codes: [], figure: Number(wallet.spendable) });
  return out.sort((a, b) => Number(b.level === "high") - Number(a.level === "high"));
}

export const walletId = z.string().regex(/^w[1-9]\d?$/);

/** All the model learns: codes, rough shares and which checks fired. No address and no exact balance. */
export const briefSchema = z.strictObject({
  id: walletId,
  size: z.number().nonnegative(),
  holds: z
    .array(
      z.strictObject({
        name: z.string().regex(/^[a-zA-Z0-9/]{1,25}$/),
        where: z.enum(["wallet", "pool", "blend"]),
        percent: z.number().min(0).max(100),
      }),
    )
    .max(8),
  loan: z.number().nonnegative().optional(),
  risks: z
    .array(
      z.strictObject({
        kind: z.string().regex(/^[a-z]{2,16}$/),
        level: z.enum(["high", "watch"]),
        codes: z.array(code).max(6),
      }),
    )
    .max(20),
});

export type Brief = z.infer<typeof briefSchema>;
const rough = (n: number) => (n > 0 ? Number(n.toPrecision(1)) : 0);

export function brief(id: string, wallet: Wallet): Brief {
  const { rows, assets, total } = worth(wallet),
    health = loanHealth(wallet);
  return {
    id,
    size: rough(total),
    holds: rows.slice(0, 8).map((r) => ({
      name: r.name,
      where: r.where,
      percent: Math.round((r.value / (assets || 1)) * 100),
    })),
    ...(health !== undefined && { loan: Number(Math.min(health, 99).toFixed(1)) }),
    risks: risks(wallet)
      .slice(0, 20)
      .map((r) => ({ kind: r.kind, level: r.level, codes: r.codes.slice(0, 6) })),
  };
}
