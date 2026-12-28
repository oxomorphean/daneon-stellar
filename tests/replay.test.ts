import { Account, Networks } from "@stellar/stellar-sdk/base";
import { beforeEach, expect, it, vi } from "vitest";
import type { Exit } from "@/lib/exit/mirror";
import * as ledger from "@/lib/settlement/ledger";
import { openReplay } from "@/lib/settlement/replay";
import { runtime } from "@/lib/settlement/service";
import { nowSeconds, testnet } from "@/lib/stellar/network";

const submit = vi.hoisted(() => vi.fn());
vi.mock("@/lib/settlement/submission", async (real) => ({ ...(await real<object>()), submit }));

const exit: Exit = {
  asset: "USDY",
  held: "10.0000000",
  levels: [{ sold: 100_000_000n, got: 110_000_000n }],
  sell: { amount: "10.0000000", floor: "10.8900000", quoted: "11.0000000" },
};

const signal = new AbortController().signal;

beforeEach(() => {
  vi.restoreAllMocks();
  submit.mockReset();
  vi.spyOn(runtime, "issuer").mockResolvedValue(ledger.CIRCLE);
  vi.spyOn(ledger, "readJson").mockResolvedValue({});
  vi.spyOn(testnet, "getNetwork").mockResolvedValue({
    passphrase: Networks.TESTNET,
    protocolVersion: "30",
    friendbotUrl: "",
  });
  vi.spyOn(testnet, "getAccount").mockImplementation(async (source) => new Account(source, "1"));
  vi.spyOn(testnet, "getFeeStats").mockResolvedValue({ inclusionFee: { p95: "100" } } as never);
  vi.spyOn(testnet, "getLatestLedger").mockResolvedValue({ sequence: 9 } as never);
  vi.spyOn(testnet, "getLedgers").mockResolvedValue({
    ledgers: [{ headerXdr: { header: { scpValue: { closeTime: BigInt(nowSeconds()) } } } }],
  } as never);
});

it("reports the wallet, then each transaction of the copy as it lands", async () => {
  const said: (string | undefined)[] = [];
  // Nothing is reported before the ledger has it.
  submit
    .mockImplementationOnce(async () => {
      expect(said).toEqual([undefined]);
      return { hash: "tokens" };
    })
    .mockImplementationOnce(async () => {
      expect(said).toEqual([undefined, "tokens"]);
      return { hash: "offers" };
    });
  await openReplay(exit, signal, (hash) => said.push(hash));
  expect(said).toEqual([undefined, "tokens", "offers"]);
});

it("stops at the part that failed", async () => {
  const said: (string | undefined)[] = [];
  submit.mockRejectedValueOnce(new Error("offline"));
  await expect(openReplay(exit, signal, (hash) => said.push(hash))).rejects.toThrow("offline");
  expect(said).toEqual([undefined]);
  expect(submit).toHaveBeenCalledTimes(1);
});
