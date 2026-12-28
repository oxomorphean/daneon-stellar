import {
  Account,
  Address,
  Keypair,
  Networks,
  Operation,
  scValToNative,
  Transaction,
  TransactionBuilder,
  xdr,
} from "@stellar/stellar-sdk/base";
import { Api } from "@stellar/stellar-sdk/rpc";
import { beforeEach, expect, it, vi } from "vitest";
import { units } from "@/lib/payments/amount";
import { BLEND, blendCall } from "@/lib/settlement/blend";
import { createOffers, offerTx } from "@/lib/settlement/offers";
import * as ledger from "@/lib/settlement/ledger";
import { build } from "@/lib/settlement/payments";
import { createSettlement } from "@/lib/settlement/service";
import { JOURNAL, pending, review } from "@/lib/settlement/submission";
import { type PrepareRequest } from "@/lib/settlement/testnet";
import { nowSeconds, testnet } from "@/lib/stellar/network";
import { connectVarial, disposableSigner } from "@/lib/stellar/sign";
import { GET } from "@/app/api/testnet/route";

const wallet = vi.hoisted(() => ({
  isConnected: vi.fn(),
  requestAccess: vi.fn(),
  getAddress: vi.fn(),
  getNetwork: vi.fn(),
  signTransaction: vi.fn(),
}));

vi.mock("@stellar/varial-sdk", () => wallet);

const key = Keypair.random(),
  source = key.publicKey(),
  issuer = ledger.CIRCLE,
  assets = ledger.pair(issuer);

const signal = new AbortController().signal;

const job: PrepareRequest = {
  plan: {
    capital: "1",
    asset: "XLM",
    steps: [{ kind: "swap", parent: 0, size: "100%", target: "USDC", rate: "", term: "" }],
    widgets: [],
  },
  group: { id: 1, kind: "payments", steps: [1] },
  minimums: [{ stepId: 1, asset: "USDC", amount: "1.5000001" }],
  completed: [],
  recipients: {},
};

function view(): ledger.View {
  return {
    source,
    assets,
    sequence: 123n,
    reserve: units("0.5"),
    bid: 100n,
    closed: nowSeconds(),
    canOpen: true,
    recipients: new Map(),
    funds: { XLM: units("5"), USDC: 0n, room: 0n, trust: false, authorized: false },
  };
}

const memory = new Map<string, string>();

const store = {
  getItem: (name: string) => memory.get(name) ?? null,
  setItem: (name: string, value: string) => {
    memory.set(name, value);
  },
  removeItem: (name: string) => {
    memory.delete(name);
  },
};

function client() {
  return createSettlement({
    store: () => store,
    connect: connectVarial,
    issuer: async () => issuer,
    exclusive: (run) => run(),
  });
}

const send = vi.fn();

beforeEach(() => {
  memory.clear();
  vi.resetAllMocks();
  wallet.isConnected.mockResolvedValue({ isConnected: true });
  wallet.requestAccess.mockResolvedValue({ address: source });
  wallet.getAddress.mockResolvedValue({ address: source });
  wallet.getNetwork.mockResolvedValue({ networkPassphrase: Networks.TESTNET });
  wallet.signTransaction.mockImplementation(async (x) => ({
    signerAddress: source,
    signedTxXdr: await disposableSigner(key).sign(x),
  }));
  vi.spyOn(ledger, "snapshot").mockImplementation(async () => view());
  vi.spyOn(testnet, "getNetwork").mockResolvedValue({
    passphrase: Networks.TESTNET,
    protocolVersion: "30",
    friendbotUrl: "",
  });
  vi.spyOn(testnet, "getAccount").mockResolvedValue(new Account(source, "123"));
  vi.spyOn(testnet, "sendTransaction").mockImplementation(
    send.mockRejectedValue(new Error("timeout")),
  );
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        _embedded: {
          records: [
            {
              source_asset_type: "native",
              source_amount: "1.0000000",
              destination_asset_type: "credit_alphanum4",
              destination_asset_code: "USDC",
              destination_asset_issuer: issuer,
              destination_amount: "1.6",
              path: [],
            },
          ],
        },
      }),
    ),
  );
});

