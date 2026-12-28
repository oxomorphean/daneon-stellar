import { expect, test } from "@playwright/test";
import { home } from "./board";

/** What a judge without any wallet does: open the page, take a throwaway Testnet wallet, run a strategy for real, then get out of it. */
test.skip(
  process.env.LIVE_STELLAR_TESTNET !== "1",
  "Only the explicit public Testnet run signs transactions.",
);

test.use({ locale: "vi-VN" });

const horizon = async (path: string) =>
  (await fetch("https://horizon-testnet.stellar.org" + path)).json();

test("signs a whole strategy and closes the loan with a throwaway wallet", async ({ page }) => {
  test.setTimeout(280_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Hedge XLM", exact: true }).click();
  const run = page.locator(".run"),
    sign = run.getByRole("button", { name: "Ký", exact: true }),
    over = run.getByText("Hoàn tất 5/5");
  await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
  await expect(run.locator(".progress li")).toHaveText([
    /Mở ví thử/,
    /Đọc giá Testnet/,
    /Chuẩn bị chữ ký đầu tiên/,
  ]);
  await page.screenshot({ path: ".artifacts/trial-opening.png" });
  // One press leads all the way to the first signature.
  await expect(sign).toBeVisible({ timeout: 60_000 });
  await expect(run).toContainText("Chữ ký 1/3");
  await expect(run).toContainText("Ví thử · Testnet");
  await expect(page.locator(".strat-note")).toContainText("Blend");
  await page.screenshot({ path: ".artifacts/trial-ready.png" });
  await run.getByRole("button", { name: "Hủy" }).click();
  await page.getByRole("button", { name: "Chi tiết" }).click();
  await page.getByRole("button", { name: "Chạy thử, không ký" }).click();
  await expect(page.locator(".run-log")).toContainText("Chạy thử trên Testnet", {
    timeout: 45_000,
  });
  await expect(page.locator(".run-log li")).toHaveCount(5);
  await page.screenshot({ path: ".artifacts/trial-dry.png" });
  await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
  while (true) {
    await expect(sign.or(over)).toBeVisible({ timeout: 60_000 });
    if (await over.isVisible()) break;
    await sign.click();
    await expect(sign).toBeHidden();
  }
  await expect(page.locator(".run-log a")).toHaveCount(5);
  await page.screenshot({ path: ".artifacts/trial-done.png" });
  await run.getByRole("button", { name: "Vị thế" }).click();
  const panel = page.getByRole("region", { name: "Vị thế Testnet" });
  await expect(panel.getByTestId("positions-health")).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: ".artifacts/trial-positions.png" });
  await panel.getByRole("button", { name: "Trả nợ XLM" }).click();
  await panel.getByRole("button", { name: "Tất cả" }).click();
  await expect(panel.getByRole("button", { name: "Ký", exact: true })).toBeVisible({
    timeout: 45_000,
  });
  await page.screenshot({ path: ".artifacts/trial-repay.png" });
  await panel.getByRole("button", { name: "Ký", exact: true }).click();
  await expect(panel).toContainText("Đã xong", { timeout: 60_000 });
  const hash = (await panel.getByRole("link").first().getAttribute("href"))!.split("/").pop()!;
  console.log("Testnet repay", hash);
  await expect(async () =>
    expect((await horizon("/transactions/" + hash)).successful).toBe(true),
  ).toPass({ timeout: 15_000 });
});

