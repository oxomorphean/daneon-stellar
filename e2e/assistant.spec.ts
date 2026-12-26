import { expect, test } from "@playwright/test";

test("an answer received after an edit is discarded, and an invented amount is never applied", async ({ page }) => {
  let release: () => void = () => {};
  const pending = new Promise<void>(resolve => { release = resolve; });
  let count = 0;
  await page.route("**/api/intent", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { modelAvailable: true } });
    if (++count === 1) await pending;
    await route.fulfill({ json: { engine: "model", intent: { kind: "preview", amounts: { binh: "220" } } } });
  });
  await page.goto("/payments");
  await page.getByRole("button", { name: "Edit" }).click();
  const box = page.getByRole("textbox");
  await page.getByRole("checkbox").check();
  await box.fill("What if Bình gets 220?");
  await box.press("Enter");
  await expect.poll(() => count).toBe(1);
  await box.fill("What if Bình gets 250?");
  release();
  await box.press("Enter");
  await expect(page.locator("#composer-error")).toContainText("does not match");
  await expect(box).toHaveValue("What if Bình gets 250?");
  await expect(page.getByRole("button", { name: "Apply to draft" })).toHaveCount(0);
  await page.getByRole("checkbox").uncheck();
  await box.press("Enter");
  await expect(page.locator(".binh .payout")).toHaveText("250 DUSD");
  await page.getByRole("button", { name: "Keep original" }).click();
  await expect(page.locator(".binh .payout")).toHaveText("300 DUSD");
});

test("AI outage is visible and never silently switches engines", async ({ page }) => {
  let attempts = 0;
  await page.route("**/api/intent", async route => {
    if (route.request().method() === "GET") return route.fulfill({ json: { modelAvailable: true } });
    attempts++;
    await route.abort("timedout");
  });
  await page.goto("/payments");
  await page.getByRole("button", { name: "Edit" }).click();
  await page.getByRole("checkbox").check();
  const box = page.getByRole("textbox");
  await box.fill("My key " + "S".repeat(56));
  await box.press("Enter");
  await expect(page.locator("#composer-error")).toContainText("secrets");
  expect(attempts).toBe(0);
  await box.fill("What if Bình gets 200?");
  await box.press("Enter");
  await expect(page.locator("#composer-error")).toContainText("AI did not");
  await expect(page.getByRole("checkbox")).toBeChecked();
  await expect(box).toHaveValue("What if Bình gets 200?");
  expect(attempts).toBe(1);
  await page.getByRole("button", { name: "Back to draft" }).click();
  await expect(page.locator(".binh .payout")).toHaveText("300 DUSD");
});

test("real local model routes a two-language conversation through the API", async ({ page }) => {
  test.skip(process.env.LIVE_LOCAL_MODEL !== "1", "Requires an explicit offline server on loopback port 3421.");
  test.setTimeout(90_000);
  const queries = [
    ["Pay An 500 DUSD and Bình 300 DUSD. Keep at least 200 DUSD.", "create", ""],
    ["Why is An on hold?", "explain", "limits"],
    ["What if Bình gets 250?", "preview", ""],
    ["Set Bình to 150.", "revise", ""],
    ["How much is left?", "explain", "balance"],
    ["Tại sao An cũng chưa được trả?", "explain", "limits"],
    ["Nếu đợt này trả Bình 250 thì sao?", "preview", ""],
    ["What is the fee?", "explain", "fees"],
    ["Pay An 210 and Bình 120. Keep 300.", "create", ""],
  ];
  await page.goto("/payments");
  for (const [text,kind,focus] of queries) {
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await page.getByRole("checkbox").check();
    const box = page.getByRole("textbox");
    await box.fill(text);
    const response = page.waitForResponse(r => r.url().endsWith("/api/intent") && r.request().method() === "POST");
    await box.press("Enter");
    const reply = await response;
    const data = await reply.json();
    expect(data, text).toMatchObject({ engine: "model", intent: { kind } });
    if (focus) expect(data.intent.focus).toBe(focus);
    if (kind === "preview" || kind === "revise" || text.startsWith("Pay An 210")) {
      await expect(page.getByRole("button", { name: "Apply to draft" })).toBeVisible();
      if (kind === "preview") await expect(page.locator(".binh .payout")).toHaveText("250 DUSD");
      await page.getByRole("button", { name: "Keep original" }).click();
    }
    await expect(page.locator(".binh .payout")).toHaveText("300 DUSD");
  }
});
