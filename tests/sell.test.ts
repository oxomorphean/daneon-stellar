import { afterEach, describe, expect, it, vi } from "vitest";
import { checkBlock, checkWords, type BlockOf } from "@/lib/canvas/blocks";
import { askFor, leaning, pieces, template } from "@/lib/exit/asked";
import {
  between,
  biggest,
  bringsOther,
  hearLimit,
  hearSale,
  sameSale,
  named,
  outs,
  parts,
  passes,
  split,
  tokensFor,
  unitIn,
  waiting,
  type SaleQuotes,
} from "@/lib/exit/sell";
import { breakingPoints, outcome, resolve, sampleTerms, waysOut } from "@/lib/sim/loan";
import { tradeInput } from "@/lib/trade/types";

// Read from Horizon on 27 December 2026: beyond about 2,000 USDY nobody is left to buy.
const usdy: SaleQuotes = {
  at: 1,
  asset: "USDY",
  rate: 1.149568494521191,
  rows: (
    [
      ["500", "574.7398193"],
      ["1000", "1149.4483013"],
      ["2500", "2031.826955"],
      ["5000", "2247.9498533"],
      ["7500", "2268.9955543"],
      ["10000", "2270.1383395"],
    ] as const
  ).map(([size, received]) => ({ size, sold: size, received, via: [] })),
};

