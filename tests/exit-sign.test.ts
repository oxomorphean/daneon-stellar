import { Keypair, Operation } from "@stellar/stellar-sdk/base";
import { describe, expect, it } from "vitest";
import { exitOf, floorOf, ladder, ratio, type Level } from "@/lib/exit/mirror";
import { biggest, outs, type SaleQuotes } from "@/lib/exit/sell";
import { lossOf, survey } from "@/lib/exit/survey";
import { units } from "@/lib/payments/amount";
import { cut, scenes } from "@/components/canvas/scenes";
import { copies, exitOps, marketOps, openingOps } from "@/lib/settlement/replay";
import { listed } from "@/lib/trade/tokens";

// USDY on Mainnet, 27 December 2026.
const rate = 1.149568494521191,
  all = outs({
    at: 1,
    asset: "USDY",
    rate,
    rows: [
      ["1000", "1149.4483013"],
      ["1500", "1724.0572319"],
      ["2500", "2016.4"],
      ["5000", "2231.1"],
      ["10000", "2253.0354315"],
    ].map(([size, received]) => ({ size, sold: size, received, via: [] })),
  } as SaleQuotes);

/** What an exchange pays for a sale, filling its best price first. */
function sale(levels: Level[], amount: string) {
  let left = units(amount),
    got = 0n;
  for (const level of levels) {
    const take = left < level.sold ? left : level.sold;
    got += (take * level.got) / level.sold;
    left -= take;
  }
  return got;
}

const issuer = Keypair.random().publicKey(),
  holder = Keypair.random().publicKey(),
  read = (ops: ReturnType<typeof exitOps>) => ops.map((op) => Operation.fromXdrObject(op));

describe("A market copied to Testnet", () => {
  it("pays exactly what Mainnet quoted at every quoted size", () => {
    const levels = ladder(all);
    for (const out of all) expect(sale(levels, String(out.sold))).toBe(units(out.got!.toFixed(7)));
  });
  it("starts with its best price, even when a larger quote beat a smaller one", () => {
    const odd = ladder([
      { size: 1, sold: 1, got: 1 },
      { size: 2, sold: 2, got: 2.2 },
      { size: 3, sold: 3, got: 2.5 },
      { size: 4, sold: 4 },
      { size: 5, sold: 5, got: 2.4 },
    ]);
    expect(odd).toEqual([
      { sold: 20_000_000n, got: 22_000_000n },
      { sold: 10_000_000n, got: 3_000_000n },
    ]);
    expect(ladder([])).toEqual([]);
  });
  it("writes prices the ledger can hold, off by less than one part in a billion", () => {
    expect(ratio(11_532_000n, 10_000_000n)).toEqual({ n: 2883, d: 2500 });
    for (const { sold, got } of ladder(all)) {
      const { n, d } = ratio(sold, got);
      expect(Math.max(n, d)).toBeLessThan(2 ** 31);
      expect(Math.abs(n / d / (Number(sold) / Number(got)) - 1)).toBeLessThan(1e-9);
    }
    expect(() => ratio(1n, 10n ** 15n)).toThrow();
  });
  it("hands over the holding and one offer for each price step", () => {
    const assets = copies("USDY", issuer),
      levels = ladder(all),
      [paid, ...offers] = read(marketOps(holder, assets, { held: "10000.0000000", levels }));
    expect(paid).toMatchObject({ type: "payment", destination: holder, amount: "10000.0000000" });
    expect(offers).toHaveLength(levels.length);
    expect(() => marketOps(holder, assets, { held: "1", levels: [] })).toThrow();
    expect(read(openingOps(issuer, assets)).map((op) => op.type)).toEqual([
      "createAccount",
      "changeTrust",
      "changeTrust",
    ]);
  });
});

describe("The exit someone signs", () => {
  const plan = exitOf({
      asset: "USDY",
      full: all.at(-1)!,
      all,
      first: biggest(all, 1),
      rate,
      limit: 1,
      wait: { amount: "8500", price: 1.1532 },
    }),
    assets = copies("USDY", issuer);
  it("puts both orders in one transaction and the loss limit in the first", () => {
    const [sell, wait, ...more] = read(exitOps(holder, assets, plan));
    expect(more).toEqual([]);
    expect(sell).toMatchObject({
      type: "pathPaymentStrictSend",
      sendAmount: "1500.0000000",
      destination: holder,
      destMin: floorOf(1500, rate, 1),
    });
    expect(wait).toMatchObject({
      type: "manageSellOffer",
      amount: "8500.0000000",
      price: "1.1532",
    });
    expect(Number(plan.sell!.floor)).toBeCloseTo(1500 * rate * 0.99, 6);
  });
  it("leaves nothing for a buyer of everything at that limit", () => {
    expect(sale(plan.levels, "10000") < units(floorOf(10_000, rate, 1))).toBe(true);
    expect(sale(plan.levels, "1500") >= units(plan.sell!.floor)).toBe(true);
  });
  it("is a single order when one is enough, and never an empty one", () => {
    expect(read(exitOps(holder, assets, { sell: plan.sell })).map((op) => op.type)).toEqual([
      "pathPaymentStrictSend",
    ]);
    expect(read(exitOps(holder, assets, { wait: plan.wait })).map((op) => op.type)).toEqual([
      "manageSellOffer",
    ]);
    expect(() => exitOps(holder, assets, {})).toThrow();
  });
});

describe("The opening animation", () => {
  it("holds every listed token once, and never loses less on a larger sale", () => {
    expect(survey.rows.map((r) => r.token).sort()).toEqual([...listed].sort());
    for (const { token } of survey.rows)
      for (const [i, size] of survey.sizes.entries())
        if (i)
          expect(lossOf(token, size) + 0.01).toBeGreaterThanOrEqual(
            lossOf(token, survey.sizes[i - 1]),
          );
  });
  it("finds every cue in its sentence and builds every step of the strategy, in both languages", () => {
    for (const say of [(vi: string) => vi, (_: string, en: string) => en])
      for (const {
        ask,
        cues,
        blocks: [block],
      } of scenes(say)) {
        const parts = cut(ask, cues);
        expect(parts.map((p) => p.text).join("")).toBe(ask);
        expect(parts.flatMap((p) => p.cue ?? [])).toEqual(cues.map((_, i) => i));
        if (block.type === "strategy")
          expect(cues.flatMap((c) => c.makes).sort()).toEqual(
            ["wallet", ...block.legs.map((l) => l.id)].sort(),
          );
      }
  });
});
