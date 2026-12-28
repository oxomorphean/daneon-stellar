import { beforeEach, describe, expect, it, vi } from "vitest";
import { rehearsal, rehearse } from "@/lib/settlement/rehearsal";
import {
  afterFailure,
  keeps,
  testnetSettlement,
  type PrepareRequest,
} from "@/lib/settlement/testnet";
import { extension } from "@/lib/wallet/extension";

const wallet = vi.hoisted(() => ({
  isConnected: vi.fn(),
  isAllowed: vi.fn(),
  requestAccess: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  disconnect: vi.fn(),
}));

vi.mock("@stellar/varial-sdk", () => wallet);

const address = "G" + "A".repeat(55),
  test = "Test SDF Network ; September 2015";

beforeEach(() => {
  vi.resetAllMocks();
  wallet.isConnected.mockResolvedValue({ isConnected: true });
  wallet.isAllowed.mockResolvedValue({ isAllowed: true });
  wallet.requestAccess.mockResolvedValue({ address });
  wallet.getAddress.mockResolvedValue({ address });
  wallet.getNetwork.mockResolvedValue({ networkPassphrase: test });
});

describe("Connecting a wallet", () => {
  it("names the network the wallet is on", async () => {
    for (const [networkPassphrase, network] of [
      [test, "testnet"],
      ["Public Global Stellar Network ; September 2015", "mainnet"],
      ["toString", "other"],
    ]) {
      wallet.getNetwork.mockResolvedValue({ networkPassphrase });
      expect(await extension.connect()).toEqual({ address, network });
    }
  });
  it("tells a missing wallet from a declined one", async () => {
    wallet.requestAccess.mockResolvedValue({
      address: "",
      error: { code: -4, message: "declined" },
    });
    await expect(extension.connect()).rejects.toMatchObject({ code: "rejected" });
    wallet.isConnected.mockResolvedValue({ isConnected: false });
    await expect(extension.connect()).rejects.toMatchObject({ code: "missing" });
  });
  it("restores without ever opening a prompt", async () => {
    expect(await extension.restore()).toEqual({ address, network: "testnet" });
    wallet.isAllowed.mockResolvedValue({ isAllowed: false });
    expect(await extension.restore()).toBeUndefined();
    wallet.isAllowed.mockRejectedValue(new Error("gone"));
    expect(await extension.restore()).toBeUndefined();
    expect(wallet.requestAccess).not.toHaveBeenCalled();
  });
});

describe("The signing contract", () => {
  it("refuses less than the person was shown", () => {
    const least = [{ stepId: 1, amount: "99.5", asset: "XLM" }];
    expect(keeps(least, [{ stepId: 1, amount: "99.5", asset: "XLM" }])).toBe(true);
    for (const offered of [
      [],
      [{ stepId: 1, amount: "99.4999999", asset: "XLM" }],
      [{ stepId: 1, amount: "100", asset: "AQUA" }],
      [{ stepId: 2, amount: "100", asset: "XLM" }],
    ])
      expect(keeps(least, offered)).toBe(false);
  });
  it("separates real Testnet settlement from rehearsal", () => {
    expect(testnetSettlement.rehearsal).toBeUndefined();
    expect(testnetSettlement.submit).toBeTypeOf("function");
    expect(rehearsal.rehearsal).toBe(true);
  });
  it("rehearses a lost result as a pending order that blocks the next one", async () => {
    vi.useFakeTimers();
    try {
      const signal = new AbortController().signal,
        run = async <T>(work: Promise<T>) => {
          const settled = work.then(
            (value) => ({ value }),
            (error) => ({ error }),
          );
          await vi.runAllTimersAsync();
          return settled as Promise<{ value?: T; error?: unknown }>;
        };
      rehearse.choose("lost");
      const prepared = (
        await run(
          rehearsal.prepare(
            { group: { id: 1, kind: "payments", steps: [1] } } as PrepareRequest,
            signal,
          ),
        )
      ).value!;
      let hash: string | undefined;
      const { error } = await run(
        rehearsal.submit(prepared, signal, (_, value) => {
          hash = value;
        }),
      );
      expect(hash).toMatch(/^REHEARSAL-/);
      expect(afterFailure(error, hash)).toEqual({ status: "unknown", hash });
      expect((await run(rehearsal.connect(signal))).value).toMatchObject({ pending: hash });
      expect((await run(rehearsal.check(hash!, signal))).value).toBeUndefined();
      expect((await run(rehearsal.check(hash!, signal))).value).toMatchObject({ hash });
      expect((await run(rehearsal.connect(signal))).value).not.toHaveProperty("pending");
    } finally {
      rehearse.choose("done");
      vi.useRealTimers();
    }
  });
});
