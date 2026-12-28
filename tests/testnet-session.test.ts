import { Account, Keypair, Networks } from "@stellar/stellar-sdk/base";
import { afterEach, expect, it, vi } from "vitest";
import { currentAccount, testWallet } from "@/lib/settlement/session";
import { runtime } from "@/lib/settlement/service";
import { JOURNAL } from "@/lib/settlement/submission";
import { testnet } from "@/lib/stellar/network";
import { savedRuns } from "@/lib/settlement/runJournal";
import { build, sampleDesk } from "@/lib/sim/desk";
import { rehearse } from "@/lib/sim/execute";
import { requireCushion } from "@/lib/settlement/exits";
import { capacity } from "@/lib/settlement/preview";
import { units } from "@/lib/payments/amount";

const nodes = build(
  {
    asset: "XLM",
    amount: 1,
    legs: [{ id: "s", kind: "supply", from: [{ id: "wallet", share: 100 }] }],
  },
  sampleDesk,
);

const demo = {
  id: "x",
  on: "demo",
  title: "Example",
  sign: "v1",
  nodes,
  receipts: rehearse(nodes, sampleDesk),
};

function storage() {
  const values = new Map<string, string>();
  const store = {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, s: string) => {
      values.set(key, s);
    },
    removeItem: (key: string) => {
      values.delete(key);
    },
  };
  vi.stubGlobal("window", Object.assign(new EventTarget(), { localStorage: store }));
  return { store, values };
}

afterEach(async () => {
  await testWallet.disconnect();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it("coalesces funding, keeps the signer private and invalidates previously prepared signatures on disconnect", async () => {
  const { values } = storage();
  vi.spyOn(runtime, "exclusive").mockImplementation((run) => run());
  vi.spyOn(runtime, "issuer").mockResolvedValue(Keypair.random().publicKey());
  vi.spyOn(testnet, "getNetwork").mockResolvedValue({
    passphrase: Networks.TESTNET,
    protocolVersion: "30",
    friendbotUrl: "",
  });
  vi.spyOn(testnet, "getAccount").mockImplementation(async (id) => new Account(id, "1"));
  const fund = vi
    .fn()
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValueOnce(Response.json({}));
  vi.stubGlobal("fetch", fund);
  await expect(testWallet.connect()).rejects.toMatchObject({ code: "silent" });
  expect(await testWallet.restore()).toBeUndefined();
  const [a, b] = await Promise.all([testWallet.connect(), testWallet.connect()]);
  expect(a).toEqual(b);
  expect(await testWallet.connect()).toEqual(a);
  expect(await currentAccount()).toEqual(a);
  expect(fund).toHaveBeenCalledTimes(2);
  const signer = await runtime.connect();
  expect(signer.source).toBe(a.address);
  expect(values.size).toBe(0);
  await testWallet.disconnect();
  expect(testWallet.address()).toBeUndefined();
  await expect(async () => signer.check()).rejects.toMatchObject({ code: "silent" });
  values.set(JOURNAL, "invalid");
  await expect(testWallet.connect()).rejects.toMatchObject({ code: "silent" });
  expect(fund).toHaveBeenCalledTimes(2);
});

it("keeps the journal stable, capped, validated and usable on quota failure", () => {
  expect(savedRuns.list()).toEqual([]);
  const { store, values } = storage(),
    changed = vi.fn(),
    close = savedRuns.subscribe(changed);
  for (let i = 0; i < 15; i++) savedRuns.save({ ...demo, id: "run" + i });
  expect(changed).toHaveBeenCalledTimes(15);
  expect(savedRuns.list()).toHaveLength(12);
  expect(savedRuns.list()[0].id).toBe("run14");
  expect(savedRuns.list()).toBe(savedRuns.list());
  savedRuns.remove("run14", "demo");
  expect(savedRuns.list()).toHaveLength(11);
  const key = Array.from(values.keys())[0];
  values.set(
    key,
    JSON.stringify([{ ...demo, v: 1, at: 1, receipts: [{ ...demo.receipts[0], id: "other" }] }]),
  );
  expect(savedRuns.list()).toEqual([]);
  vi.spyOn(store, "setItem").mockImplementation(() => {
    throw new Error("full");
  });
  savedRuns.save(demo);
  expect(savedRuns.list()[0]).toMatchObject(demo);
  close();
});

it("caps loans at max utilisation and rejects a post-withdrawal health below 1.05", () => {
  expect(capacity(units("1000"), units("948.5"), 9500000)).toBe(units("1.5"));
  expect(capacity(units("1000"), units("951"), 9500000)).toBe(0n);
  expect(() => requireCushion(1.04999)).toThrow(expect.objectContaining({ code: "changed" }));
  requireCushion(1.05);
  requireCushion(null);
});
