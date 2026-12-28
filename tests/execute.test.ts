import { describe, expect, it } from "vitest";
import {
  breaking,
  build,
  checkDesk,
  exposure,
  lead,
  moving,
  run,
  sampleDesk,
  tilt,
  type Desk,
  type Leg,
} from "@/lib/sim/desk";
import {
  holdings,
  modelFill,
  orderFor,
  rehearse,
  settle,
  worth,
  type Receipt,
} from "@/lib/sim/execute";
import type { Token } from "@/lib/trade/tokens";

const leg = (
  id: string,
  kind: Leg["kind"],
  from: [string, number][],
  to?: Token,
  times?: number,
): Leg => ({
  id,
  kind,
  from: from.map(([id, share]) => ({ id, share })),
  ...(to && { to }),
  ...(times && { times }),
});

const desk = (patch: Partial<Desk>): Desk => ({
  amount: 5000,
  asset: "USDC",
  legs: [],
  shock: 0,
  days: 30,
  fee: 0,
  ...patch,
});

const basket = [
  leg("btc", "buy", [["wallet", 25]], "BTC"),
  leg("eth", "buy", [["wallet", 15]], "ETH"),
  leg("lend", "supply", [["wallet", 40]]),
  leg("loan", "borrow", [["lend", 40]]),
  leg("hedge", "buy", [["loan", 100]]),
  leg("aqua", "dca", [["wallet", 10]], "AQUA", 10),
  leg("cash", "keep", [["wallet", 10]]),
];

describe("Strategies over many tokens", () => {
  it("moves tokens together, or one apart from the rest", () => {
    const d = desk({ legs: basket }),
      nodes = build(d, sampleDesk),
      part = (d: Desk, id: string) => run(d, nodes, sampleDesk).parts.find((p) => p.id === id)!.pnl;
    expect(moving(nodes)).toEqual(["BTC", "ETH", "XLM", "AQUA"]);
    expect(part({ ...d, shock: -20 }, "btc")).toBeCloseTo(-250);
    expect(part({ ...d, shock: -20, moves: { BTC: 10 } }, "btc")).toBeCloseTo(125);
    expect(part({ ...d, shock: -20, moves: { BTC: 10 } }, "eth")).toBeCloseTo(-150);
    const usdy = desk({ legs: [leg("a", "buy", [["wallet", 100]], "USDY")], shock: -50 }),
      held = build(usdy, sampleDesk);
    // On their own, treasury tokens take the shock. Next to a market token they stay put.
    expect(run(usdy, held, sampleDesk).pnl).toBeCloseTo(-2500);
    expect(run({ ...usdy, moves: { USDY: -10 } }, held, sampleDesk).pnl).toBeCloseTo(-500);
    const mixed = desk({
      legs: [leg("a", "buy", [["wallet", 50]], "USDY"), leg("b", "buy", [["wallet", 50]], "BTC")],
      shock: -50,
    });
    expect(run(mixed, build(mixed, sampleDesk), sampleDesk).pnl).toBeCloseTo(-1250);
  });
  it("accounts for every dollar at every scenario", () => {
    const d = desk({ legs: basket }),
      nodes = build(d, sampleDesk);
    for (const shock of [-60, 0, 80]) {
      const now = run(d, nodes, sampleDesk, shock);
      expect(now.parts.reduce((s, p) => s + p.start, 0)).toBeCloseTo(5000, 6);
      expect(now.parts.reduce((s, p) => s + p.pnl, 0)).toBeCloseTo(now.pnl, 6);
    }
  });
  it("averages repeated buys along the way", () => {
    const once = desk({ legs: [leg("a", "buy", [["wallet", 100]], "AQUA")] }),
      spread = desk({ legs: [leg("a", "dca", [["wallet", 100]], "AQUA", 12)] });
    const end = (d: Desk, shock: number) => run(d, build(d, sampleDesk), sampleDesk, shock).pnl;
    expect(end(once, -40)).toBeCloseTo(-2000);
    expect(end(spread, -40)).toBeGreaterThan(-2000);
    expect(end(spread, -40)).toBeLessThan(0);
    expect(end(spread, 40)).toBeLessThan(end(once, 40));
    expect(end(spread, 0)).toBeCloseTo(0);
  });
  it("prices a pool by both of its tokens", () => {
    const d = desk({
        asset: "AQUA",
        amount: 1e6,
        legs: [leg("lp", "pool", [["wallet", 100]], "XLM")],
      }),
      nodes = build(d, sampleDesk),
      start = nodes[0].value;
    expect(run({ ...d, shock: 44 }, nodes, sampleDesk).equity).toBeCloseTo(start * 1.44);
    expect(run({ ...d, moves: { AQUA: 44 } }, nodes, sampleDesk).equity).toBeCloseTo(start * 1.2);
  });
  it("measures the lean and keeps the liquidation price on XLM", () => {
    const d = desk({ legs: basket }),
      nodes = build(d, sampleDesk),
      fail = breaking(d, nodes, sampleDesk)!;
    expect(tilt(d, nodes, sampleDesk)).toBeCloseTo(
      exposure(d, nodes, sampleDesk, "BTC") * 49_200 +
        exposure(d, nodes, sampleDesk, "ETH") * 1570 +
        exposure(d, nodes, sampleDesk, "AQUA") * 0.00019 +
        exposure(d, nodes, sampleDesk) * 0.115,
      0,
    );
    expect(run({ ...d, moves: { XLM: fail.shock } }, nodes, sampleDesk).health).toBeCloseTo(1, 6);
    expect(
      lead(build(desk({ legs: [leg("a", "buy", [["wallet", 50]], "BTC")] }), sampleDesk)),
    ).toBe("BTC");
  });
  it("refuses what Stellar cannot do", () => {
    const bad: [Leg[], Token, RegExp][] = [
      [[leg("a", "supply", [["wallet", 50]])], "BTC", /cannot supply BTC/],
      [[leg("a", "buy", [["wallet", 50]])], "BTC", /needs "to"/],
      [[leg("a", "buy", [["wallet", 50]], "USDC")], "USDC", /into itself/],
      [[leg("a", "pool", [["wallet", 50]], "BLND")], "USDC", /no deep USDC\/BLND pool/],
      [
        [leg("s", "supply", [["wallet", 50]]), leg("a", "borrow", [["s", 50]], "BTC")],
        "USDC",
        /only borrow XLM/,
      ],
      [
        [leg("a", "dca", [["wallet", 50]], "BTC", 4), leg("b", "keep", [["a", 50]])],
        "USDC",
        /cannot take from a dca/,
      ],
    ];
    for (const [legs, asset, why] of bad) expect(() => checkDesk({ asset, legs })).toThrow(why);
  });
});

