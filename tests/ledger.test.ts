import { describe, expect, it, vi } from "vitest";
import { Asset, Keypair, Networks, xdr } from "@stellar/stellar-sdk/base";
import type { Api } from "@stellar/stellar-sdk/rpc";
import { units } from "@/lib/payments/amount";
import { checkPayments } from "@/lib/payments/check";
import { nowSeconds, validateDirectory } from "@/lib/stellar/network";
import { isFresh, readAccount, readSnapshot } from "@/lib/stellar/read";
import { setup } from "./fixtures";

const reserve = units("0.5");

function account(id: xdr.PublicKey, thresholds = [1, 0, 0, 0]) {
  return new xdr.AccountEntry({
    accountId: id,
    balance: units("5"),
    seqNum: 1234n,
    numSubEntries: 2,
    inflationDest: null,
    flags: 0,
    homeDomain: "",
    thresholds: new Uint8Array(thresholds),
    signers: [],
    ext: xdr.AccountEntryExt.v1(
      new xdr.AccountEntryExtensionV1({
        liabilities: new xdr.Liabilities({ buying: 0n, selling: units("1") }),
        ext: xdr.AccountEntryExtensionV1Ext.v2(
          new xdr.AccountEntryExtensionV2({
            numSponsoring: 3,
            numSponsored: 1,
            signerSponsoringIDs: [],
            ext: xdr.AccountEntryExtensionV2Ext.v0(),
          }),
        ),
      }),
    ),
  });
}

function line(id: xdr.PublicKey, asset: xdr.TrustLineAsset, limit: bigint) {
  return new xdr.TrustLineEntry({
    accountId: id,
    asset,
    balance: units("10"),
    limit,
    flags: 1,
    ext: xdr.TrustLineEntryExt.v1(
      new xdr.TrustLineEntryV1({
        liabilities: new xdr.Liabilities({ buying: units("20"), selling: units("1") }),
        ext: xdr.TrustLineEntryV1Ext.v0(),
      }),
    ),
  });
}

function reader() {
  const { book } = setup();
  const seq = 234;
  const header = {
    ledgerSeq: seq,
    baseReserve: Number(reserve),
    baseFee: 100,
    scpValue: { closeTime: BigInt(nowSeconds()) },
  };
  const getLedgers = vi.fn(
    async () =>
      ({
        ledgers: [{ sequence: seq, headerXdr: { header } }],
      }) as Api.GetLedgersResponse,
  );
  const getNetwork = vi.fn(async () => ({
    protocolVersion: "30",
    passphrase: String(Networks.TESTNET),
  }));
  const getLedgerEntries = vi.fn(async (...keys: xdr.LedgerKey[]) => ({
    latestLedger: seq,
    entries: keys.map((key, index) => {
      if (key.type === "account")
        return { key, val: xdr.LedgerEntryData.account(account(key.value.accountId)) };
      if (key.type !== "trustline") throw new Error("unexpected key");
      return {
        key,
        val: xdr.LedgerEntryData.trustline(
          line(key.value.accountId, key.value.asset, units(index === 6 ? "250" : "2000")),
        ),
      };
    }),
  }));
  const service = { getNetwork, getLedgerEntries, getLedgers };
  return { book, header, service };
}

describe("Stellar ledger reads", () => {
  it("reads all exact-issuer keys once at a single header, accounting for reserves and liabilities", async () => {
    const { book, service } = reader();
    const view = await readSnapshot(book, service);
    expect(service.getLedgerEntries).toHaveBeenCalledTimes(1);
    const keys = service.getLedgerEntries.mock.calls[0];
    expect(keys).toHaveLength(7);
    expect(service.getLedgers).toHaveBeenCalledWith({
      startLedger: view.ledger,
      pagination: { limit: 1 },
    });
    const asset = new Asset("DUSD", book.issuer).toTrustLineXdrObject().toXdr("base64");
    for (const k of [keys[2], keys[4], keys[6]]) {
      expect(k.type === "trustline" && k.value.asset.toXdr("base64")).toBe(asset);
    }
    expect(view.source).toMatchObject({
      minimum: units("3"),
      nativeSelling: units("1"),
      native: units("5"),
      canSignAlone: true,
    });
    const result = checkPayments({ an: units("5"), binh: units("4"), reserve: 0n }, view);
    expect(result.xlmAvailable).toBe(units("1"));
    expect(result.branches.binh.available).toBe(units("220"));
    expect(result.spendableAfter).toBe(0n);
    expect(result.ready).toBe(true);
  });

  it("rejects duplicate entries and a same-code line from another issuer", async () => {
    for (const kind of ["duplicate", "issuer", "account"]) {
      const { book, service } = reader();
      const original = service.getLedgerEntries.getMockImplementation()!;
      service.getLedgerEntries.mockImplementationOnce(async (...keys) => {
        const result = await original(...keys);
        if (kind === "duplicate") result.entries.push(result.entries[2]);
        else if (kind === "account") result.entries[1].val = result.entries[3].val;
        else {
          const wrong = new Asset("DUSD", Keypair.random().publicKey()).toTrustLineXdrObject();
          const id = Keypair.fromPublicKey(book.binh).xdrPublicKey();
          result.entries[6].val = xdr.LedgerEntryData.trustline(line(id, wrong, units("5000")));
        }
        return result;
      });
      await expect(readSnapshot(book, service)).rejects.toThrow("Unexpected account or asset");
    }
  });

  it("does not reuse old values if the issuer, a trustline or an account is absent", async () => {
    const { book, service } = reader();
    const original = service.getLedgerEntries.getMockImplementation()!;
    service.getLedgerEntries.mockImplementationOnce(async (...keys) => {
      const result = await original(...keys);
      result.entries = result.entries.slice(1, 4);
      return result;
    });
    const view = await readSnapshot(book, service);
    expect(view.issuerExists).toBe(false);
    expect(view.an?.line).toBeNull();
    expect(view.binh).toBeNull();
    expect(checkPayments({ an: 1n, binh: 1n, reserve: 0n }, view).ready).toBe(false);
  });

  it("fails on network, ledger, freshness or fee errors", async () => {
    const { book, header, service } = reader();
    service.getNetwork.mockResolvedValueOnce({
      passphrase: Networks.PUBLIC,
      protocolVersion: "30",
    });
    await expect(readSnapshot(book, service)).rejects.toThrow("Wrong network");
    header.ledgerSeq++;
    await expect(readSnapshot(book, service)).rejects.toThrow("does not match");
    header.ledgerSeq--;
    header.scpValue.closeTime -= 36n;
    await expect(readSnapshot(book, service)).rejects.toThrow("Stale ledger");
    header.scpValue.closeTime += 36n;
    header.baseReserve = 0;
    await expect(readSnapshot(book, service)).rejects.toThrow("fee or reserve");
    expect(isFresh(100, 135)).toBe(true);
    expect(isFresh(100, 136)).toBe(false);
    expect(isFresh(100, 89)).toBe(false);
  });

  it("requires a single eligible master signer and four distinct classic addresses", () => {
    const { book, key } = setup();
    for (const weights of [
      [0, 0, 0, 0],
      [1, 2, 2, 2],
      [1, 0, 2, 2],
    ]) {
      expect(readAccount(account(key.xdrPublicKey(), weights), null, reserve).canSignAlone).toBe(
        false,
      );
    }
    for (const field of ["source", "an", "binh", "issuer"] as const) {
      expect(() => validateDirectory({ ...book, [field]: "M".repeat(69) })).toThrow();
      expect(() =>
        validateDirectory({ ...book, [field]: field === "an" ? book.source : book.an }),
      ).toThrow();
    }
  });
});
