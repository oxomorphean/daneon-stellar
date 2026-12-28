import {
  Address,
  Contract,
  Keypair,
  nativeToScVal,
  SorobanDataBuilder,
  xdr,
} from "@stellar/stellar-sdk/base";
import type { Api } from "@stellar/stellar-sdk/rpc";
import { afterEach, expect, it, vi } from "vitest";
import { BLEND, simulateSubmit } from "@/lib/settlement/blend";
import { builder } from "@/lib/settlement/ledger";
import { nowSeconds, testnet } from "@/lib/stellar/network";

const contract = Address.fromString(BLEND.pool).toScAddress();

const emission = xdr.LedgerKey.contractData(
  new xdr.LedgerKeyContractData({
    contract,
    durability: xdr.ContractDataDurability.persistent,
    key: xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("EmisData"), xdr.ScVal.scvU32(6)]),
  }),
);

const tx = builder({
  source: Keypair.random().publicKey(),
  sequence: 1n,
  bid: 100n,
  closed: nowSeconds(),
})
  .addOperation(new Contract(BLEND.pool).call("submit"))
  .build();

function result(ledger: number, writes: boolean) {
  const data = new SorobanDataBuilder()
    .setReadOnly(writes ? [] : [emission])
    .setReadWrite(writes ? [emission] : []);
  return {
    id: "test",
    events: [],
    _parsed: true,
    latestLedger: ledger,
    transactionData: data,
    minResourceFee: writes ? "3200" : "1000",
    result: { auth: [], retval: xdr.ScVal.scvVoid() },
  } satisfies Api.SimulateTransactionSuccessResponse;
}

function schedule(eps: bigint) {
  const val = nativeToScVal({ last_time: 100n, expiration: 200n, eps });
  vi.spyOn(testnet, "getLedgerEntries").mockResolvedValue({
    latestLedger: 11,
    entries: [{ key: emission, val: { type: "contractData", value: { val } } }],
  } as Awaited<ReturnType<typeof testnet.getLedgerEntries>>);
}

afterEach(() => {
  vi.restoreAllMocks();
});

it("discards the same-ledger read-only EmisData simulation and takes the new fee and writable footprint", async () => {
  schedule(1n);
  const next = result(11, true);
  const sim = vi
    .spyOn(testnet, "simulateTransaction")
    .mockResolvedValueOnce(result(10, false))
    .mockResolvedValueOnce(next);
  vi.spyOn(testnet, "getHealth").mockResolvedValue({ latestLedger: 11 } as Api.GetHealthResponse);
  expect(await simulateSubmit(tx)).toBe(next);
  expect(sim.mock.calls.map(([t]) => t)).toEqual([tx, tx]);
});

it("never accepts an active read-only footprint after repeated contention", async () => {
  schedule(1n);
  vi.spyOn(testnet, "getHealth").mockResolvedValue({ latestLedger: 11 } as Api.GetHealthResponse);
  vi.spyOn(testnet, "simulateTransaction").mockResolvedValue(result(10, false));
  await expect(simulateSubmit(tx)).rejects.toMatchObject({ code: "network" });
});

it("permits inactive emission data without waiting for a write", async () => {
  schedule(0n);
  const sim = vi.spyOn(testnet, "simulateTransaction").mockResolvedValue(result(10, false));
  await simulateSubmit(tx);
  expect(sim).toHaveBeenCalledTimes(1);
});
