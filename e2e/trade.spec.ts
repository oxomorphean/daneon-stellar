import { expect, test, type Page } from "@playwright/test";
import { draw, goLive, hold, home, swap } from "./board";

const real = process.env.LIVE_AI === "1" || process.env.LIVE_MARKETS === "1";

const codes = [
  "XLM",
  "BTC",
  "ETH",
  "AQUA",
  "SHX",
  "VELO",
  "BLND",
  "XRF",
  "yXLM",
  "yBTC",
  "EURC",
  "PYUSD",
  "USDZ",
  "USDGLO",
  "yUSDC",
  "USDY",
  "USTRY",
  "CETES",
  "TESOURO",
];

const prices: Record<string, number> = { XLM: 0.1, BTC: 50000, AQUA: 0.0002 };
const HOUR = 3_600_000;

/** Answers every market read in the browser, so no test depends on the network. */
async function market(page: Page, patch: Record<string, (ask: never) => unknown> = {}) {
  const asked: { kind: string }[] = [];
  await page.route("**/api/trade", (route) => {
    const ask = route.request().postDataJSON(),
      at = Date.now(),
      p = prices[ask.asset] ?? 1,
      now = Math.floor(at / HOUR) * HOUR;
    asked.push(ask);
    const answers: Record<string, () => unknown> = {
      board: () => ({
        at,
        rows: codes.map((code, i) => ({
          code,
          price: prices[code] ?? 1,
          day: i - 5,
          week: 5 - i,
          volume: 1000 - i * 10,
          trades: 9,
          spark: [1, 2, 1.5],
        })),
      }),
      candles: () => ({
        at,
        rows: Array.from({ length: 40 }, (_, i) => [
          now - (39 - i) * HOUR,
          p,
          p * 1.02,
          p * 0.98,
          p * (i % 2 ? 1.01 : 0.99),
          100 + i,
        ]),
      }),
      book: () => ({
        at,
        bids: [
          [p * 0.99, 100],
          [p * 0.98, 300],
        ],
        asks: [
          [p * 1.01, 120],
          [p * 1.02, 200],
        ],
      }),
      quote: () => {
        const usd = (c: string) => (c === "USDC" ? 1 : (prices[c] ?? 1));
        return {
          at,
          received: (((Number(ask.amount) * usd(ask.from)) / usd(ask.to)) * 0.99)
            .toFixed(7)
            .replace(/0+$/, "")
            .replace(/\.$/, ""),
          via: ["XLM"],
          impact: 0.4,
        };
      },
      series: () => ({
        at,
        lines: ask.assets.map((asset: string, i: number) => ({
          asset,
          rows: Array.from({ length: 30 }, (_, d) => [
            now - (29 - d) * 24 * HOUR,
            1 + (d * (i + 1)) / 100,
          ]),
        })),
      }),
      earn: () => ({
        at,
        ledger: 100,
        rows: [
          ["USDC", 6, 8, 0.9],
          ["XLM", 0.1, 0.2, 0.001],
          ["EURC", 3, 4.5, 0.8],
        ].map(([asset, supply, borrow, used]) => ({
          asset,
          supply,
          borrow,
          used,
          supplied: 1e6,
          borrowed: 5e5,
          collateral: 0.95,
        })),
      }),
    };
    const answer = (patch[ask.kind] ?? answers[ask.kind])(ask as never);
    return answer
      ? route.fulfill({ json: answer })
      : route.fulfill({ status: 502, json: { message: "The market source did not respond." } });
  });
  return asked;
}

async function show(page: Page, ...blocks: object[]) {
  await draw(page, home, ...blocks);
  await goLive(page);
}

