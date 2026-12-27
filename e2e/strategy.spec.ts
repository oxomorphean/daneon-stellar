import { expect, test, type Page } from "@playwright/test";
import { examples, initial, introduction, proposalPrompt } from "../src/lib/strategy/examples";

const prompt = (page:Page) => page.getByRole("textbox",{ name:"Describe a strategy or ask a follow-up" });
const step = (page:Page,id:number) => page.locator('[data-node="' + id + '"]');
const selectView = (page:Page,name:string) => page.getByRole("group",{name:"Choose view"}).getByRole("button",{name,exact:true});
async function expandDetails(page:Page) {
  const toggle=page.getByRole("button",{name:"Details",exact:true});
  await expect(toggle).toHaveAttribute("aria-expanded","false");
  await expect(page.getByRole("group",{name:"Choose view"})).toBeHidden();
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded","true");
  await expect(page.getByRole("group",{name:"Choose view"})).toBeVisible();
}
async function start(page:Page) {
  await page.goto("/studio");
  await expect(page.locator(".sg-wires path")).toHaveCount(3);
  const mode = page.getByRole("combobox",{name:"Generation mode"});
  if (await mode.count()) await mode.selectOption("offline");
}

async function draw(page:Page,text:string) {
  await prompt(page).fill(text);
  await prompt(page).press("Enter");
}

async function screenshot(page:Page,name:string) {
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({path:".artifacts/" + name + ".png",fullPage:true});
}

async function checkGeometry(page:Page) {
  await expect.poll(() => page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll<HTMLElement>("[data-node]"));
    const overflow = Array.from(document.querySelectorAll<HTMLElement>(
      "body,.sg-board,.sg-card,.sg-pick,.sg-value,.sg-about,.sg-slider,.sg-share,.sg-amount,.sg-start,.sg-panel,.sg-caption,.sg-hero,.sg-details-bar,.sg-fields label,.brandbar,.sg-compose-actions,.sg-prompt",
    )).filter(el => el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1)
      .map(el => el.className + " " + el.innerText);
    const graph = document.querySelector(".sg-diagram")!.getBoundingClientRect();
    const wires = Array.from(document.querySelectorAll<SVGGElement>(".sg-wires g"));
    if (nodes.length !== wires.length + 1) overflow.push("wrong wire count");
    for (const wire of wires) {
      const from = nodes.find(n => n.dataset.node === wire.dataset.from)?.getBoundingClientRect();
      const to = nodes.find(n => n.dataset.node === wire.dataset.to)?.getBoundingClientRect();
      const line = wire.querySelector("path")!;
      const a = line.getPointAtLength(0), b = line.getPointAtLength(line.getTotalLength());
      if (!from || !to || Math.abs(graph.left+b.x-to.left)>1 || Math.abs(graph.top+b.y-to.top-to.height/2)>1 ||
         Math.min(Math.abs(graph.left+a.x-from.right),Math.abs(graph.top+a.y-from.bottom))>1) overflow.push("disconnected");
    }
    for (const [i,first] of nodes.entries()) for (const second of nodes.slice(i+1)) {
      const a = first.getBoundingClientRect(), b = second.getBoundingClientRect();
      if (a.right > b.left && b.right > a.left && a.bottom > b.top && b.bottom > a.top) overflow.push("overlap");
    }
    return overflow;
  })).toEqual([]);
}

