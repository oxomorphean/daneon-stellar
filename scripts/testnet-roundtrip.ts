import assert from "node:assert/strict";
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from "node:fs";
import { testWallet } from "../src/lib/settlement/session";
import { createPositions } from "../src/lib/settlement/exits";
import { snapshot } from "../src/lib/settlement/ledger";
import { createRuns } from "../src/lib/settlement/runs";
import { RUNS_KEY, savedSchema } from "../src/lib/settlement/runJournal";
import { runtime } from "../src/lib/settlement/service";
import { pending } from "../src/lib/settlement/submission";
import { build, checkDesk, type Leg } from "../src/lib/sim/desk";
import { ensureTestnet } from "../src/lib/stellar/network";

const file = "scripts/.testnet-roundtrip.json",
  issuer = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";

const read = (): Record<string, string> =>
  existsSync(file) ? JSON.parse(readFileSync(file, "utf8")) : {};

function write(data: Record<string, string>) {
  writeFileSync(file + ".new", JSON.stringify(data), { flag: "wx", flush: true, mode: 0o600 });
  renameSync(file + ".new", file);
}

const store = {
  getItem: (key: string) => read()[key] ?? null,
  setItem: (key: string, value: string) => write({ ...read(), [key]: value }),
  removeItem: (key: string) => {
    const data = read();
    delete data[key];
    write(data);
  },
};

async function main() {
  assert(
    process.argv.includes("--confirm-testnet") &&
      process.env.DANEON_TESTNET_WRITES !== "off" &&
      process.env.DANEON_SETTLEMENT !== "rehearsal",
  );
  const signal = AbortSignal.timeout(300000);
  await ensureTestnet();
  // Only replace the browser storage and public config endpoint in this CLI process.
  runtime.store = () => store;
  runtime.issuer = async () => issuer;
  const io = runtime;
  const runs = createRuns(io),
    exits = createPositions(io);
  async function recover(hash: string) {
    const fresh = createRuns(io);
    for (let i = 0; i < 15; i++) {
      const found = await fresh.check(hash, signal);
      if (found) return found;
      await new Promise((done) => setTimeout(done, 1500));
    }
    throw new Error("Unresolved");
  }
  const old = pending(store);
  if (old) {
    console.log("Check only", old.hash, await recover(old.hash));
    return;
  }
  const { address: source } = await testWallet.connect();
  assert.equal((await testWallet.connect()).address, source);
  await snapshot(source, issuer);
  console.log("Testnet account", source);
  const terms = await runs.terms(signal);
  console.log("Terms", terms);
  async function execute(id: string, legs: Leg[], interrupt = false) {
    const desk = { asset: "XLM" as const, amount: 50, legs };
    checkDesk(desk);
    const nodes = build(desk, terms),
      run = { id, title: id, sign: JSON.stringify([50, "XLM", legs]) };
    const preview = await runs.preview({ nodes }, signal);
    console.log("Preview", id, preview.groups, preview.setup, preview.problem);
    assert(!preview.problem);
    for (let i = 0; i < 2; i++) {
      const ready = await runs.prepare({ run, nodes, done: [], single: false }, signal);
      const stop = new AbortController(),
        lose = interrupt && !ready.setup;
      const submitted = runs.submit(
        ready,
        AbortSignal.any([signal, stop.signal]),
        (stage, hash) => {
          if (stage === "submitting") console.log(ready.setup ? "Trustline" : id, hash);
          if (lose && stage === "confirming") stop.abort();
        },
      );
      if (lose) {
        await assert.rejects(submitted);
        const hash = pending(store)!.hash;
        const made = await recover(hash);
        assert.equal(made.length, legs.length);
        const archived = savedSchema.array().parse(JSON.parse(store.getItem(RUNS_KEY)!));
        assert.equal(archived[0].id, id);
        assert.deepEqual(archived[0].receipts, made);
        console.log("Recovered", hash, made);
        return;
      }
      const made = await submitted;
      if (!ready.setup) {
        assert.equal(made.length, legs.length);
        console.log("Confirmed", made);
        return;
      }
    }
    throw new Error("Unexpected setup");
  }
  async function positions() {
    const { rows } = await exits.read(signal);
    console.log("Positions", rows);
    return rows;
  }
  async function exit(kind: "repay" | "withdraw" | "leave") {
    const review = await exits.prepare(
      kind === "leave"
        ? { kind, share: 100 }
        : { kind, coin: kind === "repay" ? "USDC" : "XLM", amount: "all" },
      signal,
    );
    console.log("Review", kind, review.changes, review.health);
    const receipt = await exits.submit(review, signal, (stage, hash) => {
      if (stage === "submitting") console.log(kind, hash);
    });
    console.log("Confirmed", receipt);
    assert(receipt.changes.length);
  }
  const from = [{ id: "wallet", share: 100 }];
  if (process.argv.includes("--immediate")) {
    // Open the line and cover interest before borrowing. No intervening actions before repay.
    await execute("interest", [{ kind: "buy", id: "cash", from: [{ id: "wallet", share: 4 }] }]);
    for (const cycle of [1, 2]) {
      await execute("loan" + cycle, [
        { kind: "supply", id: "s", from },
        { kind: "borrow", id: "b", from: [{ id: "s", share: 20 }] },
      ]);
      const review = await exits.prepare(
        { kind: "repay", coin: "USDC", amount: cycle === 1 ? "1.05" : "1.8375" },
        signal,
      );
      console.log("Repay fee cap", review.feeXlm);
      const receipt = await exits.submit(review, signal, (stage, hash) => {
        if (stage === "submitting") console.log("repay", cycle, hash);
      });
      console.log("Repaid", receipt);
      assert(receipt.changes.some((c) => c.place === "debt" && c.amount < 0));
    }
    await exit("repay");
    await exit("withdraw");
    assert.deepEqual(await positions(), []);
  } else {
    await execute(
      "loan",
      [
        { kind: "supply", id: "s", from },
        { kind: "borrow", id: "b", from: [{ id: "s", share: 20 }] },
      ],
      true,
    );
    assert((await positions()).some((p) => p.kind === "debt"));
    await execute("interest", [{ kind: "buy", id: "cash", from: [{ id: "wallet", share: 4 }] }]);
    await exit("repay");
    assert(!(await positions()).some((p) => p.kind === "debt"));
    await exit("withdraw");
    assert.deepEqual(await positions(), []);
    await execute("pool", [{ kind: "pool", id: "lp", from }]);
    assert((await positions()).some((p) => p.kind === "pool"));
    await exit("leave");
    assert.deepEqual(await positions(), []);
  }
  assert(!pending(store));
  await testWallet.disconnect();
  assert.equal(await testWallet.restore(), undefined);
  unlinkSync(file);
}

main().catch((e) => {
  console.error(
    e.code,
    e.message?.slice(0, 250),
    e.stack
      ?.split("\n")
      .filter((s: string) => s.includes(" at "))
      .slice(0, 6),
  );
  process.exitCode = 1;
});
