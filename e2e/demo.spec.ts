import { expect, test, type Page } from "@playwright/test";
import { DEMO_KEY } from "../src/lib/demo/storage";
import { liveData, testFees } from "../tests/market-fixtures";
import type { MarketRequest } from "../src/lib/market/types";

const action=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const wallet=(page:Page)=>page.locator(".demo-wallet");
const card=(page:Page,id:number)=>page.locator('[data-node="'+id+'"]');
const stored=(page:Page)=>page.evaluate(k=>localStorage.getItem(k),DEMO_KEY);
// Dry run, single steps and batch share one menu beside the review button.
async function run(page:Page,name:string) {
  await page.locator(".demo-more").click();
  await page.locator(".demo-menu-list").getByRole("button",{name,exact:true}).click();
}
async function start(page:Page) {
  await page.goto("/studio?view=flow");
  await expect(page.locator(".sg-wires path")).toHaveCount(3);
  const mode=page.locator(".sg-mode select");
  if (await mode.count()) await mode.selectOption("offline");
  await expect(page.locator(".demo-review-open")).toBeEnabled();
}
async function draw(page:Page,text:string) {
  const input=page.locator(".sg-prompt textarea");
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveValue("");
}
async function checkLayout(page:Page) {
  await expect.poll(()=>page.evaluate(()=>{
    const overflow=Array.from(document.querySelectorAll<HTMLElement>(
      "body,.brandbar,.demo-account,.sg-work,.sg-card,.demo-actions,.demo-controls,.demo-progress,.demo-node-step,.demo-portfolio,.demo-history",
    )).filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className);
    const graph=document.querySelector(".sg-diagram")!.getBoundingClientRect();
    for(const wire of document.querySelectorAll<SVGGElement>(".sg-wires g")){
      const target=document.querySelector('[data-node="'+wire.dataset.to+'"]')!.getBoundingClientRect();
      const line=wire.querySelector("path")!;
      const end=line.getPointAtLength(line.getTotalLength());
      if(Math.abs(graph.left+end.x-target.left)>1 || Math.abs(graph.top+end.y-target.top-target.height/2)>1)
        overflow.push("wire");
    }
    return overflow;
  })).toEqual([]);
}

