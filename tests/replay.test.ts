import { Account, Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { Exit } from "@/lib/exit/mirror";
import * as ledger from "@/lib/settlement/ledger";
import { openReplay } from "@/lib/settlement/replay";
import { runtime } from "@/lib/settlement/service";
import * as submission from "@/lib/settlement/submission";
import { SettlementError } from "@/lib/settlement/errors";
import { nowSeconds, testnet } from "@/lib/stellar/network";
import { disposableSigner } from "@/lib/stellar/sign";

const { submit, check } = vi.hoisted(() => ({ submit: vi.fn(), check: vi.fn() }));
vi.mock("@/lib/settlement/submission", async (real) => ({
  ...(await real<object>()),
  submit,
  check,
}));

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
  check.mockReset();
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

describe("With a wallet of one's own", () => {
  const wallet = () => ({ ...disposableSigner(Keypair.random()), kind: "varial" as const });
  let store: ReturnType<typeof submission.memory>;
  beforeEach(() => {
    store = submission.memory();
    vi.spyOn(runtime, "store").mockReturnValue(store);
    vi.spyOn(runtime, "exclusive").mockImplementation((run) => run());
    submit.mockResolvedValue({ hash: "ok" });
  });
  const sent = (n: number) => {
    const [journal, { unsigned }, signer] = submit.mock.calls[n];
    return {
      journal,
      signer: signer.source as string,
      ops: (
        TransactionBuilder.fromXdr(unsigned, Networks.TESTNET) as unknown as {
          operations: { type: string }[];
        }
      ).operations.map((o) => o.type),
    };
  };

  it("only asks it to hold the copies, then to sign the exit, and keeps a record of both", async () => {
    const mine = wallet(),
      replay = await openReplay(exit, signal, undefined, mine);
    await replay.sign(signal);
    const [open, market, sale] = [0, 1, 2].map(sent);
    expect(open).toEqual({
      journal: store,
      signer: mine.source,
      ops: ["changeTrust", "changeTrust"],
    });
    expect(market.signer).not.toBe(mine.source);
    expect(market.journal).not.toBe(store);
    expect(sale).toEqual({
      journal: store,
      signer: mine.source,
      ops: ["pathPaymentStrictSend"],
    });
    const asked = vi.mocked(ledger.readJson).mock.calls.map(([url]) => url);
    expect(asked, "Friendbot fills the issuer, not the wallet").toEqual([
      expect.stringContaining(market.signer),
    ]);
    // One lock for each signature of the wallet, so another tab cannot sign in between.
    expect(runtime.exclusive).toHaveBeenCalledTimes(2);
  });

  it("says so when the wallet has no XLM on Testnet, and signs nothing", async () => {
    const mine = wallet();
    vi.mocked(testnet.getAccount).mockRejectedValue(new Error("Account not found: " + mine.source));
    await expect(openReplay(exit, signal, undefined, mine)).rejects.toMatchObject({
      code: "funds",
    });
    vi.mocked(testnet.getAccount).mockRejectedValue(new Error("offline"));
    await expect(openReplay(exit, signal, undefined, mine)).rejects.toMatchObject({
      code: "network",
    });
    expect(submit).not.toHaveBeenCalled();
  });

  it("looks up a lost result instead of sending the exit twice", async () => {
    const replay = await openReplay(exit, signal, undefined, wallet());
    submit.mockImplementationOnce(async (journal, record, _signer, _signal, stage) => {
      journal.setItem(submission.JOURNAL, JSON.stringify(record));
      stage("confirming", record.hash);
      throw new SettlementError("network");
    });
    await expect(replay.sign(signal)).rejects.toMatchObject({ code: "network" });
    const before = submit.mock.calls.length;
    check.mockResolvedValueOnce(undefined);
    await expect(replay.sign(signal), "the ledger does not know yet").rejects.toMatchObject({
      code: "network",
    });
    check.mockResolvedValueOnce({ hash: "found" });
    expect(await replay.sign(signal)).toEqual({ hash: "found" });
    expect(submit).toHaveBeenCalledTimes(before);
  });
});