describe("Selling a holding", () => {
  it("counts what is missing against the price of a small sale", () => {
    const all = outs(usdy),
      full = all.at(-1)!;
    expect(full.cost).toBeCloseTo(80.25, 2);
    expect(full.lost).toBeCloseTo(11495.68 - 2270.14, 1);
    expect(full.path).toEqual(["USDY", "USDC"]);
    expect(biggest(all, 1)?.size).toBe(1000);
    expect(biggest(all, 0.001)).toBeUndefined();
  });
  it("asks again between the last size that fits and the first that does not", () => {
    const all = outs(usdy),
      crumb = 10 / usdy.rate!,
      sizes = between(all, 1, crumb).map(Number);
    expect(sizes).toHaveLength(5);
    expect(sizes.every((n) => n > 1000 && n < 2500)).toBe(true);
    expect(between(all, 90, crumb)).toEqual([]);
    // Even a twentieth costs too much, so the search starts from the small sale that sets the price.
    expect(between(all, 0.001, crumb).map(Number)).toEqual([8.7, 19.6, 44, 98.9, 222]);
    // The small sale itself does not fit: there is nothing below it to ask.
    expect(between([{ size: 8.7, sold: 8.7, got: 5, cost: 50 }], 1, crumb)).toEqual([]);
  });
  it("finds the same edge however much is held", () => {
    // The buyers of 28 December 2026: 250 USDY lose 1%, 375 lose 5%, and everything beyond about 5,000 finds nobody.
    const book = [
      [88, 1.1569],
      [35, 1.1525],
      [28, 1.1525],
      [118, 1.1497],
      [600, 1.0006],
      [1500, 1],
      [569, 1],
    ];
    const got = (n: number) => {
      let left = n,
        sum = 0;
      for (const [size, price] of book) {
        const part = Math.min(left, size);
        sum += part * price;
        left -= part;
      }
      return sum;
    };
    const rate = 1.1569,
      ask = (sizes: string[]) =>
        outs({
          at: 1,
          asset: "USDY",
          rate,
          rows: sizes.map((size) => ({
            size,
            sold: size,
            received: got(Number(size)).toFixed(7),
            via: [],
          })),
        });
    const edge = (held: number, limit: number) => {
      let all = ask(parts(held));
      for (let i = 0; i < 3; i++) {
        const gap = between(all, limit, 10 / rate);
        if (gap.length) all = [...all, ...ask(gap)];
      }
      return biggest(all, limit)!.size;
    };
    let truth = 1;
    while ((1 - got(truth + 1) / ((truth + 1) * rate)) * 100 <= 5) truth++;
    for (const held of [6200, 10_000, 50_000, 1e9]) {
      const size = edge(held, 5);
      expect(size).toBeLessThanOrEqual(truth + 1);
      expect(size).toBeGreaterThan(truth / 1.1);
    }
  });
  it("turns down a sale of nothing or of more than can be counted", () => {
    expect(hearLimit("Thoát 0 USDY, lỗ tối đa 1%")).toBe("none");
    expect(hearLimit("sell 0.0 AQUA")).toBe("none");
    expect(hearLimit("Thoát 999999999999999 USDY")).toBe("most");
    expect(hearLimit("Thoát 1 tỷ USDY")).toBeUndefined();
    expect(hearLimit("Thoát 2 tỷ USDY")).toBe("most");
    for (const words of ["Thoát 10,000 USDY, lỗ 0%", "bán hết SHX của tôi", "mua 0 XLM"])
      expect(hearLimit(words)).toBeUndefined();
  });
  it("hears when a request brings its own money", () => {
    expect(bringsOther("what is the safest way to earn on 2000 USDC?", ["XLM"])).toBe(true);
    expect(bringsOther("tôi có 5k aqua muốn bán", ["USDY", undefined])).toBe(true);
    for (const words of [
      "Nếu chỉ giữ 1,000 USDY?",
      "hạ LTV còn 25%",
      "làm an toàn hơn",
      "so với USTRY",
    ])
      expect(bringsOther(words, ["USDY"])).toBe(false);
  });
  it("knows when only the layout of a sale changed", () => {
    const sale = { asset: "USDY", amount: 10000, unit: "token", limit: 1 };
    expect(sameSale({ ...sale }, sale)).toBe(true);
    for (const other of [{ asset: "AQUA" }, { amount: 5000 }, { unit: "USDC" }, { limit: 5 }])
      expect(sameSale(sale, { ...sale, ...other })).toBe(false);
  });
  it("reads a billion in both languages", () => {
    expect(hearSale("Thoát 1 tỷ USDY")?.amount).toBe(1e9);
    expect(hearSale("Exit 1 billion USDY")?.amount).toBe(1e9);
    expect(
      template("Thoát 1 tỷ USDY, lỗ tối đa 1%", { asset: "USDY", amount: 1e9, limit: 1 }),
    ).toBe("Thoát {1 tỷ} {USDY}, lỗ tối đa {1}%");
  });
  it("counts exactly what one sale leaves behind", () => {
    const all = outs(usdy),
      full = all.at(-1)!;
    expect(split(full, biggest(all, 1))).toEqual({ left: "9000", past: "USDC" });
    expect(split(full)).toEqual({ left: "10000", past: "USDC" });
    expect(split(full, full)).toBeUndefined();
    expect(
      split({ size: 3, sold: 3 }, { size: 0.003, sold: 0.003, path: ["BTC", "XLM", "USDC"] }),
    ).toEqual({ left: "2.997", past: "XLM" });
  });
  it("waits as the cheapest seller, for as long as the market really trades", () => {
    expect(waiting(9000, 1.1496, { ask: 1.1533 }, 380)).toMatchObject({ price: 1.1532, days: 28 });
    expect(waiting(9000, 1.1496, { ask: 1.1533 }, 380).got).toBeCloseTo(10378.8, 1);
    // A lone offer far above the market is no guide, and neither is a book without sellers.
    expect(waiting(100, 1, { ask: 3 }, 50)).toEqual({ price: 1, got: 100, days: 2 });
    expect(waiting(100, 1, { ask: null }, 50).price).toBe(1);
    // Never below what a small sale brings right now.
    expect(waiting(100, 1.1533, { ask: 1.15331 }, 50).price).toBe(1.1533);
    expect(waiting(1, 1, { ask: null }, 50).days).toBe(1);
    expect(waiting(1, 1, { ask: null }, 0).days).toBe(Infinity);
    expect(waiting(1, 1, { ask: null }).days).toBeUndefined();
  });
  it("never takes a missing buyer for a cheap sale", () => {
    const none = outs({ ...usdy, rows: [{ size: "5", sold: "5", received: null, via: [] }] });
    expect(none[0].cost).toBeUndefined();
    expect(passes(none[0], 50)).toBe(false);
    expect(outs({ ...usdy, rate: null })[0].got).toBeUndefined();
  });
  it("keeps sizes exact, small ones too", () => {
    expect(parts(200_000)).toEqual(["10000", "20000", "50000", "100000", "150000", "200000"]);
    expect(parts(1e-7)).toEqual(["0.0000001"]);
    expect(tokensFor("10", "USDC", 0.05)).toBe(2_000_000_000n);
    expect(tokensFor("10", "token", 0.05)).toBe(100_000_000n);
  });
  it("tells tokens from money", () => {
    expect(hearSale("Exit 200,000 AQUA, 1% loss at most")).toEqual({
      asset: "AQUA",
      amount: 200_000,
      unit: "token",
      limit: 1,
    });
    expect(hearSale("Thoát 5,000 USDC SHX, lỗ tối đa 2%")).toEqual({
      asset: "SHX",
      amount: 5000,
      unit: "USDC",
      limit: 2,
    });
    expect(hearSale("exit DOGE 500")).toBeUndefined();
    expect(unitIn("I hold 50,000 USTRY", "USTRY", 50_000)).toBe("token");
    expect(unitIn("sell half", "USTRY", 50_000)).toBeUndefined();
    expect(named("compare USTRY, CETES and usdy for 10,000 USDC")).toEqual([
      "USTRY",
      "CETES",
      "USDY",
    ]);
  });
  it("limits what a visitor can ask for", () => {
    const ask = { kind: "exit", asset: "USDY", unit: "token", sizes: ["5", "5.50"] };
    expect(tradeInput.parse(ask)).toMatchObject({ sizes: ["5", "5.5"] });
    for (const patch of [
      { asset: "DOGE" },
      { unit: "BTC" },
      { sizes: [] },
      { sizes: ["5", "5.0"] },
      { sizes: ["0"] },
      { sizes: ["-1"] },
      { sizes: ["1", "2", "3", "4", "5", "6", "7"] },
    ])
      expect(tradeInput.safeParse({ ...ask, ...patch }).success).toBe(false);
  });
});

