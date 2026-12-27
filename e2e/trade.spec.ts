import { expect, test, type Page } from "@playwright/test";

const real=process.env.LIVE_AI==="1" || process.env.LIVE_MARKETS==="1";
const codes=["XLM","BTC","ETH","AQUA","SHX","VELO","BLND","XRF","yXLM","yBTC","EURC","PYUSD","USDZ","USDGLO","yUSDC","USDY","USTRY","CETES","TESOURO"], home="http://127.0.0.1:3412";
const prices:Record<string,number>={XLM:.1,BTC:50000,AQUA:.0002};
const HOUR=3_600_000;
/** Answers every market read in the browser, so no test depends on the network. */
async function market(page:Page,patch:Record<string,(ask:never)=>unknown>={}) {
  const asked:{kind:string}[]=[];
  await page.route("**/api/trade",route=>{
    const ask=route.request().postDataJSON(), at=Date.now(), p=prices[ask.asset]??1, now=Math.floor(at/HOUR)*HOUR;
    asked.push(ask);
    const answers:Record<string,()=>unknown>={
      board:()=>({at,rows:codes.map((code,i)=>({code,price:prices[code]??1,day:i-5,week:5-i,volume:1000-i*10,trades:9,spark:[1,2,1.5]}))}),
      candles:()=>({at,rows:Array.from({length:40},(_,i)=>[now-(39-i)*HOUR,p,p*1.02,p*.98,p*(i%2 ? 1.01 : .99),100+i])}),
      book:()=>({at,bids:[[p*.99,100],[p*.98,300]],asks:[[p*1.01,120],[p*1.02,200]]}),
      trades:()=>({at,rows:[{id:"1",at,price:p,amount:5,buy:true,pool:false}]}),
      quote:()=>{const usd=(c:string)=>c==="USDC" ? 1 : prices[c]??1;return {at,received:(Number(ask.amount)*usd(ask.from)/usd(ask.to)*.99).toFixed(7).replace(/0+$/,"").replace(/\.$/,""),via:["XLM"],impact:.4};},
      series:()=>({at,lines:ask.assets.map((asset:string,i:number)=>({asset,rows:Array.from({length:30},(_,d)=>[now-(29-d)*24*HOUR,1+d*(i+1)/100])}))}),
      facts:()=>({at,holders:1234,supply:1e6,domain:"example.org",freeze:true,clawback:false,approval:false}),
      earn:()=>({at,ledger:100,rows:[["USDC",6,8,.9],["XLM",.1,.2,.001],["EURC",3,4.5,.8]].map(([asset,supply,borrow,used])=>({asset,supply,borrow,used,supplied:1e6,borrowed:5e5,collateral:.95}))}),
    };
    const answer=(patch[ask.kind]??answers[ask.kind])(ask as never);
    return answer ? route.fulfill({json:answer}) : route.fulfill({status:502,json:{message:"The market source did not respond."}});
  });
  return asked;
}
async function hold(page:Page) {
  const button=page.getByRole("button",{name:"Giữ để ký"});
  await expect(button).toBeEnabled();
  const box=(await button.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);await page.mouse.down();await page.waitForTimeout(1300);await page.mouse.up();
}

