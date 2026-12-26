import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { exampleText } from "../src/lib/market/intent";
import { HOUR, type MarketRequest } from "../src/lib/market/types";
import { liveData, series, testFees } from "../tests/market-fixtures";

const real=process.env.LIVE_MARKETS==="1";
const promptVi="Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại. Backtest 60 ngày, giữ 7 ngày.";
const node=(page:Page,id:number)=>page.locator('[data-node="'+id+'"]');
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const stats=(page:Page)=>page.locator(".sg-stats");
const description=(page:Page)=>page.getByRole("textbox",{name:/Describe a strategy/});
// Dry run, single steps and batch share one menu beside the review button.
async function run(page:Page,name:string) {
  await page.locator(".demo-more").click();
  await page.locator(".demo-menu-list").getByRole("button",{name,exact:true}).click();
}
async function start(page:Page) {
  await page.goto("/studio");
  await expect(page.locator(".sg-wires path")).toHaveCount(3);
  const mode=page.getByLabel("Generation mode");
  if (!real && await mode.count()) await mode.selectOption("offline");
}
async function ask(page:Page,raw:string) {
  await description(page).fill(raw);
  const submit=page.locator(".sg-prompt").getByRole("button",{name:/^(Draw strategy|Ask)$/});
  await submit.click();
  await expect(submit).toBeVisible({timeout:55_000});
}
async function geometry(page:Page) {
  await expect.poll(()=>page.evaluate(()=>{
    const overflow=Array.from(document.querySelectorAll<HTMLElement>(
      "body,.sg-views,.sg-card,.sg-stats,.sg-panel,.sg-pick,.sg-chart,.sg-table,.sg-horizon,.sg-filter,.sg-asof,.sg-time,.sg-settlement,.sg-trace-note",
    )).filter(el=>el.clientWidth+1<el.scrollWidth).map(el=>el.className);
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

async function withEvidence(page:Page) {
  const state={queries:[] as MarketRequest[],badQuote:false,failFees:false,failHistory:false,delay:0,
    output:"",supply:liveData.pool!.USDC.supply};
  await page.route("**/api/market",async route=>{
    const q:MarketRequest=route.request().postDataJSON();
    state.queries.push(q);
    const now=Date.now();
    if(q.kind==="history"){
      if(state.failHistory) return route.fulfill({status:502,json:{message:"Missing historical evidence."}});
      const data=series(q.days*24,q.assets,Math.floor(now/HOUR)*HOUR-q.days*24*HOUR,"0.25",.08);
      for(const a of data.rates) {
        a.rows[6][2]=true;
        a.rows[15][1]=2;
        a.rows[167][3]=100;
        a.rows[167][4]="0.99";
      }
      return route.fulfill({json:data});
    }
    if(q.kind==="fees"){
      if(state.failFees) return route.fulfill({status:502,json:{message:"Fee source unavailable."}});
      return route.fulfill({json:testFees(q.blend,now)});
    }
    if(q.kind==="exit") return route.abort();
    const pool=liveData.pool!;
    const quotes=q.quotes.map(v=>({...v,at:now,hops:0,received:state.output || String(Number(v.amount)*4),
      amount:state.badQuote?"9":v.amount}));
    if(state.delay && q.quotes.length) await new Promise(done=>setTimeout(done,state.delay));
    return route.fulfill({json:{at:now,quotes,pool:q.blend ? {...pool,at:now,USDC:{...pool.USDC,supply:state.supply,last:now},XLM:{...pool.XLM,last:now}} : null}});
  });
  return state;
}

test.describe("Market views with deterministic network responses",()=>{
  test.skip(real,"Uses local test responses only");
  test("presents funded amounts together and preserves the full quote and APR behind the preview",async({page})=>{
    const state=await withEvidence(page);
    state.output="2135.9876543";
    state.supply="6.55789";
    await start(page);
    await ask(page,"Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại. Lấy lãi suất, tỷ giá và phí giao dịch");
    await expect(page.locator(".sg-asof")).toContainText("Market snapshot");
    await expect(page.locator(".sg-amount .sg-value")).toHaveText(["−600 USDC","−250 USDC","150 USDC"]);
    await expect(page.locator(".sg-share")).toHaveText(["60%","25%","15%"]);
    await expect(node(page,1).locator(".sg-status")).toHaveText("≈ 6.56% APR");
    await expect(node(page,2).locator(".sg-status")).toHaveText("≈ +2,135.99 XLM");
    await node(page,2).getByRole("button").click();
    await expect(page.getByRole("region",{name:"Edit step"})).toContainText("2,135.9876543 XLM");
    await page.keyboard.press("Escape");
    await node(page,1).getByRole("button").click();
    await expect(page.getByRole("region",{name:"Edit step"}).getByLabel("APR (%)")).toHaveValue("6.55789");
    await page.keyboard.press("Escape");
    state.output="0.0000999";
    await button(page,"Refresh").click();
    await expect(node(page,2).locator(".sg-status")).toHaveText("+0.0000999 XLM");
    await expect(node(page,2).locator(".sg-value")).toHaveText("−250 USDC");
    expect(state.queries.some(q=>q.kind==="history")).toBe(false);
  });
  test("replays an eligible hour inside the diagram without reusing a quote or changing the draft",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    await ask(page,promptVi);
    await expect(node(page,2)).toContainText("1,000 XLM");
    await expect(stats(page)).toBeVisible();
    await page.getByLabel("Impact per swap").selectOption("100");
    await page.getByLabel("Historical entry hour").press("Home");
    await page.getByText("Selected window",{exact:true}).click();
    await button(page,"Show on diagram").click();
    await expect(page.getByLabel("Diagram entry hour")).toHaveValue("0");
    await expect(page.getByLabel("Diagram entry hour")).toBeFocused();
    await expect(page.locator(".sg-trace-note")).toContainText("Withdrawal exceeds estimated liquidity");
    await expect(page.locator(".sg-brief b")).toHaveText("Net "+await page.locator(".sg-chart strong").innerText());
    await expect(node(page,1)).not.toContainText("APR");
    await expect(node(page,2)).toContainText("990 XLM");
    await expect(node(page,2)).toContainText("Net -4.975005 USDC");
    await expect(node(page,3)).toContainText("150 USDC");
    await expect(page.locator(".sg-frame button,.sg-frame input,.sg-asof")).toHaveCount(0);
    await expect(page.locator(".demo-controls")).toHaveCount(0);
    await button(page,"Latest").click();
    await expect(page.getByLabel("Historical entry hour")).toHaveValue("1272");
    await expect(page.locator(".sg-trace-note")).not.toContainText("exceeds estimated liquidity");
    for(const choice of ["Worst","Best"]) {
      await button(page,choice).click();
      const line=page.locator(".sg-stats div").last();
      const net=choice==="Worst" ? await line.locator("strong").innerText() : (await line.locator("small").innerText()).split(" ")[1];
      await expect(page.locator(".sg-brief b")).toHaveText("Net "+net+" USDC");
    }
    for (const width of [320,390,960]) {
      await page.setViewportSize({width,height:790});
      await geometry(page);
    }
    await button(page,"Back to editing").click();
    await expect(node(page,1)).toContainText("4% APR");
    await expect(node(page,2)).toContainText("1,000 XLM");
    await button(page,"Replay on diagram").click();
    await page.getByLabel("Diagram entry hour").press("Home");
    await page.getByLabel("Require complete Blend hours").check();
    await expect(page.locator(".sg-time")).toHaveCount(0);
    await expect(page.getByLabel("Historical entry hour")).toHaveValue("1265");
    await expect(page.getByLabel("Swap to XLM allocation")).toHaveValue("25");
    await button(page,"Replay on diagram").click();
    await ask(page,"Backtest Kamino");
    await expect(page.locator(".sg-hero [role=alert]")).toContainText("unavailable");
    await expect(page.getByLabel("Diagram entry hour")).toHaveValue("1265");
    await expect(node(page,2)).toContainText("990 XLM");
    expect(state.queries).toHaveLength(4);
  });

  test("runs the exact bilingual graph, changes coverage and fees, exports CSV and keeps history out of the model",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    expect(state.queries).toHaveLength(0);
    await ask(page,promptVi);
    await expect(stats(page)).toContainText("1,273 of 1,273");
    await expect(node(page,0).locator(".sg-brief")).toContainText("7-day median net");
    await expect(node(page,1)).toContainText("4% APR");
    await expect(node(page,2)).toContainText("1,000 XLM");
    await expect(node(page,3)).toContainText("150 USDC");
    await expect(page.locator(".sg-usd")).toContainText("In USD");
    await expect(page.locator(".sg-backtest")).toContainText("1 exit exceeded");
    expect(state.queries).toHaveLength(4);
    expect(state.queries).toContainEqual({kind:"live",blend:false,quotes:[{id:2,amount:"250",from:"USDC"}]});
    expect(JSON.stringify(state.queries)).not.toContain("Blend");
    await page.getByLabel("Require complete Blend hours").check();
    await expect(stats(page)).toContainText("1,266 of 1,266");
    await page.getByLabel("Exclude windows").check();
    await expect(stats(page)).toContainText("1,257 of 1,257");
    await page.getByLabel("Impact per swap").selectOption("100");
    await expect(stats(page)).toContainText("0 of 1,257");
    expect(state.queries).toHaveLength(4);
    await page.getByLabel("Historical entry hour").press("Home");
    const download=page.waitForEvent("download");
    await button(page,"Download CSV").click();
    const file=await download;
    const csv=await readFile(await file.path(),"utf8");
    expect(csv.split("\n")).toHaveLength(1258);
    expect(csv).toContain("network_estimate_USDC");
    expect(csv).toContain("estimated_net_usd");
    await page.getByRole("combobox",{name:"Hold",exact:true}).selectOption("1");
    await expect(stats(page)).toContainText("1,401 windows");
    await page.getByRole("combobox",{name:"History",exact:true}).selectOption("30");
    await expect(stats(page)).toContainText("681 windows");
    await button(page,"Market data").click();
    await expect(page.locator(".sg-current")).toContainText("Fixed v2.1");
    await page.getByText("Sources and fees",{exact:true}).click();
    await expect(page.locator(".sg-sources a[href*='/transactions/']")).toHaveCount(4);
    for(const width of [960,390,320]){
      await page.setViewportSize({width,height:800});
      await geometry(page);
    }
  });
  test("replays a Vietnamese allocation comparison with the same data and applies one choice",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    await ask(page,promptVi);
    await expect(stats(page)).toBeVisible();
    await expect(page.locator(".sg-asof")).toContainText("Market snapshot");
    await ask(page,"So sánh tỷ lệ gửi 30%, 50% và 70%");
    await expect(page.locator(".sg-compare-result")).toHaveCount(3);
    await expect(page.locator(".sg-compare-result").first()).toContainText("1273/1273");
    await expect(page.locator(".sg-compare-result").last()).toContainText("positive in USD");
    expect(state.queries).toHaveLength(4);
    await button(page,"Use 70 allocation").click();
    await expect(node(page,1)).toContainText("700 USDC");
    await expect(node(page,3)).toContainText("50 USDC");
    await button(page,"Backtest").click();
    await expect(stats(page)).toBeVisible();
    await expect(node(page,1)).toContainText("4% APR");
    await ask(page,"So sánh tỷ lệ gửi 30%, 80% và 100%. Backtest 30 ngày, giữ 3 ngày.");
    await expect(page.locator(".sg-compare-result")).toHaveCount(1);
    await expect(page.locator(".sg-comparison").getByText(/over budget/)).toHaveCount(2);
    await expect(page.locator(".sg-comparison")).toContainText("50 USDC over budget");
    await expect(button(page,"Use 80 allocation")).toBeDisabled();
    await expect(button(page,"Use 100 allocation")).toBeDisabled();
    await expect(page.locator(".sg-compare-result")).toContainText("1 low liquidity");
    await ask(page,"Compare lending APRs of 5% and 7%. Backtest");
    await expect(page.locator(".sg-hero [role=alert]")).toContainText("Historical rates");
  });
  test("refreshes sized quotes without freezing manual inputs, and rejects mismatched results",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    await ask(page,"Lấy lãi suất, tỷ giá và phí giao dịch");
    await expect(node(page,1)).toContainText("4% APR");
    await expect(node(page,2)).toContainText("1,200 XLM");
    state.delay=950;
    const slider=page.getByLabel("Swap to XLM allocation");
    await slider.press("ArrowRight");
    await expect.poll(()=>state.queries.some(q=>q.kind==="live" && q.quotes[0]?.amount==="310")).toBe(true);
    state.delay=0;
    await slider.press("ArrowRight");
    await expect(node(page,2)).toContainText("1,280 XLM");
    await page.waitForTimeout(1000);
    await expect(node(page,2)).toContainText("1,280 XLM");
    await button(page,"Exchange rates").click();
    await page.getByLabel("XLM per USDC").fill("3");
    await expect(node(page,2)).toContainText("960 XLM");
    await expect(node(page,2)).toContainText("Manual");
    await button(page,"Market data").click();
    state.badQuote=true;
    await button(page,"Use market rates").click();
    await expect(page.locator(".sg-asof")).toContainText("different amount");
    await expect(node(page,1)).toContainText("4% APR");
    await expect(node(page,2)).not.toContainText("960 XLM");
    state.badQuote=false;
    await button(page,"Refresh").click();
    await expect(node(page,2)).toContainText("1,280 XLM");
    await button(page,"Undo").click();
    await expect(node(page,2)).toContainText("960 XLM");
  });
  test("offers one recovery action when a resized quote fails and resumes at the unpaid step",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    await ask(page,"With 1000 USDC, lend 60% on Blend, swap 25% to XLM and keep the rest. Use market data.");
    await expect(node(page,2)).toContainText("1,000 XLM");
    await run(page,"Step by step");
    await expect(page.locator(".demo-wallet")).toContainText("400 USDC");
    state.badQuote=true;
    await button(page,"Refresh").click();
    await expect(page.locator(".sg-asof")).toContainText("different amount");
    await run(page,"Resume batch");
    await expect(page.locator(".demo-fault")).toContainText("Stopped at step 2");
    await expect(page.locator(".demo-controls button")).toHaveCount(1);
    await expect(page.locator(".sg-warning,.sg-asof")).toHaveCount(0);
    await expect(node(page,2)).toContainText("Stellar quote");
    await expect(page.locator(".demo-wallet")).toContainText("400 USDC");
    await page.setViewportSize({width:320,height:568});
    await geometry(page);
    await button(page,"Details").click();
    await expect(page.locator(".sg-asof")).toContainText("different amount");
    await button(page,"Details").click();
    state.badQuote=false;
    state.output="1010.0000001";
    await button(page,"Refresh rates").click();
    await run(page,"Resume batch");
    await expect(page.locator(".demo-complete")).toContainText("3/3");
    await expect(page.locator(".demo-wallet")).toContainText("150 USDC");
    await button(page,"View portfolio").click();
    await expect(page.locator(".demo-portfolio dl")).toContainText("1,010.0000001 XLM");
    await page.locator(".demo-history summary").click();
    await expect(page.locator(".demo-history li")).toHaveCount(3);
  });
  test("market questions preserve manual rates and keep the reference separate from the portfolio",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    await ask(page,"Lãi suất USDC trên Blend hiện tại là bao nhiêu?");
    await expect(page.locator(".sg-current")).toContainText("4% supply APR");
    await expect(page.locator(".sg-current")).toContainText("Reference only");
    await expect(node(page,1)).toContainText("5% APR");
    await expect(node(page,1)).toContainText("Manual");
    await expect(node(page,2)).toContainText("1,200 XLM");
    expect(state.queries.filter(q=>q.kind==="live" && q.quotes.length))
      .toEqual([{kind:"live",blend:false,quotes:[{id:1,amount:"1",from:"XLM"}]}]);
    await ask(page,"Tỉ lệ thắng sau khi trừ phí là bao nhiêu?");
    await expect(stats(page)).toContainText("1 of 1 windows");
    await expect(node(page,1)).toContainText("5% APR");
    await expect(page.locator(".sg-backtest")).toContainText("Historical prices and rates replace");
    await ask(page,"Use manual rates");
    await expect(page.locator(".sg-asof")).toHaveCount(0);
    await expect(page.locator(".sg-metric")).toHaveText("6.1643835 USDC");
  });
  test("never substitutes another portfolio on errors and never quietly reuses a past result",async({page})=>{
    const state=await withEvidence(page);
    await start(page);
    await ask(page,exampleText);
    await expect(stats(page)).toBeVisible();
    // Live quotes are asked for last, after a short pause.
    await expect.poll(()=>state.queries.length).toBe(4);
    const calls=state.queries.length;
    for(const prompt of ["Backtest Jito","Backtest Kamino 30 days"]){
      await ask(page,prompt);
      await expect(page.locator(".sg-hero [role=alert]")).toContainText("unavailable");
      await expect(description(page)).toHaveValue(prompt);
    }
    expect(state.queries).toHaveLength(calls);
    state.failFees=true;
    await button(page,"Refresh").click();
    await expect(page.locator(".sg-backtest [role=alert]")).toContainText("Fee source");
    await expect(stats(page)).toHaveCount(0);
    state.failFees=false;
    state.failHistory=true;
    await button(page,"Retry").click();
    await expect(page.locator(".sg-backtest [role=alert]")).toContainText("historical");
    await expect(button(page,"Download CSV")).toHaveCount(0);
    state.failHistory=false;
    await button(page,"Retry").click();
    await expect(stats(page)).toBeVisible();
    await ask(page,"With 1000 USDC, pay An 100 and keep the rest. Backtest 30 days.");
    await expect(page.locator(".sg-backtest [role=alert]")).toContainText("A payment leaves this portfolio");
    await expect(stats(page)).toHaveCount(0);
    await expect(node(page,1)).toContainText("100 USDC");
  });
});