test("uses the white canvas and reacts locally to a slider, rate, missing value, overage and undo", async ({page}) => {
  const external:string[] = [];
  page.on("request",req => { if (!req.url().startsWith("http://127.0.0.1:3411/") || req.url().includes("/api/")) external.push(req.url()); });
  await page.setViewportSize({width:960,height:730});
  await page.emulateMedia({colorScheme:"dark"});
  await start(page);
  await expect(page.locator("body")).toHaveCSS("background-color","rgb(255, 255, 255)");
  await expect(page.locator("h1")).toHaveCSS("font-size","36px");
  await expect(page.locator(".sg-start b")).toHaveCSS("font-size","48px");
  await expect(page.locator(".primary")).toHaveCount(1);
  await expect(page.locator(".sg-metric")).toBeHidden();
  await expandDetails(page);
  await expect(page.locator(".sg-metric")).toHaveText("6.1643835 USDC");
  await checkGeometry(page);
  await screenshot(page,"strategy-desktop");
  const slider = page.getByRole("slider",{name:"Lend on Blend allocation"});
  await slider.press("ArrowRight");
  await expect(step(page,1)).toContainText("510 USDC");
  await expect(step(page,3)).toContainText("190 USDC");
  await expect(page.locator(".sg-metric")).toHaveText("6.2876712 USDC");
  await slider.press("End");
  await expect(page.locator(".sg-warning")).toContainText("300 USDC over budget");
  await expect(page.locator(".sg-wires g[data-blocked=true] path").first()).toHaveCSS("stroke-dasharray","3px, 7px");
  await page.getByRole("button",{name:"Undo"}).click();
  await expect(step(page,3)).toContainText("200 USDC");
  await page.getByRole("textbox",{name:"Days",exact:true}).fill("365");
  await expect(page.locator(".sg-metric")).toHaveText("25 USDC");
  await selectView(page,"Exchange rates").click();
  await page.getByRole("textbox",{name:"XLM per USDC"}).fill("");
  await expect(step(page,2)).toContainText("Set XLM per USDC");
  await page.getByRole("textbox",{name:"XLM per USDC"}).fill("3");
  await expect(step(page,2)).toContainText("900 XLM");
  await page.getByRole("button",{name:"How much is left?"}).click();
  await prompt(page).press("Enter");
  await expect(page.getByText("200 USDC reserved.")).toBeVisible();
  // The only one opens a review. Nothing is booked or signed from the canvas.
  await expect(page.getByRole("button",{name:/sign|send|connect|execute/i})).toHaveText(["Review and sign"]);
  expect(external).toEqual([]);
});

test("honors a fractional percentage on the card, slider and keyboard",async({page}) => {
  await start(page);
  await draw(page,"With 1000 USDC, lend 0.5% on Blend and keep the rest.");
  const slider = page.getByRole("slider",{name:"Lend on Blend allocation"});
  await expect(slider).toHaveValue("0.5");
  await expect(step(page,1)).toContainText("5 USDC");
  await slider.press("ArrowRight");
  await expect(slider).toHaveValue("0.6");
  await expect(step(page,1)).toContainText("6 USDC");
  await expect(step(page,2)).toContainText("994 USDC");
});

test("draws unequal topology, follows up in context and preserves the board on errors",async({page}) => {
  await page.setViewportSize({width:960,height:760});
  await start(page);
  await page.getByRole("button",{name:"Swap and split"}).click();
  await expect(prompt(page)).toHaveValue(examples[0].text);
  await page.getByRole("button",{name:"Draw strategy"}).click();
  await expect(step(page,2)).toContainText("960 XLM");
  await expect(page.locator('[data-from="1"] path')).toHaveCount(2);
  await step(page,2).getByRole("button").click();
  await expect(page.locator('.sg-wires [data-muted=false]')).toHaveCount(2);
  await expect(page.locator('.sg-wires [data-to="3"]')).toHaveAttribute("data-muted","true");
  await page.keyboard.press("Escape");
  await expect(page.locator('.sg-wires [data-muted=true]')).toHaveCount(0);
  await expandDetails(page);
  await expect(selectView(page,"Payouts")).toBeVisible();
  await expect(selectView(page,"Interest")).toHaveCount(0);
  await checkGeometry(page);
  await screenshot(page,"strategy-swap");
  await draw(page,"Change Vault to 40%");
  await expect(step(page,2)).toContainText("1,280 XLM");
  await expect(step(page,3)).toContainText("1,920 XLM");
  await draw(page,"Add pay An 100 from step 1");
  await expect(step(page,4)).toContainText("100 XLM");
  await expect(step(page,3)).toContainText("1,820 XLM");
  await draw(page,"Bỏ nhánh Vault");
  await expect(page.locator(".sg-card")).toHaveCount(4);
  await expect(step(page,2)).toContainText("3,100 XLM");
  await expect(step(page,3)).toContainText("An");
  await draw(page,"Sign XDR");
  await expect(page.locator("main").getByRole("alert")).toContainText("planning tool");
  await expect(step(page,2)).toContainText("3,100 XLM");
  await page.getByRole("button",{name:"Undo"}).click();
  await expect(step(page,2)).toContainText("1,280 XLM");
  await page.getByRole("button",{name:"Redo"}).click();
  await expect(step(page,2)).toContainText("3,100 XLM");
});

