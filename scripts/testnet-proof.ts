import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from "node:fs";
import { Keypair } from "@stellar/stellar-sdk/base";
import { CIRCLE, readJson, snapshot } from "../src/lib/settlement/ledger";
import { createOffers } from "../src/lib/settlement/offers";
import { createSettlement, type Runtime } from "../src/lib/settlement/service";
import { JOURNAL, pending } from "../src/lib/settlement/submission";
import { SettlementError, type PrepareRequest } from "../src/lib/settlement/testnet";
import { ensureTestnet, FRIEND_BOT } from "../src/lib/stellar/network";
import { disposableSigner } from "../src/lib/stellar/sign";

const file = ".artifacts/proof-pending.json";

const store = {
  getItem: (name: string) =>
    name === JOURNAL && existsSync(file) ? readFileSync(file, "utf8") : null,
  setItem: (_: string, value: string) =>
    writeFileSync(file, value, { mode: 0o600, flag: "wx", flush: true }),
  removeItem: () => unlinkSync(file),
};

async function main() {
  if (!process.argv.includes("--confirm-testnet") || process.env.DANEON_TESTNET_WRITES === "off")
    throw new SettlementError("unavailable");
  mkdirSync(".artifacts", { recursive: true });
  const signal = AbortSignal.timeout(180000);
  await ensureTestnet();
  const key = Keypair.random(),
    source = key.publicKey();
  const issuer = process.env.DANEON_TESTNET_USDC_ISSUER ?? CIRCLE;
  const io: Runtime = {
    store: () => store,
    connect: async () => disposableSigner(key),
    issuer: async () => issuer,
    exclusive: (run) => run(),
  };
  const service = createSettlement(io);
  const old = pending(store);
  if (old) {
    console.log("Existing hash", old.hash, await service.check(old.hash, signal));
    return;
  }
  await readJson(FRIEND_BOT + "/?addr=" + source, signal);
  await snapshot(source, issuer);
  console.log("Testnet", await service.connect(signal));
  async function execute(request: PrepareRequest) {
    const prepared = await service.prepare(request, signal);
    console.log("Review", prepared);
    const receipt = await service.submit(prepared, signal, (stage, hash) =>
      console.log(stage, hash ?? ""),
    );
    console.log("Confirmed", receipt);
    return receipt;
  }
  if (process.argv.includes("--blend")) {
    await execute({
      plan: {
        capital: "100",
        asset: "XLM",
        steps: [
          { kind: "lend", parent: 0, size: "100%", target: "Blend", rate: "", term: "" },
          { kind: "borrow", parent: 1, size: "1%", target: "Blend", rate: "", term: "" },
        ],
        widgets: [],
      },
      group: { id: 1, kind: "blend", steps: [1, 2] },
      completed: [],
      recipients: {},
    });
    return;
  }
  if (process.argv.includes("--groups")) {
    const plan: PrepareRequest["plan"] = {
      capital: "100",
      asset: "XLM",
      steps: [
        { kind: "swap", parent: 0, size: "100%", target: "USDC", rate: "", term: "" },
        { kind: "swap", parent: 1, size: "100%", target: "XLM", rate: "", term: "" },
        { kind: "lend", parent: 2, size: "100%", target: "Blend", rate: "", term: "" },
        { kind: "borrow", parent: 3, size: "1%", target: "Blend", rate: "", term: "" },
        { kind: "pay", parent: 4, size: "30%", target: "An", rate: "", term: "" },
      ],
      widgets: [],
    };
    const recipients = await service.createRecipients([5], signal);
    const completed: PrepareRequest["completed"] = [];
    for (const group of [
      { id: 1, kind: "payments" as const, steps: [1, 2] },
      { id: 2, kind: "blend" as const, steps: [3, 4] },
      { id: 3, kind: "payments" as const, steps: [5] },
    ])
      completed.push(await execute({ plan, group, recipients, completed }));
    return;
  }
  if (process.argv.includes("--seeded")) {
    if (!process.env.DANEON_TESTNET_USDC_ISSUER) throw new SettlementError("unavailable");
    const trade = async (
      asset: string,
      target: string,
      capital: string,
      kind: "swap" | "pool" = "swap",
    ) =>
      execute({
        plan: {
          capital,
          asset,
          steps: [{ kind, parent: 0, size: "100%", target, rate: "", term: "" }],
          widgets: [],
        },
        group: { id: 1, kind: "payments", steps: [1] },
        completed: [],
        recipients: {},
      });
    await trade("XLM", "USDC", "1000");
    await trade("USDC", "XLM", "100");
    await trade("XLM", "USDC", "20", "pool");
    const offers = createOffers(20, io, async () => source);
    const stage = (name: string, hash?: string) => console.log(name, hash ?? "");
    console.log(
      "Place",
      await offers.place(
        { asset: "XLM", pay: "USDC", side: "sell", amount: "1", price: 3 },
        signal,
        stage,
      ),
    );
    await offers.refresh(signal);
    const [order] = offers.list();
    if (!order || order.price !== 3 || order.amount !== "1") throw new SettlementError("changed");
    console.log("Cancel", await offers.cancel(order.id, signal, stage));
    await offers.refresh(signal);
    if (offers.list().length) throw new SettlementError("changed");
    return;
  }
  const single = await execute({
    plan: {
      capital: "1",
      asset: "XLM",
      steps: [{ kind: "swap", parent: 0, size: "100%", target: "USDC", rate: "", term: "" }],
      widgets: [],
    },
    group: { id: 1, kind: "payments", steps: [1] },
    minimums: [{ stepId: 1, asset: "USDC", amount: "0.1" }],
    completed: [],
    recipients: {},
  });
  const recipients = await service.createRecipients([2], signal);
  await execute({
    plan: {
      capital: single.received!,
      asset: "USDC",
      steps: [
        { kind: "swap", parent: 0, size: "100%", target: "XLM", rate: "", term: "" },
        { kind: "pay", parent: 1, size: "30%", target: "An", rate: "", term: "" },
      ],
      widgets: [],
    },
    group: { id: 1, kind: "payments", steps: [1, 2] },
    completed: [],
    recipients,
  });
}

main().catch((error) => {
  console.error(
    "Testnet proof stopped",
    error instanceof SettlementError ? error.code : error.name,
  );
  process.exitCode = 1;
});
