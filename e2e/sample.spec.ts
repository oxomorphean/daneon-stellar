import { expect, test, type Page } from "@playwright/test";

const headline = "Bình can only receive 250 DUSD.";
const whatIf = "What if Bình gets 250?";
const question = "Pay An 500 DUSD and Bình 300 DUSD. Keep at least 200 DUSD.";

async function photograph(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: ".artifacts/" + name + ".png", fullPage: true });
}

async function noOverflow(page: Page) {
  const problems = await page.evaluate(() => {
    // Each card intentionally has a connector dot just outside its border.
    // Test the text and the actual element bounds, excluding only that pseudo-element.
    const nodes = Array.from(document.querySelectorAll<HTMLElement>(
      "body, .node > *, .status, .name, .actions, .actions button, .balance, .detail, h1, .subtitle, footer",
    ));
    return nodes.filter(el => {
      const rect = el.getBoundingClientRect();
      const parent = el.closest(".node")?.getBoundingClientRect();
      return el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1 ||
        (rect.width && parent && (rect.top < parent.top || rect.left < parent.left ||
          rect.right > parent.right || rect.bottom > parent.bottom));
    })
      .map(el => [el.className, el.clientWidth, el.scrollWidth, el.clientHeight, el.scrollHeight]);
  });
  expect(problems).toEqual([]);
}

test.describe("White workspace", () => {
  test.use({ viewport: { width: 960, height: 680 }, deviceScaleFactor: 2, colorScheme: "dark" });

  test("matches the 960px layout, keeps an explanation read-only and protects the draft", async ({ page }) => {
    const external: string[] = [];
    const errors: string[] = [];
    page.on("request", r => { if (!r.url().startsWith("http://127.0.0.1:3411/")) external.push(r.url()); });
    page.on("pageerror", e => errors.push(e.message));
    await page.goto("/payments");
    await expect(page.getByRole("heading")).toHaveText(headline);
    await photograph(page, "sample");
    const box = (selector: string) => page.locator(selector).boundingBox();
    expect(await box(".wallet")).toEqual({ x: 56, y: 322, width: 260, height: 156 });
    expect(await box(".recipient.an")).toEqual({ x: 560, y: 300, width: 344, height: 88 });
    expect(await box(".recipient.binh")).toEqual({ x: 560, y: 412, width: 344, height: 88 });
    expect(await box(".primary")).toMatchObject({ x: 56, y: 560, height: 48 });
    await expect(page.locator("body")).toHaveCSS("background-color", "rgb(255, 255, 255)");
    await expect(page.locator("h1")).toHaveCSS("font-size", "36px");
    await expect(page.locator("h1")).toHaveCSS("font-weight", "600");
    await expect(page.locator(".balance strong")).toHaveCSS("font-size", "40px");
    await expect(page.locator(".wide .to-binh")).toHaveCSS("stroke-dasharray", "3px, 7px");
    await expect(page.locator(".wide .to-an")).toHaveCSS("stroke-dasharray", "none");
    await noOverflow(page);
    await page.getByRole("button", { name: "Why is An on hold?" }).click();
    await expect(page.getByText(/neither recipient gets paid/)).toBeVisible();
    await expect(page.getByText(question)).toBeVisible();
    await page.getByRole("button", { name: whatIf }).click();
    await expect(page.getByText(/50 DUSD less than requested/)).toBeVisible();
    await expect(page.getByText("250 DUSD left if sent")).toBeVisible();
    await expect(page.locator(".wide .to-binh")).toHaveCSS("stroke-dasharray", "none");
    await photograph(page, "preview");
    await page.getByRole("button", { name: "Keep original" }).click();
    await expect(page.getByRole("heading")).toHaveText(headline);
    await page.getByRole("button", { name: whatIf }).click();
    await page.getByRole("button", { name: "Apply to draft" }).click();
    await expect(page.getByText(/50 DUSD less than requested/)).toBeVisible();
    await page.getByRole("button", { name: "Review draft" }).click();
    await expect(page.getByRole("heading")).toContainText("sample");
    await expect(page.getByRole("button", { name: /sign/i })).toHaveCount(0);
    await page.getByRole("button", { name: "Back to draft" }).click();
    await page.getByRole("button", { name: "Undo last edit" }).click();
    await expect(page.getByText(question)).toBeVisible();
    expect(external).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("accepts English and Vietnamese, rejects unsupported commands and works by keyboard", async ({ page }) => {
    await page.goto("/payments");
    await page.keyboard.press("Tab");
    await expect(page.getByRole("button", { name: "Edit" })).toBeFocused();
    await page.keyboard.press("Enter");
    const input = page.getByRole("textbox");
    await expect(input).toHaveValue(question);
    await expect(input).toBeFocused();
    await photograph(page, "edit");
    await input.fill("Pay An 200 USDC and Bình 100 USDC");
    await input.press("Enter");
    await expect(page.locator("main").getByRole("alert")).toContainText("DUSD");
    await input.fill("Tại sao An cũng chưa được trả?");
    await input.press("Enter");
    await expect(page.getByText(/neither recipient gets paid/)).toBeVisible();
    await expect(page.getByText(question)).toBeVisible();
    await page.getByRole("button", { name: "Edit" }).click();
    await input.fill("Nếu đợt này trả Bình 250 thì sao?");
    await input.press("Enter");
    await expect(page.getByRole("heading")).toHaveText("Both payments would fit.");
    await page.getByRole("button", { name: "Apply to draft" }).click();
    await page.getByRole("button", { name: "Ask a question" }).click();
    await input.fill("How much is left?");
    await input.press("Enter");
    await expect(page.getByText(/250 DUSD would remain/)).toBeVisible();
    await page.getByRole("button", { name: "Edit", exact: true }).click();
    await input.fill("Pay An 250.0000001 DUSD and Bình 200 DUSD. Keep 300.");
    await input.press("Enter");
    await expect(page.getByText("549.9999999 DUSD left if sent")).toBeVisible();
  });
});

for (const width of [320, 390, 470, 540, 665, 666, 768, 1440]) {
  test("fits " + width + "px even with long decimal amounts", async ({ page }) => {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/payments");
    await expect(page.getByRole("heading")).toHaveText(headline);
    await page.evaluate(() => document.fonts.ready);
    if ([320,390,1440].includes(width)) await photograph(page, "sample-" + width);
    await noOverflow(page);
    await page.getByRole("button", { name: "Edit" }).click();
    await page.getByRole("textbox").fill("Pay An 922337203685.4775807 and Bình 922337203685.4775807. Keep 0.");
    await page.getByRole("button", { name: "Draw payment plan" }).click();
    await expect(page.locator(".recipient.an .payout")).toHaveText("922,337,203,685.4775807 DUSD");
    if (width === 320) await photograph(page, "large-amounts-320");
    await noOverflow(page);
  });
}