it("uses the exact reviewed destMin and only opens a missing credit line", async () => {
  const { tx } = await build(job, view(), signal);
  expect(tx.operations.map((o) => o.type)).toEqual(["changeTrust", "pathPaymentStrictSend"]);
  expect(tx.operations[1]).toMatchObject({
    sendAmount: "1.0000000",
    destMin: "1.5000001",
    destination: source,
    destAsset: assets.USDC,
  });
  const existing = view();
  Object.assign(existing.funds, { trust: true, authorized: true, room: units("2") });
  expect((await build(job, existing, signal)).tx.operations).toHaveLength(1);
  for (const amount of ["1.6000001", "0", "1.00000001"])
    await expect(
      build({ ...job, minimums: [{ stepId: 1, amount, asset: "USDC" }] }, view(), signal),
    ).rejects.toMatchObject({ code: "changed" });
});

it("counts fees, reserves, authorization and receiving limits before signing", async () => {
  const low = view();
  low.funds.XLM = units("1.5000199");
  await expect(build(job, low, signal)).rejects.toMatchObject({ code: "funds" });
  for (const authorized of [false, true]) {
    const v = view();
    Object.assign(v.funds, { authorized, trust: true, room: units(authorized ? "1" : "2") });
    await expect(build(job, v, signal)).rejects.toMatchObject({ code: "trustline" });
  }
});

async function ready() {
  const service = client();
  await service.connect(signal);
  const prepared = await service.prepare(job, signal);
  return { service, prepared };
}

it("rejects a different wallet network", async () => {
  wallet.getNetwork.mockResolvedValue({ networkPassphrase: Networks.PUBLIC });
  await expect(client().connect(signal)).rejects.toMatchObject({ code: "network" });
  expect(wallet.signTransaction).not.toHaveBeenCalled();
});

it("refuses a declined signature, then allows a fresh review", async () => {
  const { service, prepared } = await ready();
  wallet.signTransaction.mockResolvedValueOnce({ error: "declined" });
  await expect(service.submit(prepared, signal, vi.fn())).rejects.toMatchObject({
    code: "rejected",
  });
  expect(wallet.signTransaction).toHaveBeenCalledWith(expect.any(String), {
    networkPassphrase: Networks.TESTNET,
    address: source,
  });
  expect(send).not.toHaveBeenCalled();
  expect(await service.prepare(job, signal)).toMatchObject({ minimums: job.minimums });
});

it("refuses a valid signature over a different body, even with the same source", async () => {
  const { service, prepared } = await ready();
  const changed = ledger
    .builder(view())
    .addOperation(Operation.changeTrust({ asset: assets.USDC }))
    .build();
  changed.sign(key);
  wallet.signTransaction.mockResolvedValue({ signerAddress: source, signedTxXdr: changed.toXdr() });
  await expect(service.submit(prepared, signal, vi.fn())).rejects.toMatchObject({
    code: "changed",
  });
  expect(send).not.toHaveBeenCalled();
});

it("does not send on abort in the wallet or when durable storage fails", async () => {
  const { service, prepared } = await ready(),
    stop = new AbortController();
  wallet.signTransaction.mockImplementationOnce(async (x) => {
    stop.abort();
    return { signerAddress: source, signedTxXdr: await disposableSigner(key).sign(x) };
  });
  await expect(service.submit(prepared, stop.signal, vi.fn())).rejects.toMatchObject({
    code: "network",
  });
  vi.spyOn(store, "setItem").mockImplementation(() => {
    throw new Error("quota");
  });
  await expect(
    service.submit(await service.prepare(job, signal), signal, vi.fn()),
  ).rejects.toMatchObject({ code: "network" });
  expect(send).not.toHaveBeenCalled();
});

