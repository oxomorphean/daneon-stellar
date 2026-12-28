import { TOKENS, type Token } from "../trade/tokens";

/** A strategy as a graph of steps on Stellar: Blend deposits and loans, swaps, repeated buys, native pools and cash.
 * It is a scenario, not a payment, so plain numbers are precise enough here. */
export type Coin = "XLM" | "USDC";
export const legKinds = ["supply", "borrow", "buy", "dca", "pool", "keep"] as const;
export type LegKind = (typeof legKinds)[number];
/** `share` is a percent of what the source gives. For a loan it is a percent of the collateral value. */
export type Source = { id: string; share: number };
/** `to` is the token a swap, repeated buy or pool ends in. `times` counts the repeated buys. */
export type Leg = { id: string; kind: LegKind; from: Source[]; to?: Token; times?: number };
export type Moves = Partial<Record<Token, number>>;

/** `shock` moves every token that is not a stable or treasury one. `moves` sets single tokens apart from it. */
export type Desk = {
  amount: number;
  asset: Token;
  legs: Leg[];
  shock: number;
  moves?: Moves;
  days: number;
  /** Pool fees, percent a year. */
  fee: number;
};

type Pair = Record<Coin, number>;

export type DeskTerms = {
  price: number;
  oracle?: number;
  /** The other tokens in USDC. */
  prices?: Partial<Record<Token, number>>;
  supply: Pair;
  borrow: Pair;
  /** Share of a deposit that Blend counts. */
  counts: Pair;
  /** Blend divides a debt by this. */
  owes: Pair;
};

/** Shown only while no live reading is available, and always labelled as sample numbers. */
export const sampleDesk: DeskTerms = {
  price: 0.115,
  supply: { XLM: 0.1, USDC: 6 },
  borrow: { XLM: 1, USDC: 8 },
  counts: { XLM: 0.75, USDC: 0.95 },
  owes: { XLM: 0.75, USDC: 0.95 },
};

/** Rounded prices read on 2026-12-27, for checks and for the first paint. */
const samplePrices: Record<Token, number> = {
  XLM: 0.115,
  USDC: 1,
  BTC: 49_200,
  ETH: 1570,
  AQUA: 0.00019,
  SHX: 0.0028,
  VELO: 0.0014,
  BLND: 0.007,
  XRF: 0.073,
  yXLM: 0.115,
  yBTC: 49_100,
  EURC: 1.07,
  PYUSD: 1,
  USDZ: 1,
  USDGLO: 1,
  yUSDC: 1,
  USDY: 1.15,
  USTRY: 1.085,
  CETES: 0.0605,
  TESOURO: 0.23,
};

/** Native pools that held more than about 15,000 USDC on that day. Others are too thin to suggest. */
export const POOLS = [
  "XLM/USDC",
  "BTC/USDC",
  "BTC/XLM",
  "ETH/XLM",
  "AQUA/USDC",
  "AQUA/XLM",
  "SHX/USDC",
  "SHX/XLM",
  "VELO/XLM",
  "yXLM/USDC",
  "yXLM/XLM",
] as const;

const pooled = (a: Token, b: Token) =>
  (POOLS as readonly string[]).some((p) => p === a + "/" + b || p === b + "/" + a);

export const WALLET = "wallet",
  MAX_LEGS = 9,
  MAX_DEPTH = 6;

export const other = (coin: Coin): Coin => (coin === "XLM" ? "USDC" : "XLM");
export const lends = (coin: Token): coin is Coin => coin === "XLM" || coin === "USDC";

/** Stable and treasury tokens do not follow the market. */
export const steady = (coin: Token) =>
  TOKENS[coin].group === "stable" || TOKENS[coin].group === "yield";

export const priceOf = (coin: Token, terms: DeskTerms) =>
  coin === "USDC" ? 1 : coin === "XLM" ? terms.price : (terms.prices?.[coin] ?? samplePrices[coin]);

/** `calm` means the strategy holds no market token, so the shock falls on its stable and treasury ones. */
export const moveOf = (desk: Pick<Desk, "moves">, coin: Token, shock: number, calm = false) =>
  coin === "USDC" ? 0 : (desk.moves?.[coin] ?? (steady(coin) && !calm ? 0 : shock));

export class DeskError extends Error {}

