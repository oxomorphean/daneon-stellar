import { expect, test, type Page } from "@playwright/test";
import { Keypair, Networks, type Transaction, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { stream } from "./board";
import { connect, extension } from "./extension";
import { fakeTestnet } from "./testnet";

const real = process.env.LIVE_AI === "1" || process.env.LIVE_MARKETS === "1";
const home = "http://127.0.0.1:3412/";

const say = async (page: Page, text: string) => {
  await page.locator("#ask").fill(text);
  await page.locator("#ask").press("Enter");
};

const block = (page: Page, id: string) => page.locator("#block-" + id);

const example = (page: Page, name: string) =>
  page.getByRole("group", { name: "Ví dụ" }).getByRole("button", { name, exact: true }).click();

const next = (page: Page, name: string) =>
  page.getByRole("group", { name: "Thử tiếp" }).getByRole("button", { name }).click();

const unfold = (page: Page, id: string) =>
  block(page, id).getByRole("button", { name: "Chi tiết" }).click();

const loan = {
  id: "loan",
  type: "loan",
  title: "Vay 40%",
  wide: true,
  xlm: 10000,
  ltv: 40,
  use: "keep",
  loops: 1,
  days: 30,
  shock: -30,
  controls: ["shock", "ltv"],
  show: ["scene", "numbers"],
};

const tool = {
  id: "dca",
  type: "tool",
  title: "Mua đều XLM",
  wide: true,
  inputs: [
    { key: "tuan", label: "Mỗi tuần", value: 50, min: 5, max: 500, step: 5, unit: "USDC" },
    { key: "gia", label: "Giá cuối kỳ", value: 0.3, min: 0.01, max: 1, step: 0.01, unit: "USDC" },
  ],
  outputs: [
    { label: "Giá trị", expr: "tuan*26/xlm_price*gia", unit: "USDC" },
    { label: "Đã bỏ vào", expr: "tuan*26", unit: "USDC" },
  ],
  plot: { x: "gia", expr: "tuan*26/xlm_price*gia", label: "Giá trị theo giá", unit: "USDC" },
};

const plan = {
  id: "plan",
  type: "plan",
  title: "Chia 1,000 USDC",
  wide: true,
  capital: "1000",
  asset: "USDC",
  steps: [
    { parent: 0, kind: "lend", size: "60%", target: "Blend", rate: "5", term: "90" },
    { parent: 0, kind: "swap", size: "30%", target: "XLM", rate: "8", term: "" },
    { parent: 0, kind: "reserve", size: "10%", target: "", rate: "", term: "" },
  ],
};

const leg = (id: string, kind: string, ...from: [string, number][]) => ({
  id,
  kind,
  from: from.map(([id, share]) => ({ id, share })),
});

const strategy = {
  id: "st",
  type: "strategy",
  title: "Vay làm thanh khoản",
  wide: true,
  amount: 10000,
  asset: "XLM",
  shock: 0,
  days: 30,
  fee: 0,
  show: ["numbers", "graph", "payoff", "parts", "shocks", "steps"],
  legs: [
    leg("lend", "supply", ["wallet", 80]),
    leg("loan", "borrow", ["lend", 45]),
    leg("pair", "pool", ["loan", 50], ["wallet", 20]),
    leg("cash", "keep", ["loan", 50]),
  ],
  metrics: [{ label: "Lãi vay ròng", expr: "net_interest", unit: "USDC" }],
};

const compare = {
  id: "cmp",
  type: "compare",
  title: "Phí thoát",
  wide: false,
  assets: ["SHX", "XLM"],
  amount: 5000,
};

type Sent = {
  text: string;
  blocks: { id: string; ltv?: number }[];
  focus?: string;
  turns: unknown[];
};

async function model(page: Page, ...answers: object[][]) {
  const sent: Sent[] = [];
  await page.route("**/api/canvas", (route) => {
    sent.push(route.request().postDataJSON());
    return route.fulfill({
      contentType: "application/x-ndjson",
      body:
        [
          ...(answers[sent.length - 1] ?? [
            {
              type: "error",
              message: "DeepSeek has insufficient credit. Select a different mode.",
            },
          ]),
        ]
          .map((e) => JSON.stringify(e))
          .join("\n") + "\n",
    });
  });
  return sent;
}

// What selling returns, so no test depends on the network: SHX loses 4.94%, everything else 0.02%.
// Only 1,000 USDY find a buyer, and one sale of more than 0.05 BTC loses 80%. What is left loses 80% through XLM.
// Aquarius answers for BTC, a little worse. For other tokens only when a test sets what it pays.
const sales = (
  page: Page,
  market = {
    /** USDY that finds a buyer. */
    buyers: 1000,
    /** How far the page's clock was moved. */
    ahead: 0,
  } as { buyers: number; ahead: number; aquarius?: number | null },
) =>
  page.route("**/api/trade", (route) => {
    const ask = route.request().postDataJSON(),
      rate = ask.asset === "BTC" ? 48_000 : 0.5;
    if (ask.kind === "rest")
      return route.fulfill({
        json: {
          at: Date.now() + market.ahead,
          asset: ask.asset,
          ask: 0.505,
          detour: {
            received: String(ask.amount * rate * 0.2),
            path: [ask.asset, "XLM", "USDC"],
          },
        },
      });
    if (ask.kind === "pace")
      return route.fulfill({
        json: {
          at: Date.now() + market.ahead,
          asset: ask.asset,
          daily: ask.asset === "BTC" ? 20_000 : 200,
          trend: 1.2,
        },
      });
    if (ask.kind !== "exit")
      return route.fulfill({
        status: 502,
        json: { message: "The market source did not respond." },
      });
    return route.fulfill({
      json: {
        at: Date.now() + market.ahead,
        asset: ask.asset,
        rate,
        rows: ask.sizes.map((size: string, i: number) => {
          const sold =
              ask.unit === "token" ? Number(size) : Number((Number(size) / rate).toFixed(7)),
            brings = (kept: number) => String(Number((sold * rate * kept).toFixed(7))),
            last = i === ask.sizes.length - 1,
            there =
              !ask.aquarius || !last ? undefined : ask.asset === "BTC" ? 0.15 : market.aquarius;
          return {
            size,
            sold: String(sold),
            received: brings(
              ask.asset === "SHX"
                ? 0.9506
                : ask.asset === "USDY"
                  ? Math.min(1, market.buyers / sold)
                  : ask.asset === "BTC" && sold > 0.05
                    ? 0.2
                    : 0.9998,
            ),
            via: ["XLM"],
            ...(there !== undefined && { aqua: there && brings(there) }),
          };
        }),
      },
    });
  });

const openPortfolio = async (page: Page) => {
  await page.locator(".account summary").click();
  await page.locator(".account-foot").getByRole("button", { name: "Danh mục" }).click();
};

const live = async (page: Page) => {
  await stream(page);
  await page.locator(".canvas-live").click();
};

const put = (value: object) => ({ type: "put", block: value }),
  words = (text: string) => ({ type: "say", text }),
  done = { type: "done" };

test.describe("The AI canvas", () => {
  test.skip(real, "Uses mocked answers");
  test.use({ locale: "vi-VN" });

  test("builds blocks from a question, then edits the same block", async ({ page }) => {
    const sent = await model(
      page,
      [words("Kéo giá xuống để thử."), put(loan), put(compare), done],
      [words("Đã đổi."), put({ ...loan, ltv: 55 }), done],
    );
    await sales(page);
    await page.goto(home);
    await example(page, "Thoát BTC");
    await expect(page.getByText("DeepSeek", { exact: true })).toBeVisible();
    await expect(block(page, "ex_exit")).toBeVisible();
    await say(page, "Thế chấp 10000 XLM, vay 40%, giá rơi 30%, so với phí thoát 5000 USDC");
    await expect(block(page, "loan").locator(".verdict")).toHaveText("An toàn");
    await expect(block(page, "ex_exit")).toHaveCount(0);
    await live(page);
    await expect(page.getByTestId("bar-SHX")).toContainText("4.94%");
    await expect(page.locator(".bars li").first()).toHaveAttribute("data-testid", "bar-XLM");
    await expect(page.getByText("Giả định của AI")).toHaveCount(0);
    await block(page, "loan")
      .getByRole("button", { name: /^Sửa với AI/ })
      .click();
    await expect(page.locator(".chat-focus")).toContainText("Vay 40%");
    await say(page, "vay 55%");
    await expect(block(page, "loan").locator(".verdict")).toHaveText("Bị thanh lý");
    expect(sent[1]).toMatchObject({
      focus: "loan",
      blocks: [{ id: "loan", ltv: 40 }, { id: "cmp" }],
    });
    expect(sent[1].turns).toHaveLength(2);
    await expect(page.locator(".board > .block")).toHaveCount(2);
    await page.getByRole("button", { name: "Hoàn tác" }).click();
    await expect(block(page, "loan").locator(".verdict")).toHaveText("An toàn");
  });

  test("shows a sentence becoming an interface, with the chat on the right", async ({ page }) => {
    const reads: string[] = [];
    page.on("request", (r) => {
      if (r.url().endsWith("/api/trade")) reads.push(r.postData() ?? "");
    });
    await sales(page);
    await page.goto(home);
    await expect(page.locator("#ask")).toBeInViewport({ ratio: 1 });
    await expect(page.locator(".chat-tries button b")).toHaveText([
      "Hedge XLM",
      "Thoát BTC",
      "Rổ BTC / ETH",
    ]);
    const show = page.locator(".show"),
      chat = (await page.locator(".chat").boundingBox())!,
      view = (await show.boundingBox())!;
    expect(chat.x).toBeGreaterThanOrEqual(view.x + view.width);
    // Words first, then the parts they turn into.
    await expect(show.locator(".show-ask")).toHaveText(
      "Bán nửa, short XLM trên Blend, vốn 100 XLM",
    );
    await expect(show.locator(".strat-node[data-off=false]")).toHaveCount(6, { timeout: 9000 });
    await expect(show.locator(".show-result").first()).toHaveAttribute("data-off", "false", {
      timeout: 8000,
    });
    // Pointing at an example in the chat shows that one, and it can be taken from here.
    await page
      .getByRole("group", { name: "Ví dụ" })
      .getByRole("button", { name: "Thoát BTC" })
      .hover();
    await expect(show.locator(".show-ask")).toHaveText("Thoát 1 BTC, lỗ tối đa 3%");
    await expect(show.locator("[data-piece=bars]")).toHaveAttribute("data-off", "false", {
      timeout: 8000,
    });
    await expect(show.locator(".show-result")).toHaveAttribute("data-off", "false", {
      timeout: 8000,
    });
    // It is a picture. Nothing is asked for the person, and no market read is spent on it.
    expect(reads).toEqual([]);
    await expect(page.locator(".board, .chat-next, .chat-turn, .canvas-live")).toHaveCount(0);
    expect(await page.locator(".canvas a[href^='/']").count()).toBe(0);
    await show.getByRole("button", { name: "Thử câu này" }).click();
    await expect(page.locator(".chat-ask")).toHaveText(["Thoát 1 BTC, lỗ tối đa 3%"]);
    await expect(show).toHaveCount(0);
  });

  test("fits every opening picture on small and large screens, and stands still when asked", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const [width, height] of [
      [320, 640],
      [390, 844],
      [1024, 700],
      [1440, 900],
    ]) {
      await page.setViewportSize({ width, height });
      await page.goto(home);
      for (const name of ["Thoát BTC", "Hedge XLM", "Rổ BTC / ETH"]) {
        await page
          .getByRole("group", { name: "Ví dụ" })
          .getByRole("button", { name, exact: true })
          .focus();
        await expect(page.locator(".show-result").first()).toHaveAttribute("data-off", "false");
        await expect
          .poll(
            () =>
              page.evaluate(() => {
                const made = document.querySelector(".show-made")!.getBoundingClientRect(),
                  show = document.querySelector(".show")!.getBoundingClientRect(),
                  act = document.querySelector(".show > .act")!.getBoundingClientRect();
                return (
                  made.left >= show.left &&
                  made.right <= show.right &&
                  made.bottom <= act.top &&
                  document.documentElement.scrollWidth <= innerWidth
                );
              }),
            name + " at " + width,
          )
          .toBe(true);
      }
    }
  });

  test("goes home from the logo and can bring the board back", async ({ page }) => {
    await sales(page);
    await page.goto(home);
    const logo = page.getByRole("button", { name: "DaNeon, về trang chủ" });
    await example(page, "Hedge XLM");
    await expect(block(page, "ex_cover")).toBeVisible();
    await logo.click();
    await expect(page.locator(".show")).toBeVisible();
    // A board of one's own is one undo away, also from the portfolio.
    await model(page, [put(loan), done]);
    await say(page, "Vay 40%");
    await expect(block(page, "loan")).toBeVisible();
    await openPortfolio(page);
    await expect(page).toHaveURL(/\/portfolio$/);
    await page.goBack();
    await logo.click();
    await expect(page).toHaveURL(home);
    await expect(page.locator(".show")).toBeVisible();
    await page.getByRole("button", { name: "Hoàn tác" }).click();
    await expect(block(page, "loan")).toBeVisible();
  });

  test("leads through an example one sentence at a time", async ({ page }) => {
    await sales(page);
    await page.goto(home);
    await example(page, "Thoát BTC");
    const made = block(page, "ex_exit");
    await expect(page.locator(".chat-ask")).toHaveText(["Thoát 1 BTC, lỗ tối đa 3%"]);
    await expect(page.locator(".chat-next button")).toHaveCount(2);
    await live(page);
    await expect(made.getByTestId("exit-answer")).toHaveText("Bán ngay 0.05, chờ bán 0.95");
    await expect(page.locator(".chat-turn").last()).toContainText(
      "Trong ngưỡng 3%, bán ngay được 0.05 BTC, nhận 2,399.52 USDC. Bán hết một lần mất 80.00%, còn 9,600 USDC.",
    );
    // Aquarius pays less for it, so it is only named beside the sale it was asked for.
    await expect(made.getByTestId("exit-aqua")).toHaveText("Aquarius trả 7,200 USDC \u221285.00%");
    await expect(made.getByTestId("exit-there")).toHaveCount(0);
    await expect(made.getByTestId("plan-wait")).toHaveCount(0);
    await next(page, "Phần còn lại thì sao?");
    await expect(made.getByTestId("plan-wait")).toContainText("ít nhất 3 ngày");
    await expect(page.locator(".chat-turn").last()).toContainText(
      "Phần còn lại chờ bán dần, xếp theo ngày.",
    );
    await next(page, "Nếu cần ra gấp hôm nay?");
    await expect(made.getByTestId("exit-answer")).toHaveText("Ra hết ngay còn 11,520 USDC");
    await expect(made.locator(".exit-part").first()).toContainText("cần ra gấp");
    await expect(made.locator(".ways li")).toHaveText([
      /Chia hai đường/,
      /Bán hết một lần/,
      /Bán hết trên Aquarius.*7,200/,
      /Chỉ bán phần vừa ngưỡng/,
    ]);
    await next(page, "Nếu chỉ giữ 0.1 BTC?");
    await expect(made.locator(".asked")).toHaveText("Thoát 0.1 BTC, lỗ tối đa 3%");
    await next(page, "So với ETH và XLM");
    await expect(block(page, "ex_peers").getByRole("heading")).toBeInViewport();
    // One button signs both orders. Starting over goes back to the input.
    await expect(made.getByRole("button", { name: "Ký thật trên Testnet" })).toBeVisible();
    await expect(made.getByRole("button", { name: /^Đặt lệnh/ })).toHaveCount(0);
    await page.getByRole("button", { name: "Làm mới" }).click();
    await expect(page.locator(".board")).toHaveCount(0);
    await expect(page.locator(".chat-tries button")).toHaveCount(3);
  });

  test("plays the story of a strategy over many tokens and hands it over on touch", async ({
    page,
  }) => {
    const sent = await model(page, [words("Đã đổi."), put({ ...strategy, id: "ex_basket" }), done]);
    await page.goto(home);
    await example(page, "Rổ BTC / ETH");
    const made = block(page, "ex_basket");
    await expect(page.locator(".chat-ask").first()).toContainText("Rổ BTC, ETH, DCA AQUA");
    await expect(made.locator(".strat-node")).toHaveCount(8);
    await expect(page.locator(".market")).toHaveCount(0);
    await next(page, "Nếu thị trường giảm 35%?");
    await expect(page.locator(".chat-turn .facts").last()).toContainText("→", { timeout: 15_000 });
    await expect(made.locator(".run")).toContainText("BTC, ETH, AQUA chưa có trên Testnet");
    await next(page, "Chạy trong ví demo");
    await expect(made.locator(".strat-node[data-run=done]")).toHaveCount(8, { timeout: 30_000 });
    await made.getByRole("slider", { name: "Giá BTC" }).fill("-10");
    await expect(made.locator(".strat-node[data-run]")).toHaveCount(0);
    await made.getByRole("button", { name: /^Sửa với AI/ }).click();
    await say(page, "đổi sang vay 45%");
    // What was asked in the example stays above the person's own request.
    await expect(page.locator(".chat-ask")).toHaveText([
      /^Rổ BTC, ETH, DCA AQUA/,
      "Nếu thị trường giảm 35%?",
      "Chạy trong ví demo",
      "đổi sang vay 45%",
    ]);
    expect(sent[0]).toMatchObject({
      focus: "ex_basket",
      blocks: [{ id: "ex_basket", moves: { BTC: -10 } }],
    });
  });

  test("changes the example on screen from the very first message, and drops it for a new subject", async ({
    page,
  }) => {
    const sent = await model(
      page,
      [
        words("Đã giảm."),
        put({
          id: "ex_exit",
          type: "exit",
          title: "Thoát 0.5 BTC",
          wide: true,
          asset: "BTC",
          amount: 0.5,
          unit: "token",
          limit: 3,
        }),
        done,
      ],
      [words("Đã thêm."), put(compare), done],
    );
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(home);
    await example(page, "Thoát BTC");
    await expect(block(page, "ex_exit")).toBeVisible();
    await say(page, "giảm một nửa còn 0.5 BTC");
    await expect(block(page, "ex_exit").locator("header")).toContainText("Thoát 0.5 BTC");
    expect(sent[0].blocks).toMatchObject([{ id: "ex_exit", amount: 1 }]);
    await page.reload();
    await example(page, "Thoát BTC");
    await say(page, "so phí thoát SHX và XLM");
    await expect(block(page, "cmp")).toBeVisible();
    await expect(block(page, "ex_exit")).toHaveCount(0);
  });

  test("shows each example at once when asked, without motion if preferred", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(home);
    for (const [name, id] of [
      ["Hedge XLM", "ex_cover"],
      ["Rổ BTC / ETH", "ex_basket"],
      ["Thoát BTC", "ex_exit"],
    ]) {
      await example(page, name);
      await expect(block(page, id)).toBeVisible();
      await page.getByRole("button", { name: "Làm mới" }).click();
    }
  });

  test("finds how much can be sold and turns it into an order", async ({ page }) => {
    await model(page, [
      put({
        id: "out",
        type: "exit",
        title: "Thoát USDY",
        wide: true,
        asset: "USDY",
        amount: 10000,
        unit: "token",
        limit: 1,
      }),
      done,
    ]);
    await sales(page);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    const made = block(page, "out");
    await expect(made.getByRole("button", { name: "Lấy giá thật" })).toBeVisible();
    await live(page);
    await expect(made.getByTestId("exit-cost")).toHaveText("\u221290.00%");
    await expect(made.getByTestId("exit-got")).toHaveText("Bán 10,000 USDY một lần, nhận 500 USDC");
    // One signature sells what fits and offers the rest, right under the answer.
    await expect(made.getByRole("region", { name: "Ký trên Testnet" })).toContainText(
      "Một chữ ký cho cả hai lệnh",
    );
    await unfold(page, "out");
    await expect(made.getByTestId("exit-lost")).toContainText("4,500");
    await expect(made.getByTestId("exit-best")).toContainText("1,000 USDY");
    await expect(page).toHaveURL(home);
  });

  test("names Aquarius when it pays more, and answers with it when it takes everything", async ({
    page,
  }) => {
    const market = { buyers: 1000, ahead: 0, aquarius: 0.985 as number | null },
      cost = (page: Page) => block(page, "cmp").getByTestId("bar-USDY");
    await model(page, [
      put({
        id: "out",
        type: "exit",
        title: "Thoát USDY",
        wide: true,
        asset: "USDY",
        amount: 10000,
        unit: "token",
        limit: 1,
      }),
      put({ ...compare, assets: ["SHX", "USDY"], amount: 5000 }),
      done,
    ]);
    await sales(page, market);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out"),
      answer = made.getByTestId("exit-answer"),
      limit = made.getByRole("textbox", { name: "Ngưỡng lỗ, %" });
    await expect(answer).toHaveText("Bán ngay 1,000, chờ bán 9,000");
    await expect(made.getByTestId("exit-there")).toHaveText(
      "Aquarius mua hết, trả 4,925.00 USDC, mất 1.50%",
    );
    await expect(page.getByTestId("exit-said")).toHaveText(
      "Trong ngưỡng 1%, bán ngay được 1,000 USDY, nhận 500 USDC. Bán hết một lần trên Aquarius mất 1.50%, còn 4,925 USDC.",
    );
    // The comparison takes the better place too, so the page never argues with itself.
    await expect(cost(page)).toContainText("1.50%");
    await expect(cost(page)).toContainText("Aquarius");
    await limit.fill("2");
    await page.keyboard.press("Enter");
    await expect(answer).toHaveText("Bán hết ngay trên Aquarius");
    await expect(made.locator(".exit-answer")).toContainText("Nhận 4,925.00 USDC, mất 1.50%");
    await expect(page.getByTestId("exit-said")).toHaveText(
      "Bán hết 10,000 USDY trên Aquarius vẫn trong ngưỡng 2%, nhận 4,925 USDC.",
    );
  });

  test("works out a value and the cost of an order from live token prices", async ({ page }) => {
    const calc = {
      id: "worth",
      type: "tool",
      title: "0.5 BTC khi giá rơi",
      wide: true,
      inputs: [
        { key: "btc", label: "Số BTC", value: 0.5, min: 0, max: 10, step: 0.1, unit: "BTC" },
        { key: "giam", label: "Mức giảm", value: 20, min: 0, max: 90, step: 1, unit: "%" },
      ],
      outputs: [{ label: "Còn lại", expr: "btc*btc_price*(1-giam/100)", unit: "USDC" }],
    };
    const order = {
      id: "order",
      type: "swap",
      title: "Mua AQUA",
      wide: true,
      side: "buy",
      asset: "AQUA",
      pay: "USDC",
      amount: 5000,
      want: 5000,
    };
    await model(page, [put(calc), words("Theo giá BTC lúc này."), done], [put(order), done]);
    let price: number | null = null;
    await page.route("**/api/trade", (route) => {
      const ask = route.request().postDataJSON();
      if (ask.kind === "spots" && price)
        return route.fulfill({ json: { at: Date.now(), rows: [{ code: "BTC", price }] } });
      if (ask.kind === "board" && price)
        return route.fulfill({
          json: {
            at: Date.now(),
            rows: [
              {
                code: "AQUA",
                price: 0.0002,
                day: 1,
                week: 1,
                volume: 1000,
                trades: 9,
                spark: [],
              },
            ],
          },
        });
      if (ask.kind === "quote")
        return route.fulfill({
          json: { at: Date.now(), received: "4990", impact: 0.1, via: [] },
        });
      return route.fulfill({
        status: 502,
        json: { message: "The market source did not respond." },
      });
    });
    await page.goto(home);
    await say(page, "Nếu BTC rơi 20% thì 0.5 BTC còn bao nhiêu?");
    await live(page);
    // No live price, no figure: a sample one would pass for real.
    await expect(block(page, "worth").getByRole("alert")).toBeVisible();
    await expect(block(page, "worth")).not.toContainText("Còn lại");
    price = 50_000;
    await block(page, "worth").getByRole("button", { name: "Thử lại" }).click();
    await expect(block(page, "worth").locator(".stats")).toContainText("20,000 USDC");
    await say(page, "Mua 5,000 AQUA");
    const paid = block(page, "order").getByRole("textbox", { name: "Bạn trả" });
    await expect(paid).toHaveValue("1");
    // Typing takes over from the amount that was asked for.
    await paid.fill("50");
    await expect(paid).toHaveValue("50");
  });

  test("says when Aquarius has no route, and when it did not answer", async ({ page }) => {
    const out = {
      id: "out",
      type: "exit",
      title: "Thoát USDY",
      wide: true,
      asset: "USDY",
      amount: 10000,
      unit: "token",
      limit: 1,
    };
    const market: Parameters<typeof sales>[1] = { buyers: 1000, ahead: 0, aquarius: null };
    await model(page, [put(out), done], [put({ ...out, amount: 20000 }), done]);
    await sales(page, market);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out"),
      note = made.getByTestId("exit-aqua");
    await expect(note).toHaveText("Aquarius không có đường bán USDY");
    market.aquarius = undefined;
    await say(page, "Thoát 20,000 USDY, lỗ tối đa 1%");
    await expect(note).toHaveText("Aquarius chưa trả lời");
    await expect(made.getByTestId("exit-answer")).toHaveText("Bán ngay 1,000, chờ bán 19,000");
  });

  test("takes any size typed in, says why it refuses one, and keeps the slider under the finger", async ({
    page,
  }) => {
    await model(page, [
      put({
        id: "out",
        type: "exit",
        title: "Thoát USDY",
        wide: true,
        asset: "USDY",
        amount: 10000,
        unit: "token",
        limit: 1,
      }),
      done,
    ]);
    await sales(page);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out"),
      held = made.getByRole("textbox", { name: "Đang giữ, USDY" }),
      slider = made.getByRole("slider", { name: "Đang giữ" });
    await held.fill("50000");
    await page.keyboard.press("Enter");
    await expect(made.getByTestId("exit-answer")).toHaveText("Bán ngay 1,000, chờ bán 49,000");
    await held.fill("0");
    await page.keyboard.press("Enter");
    await expect(made.getByRole("alert")).toHaveText("Phải lớn hơn 0");
    await expect(held).toHaveValue("50,000");
    const limit = made.getByRole("textbox", { name: "Ngưỡng lỗ, %" });
    await limit.fill("60");
    await page.keyboard.press("Enter");
    await expect(made.getByRole("alert").last()).toHaveText("Nhập từ 0.1 đến 20");
    // The ends of the slider stay where they are while it moves.
    const top = await slider.getAttribute("max"),
      tall = (await made.boundingBox())!.height;
    await slider.fill("20000");
    // While the new quotes load the block keeps its height.
    expect(Math.abs((await made.boundingBox())!.height - tall)).toBeLessThan(60);
    await expect(held).toHaveValue("20,000");
    expect(await slider.getAttribute("max")).toBe(top);
  });

  test("keeps what the chat said, and shows one set of figures at a time", async ({ page }) => {
    const out = {
      id: "out",
      type: "exit",
      title: "Thoát USDY",
      wide: true,
      asset: "USDY",
      amount: 10000,
      unit: "token",
      limit: 1,
    };
    await model(
      page,
      [words("Xếp theo từng cỡ bán."), put(out), done],
      [words("Đã đổi ngưỡng."), put({ ...out, limit: 20, amount: 2000 }), done],
    );
    await sales(page);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const first =
      "Trong ngưỡng 1%, bán ngay được 1,000 USDY, nhận 500 USDC. Bán hết một lần mất 90.00%, còn 500 USDC.";
    await expect(page.getByTestId("exit-said")).toHaveText(first);
    await say(page, "còn 2,000 USDY, chịu lỗ 20%");
    await expect(page.getByTestId("exit-said")).toContainText("Trong ngưỡng 20%");
    await expect(page.locator(".exit-said").first()).toHaveText(first);
    // Undo after starting over brings the board back together with its chat.
    await page.getByRole("button", { name: "Làm mới" }).click();
    await example(page, "Hedge XLM");
    await expect(block(page, "ex_cover")).toBeVisible();
    await page.getByRole("button", { name: "Hoàn tác" }).click();
    await expect(block(page, "out")).toBeVisible();
    await expect(page.locator(".chat-ask")).toHaveText([
      "Thoát 10,000 USDY, lỗ tối đa 1%",
      "còn 2,000 USDY, chịu lỗ 20%",
    ]);
  });

  test("moves to a new block below the fold, and leaves an example out of a request about other money", async ({
    page,
  }) => {
    const sent = await model(
      page,
      [words("Vay trên Blend."), put(loan), done],
      [words("So phí thoát."), put(compare), done],
      [
        words("Gửi Blend."),
        put({
          ...strategy,
          id: "earn",
          amount: 2000,
          asset: "USDC",
          legs: [leg("lend", "supply", ["wallet", 70]), leg("cash", "keep", ["wallet", 30])],
          metrics: [],
        }),
        done,
      ],
    );
    await page.setViewportSize({ width: 1440, height: 700 });
    await page.goto(home);
    await say(page, "thế chấp 10000 XLM vay 40%");
    await expect(block(page, "loan")).toBeVisible();
    await say(page, "so phí thoát SHX và XLM");
    await expect(block(page, "cmp").getByRole("heading")).toBeInViewport();
    await page.getByRole("button", { name: "Làm mới" }).click();
    await example(page, "Hedge XLM");
    await say(page, "what is the safest way to earn on 2000 USDC?");
    const made = block(page, "earn");
    await expect(made).toBeVisible();
    expect(sent[2].blocks).toEqual([]);
    await expect(block(page, "ex_cover")).toHaveCount(0);
    // Dollars that are only lent have no price risk to show or to ask about.
    await expect(made.locator(".strat-kpi")).not.toContainText("Delta");
    await expect(page.locator(".chat-next button")).toHaveText([
      "Gửi hết vào Blend",
      "Thêm 20% BTC",
    ]);
  });

  test("lays an exit out for what the person wants, and keeps the sentence tied to it", async ({
    page,
  }) => {
    const out = {
        id: "out",
        type: "exit",
        title: "Thoát USDY",
        wide: true,
        asset: "USDY",
        amount: 10000,
        unit: "token",
        limit: 1,
      },
      ask = "Cần gấp, thoát {10k} {USDY}, lỗ tối đa {1}%";
    await model(
      page,
      [
        words("Gấp nên xếp các đường ra ngay."),
        put({ ...out, show: ["routes", "sizes"], because: "Cần gấp", ask }),
        done,
      ],
      [
        words("Xếp theo ngày."),
        put({ ...out, show: ["schedule"], because: "không vội", ask }),
        done,
      ],
      [
        words("Đặt cạnh nhau."),
        put({ ...out, show: ["options"], because: "nên bán hay giữ", ask }),
        done,
      ],
    );
    await sales(page);
    await page.goto(home);
    await say(page, "Cần gấp, thoát 10k USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out"),
      said = made.locator(".asked");
    await expect(made.getByTestId("exit-answer")).toHaveText("Ra hết ngay còn 1,400 USDC");
    await expect(made.getByTestId("route-pair")).toContainText("1,400.00 USDC");
    await expect(made.getByTestId("route-all")).toContainText("\u221290.00%");
    await expect(made.locator(".exit-part").first()).toHaveAttribute("data-panel", "routes");
    // A word leads to its control, and the control writes back into the sentence.
    await said.getByRole("button", { name: "lỗ tối đa 1%" }).click();
    const limit = made.getByRole("textbox", { name: "Ngưỡng lỗ, %" });
    await expect(limit).toBeFocused();
    await limit.fill("3");
    await page.keyboard.press("Enter");
    await made.getByRole("textbox", { name: "Đang giữ, USDY" }).fill("5000");
    await page.keyboard.press("Enter");
    await expect(said).toHaveText("Cần gấp, thoát 5,000 USDY, lỗ tối đa 3%");
    // A change of mind strikes the old wish and brings another layout.
    await say(page, "Thôi không vội");
    await expect(said.locator("s")).toHaveText("Cần gấp");
    await expect(made.locator(".exit-part")).toHaveCount(1);
    await expect(made.locator(".exit-days li")).toHaveCount(5);
    await say(page, "Vậy nên bán hay giữ?");
    for (const id of ["option-parts", "option-now", "option-hold"])
      await expect(made.getByTestId(id)).toBeVisible();
    await expect(made.getByTestId("option-hold")).toContainText("+1.2%");
    await expect(page.getByTestId("exit-said")).toBeInViewport({ ratio: 1 });
    for (const width of [320, 390, 1024, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
        "width " + width,
      ).toBeLessThanOrEqual(0);
    }
  });

  test("offers one signature for the exit and can try again when Testnet is out of reach", async ({
    page,
  }) => {
    await model(page, [
      put({
        id: "out",
        type: "exit",
        title: "Thoát USDY",
        wide: true,
        asset: "USDY",
        amount: 10000,
        unit: "token",
        limit: 1,
        show: ["schedule", "sizes"],
        because: "phần còn lại",
      }),
      done,
    ]);
    // Nothing leaves the test: every Testnet address is closed.
    let tries = 0;
    await page.route(/testnet\.stellar\.org|friendbot\.stellar\.org/, (route) => {
      tries++;
      return route.abort();
    });
    await sales(page);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out"),
      row = made.getByRole("region", { name: "Ký trên Testnet" }),
      start = row.getByRole("button", { name: "Ký thật trên Testnet" });
    await expect(row).toContainText("Một chữ ký cho cả hai lệnh");
    expect(tries).toBe(0);
    for (const width of [390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      await start.scrollIntoViewIfNeeded();
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    }
    await start.click();
    await expect(row.getByRole("alert")).toHaveText("Không kết nối được với Stellar Testnet.", {
      timeout: 20_000,
    });
    await expect(start).toBeEnabled();
    expect(tries).toBeGreaterThan(0);
    // While Testnet takes its time, the wait says what it is doing and can be left.
    await page.route(/testnet\.stellar\.org|friendbot\.stellar\.org/, () => {});
    await start.click();
    await expect(row.locator(".progress li")).toHaveText([
      /^Mở ví thử/,
      "Phát hành USDY và USDC thử",
      /^Đặt \d+ lệnh mua theo giá Mainnet/,
    ]);
    await expect(row.locator(".progress [aria-current=step]")).toContainText("Mở ví thử");
    await expect(row.locator(".progress small")).toHaveText("2 giây");
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    }
    await row.getByRole("button", { name: "Hủy" }).click();
    await expect(row.locator(".progress")).toHaveCount(0);
    await expect(start).toBeEnabled();
    // A holding that sells in full is one order.
    await made.getByRole("textbox", { name: "Đang giữ, USDY" }).fill("800");
    await page.keyboard.press("Enter");
    await expect(row).toContainText("Bán 800 USDY, đúng ngưỡng lỗ");
    await expect(row.getByRole("alert")).toHaveCount(0);
  });

  test("goes on with what was started while newer quotes arrive", async ({ page }) => {
    const market = { buyers: 1000, ahead: 0 };
    await page.clock.install();
    await model(page, [
      put({
        id: "out",
        type: "exit",
        title: "Thoát USDY",
        wide: true,
        asset: "USDY",
        amount: 10000,
        unit: "token",
        limit: 1,
      }),
      done,
    ]);
    await page.route(/testnet\.stellar\.org|friendbot\.stellar\.org/, () => {});
    await sales(page, market);
    await page.goto(home);
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out"),
      row = made.getByRole("region", { name: "Ký trên Testnet" }),
      answer = made.getByTestId("exit-answer");
    await expect(answer).toHaveText("Bán ngay 1,000, chờ bán 9,000");
    // Quotes are read again every ten seconds. Signing begins before that.
    await row.getByRole("button", { name: "Ký thật trên Testnet" }).click();
    await expect(row.locator(".progress")).toBeVisible();
    await row.evaluate((el) => {
      el.setAttribute("data-same", "true");
    });
    await answer.evaluate((el) => {
      const seen: string[] = ((window as unknown as { seen: string[] }).seen = []);
      new MutationObserver(() => seen.push(el.textContent!)).observe(el, {
        childList: true,
        characterData: true,
        subtree: true,
      });
    });
    market.buyers = 2500;
    market.ahead = 12_000;
    await page.clock.fastForward(12_000);
    await expect(answer).toHaveText("Bán ngay 2,500, chờ bán 7,500");
    // The old answer stands until the new one is known, and the copy under way is not thrown away.
    expect(
      await page.evaluate(() =>
        (window as unknown as { seen: string[] }).seen.filter((s) => s.includes("Đang tìm")),
      ),
    ).toEqual([]);
    await expect(made.locator("[data-same]")).toHaveCount(1);
    await expect(row.locator(".progress")).toBeVisible();
    // Another question is another copy.
    await made.getByRole("textbox", { name: "Đang giữ, USDY" }).fill("800");
    await page.keyboard.press("Enter");
    await expect(row).toContainText("Bán 800 USDY, đúng ngưỡng lỗ");
    await expect(row.locator(".progress")).toHaveCount(0);
  });

  test("signs an exit in the connected wallet, and in a throwaway one without it", async ({
    page,
  }) => {
    const key = Keypair.random(),
      asked = await extension(page, key),
      filled: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("friendbot")) filled.push(new URL(r.url()).searchParams.get("addr")!);
    });
    await model(page);
    const sent = await fakeTestnet(page);
    await sales(page);
    await page.goto(home);
    await example(page, "Thoát BTC");
    await live(page);
    const row = block(page, "ex_exit").getByRole("region", { name: "Ký trên Testnet" }),
      start = row.getByRole("button", { name: "Ký thật trên Testnet" }),
      steps = row.locator(".progress li");
    await expect(row).toContainText("Chạy trên bản sao Testnet");
    await connect(page);
    const short = key.publicKey().slice(0, 4) + "…" + key.publicKey().slice(-4);
    await expect(row).toContainText("Ví " + short + " mở hai popup");
    // Declined in the popup: nothing is sent, and it can be started again.
    await page.evaluate(() => {
      (window as unknown as { refuseOnce: boolean }).refuseOnce = true;
    });
    await start.click();
    await expect(row.getByRole("alert")).toContainText("Bạn đã từ chối ký", { timeout: 15_000 });
    expect(sent).toEqual([]);
    await start.click();
    await expect(steps).toHaveText([
      /^Tạo nơi phát hành token thử/,
      /^Cho ví nhận BTC và USDC thử/,
      /^Đặt \d+ lệnh mua/,
    ]);
    await expect.poll(() => sent.length, { timeout: 15_000 }).toBe(1);
    // The wallet only agrees to hold the copies. No XLM of its own leaves it, and Friendbot fills the issuer.
    const tx = TransactionBuilder.fromXdr(sent[0], Networks.TESTNET) as Transaction;
    expect(tx.source).toBe(key.publicKey());
    expect(tx.operations.map((o) => o.type)).toEqual(["changeTrust", "changeTrust"]);
    expect(asked).toHaveLength(1);
    expect(filled).toHaveLength(2);
    expect(filled).not.toContain(key.publicKey());
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    }
  });

  test("signs a strategy from one button, which opens the wallet first", async ({ page }) => {
    await model(page);
    await page.route(/testnet\.stellar\.org|friendbot\.stellar\.org/, () => {});
    await page.goto(home);
    await example(page, "Hedge XLM");
    const run = block(page, "ex_cover").locator(".run"),
      start = run.getByRole("button", { name: "Ký thật trên Testnet" });
    await expect(run.getByRole("button")).toHaveCount(1);
    await expect(run).toContainText("5 bước, 3 chữ ký");
    await start.click();
    await expect(run.locator(".progress li")).toHaveText([
      /^Mở ví thử/,
      "Đọc giá Testnet",
      "Chuẩn bị chữ ký đầu tiên",
    ]);
    await expect(run.locator(".progress [aria-current=step]")).toContainText("Mở ví thử");
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    }
    await run.getByRole("button", { name: "Hủy" }).click();
    await expect(run.locator(".progress")).toHaveCount(0);
    await expect(start).toBeEnabled();
  });

  test("lowers a capital Testnet cannot fund, then swaps test XLM for it before the first signature", async ({
    page,
  }) => {
    const short = {
      id: "short",
      type: "strategy",
      title: "Short XLM",
      wide: true,
      amount: 1000,
      asset: "USDC",
      shock: -30,
      days: 30,
      show: ["numbers", "graph"],
      legs: [leg("lend", "supply", ["wallet", 100])],
    };
    await model(page, [put(short), done]);
    const sent = await fakeTestnet(page);
    await page.goto(home);
    await say(page, "Tôi có 1,000 USDC");
    const run = block(page, "short").locator(".run"),
      steps = run.locator(".progress li");
    await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
    await expect(steps).toHaveText([
      /^Mở ví thử/,
      /^Đọc giá Testnet/,
      /^Đổi XLM thử sang USDC cho đủ vốn/,
      /^Chuẩn bị chữ ký đầu tiên/,
    ]);
    // Half of the 60 USDC on sale, so the next visitor finds some too.
    await expect(run.getByRole("alert")).toContainText("Vốn lớn nhất ký được lúc này là 30 USDC", {
      timeout: 20_000,
    });
    expect(sent).toHaveLength(0);
    for (const width of [320, 390, 1440]) {
      await page.setViewportSize({ width, height: 900 });
      expect(
        await page.evaluate(() => document.documentElement.scrollWidth - innerWidth),
      ).toBeLessThanOrEqual(0);
    }
    await run.getByRole("button", { name: "Giảm vốn còn 30 USDC" }).click();
    // The wallet is open already, so its step is gone and the plan goes on by itself.
    await expect(run).toContainText("vốn 30 USDC");
    await expect(steps).toHaveText([/^Đọc giá Testnet/, /^Đổi XLM thử/, /^Chuẩn bị/]);
    await expect(run.locator(".progress [aria-current=step]")).toContainText(
      "Đổi XLM thử sang USDC",
    );
    await expect.poll(() => sent.length).toBe(1);
    const { operations } = TransactionBuilder.fromXdr(sent[0], Networks.TESTNET) as unknown as {
      operations: object[];
    };
    expect(operations).toMatchObject([
      { type: "changeTrust" },
      { type: "pathPaymentStrictReceive", destAmount: "30.0000000", sendMax: "303.0000000" },
    ]);
    await run.getByRole("button", { name: "Hủy" }).click();
    await expect(run.getByRole("button", { name: "Ký thật trên Testnet" })).toBeEnabled();
  });

  test("keeps the way to a signature above the chat on a phone", async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await model(page);
    await page.route(/testnet\.stellar\.org|friendbot\.stellar\.org/, () => {});
    await page.goto(home);
    await example(page, "Hedge XLM");
    const run = block(page, "ex_cover").locator(".run");
    await run.getByRole("button", { name: "Ký thật trên Testnet" }).click();
    // What is under the last step must be the step itself, not the chat.
    await expect
      .poll(() =>
        run
          .locator(".progress li")
          .last()
          .evaluate((li) => {
            const { left, top, width, height } = li.getBoundingClientRect();
            return li.contains(document.elementFromPoint(left + width / 2, top + height / 2));
          }),
      )
      .toBe(true);
  });

  test("offers another try when no test wallet can be opened", async ({ page }) => {
    await model(page);
    await page.route(/testnet\.stellar\.org|friendbot\.stellar\.org/, (route) => route.abort());
    await page.goto(home);
    await example(page, "Hedge XLM");
    const run = block(page, "ex_cover").locator(".run"),
      start = run.getByRole("button", { name: "Ký thật trên Testnet" });
    await start.click();
    await expect(run.getByRole("alert")).toContainText("Chưa mở được ví thử", { timeout: 20_000 });
    await run.getByRole("button", { name: "Thử lại" }).click();
    await expect(run.locator(".progress")).toBeVisible();
    await expect(run.getByRole("alert")).toContainText("Chưa mở được ví thử", { timeout: 20_000 });
    // A changed plan is another question, so the old answer goes.
    await block(page, "ex_cover").getByRole("slider", { name: "LTV" }).fill("30");
    await expect(run.getByRole("alert")).toHaveCount(0);
    await expect(start).toBeEnabled();
  });

  test("places the exit in the demo wallet where signing is off", async ({ page }) => {
    await model(
      page,
      [
        put({
          id: "out",
          type: "exit",
          title: "Thoát USDY",
          wide: true,
          asset: "USDY",
          amount: 10000,
          unit: "token",
          limit: 1,
        }),
        done,
      ],
      [
        put({
          id: "out",
          type: "exit",
          title: "Thoát USDY",
          wide: true,
          asset: "USDY",
          amount: 10000,
          unit: "token",
          limit: 1,
          show: ["schedule", "sizes"],
          because: "Phần còn lại",
        }),
        done,
      ],
    );
    await sales(page);
    await page.goto("http://127.0.0.1:3413/");
    await say(page, "Thoát 10,000 USDY, lỗ tối đa 1%");
    await live(page);
    const made = block(page, "out");
    await expect(made.getByTestId("exit-answer")).toHaveText("Bán ngay 1,000, chờ bán 9,000");
    await page.locator(".chat-next").getByRole("button", { name: "Phần còn lại thì sao?" }).click();
    // 9,000 at 0.50495, a hair under the cheapest seller, against 200 USDC traded a day.
    await expect(made.getByTestId("plan-wait")).toContainText("4,544.55 USDC");
    await expect(made.getByTestId("plan-wait")).toContainText("ít nhất 23 ngày");
    await made.getByRole("button", { name: "Đặt lệnh chờ 9,000 USDY" }).click();
    const order = block(page, "wait_usdy");
    await expect(order.getByRole("textbox", { name: "Giá chờ, USDC" })).toHaveValue("0.50495");
    await order.getByRole("button", { name: "Thêm 9,000 USDY vào ví demo" }).click();
    await order.getByRole("button", { name: "Xem lại lệnh chờ" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /giữ/i }).hover();
    await page.mouse.down();
    await expect(page.getByRole("dialog", { name: "Đã đặt lệnh chờ" })).toBeVisible();
    await page.mouse.up();
    await page.getByRole("dialog").getByRole("button", { name: "Đóng" }).click();
    // Those 9,000 are promised, so selling now needs its own 1,000.
    await made.getByRole("button", { name: "Đặt lệnh bán 1,000 USDY" }).click();
    await expect(
      block(page, "sell_usdy").getByRole("textbox", { name: "Bạn trả, USDY" }),
    ).toHaveValue("1000");
    await expect(
      block(page, "sell_usdy").getByRole("button", { name: "Thêm 1,000 USDY vào ví demo" }),
    ).toBeVisible();
    // A holding that sells in full needs no plan.
    await made.getByRole("textbox", { name: "Đang giữ, USDY" }).fill("800");
    await page.keyboard.press("Enter");
    await expect(made.getByRole("button", { name: "Đặt lệnh bán 800 USDY" })).toBeVisible();
    await expect(made.getByRole("button", { name: /^Đặt lệnh chờ/ })).toHaveCount(0);
  });

  test("lists the ways out of a loan at the stated debt", async ({ page }) => {
    await model(page, [
      put({
        ...loan,
        id: "go",
        title: "Gỡ khoản vay",
        xlm: 20000,
        debt: 1300,
        shock: 0,
        controls: ["shock"],
        show: ["rescue", "numbers", "scene"],
      }),
      done,
    ]);
    await page.goto(home);
    await say(page, "Khoản vay 20,000 XLM thế chấp, nợ 1,300 USDC, gỡ thế nào?");
    const ways = block(page, "go").getByRole("region", { name: "Lối thoát" });
    await expect(block(page, "go").locator(".stats")).toContainText("1,300.00 USDC");
    await expect(ways.getByTestId("way-close")).toContainText("XLM");
    await expect(ways.locator("li")).not.toHaveCount(0);
  });

  const basket = {
    ...strategy,
    id: "ro",
    title: "Rổ BTC / ETH",
    amount: 1000,
    asset: "USDC",
    show: ["numbers", "graph", "payoff", "parts", "shocks", "steps"],
    metrics: [],
    legs: [
      { ...leg("btc", "buy", ["wallet", 50]), to: "BTC" },
      { ...leg("eth", "buy", ["wallet", 30]), to: "ETH" },
      leg("cash", "keep", ["wallet", 20]),
    ],
  };
  test("runs a strategy as a dry run, one step at a time and as a batch", async ({ page }) => {
    await model(page, [words("Đây."), put(basket), done]);
    await page.goto(home);
    await say(page, "Chia 1000 USDC vào BTC, ETH");
    const made = block(page, "ro"),
      press = (name: string) =>
        made.locator(".run, .run-more").getByRole("button", { name, exact: true }).click(),
      ran = made.locator(".strat-node[data-run=done]"),
      rows = made.locator(".run-log li");
    // One thing to press. The slower ways to run it are among the details.
    await expect(made.locator(".run").getByRole("button")).toHaveText(["Chạy trong ví demo"]);
    await expect(made.locator(".run-more")).toHaveCount(0);
    await made.getByRole("button", { name: "Chi tiết" }).click();
    await press("Chạy thử, không ký");
    await expect(made.locator(".run")).toBeInViewport();
    await expect(made.getByText("Kết quả chạy thử, số dư chưa đổi")).toBeVisible();
    await expect(rows).toHaveCount(3);
    await expect(ran).toHaveCount(0);
    await press("Từng bước");
    await expect(ran).toHaveCount(2);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("−500 USDC");
    // A changed scenario keeps the run. A changed plan starts a new one.
    await made.getByRole("slider", { name: "Toàn thị trường" }).fill("-20");
    await expect(rows).toHaveCount(1);
    await press("Tiếp tục");
    await made.getByRole("button", { name: "Tạm dừng" }).click();
    await expect(made.getByText(/^Đã chạy [12]\/3/)).toBeVisible();
    await press("Tiếp tục");
    await expect(made.getByText("Hoàn tất 3/3")).toBeVisible();
    await expect(rows).toHaveCount(3);
    await openPortfolio(page);
    await expect(page.getByTestId("run-ro")).toContainText("3/3 bước");
    await page.keyboard.press("Escape");
    await expect(page.locator(".drawer")).toHaveCount(0);
    await expect(made.getByText("Hoàn tất 3/3")).toBeVisible();
    await press("Chạy lại");
    await expect(ran).toHaveCount(0);
  });

  test("moves one token apart from the rest", async ({ page }) => {
    await model(page, [words("Đây."), put(basket), done]);
    await page.goto(home);
    await say(page, "Chia 1000 USDC vào BTC, ETH");
    const made = block(page, "ro"),
      pnl = made.getByTestId("desk-pnl");
    await made.getByRole("slider", { name: "Toàn thị trường" }).fill("-10");
    await expect(pnl).toContainText("−80");
    await made.getByRole("slider", { name: "Giá BTC" }).fill("20");
    await expect(pnl).toContainText("+70");
    await made.getByRole("slider", { name: "Toàn thị trường" }).fill("10");
    await expect(pnl).toContainText("+80");
  });

  test("draws a strategy, edits one step by words and keeps the old line to compare", async ({
    page,
  }) => {
    const safer = {
      ...strategy,
      legs: strategy.legs.map((l) =>
        l.id === "loan" ? { ...l, from: [{ id: "lend", share: 20 }] } : l,
      ),
    };
    const sent = await model(
      page,
      [words("Đây là chiến lược."), put(strategy), done],
      [words("Đã giảm vay."), put(safer), done],
    );
    await page.goto(home);
    await say(page, "Thế chấp 10000 XLM, vay 45%, nửa vào pool");
    const made = block(page, "st"),
      node = (name: string) => made.locator(".strat-node", { hasText: name }),
      health = made.getByTestId("desk-health"),
      pnl = made.getByTestId("desk-pnl");
    await expect(made.locator(".strat-node")).toHaveCount(5);
    await expect(node("Vay USDC")).toContainText("414 USDC");
    await expect(made.locator("[data-made=true]")).toContainText("Lãi vay ròng");
    // Every panel follows one price.
    await unfold(page, "st");
    await made.getByRole("button", { name: "−50%" }).click();
    await expect(made.locator(".strat-alert")).toContainText("Thanh lý");
    await expect(node("Gửi Blend")).toContainText("Thanh lý");
    const lost = await pnl.textContent();
    await made.getByRole("button", { name: "Hạ LTV về mức an toàn" }).click();
    await expect(made.locator(".strat-alert")).toHaveCount(0);
    await expect(pnl.locator("s")).toHaveText(lost!.replace(" USDC", ""));
    await expect(made.locator(".payoff-key")).toContainText("Bản trước");
    await page.getByRole("button", { name: "Hoàn tác" }).click();
    await expect(made.locator(".strat-alert")).toBeVisible();
    await node("Vay USDC").click();
    await expect(made.locator(".strat-step")).toContainText("Lãi vay");
    await made.locator(".strat-step").getByRole("button", { name: "Sửa với AI" }).click();
    await expect(page.locator(".chat-focus")).toContainText("Vay USDC");
    await say(page, "ít thôi");
    await expect(node("Vay USDC")).toContainText("184 USDC");
    await expect(health.locator("s")).toBeVisible();
    expect(sent[1]).toMatchObject({
      focus: "st",
      step: "loan",
      blocks: [{ id: "st", shock: -50 }],
    });
    // Shares from one source stay within the whole.
    await node("Pool").click();
    await made
      .locator(".strat-step")
      .getByRole("slider", { name: /từ Vay USDC/ })
      .fill("80");
    await expect(node("Dự trữ USDC")).toContainText("36.8 USDC");
  });

  test("runs a tool the model invented and shows its formulas", async ({ page }) => {
    await model(page, [words("Kéo giá cuối kỳ."), put(tool), done]);
    await page.goto(home);
    await say(page, "Mua đều mỗi tuần, nếu XLM lên 0.3 thì sao?");
    const made = block(page, "dca"),
      lead = made.locator("[data-lead=true] dd");
    await expect(lead).toHaveText("3,391.3 USDC");
    await expect(made.getByText("Giả định của AI")).toBeVisible();
    await made.getByRole("slider", { name: "Mỗi tuần" }).fill("100");
    await expect(lead).toHaveText("6,782.61 USDC");
    await expect(made.getByText("Giả định của AI")).toHaveCount(0);
    const typed = made.getByRole("textbox", { name: "Giá cuối kỳ, USDC" });
    await typed.fill("0.5");
    await typed.press("Enter");
    await expect(lead).toHaveText("11,304 USDC");
    await typed.fill("9");
    await typed.press("Enter");
    await expect(lead).toHaveText("11,304 USDC");
    const plot = made.locator(".curve [role=img]"),
      box = (await plot.boundingBox())!;
    await page.mouse.click(box.x + box.width * 0.25, box.y + box.height / 2);
    await expect(typed).toHaveValue(/^0\.2[56]$/);
    await made.getByRole("button", { name: "Công thức" }).click();
    await expect(made.locator("code").first()).toContainText(
      "[Mỗi tuần]*26/[xlm_price]*[Giá cuối kỳ]",
    );
  });

  test("keeps shares within the whole and opens the plan for signing", async ({ page }) => {
    await model(page, [words("Đây là cách chia."), put(plan), done]);
    await page.goto(home);
    await say(page, "Chia 1000 USDC");
    const made = block(page, "plan");
    await expect(made.locator(".flow-card").first()).toContainText("1,000 USDC");
    await made.getByRole("slider", { name: "Gửi vào Blend" }).fill("80");
    await expect(made.locator(".flow-card")).toContainText([
      "1,000 USDC",
      "800 USDC",
      "150 USDC",
      "50 USDC",
    ]);
    await made.getByRole("button", { name: "Xem lại và ký", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog.locator(".pay-row")).toHaveCount(2);
    await expect(dialog.locator(".pay-row").filter({ hasText: "Blend" })).toContainText("800 USDC");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(home);
    await expect(made.locator(".flow-card")).toHaveCount(4);
  });

  test("keeps the canvas when the model fails and never sends a secret", async ({ page }) => {
    const sent = await model(page, [words("Xong."), put(loan), done]);
    await page.goto(home);
    await say(page, "Thế chấp 10000 XLM, vay 40%, giá rơi 30%");
    await expect(block(page, "loan")).toBeVisible();
    await say(page, "thêm nữa");
    await expect(page.locator(".chat-turn [role=alert]")).toHaveText(
      "Số dư DeepSeek không đủ. Hãy chọn chế độ khác.",
    );
    await expect(block(page, "loan")).toBeVisible();
    await say(page, "S" + "A".repeat(55));
    await expect(page.locator(".chat-turn [role=alert]").last()).toContainText("khóa bí mật");
    await expect(page.locator(".chat")).not.toContainText("AAAA");
    expect(sent).toHaveLength(2);
    await page.getByRole("button", { name: "Làm mới" }).click();
    await expect(page.locator(".chat-tries button")).toHaveCount(3);
  });

  test("still answers three kinds of question without a model", async ({ page }) => {
    const calls: string[] = [];
    page.on("request", (r) => {
      if (r.url().includes("/api/")) calls.push(r.url());
    });
    await page.goto("/");
    await expect(page.getByText("Chưa nối AI")).toBeVisible();
    await say(page, "kể chuyện cười");
    await expect(page.locator(".chat-turn [role=alert]")).toContainText("Chưa nối DeepSeek");
    // What it does understand is offered right there.
    await page.getByRole("button", { name: /Thế chấp 10000 XLM/ }).click();
    await expect(block(page, "loan").locator(".verdict")).toHaveText("An toàn");
    await say(page, "Thoát 200,000 AQUA, lỗ tối đa 1%");
    await expect(page.locator(".board > .block")).toHaveCount(2);
    await expect(page.getByRole("button", { name: "Lấy giá thật" })).toBeVisible();
    // The next sentence changes the layout here too.
    await next(page, "Nếu cần ra gấp hôm nay?");
    await expect(page.locator(".chat-next button")).toHaveText([
      "Phần còn lại thì sao?",
      "Phân vân, nên bán hay giữ?",
    ]);
    expect(calls).toEqual([]);
  });

  const address = "GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
  const shx = {
    code: "SHX",
    issuer: "GDSTRSHXHGJ7ZIVRBXEYE5Q74XUVCUSEKEBR7UCHEUUEK72N7I7KJ6JH",
    balance: "90000",
    locked: "0",
    value: "900",
    slip: 14.2,
    frozen: false,
    clawback: false,
    freezable: false,
  };
  const account = {
    at: Date.now(),
    ledger: 200,
    price: 0.1,
    spendable: "40",
    shared: false,
    more: 2,
    blendMissing: false,
    pools: [],
    holdings: [
      shx,
      {
        code: "XLM",
        issuer: null,
        balance: "500",
        locked: "0",
        value: "50",
        frozen: false,
        clawback: false,
      },
    ],
    blend: {
      partial: false,
      reserves: [
        {
          code: "USDC",
          supplied: "0",
          backing: "0",
          debt: "570",
          collateral: 0.95,
          liability: 0.95,
        },
        {
          code: "XLM",
          supplied: "10000",
          backing: "10000",
          debt: "0",
          collateral: 0.75,
          liability: 0.75,
        },
      ],
    },
  };
  const look = { id: "vi", type: "wallet", title: "Ví w1", wide: true, wallet: "w1" };

  test("reads a pasted wallet without showing the model its address", async ({ page }) => {
    const sent = (await model(
        page,
        [words("SHX là phần khó bán nhất."), put(look), done],
        [
          words("Đây."),
          put({ ...loan, id: "guess", title: "Khoản vay w1", wallet: "w1", xlm: 77, ltv: 12 }),
          done,
        ],
      )) as unknown as (Sent & { wallets: object[] })[],
      reads: unknown[] = [];
    await page.route("**/api/wallet", (route) => {
      reads.push(route.request().postDataJSON());
      return route.fulfill({ json: account });
    });
    await page.goto(home);
    await say(page, "Kiểm tra ví " + address);
    const made = block(page, "vi");
    await expect(made.getByRole("heading", { name: "Ví GA5Z…KZVN" })).toBeVisible();
    await expect(made.getByTestId("wallet-total")).toHaveText("1,380 USDC");
    await expect(made.getByTestId("wallet-health")).toHaveText("1.25");
    await expect(made.getByTestId("risk-slip")).toContainText("14.2%");
    await expect(page.locator(".chat-ask")).toHaveText("Kiểm tra ví GA5Z…KZVN");
    expect(reads).toEqual([{ address }]);
    expect(sent[0].text).toBe("Kiểm tra ví w1");
    expect(sent[0].wallets).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain("GA5Z");
    await made.getByRole("slider", { name: "Biến động XLM" }).fill("-30");
    await expect(made.getByTestId("wallet-health")).toHaveAttribute("data-bad", "true");
    await made.getByRole("button", { name: "Mô phỏng" }).click();
    await expect(block(page, "wallet_loan").locator(".verdict")).toBeVisible();
    // The model asked for this wallet's loan with made-up figures. The real ones are used.
    await say(page, "mô phỏng khoản vay của ví");
    await expect(block(page, "guess").getByRole("textbox", { name: /^LTV/ })).toHaveValue("57");
    await expect(block(page, "guess").getByText("Giả định của AI")).toHaveCount(0);
    await made.getByRole("button", { name: "Kiểm tra thoát" }).click();
    await expect(block(page, "exit_shx")).toBeVisible();
    await page.getByRole("button", { name: "Hoàn tác" }).click();
    await expect(block(page, "exit_shx")).toHaveCount(0);
  });

  test("stops before the model when a wallet cannot be read", async ({ page }) => {
    const sent = await model(page);
    await page.route("**/api/wallet", (route) =>
      route.fulfill({
        status: 502,
        json: { message: "Stellar · This account is not active on Stellar." },
      }),
    );
    await page.goto(home);
    await say(page, "Kiểm tra ví " + address.slice(0, 50));
    await expect(page.locator(".chat-turn [role=alert]")).toContainText(
      "Địa chỉ Stellar không đúng",
    );
    await say(page, "Kiểm tra ví " + address);
    await expect(page.locator(".chat-turn [role=alert]").last()).toHaveText(
      "Tài khoản này chưa kích hoạt trên Stellar.",
    );
    await expect(page.locator("#ask")).toBeEnabled();
    expect(sent).toEqual([]);
  });

  for (const [width, height] of [
    [320, 568],
    [390, 844],
    [768, 1024],
    [1024, 700],
    [1440, 900],
  ] as const)
    test("fits at " + width + "×" + height, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await page.emulateMedia({ reducedMotion: "reduce" });
      await model(page, [
        words("Đủ các khối."),
        put({
          ...loan,
          show: ["scene", "numbers", "shocks"],
          controls: ["shock", "ltv", "xlm", "loops", "days"],
        }),
        put(tool),
        put(plan),
        put(compare),
        put({
          id: "out",
          type: "exit",
          title: "Thoát USDY",
          wide: false,
          asset: "USDY",
          amount: 10000,
          unit: "token",
          limit: 1,
        }),
        put({ id: "rates", type: "rates", title: "Lãi suất", wide: false }),
        put(look),
        done,
      ]);
      await page.route("**/api/wallet", (route) => route.fulfill({ json: account }));
      await sales(page);
      await page.goto(home);
      await say(page, "Dựng hết, xem cả " + address);
      await expect(page.locator(".board > .block")).toHaveCount(7);
      await live(page);
      await unfold(page, "out");
      await expect(block(page, "out").getByTestId("exit-best")).toContainText("1,000");
      await expect(page.locator("#ask")).toBeInViewport({ ratio: 1 });
      await expect
        .poll(() =>
          page.evaluate(() => {
            const wide = document.documentElement.clientWidth,
              out: string[] = [];
            for (const el of document.querySelectorAll<HTMLElement>(
              ".canvas :is(h2,h3,p,button,input,b,dd,dt,td,th,li)",
            )) {
              if (
                !el.checkVisibility() ||
                el.closest(".chat-next,.visually-hidden") ||
                el.classList.contains("visually-hidden")
              )
                continue;
              const b = el.getBoundingClientRect(),
                card = el.closest(".block")?.getBoundingClientRect();
              if (
                b.left < -1 ||
                b.right > wide + 1 ||
                (card && (b.right > card.right + 1 || b.left < card.left - 1))
              )
                out.push(el.tagName + " " + el.innerText.slice(0, 30));
            }
            if (document.documentElement.scrollWidth > wide) out.push("page");
            return out;
          }),
        )
        .toEqual([]);
    });
});
