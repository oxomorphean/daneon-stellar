import { expect, test, type Page } from "@playwright/test";
import { PENDING_KEY } from "../src/lib/stellar/pending";
import { readSnapshot } from "../src/lib/stellar/read";
import { units } from "../src/lib/payments/amount";

test.skip(process.env.LIVE_STELLAR_TESTNET !== "1", "Only the explicit public Testnet integration run creates accounts.");
test.use({ viewport: { width: 960, height: 830 }, deviceScaleFactor: 1 });

async function capture(page: Page, name: string) {
  await page.screenshot({ path: ".artifacts/live-" + name + ".png", fullPage: true });
}

test("new wallets, two operations, one signed hash and a receipt after reload", async ({ page }) => {
  test.setTimeout(180_000);
  const errors: string[] = [];
  let submissions = 0;
  page.on("pageerror", e => errors.push(e.message.substring(0, 150)));
  page.on("requestfailed", r => console.log(new URL(r.url()).hostname, r.failure()?.errorText));
  page.on("request", r => {
    if (r.url().startsWith("https://soroban-testnet.stellar.org") && r.method() === "POST" &&
      r.postDataJSON()?.method === "sendTransaction") submissions++;
  });
  const heading = page.getByRole("heading");
  const action = (name: string) => page.getByRole("button", { name, exact: true });
  const error = page.locator("main [role=alert]");
  await page.goto("/testnet");
  await action("Create test wallets").click();
  await expect(page.locator(".flow").or(error)).toBeVisible({ timeout: 100_000 });
  await expect(error).toHaveCount(0);
  await expect(heading).toHaveText("Bình can only receive 250 DUSD.");
  await expect(action("Review transaction")).toHaveCount(0);
  await expect(page.locator(".meta")).toContainText("Ledger");
  await capture(page, "blocked");
  await action("What if Bình gets 250?").click();
  await action("Apply to draft").click();
  await action("Review transaction").click();
  await expect(heading).toContainText("Review 750 DUSD", { timeout: 25_000 });
  const sign = action("Sign and send on Testnet");
  await expect(sign).toBeDisabled();
  const expected = await page.locator(".list > div:last-child dd").innerText();
  expect(expected).toMatch(/^[0-9a-f]{64}$/);
  await capture(page, "review");
  await page.getByRole("checkbox").check();
  await sign.dblclick();
  await expect(heading).toContainText(/Checking the transaction|Both payments went through/, { timeout: 45_000 });
  const stored = await page.evaluate(k => localStorage.getItem(k), PENDING_KEY);
  expect(stored).toBeTruthy();
  const pending = JSON.parse(stored!);
  expect(pending.hash).toBe(expected);
  expect(Object.keys(pending).sort()).toEqual(["book","expires","hash","network","plan","sequence"]);
  expect(pending.plan).toEqual({ an: "500", binh: "250", reserve: "200" });
  console.log("Public browser transaction", expected);
  await page.reload();
  await expect(heading).toHaveText("Both payments went through.", { timeout: 45_000 });
  await expect(page.locator(".balance")).toHaveText("750 DUSD");
  await expect(page.getByText("Paid", { exact: true })).toHaveCount(2);
  await expect(page.getByRole("link", { name: "View transaction" })).toHaveAttribute("href",
    "https://horizon-testnet.stellar.org/transactions/" + expected);
  await capture(page, "receipt");
  const snapshot = await readSnapshot(pending.book);
  expect(snapshot.source?.line?.balance).toBe(units("250"));
  expect(snapshot.an?.line?.balance).toBe(units("500"));
  expect(snapshot.binh?.line?.balance).toBe(units("250"));
  expect(submissions).toBe(2); // setup + one payment, even with double-click and reload
  expect(errors).toEqual([]);
  await action("Finish session").click();
  await expect(action("Create test wallets")).toBeVisible();
  expect(await page.evaluate(k => localStorage.getItem(k), PENDING_KEY)).toBeNull();
});