/** What a step ends in. For a pool, the other side of its pair. */
function ending(kind: LegKind, from: Token[], to?: Token): Token | undefined {
  const coin = from[0];
  if (kind === "supply" || kind === "keep") return coin;
  if (kind === "borrow") return lends(coin) ? other(coin) : undefined;
  if (kind === "pool" && from[1] && from[1] !== coin) return from[1];
  return to ?? (lends(coin) ? other(coin) : undefined);
}

export const blendValue = (coin: Token, terms: DeskTerms) =>
  coin === "XLM" ? (terms.oracle ?? terms.price) : priceOf(coin, terms);

export const backs = (nodes: Node[], id: string) =>
  nodes.some((n) => n.kind === "borrow" && n.from[0].id === id);

/** Throws words that the model can act on. */
export function checkDesk({ asset, legs }: Pick<Desk, "asset" | "legs">) {
  const out = new Map<string, { coin: Token; kind?: LegKind; depth: number }>([
      [WALLET, { coin: asset, depth: 0 }],
    ]),
    used = new Map<string, number>();
  for (const { id, kind, from, to } of legs) {
    if (out.has(id)) throw new DeskError('leg id "' + id + '" is repeated or reserved');
    if (new Set(from.map((f) => f.id)).size !== from.length)
      throw new DeskError(id + " names the same source twice");
    const sources = from.map((f) => {
      const source = out.get(f.id);
      if (!source)
        throw new DeskError(id + ' takes from "' + f.id + '", which is not an earlier leg');
      if ((source.kind === "supply") !== (kind === "borrow"))
        throw new DeskError(
          kind === "borrow"
            ? id + " must borrow from a supply leg"
            : id + " cannot take from a supply leg; add a borrow leg first",
        );
      if (source.kind === "pool" || source.kind === "keep" || source.kind === "dca")
        throw new DeskError(id + " cannot take from a " + source.kind + " leg");
      if (kind !== "borrow") {
        const total = (used.get(f.id) ?? 0) + f.share;
        if (total > 100.001)
          throw new DeskError(
            "legs take " + total + "% of " + f.id + "; the total must stay within 100",
          );
        used.set(f.id, total);
      }
      return source;
    });
    if ((kind === "borrow" || kind === "buy" || kind === "dca") && from.length > 1)
      throw new DeskError(id + " takes one source");
    if (kind !== "pool" && sources.some((s) => s.coin !== sources[0].coin))
      throw new DeskError(id + " mixes " + sources.map((s) => s.coin).join(" and "));
    const depth = Math.max(...sources.map((s) => s.depth)) + 1;
    if (depth > MAX_DEPTH) throw new DeskError("at most " + MAX_DEPTH + " steps in a row");
    const coin = sources[0].coin;
    if (kind === "supply" && !lends(coin))
      throw new DeskError(
        id +
          " cannot supply " +
          coin +
          "; Blend takes XLM or USDC here, so swap to one of them first",
      );
    const end = ending(
      kind,
      sources.map((s) => s.coin),
      to,
    );
    if (!end) throw new DeskError(id + ' needs "to", the token it ends in');
    if (kind === "borrow" && to && to !== end)
      throw new DeskError(id + " can only borrow " + end + " against " + coin);
    if ((kind === "buy" || kind === "dca") && end === coin)
      throw new DeskError(id + " swaps " + coin + " into itself");
    if (kind === "pool") {
      if (!pooled(coin, end))
        throw new DeskError(
          "no deep " + coin + "/" + end + " pool; use one of " + POOLS.join(", "),
        );
      if (sources.some((s) => s.coin !== coin && s.coin !== end))
        throw new DeskError(id + " takes a token outside its pair");
    }
    out.set(id, { coin: kind === "pool" ? coin : end, kind, depth });
  }
}

export type Node = {
  id: string;
  kind: LegKind | "wallet";
  depth: number;
  from: (Source & { coin: Token; amount: number; value: number })[];
  coin: Token; // what this step holds or hands on
  pair?: Token; // the other side of a pool
  times?: number; // repeated buys
  amount: number; // how much of it
  value: number; // the same, in USDC at the starting price
  free: number; // what no later step uses, in `coin`
};

