import { describe, expect, it, vi } from "vitest";
import {
  addToBook,
  balance,
  closeRun,
  fillInput,
  reviewDemoRun,
  currentRun,
  DemoError,
  deriveStrategyRunStatus,
  encodeBook,
  INITIAL_USDC,
  matchesDemoPlan,
  MAX_STRATEGY_RUNS,
  newBook,
  pinDemoPlan,
  readBook,
  reconcilesReceipt,
  settleDemoStep,
  type DemoBook,
  type DemoInput,
} from "@/lib/demo/ledger";
import { runDemo, type RunAction } from "@/lib/demo/run";
import { DEMO_KEY, serializeDemoWrite } from "@/lib/demo/storage";
import { bind, quoteBranches } from "@/lib/market/bind";
import { MAX_AGE } from "@/lib/market/types";
import { units } from "@/lib/payments/amount";
import { compile } from "@/lib/strategy/compiler";
import { parseOffline } from "@/lib/strategy/offline";
import { checkPlan, type Plan } from "@/lib/strategy/schema";
import { examplePlan, examples, hour, initial, liveData, plan, step } from "./market-fixtures";

const manual = (plan: Plan = initial): DemoInput => ({
  plan,
  market: false,
  drawing: compile(plan),
});

const live: DemoInput = {
  plan: examplePlan,
  market: true,
  drawing: bind(examplePlan, liveData).drawing,
  live: liveData,
};

const first = (input = manual()) => settleDemoStep(newBook(), input, 1, "step-by-step", hour);

const play = (book: DemoBook, input: DemoInput, action: RunAction = "batch", commit = vi.fn()) =>
  runDemo(book, input, action, {
    signal: new AbortController().signal,
    beforeStep: async () => {},
    commit,
  });

const read = (book: DemoBook) => readBook(encodeBook(book));

