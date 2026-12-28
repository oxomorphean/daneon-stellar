import { Asset, Keypair, xdr } from "@stellar/stellar-sdk/base";
import type { Api, Server } from "@stellar/stellar-sdk/rpc";
import {
  ASSET_CODE,
  assertState,
  type AccountState,
  type CreditLine,
  type LedgerState,
} from "../payments/check";
import {
  type Directory,
  ensureTestnet,
  nowSeconds,
  requirePayment,
  testnet,
  validateDirectory,
} from "./network";

export interface Snapshot extends LedgerState {
  readonly origin: "testnet";
  readonly book: Directory;
  readonly ledger: number;
  readonly closedAt: number;
  readonly baseReserve: bigint;
}

export function isFresh(time: number, now = nowSeconds()) {
  return Number.isSafeInteger(time) && time > 0 && now - time <= 35 && time - now <= 10;
}

function keyFor(accountId: xdr.PublicKey, asset?: xdr.TrustLineAsset) {
  return asset
    ? xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset }))
    : xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId }));
}

function accountKey(id: string, asset?: xdr.TrustLineAsset) {
  return keyFor(Keypair.fromPublicKey(id).xdrPublicKey(), asset);
}

function creditLine(entry: xdr.TrustLineEntry): CreditLine {
  const liabilities = entry.ext.value?.liabilities;
  return {
    balance: entry.balance,
    limit: entry.limit,
    buying: liabilities?.buying ?? 0n,
    selling: liabilities?.selling ?? 0n,
    authorized: (entry.flags & xdr.TrustLineFlags.authorizedFlag.value) !== 0,
  };
}

export function readAccount(
  account: xdr.AccountEntry,
  line: CreditLine | null,
  reserve: bigint,
): AccountState {
  const ext = account.ext.value;
  const sponsorship = ext?.ext.value;
  const count =
    2 +
    account.numSubEntries +
    (sponsorship?.numSponsoring ?? 0) -
    (sponsorship?.numSponsored ?? 0);
  requirePayment(count >= 0, "The wallet reserve could not be verified.");
  const [master, low, medium] = account.thresholds.value;
  return {
    native: account.balance,
    minimum: BigInt(count) * reserve,
    nativeSelling: ext?.liabilities.selling ?? 0n,
    sequence: account.seqNum,
    line,
    canSignAlone: master > 0 && master >= low && master >= medium && account.signers.length === 0,
  };
}

function indexEntries(entries: Api.LedgerEntryResult[], keys: xdr.LedgerKey[]) {
  const allowed = new Set(keys.map((k) => k.toXdr("base64")));
  const map = new Map<string, xdr.LedgerEntryData>();
  for (const { key, val } of entries) {
    const expected = key.toXdr("base64");
    const derived =
      val.type === "account"
        ? keyFor(val.value.accountId)
        : val.type === "trustline"
          ? keyFor(val.value.accountId, val.value.asset)
          : null;
    requirePayment(
      allowed.has(expected) && !map.has(expected) && derived?.toXdr("base64") === expected,
      "Unexpected account or asset in the ledger response.",
    );
    map.set(expected, val);
  }
  return map;
}

type Reader = Pick<Server, "getNetwork" | "getLedgerEntries" | "getLedgers">;

/** Resolve all four accounts and all three exact-issuer trustlines at the same ledger. */
export async function readSnapshot(
  directory: Directory,
  server: Reader = testnet,
): Promise<Snapshot> {
  const book = Object.freeze({ ...directory });
  validateDirectory(book);
  const asset = new Asset(ASSET_CODE, book.issuer).toTrustLineXdrObject();
  const keys = [
    accountKey(book.issuer),
    ...[book.source, book.an, book.binh].flatMap((id) => [accountKey(id), accountKey(id, asset)]),
  ];
  const [, result] = await Promise.all([ensureTestnet(server), server.getLedgerEntries(...keys)]);
  const ledger = result.latestLedger;
  requirePayment(Number.isSafeInteger(ledger) && ledger > 0, "Missing ledger number.");
  const entries = indexEntries(result.entries, keys);
  // Use the exact header for this read even if another ledger has closed in the meantime.
  const { ledgers } = await server.getLedgers({ startLedger: ledger, pagination: { limit: 1 } });
  const header = ledgers[0]?.headerXdr.header;
  requirePayment(
    header && header.ledgerSeq === ledger && ledgers[0].sequence === ledger,
    "Ledger header does not match the balances. Refresh the plan.",
  );
  const closedAt = Number(header.scpValue.closeTime);
  requirePayment(isFresh(closedAt), "Stale ledger. Check the clock and refresh the accounts.");
  const baseReserve = BigInt(header.baseReserve);
  requirePayment(baseReserve > 0n && header.baseFee > 0, "The network fee or reserve is missing.");
  function account(address: string) {
    const data = entries.get(accountKey(address).toXdr("base64"));
    const trustline = entries.get(accountKey(address, asset).toXdr("base64"));
    if (data?.type !== "account") return null;
    return readAccount(
      data.value,
      trustline?.type === "trustline" ? creditLine(trustline.value) : null,
      baseReserve,
    );
  }
  const view: Snapshot = {
    origin: "testnet",
    book,
    ledger,
    closedAt,
    baseReserve,
    baseFee: BigInt(header.baseFee),
    issuerExists: entries.has(accountKey(book.issuer).toXdr("base64")),
    source: account(book.source),
    an: account(book.an),
    binh: account(book.binh),
  };
  assertState(view);
  return view;
}
