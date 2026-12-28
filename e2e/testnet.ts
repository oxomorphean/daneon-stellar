import type { Page } from "@playwright/test";
import { Networks, xdr } from "@stellar/stellar-sdk/base";

const zero = new Uint8Array(32),
  none = () => new Uint8Array(4);

function ledger(seq: number) {
  const header = new xdr.LedgerHeader({
    ledgerVersion: 30,
    previousLedgerHash: zero,
    txSetResultHash: zero,
    bucketListHash: zero,
    ledgerSeq: seq,
    totalCoins: 0n,
    feePool: 0n,
    inflationSeq: 0,
    idPool: 0n,
    baseFee: 100,
    baseReserve: 5_000_000,
    maxTxSetSize: 100,
    skipList: [zero, zero, zero, zero],
    ext: xdr.LedgerHeaderExt.v0(),
    scpValue: new xdr.StellarValue({
      txSetHash: zero,
      closeTime: BigInt(Math.floor(Date.now() / 1000)),
      upgrades: [],
      ext: xdr.StellarValueExt.stellarValueBasic(),
    }),
  });
  const entry = new xdr.LedgerHeaderHistoryEntry({
    hash: zero,
    header,
    ext: xdr.LedgerHeaderHistoryEntryExt.v0(),
  });
  const meta = xdr.LedgerCloseMeta.v0(
    new xdr.LedgerCloseMetaV0({
      ledgerHeader: entry,
      txSet: new xdr.TransactionSet({ previousLedgerHash: zero, txs: [] }),
      txProcessing: [],
      upgradesProcessing: [],
      scpInfo: [],
    }),
  );
  return {
    hash: "0".repeat(64),
    sequence: seq,
    ledgerCloseTime: String(Math.floor(Date.now() / 1000)),
    headerXdr: entry.toXdr("base64"),
    /** The header alone, as the answer about the latest ledger has it. */
    alone: header.toXdr("base64"),
    metadataXdr: meta.toXdr("base64"),
  };
}

/** Every account exists and holds what Friendbot gives: 10,000 XLM. USDC only where a test says so. */
function entry(raw: string, usdc: bigint) {
  const key = xdr.LedgerKey.fromXdr(raw, "base64");
  if (key.type === "trustline" && usdc) {
    const line = new xdr.TrustLineEntry({
      accountId: key.value.accountId,
      asset: key.value.asset,
      balance: usdc,
      limit: 10n ** 17n,
      flags: 1,
      ext: xdr.TrustLineEntryExt.v0(),
    });
    return [
      {
        key: raw,
        xdr: xdr.LedgerEntryData.trustline(line).toXdr("base64"),
        lastModifiedLedgerSeq: 9,
      },
    ];
  }
  if (key.type !== "account") return [];
  const account = new xdr.AccountEntry({
    accountId: key.value.accountId,
    balance: 100_000_000_000n,
    seqNum: 7n,
    numSubEntries: 0,
    inflationDest: null,
    flags: 0,
    homeDomain: "",
    thresholds: none().fill(1, 0, 1),
    signers: [],
    ext: xdr.AccountEntryExt.v0(),
  });
  return [
    {
      key: raw,
      xdr: xdr.LedgerEntryData.account(account).toXdr("base64"),
      lastModifiedLedgerSeq: 9,
    },
  ];
}

/** A Testnet inside the browser test, with 60 USDC on sale. Blend is out of reach, and a sent transaction never gets an answer. */
export async function fakeTestnet(page: Page, usdc = 0) {
  const sent: string[] = [];
  await page.route(/friendbot\.stellar\.org/, (route) =>
    route.fulfill({ json: { successful: true } }),
  );
  await page.route(/horizon-testnet\.stellar\.org/, (route) => {
    const url = new URL(route.request().url()),
      pool = url.pathname.startsWith("/liquidity_pools");
    return url.pathname.startsWith("/order_book")
      ? route.fulfill({
          json: {
            asks: [{ price_r: { n: 10, d: 1 }, price: "10", amount: "60.0000000" }],
            bids: [],
          },
        })
      : pool
        ? route.fulfill({ json: { _embedded: { records: [] } } })
        : route.abort();
  });
  await page.route(/soroban-testnet\.stellar\.org/, (route) => {
    const { id, method, params } = route.request().postDataJSON() as {
      id: number;
      method: string;
      params: { keys: string[]; transaction: string };
    };
    const answer = (result: object) => route.fulfill({ json: { jsonrpc: "2.0", id, result } });
    switch (method) {
      case "getNetwork":
        return answer({ passphrase: Networks.TESTNET, protocolVersion: 30, friendbotUrl: "" });
      case "getLedgerEntries":
        return answer({
          latestLedger: 9,
          entries: params.keys.flatMap((key) => entry(key, BigInt(usdc * 1e7))),
        });
      case "getLatestLedger": {
        const { hash, sequence, ledgerCloseTime, alone, metadataXdr } = ledger(9);
        return answer({
          id: hash,
          sequence,
          protocolVersion: 30,
          closeTime: ledgerCloseTime,
          headerXdr: alone,
          metadataXdr,
        });
      }
      case "getFeeStats":
        return answer({
          inclusionFee: { p95: "100" },
          sorobanInclusionFee: { p95: "100" },
          latestLedger: 9,
        });
      case "getLedgers":
        return answer({
          ledgers: [ledger(9)],
          latestLedger: 9,
          latestLedgerCloseTime: 0,
          oldestLedger: 1,
          oldestLedgerCloseTime: 0,
          cursor: "",
        });
      case "sendTransaction":
        sent.push(params.transaction);
        return;
      default:
        return route.fulfill({
          json: { jsonrpc: "2.0", id, error: { code: -32000, message: "Not in this test." } },
        });
    }
  });
  return sent;
}
