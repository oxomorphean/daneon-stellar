import { expect, test, type Page } from "@playwright/test";
import { DEMO_KEY } from "../src/lib/demo/storage";
import { draw as put, home } from "./board";

/** Signing a plan the AI drew, without leaving the canvas. */
type Row = [
  kind: string,
  size: string,
  target?: string,
  rate?: string,
  term?: string,
  parent?: number,
];

const plan = (capital: string, ...rows: Row[]) => ({
  id: "plan",
  type: "plan",
  title: "Kế hoạch",
  wide: true,
  capital,
  asset: "USDC",
  steps: rows.map(([kind, size, target = "", rate = "", term = "", parent = 0]) => ({
    kind,
    size,
    target,
    rate,
    term,
    parent,
  })),
});

const payout = plan(
  "1000",
  ["pay", "300", "An"],
  ["pay", "250", "Bình"],
  ["swap", "25%", "XLM", "4"],
  ["reserve", "rest"],
);

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const stored = (page: Page) => page.evaluate((k) => localStorage.getItem(k), DEMO_KEY);
const block = (page: Page) => page.locator("#block-plan");
const draw = (page: Page, value: object) => put(page, home, value);

test.describe("Signing a plan on the canvas", () => {
  test.use({ locale: "vi-VN" });
  test.skip(process.env.LIVE_AI === "1" || process.env.LIVE_MARKETS === "1", "Uses mocked answers");

  test("reviews one signature, records the exact receipt and shows it in the portfolio", async ({
    page,
  }) => {
    await draw(page, payout);
    await button(page, "Xem lại và ký").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("heading", { name: "Kiểm tra trước khi ký" })).toBeFocused();
    await expect(dialog).toContainText("Gộp một giao dịch trên Stellar");
    await expect(dialog.locator("tbody tr").first().locator("td")).toHaveText(["1,000", "200"]);
    expect(await stored(page)).toBeNull();
    await button(page, "Ký bằng ví demo").click();
    await expect(dialog.getByRole("heading", { name: "Đã hoàn tất" })).toBeVisible();
    await expect(dialog.locator('.pay-row[data-state="done"]')).toHaveCount(3);
    await expect(dialog).toContainText("không có mã giao dịch trên mạng");
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await button(page, "Xem vị thế").click();
    await expect(page).toHaveURL(/\/portfolio$/);
    await expect(page.locator(".holdings").first()).toContainText("1,000");
  });

  test("pauses safely and continues from the recorded step", async ({ page }) => {
    await draw(page, payout);
    await button(page, "Xem lại và ký").click();
    await button(page, "Ký bằng ví demo").click();
    await expect(page.locator('.pay-row[data-state="done"]')).toHaveCount(1);
    await button(page, "Tạm dừng").click();
    await expect(button(page, "Tiếp tục bằng ví demo")).toBeEnabled();
    const saved = await stored(page);
    await page.keyboard.press("Escape");
    await button(page, "Xem lại và ký").click();
    expect(await stored(page)).toBe(saved);
    await button(page, "Tiếp tục bằng ví demo").click();
    await expect(page.getByRole("heading", { name: "Đã hoàn tất" })).toBeVisible();
    await button(page, "Xong").click();
    await button(page, "Xem biên nhận").click();
    await expect(page.getByRole("heading", { name: "Đã hoàn tất" })).toBeVisible();
  });

  test("a failed write keeps the first receipt and allows an exact retry", async ({ page }) => {
    await page.addInitScript((key) => {
      const write = Storage.prototype.setItem;
      let count = 0;
      Storage.prototype.setItem = function (k, v) {
        if (k === key && ++count === 2)
          throw new DOMException("Storage full", "QuotaExceededError");
        return write.call(this, k, v);
      };
    }, DEMO_KEY);
    await draw(page, payout);
    await button(page, "Xem lại và ký").click();
    await button(page, "Ký bằng ví demo").click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.getByRole("alert")).toBeVisible();
    await expect(dialog.locator('.pay-row[data-state="done"]')).toHaveCount(1);
    await button(page, "Tiếp tục bằng ví demo").click();
    await expect(dialog.getByRole("heading", { name: "Đã hoàn tất" })).toBeVisible();
    await expect(dialog.locator('.pay-row[data-state="done"]')).toHaveCount(3);
  });

  test("says when the wallet is short, busy or damaged, with one way forward", async ({ page }) => {
    await draw(page, plan("1200", ["pay", "300", "An"], ["reserve", "rest"]));
    await expect(block(page).getByRole("alert")).toContainText("1,000 USDC");
    await button(page, "Xem lại và ký").click();
    await expect(button(page, "Ký bằng ví demo")).toBeDisabled();
    await page.keyboard.press("Escape");
    await page.evaluate((k) => localStorage.setItem(k, '{"version":0}'), DEMO_KEY);
    await draw(page, payout);
    await expect(block(page).getByRole("alert")).toBeVisible();
    expect(await stored(page)).toBe('{"version":0}');
    await block(page)
      .getByRole("button", { name: /Làm mới ví/ })
      .click();
    await expect(block(page).getByRole("alert")).toHaveCount(0);
    await button(page, "Xem lại và ký").click();
    await button(page, "Ký bằng ví demo").click();
    await expect(page.locator('.pay-row[data-state="done"]')).toHaveCount(1);
    await button(page, "Tạm dừng").click();
    await draw(page, plan("100", ["pay", "50", "An"], ["reserve", "rest"]));
    await expect(block(page).getByRole("alert")).toContainText("lượt đang dở");
    await block(page).getByRole("button", { name: "Đóng lượt đó" }).click();
    await expect(block(page).getByRole("alert")).toHaveCount(0);
  });

  test("keeps Blend steps in a signature of their own", async ({ page }) => {
    await draw(
      page,
      plan(
        "1000",
        ["lend", "100%", "Blend", "5", "180"],
        ["borrow", "25%", "Blend", "8", "90", 1],
        ["swap", "100%", "XLM", "4", "", 2],
      ),
    );
    await button(page, "Xem lại và ký").click();
    await expect(page.locator(".pay-group h3")).toHaveText(["Chữ ký 1", "Chữ ký 2"]);
  });

  for (const width of [320, 390, 768, 1440])
    test(`fits the plan and its review at ${width}px`, async ({ page }) => {
      await page.setViewportSize({ width, height: width < 700 ? 740 : 900 });
      await draw(page, payout);
      const wide = () =>
        page.evaluate(() =>
          [
            ...document.querySelectorAll<HTMLElement>(
              "html,body,#block-plan,.pay,.pay-body,.pay-group,.pay-actions",
            ),
          ]
            .filter((el) => el.scrollWidth > el.clientWidth + 1)
            .map((el) => el.className || el.tagName),
        );
      expect(await wide()).toEqual([]);
      await button(page, "Xem lại và ký").click();
      await expect(button(page, "Ký bằng ví demo")).toBeInViewport({ ratio: 1 });
      expect(await wide()).toEqual([]);
    });
});