export function build(
  { amount, asset, legs }: Pick<Desk, "amount" | "asset" | "legs">,
  terms: DeskTerms,
): Node[] {
  const worth = (coin: Token) => priceOf(coin, terms);
  const nodes = new Map<string, Node>([
    [
      WALLET,
      {
        id: WALLET,
        kind: "wallet",
        depth: 0,
        from: [],
        coin: asset,
        amount,
        value: amount * worth(asset),
        free: amount,
      },
    ],
  ]);
  for (const { id, kind, from, to, times } of legs) {
    const taken = from.map((f) => {
      const source = nodes.get(f.id)!,
        part = (source.amount * f.share) / 100;
      return { ...f, coin: source.coin, amount: part, value: part * worth(source.coin) };
    });
    const end = ending(
        kind,
        taken.map((f) => f.coin),
        to,
      )!,
      coin = kind === "pool" ? taken[0].coin : end,
      amount =
        kind === "borrow"
          ? (taken[0].amount * blendValue(taken[0].coin, terms)) / blendValue(coin, terms)
          : taken.reduce((sum, f) => sum + f.value, 0) / worth(coin),
      value = amount * worth(coin);
    if (kind !== "borrow") for (const f of taken) nodes.get(f.id)!.free -= f.amount;
    nodes.set(id, {
      id,
      kind,
      depth: Math.max(...from.map((f) => nodes.get(f.id)!.depth)) + 1,
      from: taken,
      coin,
      amount,
      value,
      free: amount,
      ...(kind === "pool" && { pair: end }),
      ...(kind === "dca" && { times: times ?? 12 }),
    });
  }
  return [...nodes.values()];
}

/** What one step is worth at the scenario, and how that differs from the start. Debts are negative. */
export type Part = { id: string; start: number; end: number; pnl: number; earned: number };

export type Result = {
  shock: number;
  price: number;
  start: number;
  equity: number;
  pnl: number;
  pnlPct: number;
  /** The same money held in the leading token. */
  hold: number;
  parts: Part[];
  supplied: number;
  debt: number;
  earned: number;
  health: number | null;
  liquidated: boolean;
};

type Scenario = Pick<Desk, "days" | "fee" | "shock" | "moves">;

export function run(desk: Scenario, nodes: Node[], terms: DeskTerms, shock = desk.shock): Result {
  const years = desk.days / 365,
    calm = isCalm(nodes),
    turn = (coin: Token) => 1 + moveOf(desk, coin, shock, calm) / 100,
    spot = (coin: Token) => priceOf(coin, terms),
    then = (coin: Token) => spot(coin) * turn(coin);
  let backing = 0,
    owing = 0,
    supplied = 0,
    debt = 0;
  const parts = nodes.map(({ id, kind, coin, pair, times = 1, amount, value, free }): Part => {
    const idle = Math.abs(free) < amount * 1e-9 ? 0 : free;
    if (kind === "supply" && lends(coin)) {
      const end = amount * (1 + (terms.supply[coin] / 100) * years) * then(coin);
      if (backs(nodes, id))
        backing += (end * terms.counts[coin] * blendValue(coin, terms)) / spot(coin);
      supplied += end;
      return {
        id,
        start: value,
        end,
        pnl: end - value,
        earned: ((value * terms.supply[coin]) / 100) * years,
      };
    }
    if (kind === "borrow" && lends(coin)) {
      const owed = amount * (1 + (terms.borrow[coin] / 100) * years) * then(coin),
        start = idle * spot(coin) - value,
        end = idle * then(coin) - owed;
      owing += (owed * blendValue(coin, terms)) / spot(coin) / terms.owes[coin];
      debt += owed;
      return {
        id,
        start,
        end,
        pnl: end - start,
        earned: ((-value * terms.borrow[coin]) / 100) * years,
      };
    }
    if (kind === "pool") {
      // A constant product pair, half in each coin.
      const fees = ((value * desk.fee) / 100) * years,
        end = value * Math.sqrt(turn(coin) * turn(pair!)) + fees;
      return { id, start: value, end, pnl: end - value, earned: fees };
    }
    if (kind === "dca") {
      // Equal buys while the price moves in a straight line to the scenario.
      const move = turn(coin) - 1,
        end = Array.from(
          { length: times },
          (_, i) => ((value / times) * (1 + move)) / (1 + move * (times > 1 ? i / (times - 1) : 0)),
        ).reduce((sum, v) => sum + v, 0);
      return { id, start: value, end, pnl: end - value, earned: 0 };
    }
    const start = idle * spot(coin),
      end = idle * then(coin);
    return { id, start, end, pnl: end - start, earned: 0 };
  });
  const start = nodes[0].value,
    equity = parts.reduce((sum, p) => sum + p.end, 0),
    pnl = equity - start,
    health = owing > 0 ? backing / owing : null;
  return {
    shock,
    price: then("XLM"),
    start,
    equity,
    pnl,
    pnlPct: (pnl / start) * 100,
    hold: (start * moveOf(desk, lead(nodes), shock, calm)) / 100,
    parts,
    supplied,
    debt,
    earned: parts.reduce((sum, p) => sum + p.earned, 0),
    health,
    liquidated: health !== null && health < 1,
  };
}