test("keeps follow-ups local and refuses to redirect a missing recipient",async({page}) => {
  await start(page);
  await draw(page,"With 1000 XLM, pay Lan 50 and keep the rest.");
  await expect(step(page,1)).toContainText("50 XLM");
  const requests:string[] = [];
  page.on("request",req => { if (req.url().includes("/api/")) requests.push(req.url()); });
  await draw(page,"What if Bình gets 250?");
  await expect(page.locator("main [role=alert]")).toContainText("Name a single");
  await expect(step(page,1)).toContainText("50 XLM");
  await expect(step(page,2)).toContainText("950 XLM");
  await draw(page,"Đổi Lan thành 350 XLM");
  await expect(step(page,1)).toContainText("350 XLM");
  await draw(page,"Tôi còn lại bao nhiêu?");
  await expect(page.getByText("650 XLM reserved.",{exact:true})).toBeVisible();
  await page.getByRole("button",{name:"Undo"}).click();
  await expect(step(page,1)).toContainText("50 XLM");
  expect(requests).toEqual([]);
});

test("funds a payment in the original currency beside a swap, even when the rate changes",async({page}) => {
  test.setTimeout(65_000);
  await page.goto("/studio");
  await expect(page.locator(".sg-wires path")).toHaveCount(3);
  await draw(page,"Có 2400 XLM. Đổi 50% sang USDC với tỷ giá 0.25 USDC mỗi XLM, trả Khánh 150 XLM và giữ phần còn lại.");
  await expect(step(page,2)).toContainText("Khánh",{timeout:55_000});
  await expect(step(page,1)).toContainText("300 USDC");
  await expect(step(page,2)).toContainText("150 XLM");
  await expect(step(page,3)).toContainText("1,050 XLM");
  await expect(page.locator('[data-from="0"] path')).toHaveCount(3);
  await draw(page,"Đổi tỷ giá thành 0.5");
  await expect(step(page,1)).toContainText("600 USDC");
  await expect(step(page,2)).toContainText("150 XLM");
  await expect(step(page,3)).toContainText("1,050 XLM");
  await checkGeometry(page);
});

test("edits the source, adds an asset conversion and updates generated comparison controls",async({page}) => {
  await start(page);
  await draw(page,"Chia đều 900 XLM cho Lan, Phúc và Minh.");
  await expect(step(page,3)).toContainText("300 XLM");
  await step(page,0).getByRole("button").click();
  await page.getByLabel("Amount in XLM").fill("1200");
  await page.getByRole("button",{name:"Apply changes"}).click();
  await expect(step(page,3)).toContainText("400 XLM");
  await draw(page,"Thêm nhánh đổi 25% sang USDC");
  await expect(step(page,4)).toContainText("Set USDC per XLM");
  await step(page,4).getByRole("button").click();
  await page.getByRole("region",{name:"Edit step"}).getByLabel("USDC per XLM").fill("0.25");
  await page.getByRole("button",{name:"Apply changes"}).click();
  await expect(step(page,4)).toContainText("75 USDC");
  await expect(step(page,3)).toContainText("300 XLM");
  await draw(page,"With 1200 USDC, use 60% to buy XLM in 6 purchases at 4 XLM per USDC, put 20% in an XLM liquidity pool at 4 XLM per USDC and keep the rest.");
  await expandDetails(page);
  await expect(selectView(page,"Buy schedule")).toBeVisible();
  await selectView(page,"Buy schedule").click();
  await expect(page.locator(".sg-metric")).toContainText("120 USDC each");
  await page.getByRole("region",{name:"Strategy views"}).getByLabel("Number of buys").fill("12");
  await expect(page.locator(".sg-metric")).toContainText("60 USDC each");
  await selectView(page,"Pool risk").click();
  await page.getByRole("slider",{name:/Relative price/}).press("End");
  await expect(page.locator(".sg-shock b")).toHaveText("-13.40%");
  await checkGeometry(page);
  await screenshot(page,"strategy-pool");
});

for (const width of [320,390,495,666,767,845,960,1440]) {
  test("keeps branches and SVG endpoints aligned at " + width + "px",async({page}) => {
    await page.setViewportSize({width,height:844});
    await start(page);
    await checkGeometry(page);
    if ([320,390,1440].includes(width)) await screenshot(page,"strategy-"+width);
    for (const [i,item] of examples.entries()) {
      await draw(page,item.text);
      await expect(page.locator(".sg-last")).toHaveText(item.text);
      await checkGeometry(page);
      if ([320,390,960,1440].includes(width) && i<2) await screenshot(page,"strategy-"+i+"-"+width);
    }
    await draw(page,"With 922337203685.4775807 XLM, pay Aleksandr 123456789.1234567 and keep the rest.");
    await expect(step(page,1)).toContainText("123,456,789.1234567 XLM");
    await checkGeometry(page);
  });
}