describe("What the model answers with", () => {
  const exit = checkBlock({
    id: "x",
    type: "exit",
    title: "Exit",
    asset: "AQUA",
    amount: 50_000,
    unit: "USDC",
    limit: 1,
  }) as BlockOf<"exit">;
  it("must sell the token that was named, in the unit that was named", () => {
    expect(() => checkWords(exit, "I hold 50,000 USTRY, get me out", "en")).toThrow("USTRY");
    expect(checkWords(exit, "Exit 50,000 AQUA", "en")).toMatchObject({ unit: "token" });
    expect(checkWords(exit, "Raise the limit", "en", exit)).toEqual(exit);
    expect(
      checkWords({ ...exit, limit: 2 }, "Raise the limit to 2%", "en", {
        ...exit,
        ask: "Exit {50,000} {AQUA}, {1}% loss",
      }),
    ).toMatchObject({ limit: 2, ask: "Exit {50,000} {AQUA}, {1}% loss" });
    // The remainder is planned when asked for, not on the first answer.
    const rush = { ...exit, show: ["routes", "sizes"], because: "cần gấp" } as typeof exit,
      laid = (block: typeof exit, words: string, before?: typeof exit) =>
        checkWords(block, words, "vi", before) as typeof exit;
    // Nothing the person said asks for it, so the plain layout stays.
    expect(laid(rush, "Thoát 50,000 AQUA")).toMatchObject({ show: ["sizes"] });
    expect(laid({ ...rush, because: "50,000 AQUA" }, "Thoát 50,000 AQUA").because).toBeUndefined();
    expect(laid(rush, "Cần gấp, thoát 50,000 AQUA")).toMatchObject({
      show: ["routes", "sizes"],
      because: "Cần gấp",
    });
    expect(
      laid({ ...rush, show: ["sizes", "routes"] }, "Cần gấp, thoát 50,000 AQUA"),
    ).toMatchObject({ show: ["routes", "sizes"] });
    // A model that forgets to quote is helped by the words themselves.
    expect(laid({ ...rush, because: undefined }, "Thoát 50,000 AQUA, không vội")).toMatchObject({
      show: ["schedule", "sizes"],
      because: "không vội",
    });
    // One that lays it out plainly against them is corrected.
    expect(laid(exit, "Thoát 50,000 AQUA ở đâu tốt nhất?")).toMatchObject({
      show: ["routes", "sizes"],
      because: "ở đâu",
    });
    // Accents the person left out do not hide the words.
    expect(laid({ ...rush, because: "gấp" }, "ban 50,000 AQUA, gap lam")).toMatchObject({
      show: ["routes", "sizes"],
      because: "gap",
    });
    expect(laid(rush, "Giảm còn một phần mười", rush)).toMatchObject({
      show: ["routes", "sizes"],
      because: "cần gấp",
    });
  });
  it("must label blocks in the language on screen", () => {
    const rates = checkBlock({ id: "r", type: "rates", title: "Lãi suất Blend" });
    expect(() => checkWords(rates, "show rates", "en")).toThrow("English");
    expect(checkWords(rates, "xem lãi suất", "vi")).toEqual(rates);
  });
});

