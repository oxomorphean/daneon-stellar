import { describe, expect, it } from "vitest";
import {
  breaking,
  build,
  checkDesk,
  deskEnv,
  exposure,
  layout,
  reshare,
  run,
  safer,
  sampleDesk,
  type Desk,
  type Leg,
} from "@/lib/sim/desk";
import { outcome, sampleTerms, startLoan } from "@/lib/sim/loan";
import { checkBlock, checkView, type BlockOf } from "@/lib/canvas/blocks";

const leg = (id: string, kind: Leg["kind"], ...from: [string, number][]): Leg => ({
  id,
  kind,
  from: from.map(([id, share]) => ({ id, share })),
});

const desk = (patch: Partial<Desk>): Desk => ({
  amount: 10_000,
  asset: "XLM",
  legs: [],
  shock: 0,
  days: 30,
  fee: 0,
  ...patch,
});

const at = (d: Desk) => {
  const nodes = build(d, sampleDesk);
  return { nodes, now: run(d, nodes, sampleDesk) };
};

const pool = [
  leg("lend", "supply", ["wallet", 80]),
  leg("loan", "borrow", ["lend", 45]),
  leg("pair", "pool", ["loan", 50], ["wallet", 20]),
  leg("cash", "keep", ["loan", 50]),
];

describe("The strategy graph", () => {
  it("agrees with the single loan model", () => {
    const d = desk({
        legs: [leg("lend", "supply", ["wallet", 100]), leg("loan", "borrow", ["lend", 40])],
        shock: -30,
      }),
      { now } = at(d),
      loan = outcome({ ...startLoan, loops: 1 }, sampleTerms);
    expect(now.pnl).toBeCloseTo(loan.pnl, 8);
    expect(now.health).toBeCloseTo(loan.health!, 8);
  });
  it("starts and ends with every dollar accounted for", () => {
    for (const legs of [pool, []])
      for (const shock of [-60, 0, 70]) {
        const { now } = at(desk({ legs, shock }));
        expect(now.parts.reduce((sum, p) => sum + p.start, 0)).toBeCloseTo(now.start, 8);
        expect(now.parts.reduce((sum, p) => sum + p.pnl, 0)).toBeCloseTo(now.pnl, 8);
      }
  });
  it("finds the exact price where health is one, below for a long and above for a short", () => {
    const short = [
      leg("lend", "supply", ["wallet", 80]),
      leg("loan", "borrow", ["lend", 50]),
      leg("sold", "buy", ["loan", 100]),
    ];
    for (const [d, sign] of [
      [desk({ legs: pool }), -1],
      [desk({ asset: "USDC", amount: 1000, legs: short }), 1],
    ] as const) {
      const { nodes } = at(d),
        fail = breaking(d, nodes, sampleDesk)!;
      expect(Math.sign(fail.shock)).toBe(sign);
      expect(run(d, nodes, sampleDesk, fail.shock).health).toBeCloseTo(1, 8);
      expect(run(d, nodes, sampleDesk, fail.shock + sign).liquidated).toBe(true);
    }
    expect(breaking(desk({}), build(desk({}), sampleDesk), sampleDesk)).toBeNull();
  });
  it("measures how much XLM the position behaves like", () => {
    const neutral = [
      leg("lend", "supply", ["wallet", 60]),
      leg("loan", "borrow", ["lend", 50]),
      leg("pair", "pool", ["loan", 100], ["wallet", 30]),
      leg("cash", "keep", ["wallet", 10]),
    ];
    const d = desk({ asset: "USDC", amount: 2000, legs: neutral, days: 1 });
    expect(Math.abs(exposure(d, build(d, sampleDesk), sampleDesk))).toBeLessThan(2);
    expect(exposure(desk({}), build(desk({}), sampleDesk), sampleDesk)).toBeCloseTo(10_000, 3);
  });
  it("refuses graphs that cannot happen", () => {
    const bad: [Leg[], RegExp][] = [
      [[leg("a", "borrow", ["wallet", 50])], /must borrow from a supply/],
      [[leg("a", "supply", ["b", 50])], /not an earlier leg/],
      [[leg("a", "supply", ["wallet", 80]), leg("b", "keep", ["wallet", 30])], /within 100/],
      [[leg("a", "supply", ["wallet", 80]), leg("b", "buy", ["a", 30])], /borrow leg first/],
      [[leg("a", "keep", ["wallet", 80]), leg("b", "buy", ["a", 30])], /cannot take from a keep/],
      [[leg("wallet", "keep", ["wallet", 80])], /reserved/],
      [
        [
          leg("a", "supply", ["wallet", 50]),
          leg("l", "borrow", ["a", 40]),
          leg("k", "keep", ["l", 50], ["wallet", 20]),
        ],
        /mixes/,
      ],
    ];
    for (const [legs, why] of bad) expect(() => checkDesk({ asset: "XLM", legs })).toThrow(why);
  });
  it("keeps shares within the whole and suggests a loan that survives", () => {
    const next = reshare(pool, "pair", "loan", 80);
    expect(next.find((l) => l.id === "cash")!.from[0].share).toBe(20);
    expect(reshare(pool, "loan", "lend", 30).find((l) => l.id === "loan")!.from[0].share).toBe(30);
    const d = desk({ legs: pool, shock: -45 }),
      legs = safer(d, sampleDesk)!;
    expect(at(d).now.liquidated).toBe(true);
    expect(at({ ...d, legs }).now.health).toBeGreaterThanOrEqual(1.15);
    expect(safer({ ...d, shock: 0 }, sampleDesk)).toBeUndefined();
  });
  it("gives a wire that skips a column its own lane", () => {
    const { wires, at: spots } = layout(build(desk({ legs: pool }), sampleDesk)),
      long = wires.find((w) => w.id === "wallet-pair")!;
    expect(long.points).toHaveLength(4);
    for (const p of long.points.slice(1, -1))
      for (const spot of spots.values())
        expect(p.x === spot.x && Math.abs(p.y - spot.y) < 20).toBe(false);
  });
  it("catches a long that was built as a short", () => {
    const legs = [
      leg("lend", "supply", ["wallet", 100]),
      leg("loan", "borrow", ["lend", 50]),
      leg("buy", "buy", ["loan", 100]),
    ];
    const view = (asset: string, view: string) => () =>
      checkView(
        checkBlock({
          id: "s",
          type: "strategy",
          title: "S",
          amount: 3000,
          asset,
          legs,
          view,
        }) as BlockOf<"strategy">,
      );
    expect(view("USDC", "up")).toThrow(/behave like -0\.5/);
    expect(view("USDC", "down")).not.toThrow();
    expect(view("XLM", "up")).not.toThrow();
    expect(view("XLM", "flat")).toThrow();
  });
  it("runs metrics the model writes and rejects unknown names", () => {
    const block = { id: "s", type: "strategy", title: "S", amount: 1000, asset: "XLM", legs: pool };
    expect(() =>
      checkBlock({
        ...block,
        metrics: [{ label: "Cost", expr: "net_interest/days*365", unit: "USDC" }],
      }),
    ).not.toThrow();
    expect(() => checkBlock({ ...block, metrics: [{ label: "Cost", expr: "apy*2" }] })).toThrow(
      "unknown name",
    );
    const d = desk({ legs: pool }),
      { nodes, now } = at(d);
    expect(Object.values(deskEnv(d, nodes, now, sampleDesk)).every(Number.isFinite)).toBe(true);
  });
});
