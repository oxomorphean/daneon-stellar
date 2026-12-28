import { expect, test, type Page } from "@playwright/test";
import { HOUR, POOL } from "../src/lib/market/types";
import { draw, home, stream, swap } from "./board";

test.skip(
  process.env.LIVE_AI === "1" || process.env.LIVE_MARKETS === "1",
  "Uses mocked market answers",
);
test.use({ locale: "vi-VN" });

type Market = {
  /** The XLM price in the stream. Without it the stream is down. */
  price?: number;
  /** USDC for one token of anything else. Without it no quote arrives. */
  token?: number;
  /** How far the page's clock was moved. */
  ahead: number;
};

const down = { status: 502, json: { message: "The market source did not respond." } };

/** A market whose prices a test can move, or take away. */
async function market(page: Page, now: Market) {
  await stream(page, now);
  await page.route("**/api/market", (route) => {
    const at = Date.now() + now.ahead,
      { kind, quotes } = route.request().postDataJSON();
    const reserve = {
      supply: "2",
      borrow: "8",
      utilization: 0.5,
      last: at - HOUR / 60,
      bRate: "1000000000000",
      collateral: 0.75,
      liability: 0.75,
    };
    return route.fulfill(
      kind !== "live" || !now.price
        ? down
        : {
            json: {
              at,
              pool: { id: POOL, ledger: 60_000_000, at, status: 0, USDC: reserve, XLM: reserve },
              quotes: quotes.map((q: { amount: string }) => ({
                ...q,
                received: (Number(q.amount) * now.price!).toFixed(7),
                at,
                hops: 0,
              })),
            },
          },
    );
  });
  await page.route("**/api/trade", (route) => {
    const at = Date.now() + now.ahead,
      ask = route.request().postDataJSON(),
      p = now.token;
    if (!p) return route.fulfill(down);
    const answers: Record<string, () => unknown> = {
      spots: () => ({ at, rows: [{ code: "BTC", price: p }] }),
      board: () => ({
        at,
        rows: [{ code: "BTC", price: p, day: 1, week: 2, volume: 9, trades: 9, spark: [1, 2] }],
      }),
      quote: () => ({ at, received: (Number(ask.amount) / p).toFixed(7), via: [], impact: 0.1 }),
      // Whatever is sold, only this many tokens find a buyer.
      exit: () => ({
        at,
        asset: ask.asset,
        rate: 1,
        rows: ask.sizes.map((size: string) => ({
          size,
          sold: size,
          received: Math.min(Number(size), p).toFixed(7),
          via: [],
        })),
      }),
      rest: () => ({ at, asset: ask.asset, ask: 1.01, detour: null }),
    };
    return route.fulfill(answers[ask.kind] ? { json: answers[ask.kind]() } : down);
  });
}

const exit = {
  id: "out",
  type: "exit",
  title: "Thoát USDY",
  wide: true,
  asset: "USDY",
  amount: 10000,
  unit: "token",
  limit: 1,
};

const strategy = {
  id: "st",
  type: "strategy",
  title: "Vay USDC",
  wide: true,
  amount: 1000,
  asset: "XLM",
  shock: 0,
  days: 30,
  fee: 0,
  legs: [
    { id: "lend", kind: "supply", from: [{ id: "wallet", share: 100 }] },
    { id: "loan", kind: "borrow", from: [{ id: "lend", share: 40 }] },
  ],
};

const pass = async (page: Page, now: Market, ms: number) => {
  now.ahead += ms;
  await page.clock.fastForward(ms);
};

test("the XLM price and everything worked out from it move by themselves", async ({ page }) => {
  const now: Market = { price: 0.11, ahead: 0 };
  await market(page, now);
  await draw(page, home, strategy);
  const badge = page.locator(".canvas-live"),
    fails = page.locator("#block-st .strat-kpi > div").filter({ hasText: "Giá thanh lý" });
  await badge.click();
  await expect(badge).toHaveText(/XLM 0\.11000/);
  await expect(badge.locator(".live-dot")).toHaveCount(1);
  const before = await fails.innerText();
  now.price = 0.13;
  await expect(badge).toHaveText(/XLM 0\.13000/);
  await expect(fails).not.toHaveText(before);
  await expect(page.locator("#block-st").getByText("130")).not.toHaveCount(0);
});