describe("Running a strategy", () => {
  const nodes = build(desk({ legs: basket }), sampleDesk);
  it("keeps the wallet whole at model prices", () => {
    const done = rehearse(nodes, sampleDesk),
      held = holdings(nodes, done);
    expect(done).toHaveLength(7);
    expect(worth(held, sampleDesk)).toBeCloseTo(5000, 2);
    expect(held.every((h) => h.amount > 0)).toBe(true);
    expect(rehearse(nodes, sampleDesk, 2).map((r) => r.id)).toEqual(["btc", "eth"]);
  });
  it("sizes each later step from what really arrived", () => {
    const plan = build(
        desk({
          legs: [
            leg("a", "buy", [["wallet", 100]], "XLM"),
            leg("b", "supply", [["a", 50]]),
            leg("c", "borrow", [["b", 40]]),
          ],
        }),
        sampleDesk,
      ),
      done: Receipt[] = [];
    for (const node of plan.slice(1)) {
      const order = orderFor(node, plan, done);
      done.push(
        settle(
          node,
          plan,
          done,
          sampleDesk,
          order && { received: 40_000, via: ["AQUA"], live: true },
        ),
      );
    }
    expect(done[0].fill).toMatchObject({ spent: 5000, received: 40_000, live: true });
    expect(done[1].out).toBe(20_000);
    expect(done[2].out).toBeCloseTo(20_000 * 0.115 * 0.4, 5);
  });
  it("places only the first of repeated buys and leaves the rest in the wallet", () => {
    const plan = build(desk({ legs: [leg("a", "dca", [["wallet", 60]], "BTC", 12)] }), sampleDesk),
      order = orderFor(plan[1], plan, [])!;
    expect(order).toEqual({ from: "USDC", to: "BTC", amount: 250 });
    expect(
      holdings(plan, [settle(plan[1], plan, [], sampleDesk, modelFill(order, sampleDesk))]).find(
        (h) => h.coin === "USDC",
      )!.amount,
    ).toBe(4750);
  });
  it("swaps half for a pool funded by one token, and nothing when both arrive", () => {
    const one = build(desk({ legs: [leg("p", "pool", [["wallet", 40]], "AQUA")] }), sampleDesk);
    expect(orderFor(one[1], one, [])).toEqual({ from: "USDC", to: "AQUA", amount: 1000 });
    const two = build(
        desk({
          legs: [
            leg("x", "buy", [["wallet", 50]], "XLM"),
            leg("p", "pool", [
              ["x", 100],
              ["wallet", 50],
            ]),
          ],
        }),
        sampleDesk,
      ),
      done = rehearse(two, sampleDesk, 1);
    expect(orderFor(two[2], two, done)).toBeUndefined();
    expect(holdings(two, rehearse(two, sampleDesk)).map((h) => h.place)).toEqual(["pool", "pool"]);
  });
  it("will not run a step before the one that feeds it", () => {
    expect(() => settle(nodes[4], nodes, [], sampleDesk)).toThrow(/before this one/);
  });
});

it("values only pledged XLM at the oracle, but marks equity and the break at market", () => {
  const d = desk({
    asset: "XLM",
    amount: 100,
    days: 0,
    legs: [
      leg("s", "supply", [["wallet", 50]]),
      leg("idle", "supply", [["wallet", 50]]),
      leg("b", "borrow", [["s", 50]]),
    ],
  });
  const terms = { ...sampleDesk, price: 0.2, oracle: 0.42 },
    nodes = build(d, terms);
  expect(nodes[3].amount).toBeCloseTo(10.5);
  expect(rehearse(nodes, terms)[2].out).toBe(10.5);
  expect(run(d, nodes, terms)).toMatchObject({ equity: 20, health: expect.closeTo(1.425) });
  const point = breaking(d, nodes, terms)!;
  expect(point.price).toBeCloseTo(0.2 / 1.425);
  expect(run(d, nodes, terms, point.shock).health).toBeCloseTo(1);
});
