import {
  Account,
  Asset,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk/base";
import { decimal, units } from "../payments/amount";
import { ensureTestnet, testnet } from "../stellar/network";
import { isFresh, readAccount } from "../stellar/read";
import { requireState } from "./errors";

export const CIRCLE = "GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5";

export function address(id: string) {
  requireState(typeof id === "string" && StrKey.isValidEd25519PublicKey(id), "unavailable");
  return id;
}

export async function readJson(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
    referrerPolicy: "no-referrer",
  });
  requireState(response.ok);
  return (await response.json()) as unknown;
}

export function horizon(path: string, signal: AbortSignal) {
  return readJson("https://horizon-testnet.stellar.org" + path, signal);
}

export function pair(issuer: string) {
  return { XLM: Asset.native(), USDC: new Asset("USDC", address(issuer)) };
}

export type Coin = "XLM" | "USDC";

export function coin(name: string): Coin {
  requireState(name === "XLM" || name === "USDC", "unavailable");
  return name;
}

export type Funds = {
  XLM: bigint;
  USDC: bigint;
  room: bigint;
  trust: boolean;
  authorized: boolean;
};

export type View = {
  source: string;
  sequence: bigint;
  closed: number;
  reserve: bigint;
  bid: bigint;
  assets: ReturnType<typeof pair>;
  funds: Funds;
  recipients: Map<string, Funds>;
  canOpen: boolean;
};

export function builder(view: Pick<View, "source" | "sequence" | "closed" | "bid">) {
  return new TransactionBuilder(new Account(view.source, String(view.sequence)), {
    networkPassphrase: Networks.TESTNET,
    fee: String(view.bid),
    timebounds: { minTime: view.closed, maxTime: view.closed + 90 },
  });
}

export async function snapshot(
  source: string,
  issuer: string,
  others: string[] = [],
  blend = false,
): Promise<View> {
  const assets = pair(issuer),
    token = assets.USDC.toTrustLineXdrObject();
  const accounts = [...new Set([source, ...others])];
  requireState(!accounts.includes(issuer) && !others.includes(source), "unavailable");
  const key = (id: string, line = false) => {
    const accountId = Keypair.fromPublicKey(address(id)).xdrPublicKey();
    return line
      ? xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset: token }))
      : xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
  };
  const keys = [key(issuer), ...accounts.flatMap((id) => [key(id), key(id, true)])];
  const [, data, fees] = await Promise.all([
    ensureTestnet(),
    testnet.getLedgerEntries(...keys),
    testnet.getFeeStats(),
  ]);
  const { ledgers } = await testnet.getLedgers({
    startLedger: data.latestLedger,
    pagination: { limit: 1 },
  });
  const header = ledgers[0]?.headerXdr.header;
  requireState(
    header &&
      header.ledgerSeq === data.latestLedger &&
      header.baseReserve > 0 &&
      header.baseFee > 0,
  );
  const closed = Number(header.scpValue.closeTime),
    reserve = BigInt(header.baseReserve);
  requireState(isFresh(closed));
  const bid = BigInt((blend ? fees.sorobanInclusionFee : fees.inclusionFee).p95);
  requireState(bid >= BigInt(header.baseFee) && bid <= 10000n, "unavailable");
  const entries = new Map(data.entries.map((e) => [e.key.toXdr("base64"), e.val]));
  requireState(entries.size === data.entries.length);
  function account(id: string) {
    const a = entries.get(key(id).toXdr("base64"));
    if (!a) return;
    requireState(
      a.type === "account" &&
        a.value.accountId.toXdr("base64") ===
          Keypair.fromPublicKey(id).xdrPublicKey().toXdr("base64"),
    );
    return a.value;
  }
  function wallet(id: string) {
    const a = account(id);
    requireState(a, id === source ? "funds" : "trustline");
    const row = entries.get(key(id, true).toXdr("base64"));
    requireState(
      !row ||
        (row.type === "trustline" &&
          row.value.accountId.toXdr("base64") === a.accountId.toXdr("base64") &&
          row.value.asset.toXdr("base64") === token.toXdr("base64")),
    );
    const line = row?.value,
      liabilities = line?.ext.value?.liabilities;
    const state = readAccount(a, null, reserve);
    const authorized = !!line && !!(line.flags & xdr.TrustLineFlags.authorizedFlag.value);
    const funds = {
      XLM: state.native - state.minimum - state.nativeSelling,
      USDC: authorized ? line.balance - (liabilities?.selling ?? 0n) : 0n,
      room: authorized ? line.limit - line.balance - (liabilities?.buying ?? 0n) : 0n,
      trust: !!line,
      authorized,
    };
    return { state, funds };
  }
  const bank = account(issuer),
    { state, funds } = wallet(source);
  requireState(state.canSignAlone, "unavailable");
  const recipients = new Map(accounts.slice(1).map((id) => [id, wallet(id).funds]));
  return {
    source,
    sequence: state.sequence,
    assets,
    funds,
    recipients,
    reserve,
    bid,
    closed,
    canOpen: !!bank && !(bank.flags & xdr.AccountFlags.authRequiredFlag.value),
  };
}

export function spend(funds: Funds, asset: Coin, amount: bigint) {
  requireState(asset === "XLM" || funds.authorized, "trustline");
  requireState(amount > 0n && funds[asset] >= amount, "funds");
  funds[asset] -= amount;
  if (asset === "USDC") funds.room += amount;
}

export function balancesOf({ funds }: View) {
  return { XLM: decimal(funds.XLM > 0n ? funds.XLM : 0n), USDC: decimal(funds.USDC) };
}

export function amount(value: string) {
  try {
    return units(value);
  } catch {
    requireState(false, "changed");
  }
}
