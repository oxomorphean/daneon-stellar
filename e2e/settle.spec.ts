import { expect, test, type Page } from "@playwright/test";
import { Keypair, Networks, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { draw, goLive, hold, home, swap } from "./board";

/** Real swaps on public Testnet from the canvas. A throwaway Friendbot key answers in place of the Varial extension. */
test.skip(
  process.env.LIVE_STELLAR_TESTNET !== "1",
  "Only the explicit public Testnet run signs transactions.",
);

test.use({ locale: "vi-VN" });

async function extension(page: Page, key: Keypair) {
  await page.exposeFunction("signForTest", (xdr: string) => {
    const tx = TransactionBuilder.fromXdr(xdr, Networks.TESTNET);
    tx.sign(key);
    return tx.toXdr();
  });
  await page.addInitScript(
    ({ address, passphrase }) =>
      addEventListener("message", async (event) => {
        if (event.data?.source !== "FREIGHTER_EXTERNAL_MSG_REQUEST") return;
        const refuse =
          (window as unknown as { refuseOnce?: boolean }).refuseOnce &&
          event.data.type === "SUBMIT_TRANSACTION";
        if (refuse) {
          (window as unknown as { refuseOnce?: boolean }).refuseOnce = false;
          return postMessage(
            {
              source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
              messagedId: event.data.messageId,
              error: "declined",
              apiError: { code: -4, message: "declined" },
            },
            location.origin,
          );
        }
        const signed =
          event.data.type === "SUBMIT_TRANSACTION"
            ? await (
                window as unknown as { signForTest: (xdr: string) => Promise<string> }
              ).signForTest(event.data.transactionXdr)
            : undefined;
        postMessage(
          {
            source: "FREIGHTER_EXTERNAL_MSG_RESPONSE",
            messagedId: event.data.messageId,
            isConnected: true,
            isAllowed: true,
            publicKey: address,
            signedTransaction: signed,
            signerAddress: address,
            networkDetails: { network: "TESTNET", networkUrl: "", networkPassphrase: passphrase },
          },
          location.origin,
        );
      }),
    { address: key.publicKey(), passphrase: Networks.TESTNET },
  );
}

const sign = (page: Page) => hold(page, 30_000);

test("sells XLM, then buys it back, with real hashes", async ({ page }) => {
  test.setTimeout(150_000);
  const key = Keypair.random();
  expect((await fetch("https://friendbot.stellar.org/?addr=" + key.publicKey())).ok).toBe(true);
  // The page keeps its Mainnet quote. Signing must use Testnet's own.
  await page.route("**/api/trade", (route) => {
    const ask = route.request().postDataJSON();
    return ask.kind === "quote"
      ? route.fulfill({
          json: {
            at: Date.now(),
            received: (Number(ask.amount) * (ask.from === "XLM" ? 0.115 : 8.7)).toFixed(4),
            via: [],
            impact: 0.1,
          },
        })
      : route.fulfill({ status: 502, json: { message: "The market source did not respond." } });
  });
  await extension(page, key);
  await draw(page, home, swap("XLM"));
  await goLive(page);
  await page.locator(".account summary").click();
  await page.locator(".account").getByRole("button", { name: "Kết nối Varial" }).click();
  await expect(page.locator(".account")).toContainText("Testnet");
  await page.keyboard.press("Escape");
  const dialog = page.getByRole("dialog"),
    hashes: string[] = [];
  for (const [side, amount] of [
    ["Bán", "50"],
    ["Mua", "1"],
  ]) {
    await page.locator(".ticket .sides").getByRole("button", { name: side }).click();
    await page.locator(".ticket input[inputmode=decimal]").first().fill(amount);
    await page.getByRole("button", { name: side + " XLM", exact: true }).click();
    await expect(dialog).toContainText("Testnet, khác giá thị trường", { timeout: 30_000 });
    await page.screenshot({ path: ".artifacts/settle-" + side + "-review.png" });
    await sign(page);
    await expect(dialog).toContainText("Đã đổi xong", { timeout: 60_000 });
    await expect(dialog).toContainText("Đã nhận");
    const link = await dialog.getByRole("link", { name: /explorer/ }).getAttribute("href");
    expect(link).toMatch(/testnet\/tx\/[0-9a-f]{64}$/);
    hashes.push(link!.split("/").pop()!);
    await page.screenshot({ path: ".artifacts/settle-" + side + "-done.png" });
    await page.getByRole("button", { name: "Xong" }).click();
  }
  for (const hash of hashes) {
    console.log("Testnet", hash);
    expect(
      (await (await fetch("https://horizon-testnet.stellar.org/transactions/" + hash)).json())
        .successful,
    ).toBe(true);
  }
});

async function connected(page: Page, ...blocks: object[]) {
  const key = Keypair.random();
  expect((await fetch("https://friendbot.stellar.org/?addr=" + key.publicKey())).ok).toBe(true);
  await extension(page, key);
  if (blocks.length) {
    await draw(page, home, ...blocks);
    await goLive(page);
  } else await page.goto(home);
  await page.locator(".account summary").click();
  await page.locator(".account").getByRole("button", { name: "Kết nối Varial" }).click();
  await expect(page.locator(".account")).toContainText("Testnet");
  await page.keyboard.press("Escape");
  return key.publicKey();
}

const horizon = async (path: string) =>
  (await fetch("https://horizon-testnet.stellar.org" + path)).json();

test("rests a limit order on the Testnet book, then cancels it", async ({ page }) => {
  test.setTimeout(150_000);
  const address = await connected(page, swap("XLM")),
    ticket = page.locator(".ticket"),
    dialog = page.getByRole("dialog");
  await ticket.locator(".sides").getByRole("button", { name: "Bán" }).click();
  await ticket.getByRole("button", { name: "Chờ giá" }).click();
  await ticket.locator("input[inputmode=decimal]").first().fill("100");
  await ticket.getByLabel(/Giá chờ/).fill("0.75");
  await expect(ticket).toContainText("Lệnh nằm trên sổ lệnh Testnet");
  await ticket.getByRole("button", { name: "Xem lại lệnh chờ" }).click();
  await expect(dialog).toContainText("0.75 USDC");
  await page.screenshot({ path: ".artifacts/settle-limit-review.png" });
  await sign(page);
  await expect(dialog).toContainText("Đã đặt lệnh chờ", { timeout: 60_000 });
  await page.getByRole("button", { name: "Xong" }).click();
  await page.locator(".account summary").click();
  await page.locator(".account-foot").getByRole("button", { name: "Danh mục" }).click();
  await expect(page.locator(".orders").first()).toContainText("Testnet #", { timeout: 30_000 });
  await page.screenshot({ path: ".artifacts/settle-limit-open.png" });
  const { records } = (await horizon("/accounts/" + address + "/offers"))._embedded;
  expect(records.map((o: { amount: string; price: string }) => [o.amount, o.price])).toEqual([
    ["100.0000000", "0.7500000"],
  ]);
  await page.getByRole("button", { name: "Hủy lệnh XLM" }).click();
  await expect(page.getByText("Chưa có lệnh chờ.")).toBeVisible({ timeout: 60_000 });
  expect((await horizon("/accounts/" + address + "/offers"))._embedded.records).toEqual([]);
});

test("hedges an XLM bag on Testnet, one signature per group", async ({ page }) => {
  test.setTimeout(240_000);
  const address = await connected(page),
    run = page.locator(".run");
  await page.getByRole("button", { name: "Hedge XLM", exact: true }).click();
  await expect(run).toContainText("Testnet", { timeout: 30_000 });
  await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
  const button = run.getByRole("button", { name: "Ký trong ví" }),
    over = run.getByText("Hoàn tất 5/5");
  let signatures = 0;
  while (true) {
    await expect(button.or(over)).toBeVisible({ timeout: 90_000 });
    if (await over.isVisible()) break;
    await page.screenshot({ path: ".artifacts/settle-run-" + signatures + ".png" });
    await button.click();
    signatures++;
    await expect(button).toBeHidden();
  }
  // Swap, deposit and loan, swap.
  expect(signatures).toBe(3);
  const links = await page
    .locator(".run-log a")
    .evaluateAll((all) => all.map((a) => (a as HTMLAnchorElement).href));
  expect(links).toHaveLength(5);
  await page.screenshot({ path: ".artifacts/settle-run-done.png", fullPage: true });
  for (const hash of new Set(links.map((l) => l.split("/").pop()!))) {
    console.log("Testnet", hash);
    const tx = await horizon("/transactions/" + hash);
    expect([tx.successful, tx.source_account]).toEqual([true, address]);
  }
});

test("survives a declined signature and a lost result without signing twice", async ({ page }) => {
  test.setTimeout(150_000);
  await page.setViewportSize({ width: 390, height: 844 });
  const address = await connected(page),
    run = page.locator(".run"),
    sign = run.getByRole("button", { name: "Ký trong ví" });
  await page.getByRole("button", { name: "Hedge XLM", exact: true }).click();
  await page.getByRole("button", { name: "Chi tiết" }).click();
  await page.getByRole("button", { name: "Từng bước" }).click();
  await expect(sign).toBeVisible({ timeout: 60_000 });
  expect(
    await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
  ).toBeLessThanOrEqual(0);
  await run.scrollIntoViewIfNeeded();
  await page.screenshot({ path: ".artifacts/settle-phone-sign.png" });
  await page.evaluate(() => {
    (window as unknown as { refuseOnce: boolean }).refuseOnce = true;
  });
  await sign.click();
  await expect(run).toContainText("Bạn đã từ chối ký", { timeout: 30_000 });
  await run.getByRole("button", { name: "Lấy số mới" }).click();
  await expect(sign).toBeVisible({ timeout: 60_000 });
  let sent = 0,
    dark = true;
  await page.route(/soroban-testnet/, (route) => {
    const method = route.request().postDataJSON()?.method;
    if (method === "sendTransaction") sent++;
    return dark && method === "getTransaction" ? route.abort() : route.continue();
  });
  await sign.click();
  await expect(run).toContainText("Đừng ký lại", { timeout: 60_000 });
  await expect(sign).toBeHidden();
  await expect(run.getByRole("button", { name: "Ký thật trên Testnet" })).toBeHidden();
  await expect(page.getByRole("button", { name: "Từng bước" })).toBeDisabled();
  await page.screenshot({ path: ".artifacts/settle-phone-lost.png" });
  dark = false;
  await expect(async () => {
    await run.getByRole("button", { name: "Kiểm tra trạng thái" }).click({ timeout: 2000 });
    await expect(run).toContainText("Đã chạy 1/5", { timeout: 8000 });
  }).toPass({ timeout: 60_000 });
  expect(sent).toBe(1);
  const { records } = (await horizon("/accounts/" + address + "/transactions?order=desc"))
    ._embedded;
  expect(
    records.filter((tx: { source_account: string }) => tx.source_account === address),
  ).toHaveLength(1);
});