it("journals before send, blocks replay after reload and only expires with full ledger coverage", async () => {
  const { service, prepared } = await ready(),
    stages: string[] = [];
  let saved = "";
  send.mockImplementation(async () => {
    saved = pending(store)!.hash;
    throw new Error("timeout");
  });
  await expect(
    service.submit(prepared, signal, (stage) => stages.push(stage)),
  ).rejects.toMatchObject({ code: "network" });
  expect(stages).toEqual(["signing", "submitting", "confirming"]);
  expect(saved).toMatch(/^[a-f0-9]{64}$/);
  const unsigned = TransactionBuilder.fromXdr(pending(store)!.unsigned, Networks.TESTNET);
  expect(unsigned).toBeInstanceOf(Transaction);
  expect(unsigned.signatures).toHaveLength(0);
  const reload = client();
  vi.mocked(testnet.getNetwork).mockRejectedValueOnce(new Error("offline"));
  expect(await reload.connect(signal)).toEqual({ address: source, pending: saved });
  await expect(reload.prepare(job, signal)).rejects.toMatchObject({ code: "unavailable" });
  await expect(service.submit(prepared, signal, vi.fn())).rejects.toMatchObject({
    code: "changed",
  });
  const end = prepared.expiresAt / 1000;
  const lookup = vi.spyOn(testnet, "getTransaction");
  const missing = (latest: number, oldest: number) =>
    lookup.mockResolvedValue({
      status: Api.GetTransactionStatus.NOT_FOUND,
      txHash: saved,
      latestLedger: 100,
      oldestLedger: 1,
      latestLedgerCloseTime: latest,
      oldestLedgerCloseTime: oldest,
    });
  missing(end, end - 200);
  await expect(reload.check(saved, signal)).rejects.toMatchObject({ code: "network" });
  expect(await reload.check(saved, signal)).toBeUndefined();
  missing(end + 5, end + 2);
  expect(await reload.check(saved, signal)).toBeUndefined();
  expect(memory.has(JOURNAL)).toBe(true);
  missing(end + 5, end - 200);
  await expect(reload.check(saved, signal)).rejects.toMatchObject({ code: "expired" });
  expect(memory.has(JOURNAL)).toBe(false);
  expect(send).toHaveBeenCalledTimes(1);
});

it("disables real writes for off and rehearsal at runtime", async () => {
  vi.stubEnv("DANEON_TESTNET_WRITES", "off");
  expect((await GET().json()).enabled).toBe(false);
  vi.stubEnv("DANEON_TESTNET_WRITES", "on");
  vi.stubEnv("DANEON_SETTLEMENT", "rehearsal");
  expect((await GET().json()).enabled).toBe(false);
});

it("uses the minimum down to the last stroop and preserves group order", async () => {
  const destination = Keypair.random().publicKey(),
    v = view();
  v.recipients.set(destination, { ...v.funds, authorized: true, trust: true, room: units("2") });
  const request: PrepareRequest = {
    ...job,
    group: { ...job.group, steps: [1, 2, 3, 4] },
    recipients: { 2: destination, 3: destination, 4: destination },
    plan: {
      ...job.plan,
      steps: [
        ...job.plan.steps,
        ...["30%", "equal", "equal"].map((size, i) => ({
          kind: "pay" as const,
          size,
          parent: 1,
          target: ["An", "Binh", "Chi"][i],
          term: "",
          rate: "",
        })),
      ],
    },
  };
  const { tx } = await build(request, v, signal);
  expect(tx.operations.map((op) => (op.type === "payment" ? op.amount : op.type))).toEqual([
    "changeTrust",
    "pathPaymentStrictSend",
    "0.4500000",
    "0.5250000",
    "0.5250001",
  ]);
  await expect(
    build({ ...request, group: { ...job.group, steps: [2, 1, 3, 4] } }, view(), signal),
  ).rejects.toMatchObject({ code: "unavailable" });
  for (const room of [0n, units("1.5")]) {
    const other = view();
    other.recipients.set(destination, { ...other.funds, authorized: !!room, trust: !!room, room });
    await expect(build(request, other, signal)).rejects.toMatchObject({ code: "trustline" });
  }
  await expect(
    build({ ...request, recipients: { 2: "G" + "A".repeat(55) } }, view(), signal),
  ).rejects.toMatchObject({ code: "unavailable" });
});