test.describe("Trading on the canvas", () => {
  test.skip(real, "Uses mocked answers");
  test.use({ locale: "vi-VN" });

  test("sorts the market and opens a token beside it", async ({ page }) => {
    await market(page);
    await show(page, {
      id: "top",
      type: "market",
      title: "Thị trường",
      wide: true,
      assets: [],
      sort: "volume",
      down: true,
      count: 12,
    });
    const rows = page.locator("#block-top tbody tr");
    await expect(rows).toHaveCount(12);
    await expect(rows.first()).toHaveAttribute("data-testid", "row-XLM");
    await page.getByRole("button", { name: "24 giờ" }).click();
    await expect(rows.first()).toHaveAttribute("data-testid", "row-TESOURO");
    await page.getByRole("button", { name: "24 giờ" }).click();
    await expect(rows.first()).toHaveAttribute("data-testid", "row-XLM");
    await page.getByRole("button", { name: "AQUA", exact: true }).click();
    await expect(page.locator("#block-chart_aqua .big")).toContainText("0.0002");
    await expect(page.locator("#block-chart_aqua .candle-plot")).toBeVisible();
    await expect(page.locator("#block-order_aqua").getByTestId("receive")).toHaveText("495,000");
    await page.locator("#block-chart_aqua").getByRole("button", { name: "Sổ lệnh" }).click();
    await expect(page.locator(".book li")).toHaveCount(4);
  });

  test("buys at the quoted amount after a steady hold, then shows it in the portfolio", async ({
    page,
  }) => {
    await market(page);
    await show(page, swap("BTC"));
    await expect(page.getByTestId("receive")).toHaveText("0.00198");
    await page.getByRole("button", { name: "50%", exact: true }).click();
    await expect(page.getByTestId("receive")).toHaveText("0.0099");
    await expect(page.getByTestId("impact")).toHaveText("0.40%");
    await page.getByRole("button", { name: "Mua BTC", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "Xác nhận đổi" });
    await expect(dialog).toContainText("0.0098505 BTC");
    await expect(dialog).toContainText("USDC → XLM → BTC");
    await hold(page);
    await expect(page.getByRole("dialog", { name: "Đã đổi xong" })).toBeVisible();
    await page.getByRole("button", { name: "Xem danh mục" }).click();
    await expect(page).toHaveURL(/\/portfolio$/);
    await expect(page.getByTestId("portfolio-total")).toHaveText("995 USDC");
    await expect(page.locator(".holdings tr")).toHaveCount(2);
    await page.reload();
    await expect(page.getByTestId("portfolio-total")).toHaveText("995 USDC");
    // The same trade again is a new trade, not a repeat of the finished one.
    await show(page, swap("BTC"));
    await page.getByRole("button", { name: "50%", exact: true }).click();
    await expect(page.getByTestId("receive")).toHaveText("0.00495");
    await page.getByRole("button", { name: "Mua BTC", exact: true }).click();
    await hold(page);
    await expect(page.getByRole("dialog", { name: "Đã đổi xong" })).toBeVisible();
  });

  test("keeps a limit order until its price is reached", async ({ page }) => {
    await market(page);
    await show(page, swap("XLM"));
    await page.getByRole("button", { name: "Chờ giá" }).click();
    await page.getByRole("textbox", { name: "Giá chờ, USDC" }).fill("0.2");
    await expect(page.getByText(/khớp được ngay/)).toBeVisible();
    await page.getByRole("textbox", { name: "Giá chờ, USDC" }).fill("0.05");
    await expect(page.getByTestId("receive")).toHaveText("2,000");
    await page.getByRole("button", { name: "Xem lại lệnh chờ" }).click();
    await hold(page);
    await page.getByRole("dialog").getByRole("button", { name: "Đóng" }).click();
    await page.goto(home + "/portfolio");
    await expect(page.locator(".orders li").first()).toContainText("Cách 50.0%");
    prices.XLM = 0.04;
    await page.reload();
    await expect(page.locator(".orders li").first()).toContainText("Đã chạm giá");
    prices.XLM = 0.1;
    await page.getByRole("button", { name: /^Hủy lệnh/ }).click();
    await expect(page.getByText("Chưa có lệnh chờ.")).toBeVisible();
  });

  test("keeps a failed source visible and recoverable", async ({ page }) => {
    let down = true;
    await market(page, {
      candles: () =>
        down
          ? undefined
          : {
              at: Date.now(),
              rows: [
                [Date.now() - HOUR, 1, 1, 1, 1, 1],
                [Date.now(), 1, 2, 1, 2, 1],
              ],
            },
    });
    await show(
      page,
      {
        id: "nen",
        type: "token",
        title: "SHX",
        wide: true,
        asset: "SHX",
        quote: "USDC",
        frame: "1h",
      },
      swap("SHX"),
    );
    const chart = page.locator("#block-nen");
    await expect(chart.getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("receive")).toHaveText("99");
    down = false;
    await chart.getByRole("button", { name: "Thử lại" }).click();
    await expect(chart.locator(".candle-plot")).toBeVisible();
  });

  test("says which price is missing instead of counting it as zero", async ({ page }) => {
    let blind = false;
    await market(page, {
      board: () =>
        blind
          ? {
              at: Date.now(),
              rows: codes.map((code) => ({
                code,
                price: null,
                day: null,
                week: null,
                volume: 0,
                trades: 0,
                spark: [],
              })),
            }
          : {
              at: Date.now(),
              rows: codes.map((code) => ({
                code,
                price: prices[code] ?? 1,
                day: 1,
                week: 1,
                volume: 1,
                trades: 1,
                spark: [],
              })),
            },
    });
    await show(page, swap("SHX"));
    await page.getByRole("button", { name: "Mua SHX", exact: true }).click();
    await hold(page);
    await expect(page.getByRole("dialog", { name: "Đã đổi xong" })).toBeVisible();
    blind = true;
    await page.goto(home + "/portfolio");
    await expect(page.getByText(/Chưa gồm SHX/)).toBeVisible();
    await expect(page.getByTestId("portfolio-total")).toHaveText("900 USDC");
  });

  test("compares prices and lists Blend rates", async ({ page }) => {
    await market(page);
    await show(
      page,
      { id: "so", type: "price", title: "So sánh", wide: true, assets: ["AQUA", "SHX"], days: 90 },
      { id: "lai", type: "rates", title: "Lãi suất", wide: true },
      swap("AQUA", 500),
    );
    await expect(page.locator("#block-so .lines li").first()).toContainText("SHX");
    await expect(page.locator("#block-lai tbody tr")).toHaveCount(3);
    await expect(page.locator("#block-lai tbody tr").first()).toContainText("USDC6.00%8.00%");
    await expect(page.getByTestId("receive")).toHaveText("2,475,000");
    await page.getByRole("textbox", { name: "Bạn trả, USDC" }).fill("100");
    await expect(page.getByTestId("receive")).toHaveText("495,000");
  });

  for (const [width, height] of [
    [360, 740],
    [768, 1024],
    [1440, 900],
  ])
    test(`fits ${width}px without sideways scrolling`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await market(page);
      await show(
        page,
        {
          id: "top",
          type: "market",
          title: "Thị trường",
          wide: true,
          assets: [],
          sort: "volume",
          down: true,
          count: 8,
        },
        {
          id: "nen",
          type: "token",
          title: "BTC",
          wide: true,
          asset: "BTC",
          quote: "USDC",
          frame: "1h",
        },
        { id: "lai", type: "rates", title: "Lãi suất", wide: true },
        swap("BTC"),
      );
      for (const path of ["/", "/portfolio"]) {
        if (path !== "/") await page.goto(home + path);
        await expect(page.locator(".waiting-rows")).toHaveCount(0);
        expect(
          await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
          path,
        ).toBeLessThanOrEqual(0);
      }
    });
});
