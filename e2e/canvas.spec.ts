import { expect, test, type Page } from "@playwright/test";

const real=process.env.LIVE_AI==="1" || process.env.LIVE_MARKETS==="1";
const home="http://127.0.0.1:3412/";
const say=async(page:Page,text:string)=>{await page.locator("#ask").fill(text);await page.locator("#ask").press("Enter");};
const block=(page:Page,id:string)=>page.locator("#block-"+id);
const loan={id:"loan",type:"loan",title:"Vay 40%",wide:true,xlm:10000,ltv:40,use:"keep",loops:1,days:30,shock:-30,controls:["shock","ltv"],show:["scene","numbers"]};
const tool={id:"dca",type:"tool",title:"Mua đều XLM",wide:true,inputs:[{key:"tuan",label:"Mỗi tuần",value:50,min:5,max:500,step:5,unit:"USDC"},{key:"gia",label:"Giá cuối kỳ",value:.3,min:.01,max:1,step:.01,unit:"USDC"}],
  outputs:[{label:"Giá trị",expr:"tuan*26/xlm_price*gia",unit:"USDC"},{label:"Đã bỏ vào",expr:"tuan*26",unit:"USDC"}],plot:{x:"gia",expr:"tuan*26/xlm_price*gia",label:"Giá trị theo giá",unit:"USDC"}};
const plan={id:"plan",type:"plan",title:"Chia 1,000 USDC",wide:true,capital:"1000",asset:"USDC",steps:[{parent:0,kind:"lend",size:"60%",target:"Blend",rate:"5",term:"90"},{parent:0,kind:"swap",size:"30%",target:"XLM",rate:"8",term:""},{parent:0,kind:"reserve",size:"10%",target:"",rate:"",term:""}]};
const leg=(id:string,kind:string,...from:[string,number][])=>({id,kind,from:from.map(([id,share])=>({id,share}))});
const strategy={id:"st",type:"strategy",title:"Vay làm thanh khoản",wide:true,amount:10000,asset:"XLM",shock:0,days:30,fee:0,show:["numbers","graph","payoff","parts","shocks","steps"],
  legs:[leg("lend","supply",["wallet",80]),leg("loan","borrow",["lend",45]),leg("pair","pool",["loan",50],["wallet",20]),leg("cash","keep",["loan",50])],metrics:[{label:"Lãi vay ròng",expr:"net_interest",unit:"USDC"}]};
const compare={id:"cmp",type:"compare",title:"Phí thoát",wide:false,assets:["SHX","XLM"],amount:5000};

type Sent={text:string;blocks:{id:string;ltv?:number}[];focus?:string;turns:unknown[]};
async function model(page:Page,...answers:object[][]) {
  const sent:Sent[]=[];
  await page.route("**/api/canvas",route=>{
    sent.push(route.request().postDataJSON());
    return route.fulfill({contentType:"application/x-ndjson",body:[...(answers[sent.length-1]??[{type:"error",message:"DeepSeek has insufficient credit. Select a different mode."}])].map(e=>JSON.stringify(e)).join("\n")+"\n"});
  });
  return sent;
}
// What selling returns, so no test depends on the network: SHX loses 4.94%, everything else 0.02%.
const sales=(page:Page)=>page.route("**/api/trade",route=>{
  const ask=route.request().postDataJSON();
  if (ask.kind!=="exit") return route.fulfill({status:502,json:{message:"The market source did not respond."}});
  return route.fulfill({json:{at:Date.now(),asset:ask.asset,rate:.5,rows:ask.sizes.map((size:string)=>{
    const sold=ask.unit==="token" ? Number(size) : Number(size)/.5, kept=ask.asset==="SHX" ? .9506 : ask.asset==="USDY" ? Math.min(1,1000/sold) : .9998;
    return {size,sold:String(sold),received:String(Number((sold*.5*kept).toFixed(7))),via:["XLM"]};})}});
});
const openPortfolio=async(page:Page)=>{await page.locator(".account summary").click();await page.locator(".account-foot").getByRole("button",{name:"Danh mục"}).click();};
const live=(page:Page)=>page.locator(".canvas-live").click();
const put=(value:object)=>({type:"put",block:value}), words=(text:string)=>({type:"say",text}), done={type:"done"};