it("builds one Blend call and sizes the loan from the previous group's minimum", () => {
  const plan: PrepareRequest["plan"] = {
    capital: "100",
    asset: "USDC",
    steps: [
      { kind: "swap", target: "XLM", size: "100%", parent: 0, rate: "7", term: "" },
      { kind: "lend", target: "Blend", size: "50%", parent: 1, rate: "", term: "" },
      { kind: "borrow", target: "Blend", size: "10%", parent: 2, rate: "", term: "" },
    ],
    widgets: [],
  };
  const request: PrepareRequest = {
    plan,
    recipients: {},
    group: { kind: "blend", id: 2, steps: [2, 3] },
    completed: [{ hash: "0".repeat(64), at: 1, ledger: 1, feeXlm: "0.00001" }],
  };
  const { tx, verifyAuth } = blendCall(view(), request, [
    { stepId: 1, asset: "XLM", amount: "6.1234567" },
  ]);
  expect(tx.operations).toHaveLength(1);
  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeInvokeContract")
    throw new Error("missing submit");
  const fn = op.func.invokeContract;
  expect(Address.fromScAddress(fn.contractAddress).toString()).toBe(BLEND.pool);
  expect(fn.functionName.toString()).toBe("submit");
  expect(fn.args.map((arg) => scValToNative(arg))).toEqual([
    source,
    source,
    source,
    [
      { request_type: 2, address: BLEND.XLM, amount: units("3.0617283") },
      { request_type: 4, address: BLEND.XLM, amount: units("0.3061728") },
    ],
  ]);
  expect(() => verifyAuth([])).toThrow("unavailable");
  expect(() =>
    blendCall(
      view(),
      {
        plan: { ...plan, steps: [{ ...plan.steps[1], parent: 0 }] },
        recipients: {},
        completed: [],
        group: { kind: "blend", id: 1, steps: [1] },
      },
      [],
    ),
  ).toThrow("unavailable");
});

it("blocks an invented completed receipt before querying the next group", async () => {
  const service = client();
  await service.connect(signal);
  await expect(
    service.prepare(
      { ...job, completed: [{ hash: "a".repeat(64), ledger: 5, at: 1000, feeXlm: "0.00001" }] },
      signal,
    ),
  ).rejects.toMatchObject({ code: "changed" });
  expect(ledger.snapshot).not.toHaveBeenCalled();
});

it("opens a pool share once and caps the two sides by the unspent half and the minimum", async () => {
  vi.spyOn(testnet, "getLedgerEntries").mockResolvedValue({ entries: [], latestLedger: 10 });
  const request: PrepareRequest = {
    ...job,
    plan: { ...job.plan, capital: "2.0000001", steps: [{ ...job.plan.steps[0], kind: "pool" }] },
  };
  const { tx } = await build(request, view(), signal);
  expect(tx.operations.map((o) => o.type)).toEqual([
    "changeTrust",
    "pathPaymentStrictSend",
    "changeTrust",
    "liquidityPoolDeposit",
  ]);
  expect(tx.operations[3]).toMatchObject({ maxAmountA: "1.0000001", maxAmountB: "1.5000001" });
  const low = view();
  low.funds.XLM = units("3.5");
  await expect(build(request, low, signal)).rejects.toMatchObject({ code: "funds" });
});

it("places and cancels a buy with spend in USDC and exact inverted price", () => {
  const v = view();
  Object.assign(v.funds, { USDC: units("100"), trust: true, authorized: true });
  const buy = {
    asset: "XLM",
    pay: "USDC",
    side: "buy",
    amount: "99.9999999",
    price: 0.16,
  } as const;
  const { operations } = offerTx(v, buy);
  expect(operations[0]).toMatchObject({
    type: "manageSellOffer",
    amount: "99.9999999",
    price: "6.25",
    selling: assets.USDC,
    buying: assets.XLM,
  });
  expect(offerTx(v, buy, "123").operations[0]).toMatchObject({
    amount: "0.0000000",
    offerId: "123",
  });
});

it("preserves the offer array when nothing changed and filters by issuer", async () => {
  const io = {
    store: () => store,
    connect: connectVarial,
    issuer: async () => issuer,
    exclusive: <T>(run: () => Promise<T>) => run(),
  };
  const service = createOffers(20, io, async () => source);
  const row = {
    id: "1",
    selling: { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: issuer },
    buying: { asset_type: "native" },
    amount: "9.0000000",
    price_r: { n: 25, d: 4 },
    seller: source,
    last_modified_time: "2026-11-12T00:00:00Z",
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async () =>
      Response.json({
        _embedded: {
          records: [row, { ...row, id: "2", selling: { ...row.selling, asset_issuer: source } }],
        },
      }),
    ),
  );
  await service.refresh();
  const first = service.list();
  expect(first).toHaveLength(1);
  expect(first[0]).toMatchObject({ id: "1", side: "buy", price: 0.16, amount: "9" });
  await service.refresh();
  expect(service.list()).toBe(first);
  row.amount = "8";
  await service.refresh();
  expect(service.list()).not.toBe(first);
});

