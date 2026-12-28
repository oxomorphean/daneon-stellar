import { expect, test, type Page } from "@playwright/test";
import { DEMO_KEY } from "../src/lib/demo/storage";
import { draw, goLive, hold, home, rehearsal, swap } from "./board";
import { fakeTestnet } from "./testnet";

const address = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
test.skip(process.env.LIVE_AI === "1" || process.env.LIVE_MARKETS === "1", "Uses mocked answers");
test.use({ locale: "vi-VN" });

async function market(page: Page) {
  await page.route("**/api/trade", (route) => {
    const ask = route.request().postDataJSON(),
      at = Date.now();
    if (ask.kind === "quote")
      return route.fulfill({
        json: { at, received: (Number(ask.amount) * 10).toFixed(1), via: [], impact: 0.1 },
      });
    return route.fulfill({ status: 502, json: { message: "The market source did not respond." } });
  });
}

/** Answers the SDK the way the extension does, so its real code runs. */
async function fakeExtension(page: Page, network: "testnet" | "mainnet", decline = false) {
  await page.addInitScript(
    ({ address, network, decline }) =>
      addEventListener("message", (event) => {
        if (event.data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        const refused = decline && event.data.type === "REQUEST_ACCESS";
        postMessage(
          {
            source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
            messagedId: event.data.messageId,
            isConnected: true,
            isAllowed: true,
            publicKey: refused ? "" : address,
            ...(refused && { apiError: { code: -4, message: "declined" } }),
            networkDetails: {
              network: network.toUpperCase(),
              networkUrl: "",
              networkPassphrase:
                network === "testnet"
                  ? "Test SDF Network ; September 2015"
                  : "Public Global Stellar Network ; September 2015",
            },
          },
          location.origin,
        );
      }),
    { address, network, decline },
  );
}

const wallet = (page: Page) => page.locator(".account");

async function connect(page: Page, label = "Kết nối ví diễn tập") {
  await wallet(page).locator("summary").click();
  await wallet(page).getByRole("button", { name: label }).click();
}

async function review(page: Page, outcome?: string) {
  await page.getByRole("button", { name: "Mua XLM", exact: true }).click();
  if (outcome)
    await page
      .getByRole("combobox", { name: "Tình huống diễn tập" })
      .selectOption({ label: outcome });
}

/** A buy order for XLM on the canvas. */
async function order(page: Page, at = rehearsal) {
  await market(page);
  await draw(page, at, swap("XLM"));
  await goLive(page);
  await expect(page.getByRole("button", { name: "Mua XLM", exact: true })).toBeEnabled();
}

const stored = (page: Page) => page.evaluate((key) => localStorage.getItem(key), DEMO_KEY);

test.describe("The wallet button", () => {
  test("says when the extension is missing or declines", async ({ page }) => {
    await page.goto(home);
    await connect(page, "Kết nối Varial");
    await expect(wallet(page).getByRole("alert")).toContainText("Chưa thấy Varial", {
      timeout: 9000,
    });
    await fakeExtension(page, "testnet", true);
    await page.reload();
    await connect(page, "Kết nối Varial");
    await expect(wallet(page).getByRole("alert")).toContainText("từ chối kết nối");
  });
  test("connects, survives a reload, and keeps a Mainnet wallet away from signing", async ({
    page,
  }) => {
    await fakeExtension(page, "mainnet");
    await order(page, home);
    await connect(page, "Kết nối Varial");
    await expect(wallet(page).locator("summary")).toHaveText("GA5Z…KZVN");
    await expect(wallet(page)).toContainText("Mainnet");
    await expect(wallet(page).getByRole("radio", { name: "Ví này" })).toBeDisabled();
    await expect(wallet(page)).toContainText("Chuyển Varial sang Testnet để ký");
    await page.reload();
    await expect(wallet(page).locator("summary")).toHaveText("GA5Z…KZVN");
    await order(page, home);
    await review(page);
    await expect(page.getByRole("dialog")).toContainText("Demo, chưa gửi lên mạng");
    await page.getByRole("button", { name: "Quay lại" }).click();
    await wallet(page).locator("summary").click();
    await wallet(page).getByRole("button", { name: "Ngắt kết nối" }).click();
    await expect(wallet(page).locator("summary")).toHaveText("Kết nối ví");
    await page.reload();
    await expect(wallet(page).locator("summary")).toHaveText("Kết nối ví");
  });
});

test("tells someone’s own wallet the most it covers, and never swaps in it", async ({ page }) => {
  await fakeExtension(page, "testnet");
  const sent = await fakeTestnet(page, 12.5),
    leg = (id: string, kind: string) => ({ id, kind, from: [{ id: "wallet", share: 100 }] });
  await draw(page, home, {
    id: "lend",
    type: "strategy",
    title: "Gửi USDC",
    wide: true,
    amount: 1000,
    asset: "USDC",
    shock: 0,
    days: 30,
    show: ["numbers", "graph"],
    legs: [leg("lend", "supply")],
  });
  await connect(page, "Kết nối Varial");
  await expect(wallet(page).locator("summary")).toHaveText("GA5Z…KZVN");
  await page.keyboard.press("Escape");
  const run = page.locator(".run");
  await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
  await expect(run.getByRole("alert")).toContainText("Ví này chỉ đủ cho vốn 12 USDC", {
    timeout: 20_000,
  });
  await expect(run).not.toContainText("Đổi XLM thử");
  await run.getByRole("button", { name: "Giảm vốn còn 12 USDC" }).click();
  await expect(run).toContainText("vốn 12 USDC");
  // Blend is out of reach here, so it stops at the first signature with nothing sent.
  await expect(run.getByRole("alert")).toBeVisible({ timeout: 20_000 });
  await expect(run.getByRole("alert")).not.toContainText("Giảm vốn");
  expect(sent).toHaveLength(0);
});

test.describe("Signing, rehearsed", () => {
  test("walks a swap from wallet to receipt and never calls it real", async ({ page }) => {
    await order(page);
    await connect(page);
    await expect(wallet(page)).toContainText("Diễn tập");
    await page.keyboard.press("Escape");
    await expect(page.locator(".ticket")).toContainText("Có 2,500 USDC");
    await review(page);
    const dialog = page.getByRole("dialog");
    await expect(dialog).toContainText("995 XLM");
    await expect(dialog).toContainText("0.0001 XLM");
    await expect(dialog).toContainText(/Còn hiệu lực[12]:\d\d/);
    await hold(page);
    await expect(dialog.getByRole("heading")).toHaveText("Mở ví để ký");
    await expect(dialog.getByRole("heading")).toHaveText("Đang xác nhận");
    await expect(dialog.getByRole("button")).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(dialog.getByRole("heading")).toHaveText("Đã đổi xong");
    await expect(dialog).toContainText("Nhận ít nhất995 XLM");
    await expect(dialog).toContainText("Mã diễn tập");
    await expect(dialog.getByRole("link")).toHaveCount(0);
    expect(await stored(page)).toBeNull();
    await dialog.getByRole("button", { name: "Xong" }).click();
    await expect(dialog).toHaveCount(0);
  });
  test("explains each refusal and lets the person try again", async ({ page }) => {
    test.setTimeout(60_000);
    await order(page);
    await connect(page);
    await page.keyboard.press("Escape");
    const alert = page.getByRole("dialog").getByRole("alert");
    for (const [outcome, words] of [
      ["Từ chối ký", "Bạn đã từ chối ký"],
      ["Stellar từ chối", "Stellar đã từ chối"],
      ["Hết hạn", "đã hết hạn"],
    ]) {
      await review(page, outcome);
      await hold(page);
      await expect(alert).toContainText(words);
      await page.getByRole("button", { name: "Kiểm tra lại" }).click();
      await expect(page.getByRole("button", { name: "Giữ để ký" })).toBeEnabled();
      await page.getByRole("button", { name: "Quay lại" }).click();
    }
    for (const [outcome, words] of [
      ["Giá đổi", "giá đã đổi"],
      ["Thiếu số dư", "không đủ số dư"],
      ["Chưa mở token", "chưa mở nhận token"],
    ]) {
      await review(page, outcome);
      // The first look may already be ready. Closing and reopening reads the chosen outcome.
      await page.getByRole("button", { name: "Quay lại" }).click();
      await review(page);
      await expect(alert).toContainText(words);
      await expect(page.getByRole("button", { name: "Giữ để ký" })).toHaveCount(0);
      await page.getByRole("button", { name: "Quay lại" }).click();
    }
  });
  test("never offers a second signature while a result is unknown", async ({ page }) => {
    await order(page);
    await connect(page);
    await page.keyboard.press("Escape");
    await review(page, "Mất kết quả");
    await hold(page);
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading")).toHaveText("Chưa rõ kết quả");
    await dialog.getByRole("button", { name: "Đóng" }).click();
    await review(page);
    await expect(dialog.getByRole("alert")).toContainText("Đừng ký lại");
    await expect(dialog.getByRole("button", { name: "Giữ để ký" })).toHaveCount(0);
    await dialog.getByRole("button", { name: "Kiểm tra trạng thái" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Vẫn chưa có kết quả");
    await dialog.getByRole("button", { name: "Kiểm tra trạng thái" }).click();
    await expect(dialog.getByRole("alert")).toContainText("Lệnh trước đã được ghi");
    await dialog.getByRole("button", { name: "Kiểm tra lại" }).click();
    await expect(dialog.getByRole("button", { name: "Giữ để ký" })).toBeEnabled();
  });
  test("signs a plan with the connected wallet, and leaves the demo wallet one tap away", async ({
    page,
  }) => {
    await draw(page, rehearsal, {
      id: "plan",
      type: "plan",
      title: "Gửi Blend",
      wide: true,
      capital: "500",
      asset: "USDC",
      steps: [{ parent: 0, kind: "lend", size: "100%", target: "Blend", rate: "6", term: "90" }],
    });
    await page.getByRole("button", { name: "Xem lại và ký" }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("radio", { name: /Diễn tập Testnet/ }).check({ force: true });
    await dialog.getByRole("button", { name: "Kết nối ví" }).click();
    await dialog.getByRole("button", { name: "Ký và gửi" }).click();
    await expect(dialog.getByRole("heading", { name: "Đã hoàn tất" })).toBeVisible({
      timeout: 15_000,
    });
    await expect(dialog).toContainText("Mã diễn tập");
    expect(await stored(page)).toBeNull();
    await dialog.getByRole("button", { name: "Xong" }).click();
    await order(page);
    await connect(page);
    await wallet(page).getByRole("radio", { name: "Ví demo" }).check({ force: true });
    await page.keyboard.press("Escape");
    await review(page);
    await expect(page.getByRole("dialog")).toContainText("Demo, chưa gửi lên mạng");
  });
  for (const width of [360, 390, 768, 1280, 1440])
    test(`fits the wallet menu and review at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 740 : 860 });
      await order(page);
      await connect(page);
      const inside = (selector: string) =>
        page.locator(selector).evaluate((el) => {
          const r = el.getBoundingClientRect();
          return r.left >= 0 && r.right <= innerWidth && el.scrollWidth <= el.clientWidth + 1;
        });
      expect(await inside(".account > div")).toBe(true);
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
      await page.keyboard.press("Escape");
      await expect(page.locator(".account > div")).toBeHidden();
      await review(page);
      await expect(page.getByRole("button", { name: "Giữ để ký" })).toBeInViewport({ ratio: 1 });
      expect(await inside(".review")).toBe(true);
      expect(
        await page
          .locator(".review-actions")
          .evaluate((el) =>
            [...el.querySelectorAll("button")].every(
              (b) => b.getBoundingClientRect().right <= el.getBoundingClientRect().right + 1,
            ),
          ),
      ).toBe(true);
    });
});