test("the live model chooses branches, then generates a new step in context",async({page}) => {
  test.skip(process.env.LIVE_STRATEGY_MODEL !== "1","Opt-in local Qwen3");
  test.setTimeout(160_000);
  const unexpected:string[] = [];
  page.on("request",req => { if (!req.url().startsWith("http://127.0.0.1:3411/")) unexpected.push(req.url()); });
  await page.setViewportSize({width:960,height:860});
  await page.goto("/studio");
  await expect(page.getByLabel("Generation mode")).toHaveValue("device");
  for (const [q,amount,count] of [
    ["Chia đều 900 XLM cho Lan, Phúc và Minh.","300 XLM",3],
    [examples[0].text,"960 XLM",3],
    ["Add pay Lan 50 from step 1","50 XLM",4],
  ] as const) {
    const result = page.waitForResponse(resp=>resp.url().endsWith("/api/strategy") && resp.request().method()==="POST",{timeout:55_000});
    await draw(page,q);
    const r = await result;
    expect(r.status(),await r.text()).toBe(200);
    await expect(page.locator(".sg-card")).toHaveCount(count+1);
    await expect(step(page,count === 4 ? 4 : 2)).toContainText(amount);
  }
  await expect(step(page,3)).toContainText("2,190 XLM");
  await expect(page.locator('[data-from="1"] path')).toHaveCount(3);
  await checkGeometry(page);
  await screenshot(page,"strategy-ai");
  // The generated edit is a plan only. The 800 USDC swap funds all three children.
  const wallet=page.locator(".demo-wallet");
  await expect(wallet).toContainText("1,000 USDC");
  await page.locator(".demo-more").click();
  await page.locator(".demo-dry").click();
  await expect(page.locator(".demo-trial")).toContainText("200 USDC");
  await expect(wallet).toContainText("1,000 USDC");
  await step(page,1).locator(".demo-node-step").click();
  await expect(wallet).toContainText("200 USDC");
  await expect(step(page,2)).toHaveAttribute("data-state","pending");
  await checkGeometry(page);
  await page.locator(".demo-more").click();
  await page.locator(".demo-batch").click();
  await expect(page.locator(".demo-complete")).toContainText("4/4");
  await wallet.click();
  await expect(page.locator(".demo-portfolio dl")).toContainText("2,190 XLM");
  await page.locator(".demo-history summary").click();
  await expect(page.locator(".demo-history li")).toHaveCount(4);
  expect(unexpected).toEqual([]);
});

test("generates a comparison from a follow-up and recalculates branches when a row is selected",async({page}) => {
  await page.setViewportSize({width:960,height:680});
  await start(page);
  await expect(page.locator(".sg-diagram")).toBeInViewport({ratio:1});
  await draw(page,"So sánh lãi suất 3%, 5% và 8%");
  await expect(page.locator(".sg-comparison li")).toHaveCount(3);
  await expect(page.locator(".sg-comparison")).toContainText("9.8630136 USDC");
  await page.getByRole("button",{name:"Use 8 APR"}).click();
  await expect(step(page,1)).toContainText("8% APR");
  await expect(page.getByRole("button",{name:"Current 8 APR"})).toBeDisabled();
  await page.getByRole("button",{name:"Undo"}).click();
  await expect(step(page,1)).toContainText("5% APR");
  await draw(page,examples[0].text);
  await draw(page,"Compare swap rates of 2, 3 and 4");
  await expect(page.locator(".sg-comparison li").first()).toContainText("Vault · 480 XLM");
  await page.getByRole("button",{name:"Use 2 XLM per USDC"}).click();
  await expect(step(page,2)).toContainText("480 XLM");
  await expect(step(page,3)).toContainText("1,120 XLM");
  await checkGeometry(page);
  await screenshot(page,"strategy-comparison");
  await page.setViewportSize({width:320,height:700});
  await checkGeometry(page);
  await screenshot(page,"strategy-comparison-mobile");
  await draw(page,"Compare swap rates of 3 and 3");
  await expect(page.locator("main [role=alert]")).toContainText("distinct");
  await expect(step(page,2)).toContainText("480 XLM");
});