test.describe("Trading pages",()=>{
  test.skip(real,"Uses mocked answers");
  test.use({locale:"vi-VN"});

  test("sorts, filters and opens a token, and Back returns",async({page})=>{
    await market(page);await page.goto("/market");
    const rows=page.locator(".market tbody tr");
    await expect(rows).toHaveCount(19);
    await expect(rows.first()).toHaveAttribute("data-testid","row-XLM");
    await page.getByRole("button",{name:"24 giờ"}).click();
    await expect(rows.first()).toHaveAttribute("data-testid","row-TESOURO");
    await page.getByRole("button",{name:"24 giờ"}).click();
    await expect(rows.first()).toHaveAttribute("data-testid","row-XLM");
    await page.getByRole("button",{name:"Kho bạc",exact:true}).click();
    await expect(rows).toHaveCount(4);
    await page.getByRole("button",{name:"Tất cả"}).click();
    await page.getByRole("searchbox").fill("aqua");
    await expect(rows).toHaveCount(1);
    await rows.first().click();
    await expect(page).toHaveURL(/\/trade\/AQUA$/);
    await expect(page).toHaveTitle("AQUA · DaNeon");
    await expect(page.getByTestId("token-price")).toContainText("0.0002");
    await page.goBack();
    await expect(page).toHaveURL(/\/market$/);
    await expect(page.getByRole("heading",{name:"Thị trường"})).toBeVisible();
  });

  test("buys at the quoted amount after a steady hold, then shows it in the portfolio",async({page})=>{
    await market(page);await page.goto("/trade/BTC");
    await expect(page.getByTestId("receive")).toHaveText("0.00198");
    await page.getByRole("button",{name:"50%",exact:true}).click();
    await expect(page.getByTestId("receive")).toHaveText("0.0099");
    await expect(page.getByTestId("impact")).toHaveText("0.40%");
    await page.getByRole("button",{name:"Mua BTC",exact:true}).click();
    const dialog=page.getByRole("dialog",{name:"Xác nhận đổi"});
    await expect(dialog).toContainText("0.0098505 BTC");
    await expect(dialog).toContainText("USDC → XLM → BTC");
    await hold(page);
    await expect(page.getByRole("dialog",{name:"Đã đổi xong"})).toBeVisible();
    await page.getByRole("button",{name:"Xem danh mục"}).click();
    await expect(page).toHaveURL(/\/portfolio$/);
    await expect(page.getByTestId("portfolio-total")).toHaveText("995 USDC");
    await expect(page.locator(".holdings tr")).toHaveCount(2);
    await page.reload();
    await expect(page.getByTestId("portfolio-total")).toHaveText("995 USDC");
    // The same trade again is a new trade, not a repeat of the finished one.
    await page.goto("/trade/BTC");
    await page.getByRole("button",{name:"50%",exact:true}).click();
    await expect(page.getByTestId("receive")).toHaveText("0.00495");
    await page.getByRole("button",{name:"Mua BTC",exact:true}).click();
    await hold(page);
    await expect(page.getByRole("dialog",{name:"Đã đổi xong"})).toBeVisible();
  });

  test("keeps a limit order until its price is reached",async({page})=>{
    await market(page);await page.goto("/trade/XLM");
    await page.getByRole("button",{name:"Chờ giá"}).click();
    await page.getByRole("textbox",{name:"Giá chờ, USDC"}).fill("0.2");
    await expect(page.getByText(/khớp được ngay/)).toBeVisible();
    await page.getByRole("textbox",{name:"Giá chờ, USDC"}).fill("0.05");
    await expect(page.getByTestId("receive")).toHaveText("2,000");
    await page.getByRole("button",{name:"Xem lại lệnh chờ"}).click();
    await hold(page);
    await page.getByRole("dialog").getByRole("button",{name:"Đóng"}).click();
    await expect(page.locator(".orders li")).toContainText("Cách 50.0%");
    prices.XLM=.04;
    await page.reload();
    await expect(page.locator(".orders li")).toContainText("Đã chạm giá");
    prices.XLM=.1;
    await page.getByRole("button",{name:/^Hủy lệnh/}).click();
    await expect(page.locator(".orders li")).toHaveCount(0);
  });

  test("keeps a failed source visible and recoverable",async({page})=>{
    let down=true;
    await market(page,{candles:()=>down ? undefined : {at:Date.now(),rows:[[Date.now()-HOUR,1,1,1,1,1],[Date.now(),1,2,1,2,1]]}});
    await page.goto("/trade/SHX");
    const chart=page.getByRole("region",{name:"Biểu đồ"});
    await expect(chart.getByRole("alert")).toBeVisible();
    await expect(page.getByTestId("receive")).toHaveText("99");
    await page.getByRole("button",{name:"Vừa khớp"}).click();
    await expect(page.locator(".tape li")).toHaveCount(1);
    down=false;
    await chart.getByRole("button",{name:"Thử lại"}).click();
    await expect(chart.locator(".candle-plot")).toBeVisible();
  });

  test("says which price is missing instead of counting it as zero",async({page})=>{
    let blind=false;
    await market(page,{board:()=>blind ? {at:Date.now(),rows:codes.map(code=>({code,price:null,day:null,week:null,volume:0,trades:0,spark:[]}))} : {at:Date.now(),rows:codes.map(code=>({code,price:prices[code]??1,day:1,week:1,volume:1,trades:1,spark:[]}))}});
    await page.goto("/trade/SHX");
    await page.getByRole("button",{name:"Mua SHX",exact:true}).click();
    await hold(page);
    await expect(page.getByRole("dialog",{name:"Đã đổi xong"})).toBeVisible();
    blind=true;
    await page.goto("/portfolio");
    await expect(page.getByText(/Chưa gồm SHX/)).toBeVisible();
    await expect(page.getByTestId("portfolio-total")).toHaveText("900 USDC");
  });

  test("reviews and books a Blend deposit from Earn",async({page})=>{
    await market(page);await page.goto("/earn");
    await expect(page.getByTestId("earn-gain")).toHaveText("+7.4 USDC");
    await page.getByRole("button",{name:"EURC",exact:true}).click();
    await expect(page.getByRole("button",{name:"Chưa hỗ trợ gửi EURC"})).toBeDisabled();
    await page.getByRole("button",{name:"USDC",exact:true}).click();
    await page.getByRole("button",{name:"Gửi USDC"}).click();
    await expect(page.getByRole("dialog",{name:"Xác nhận gửi"})).toContainText("+7.3973 USDC");
    await hold(page);
    await page.getByRole("dialog",{name:"Đã gửi vào Blend"}).getByRole("button",{name:"Xem danh mục"}).click();
    await expect(page).toHaveURL(/\/portfolio$/);
    await expect(page.locator(".holdings")).toContainText("Blend");
    await expect(page.getByTestId("portfolio-total")).toHaveText("1,000 USDC");
  });

  test("asks the AI from a token page and lands on the new blocks",async({page})=>{
    await market(page);
    let sent:{page?:string}={};
    await page.route("**/api/canvas",route=>{sent=route.request().postDataJSON();return route.fulfill({contentType:"application/x-ndjson",body:[{type:"say",text:"Đây."},
      {type:"put",block:{id:"top",type:"market",title:"Tăng mạnh",wide:true,assets:[],sort:"week",down:true,count:5}},{type:"put",block:{id:"so",type:"price",title:"So sánh",wide:true,assets:["AQUA","SHX"],days:90}},
      {type:"put",block:{id:"nen",type:"token",title:"AQUA",wide:false,asset:"AQUA",quote:"USDC",frame:"1h"}},{type:"put",block:{id:"mua",type:"swap",title:"Mua AQUA",wide:false,side:"buy",asset:"AQUA",pay:"USDC",amount:500}},{type:"done"}].map(e=>JSON.stringify(e)).join("\n")+"\n"});});
    await page.goto(home+"/trade/AQUA");
    await page.getByRole("button",{name:"Mua AQUA bằng 500 USDC"}).click();
    await expect(page).toHaveURL(home+"/");
    await expect(page.locator(".board > .block")).toHaveCount(4);
    expect(sent.page).toBe("AQUA");
    // Test servers start with live reads off. One tap turns them on for every block.
    await page.locator(".canvas-live").click();
    await expect(page.locator("#block-top tbody tr")).toHaveCount(5);
    await expect(page.locator("#block-so .lines li").first()).toContainText("SHX");
    await expect(page.locator("#block-mua").getByTestId("receive")).toHaveText("2,475,000");
    await page.locator("#block-mua").getByRole("textbox",{name:"Bạn trả, USDC"}).fill("100");
    await expect(page.locator("#block-mua").getByTestId("receive")).toHaveText("495,000");
  });

  for (const [width,height] of [[360,740],[768,1024],[1440,900]]) test(`fits ${width}px without sideways scrolling`,async({page})=>{
    await page.setViewportSize({width,height});await market(page);
    for (const path of ["/market","/trade/BTC","/earn","/portfolio"]) {
      await page.goto(path);
      await expect(page.locator(".waiting-rows")).toHaveCount(0);
      expect(await page.evaluate(()=>document.documentElement.scrollWidth-innerWidth),path).toBeLessThanOrEqual(0);
    }
  });
});