test("public Stellar and Blend feeds drive the diagram, actual local model, replay, filters and edits",async({page})=>{
  test.skip(!real,"Opt-in public data reads only");
  test.setTimeout(230_000);
  const failures:string[]=[],destinations=new Set<string>(),prompts:string[]=[];
  page.on("pageerror",e=>failures.push(e.message));
  page.on("request",r=>{
    const url=new URL(r.url());
    destinations.add(url.origin);
    if(url.pathname==="/api/strategy") prompts.push(r.postDataJSON().text);
  });
  const ready=async()=>{
    await expect(stats(page)).toBeVisible({timeout:75_000});
    await expect(page.locator(".sg-asof")).toContainText("Market snapshot",{timeout:45_000});
    await expect(page.locator(".sg-asof .sg-amber")).toHaveCount(0);
    await expect(page.locator(".sg-hero [role=alert]")).toHaveCount(0);
    await expect(page.locator(".sg-card[data-bad=true]")).toHaveCount(0);
  };
  const capture=async (name:string)=>{
    await page.evaluate(()=>document.fonts.ready);
    await geometry(page);
    await page.screenshot({path:".artifacts/"+name+".png",fullPage:true});
  };
  await page.setViewportSize({width:960,height:900});
  await start(page);
  await expect(page.locator(".sg-asof")).toContainText("Market snapshot",{timeout:45_000});
  await expect(stats(page)).toHaveCount(0);
  await button(page,"Details").click();
  await button(page,"Backtest").click();
  await ready();
  await expect(page.locator(".sg-primary, .sg-board .primary")).toHaveCount(1);
  await expect(node(page,1)).toContainText("% APR");
  await expect(node(page,2)).toContainText("Stellar");
  await expect(page.locator(".sg-usd")).toBeVisible();
  await capture("market-home");
  await ask(page,promptVi);
  await ready();
  if(process.env.LIVE_STRATEGY_MODEL==="1"){
    await expect(page.locator(".sg-toolbar h2")).toContainText("Local AI");
    expect(prompts).toEqual([promptVi.split(".")[0]]);
  }
  await expect(node(page,1)).toContainText("600 USDC");
  await expect(node(page,2)).toContainText("250 USDC");
  await expect(node(page,3)).toContainText("150 USDC");
  await capture("market-ai");
  console.log("Live model",await stats(page).innerText(),await page.locator(".sg-usd").innerText());
  await button(page,"Replay on diagram").click();
  await button(page,"Worst").click();
  await expect(page.locator(".sg-brief b")).toHaveText("Net "+await page.locator(".sg-chart strong").innerText());
  await capture("market-window");
  await page.setViewportSize({width:390,height:844});
  await capture("market-window-mobile");
  await page.setViewportSize({width:960,height:900});
  await button(page,"Back to editing").click();
  await ask(page,"So sánh tỷ lệ gửi 30%, 50% và 70%");
  await expect(page.locator(".sg-compare-result")).toHaveCount(3);
  await capture("market-compare");
  await button(page,"Market data").click();
  await expect(page.locator(".sg-current")).toContainText("Reference only",{timeout:35_000});
  await page.getByText("Sources and fees",{exact:true}).click();
  await expect(page.locator(".sg-sources a[href*='/transactions/']").first()).toBeVisible();
  await capture("market-sources");
  await button(page,"Backtest").click();
  await page.getByLabel("Require complete Blend hours").check();
  await expect(stats(page)).toBeVisible();
  await page.getByLabel("Exclude windows").check();
  await expect(stats(page)).toBeVisible();
  await page.getByLabel("Impact per swap").selectOption("10");
  await page.getByLabel("Swap to XLM allocation").press("ArrowRight");
  await expect(node(page,2)).toContainText("260 USDC");
  await ready();
  await expect(node(page,3)).toContainText("140 USDC");
  for(const width of [320,390,666,960,1440]){
    await page.setViewportSize({width,height:844});
    await geometry(page);
    if(width===390) await capture("market-mobile");
  }
  if(process.env.LIVE_STRATEGY_MODEL==="1"){
    await page.setViewportSize({width:960,height:900});
    await ask(page,"Tự lấy lãi suất, tỷ giá, phí giao dịch rồi tạo chiến lược cho 1000 USDC và backtest 60 ngày, giữ 7 ngày");
    await expect(page.locator(".sg-proposed")).toBeVisible();
    await expect(page.locator(".sg-proposal-inputs")).toContainText("Market data given to AI");
    await expect(page.locator(".sg-proposal-inputs")).toContainText("Estimated fees in XLM");
    await ready();
    await expect(page.locator('[data-kind="lend"]')).toContainText("% APR");
    await expect(page.locator('[data-kind="reserve"]')).toHaveCount(1);
    await expect(page.locator('[data-kind="swap"]')).toHaveCount(0);
    await capture("market-proposal");
    console.log("Live proposal",await stats(page).innerText(),await page.locator(".sg-usd").innerText());
    await ask(page,"Swap 800 USDC to XLM. Then lend 70% on Blend and keep the rest. Backtest 30 days with 3-day holds.");
    await ready();
    await expect(page.locator('[data-from="1"] path')).toHaveCount(2);
    await expect(node(page,2)).toContainText("% APR");
    await expect(node(page,2)).toContainText("XLM");
    await capture("market-chain");
    await button(page,"Replay on diagram").click();
    await button(page,"Best").click();
    await expect(page.locator('[data-from="1"] path')).toHaveCount(2);
    await expect(node(page,2)).not.toContainText("APR");
    await expect(node(page,2)).toContainText("XLM supplied");
    await capture("market-window-chain");
  }
  expect([...destinations]).toEqual(["http://127.0.0.1:3411"]);
  expect(failures).toEqual([]);
});

