import { expect, test } from "@playwright/test";
import { PUBLIC_RECORDS } from "../scripts/public-records";
import { PENDING_KEY, savePending } from "../src/lib/stellar/pending";

test.skip(process.env.CHECK_PUBLIC_RECEIPTS !== "1", "Opt-in read-only verification during Testnet retention.");

for (const record of [PUBLIC_RECORDS[0], PUBLIC_RECORDS[2]]) {
  test("checks an existing public transaction by hash at ledger " + record.ledger, async ({ page }) => {
    test.setTimeout(60_000);
    let journal = "";
    savePending({
      getItem: () => journal || null, setItem: (_k, value) => { journal = value; }, removeItem: () => { journal = ""; },
    }, record);
    const methods: string[] = [];
    await page.route("https://soroban-testnet.stellar.org/**", async route => {
      const request = route.request();
      const rpc = request.postDataJSON();
      methods.push(rpc.method);
      if (!["getNetwork","getTransaction"].includes(rpc.method)) return route.abort();
      if (rpc.method === "getTransaction") expect(rpc.params.hash).toBe(record.hash);
      await route.continue();
    });
    await page.goto("/studio");
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [PENDING_KEY, journal]);
    await page.goto("/testnet");
    const success = record.status === "SUCCESS";
    await expect(page.getByRole("heading")).toHaveText(success ? "Both payments went through." : "Neither payment went through.",
      { timeout: 30_000 });
    await expect(page.locator(".balance")).toHaveText(success ? "750 DUSD" : "800 DUSD");
    await expect(page.locator(".recipient .status")).toHaveText(success ? ["Paid","Paid"] : ["Not paid", "Not paid"]);
    await expect(page.getByText("0.00002 XLM")).toBeVisible();
    await expect(page.getByText(record.hash)).toBeVisible();
    if (!success) await expect(page.getByText(/Bình could not receive 300 DUSD/)).toBeVisible();
    expect(methods).toContain("getTransaction");
    expect(methods).not.toContain("sendTransaction");
    await page.setViewportSize({ width: 960, height: 830 });
    await page.screenshot({ path: ".artifacts/verified-" + record.ledger + ".png", fullPage: true });
    await page.setViewportSize({ width: 320, height: 720 });
    await page.getByText("View accounts and issuer").click();
    if (!success) await expect(page.getByText(/paymentLineFull/)).toBeVisible();
    await expect(page.getByText(record.spec.book.an)).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBe(320);
    await page.screenshot({ path: ".artifacts/verified-mobile-" + record.ledger + ".png", fullPage: true });
    await page.getByRole("button", { name: "Finish session" }).click();
    await expect(page.getByRole("button", { name: "Create test wallets" })).toBeVisible();
  });
}
