/** What happens to an XLM-backed USDC loan on Blend when XLM moves.
 * A scenario, not a payment, so plain numbers are precise enough here. */
export type Loan = {
  xlm: number; // XLM supplied as collateral
  ltv: number; // percent of the collateral value borrowed, each round
  debt?: number; // an exact USDC amount asked for, in place of the percentage
  use: "keep" | "buy"; // hold the USDC, or buy XLM and supply it too
  loops: number;
  days: number;
  shock: number; // percent change of the XLM price
  target?: number; // an exact XLM price asked for, in place of the percentage
  loss?: number; // the most the user accepts to lose, in USDC
  lossPct: number;
};

export type Terms = {
  price: number; // USDC per XLM
  supply: number; // APR percent earned on XLM
  borrow: number; // APR percent paid on USDC
  collateral: number; // share of the XLM value Blend counts
  liability: number; // Blend divides the debt by this
};

export type Position = Loan & { over: boolean };

export const LOW = -90,
  HIGH = 100;

export const startLoan: Loan = {
  xlm: 10_000,
  ltv: 40,
  use: "keep",
  loops: 1,
  days: 30,
  shock: -30,
  lossPct: 10,
};

// Shown only while no live reading is available, and always labelled as sample numbers.
export const sampleTerms: Terms = {
  price: 0.115,
  supply: 0.1,
  borrow: 8,
  collateral: 0.75,
  liability: 0.95,
};

const between = (n: number, low: number, high: number) => n >= low && n <= high;

const whole = (n: number, low: number, high: number) =>
  Number.isInteger(n) && between(n, low, high);

export function valid(loan: Loan) {
  return (
    between(loan.xlm, 1, 1e9) &&
    between(loan.ltv, 0, 100) &&
    between(loan.debt ?? 1, 0.01, 1e9) &&
    whole(loan.loops, 1, 6) &&
    whole(loan.days, 1, 365) &&
    between(loan.shock, LOW, HIGH) &&
    between(loan.target ?? 1, 1e-7, 1e4) &&
    between(loan.lossPct, 0.1, 100) &&
    between(loan.loss ?? 1, 0.01, 1e9)
  );
}

/** One point under the level where Blend would refuse or liquidate at once. */
export const maxLtv = (terms: Terms) =>
  Math.max(0, Math.floor(terms.collateral * terms.liability * 100 + 1e-9) - 1);

export function resolve(loan: Loan, terms: Terms): Position {
  const ltv = loan.debt === undefined ? loan.ltv : (loan.debt / (loan.xlm * terms.price)) * 100;
  const shock = loan.target === undefined ? loan.shock : (loan.target / terms.price - 1) * 100;
  return {
    ...loan,
    ltv,
    shock: Math.min(HIGH, Math.max(LOW, shock)),
    over: ltv > maxLtv(terms) + 1,
  };
}

function opening(loan: Loan, terms: Terms) {
  const r = loan.ltv / 100,
    equity = loan.xlm * terms.price;
  if (loan.use === "keep") return { equity, xlm: loan.xlm, debt: equity * r, cash: equity * r };
  // Each round borrows against the XLM that the previous round added.
  let debt = 0,
    last = 1;
  for (let i = 0; i < loan.loops; i++) {
    last *= r;
    debt += last;
  }
  return { equity, xlm: loan.xlm * (1 + debt), debt: equity * debt, cash: 0 };
}

function closing(loan: Loan, terms: Terms) {
  const start = opening(loan, terms),
    years = loan.days / 365;
  return {
    ...start,
    held: start.xlm * (1 + (terms.supply / 100) * years),
    owed: start.debt * (1 + (terms.borrow / 100) * years),
  };
}

export type Outcome = {
  shock: number;
  price: number;
  collateral: number;
  debt: number;
  cash: number;
  equity: number;
  pnl: number;
  pnlPct: number;
  hold: number;
  health: number | null;
  liquidated: boolean;
};