if (real) test("uses only spot data for the initial graph and unqualified new drawings",async({page})=>{
  const state=await withEvidence(page);
  const prompts:string[]=[];
  await page.route("**/api/strategy",r=>{prompts.push(r.request().method());return r.abort();});
  await start(page);
  await expect(page.locator(".sg-asof")).toContainText("Market snapshot");
  await expect(page.locator(".sg-panel")).toHaveAttribute("data-panel","allocation");
  await expect(page.locator(".sg-panel")).toBeHidden();
  await expect(node(page,2).locator(".sg-value")).toHaveText("−250 USDC");
  await expect(node(page,2).locator(".sg-status")).toHaveText("+1,000 XLM");
  await expect(node(page,3).locator(".sg-share")).toHaveText("15%");
  await button(page,"Details").click();
  await expect(page.locator(".sg-panel")).toBeVisible();
  await button(page,"Details").click();
  expect(state.queries.map(q=>q.kind).sort()).toEqual(["fees","live","live"]);
  const mode=page.locator(".sg-mode select");
  if(await mode.count()) await mode.selectOption("offline");
  await ask(page,"Có 800 USDC, gửi 50% vào Blend, đổi 30% sang XLM và giữ phần còn lại.");
  await expect(node(page,2).locator(".sg-status")).toHaveText("+960 XLM");
  await expect(node(page,3)).toContainText("160 USDC");
  await expect(stats(page)).toHaveCount(0);
  expect(prompts).toEqual([]);
  expect(state.queries.some(q=>q.kind==="history")).toBe(false);
});
