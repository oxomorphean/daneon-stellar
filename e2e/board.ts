import { expect, type Page } from "@playwright/test";

/** Servers from playwright.config.ts that answer as if DeepSeek were connected. The key they hold is never used. */
export const home = "http://127.0.0.1:3412",
  rehearsal = "http://127.0.0.1:3413";

/** Opens the canvas and has the "model" put these blocks on it. */
export async function draw(page: Page, at: string, ...blocks: object[]) {
  await page.unroute("**/api/canvas");
  await page.route("**/api/canvas", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          { type: "say", text: "Đây." },
          ...blocks.map((block) => ({ type: "put", block })),
          { type: "done" },
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
    }),
  );
  await page.goto(at);
  await page.locator("#ask").fill("Dựng giúp tôi");
  await page.locator("#ask").press("Enter");
  await expect(page.locator(".board > .block")).toHaveCount(blocks.length);
}

/** The price stream, answered in the browser. The page calls back at once, so `now.price` can change during a test. */
export const stream = (page: Page, now: { price?: number } = {}) =>
  page.route("**/api/price", (route) =>
    now.price
      ? route.fulfill({
          contentType: "text/event-stream",
          body: 'retry: 200\n\ndata: {"price":' + now.price + ',"age":0}\n\n',
        })
      : route.abort(),
  );

/** Live reads start switched off on the test servers. One tap turns them on for every block. */
export async function goLive(page: Page) {
  await stream(page);
  await page.route("**/api/market", (route) =>
    route.fulfill({ status: 502, json: { message: "The market source did not respond." } }),
  );
  await page.locator(".canvas-live").click();
}

export async function hold(page: Page, wait = 5000) {
  const button = page.getByRole("button", { name: "Giữ để ký" });
  await expect(button).toBeEnabled({ timeout: wait });
  const box = (await button.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.waitForTimeout(1300);
  await page.mouse.up();
}

export const swap = (asset: string, amount = 100) => ({
  id: "order",
  type: "swap",
  title: "Lệnh " + asset,
  wide: false,
  side: "buy",
  asset,
  pay: "USDC",
  amount,
});