test("a price that stopped coming is called old, until it is back", async ({ page }) => {
  const now: Market = { price: 0.11, token: 1000, ahead: 0 };
  await page.clock.install();
  await market(page, now);
  await draw(page, home, strategy, exit);
  const badge = page.locator(".canvas-live"),
    notes = page.getByTestId("stale");
  await badge.click();
  await expect(badge).toHaveText(/XLM 0\.11000/);
  await expect(page.getByTestId("exit-answer")).toHaveText("Bán ngay 1,000, chờ bán 9,000");
  await expect(notes).toHaveCount(0);
  now.price = undefined;
  now.token = undefined;
  // Any answer already on its way comes in first.
  await page.waitForTimeout(600);
  await pass(page, now, 25_000);
  await expect(badge).toHaveText(/XLM 0\.11000cũ 2\d giây/);
  await expect(badge.locator(".live-dot")).toHaveCount(0);
  await pass(page, now, 20_000);
  await expect(page.locator("#block-st").getByTestId("stale")).toContainText(/cũ 4\d giây/);
  await expect(page.locator("#block-out").getByTestId("stale")).toContainText(/cũ \d\d giây/);
  // The figures stay, only marked.
  await expect(page.getByTestId("exit-answer")).toHaveText("Bán ngay 1,000, chờ bán 9,000");
  now.price = 0.12;
  now.token = 2000;
  await page.locator("#block-out").getByRole("button", { name: "Thử lại" }).click();
  await expect(page.getByTestId("exit-answer")).not.toHaveText("Bán ngay 1,000, chờ bán 9,000");
  await expect(badge).toHaveText(/XLM 0\.12000$/, { timeout: 15_000 });
  await expect(notes).toHaveCount(0);
});

test("exits, comparisons, swaps and the token table are quoted again within ten seconds", async ({
  page,
}) => {
  const now: Market = { price: 0.11, token: 2500, ahead: 0 };
  await page.clock.install();
  await market(page, now);
  await draw(
    page,
    home,
    exit,
    {
      id: "cmp",
      type: "compare",
      title: "So sánh",
      wide: false,
      assets: ["SHX", "BTC"],
      amount: 5000,
    },
    swap("BTC", 1000),
    { id: "tb", type: "market", title: "Bảng", wide: false, assets: ["BTC"] },
  );
  await page.locator(".canvas-live").click();
  const answer = page.getByTestId("exit-answer"),
    bar = page.getByTestId("bar-SHX"),
    get = page.getByTestId("receive"),
    row = page.getByTestId("row-BTC");
  await expect(answer).toHaveText("Bán ngay 2,500, chờ bán 7,500");
  await expect(bar).toContainText("50.00%");
  await expect(get).toHaveText("0.4");
  await expect(row).toContainText("2,500");
  now.token = 4000;
  await pass(page, now, 11_000);
  await expect(bar).toContainText("20.00%");
  await expect(get).toHaveText("0.25");
  await expect(row).toContainText("4,000");
  await expect(answer).not.toHaveText("Bán ngay 2,500, chờ bán 7,500");
  await expect(page.getByTestId("stale")).toHaveCount(0);
});

test("the home page shows the quotes of this moment", async ({ page }) => {
  const now: Market = { price: 0.11, token: 5000, ahead: 0 };
  await market(page, now);
  await draw(page, home, exit);
  await page.locator(".canvas-live").click();
  await expect(page.getByTestId("exit-answer")).toHaveText("Bán ngay 5,000, chờ bán 5,000");
  await page.getByRole("button", { name: "DaNeon, về trang chủ" }).click();
  await page.getByRole("button", { name: "Thoát USDY", exact: true }).hover();
  await expect(page.getByTestId("show-source")).toHaveText(
    "Giá USDY trên Stellar lúc này, tính theo USDC",
  );
  await expect(page.locator(".show .kept-bars li")).toHaveText([
    /1,000.0\.0%/,
    /10,000.50\.0%/,
    /100,000.95\.0%/,
  ]);
});