/** Both sides of the health test move in a straight line with the price, so they cross at most once. */
export function breaking(
  desk: Pick<Desk, "days">,
  nodes: Node[],
  terms: DeskTerms,
): { price: number; shock: number } | null {
  const years = desk.days / 365,
    back: Pair = { XLM: 0, USDC: 0 },
    owe: Pair = { XLM: 0, USDC: 0 };
  for (const { id, kind, coin, amount } of nodes) {
    const value = amount * blendValue(coin, terms);
    if (!lends(coin)) continue;
    if (kind === "supply" && backs(nodes, id))
      back[coin] += value * (1 + (terms.supply[coin] / 100) * years) * terms.counts[coin];
    if (kind === "borrow")
      owe[coin] += (value * (1 + (terms.borrow[coin] / 100) * years)) / terms.owes[coin];
  }
  const move = (owe.USDC - back.USDC) / (back.XLM - owe.XLM);
  return owe.XLM + owe.USDC > 0 && Number.isFinite(move) && move > 0
    ? { price: terms.price * move, shock: (move - 1) * 100 }
    : null;
}

/** How much of one token the whole thing behaves like at this price. Zero means its price no longer matters. */
export function exposure(desk: Scenario, nodes: Node[], terms: DeskTerms, coin: Token = "XLM") {
  const now = moveOf(desk, coin, desk.shock, isCalm(nodes)),
    at = (s: number) => run({ ...desk, moves: { ...desk.moves, [coin]: s } }, nodes, terms).equity;
  return (at(now + 0.01) - at(now - 0.01)) / (priceOf(coin, terms) * 0.0002);
}

/** USDC won or lost if every market token doubled at the current pace. */
export function tilt(desk: Scenario, nodes: Node[], terms: DeskTerms) {
  const at = (s: number) => run(desk, nodes, terms, s).equity;
  return (at(desk.shock + 0.01) - at(desk.shock - 0.01)) / 0.0002;
}

/** Tokens a strategy names, before it is built. */
export const usesOf = ({ asset, legs }: Pick<Desk, "asset" | "legs">) => [
  ...new Set([
    asset,
    ...legs.flatMap((l) => l.to ?? []),
    ...(legs.some((l) => l.kind === "borrow") ? ["XLM" as const] : []),
  ]),
];

/** Tokens in the graph, in order of appearance. */
export const held = (nodes: Node[]) =>
  [...new Set(nodes.flatMap((n) => (n.pair ? [n.coin, n.pair] : [n.coin])))].filter(
    (c) => c !== "USDC",
  );

export const isCalm = (nodes: Node[]) => held(nodes).every(steady);

/** Tokens that follow the shock. */
export const moving = (nodes: Node[]) =>
  isCalm(nodes) ? held(nodes) : held(nodes).filter((c) => !steady(c));

/** The token the strategy is compared with. */
export function lead(nodes: Node[]): Token {
  const list = moving(nodes);
  return list.length === 1 ? list[0] : "XLM";
}

export const maxShare = (collateral: Token, terms: DeskTerms) =>
  !lends(collateral)
    ? 1
    : Math.max(
        1,
        Math.floor(terms.counts[collateral] * terms.owes[other(collateral)] * 100 + 1e-9) - 1,
      );

/** Moves one share. When the others no longer fit in the whole, they give way in proportion. */
export function reshare(legs: Leg[], id: string, source: string, share: number): Leg[] {
  const set = (next: (leg: Leg, old: number) => number) =>
    legs.map((leg) => ({
      ...leg,
      from: leg.from.map((f) => (f.id === source ? { ...f, share: next(leg, f.share) } : f)),
    }));
  if (legs.find((l) => l.id === id)?.kind === "borrow")
    return set((leg, old) => (leg.id === id ? share : old));
  const rest = legs
      .filter((l) => l.id !== id)
      .flatMap((l) => l.from.filter((f) => f.id === source)),
    others = rest.reduce((sum, f) => sum + f.share, 0),
    mine = legs.find((l) => l.id === id)?.from.find((f) => f.id === source)?.share ?? 0;
  const full = others + mine > 99.99,
    room = 100 - share,
    scale = others && (full || others > room) ? room / others : 1;
  return set((leg, old) => (leg.id === id ? share : Math.floor(old * scale * 100) / 100));
}

