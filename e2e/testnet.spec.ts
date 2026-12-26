import { expect, test } from "@playwright/test";
import { PENDING_KEY, savePending } from "../src/lib/stellar/pending";
import { PUBLIC_RECORDS } from "../scripts/public-records";

test.use({ viewport: { width: 960, height: 760 }, deviceScaleFactor: 1 });

test("starts separately, only contacts Testnet after an explicit action and blocks malformed G addresses", async ({ page }) => {
  const external: string[] = [];
  const errors: string[] = [];
  page.on("request", r => { if (!r.url().startsWith("http://127.0.0.1:3411/")) external.push(r.url()); });
  page.on("pageerror", e => errors.push(e.message));
  await page.goto("/payments");
  await page.getByRole("link", { name: "Try Testnet" }).click();
  await expect(page).toHaveURL(/\/testnet$/);
  await expect(page.getByRole("heading")).toContainText("Try a payout");
  await page.screenshot({ path: ".artifacts/testnet.png", fullPage: true });
  await page.getByRole("button", { name: "Use Varial" }).click();
  await expect(page.getByRole("textbox")).toHaveCount(3);
  for (const field of await page.getByRole("textbox").all()) await field.fill("Sinvalid");
  await page.getByRole("button", { name: "Connect Varial" }).click();
  await expect(page.locator("input:invalid")).toHaveCount(3);
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByRole("link", { name: "Back to sample" }).click();
  await expect(page.getByText("Sample data")).toBeVisible();
  expect(external).toEqual([]);
  expect(errors).toEqual([]);
});

test("never substitutes a sample when the Testnet RPC is unavailable", async ({ page }) => {
  await page.route("https://soroban-testnet.stellar.org/**", r => r.abort());
  await page.goto("/testnet");
  await page.getByRole("button", { name: "Create test wallets" }).click();
  await expect(page.locator("main [role=alert]")).toContainText("Could not verify");
  await expect(page.locator(".flow")).toHaveCount(0);
  expect(await page.evaluate(k => localStorage.getItem(k), PENDING_KEY)).toBe(null);
});

test("does not replace a damaged pending record", async ({ page }) => {
  await page.goto("/sign");
  await page.evaluate(k => localStorage.setItem(k, "broken"), PENDING_KEY);
  await page.goto("/testnet");
  await expect(page.getByRole("heading")).toHaveText("Payment history is unavailable.");
  await expect(page.getByRole("button", { name: "Create test wallets" })).toHaveCount(0);
  await page.getByRole("button", { name: "Check again" }).click();
  expect(await page.evaluate(k => localStorage.getItem(k), PENDING_KEY)).toBe("broken");
});

test("a missing extension never falls back to disposable wallets", async ({ page }) => {
  await page.goto("/testnet");
  await page.getByRole("button", { name: "Use Varial" }).click();
  const { issuer, an, binh } = PUBLIC_RECORDS[0].spec.book;
  for (const [field, value] of Object.entries({ issuer, an, binh })) {
    await page.locator('input[name="' + field + '"]').fill(value);
  }
  await page.getByRole("button", { name: "Connect Varial" }).click();
  await expect(page.locator("main [role=alert]")).toContainText("Varial", { timeout: 12_000 });
  await expect(page.locator(".flow")).toHaveCount(0);
});

test("a pending payment in another tab suspends setup and survives loss of connectivity", async ({ page, context }) => {
  const sample = PUBLIC_RECORDS[2];
  let journal = "";
  savePending({
    getItem: () => journal || null,
    setItem: (_, data) => { journal = data; },
    removeItem: () => { journal = ""; },
  }, sample);
  const calls: string[] = [];
  await page.route("https://soroban-testnet.stellar.org/**", route => {
    calls.push(route.request().postDataJSON().method);
    return route.abort();
  });
  await page.goto("/testnet");
  await expect(page.getByRole("button", { name: "Create test wallets" })).toBeVisible();
  const second = await context.newPage();
  await second.goto("/sign");
  await second.evaluate(([key, value]) => localStorage.setItem(key, value), [PENDING_KEY, journal]);
  await expect(page.getByRole("heading")).toHaveText("Payment status is unconfirmed.");
  await expect(page.getByText(sample.hash)).toBeVisible();
  await expect(page.getByRole("button", { name: "Create test wallets" })).toHaveCount(0);
  await expect(page.getByText("Paid", { exact: true })).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Check again" }).click();
  await expect(page.getByRole("heading")).toHaveText("Payment status is unconfirmed.");
  expect(await page.evaluate(k => localStorage.getItem(k), PENDING_KEY)).toBe(journal);
  expect(calls).toEqual(["getNetwork","getNetwork","getNetwork"]);
  await second.close();
});