test("funds a USDC strategy from test XLM, at the size Testnet can sell", async ({ page }) => {
  test.setTimeout(200_000);
  const leg = (id: string, kind: string, from: string, share: number) => ({
    id,
    kind,
    from: [{ id: from, share }],
  });
  await page.route("**/api/canvas", (route) =>
    route.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          {
            type: "put",
            block: {
              id: "short",
              type: "strategy",
              title: "Short XLM",
              wide: true,
              amount: 1000,
              asset: "USDC",
              shock: -30,
              days: 30,
              show: ["numbers", "graph"],
              legs: [
                leg("lend", "supply", "wallet", 70),
                leg("loan", "borrow", "lend", 45),
                leg("sell", "buy", "loan", 100),
                leg("cash", "keep", "wallet", 30),
              ],
            },
          },
          { type: "done" },
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
    }),
  );
  await page.goto(home);
  await page.locator("#ask").fill("XLM sẽ giảm, tôi có 1,000 USDC");
  await page.locator("#ask").press("Enter");
  const run = page.locator(".run"),
    sign = run.getByRole("button", { name: "Ký", exact: true }),
    over = run.getByText("Hoàn tất 4/4");
  await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
  const lower = run.getByRole("button", { name: /^Giảm vốn còn/ });
  await expect(lower).toBeVisible({ timeout: 60_000 });
  const most = Number((await lower.innerText()).replace(/[^\d.]/g, ""));
  await page.screenshot({ path: ".artifacts/trial-short.png" });
  await lower.click();
  await expect(sign).toBeVisible({ timeout: 60_000 });
  await expect(run).toContainText("Chữ ký 1/2");
  const hash = (await run.locator(".run-sign").getByRole("link").getAttribute("href"))!
    .split("/")
    .pop()!;
  await page.screenshot({ path: ".artifacts/trial-funded.png" });
  while (true) {
    await expect(sign.or(over)).toBeVisible({ timeout: 60_000 });
    if (await over.isVisible()) break;
    await sign.click();
    await expect(sign).toBeHidden();
  }
  console.log("Testnet swap", hash, "for", most, "USDC");
  await expect(async () => {
    const {
      _embedded: { records },
    } = await horizon("/transactions/" + hash + "/operations");
    expect(records).toMatchObject([
      { type: "change_trust" },
      { type: "path_payment_strict_receive", transaction_successful: true },
    ]);
    expect(Number(records[1].amount)).toBe(most);
  }).toPass({ timeout: 15_000 });
});

test("signs an exit from USDY, and the ledger refuses the same sale in one go", async ({
  page,
}) => {
  test.setTimeout(150_000);
  await page.goto("/");
  await page.getByRole("button", { name: "Thoát USDY", exact: true }).click();
  await page.locator(".canvas-live").click();
  await page
    .getByRole("group", { name: "Thử tiếp" })
    .getByRole("button", { name: "Phần còn lại thì sao?" })
    .click();
  const row = page.getByRole("region", { name: "Ký trên Testnet" }),
    sign = row.getByRole("button", { name: "Ký", exact: true }),
    hashOf = async (at: number) =>
      (await row.getByRole("link").nth(at).getAttribute("href"))!.split("/").pop()!;
  await row.getByRole("button", { name: "Ký thật trên Testnet" }).click({ timeout: 45_000 });
  // The copy reports each part as it is done, with its transaction.
  await expect(row.locator(".progress li")).toHaveCount(3);
  await expect(row.locator(".progress a")).toHaveCount(1, { timeout: 60_000 });
  await page.screenshot({ path: ".artifacts/trial-copying.png" });
  await expect(sign).toBeEnabled({ timeout: 80_000 });
  await row.getByRole("button", { name: "Thử bán hết một lần" }).click();
  await expect(row).toContainText("sổ cái từ chối", { timeout: 45_000 });
  await sign.click();
  await expect(row).toContainText("Xong, một giao dịch", { timeout: 45_000 });
  const refused = await hashOf(0),
    hash = await hashOf(1);
  console.log("Testnet exit", hash, "refused", refused);
  await expect(async () => {
    const [good, bad] = await Promise.all([
      horizon("/transactions/" + hash),
      horizon("/transactions/" + refused),
    ]);
    expect(good).toMatchObject({ successful: true, operation_count: 2 });
    expect(good.signatures).toHaveLength(1);
    expect(bad.successful).toBe(false);
  }).toPass({ timeout: 20_000 });
});