export function outcome(loan: Loan, terms: Terms, shock = loan.shock): Outcome {
  const { equity: start, cash, held, owed } = closing(loan, terms);
  const price = terms.price * (1 + shock / 100),
    collateral = held * price;
  const equity = collateral + cash - owed,
    pnl = equity - start;
  const health = owed > 0 ? (collateral * terms.collateral * terms.liability) / owed : null;
  return {
    shock,
    price,
    collateral,
    debt: owed,
    cash,
    equity,
    pnl,
    pnlPct: (pnl / start) * 100,
    hold: (start * shock) / 100,
    health,
    liquidated: health !== null && health < 1,
  };
}

export const lossLimit = (loan: Loan, terms: Terms) =>
  loan.loss ?? (loan.xlm * terms.price * loan.lossPct) / 100;

export type Break = { price: number; shock: number };

/** Equity and health both rise with the XLM price, so each limit has one exact crossing. */
export function breakingPoints(
  loan: Loan,
  terms: Terms,
): { liquidation: Break | null; loss: Break | null } {
  const { equity, cash, held, owed } = closing(loan, terms);
  const at = (price: number): Break | null =>
    price > 0 ? { price, shock: (price / terms.price - 1) * 100 } : null;
  return {
    liquidation: at(owed / (held * terms.collateral * terms.liability)),
    loss: at((equity - lossLimit(loan, terms) + owed - cash) / held),
  };
}

export const CUSHION = 1.1;

/** The largest whole percentage that still leaves a cushion above liquidation at this price. */
export function safeLtv(loan: Loan, terms: Terms, shock = loan.shock) {
  for (let ltv = maxLtv(terms); ltv > 0; ltv--) {
    const { health } = outcome({ ...loan, ltv }, terms, shock);
    if (health !== null && health >= CUSHION) return ltv;
  }
  return 0;
}

const levels = [-50, -30, -15, 0, 20, 40];

export function shockTable(loan: Loan, terms: Terms) {
  const shocks = levels.some((s) => Math.abs(s - loan.shock) < 0.05)
    ? levels
    : [...levels, loan.shock].sort((a, b) => a - b);
  return shocks.map((shock) => outcome(loan, terms, shock));
}

/** The health factor that counts as out of danger, and the lowest one a withdrawal may leave behind. */
export const CLEAR = 1.5,
  FLOOR = 1.05;

export type Way = {
  kind: "repay" | "sell" | "close";
  /** USDC paid back, and XLM sold to get it. */
  usdc: number;
  xlm: number;
  left: number;
  health: number | null;
  /** Withdrawals from Blend this takes. Null when the loan has no room for the first one. */
  rounds: number | null;
};

/** How to get a loan out of danger at a price. Selling is counted at that price, without slippage. */
export function waysOut(held: number, debt: number, price: number, terms: Terms): Way[] {
  const counted = terms.collateral * terms.liability,
    health = (held * price * counted) / debt;
  if (!(debt > 0) || !(held > 0) || !(price > 0)) return [];
  // Blend refuses a withdrawal that endangers the loan, so the collateral comes out in turns: withdraw, sell, repay.
  function rounds(sell: number) {
    let xlm = held,
      owed = debt,
      rest = sell;
    for (let n = 1; n <= 20; n++) {
      const free = xlm - (FLOOR * owed) / (price * counted),
        take = Math.min(rest, free);
      if (take <= held * 1e-6) return null;
      xlm -= take;
      owed -= take * price;
      rest -= take;
      if (rest <= held * 1e-9) return n;
    }
    return null;
  }
  const out: Way[] = [];
  if (health < CLEAR) {
    const pay = debt - (held * price * counted) / CLEAR,
      sell = (CLEAR * debt - held * price * counted) / (price * (CLEAR - counted));
    out.push({ kind: "repay", usdc: pay, xlm: 0, left: held, health: CLEAR, rounds: 0 });
    if (sell < held)
      out.push({
        kind: "sell",
        usdc: sell * price,
        xlm: sell,
        left: held - sell,
        health: CLEAR,
        rounds: rounds(sell),
      });
  }
  const all = debt / price;
  if (all < held)
    out.push({
      kind: "close",
      usdc: debt,
      xlm: all,
      left: held - all,
      health: null,
      rounds: rounds(all),
    });
  return out;
}