describe("Stellar paper wallet", () => {
  it.each(examples)("can fund $label from a fresh demo wallet in both languages", async (item) => {
    vi.spyOn(Date, "now").mockReturnValue(hour);
    for (const text of [item.text, item.vi]) {
      const draft = parseOffline(text);
      const market = draft.steps.some((s) => s.kind === "swap" && !s.rate);
      const data = market ? { ...liveData, quotes: [{ ...liveData.quotes[0], id: 3 }] } : undefined;
      const input = { plan: draft, market, live: data, drawing: bind(draft, data).drawing };
      expect(draft.asset).toBe("USDC");
      expect(units(draft.capital)).toBeLessThanOrEqual(INITIAL_USDC);
      const start = newBook();
      const trial = await play(start, input, "dry-run");
      const one = await play(start, input, "step-by-step");
      const end = read(await play(read(one), input));
      expect(start.runs).toHaveLength(0);
      expect(end.runs[0].steps.map((s) => s.stepId)).toEqual(draft.steps.map((_, i) => i + 1));
      expect(end.inventory).toEqual(trial.inventory);
      if (item.label === "Borrow on Blend") {
        expect(balance(end.inventory, "USDC", "debt")).toBe(units("250"));
        expect(balance(end.inventory, "XLM")).toBe(units("1100.0000001"));
      }
    }
  });

  it("books each of the three default steps exactly once and keeps the reserve liquid", async () => {
    const origin = newBook();
    expect(balance(origin.inventory, "USDC")).toBe(1000n * 10_000_000n);
    const a = await play(origin, manual(), "step-by-step");
    expect(balance(a.inventory, "USDC")).toBe(units("500"));
    expect(balance(a.inventory, "USDC", "supply")).toBe(units("500"));
    expect(balance(origin.inventory, "USDC")).toBe(INITIAL_USDC);
    expect(deriveStrategyRunStatus(a.runs[0])).toBe("in_progress");
    expect(() => settleDemoStep(a, manual(), 1, "batch")).toThrow("different");
    expect(() => settleDemoStep(a, manual(), 3, "batch")).toThrow("different");
    const commit = vi.fn();
    const b = await play(read(a), manual(), "batch", commit);
    expect(commit).toHaveBeenCalledTimes(2);
    expect(b.runs).toHaveLength(1);
    expect(b.runs[0].steps[0]).toEqual(a.runs[0].steps[0]);
    expect(deriveStrategyRunStatus(b.runs[0])).toBe("completed");
    expect(balance(b.inventory, "USDC")).toBe(units("200"));
    expect(balance(b.inventory, "XLM")).toBe(units("1200"));
    expect(read(b)).toEqual(b);
    await expect(play(b, manual())).rejects.toThrow("completed");
    expect((await play(newBook(), manual())).inventory).toEqual(b.inventory);
  });

  it("simulates only pending steps, never calls commit and cannot replace a receipt", async () => {
    const book = first(),
      commit = vi.fn();
    const before = encodeBook(book);
    const trial = await play(book, manual(), "dry-run", commit);
    expect(commit).not.toHaveBeenCalled();
    expect(balance(trial.inventory, "USDC")).toBe(units("200"));
    expect(encodeBook(book)).toEqual(before);
    expect(trial.runs[0].steps[0]).toEqual(book.runs[0].steps[0]);
  });

  it("stops at a missing rate and can repair that step without repeating the payment", async () => {
    const broken = plan(
      step("pay", "Mai", "100"),
      step("swap", "XLM", "50%"),
      step("reserve", "", "rest"),
    );
    const commit = vi.fn();
    await expect(play(newBook(), manual(broken), "batch", commit)).rejects.toMatchObject({
      code: "branch",
      stepId: 2,
    });
    expect(commit).toHaveBeenCalledTimes(1);
    const partial = read(commit.mock.calls[0][0]);
    expect(balance(partial.inventory, "USDC")).toBe(units("900"));
    const fixed = plan(broken.steps[0], { ...broken.steps[1], rate: "2" }, broken.steps[2]);
    const final = read(await play(partial, { ...manual(fixed), revisionOf: partial.runs[0].id }));
    expect(balance(final.inventory, "USDC")).toBe(units("400"));
    expect(balance(final.inventory, "USDC", "payment")).toBe(units("100"));
    expect(balance(final.inventory, "XLM")).toBe(units("1000"));
    expect(final.runs[0].id).toBe(partial.runs[0].id);
    expect(final.runs[0].steps).toHaveLength(3);
  });

  it("cancels between receipts and gives the remaining steps the same run id", async () => {
    const stop = new AbortController(),
      commit = vi.fn();
    await expect(
      runDemo(newBook(), manual(), "batch", {
        beforeStep: async (n) => {
          if (n === 2) stop.abort();
        },
        signal: stop.signal,
        commit,
      }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(commit).toHaveBeenCalledTimes(1);
    const partial = read(commit.mock.calls[0][0]);
    const final = await play(partial, manual());
    expect(final.runs[0].id).toBe(partial.runs[0].id);
    expect(balance(final.inventory, "USDC")).toBe(units("200"));
  });

  it("refuses changed or re-sized completed nodes, including an early remainder", async () => {
    const root = plan(step("reserve", "", "rest"), step("lend", "Blend", "40%"));
    const book = first(manual(root));
    const changed = plan(root.steps[0], step("lend", "Blend", "60%"));
    expect(currentRun(book, changed).conflict).toBeDefined();
    expect(matchesDemoPlan(changed, book.runs[0])).toBe(false);
    await expect(play(book, manual(changed))).rejects.toThrow("different");
    const altered = plan(step("pay", "An", "600"), root.steps[1]);
    expect(matchesDemoPlan(altered, book.runs[0])).toBe(false);
    const different = plan(root.steps[0], step("pay", "An", "40%"));
    expect(matchesDemoPlan(different, book.runs[0])).toBe(false);
    const unrelated = plan(initial.steps[0], step("pay", "An", "50%"));
    expect(matchesDemoPlan(unrelated, first().runs[0])).toBe(false);
    const closed = closeRun(book);
    expect(deriveStrategyRunStatus(closed.runs[0])).toBe("closed");
    expect(read(await play(closed, manual(changed))).runs).toHaveLength(2);
  });

  it("requires the full saved plan after reload even when only a pending amount differs", async () => {
    const customized = plan(
      initial.steps[0],
      { ...initial.steps[1], size: "15%" },
      initial.steps[2],
    );
    const partial = read(first(manual(customized)));
    const revisionOf = partial.runs[0].id;
    expect(currentRun(partial, initial).conflict?.id).toBe(revisionOf);
    await expect(play(partial, manual())).rejects.toThrow("different");
    await expect(play(partial, { ...manual(), revisionOf: "other" })).rejects.toThrow("different");
    const adjusted = await play(partial, { ...manual(), revisionOf });
    expect(balance(read(adjusted).inventory, "USDC")).toBe(units("200"));
    const restored = await play(partial, manual(customized));
    expect(balance(read(restored).inventory, "USDC")).toBe(units("350"));
  });

  it("enforces the full starting budget and never substitutes USDC for another asset", async () => {
    for (const draft of [
      { ...initial, capital: "1000.0000001" },
      { ...initial, asset: "EURC" },
    ]) {
      await expect(play(newBook(), manual(draft))).rejects.toMatchObject({
        code: "funds",
        stepId: 0,
      });
    }
    const book = closeRun(first());
    await expect(play(book, manual())).rejects.toMatchObject({
      shortfall: { asset: "USDC", value: units("500") },
    });
    const second = await play(book, manual({ ...initial, capital: "500" }));
    expect(balance(read(second).inventory, "USDC", "supply")).toBe(units("750"));
    expect(balance(second.inventory, "USDC")).toBe(units("100"));
  });

  it("uses exact Stellar fills, even for nested quotes after reload when the rate was rounded", async () => {
    const draft = plan(step("swap", "XLM", "250"), step("swap", "USDC", "100%", 1));
    const quote = { ...liveData.quotes[0], id: 1 };
    const data = { at: hour, pool: null, quotes: [quote] };
    const book = read(
      first({ plan: draft, market: true, live: data, drawing: bind(draft, data).drawing }),
    );
    const pinned = pinDemoPlan(draft, book.runs[0].steps);
    const replies = await quoteBranches(
      pinned.plan,
      async (request) => {
        expect(request.quotes).toEqual([{ from: "XLM", id: 2, amount: "1100.0000001" }]);
        return {
          pool: null,
          at: hour,
          quotes: [{ ...request.quotes[0], at: hour, hops: 1, received: "249.9999999" }],
        };
      },
      pinned.quotes,
    );
    const drawing = bind(pinned.plan, replies, pinned.quotes).drawing;
    const done = settleDemoStep(
      book,
      { plan: draft, market: true, drawing, live: replies },
      2,
      "batch",
      hour,
    );
    expect(balance(read(done).inventory, "USDC")).toBe(units("999.9999999"));
    expect(balance(done.inventory, "XLM")).toBe(0n);
  });

  it("rejects stale, absent and mismatched feeds, even if a prior step succeeded", () => {
    const book = first(live);
    expect(() => settleDemoStep(book, live, 2, "batch", hour + MAX_AGE + 1)).toThrow("stale");
    expect(() => settleDemoStep(book, { ...live, live: undefined }, 2, "batch", hour)).toThrow(
      "missing",
    );
    const wrong = { ...liveData, quotes: [{ ...liveData.quotes[0], amount: "249" }] };
    expect(() => settleDemoStep(book, { ...live, live: wrong }, 2, "batch", hour)).toThrow(
      "missing",
    );
    expect(() => first({ ...live, live: { ...liveData, pool: null } })).toThrow("missing");
    expect(balance(read(book).inventory, "USDC")).toBe(units("400"));
    expect(balance(settleDemoStep(book, live, 2, "batch", hour + MAX_AGE).inventory, "XLM")).toBe(
      units("1100.0000001"),
    );
  });

  it("tracks principal, debt and both LP legs separately and never credits projected interest", async () => {
    const draft = plan(
      step("lend", "Blend", "50%", 0, "5", "365"),
      step("borrow", "Blend", "40%", 1, "8", "90"),
      step("pay", "An", "50%", 2),
      step("pool", "XLM", "200.0000001", 0, "2"),
      step("dca", "XLM", "0.000001", 0, "1.5", "3"),
      step("reserve", "", "rest"),
    );
    const { inventory } = read(await play(newBook(), manual(draft)));
    expect(balance(inventory, "USDC", "debt")).toBe(units("200"));
    expect(balance(inventory, "USDC", "supply")).toBe(units("500"));
    expect(balance(inventory, "USDC", "lp")).toBe(units("100.0000001"));
    expect(balance(inventory, "XLM", "lp")).toBe(units("200"));
    expect(balance(inventory, "XLM")).toBe(14n);
    expect(balance(inventory, "USDC")).toBe(units("399.9999989"));
  });

  it("only spends XLM earned by an earlier run and accounts for each last atom", async () => {
    const swap = plan(step("swap", "XLM", "100%", 0, "2.0000001"));
    const book = await play(newBook(), manual(swap));
    const xlm = {
      ...plan(
        step("pay", "An", "equal"),
        step("pay", "Bình", "equal"),
        step("pay", "Lan", "equal"),
      ),
      asset: "XLM",
      capital: "2000.0001",
    };
    const finished = read(await play(book, manual(xlm)));
    expect(balance(finished.inventory, "XLM")).toBe(0n);
    expect(balance(finished.inventory, "XLM", "payment")).toBe(units("2000.0001"));
    expect(finished.runs[1].steps.map((r) => r.input)).toEqual([
      "666.6667",
      "666.6667",
      "666.6667",
    ]);
    expect(balance(finished.inventory, "USDC")).toBe(0n);
  });

  it("checks a no-op remaining reserve, guarded lending and new debt on a stopped pool", async () => {
    const all = plan(step("lend", "Blend", "100%"), step("reserve", "", "rest"));
    const finished = read(await play(newBook(), manual(all)));
    expect(finished.runs[0].steps[1]).toMatchObject({ input: "0", output: "0", changes: [] });
    const debt = plan(step("lend", "Blend", "50%"), step("borrow", "Blend", "20%", 1));
    const halted = { ...liveData, quotes: [], pool: { ...liveData.pool!, status: 3 } };
    const input = { plan: debt, market: true, live: halted, drawing: bind(debt, halted).drawing };
    const supplied = first(input);
    expect(() => settleDemoStep(supplied, input, 2, "batch", hour)).toThrow("pool");
    expect(balance(supplied.inventory, "USDC", "debt")).toBe(0n);
  });

  it("supports a funded DCA feed without assuming a live quote for the whole amount", () => {
    const draft = plan(step("dca", "XLM", "750", 0, "", "3"));
    const data = { ...liveData, pool: null, quotes: [{ ...liveData.quotes[0], id: 1 }] };
    const input = { plan: draft, market: true, live: data, drawing: bind(draft, data).drawing };
    const book = read(first(input));
    expect(balance(book.inventory, "XLM")).toBe(units("3300"));
    expect(balance(book.inventory, "USDC")).toBe(units("250"));
    expect(book.runs[0].steps[0].feed).toMatchObject({ name: "Stellar", rate: "4.4" });
  });

  it("does not invent money for an invalid split, nor skip an unpriced trade", () => {
    const over = plan(step("pay", "Mai", "700"), step("lend", "Blend", "50%"));
    expect(() => first(manual(over))).toThrow("branch");
    const missing = plan(step("swap", "XLM", "100%"));
    expect(() => first(manual(missing))).toThrow("branch");
    expect(() => first({ ...manual(), drawing: compile(over) })).toThrow(DemoError);
  });

  it("can switch to batch after any step of a split funded by a swap", async () => {
    const input = manual(
      plan(
        step("lend", "Blend", "12.3456789%"),
        step("swap", "XLM", "31.8181818%", 0, "3.1234567"),
        step("pay", "An", "33.3333333%", 2),
        step("reserve", "", "rest", 2),
        step("reserve", "", "rest"),
      ),
    );
    const preview = await play(newBook(), input, "dry-run");
    let book = newBook();
    for (let i = 0; i < input.plan.steps.length; i++) {
      const resumed = read(await play(read(book), input));
      expect(resumed.inventory).toEqual(preview.inventory);
      expect(resumed.runs[0].steps.slice(0, i)).toEqual(book.runs[0]?.steps ?? []);
      book = await play(book, input, "step-by-step");
    }
    expect(read(book).inventory).toEqual(preview.inventory);
    expect(balance(book.inventory, "USDC")).toBe(units("558.361393"));
  });

  it("refuses an extra run without dropping old receipts or refilling the wallet", async () => {
    const input = manual({ ...plan(step("pay", "An", "100%")), capital: "1" });
    let book = newBook();
    for (let i = 0; i < MAX_STRATEGY_RUNS; i++) book = closeRun(await play(book, input));
    const full = read(book),
      commit = vi.fn();
    await expect(play(full, input, "batch", commit)).rejects.toThrow("limit");
    expect(commit).not.toHaveBeenCalled();
    expect(full).toEqual(book);
    expect(balance(full.inventory, "USDC")).toBe(INITIAL_USDC - units(String(MAX_STRATEGY_RUNS)));
  });

  it("lets a holding be added without touching what already ran", () => {
    const ran = first(),
      once = addToBook(ran, "USDY", units("8500")),
      twice = addToBook(once, "USDY", units("1500.5"));
    expect(balance(twice.inventory, "USDY")).toBe(units("10000.5"));
    expect(balance(twice.inventory, "USDC")).toBe(balance(ran.inventory, "USDC"));
    expect(twice.runs).toEqual(ran.runs);
    expect(readBook(encodeBook(twice))).toEqual(twice);
    expect(balance(reviewDemoRun(twice, ran.runs[0].id)!.frames[0].before, "USDY")).toBe(
      units("10000.5"),
    );
    // The next step must carry the holding along.
    const next = settleDemoStep(
      closeRun(twice),
      fillInput(
        checkPlan({
          capital: "1000",
          asset: "USDY",
          steps: [{ parent: 0, kind: "swap", size: "100%", target: "USDC", rate: "", term: "" }],
          widgets: [],
        }),
        { from: "USDY", to: "USDC", amount: "1000", received: "1149", at: hour },
      ),
      1,
      "batch",
      hour,
    );
    expect(balance(readBook(encodeBook(next)).inventory, "USDY")).toBe(units("9000.5"));
    expect(() => addToBook(ran, "USDC", 1n)).toThrow("funds");
    expect(() => addToBook(ran, "USDY", 0n)).toThrow("funds");
  });

  it("rejects malformed journals and forged or duplicated receipts", () => {
    expect(readBook(null)).toEqual(newBook());
    const a = first(),
      b = JSON.parse(encodeBook(a)),
      r = b.runs[0],
      s = r.steps[0];
    const invalid = [
      "",
      "invalid",
      JSON.stringify({ ...b, added: { DOGE: "5" } }),
      JSON.stringify({ ...b, added: { USDC: "5" } }),
      JSON.stringify({ ...b, added: { USDY: "-5" } }),
      JSON.stringify({ ...b, version: 2 }),
      JSON.stringify({ ...b, wallet: 1e9 }),
      JSON.stringify({ ...b, runs: [r, r] }),
      JSON.stringify({ ...b, runs: [{ ...r, steps: [s, s] }] }),
    ];
    for (const modified of [
      { ...s, input: "0" },
      { ...s, output: "600" },
      { ...s, stepId: 2 },
      { ...s, changes: [] },
      { ...s, changes: [s.changes[1], s.changes[0]] },
      { ...s, changes: [{ ...s.changes[0], amount: "-1" }, s.changes[1]] },
    ])
      invalid.push(JSON.stringify({ ...b, runs: [{ ...r, steps: [modified] }] }));
    for (const raw of invalid) expect(() => readBook(raw)).toThrow("corrupt");
    expect(reconcilesReceipt(newBook().inventory, a.inventory, [])).toBe(false);
  });
});

describe("Stellar-only combined wallet and run snapshot", () => {
  it("refuses absent locks, stale writers, simultaneous writers and failed writes", async () => {
    const store = new Map<string, string>();
    const next = first();
    const setItem = vi.fn((k: string, v: string) => store.set(k, v));
    const write = () => serializeDemoWrite(null, async (commit) => commit(next));
    vi.stubGlobal("window", {
      localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem },
      dispatchEvent: vi.fn(),
    });
    vi.stubGlobal("navigator", {});
    await expect(write()).rejects.toThrow("lock");
    vi.stubGlobal("navigator", { locks: { request: vi.fn((name, opts, fn) => fn(null)) } });
    await expect(write()).rejects.toThrow("busy");
    vi.stubGlobal("navigator", { locks: { request: vi.fn((name, opts, fn) => fn({})) } });
    setItem.mockImplementationOnce(() => {
      throw new Error("quota");
    });
    await expect(write()).rejects.toThrow("storage");
    expect(store.size).toBe(0);
    await write();
    await expect(write()).rejects.toThrow("changed");
    expect(Array.from(store.keys())).toEqual([DEMO_KEY]);
    expect(readBook(store.get(DEMO_KEY)!)).toEqual(next);
  });
});
