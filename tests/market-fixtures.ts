import {
  HOUR,
  ISSUER,
  POOL,
  type Fees,
  type HistoryData,
  type Live,
  type SymbolCode,
} from "@/lib/market/types";
import { checkPlan, type Plan, type Step } from "@/lib/strategy/schema";

export const hour = Date.UTC(2026, 11, 20, 10);

// A user can still plan a larger budget than the demo wallet.
export const customProposal =
  "I have 1400 USDC. Suggest a split between lending on Blend, swapping to XLM and a liquid reserve.";

export const blendRow = {
  supply: "4",
  borrow: "8",
  utilization: 0.625,
  last: hour,
  bRate: "1000000000000",
};

export const liveData: Live = {
  at: hour,
  pool: {
    id: POOL,
    at: hour,
    ledger: 200,
    status: 0,
    USDC: blendRow,
    XLM: { ...blendRow, supply: "0.1" },
  },
  quotes: [{ id: 2, from: "USDC", amount: "250", received: "1100.0000001", at: hour, hops: 0 }],
};

export function testFees(blend: boolean, at = hour): Fees {
  const row = (key: string, fee: number) => ({
    asset: "USDC" as const,
    hash: key.repeat(64),
    at,
    ledger: 198,
    fee,
    via: "pool" as const,
  });
  return {
    ledger: 200,
    at,
    base: 100,
    classic: 100,
    blend: blend
      ? {
          pool: POOL,
          supply: [row("1", 150), row("2", 120), row("3", 320)],
          withdraw: [row("4", 350)],
        }
      : null,
  };
}

export function series(
  hours = 48,
  assets: SymbolCode[] = [],
  start = hour,
  price = "0.25",
  yieldRate = 0,
): HistoryData {
  return {
    issuer: ISSUER,
    pool: POOL,
    start,
    end: start + hours * HOUR,
    prices: Array.from({ length: hours + 1 }, (_, i) => [start + i * HOUR, price]),
    rates: assets.map((asset) => ({
      asset,
      priorUsd: "1",
      rows: Array.from({ length: hours }, (_, i) => [
        start + i * HOUR,
        yieldRate,
        false,
        5000,
        "1",
      ]),
    })),
  };
}

export function step(
  kind: Step["kind"],
  target = "",
  size = "100%",
  parent = 0,
  rate = "",
  term = "",
): Step {
  return { kind, target, size, parent, rate, term };
}

export const plan = (...steps: Step[]) =>
  checkPlan({ capital: "1000", asset: "USDC", steps, widgets: [] });

export const swap = step("swap", "XLM");
export const lend = step("lend", "Blend");

// Plans the tests start from.
export const introduction =
  "With 1,000 USDC, lend 50% on Blend at 5% APR for 90 days, swap 30% to XLM at 4 XLM per USDC and keep the rest.";

export const initial = checkPlan({
  capital: "1000",
  asset: "USDC",
  steps: [
    { parent: 0, kind: "lend", size: "50%", target: "Blend", rate: "5", term: "90" },
    { parent: 0, kind: "swap", size: "30%", target: "XLM", rate: "4", term: "" },
    { parent: 0, kind: "reserve", size: "rest", target: "", rate: "", term: "" },
  ],
  widgets: ["interest", "exchange", "allocation"],
});

export const examplePlan = checkPlan({
  capital: "1000",
  asset: "USDC",
  steps: [
    { kind: "lend", parent: 0, size: "60%", target: "Blend", rate: "", term: "" },
    { kind: "swap", parent: 0, size: "25%", target: "XLM", rate: "", term: "" },
    { kind: "reserve", parent: 0, size: "rest", target: "", rate: "", term: "" },
  ],
  widgets: ["interest", "exchange", "allocation"],
});

/** Longer requests, each in both languages. */
export const examples = [
  {
    label: "Swap and split",
    vi: "Đổi 800 USDC sang XLM với tỷ giá 4 XLM mỗi USDC. Sau đó trả Vault 30% số XLM và giữ phần còn lại.",
    text: "Swap 800 USDC to XLM at 4 XLM per USDC. Then pay Vault 30% of the XLM and keep the rest.",
  },
  {
    label: "Borrow on Blend",
    vi: "Gửi 1000 USDC vào Blend với lãi suất 5% trong 180 ngày. Vay 25% với lãi suất 8% trong 90 ngày, sau đó đổi khoản vay sang XLM.",
    text: "Supply 1000 USDC to Blend at 5% APR for 180 days. Borrow 25% at 8% APR for 90 days, then swap the loan to XLM.",
  },
  {
    label: "Recurring buys",
    vi: "Có 1000 USDC, dùng 60% mua XLM định kỳ 6 lần với tỷ giá 4 XLM mỗi USDC, 20% vào pool XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.",
    text: "With 1000 USDC, use 60% to buy XLM in 6 purchases at 4 XLM per USDC, put 20% in an XLM liquidity pool at 4 XLM per USDC and keep the rest.",
  },
  {
    label: "Split across wallets",
    vi: "Có 1000 USDC, trả Vault 300, Grid 250 và Hedge 400. Giữ phần còn lại.",
    text: "With 1000 USDC, pay Vault 300, Grid 250 and Hedge 400. Keep the rest.",
  },
];

export const changeStep = (plan: Plan, id: number, changes: Partial<Step>): Plan => ({
  ...plan,
  steps: plan.steps.map((s, i) => (i === id - 1 ? { ...s, ...changes } : s)),
});