it("freezes the reviewed amounts, route, issuer and group, and refuses a copy", async () => {
  const { service, prepared } = await ready();
  expect(prepared.inputs).toEqual([{ asset: "XLM", amount: "1", stepId: 1, via: [] }]);
  expect(prepared.usdcIssuer).toBe(issuer);
  expect(() => prepared.inputs![0].via!.push("XLM")).toThrow();
  expect(() => prepared.group.steps.push(9)).toThrow();
  expect(() => {
    prepared.minimums[0].amount = "1";
  }).toThrow();
  await expect(service.submit({ ...prepared }, signal, vi.fn())).rejects.toMatchObject({
    code: "changed",
  });
  expect(wallet.signTransaction).not.toHaveBeenCalled();
});

it("refuses an old quote before signing and keeps invalid configuration private", async () => {
  const { service, prepared } = await ready();
  vi.spyOn(Date, "now").mockReturnValue(prepared.expiresAt + 1);
  await expect(service.submit(prepared, signal, vi.fn())).rejects.toMatchObject({
    code: "changed",
  });
  expect(wallet.signTransaction).not.toHaveBeenCalled();
  vi.stubEnv("DANEON_TESTNET_WRITES", "on");
  vi.stubEnv("DANEON_TESTNET_USDC_ISSUER", "invalid");
  expect(await GET().json()).toEqual({ enabled: false });
});

it.each([true, false])("clears a matching terminal result only, success=%s", async (success) => {
  const tx = ledger
    .builder(view())
    .addOperation(
      Operation.payment({
        destination: Keypair.random().publicKey(),
        asset: assets.XLM,
        amount: "1",
      }),
    )
    .build();
  const record = review(tx);
  store.setItem(JOURNAL, JSON.stringify(record));
  tx.sign(key);
  const result = xdr.OperationResult.opInner(
    xdr.OperationResultTr.payment(
      success ? xdr.PaymentResult.paymentSuccess() : xdr.PaymentResult.paymentUnderfunded(),
    ),
  );
  const response = {
    status: success ? Api.GetTransactionStatus.SUCCESS : Api.GetTransactionStatus.FAILED,
    txHash: record.hash,
    ledger: 100,
    createdAt: nowSeconds(),
    feeBump: false,
    envelopeXdr: tx.toEnvelope(),
    resultXdr: new xdr.TransactionResult({
      feeCharged: 100n,
      ext: xdr.TransactionResultExt.v0(),
      result: success
        ? xdr.TransactionResultResult.txSuccess([result])
        : xdr.TransactionResultResult.txFailed([result]),
    }),
  } as Api.GetTransactionResponse;
  vi.spyOn(testnet, "getTransaction")
    .mockResolvedValueOnce({ ...response, txHash: "a".repeat(64) })
    .mockResolvedValue(response);
  const service = client();
  await expect(service.check(record.hash, signal)).rejects.toMatchObject({ code: "network" });
  expect(pending(store)).toEqual(record);
  const final = service.check(record.hash, signal);
  if (success)
    await expect(final).resolves.toMatchObject({
      hash: record.hash,
      ledger: 100,
      feeXlm: "0.00001",
    });
  else await expect(final).rejects.toMatchObject({ code: "failed" });
  expect(pending(store)).toBeUndefined();
});

it("honours the chosen Testnet slippage even without a draft minimum", async () => {
  for (const [slippage, destMin] of [
    [0, "1.6000000"],
    [0.1, "1.5984000"],
    [1, "1.5840000"],
  ] as const) {
    const { tx } = await build({ ...job, minimums: undefined, slippage }, view(), signal);
    expect(tx.operations[1]).toMatchObject({ destMin });
  }
  for (const slippage of [-1, 100, NaN])
    await expect(build({ ...job, slippage }, view(), signal)).rejects.toMatchObject({
      code: "changed",
    });
});