describe("Ways out of a loan", () => {
  afterEach(() => vi.restoreAllMocks());
  const terms = { ...sampleTerms, price: 0.1156 },
    held = 20_000,
    debt = 1300,
    counted = terms.collateral * terms.liability;
  const health = (xlm: number, owed: number) => (xlm * terms.price * counted) / owed;
  it("starts from the debt that was stated", () => {
    const loan = resolve(
        { xlm: held, ltv: 40, debt, use: "keep", loops: 1, days: 30, shock: 0, lossPct: 10 },
        terms,
      ),
      now = outcome({ ...loan, days: 0 }, terms);
    expect(now.debt).toBeCloseTo(debt, 6);
    expect(now.health).toBeCloseTo(health(held, debt), 6);
    expect(breakingPoints({ ...loan, days: 0 }, terms).liquidation?.price).toBeCloseTo(
      debt / (held * counted),
      6,
    );
  });
  it("reaches the health factor each way promises", () => {
    const [repay, sell, close] = waysOut(held, debt, terms.price, terms);
    expect([repay.kind, sell.kind, close.kind]).toEqual(["repay", "sell", "close"]);
    expect(health(held, debt - repay.usdc)).toBeCloseTo(1.5, 6);
    expect(health(sell.left, debt - sell.xlm * terms.price)).toBeCloseTo(1.5, 6);
    expect(close.left).toBeCloseTo(held - debt / terms.price, 6);
    expect(close.rounds).toBeGreaterThan(1);
  });
  it("offers nothing that does not exist", () => {
    expect(waysOut(held, 0, terms.price, terms)).toEqual([]);
    expect(waysOut(held, held * terms.price * 1.1, terms.price, terms).map((w) => w.kind)).toEqual([
      "repay",
    ]);
    // At liquidation nothing can be withdrawn first.
    expect(
      waysOut(held, held * terms.price * counted, terms.price, terms)
        .filter((w) => w.kind !== "repay")
        .every((w) => w.rounds === null),
    ).toBe(true);
  });
});

describe("The sentence behind an exit", () => {
  const terms = { asset: "USDY" as const, amount: 10_000, limit: 1 },
    plain = (n: number) => n.toLocaleString("en-US"),
    read = (words: string, now = {}, because?: string) =>
      pieces({ ...terms, ...now, ask: template(words, terms), because }, plain);
  it("keeps the words as typed and ties them to the screen", () => {
    expect(read("Thoát 10k USDY gấp, lỗ tối đa 1%", {}, "gấp")).toEqual([
      { text: "Thoát " },
      { text: "10k USDY", part: "amount" },
      { text: " " },
      { text: "gấp", part: "lead" },
      { text: ", " },
      { text: "lỗ tối đa 1%", part: "limit" },
    ]);
    expect(read("Exit 10,000 USDY, 1% loss at most").map((p) => p.part)).toEqual([
      undefined,
      "amount",
      undefined,
      "limit",
    ]);
    expect(
      read("Exit 10,000 USDY, 1% loss at most")
        .map((p) => p.text)
        .join(""),
    ).toBe("Exit 10,000 USDY, 1% loss at most");
  });
  it("follows a figure that is moved, and a token that is changed", () => {
    expect(
      read("Exit 10,000 USDY, 1% loss at most", { amount: 2500, limit: 3 })
        .map((p) => p.text)
        .join(""),
    ).toBe("Exit 2,500 USDY, 3% loss at most");
    expect(
      read("Thoát 10,000 USDY", { asset: "AQUA" })
        .map((p) => p.text)
        .join(""),
    ).toBe("Thoát 10,000 AQUA");
  });
  it("strikes out a wish that was taken back", () => {
    expect(read("Bán gấp 10,000 USDY", { show: ["schedule", "sizes"] }, "không vội")[0]).toEqual({
      text: "Bán ",
    });
    expect(read("Bán gấp 10,000 USDY", { show: ["schedule", "sizes"] }, "không vội")[1]).toEqual({
      text: "gấp",
      part: "past",
    });
    expect(read("Bán gấp 10,000 USDY", { show: ["routes"] }, "gấp")[1]).toEqual({
      text: "gấp",
      part: "lead",
    });
  });
  it("hands over to a new sentence only when it names its own sale", () => {
    const first = askFor("Exit 10,000 USDY", terms)!;
    expect(askFor("What if I held only 1,000?", { ...terms, amount: 1000 }, first)).toBe(first);
    expect(askFor("Exit 5,000 AQUA", { asset: "AQUA", amount: 5000, limit: 1 }, first)).toBe(
      "Exit {5,000} {AQUA}",
    );
    expect(askFor("Get me out", terms)).toBeUndefined();
    expect(template("x ".repeat(90) + "10,000 USDY", terms)).toBeUndefined();
  });
  it.each([
    ["Bán gấp trong hôm nay", "routes"],
    ["I must be out today", "routes"],
    ["Không vội", "schedule"],
    ["I am not in a hurry", "schedule"],
    ["What about the rest?", "schedule"],
    ["Phân vân, nên bán hay giữ?", "options"],
    ["Not sure, sell or hold?", "options"],
    ["Exit 10,000 USDY", undefined],
    ["Bán 10,000 USDY ở đâu tốt nhất?", "routes"],
    ["Where do I get the best price for 10,000 USDY?", "routes"],
    ["toi muon ban 3 eth gap hom nay", "routes"],
    ["khong voi, ban dan 10,000 USDY", "schedule"],
    ["nen ban hay giu 5 ETH", "options"],
    ["Bridge the gap in USDY", undefined],
  ])("%s", (words, lead) => expect(leaning(words)?.show[0]).toBe(lead));
});
