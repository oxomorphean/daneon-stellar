import { StrKey } from "@stellar/stellar-sdk/base";
import { z } from "zod";
import { readJSON } from "../intent/http";
import { decimal, units } from "../payments/amount";
import { TOKEN_ISSUERS, fresh, ISSUER, MarketError, requireData } from "../market/types";
import { getPositions } from "../market/server/blend";
import { batches, cached, HORIZON, request, sourced } from "../market/server/transport";
import { walletSchema, type Holding, type Wallet } from "./wallet";

const MOST = 24,
  POOLS = 6,
  WIDTH = 8;

const amount = z.string().regex(/^\d{1,19}\.\d{7}$/),
  code = z.string().regex(/^[a-zA-Z0-9]{1,12}$/),
  account = z.string().regex(/^G[A-Z2-7]{55}$/);

const line = z.object({
  balance: amount,
  selling_liabilities: amount.optional(),
  asset_type: z.string(),
  asset_code: code.optional(),
  asset_issuer: account.optional(),
  liquidity_pool_id: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  is_authorized: z.boolean().optional(),
  is_clawback_enabled: z.boolean().optional(),
});

const accountShape = z.object({
  id: account,
  subentry_count: z.int().nonnegative(),
  num_sponsoring: z.int().nonnegative().default(0),
  num_sponsored: z.int().nonnegative().default(0),
  thresholds: z.object({ med_threshold: z.int(), low_threshold: z.int(), high_threshold: z.int() }),
  signers: z.array(z.object({ key: z.string().max(120), weight: z.int().nonnegative() })).max(21),
  balances: z.array(line).max(1100),
});

const header = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          sequence: z.int().positive(),
          closed_at: z.string(),
          base_reserve_in_stroops: z.int().positive(),
        }),
      )
      .length(1),
  }),
});

const issuerShape = z.object({
  id: account,
  home_domain: z.string().max(64).optional(),
  flags: z.object({ auth_revocable: z.boolean() }),
});

const poolShape = z.object({
  id: z.string(),
  total_shares: amount,
  reserves: z.array(z.object({ asset: z.string().max(80), amount })).length(2),
});

const sends = z.object({
  _embedded: z.object({
    records: z
      .array(
        z.object({
          source_asset_type: z.string(),
          source_asset_code: z.string().optional(),
          source_asset_issuer: z.string().optional(),
          source_amount: z.string(),
          destination_asset_code: z.string().optional(),
          destination_asset_issuer: z.string().optional(),
          destination_amount: z.string(),
        }),
      )
      .max(200),
  }),
});

type Asset = { code: string; issuer: string | null };

/** USDC received for selling this exact amount. Null when no path exists. */
async function sell(asset: Asset, size: bigint, signal: AbortSignal): Promise<bigint | null> {
  if (size <= 0n) return 0n;
  if (asset.code === "USDC" && asset.issuer === ISSUER) return size;
  const type = asset.issuer
    ? asset.code.length > 4
      ? "credit_alphanum12"
      : "credit_alphanum4"
    : "native";
  const query = new URLSearchParams({
    source_asset_type: type,
    source_amount: decimal(size),
    destination_assets: "USDC:" + ISSUER,
  });
  if (asset.issuer) {
    query.set("source_asset_code", asset.code);
    query.set("source_asset_issuer", asset.issuer);
  }
  const rows = sends.parse(
    await request(HORIZON + "/paths/strict-send?" + query, undefined, signal),
  )._embedded.records;
  requireData(
    rows.every(
      (r) =>
        r.source_asset_type === type &&
        (asset.issuer
          ? r.source_asset_code === asset.code && r.source_asset_issuer === asset.issuer
          : true) &&
        r.destination_asset_code === "USDC" &&
        r.destination_asset_issuer === ISSUER &&
        units(r.source_amount) === size,
    ),
    "Unexpected path, asset issuer or source amount.",
  );
  return rows.length
    ? rows.map((r) => units(r.destination_amount)).reduce((a, b) => (a > b ? a : b))
    : null;
}

async function readAccount(address: string, signal: AbortSignal) {
  const response = await fetch(HORIZON + "/accounts/" + address, {
    redirect: "error",
    cache: "no-store",
    headers: { Accept: "application/json" },
    signal,
  });
  if (response.status === 404) {
    void response.body?.cancel();
    throw new MarketError("This account is not active on Stellar.");
  }
  requireData(response.ok, "A market source is temporarily unavailable. Retry in a moment.");
  const data = accountShape.parse(await readJSON(response, 1_500_000));
  requireData(data.id === address, "Unexpected account in the response.");
  return data;
}

const known = (asset: Asset) =>
  asset.issuer === null ||
  (asset.code === "USDC" && asset.issuer === ISSUER) ||
  (TOKEN_ISSUERS as Record<string, string | null>)[asset.code] === asset.issuer;