test("a cancelled or malformed response never replaces the drawing, never retries offline",async({page}) => {
  test.skip(process.env.LIVE_STRATEGY_MODEL !== "1","Uses the configured provider selector with intercepted requests");
  let release!: () => void;
  const delayed = new Promise<void>(resolve => { release=resolve; });
  let calls = 0;
  await page.route("**/api/strategy",async route => {
    if (route.request().method() !== "POST") return route.continue();
    calls++;
    if (calls === 1) {
      await delayed;
      return route.fulfill({json:{provider:"device",plan:initial}});
    }
    if (calls === 2) return route.fulfill({json:{provider:"device",plan:{...initial,capital:"2000"}}});
    return route.fulfill({status:502,json:{message:"Unable to generate this diagram."}});
  });
  await page.goto("/studio");
  await page.getByRole("slider",{name:"Lend on Blend allocation"}).press("ArrowRight");
  await expect(step(page,1)).toContainText("510 USDC");
  await draw(page,introduction);
  await expect.poll(()=>calls).toBe(1);
  await expect(step(page,1).getByRole("slider")).toBeDisabled();
  await page.getByRole("button",{name:"Cancel"}).click();
  await expect(page.getByText(/Drawing cancelled/)).toBeVisible();
  expect(calls).toBe(1);
  release();
  await draw(page,introduction);
  await expect(page.locator("main [role=alert]")).toContainText("starting amount");
  await expect(step(page,1)).toContainText("510 USDC");
  await draw(page,introduction);
  await expect(page.locator("main [role=alert]")).toHaveText("Unable to generate this diagram.");
  await expect(step(page,1)).toContainText("510 USDC");
  await expect(prompt(page)).toHaveValue(introduction);
  expect(calls).toBe(3);
  await page.getByLabel("Generation mode").selectOption("offline");
  await draw(page,examples[0].text);
  await expect(step(page,2)).toContainText("960 XLM");
  expect(calls).toBe(3);
});

test("the local model can propose an editable split without inventing APR or quotes",async({page}) => {
  test.skip(process.env.LIVE_STRATEGY_MODEL !== "1","Opt-in local Qwen3");
  test.setTimeout(90_000);
  await page.setViewportSize({width:960,height:680});
  await page.goto("/studio");
  await expect(page.getByLabel("Generation mode")).toHaveValue("device");
  await expect(page.locator(".sg-wires path")).toHaveCount(3);
  await screenshot(page,"strategy-home");
  await page.getByRole("button",{name:"Suggest a split"}).click();
  await expect(prompt(page)).toHaveValue(proposalPrompt);
  await page.getByRole("button",{name:"Draw strategy"}).click();
  await expect(page.locator(".sg-proposed")).toContainText("AI-suggested",{timeout:55_000});
  await expect(step(page,0)).toContainText("1,000 USDC");
  await expect(page.locator(".demo-wallet")).toContainText("1,000 USDC");
  await expect(page.locator('[data-kind="swap"]')).toContainText("Set XLM per USDC");
  await expect(page.locator('[data-kind="lend"]')).not.toContainText("APR");
  const reserve = page.locator('[data-kind="reserve"] .sg-value');
  const before = await reserve.innerText();
  await page.locator('[data-kind="lend"] input').press("ArrowLeft");
  await expect(reserve).not.toHaveText(before);
  await expect(page.locator(".sg-proposed")).toBeVisible();
  await page.getByRole("button",{name:"Undo"}).click();
  await expect(reserve).toHaveText(before);
  await checkGeometry(page);
  await screenshot(page,"strategy-proposal");
});

test("one Vietnamese request creates a graph and an editable what-if table",async({page}) => {
  test.setTimeout(65_000);
  await page.setViewportSize({width:960,height:760});
  await page.goto("/studio");
  await expect(page.locator(".sg-wires path")).toHaveCount(3);
  const text = "Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày và giữ phần còn lại. So sánh tỷ lệ gửi 30%, 50% và 70%.";
  await draw(page,text);
  await expect(page.locator(".sg-comparison li")).toHaveCount(3,{timeout:55_000});
  await expect(step(page,1)).toContainText("500 USDC");
  await expect(page.locator(".sg-comparison li").last()).toContainText("8.6301369 USDC");
  await expect(page.locator(".sg-toolbar h2")).toContainText(process.env.LIVE_STRATEGY_MODEL === "1" ? "Local AI" : "Offline rules");
  await checkGeometry(page);
  await screenshot(page,"strategy-vi");
  await page.getByRole("button",{name:"Use 70 allocation"}).click();
  await expect(step(page,1)).toContainText("700 USDC");
  await expect(step(page,2)).toContainText("300 USDC");
  await page.getByRole("button",{name:"Undo"}).click();
  await expect(step(page,1)).toContainText("500 USDC");
});