test.describe("Stellar demo wallet on the diagram",()=>{
  test.skip(process.env.LIVE_MARKETS==="1","Uses explicit scenarios or intercepted local market responses");
  test("runs the Vietnamese recurring buy starter with local AI and keeps pool balances separate",async({page})=>{
    test.skip(process.env.LIVE_STRATEGY_MODEL!=="1","Requires the opt-in Qwen strategy model on loopback.");
    test.setTimeout(75_000);
    await start(page);
    await page.locator(".language-select").selectOption("vi");
    await page.locator(".sg-mode select").selectOption("device");
    await action(page,"Xem thêm").click();
    await action(page,"Mua XLM định kỳ").click();
    await action(page,"Vẽ sơ đồ").click();
    await expect(page.locator('[data-kind="dca"]')).toContainText("600 USDC",{timeout:52_000});
    await expect(page.locator('[data-kind="pool"]')).toContainText("200 USDC");
    await run(page,"Chạy thử");
    await expect(page.locator(".demo-trial")).toContainText("200 USDC");
    expect(await stored(page)).toBeNull();
    await run(page,"Từng bước");
    await expect(wallet(page)).toContainText("400 USDC");
    await run(page,"Tiếp tục batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await expect(wallet(page)).toContainText("200 USDC");
    const saved=await stored(page);
    await page.setViewportSize({width:320,height:568});
    await card(page,2).locator(".sg-pick").click();
    const review=page.locator(".demo-review");
    await expect(review.locator("tbody td")).toHaveText(["400","200","0","100","0","400"]);
    await review.locator('[data-node="3"] button').click();
    await expect(review.locator(".demo-review-head")).toBeInViewport();
    await page.keyboard.press("ArrowLeft");
    await page.keyboard.press("ArrowLeft");
    await expect(review.locator(".demo-review-info")).toContainText("6 lần mua");
    await expect(review.locator("tbody td")).toHaveText(["1,000","400","0","2,400"]);
    await page.keyboard.press("Escape");
    expect(await stored(page)).toBe(saved);
  });

  test("rehearses the Vietnamese demo from an edited diagram to the final receipt offline",async({page})=>{
    const calls:string[]=[];
    await page.route("**/api/**",route=>{calls.push(route.request().url());return route.abort();});
    await start(page);
    await page.locator(".language-select").selectOption("vi");
    await draw(page,"Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày, đổi 30% sang XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.");
    const reply=page.locator(".sg-turn").last().locator("p").last();
    await draw(page,"Giải thích bước 3");
    await expect(reply).toContainText("Bước 3 dùng 200 USDC");
    await page.getByRole("slider",{name:"Tỷ lệ cho Gửi vào Blend"}).press("ArrowRight");
    await draw(page,"Tôi còn lại bao nhiêu?");
    await expect(reply).toContainText("190 USDC dự phòng");
    await run(page,"Chạy thử");
    await expect(page.locator(".demo-trial")).toContainText("190 USDC");
    await expect(wallet(page)).toContainText("1,000 USDC");
    expect(await stored(page)).toBeNull();
    await run(page,"Từng bước");
    await expect(wallet(page)).toContainText("490 USDC");
    await draw(page,"Số dư ví demo?");
    await expect(reply).toContainText("490 USDC");
    await card(page,1).locator(".sg-pick").click();
    const rows=page.locator(".demo-review tbody tr");
    await expect(rows.first().locator("td")).toHaveText(["1,000","490"]);
    await page.keyboard.press("Escape");
    await run(page,"Tiếp tục batch");
    await action(page,"Xem danh mục").click();
    const portfolio=page.getByRole("dialog");
    await expect(portfolio.locator(".sg-start")).toHaveText("190 USDC");
    await expect(portfolio.locator("dl")).toContainText("510 USDC");
    await expect(portfolio.locator("dl")).toContainText("1,200 XLM");
    await portfolio.locator("summary").click();
    await action(page,"Xem trên sơ đồ").click();
    await portfolio.locator('[data-node="2"] button').click();
    await expect(rows.first().locator("td")).toHaveText(["490","190"]);
    await expect(rows.last().locator("td")).toHaveText(["0","1,200"]);
    expect(calls).toEqual([]);
  });

  test("answers from the demo wallet locally during a run and separates the dry run projection",async({page})=>{
    const requests:string[]=[];
    await page.route("**/api/**",route=>{requests.push(route.request().url());return route.abort();});
    await start(page);
    await draw(page,"With 800 USDC, lend 50% on Blend at 4% APR, swap 30% to XLM at 4 XLM per USDC and keep the rest.");
    await run(page,"Step by step");
    await expect(wallet(page)).toContainText("600 USDC");
    const original=await stored(page);
    const mode=page.locator(".sg-mode select");
    if(await mode.count()) await mode.selectOption("device");
    await page.locator(".language-select").selectOption("vi");
    const reply=page.locator(".sg-turn").last().locator("p").last();
    await action(page,"Số dư ví").click();
    const prompt=page.locator(".sg-prompt textarea");
    await expect(prompt).toHaveValue("Số dư ví demo?");
    await expect(prompt).toBeFocused();
    await prompt.press("Enter");
    await expect(reply).toContainText("600 USDC");
    await draw(page,"Tôi còn lại bao nhiêu?");
    await expect(reply).toContainText("600 USDC");
    await expect(reply).not.toContainText("160 USDC");
    await expect(reply).not.toContainText("XLM");
    await draw(page,"Đã chạy đến bước nào?");
    await expect(reply).toContainText("1/3");
    await run(page,"Chạy thử");
    await expect(page.locator(".demo-trial")).toBeVisible();
    await draw(page,"Ví demo còn bao nhiêu USDC?");
    await expect(reply).toContainText("600 USDC");
    await expect(reply).toContainText("dự kiến còn 360 USDC");
    await page.locator(".language-select").selectOption("en");
    await expect(reply).toContainText("projected balance is 360 USDC");
    expect(await stored(page)).toBe(original);
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await draw(page,"How much XLM do I have in my demo wallet?");
    await expect(reply).toContainText("960 XLM");
    await expect(reply).not.toContainText("projected");
    expect(requests).toEqual([]);
  });

  test("opens the exact receipt from a booked card and reopens an earlier diagram after a later run",async({page})=>{
    const external:string[]=[];
    page.on("request",request=>{if(request.url().includes("/api/"))external.push(request.url());});
    await start(page);
    await draw(page,"With 800 USDC, lend 50% on Blend at 4% APR, swap 30% to XLM at 4 XLM per USDC and keep the rest.");
    await run(page,"Run batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    const raw=await stored(page);
    const cardTwo=page.locator('.sg-work [data-node="2"] .sg-pick');
    await cardTwo.click();
    const review=page.locator(".demo-review");
    const rows=review.locator("tbody tr");
    await expect(review.locator("h2")).toHaveText("240 USDC → 960 XLM");
    await expect(rows.first().locator("td")).toHaveText(["600","360"]);
    await expect(rows.last().locator("td")).toHaveText(["0","960"]);
    await expect(review.locator("input,.demo-controls,.demo-node-step,.sg-slider")).toHaveCount(0);
    await page.setViewportSize({width:320,height:568});
    await expect.poll(()=>review.evaluate(root=>[root,...root.querySelectorAll(
      ".demo-review-head,.demo-review-info,.demo-balances,.sg-frame,.sg-card",
    )].filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className))).toEqual([]);
    await page.setViewportSize({width:1280,height:800});
    await page.keyboard.press("ArrowRight");
    await expect(rows.first().locator("td")).toHaveText(["360","360"]);
    await expect(action(page,"Next step")).toBeDisabled();
    await review.locator('[data-node="1"] button').click();
    await expect(rows.first().locator("td")).toHaveText(["1,000","600"]);
    await expect(rows.last().locator("td")).toHaveText(["0","400"]);
    await page.keyboard.press("Escape");
    await expect(cardTwo).toBeFocused();
    expect(await stored(page)).toBe(raw);

    await draw(page,"With 300 USDC, pay Mai 100 USDC and keep the rest.");
    await run(page,"Run batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await page.reload();
    await expect(wallet(page)).toContainText("260 USDC");
    const saved=await stored(page);
    const draft=page.locator(".sg-prompt textarea");
    await draft.fill("My next draft");
    await wallet(page).click();
    const firstRun=page.locator(".demo-history").last();
    await firstRun.locator("summary").click();
    await firstRun.locator(".demo-open-review").click();
    await expect(review.locator(".sg-start")).toHaveText("800 USDC");
    await action(page,"Previous step").click();
    await expect(rows.first().locator("td")).toHaveText(["600","360"]);
    await expect(review.locator(".sg-wires path")).toHaveCount(3);
    await action(page,"Portfolio").click();
    await expect(firstRun.locator(".demo-open-review")).toBeFocused();
    await page.keyboard.press("Escape");
    await expect(draft).toHaveValue("My next draft");
    await expect(page.locator(".sg-work .sg-start")).toHaveText("1,000 USDC");
    expect(await stored(page)).toBe(saved);
    expect(external).toEqual([]);
  });

  test("keeps unfinished branches read-only and drops a reviewed run after another tab resets the wallet",async({context,page})=>{
    const other=await context.newPage();
    await Promise.all([start(page),start(other)]);
    await run(page,"Step by step");
    await expect(wallet(page)).toContainText("500 USDC");
    await card(page,1).locator(".sg-pick").click();
    await expect(page.locator(".demo-review [data-pending=true].sg-card")).toHaveCount(2);
    await expect(page.locator(".demo-review .sg-card button")).toHaveCount(1);
    await expect(page.locator(".demo-review")).not.toContainText("1,200 XLM");
    await expect(wallet(other)).toContainText("500 USDC");
    await wallet(other).click();
    await action(other,"Reset demo wallet").click();
    await action(other,"Reset wallet").click();
    await expect(page.locator(".demo-review")).toHaveCount(0);
    await expect(page.getByRole("dialog")).toContainText("no longer in the wallet");
    await expect(page.getByRole("dialog").locator(".sg-start")).toHaveText("1,000 USDC");
    await page.keyboard.press("Escape");
    await expect(page.locator(".demo-review-open")).toBeEnabled();
    expect(await stored(page)).toEqual(await stored(other));
  });

  test("starts in Vietnamese, dry runs without storage or API calls and advances on the node",async({page})=>{
    const external:string[]=[];
    page.on("request",r=>{if (r.url().includes("/api/") || r.url().startsWith("https:")) external.push(r.url());});
    await start(page);
    await page.locator(".language-select").selectOption("vi");
    await expect(wallet(page)).toContainText("1,000 USDC");
    await expect(page.locator(".primary")).toHaveCount(1);
    await run(page,"Chạy thử");
    await expect(page.locator(".demo-trial")).toContainText("200 USDC");
    await expect(wallet(page)).toContainText("1,000 USDC");
    expect(await stored(page)).toBeNull();
    await expect(card(page,1)).toHaveAttribute("data-state","simulated");
    await card(page,1).locator(".demo-node-step").click();
    await expect(wallet(page)).toContainText("500 USDC");
    await expect(card(page,1)).toHaveAttribute("data-state","executed");
    await expect(card(page,2)).toHaveAttribute("data-state","pending");
    await expect(page.locator("progress")).toHaveAttribute("value","1");
    const raw=await stored(page);
    await run(page,"Chạy thử");
    await expect(page.locator(".demo-trial")).toBeVisible();
    expect(await stored(page)).toEqual(raw);
    await card(page,2).locator(".demo-node-step").click();
    await expect(wallet(page)).toContainText("200 USDC");
    await page.reload();
    await expect(card(page,3).locator(".demo-node-step")).toBeVisible();
    await card(page,3).locator(".demo-node-step").click();
    await expect(page.locator(".demo-complete")).toContainText("3/3");
    await action(page,"Xem danh mục").click();
    const dialog=page.getByRole("dialog");
    await expect(dialog).toContainText("500 USDC");
    await expect(dialog).toContainText("1,200 XLM");
    await dialog.locator("summary").click();
    await expect(dialog.locator("li")).toHaveCount(3);
    await expect(dialog.locator("li").last()).toContainText("200 USDC giữ trong ví");
    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();
    expect(external).toEqual([]);
  });

  test("pauses a batch, resumes after a reload and resets only after explicit confirmation",async({page})=>{
    await start(page);
    await page.evaluate(()=>localStorage.setItem("daneon_strategy_runs_v1","unrelated"));
    await run(page,"Run batch");
    await expect(card(page,2)).toHaveAttribute("data-state","running");
    await action(page,"Pause batch").click();
    await expect(page.locator(".demo-review-open")).toBeVisible();
    await expect(wallet(page)).toContainText("500 USDC");
    await page.reload();
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await expect(wallet(page)).toContainText("200 USDC");
    await action(page,"View portfolio").click();
    const dialog=page.getByRole("dialog");
    await dialog.locator("summary").click();
    await expect(dialog.locator("li")).toHaveCount(3);
    await action(page,"Reset demo wallet").click();
    await action(page,"Cancel").click();
    await expect(dialog.locator("li")).toHaveCount(3);
    await action(page,"Reset demo wallet").click();
    await action(page,"Reset wallet").click();
    await expect(wallet(page)).toContainText("1,000 USDC");
    await expect(page.locator(".sg-rail")).toHaveCount(2);
    await expect(page.locator(".demo-review-open")).toBeEnabled();
    expect(await page.evaluate(()=>localStorage.getItem("daneon_strategy_runs_v1"))).toBe("unrelated");
  });

  test("stops on failure, restores the unfinished plan, repairs an unpriced swap and resumes",async({page})=>{
    await start(page);
    await draw(page,"With 1000 USDC, pay Mai 100 USDC, swap 50% to XLM and keep the rest.");
    await run(page,"Run batch");
    await expect(page.locator(".demo-fault")).toContainText("Stopped at step 2");
    await expect(card(page,2)).toHaveAttribute("data-state","blocked");
    await expect(card(page,3)).toHaveAttribute("data-state","pending");
    await expect(wallet(page)).toContainText("900 USDC");
    await page.reload();
    await expect(page.locator(".demo-more")).toHaveCount(0);
    await action(page,"Restore diagram").click();
    await expect(card(page,1)).toContainText("Mai");
    await card(page,2).locator(".sg-pick").click();
    await page.locator("#node-editor input[name=rate]").fill("4");
    await action(page,"Apply changes").click();
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toContainText("3/3");
    await expect(wallet(page)).toContainText("400 USDC");
    await wallet(page).click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.locator("summary")).toHaveCount(1);
    await dialog.locator("summary").click();
    await expect(dialog.locator("li").filter({hasText:"Mai"})).toHaveCount(1);
    await expect(dialog).toContainText("2,000 XLM");
  });

  test("blocks insufficient capital, resizes explicitly and prevents a changed graph from reusing a receipt",async({page})=>{
    await start(page);
    await draw(page,"With 1200 USDC, lend 50% on Blend at 5% APR and keep the rest.");
    await run(page,"Run batch");
    await expect(page.locator(".demo-fault")).toContainText("200 USDC");
    await draw(page,"How much is left?");
    await expect(page.locator(".sg-turn").last()).toContainText("1,000 USDC");
    await draw(page,"What's the next step?");
    await expect(page.locator(".sg-turn").last()).toContainText("Cannot continue");
    expect(await stored(page)).toBeNull();
    await action(page,"Use 1,000 USDC").click();
    await run(page,"Step by step");
    await expect(wallet(page)).toContainText("500 USDC");
    await draw(page,"With 400 USDC, pay Mai 100 USDC and keep the rest.");
    await expect(action(page,"Restore diagram")).toBeVisible();
    await expect(page.locator(".demo-more")).toHaveCount(0);
    await wallet(page).click();
    await action(page,"End current run").click();
    await action(page,"End run").click();
    await expect(wallet(page)).toContainText("500 USDC");
    await run(page,"Run batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await expect(wallet(page)).toContainText("400 USDC");
    await wallet(page).click();
    await expect(page.locator(".demo-history")).toHaveCount(2);
  });

  test("keeps steps idempotent on a double click and across tabs sharing the same wallet",async({page,context})=>{
    const other=await context.newPage();
    await Promise.all([start(page),start(other)]);
    await page.locator(".demo-more").click();
    await page.locator(".demo-step").evaluate((b:HTMLButtonElement)=>{b.click();b.click();});
    await expect(wallet(other)).toContainText("500 USDC");
    await expect(card(other,1)).toHaveAttribute("data-state","executed");
    await page.locator(".demo-more").click();
    await page.locator(".demo-batch").click();
    await expect(card(page,2)).toHaveAttribute("data-state","running");
    await other.locator(".demo-more").click();
    await other.locator(".demo-step").click();
    await expect(other.locator(".demo-fault")).toContainText("Another tab");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await expect(other.locator(".demo-complete")).toBeVisible();
    await expect(other.locator(".demo-fault")).toHaveCount(0);
    expect(await stored(page)).toEqual(await stored(other));
    await expect(wallet(other)).toContainText("200 USDC");
    await wallet(other).click();
    await expect(other.locator(".demo-history")).toHaveCount(1);
    await other.locator(".demo-history summary").click();
    await expect(other.locator(".demo-history li")).toHaveCount(3);
  });

  test("does not replace a saved pending allocation with the home page default on reload",async({page})=>{
    await start(page);
    await card(page,2).getByRole("slider").press("ArrowLeft");
    await expect(card(page,2)).toContainText("290 USDC");
    await run(page,"Step by step");
    await expect(wallet(page)).toContainText("500 USDC");
    await page.reload();
    await expect(page.locator(".demo-more")).toHaveCount(0);
    await action(page,"Restore diagram").click();
    await expect(card(page,2)).toContainText("290 USDC");
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await expect(wallet(page)).toContainText("210 USDC");
  });

  test("a failed second write leaves just the first receipt and allows an exact retry",async({page})=>{
    await page.addInitScript(key=>{
      const write=Storage.prototype.setItem;
      let count=0;
      Storage.prototype.setItem=function(k,v) {
        if (k===key && ++count===2) throw new DOMException("Storage full","QuotaExceededError");
        return write.call(this,k,v);
      };
    },DEMO_KEY);
    await start(page);
    await run(page,"Run batch");
    await expect(page.locator(".demo-fault")).toContainText("Stopped at step 2");
    await expect(card(page,2)).toHaveAttribute("data-state","blocked");
    await expect(wallet(page)).toContainText("500 USDC");
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await expect(wallet(page)).toContainText("200 USDC");
    await wallet(page).click();
    await page.locator(".demo-history summary").click();
    await expect(page.locator(".demo-history li")).toHaveCount(3);
    await expect(page.locator(".demo-portfolio")).toContainText("1,200 XLM");
  });

  test("verifies local state and never overwrites damaged history without asking",async({page})=>{
    await start(page);
    await page.evaluate(k=>localStorage.setItem(k,"{\"version\":0}"),DEMO_KEY);
    await page.reload();
    await expect(page.locator(".demo-fault")).toContainText("Cannot verify");
    await expect(page.locator(".demo-review-open")).toBeDisabled();
    await wallet(page).click();
    await action(page,"Reset demo wallet").click();
    await action(page,"Cancel").click();
    expect(await stored(page)).toBe('{"version":0}');
    await action(page,"Reset demo wallet").click();
    await action(page,"Reset wallet").click();
    await expect(wallet(page)).toContainText("1,000 USDC");
    await expect(page.locator(".demo-review-open")).toBeEnabled();
  });

  test("does not reprice an already settled Stellar quote when refreshing a downstream branch",async({page})=>{
    const queries:MarketRequest[]=[];
    let output="1100.0000001";
    await page.route("**/api/market",async route=>{
      const q:MarketRequest=route.request().postDataJSON();
      queries.push(q);
      const now=Date.now();
      if (q.kind==="fees") return route.fulfill({json:testFees(q.blend,now)});
      if (q.kind!=="live") return route.abort();
      const pool=liveData.pool!;
      return route.fulfill({json:{at:now,quotes:q.quotes.map(quote=>({...quote,at:now,hops:0,received:output})),
        pool:q.blend ? {...pool,at:now,USDC:{...pool.USDC,last:now},XLM:{...pool.XLM,last:now}} : null}});
    });
    await start(page);
    await draw(page,"With 250 USDC, swap 100% to XLM. Then pay Mai 30% of the XLM and keep the rest. Use market data.");
    await expect(card(page,1).locator(".sg-status")).toContainText("1,100");
    await run(page,"Step by step");
    await expect(wallet(page)).toContainText("750 USDC");
    output="1234";
    await action(page,"Refresh").click();
    await expect(page.locator(".sg-asof")).toContainText("Market snapshot");
    await expect(card(page,3).locator(".sg-value")).toContainText("770.0000001 XLM");
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toBeVisible();
    await wallet(page).click();
    await expect(page.locator(".demo-portfolio")).toContainText("770.0000001 XLM");
    expect(queries.filter(q=>q.kind==="live" && q.quotes.length)).toHaveLength(1);
    expect(queries.some(q=>q.kind==="history")).toBe(false);
  });

  test("keeps all seven decimal places accessible in the wallet on a 320px screen",async({page})=>{
    await start(page);
    await draw(page,"With 1000 USDC, pay Mai 0.0000001 USDC and keep the rest.");
    await run(page,"Step by step");
    await page.setViewportSize({width:320,height:568});
    await expect(wallet(page)).toHaveAccessibleName(/999\.9999999 USDC/);
    await checkLayout(page);
    await wallet(page).click();
    await expect(page.getByRole("dialog").locator(".sg-start")).toHaveText("999.9999999 USDC");
    await checkLayout(page);
  });

  test("keeps diagram controls usable on desktop and compact phones in both languages",async({page})=>{
    await start(page);
    for (const locale of ["vi","en"]) {
      await page.locator(".language-select").selectOption(locale);
      for (const [width,height] of [[320,568],[375,667],[390,844],[671,844],[720,840],[960,710],[1440,900]]) {
        await page.setViewportSize({width,height});
        await page.evaluate(async()=>{await document.fonts.ready; window.scrollTo(0,0);});
        await checkLayout(page);
        await expect(page.locator(".demo-actions")).toBeInViewport({ratio:1});
        await expect(page.locator(".sg-prompt textarea")).toBeInViewport({ratio:1});
        await expect(page.locator(".sg-compose-actions button")).toBeInViewport({ratio:1});
      }
    }
    await page.setViewportSize({width:320,height:568});
    await page.locator(".demo-more").click();
    await page.locator(".demo-step").click();
    await expect(card(page,2).locator(".demo-node-step")).toBeEnabled();
    await checkLayout(page);
    await page.locator(".demo-more").click();
    await page.locator(".demo-batch").click();
    await expect(page.locator(".demo-complete")).toBeVisible();
    await wallet(page).click();
    await page.locator(".demo-history summary").click();
    await checkLayout(page);
  });
});