it("keeps the cancellation hash recoverable independently of an empty or failed offer refresh", async () => {
  const io = {
    store: () => store,
    connect: connectVarial,
    issuer: async () => issuer,
    exclusive: <T>(run: () => Promise<T>) => run(),
  };
  const offers = createOffers(20, io, async () => source);
  const row = {
    id: "1",
    selling: { asset_type: "credit_alphanum4", asset_code: "USDC", asset_issuer: issuer },
    buying: { asset_type: "native" },
    amount: "9.0000000",
    price_r: { n: 25, d: 4 },
    seller: source,
    last_modified_time: "2026-11-12T00:00:00Z",
  };
  const list = (records: unknown[]) => Response.json({ _embedded: { records } });
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(list([row]))
      .mockResolvedValueOnce(list([]))
      .mockRejectedValue(new Error("offline")),
  );
  await expect(offers.cancel("1", signal)).rejects.toMatchObject({ code: "network" });
  const hash = pending(store)!.hash;
  await offers.refresh();
  expect(offers.list()).toEqual([]);
  await expect(offers.refresh()).rejects.toMatchObject({ code: "network" });
  expect(offers.error()?.code).toBe("network");
  expect((await client().connect(signal)).pending).toBe(hash);
  await expect(offers.cancel("1", signal)).rejects.toMatchObject({ code: "unavailable" });
  expect(send).toHaveBeenCalledTimes(1);
});

it("restores the exact run from unsigned journal data before clearing the confirmed hash", async () => {
  const { build } = await import("@/lib/sim/desk");
  const { createRuns } = await import("@/lib/settlement/runs");
  const nodes = build(
    {
      asset: "XLM",
      amount: 1,
      legs: [{ id: "sell", kind: "buy", from: [{ id: "wallet", share: 100 }] }],
    },
    (await import("@/lib/sim/desk")).sampleDesk,
  );
  const io = {
    store: () => store,
    connect: async () => disposableSigner(key),
    issuer: async () => issuer,
    exclusive: <T>(run: () => Promise<T>) => run(),
  };
  const runs = createRuns(io),
    run = { id: "test", sign: "version", title: "Swap" };
  const ready = await runs.prepare({ nodes, run, done: [], single: false }, signal);
  await expect(runs.submit(ready, signal, vi.fn())).rejects.toMatchObject({ code: "network" });
  const record = pending(store)!;
  expect(record.run).toMatchObject({ ...run, on: source });
  const tx = TransactionBuilder.fromXdr(record.unsigned, Networks.TESTNET) as Transaction;
  tx.sign(key);
  const last = new xdr.SimplePaymentResult({
    destination: key.xdrPublicKey(),
    asset: assets.USDC.toXdrObject(),
    amount: units("1.6"),
  });
  const results = [
    xdr.OperationResultTr.changeTrust(xdr.ChangeTrustResult.changeTrustSuccess()),
    xdr.OperationResultTr.pathPaymentStrictSend(
      xdr.PathPaymentStrictSendResult.pathPaymentStrictSendSuccess(
        new xdr.PathPaymentStrictSendResultSuccess({ offers: [], last }),
      ),
    ),
  ].map((r) => xdr.OperationResult.opInner(r));
  const response = {
    status: Api.GetTransactionStatus.SUCCESS,
    txHash: record.hash,
    ledger: 100,
    createdAt: nowSeconds(),
    feeBump: false,
    envelopeXdr: tx.toEnvelope(),
    resultXdr: new xdr.TransactionResult({
      feeCharged: 200n,
      ext: xdr.TransactionResultExt.v0(),
      result: xdr.TransactionResultResult.txSuccess(results),
    }),
  } as Api.GetTransactionResponse;
  vi.spyOn(testnet, "getTransaction").mockResolvedValue(response);
  const reload = createRuns(io);
  await expect(
    reload.prepare({ nodes, done: [], single: false, run }, signal),
  ).rejects.toMatchObject({ code: "unavailable" });
  const fail = vi.spyOn(store, "setItem").mockImplementationOnce(() => {
    throw new Error("quota");
  });
  await expect(reload.check(record.hash, signal)).rejects.toMatchObject({ code: "network" });
  expect(pending(store)?.hash).toBe(record.hash);
  fail.mockRestore();
  expect(await reload.check(record.hash, signal)).toMatchObject([
    { id: "sell", out: 1.6, hash: record.hash },
  ]);
  expect(pending(store)).toBeUndefined();
  expect(JSON.parse(store.getItem("daneon.stellar.runs.v1")!)).toMatchObject([
    { ...run, receipts: [{ out: 1.6 }] },
  ]);
  expect(send).toHaveBeenCalledTimes(1);
});