export const CUSHION = 1.15;

/** The same steps with smaller loans, so the scenario keeps a cushion. Undefined when it already does. */
export function safer(desk: Desk, terms: DeskTerms): Leg[] | undefined {
  const healthOf = (legs: Leg[]) => run(desk, build({ ...desk, legs }, terms), terms).health;
  const now = healthOf(desk.legs);
  if (now === null || now >= CUSHION) return;
  for (let part = 95; part > 0; part -= 5) {
    const legs = desk.legs.map((leg) =>
        leg.kind !== "borrow"
          ? leg
          : {
              ...leg,
              from: leg.from.map((f) => ({
                ...f,
                share: Math.max(1, Math.floor((f.share * part) / 100)),
              })),
            },
      ),
      health = healthOf(legs);
    if (health !== null && health >= CUSHION) return legs;
  }
}

/** Names a formula written by the model may use. The app fills in every value. */
export const deskNames = [
  "start",
  "value",
  "pnl",
  "hold_pnl",
  "supplied",
  "debt",
  "net_interest",
  "health",
  "delta_usd",
  "xlm_exposure",
  "liquidation_price",
  "days",
] as const;

export function deskEnv(
  desk: Desk,
  nodes: Node[],
  now: Result,
  terms: DeskTerms,
): Record<(typeof deskNames)[number], number> {
  return {
    start: now.start,
    value: now.equity,
    pnl: now.pnl,
    hold_pnl: now.hold,
    supplied: now.supplied,
    debt: now.debt,
    net_interest: now.earned,
    health: now.health ?? 999,
    delta_usd: tilt(desk, nodes, terms),
    xlm_exposure: exposure(desk, nodes, terms),
    liquidation_price: breaking(desk, nodes, terms)?.price ?? 0,
    days: desk.days,
  };
}

export type Spot = { x: number; y: number };
export type Wire = { id: string; to: string; from: string; value: number; points: Spot[] };

/** Places each step in a column by depth. A wire that skips a column keeps a lane of its own, so it never runs under a card. */
export function layout(nodes: Node[]) {
  type Slot = { id: string; above: Slot[]; order: number };
  const cols = Math.max(...nodes.map((n) => n.depth)) + 1,
    layers: Slot[][] = Array.from({ length: cols }, () => []),
    slots = new Map<string, Slot>();
  const lanes: { id: string; from: string; to: string; value: number; through: Slot[] }[] = [];
  for (const node of nodes) {
    const slot: Slot = { id: node.id, above: [], order: 0 };
    for (const f of node.from) {
      const start = nodes.find((n) => n.id === f.id)!,
        through: Slot[] = [slots.get(f.id)!];
      for (let d = start.depth + 1; d < node.depth; d++) {
        const lane: Slot = { id: "", above: [through.at(-1)!], order: 0 };
        layers[d].push(lane);
        through.push(lane);
      }
      slot.above.push(through.at(-1)!);
      lanes.push({
        id: f.id + "-" + node.id,
        from: f.id,
        to: node.id,
        value: f.value,
        through: [...through, slot],
      });
    }
    layers[node.depth].push(slot);
    slots.set(node.id, slot);
  }
  const rows = Math.max(...layers.map((l) => l.length)),
    spots = new Map<Slot, Spot>();
  layers.forEach((layer, d) => {
    const pull = (s: Slot) => s.above.reduce((sum, a) => sum + a.order, 0) / (s.above.length || 1);
    layer.sort((a, b) => pull(a) - pull(b) || Number(!a.id) - Number(!b.id));
    layer.forEach((slot, i) => {
      slot.order = i - (layer.length - 1) / 2;
      spots.set(slot, { x: ((d + 0.5) * 100) / cols, y: 50 + (slot.order * 100) / rows });
    });
  });
  return {
    cols,
    rows,
    at: new Map([...slots].map(([id, slot]) => [id, spots.get(slot)!])),
    wires: lanes.map(({ through, ...wire }): Wire => ({
      ...wire,
      points: through.map((s) => spots.get(s)!),
    })),
  };
}