async function load(address: string, signal: AbortSignal): Promise<Wallet> {
  const [data, head, positions] = await Promise.all([
    readAccount(address, signal),
    request(HORIZON + "/ledgers?order=desc&limit=1", undefined, signal).then(
      (v) => header.parse(v)._embedded.records[0],
    ),
    getPositions(address).catch(() => undefined),
  ]);
  const at = Date.parse(head.closed_at);
  requireData(fresh(at), "Stellar data is behind the current ledger.");
  const owned = data.balances.filter(
    (b) =>
      units(b.balance, true) > 0n &&
      b.asset_code &&
      b.asset_issuer &&
      b.asset_type.startsWith("credit_"),
  );
  const native = data.balances.find((b) => b.asset_type === "native");
  const own = units(native?.balance ?? "0", true),
    held = units(native?.selling_liabilities ?? "0", true);
  const reserve =
    BigInt(Math.max(0, 2 + data.subentry_count + data.num_sponsoring - data.num_sponsored)) *
    BigInt(head.base_reserve_in_stroops);
  const spendable = own - held - reserve;
  const lines = [
    ...(own > 0n
      ? [
          {
            asset: { code: "XLM", issuer: null } as Asset,
            size: own,
            locked: own - (spendable > 0n ? spendable : 0n),
            row: undefined,
          },
        ]
      : []),
    ...owned.map((row) => ({
      asset: { code: row.asset_code!, issuer: row.asset_issuer! } as Asset,
      size: units(row.balance),
      locked: units(row.selling_liabilities ?? "0", true),
      row,
    })),
  ].sort((a, b) => Number(known(b.asset)) - Number(known(a.asset)));
  const shares = data.balances.filter(
    (b) =>
      b.asset_type === "liquidity_pool_shares" &&
      b.liquidity_pool_id &&
      units(b.balance, true) > 0n,
  );

  const [full, pools, probe] = await Promise.all([
    batches(lines.slice(0, MOST), WIDTH, async (item) => ({
      ...item,
      value: await sell(item.asset, item.size, signal),
    })),
    batches(shares.slice(0, POOLS), 3, async (share) => {
      const info = poolShape.parse(
          await request(HORIZON + "/liquidity_pools/" + share.liquidity_pool_id, undefined, signal),
        ),
        total = units(info.total_shares);
      requireData(
        info.id === share.liquidity_pool_id && units(share.balance) <= total,
        "Unexpected pool in the response.",
      );
      const sides = info.reserves.map((r) => {
        const [name, issuer] = r.asset === "native" ? ["XLM", null] : r.asset.split(":");
        return {
          asset: { code: code.parse(name), issuer } as Asset,
          size: (units(r.amount, true) * units(share.balance)) / total,
        };
      });
      const values = await Promise.all(sides.map((s) => sell(s.asset, s.size, signal)));
      return {
        codes: sides.map((s) => s.asset.code) as [string, string],
        amounts: sides.map((s) => decimal(s.size)) as [string, string],
        value: values.some((v) => v === null)
          ? null
          : decimal(values.reduce<bigint>((a, b) => a + b!, 0n)),
      };
    }),
    sell({ code: "XLM", issuer: null }, units("1000"), signal),
  ]);
  requireData(probe, "No Stellar path for this amount.");
  // Depth and issuer powers are only worth asking about for what carries value.
  const main = new Set(
    [...full]
      .filter((f) => f.value && f.value >= units("5") && f.asset.issuer !== ISSUER)
      .sort((a, b) => (a.value! > b.value! ? -1 : 1))
      .slice(0, 8),
  );
  const issued = [...full]
    .filter((f) => f.value && f.value >= units("1") && f.asset.issuer)
    .sort((a, b) => (a.value! > b.value! ? -1 : 1))
    .slice(0, 8);
  const [slips, powers] = await Promise.all([
    batches([...main], WIDTH, async (f) => {
      const part = f.size / 100n,
        small = await sell(f.asset, part, signal);
      return [
        f,
        small && part
          ? Math.max(
              0,
              (1 - Number(f.value) / Number(f.size) / (Number(small) / Number(part))) * 100,
            )
          : undefined,
      ] as const;
    }),
    batches(
      [...new Set(issued.map((f) => f.asset.issuer!))],
      WIDTH,
      async (id) =>
        [
          id,
          issuerShape.parse(await request(HORIZON + "/accounts/" + id, undefined, signal)),
        ] as const,
    ),
  ]);
  const slip = new Map(slips),
    power = new Map(powers);
  const holdings = full.map((f): Holding => {
    const info = f.asset.issuer ? power.get(f.asset.issuer) : undefined,
      lost = slip.get(f);
    return {
      code: f.asset.code,
      issuer: f.asset.issuer,
      balance: decimal(f.size),
      locked: decimal(f.locked),
      value: f.value === null ? null : decimal(f.value),
      ...(lost !== undefined && { slip: Math.min(100, lost) }),
      frozen: f.row?.is_authorized === false,
      clawback: !!f.row?.is_clawback_enabled,
      ...(info && {
        freezable: info.flags.auth_revocable,
        ...(info.home_domain && { domain: info.home_domain }),
      }),
    };
  });
  const { med_threshold: needed } = data.thresholds,
    others = data.signers.filter((s) => s.key !== address).reduce((sum, s) => sum + s.weight, 0);
  return walletSchema.parse({
    at,
    ledger: head.sequence,
    price: Number(probe) / Number(units("1000")),
    spendable: decimal(spendable > 0n ? spendable : 0n),
    shared: others > 0 && others >= needed,
    holdings,
    pools,
    more: Math.max(0, lines.length - MOST) + Math.max(0, shares.length - POOLS),
    blend: positions ?? null,
    blendMissing: positions === undefined,
  });
}

const store = cached<Wallet>(30_000, 40_000, 24);

export function getWallet(address: string) {
  if (!StrKey.isValidEd25519PublicKey(address))
    throw new MarketError("This is not a valid Stellar address. Check for a missing character.");
  return store(address, (signal) => sourced("Stellar", () => load(address, signal)));
}