test.describe("The AI canvas",()=>{
  test.skip(real,"Uses mocked answers");
  test.use({locale:"vi-VN"});

  test("builds blocks from a question, then edits the same block",async({page})=>{
    const sent=await model(page,[words("Kéo giá xuống để thử."),put(loan),put(compare),done],[words("Đã đổi."),put({...loan,ltv:55}),done]);
    await sales(page);await page.goto(home);
    await expect(page.getByText("DeepSeek",{exact:true})).toBeVisible();
    await expect(block(page,"ex_basket")).toBeVisible();
    await say(page,"Thế chấp 10000 XLM, vay 40%, giá rơi 30%, so với phí thoát 5000 USDC");
    await expect(block(page,"loan").locator(".verdict")).toHaveText("An toàn");
    await expect(block(page,"ex_basket")).toHaveCount(0);
    await live(page);
    await expect(page.getByTestId("bar-SHX")).toContainText("4.94%");
    await expect(page.locator(".bars li").first()).toHaveAttribute("data-testid","bar-XLM");
    await expect(page.getByText("Giả định của AI")).toHaveCount(0);
    await block(page,"loan").getByRole("button",{name:/^Sửa với AI/}).click();
    await expect(page.locator(".chat-focus")).toContainText("Vay 40%");
    await say(page,"vay 55%");
    await expect(block(page,"loan").locator(".verdict")).toHaveText("Bị thanh lý");
    expect(sent[1]).toMatchObject({focus:"loan",blocks:[{id:"loan",ltv:40},{id:"cmp"}]});
    expect(sent[1].turns).toHaveLength(2);
    await expect(page.locator(".board > .block")).toHaveCount(2);
    await page.getByRole("button",{name:"Hoàn tác"}).click();
    await expect(block(page,"loan").locator(".verdict")).toHaveText("An toàn");
  });

  test("opens on a strategy over many tokens, plays its story and hands it over on touch",async({page})=>{
    const sent=await model(page,[words("Đã đổi."),put({...strategy,id:"ex_basket"}),done]);
    await page.goto(home);
    const made=block(page,"ex_basket");
    await expect(page.locator(".chat-ask").first()).toContainText("Rổ BTC, ETH, DCA AQUA");
    await expect(made.locator(".strat-node")).toHaveCount(8);
    await expect(page.locator(".market")).toHaveCount(0);
    // Untouched, the sample moves the market, edits the hedge and then runs every step.
    await expect(page.locator(".chat-turn .facts").last()).toContainText("→",{timeout:15_000});
    await expect(made.locator(".strat-node[data-run=done]")).toHaveCount(8,{timeout:30_000});
    await made.getByRole("slider",{name:"Giá BTC"}).fill("-10");
    await expect(made.locator(".strat-node[data-run]")).toHaveCount(0);
    await made.getByRole("button",{name:/^Sửa với AI/}).click();
    await say(page,"đổi sang vay 45%");
    await expect(page.locator(".opening, .chat-tag")).toHaveCount(0);
    expect(sent[0]).toMatchObject({focus:"ex_basket",blocks:[{id:"ex_basket",moves:{BTC:-10}}]});
  });

  test("changes the example on screen from the very first message, and drops it for a new subject",async({page})=>{
    const sent=await model(page,[words("Đã giảm."),put({...strategy,id:"ex_basket",title:"Rổ BTC / ETH có hedge"}),done],[words("Đã thêm."),put(compare),done]);
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto(home);
    await expect(block(page,"ex_basket")).toBeVisible();
    await say(page,"giảm một nửa hedge");
    await expect(block(page,"ex_basket").locator("header")).toContainText("10,000 XLM");
    expect(sent[0].blocks).toMatchObject([{id:"ex_basket",amount:5000}]);
    await page.reload();
    await say(page,"so phí thoát SHX và XLM");
    await expect(block(page,"cmp")).toBeVisible();
    await expect(block(page,"ex_basket")).toHaveCount(0);
  });

  test("shows each example at once when asked, without motion if preferred",async({page})=>{
    await page.emulateMedia({reducedMotion:"reduce"});
    await page.goto(home);
    await expect(block(page,"ex_basket")).toBeVisible();
    for (const [name,id] of [["Hedge XLM","ex_cover"],["Thoát USDY","ex_exit"],["Rổ BTC / ETH","ex_basket"]]) {
      await page.locator(".opening").getByRole("button",{name,exact:true}).click();
      await expect(block(page,id)).toBeVisible();
    }
  });

  test("keeps to one screen",async({page})=>{
    await page.goto(home);
    await expect(block(page,"ex_basket")).toBeVisible();
    await expect(page.getByRole("navigation")).toHaveCount(0);
    expect(await page.locator(".canvas a[href^='/']").count()).toBe(0);
  });

  test("finds how much can be sold and turns it into an order",async({page})=>{
    await model(page,[put({id:"out",type:"exit",title:"Thoát USDY",wide:true,asset:"USDY",amount:10000,unit:"token",limit:1}),done]);
    await sales(page);await page.goto(home);
    await say(page,"Thoát 10,000 USDY, lỗ tối đa 1%");
    const made=block(page,"out");
    await expect(made.getByRole("button",{name:"Lấy giá thật"})).toBeVisible();
    await live(page);
    await expect(made.getByTestId("exit-cost")).toHaveText("\u221290.00%");
    await expect(made.getByTestId("exit-got")).toHaveText("Bán 10,000 USDY, nhận 500 USDC");
    await expect(made.getByTestId("exit-lost")).toContainText("4,500");
    await expect(made.getByTestId("exit-best")).toContainText("1,000 USDY");
    await made.getByRole("button",{name:"Bán trước 1,000 USDY"}).click();
    await expect(made.getByTestId("exit-cost")).toHaveText("\u22120.00%");
    await made.getByRole("button",{name:"Đặt lệnh bán 1,000 USDY"}).click();
    await expect(block(page,"sell_usdy").getByRole("textbox",{name:"Bạn trả, USDY"})).toHaveValue("1000");
    await expect(page).toHaveURL(home);
  });

  test("lists the ways out of a loan at the stated debt",async({page})=>{
    await model(page,[put({...loan,id:"go",title:"Gỡ khoản vay",xlm:20000,debt:1300,shock:0,controls:["shock"],show:["rescue","numbers","scene"]}),done]);
    await page.goto(home);
    await say(page,"Khoản vay 20,000 XLM thế chấp, nợ 1,300 USDC, gỡ thế nào?");
    const ways=block(page,"go").getByRole("region",{name:"Lối thoát"});
    await expect(block(page,"go").locator(".stats")).toContainText("1,300.00 USDC");
    await expect(ways.getByTestId("way-close")).toContainText("XLM");
    await expect(ways.locator("li")).not.toHaveCount(0);
  });

  const basket={...strategy,id:"ro",title:"Rổ BTC / ETH",amount:1000,asset:"USDC",show:["numbers","graph","payoff","parts","shocks","steps"],metrics:[],
    legs:[{...leg("btc","buy",["wallet",50]),to:"BTC"},{...leg("eth","buy",["wallet",30]),to:"ETH"},leg("cash","keep",["wallet",20])]};
  test("runs a strategy as a dry run, one step at a time and as a batch",async({page})=>{
    await model(page,[words("Đây."),put(basket),done]);
    await page.goto(home);
    await say(page,"Chia 1000 USDC vào BTC, ETH");
    const made=block(page,"ro"), press=(name:string)=>made.locator(".run").getByRole("button",{name,exact:true}).click(), ran=made.locator(".strat-node[data-run=done]"), rows=made.locator(".run-log li");
    await press("Chạy thử");
    await expect(made.getByText("Kết quả chạy thử, số dư chưa đổi")).toBeVisible();
    await expect(rows).toHaveCount(3);await expect(ran).toHaveCount(0);
    await press("Từng bước");
    await expect(ran).toHaveCount(2);
    await expect(rows).toHaveCount(1);
    await expect(rows.first()).toContainText("−500 USDC");
    // A changed scenario keeps the run. A changed plan starts a new one.
    await made.getByRole("slider",{name:"Toàn thị trường"}).fill("-20");
    await expect(rows).toHaveCount(1);
    await press("Tiếp tục batch");
    await made.getByRole("button",{name:"Tạm dừng"}).click();
    await expect(made.getByText(/^Đã chạy [12]\/3/)).toBeVisible();
    await press("Tiếp tục batch");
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

  test("moves one token apart from the rest",async({page})=>{
    await model(page,[words("Đây."),put(basket),done]);
    await page.goto(home);
    await say(page,"Chia 1000 USDC vào BTC, ETH");
    const made=block(page,"ro"), pnl=made.getByTestId("desk-pnl");
    await made.getByRole("slider",{name:"Toàn thị trường"}).fill("-10");
    await expect(pnl).toContainText("−80");
    await made.getByRole("slider",{name:"Giá BTC"}).fill("20");
    await expect(pnl).toContainText("+70");
    await made.getByRole("slider",{name:"Toàn thị trường"}).fill("10");
    await expect(pnl).toContainText("+80");
  });

  test("draws a strategy, edits one step by words and keeps the old line to compare",async({page})=>{
    const safer={...strategy,legs:strategy.legs.map(l=>l.id==="loan" ? {...l,from:[{id:"lend",share:20}]} : l)};
    const sent=await model(page,[words("Đây là chiến lược."),put(strategy),done],[words("Đã giảm vay."),put(safer),done]);
    await page.goto(home);
    await say(page,"Thế chấp 10000 XLM, vay 45%, nửa vào pool");
    const made=block(page,"st"), node=(name:string)=>made.locator(".strat-node",{hasText:name}), health=made.getByTestId("desk-health"), pnl=made.getByTestId("desk-pnl");
    await expect(made.locator(".strat-node")).toHaveCount(5);
    await expect(node("Vay USDC")).toContainText("414 USDC");
    await expect(made.locator("[data-made=true]")).toContainText("Lãi vay ròng");
    // Every panel follows one price.
    await made.getByRole("button",{name:"−50%"}).click();
    await expect(made.locator(".strat-alert")).toContainText("Thanh lý");
    await expect(node("Gửi Blend")).toContainText("Thanh lý");
    const lost=await pnl.textContent();
    await made.getByRole("button",{name:"Hạ LTV về mức an toàn"}).click();
    await expect(made.locator(".strat-alert")).toHaveCount(0);
    await expect(pnl.locator("s")).toHaveText(lost!.replace(" USDC",""));
    await expect(made.locator(".payoff-key")).toContainText("Bản trước");
    await page.getByRole("button",{name:"Hoàn tác"}).click();
    await expect(made.locator(".strat-alert")).toBeVisible();
    await node("Vay USDC").click();
    await expect(made.locator(".strat-step")).toContainText("Lãi vay");
    await made.locator(".strat-step").getByRole("button",{name:"Sửa với AI"}).click();
    await expect(page.locator(".chat-focus")).toContainText("Vay USDC");
    await say(page,"ít thôi");
    await expect(node("Vay USDC")).toContainText("184 USDC");
    await expect(health.locator("s")).toBeVisible();
    expect(sent[1]).toMatchObject({focus:"st",step:"loan",blocks:[{id:"st",shock:-50}]});
    // Shares from one source stay within the whole.
    await node("Pool").click();
    await made.locator(".strat-step").getByRole("slider",{name:/từ Vay USDC/}).fill("80");
    await expect(node("Dự trữ USDC")).toContainText("36.8 USDC");
  });

  test("runs a tool the model invented and shows its formulas",async({page})=>{
    await model(page,[words("Kéo giá cuối kỳ."),put(tool),done]);
    await page.goto(home);
    await say(page,"Mua đều mỗi tuần, nếu XLM lên 0.3 thì sao?");
    const made=block(page,"dca"), lead=made.locator("[data-lead=true] dd");
    await expect(lead).toHaveText("3,391.3 USDC");
    await expect(made.getByText("Giả định của AI")).toBeVisible();
    await made.getByRole("slider",{name:"Mỗi tuần"}).fill("100");
    await expect(lead).toHaveText("6,782.61 USDC");
    await expect(made.getByText("Giả định của AI")).toHaveCount(0);
    const typed=made.getByRole("textbox",{name:"Giá cuối kỳ, USDC"});
    await typed.fill("0.5");await typed.press("Enter");
    await expect(lead).toHaveText("11,304 USDC");
    await typed.fill("9");await typed.press("Enter");
    await expect(lead).toHaveText("11,304 USDC");
    const plot=made.locator(".curve [role=img]"), box=(await plot.boundingBox())!;
    await page.mouse.click(box.x+box.width*.25,box.y+box.height/2);
    await expect(typed).toHaveValue(/^0\.2[56]$/);
    await made.getByRole("button",{name:"Công thức"}).click();
    await expect(made.locator("code").first()).toContainText("[Mỗi tuần]*26/[xlm_price]*[Giá cuối kỳ]");
  });

  test("keeps shares within the whole and opens the plan for signing",async({page})=>{
    await model(page,[words("Đây là cách chia."),put(plan),done]);
    await page.goto(home);
    await say(page,"Chia 1000 USDC");
    const made=block(page,"plan");
    await expect(made.locator(".flow-card").first()).toContainText("1,000 USDC");
    await made.getByRole("slider",{name:"Gửi vào Blend"}).fill("80");
    await expect(made.locator(".flow-card")).toContainText(["1,000 USDC","800 USDC","150 USDC","50 USDC"]);
    await made.getByRole("button",{name:"Xem lại và ký",exact:true}).click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.locator(".pay-row")).toHaveCount(2);
    await expect(dialog.locator(".pay-row").filter({hasText:"Blend"})).toContainText("800 USDC");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);
    await expect(page).toHaveURL(home);
    await expect(made.locator(".flow-card")).toHaveCount(4);
  });

  test("keeps the canvas when the model fails and never sends a secret",async({page})=>{
    const sent=await model(page,[words("Xong."),put(loan),done]);
    await page.goto(home);
    await say(page,"Thế chấp 10000 XLM, vay 40%, giá rơi 30%");
    await expect(block(page,"loan")).toBeVisible();
    await say(page,"thêm nữa");
    await expect(page.locator(".chat-turn [role=alert]")).toHaveText("Số dư DeepSeek không đủ. Hãy chọn chế độ khác.");
    await expect(block(page,"loan")).toBeVisible();
    await say(page,"S"+"A".repeat(55));
    await expect(page.locator(".chat-turn [role=alert]").last()).toContainText("khóa bí mật");
    await expect(page.locator(".chat")).not.toContainText("AAAA");
    expect(sent).toHaveLength(2);
    await page.getByRole("button",{name:"Làm mới"}).click();
    await expect(block(page,"ex_basket")).toBeVisible();
  });

  test("still answers three kinds of question without a model",async({page})=>{
    const calls:string[]=[];
    page.on("request",r=>{if (r.url().includes("/api/")) calls.push(r.url());});
    await page.goto("/");
    await expect(page.getByText("Chưa nối AI")).toBeVisible();
    await page.getByRole("button",{name:/Thế chấp 10000 XLM/}).click();
    await expect(block(page,"loan").locator(".verdict")).toHaveText("An toàn");
    await say(page,"Thoát 200,000 AQUA, lỗ tối đa 1%");
    await expect(page.locator(".board > .block")).toHaveCount(2);
    await expect(page.getByRole("button",{name:"Lấy giá thật"})).toBeVisible();
    await say(page,"kể chuyện cười");
    await expect(page.locator(".chat-turn [role=alert]")).toContainText("Chưa nối DeepSeek");
    expect(calls).toEqual([]);
  });

  const address="GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN";
  const shx={code:"SHX",issuer:"GDSTRSHXHGJ7ZIVRBXEYE5Q74XUVCUSEKEBR7UCHEUUEK72N7I7KJ6JH",balance:"90000",locked:"0",value:"900",slip:14.2,frozen:false,clawback:false,freezable:false};
  const account={at:Date.now(),ledger:200,price:.1,spendable:"40",shared:false,more:2,blendMissing:false,pools:[],holdings:[shx,{code:"XLM",issuer:null,balance:"500",locked:"0",value:"50",frozen:false,clawback:false}],
    blend:{partial:false,reserves:[{code:"USDC",supplied:"0",backing:"0",debt:"570",collateral:.95,liability:.95},{code:"XLM",supplied:"10000",backing:"10000",debt:"0",collateral:.75,liability:.75}]}};
  const look={id:"vi",type:"wallet",title:"Ví w1",wide:true,wallet:"w1"};

  test("reads a pasted wallet without showing the model its address",async({page})=>{
    const sent=await model(page,[words("SHX là phần khó bán nhất."),put(look),done],[words("Đây."),put({...loan,id:"guess",title:"Khoản vay w1",wallet:"w1",xlm:77,ltv:12}),done]) as unknown as (Sent&{wallets:object[]})[], reads:unknown[]=[];
    await page.route("**/api/wallet",route=>{reads.push(route.request().postDataJSON());return route.fulfill({json:account});});
    await page.goto(home);
    await say(page,"Kiểm tra ví "+address);
    const made=block(page,"vi");
    await expect(made.getByRole("heading",{name:"Ví GA5Z…KZVN"})).toBeVisible();
    await expect(made.getByTestId("wallet-total")).toHaveText("1,380 USDC");
    await expect(made.getByTestId("wallet-health")).toHaveText("1.25");
    await expect(made.getByTestId("risk-slip")).toContainText("14.2%");
    await expect(page.locator(".chat-ask")).toHaveText("Kiểm tra ví GA5Z…KZVN");
    expect(reads).toEqual([{address}]);
    expect(sent[0].text).toBe("Kiểm tra ví w1");
    expect(sent[0].wallets).toHaveLength(1);
    expect(JSON.stringify(sent)).not.toContain("GA5Z");
    await made.getByRole("slider",{name:"Biến động XLM"}).fill("-30");
    await expect(made.getByTestId("wallet-health")).toHaveAttribute("data-bad","true");
    await made.getByRole("button",{name:"Mô phỏng"}).click();
    await expect(block(page,"wallet_loan").locator(".verdict")).toBeVisible();
    // The model asked for this wallet's loan with made-up figures. The real ones are used.
    await say(page,"mô phỏng khoản vay của ví");
    await expect(block(page,"guess").getByRole("textbox",{name:/^LTV/})).toHaveValue("57");
    await expect(block(page,"guess").getByText("Giả định của AI")).toHaveCount(0);
    await made.getByRole("button",{name:"Kiểm tra thoát"}).click();
    await expect(block(page,"exit_shx")).toBeVisible();
    await page.getByRole("button",{name:"Hoàn tác"}).click();
    await expect(block(page,"exit_shx")).toHaveCount(0);
  });

  test("stops before the model when a wallet cannot be read",async({page})=>{
    const sent=await model(page);
    await page.route("**/api/wallet",route=>route.fulfill({status:502,json:{message:"Stellar · This account is not active on Stellar."}}));
    await page.goto(home);
    await say(page,"Kiểm tra ví "+address.slice(0,50));
    await expect(page.locator(".chat-turn [role=alert]")).toContainText("Địa chỉ Stellar không đúng");
    await say(page,"Kiểm tra ví "+address);
    await expect(page.locator(".chat-turn [role=alert]").last()).toHaveText("Tài khoản này chưa kích hoạt trên Stellar.");
    await expect(page.locator("#ask")).toBeEnabled();
    expect(sent).toEqual([]);
  });

  for (const [width,height] of [[320,568],[390,844],[768,1024],[1024,700],[1440,900]] as const)
    test("fits at "+width+"×"+height,async({page})=>{
      await page.setViewportSize({width,height});
      await page.emulateMedia({reducedMotion:"reduce"});
      await model(page,[words("Đủ các khối."),put({...loan,show:["scene","numbers","shocks"],controls:["shock","ltv","xlm","loops","days"]}),put(tool),put(plan),put(compare),put({id:"out",type:"exit",title:"Thoát USDY",wide:false,asset:"USDY",amount:10000,unit:"token",limit:1}),put({id:"rates",type:"rates",title:"Lãi suất",wide:false}),put(look),done]);
      await page.route("**/api/wallet",route=>route.fulfill({json:account}));
      await sales(page);await page.goto(home);
      await say(page,"Dựng hết, xem cả "+address);
      await expect(page.locator(".board > .block")).toHaveCount(7);
      await live(page);
      await expect(block(page,"out").getByTestId("exit-best")).toContainText("1,000");
      await expect(page.locator("#ask")).toBeInViewport({ratio:1});
      await expect.poll(()=>page.evaluate(()=>{
        const wide=document.documentElement.clientWidth, out:string[]=[];
        for (const el of document.querySelectorAll<HTMLElement>(".canvas :is(h2,h3,p,button,input,b,dd,dt,td,th,li)")) {
          if (!el.checkVisibility() || el.closest(".chat-asks,.visually-hidden") || el.classList.contains("visually-hidden")) continue;
          const b=el.getBoundingClientRect(), card=el.closest(".block")?.getBoundingClientRect();
          if (b.left<-1 || b.right>wide+1 || card && (b.right>card.right+1 || b.left<card.left-1)) out.push(el.tagName+" "+el.innerText.slice(0,30));
        }
        if (document.documentElement.scrollWidth>wide) out.push("page");
        return out;
      })).toEqual([]);
    });
});
