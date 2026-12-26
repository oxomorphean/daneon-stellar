import { expect, test, type Page } from "@playwright/test";

const real=process.env.LIVE_AI==="1" || process.env.LIVE_MARKETS==="1";
const verdict=(page:Page)=>page.locator(".room-result h1");
const word=(page:Page,name:string)=>page.getByRole("textbox",{name,exact:true});
const token=(page:Page)=>page.getByRole("combobox",{name:"Token muốn mua"});
const say=async(page:Page,text:string)=>{await page.locator("#say").fill(text);await page.locator("#say").press("Enter");};
// 0.5% at 1,000 USDC, growing with the order.
const answer=(q:{asset:string;sizes:string[]})=>{
  const at=Date.now();
  return {at,asset:q.asset,rows:q.sizes.map(spent=>{
    const n=Number(spent), keep=1-n/200_000;
    return {spent,buy:{received:String(n*10),via:["XLM"],at},sell:n>20_000 ? null : {received:(n*keep).toFixed(7),via:[],at}};
  })};
};

test.describe("The way out",()=>{
  test.skip(real,"Uses recorded and mocked quotes");
  test.use({locale:"vi-VN"});

  test("answers a question from the home page and offers a size that fits",async({page})=>{
    const calls:string[]=[];
    page.on("request",r=>{if (r.url().includes("/api/")) calls.push(r.url());});
    await page.goto("/sign");
    await say(page,"Mua 5000 USDC SHX rồi bán lại thì mất bao nhiêu?");
    await expect(page).toHaveURL(/\/exit$/);
    await expect(verdict(page)).toHaveText("Thoát quá đắt.");
    await expect(page.getByTestId("lost")).toHaveText("−247.00 USDC");
    await expect(page.getByTestId("even")).toHaveText("+5.20%");
    await expect(page.locator(".room-terms")).toContainText("Số mẫu ghi lại ngày 26/12/2026, không phải giá lúc này");
    await expect(page.locator(".corona-sun .eclipse")).toHaveAttribute("data-total","true");
    await page.getByRole("button",{name:/Giảm lệnh còn 500 USDC/}).click();
    await expect(verdict(page)).toHaveText("Thoát được.");
    await expect(word(page,"Cỡ lệnh")).toHaveValue("500");
    await expect(page.locator(".corona-sun .eclipse")).toHaveAttribute("data-total","false");
    await page.getByRole("button",{name:"Quay lại"}).click();
    await expect(word(page,"Cỡ lệnh")).toHaveValue("5,000");
    expect(calls).toEqual([]);
  });

  test("keeps the sentence, the suns and the table on the same order",async({page})=>{
    await page.goto("/exit");
    await token(page).selectOption("XLM");
    await expect(verdict(page)).toHaveText("Thoát được.");
    await expect(page.getByTestId("best")).toContainText("50,000 USDC");
    await page.getByRole("button",{name:/^10,000 USDC, mất/}).click();
    await expect(word(page,"Cỡ lệnh")).toHaveValue("10,000");
    await expect(page.locator(".exit-table tr[data-now=true] th")).toHaveText("10,000");
    await word(page,"Mức chịu mất").fill("0.2");
    await word(page,"Mức chịu mất").press("Enter");
    await expect(verdict(page)).toHaveText("Thoát quá đắt.");
    await say(page,"EURC, 2000 USDC, chịu mất 0,5%");
    await expect(token(page)).toHaveValue("EURC");
    await expect(verdict(page)).toHaveText("Thoát được.");
    await say(page,"mua 5000 AQUA rồi bán lại");
    await expect(page.locator(".stage-message [role=alert]")).toContainText("bằng USDC");
    await expect(token(page)).toHaveValue("EURC");
  });

  test("asks Stellar for every size, shows a missing way out and survives a failed refresh",async({page})=>{
    let broken=false;
    const asked:unknown[]=[];
    await page.route("**/api/market",async route=>{
      const q=route.request().postDataJSON();
      asked.push(q);
      await (broken ? route.fulfill({status:502,json:{message:"A market source is temporarily unavailable. Retry in a moment."}}) : route.fulfill({json:answer(q)}));
    });
    await page.goto("/exit");
    await page.getByRole("button",{name:"Lấy giá thật"}).click();
    await expect(page.locator(".room-terms")).toContainText("Báo giá thật trên Stellar lúc");
    expect(asked).toEqual([{kind:"exit",asset:"AQUA",sizes:["100","500","1000","5000","10000","50000"]}]);
    await expect(page.getByTestId("lost")).toHaveText("−5.00 USDC");
    await expect(page.locator(".room-breaks")).toContainText("USDC → XLM → AQUA");
    await page.getByRole("button",{name:/50,000 USDC, không có đường ra/}).click();
    await expect(verdict(page)).toHaveText("Không có đường ra.");
    await expect(page.locator(".room-result [role=status]")).toContainText("không ai mua lại");
    broken=true;
    await page.getByRole("button",{name:"Hỏi lại giá"}).click();
    await expect(page.locator(".room-terms [role=alert]")).toContainText("đang giữ số lần trước");
    await expect(verdict(page)).toHaveText("Không có đường ra.");
    // Another token has no earlier reading. Nothing is invented in its place.
    await token(page).selectOption("SHX");
    await expect(verdict(page)).toHaveText("Chưa có giá.");
    await expect(page.getByTestId("lost")).toHaveText("—");
  });

  test("opens from the estimate of a plan with the same token and size",async({page})=>{
    await page.goto("/sign");
    await page.getByRole("button",{name:"Gửi Blend và mua XLM"}).click();
    await page.getByRole("button",{name:"Xem bán lại XLM mất bao nhiêu"}).click();
    await expect(word(page,"Cỡ lệnh")).toHaveValue("250");
    await expect(token(page)).toHaveValue("XLM");
    await page.getByRole("button",{name:"Trang chính"}).click();
    await expect(page.locator(".stage")).toHaveAttribute("data-phase","plan");
  });

  for (const [width,height] of [[320,568],[390,844],[768,1024],[1024,700],[1440,900]] as const)
    test("fits at "+width+"×"+height,async({page})=>{
      await page.setViewportSize({width,height});
      await page.emulateMedia({reducedMotion:"reduce"});
      await page.goto("/exit");
      for (const words of ["yBTC, 1000 USDC","AQUA, 1000000 USDC"]) {
        await say(page,words);
        await expect(page.locator("#say")).toHaveValue("");
        await expect(page.locator("#say")).toBeInViewport({ratio:1});
        await expect.poll(()=>page.evaluate(()=>{
          const wide=document.documentElement.clientWidth;
          const out=[...document.querySelectorAll<HTMLElement>(".exit :is(h1,h2,p,button,select,input,b,dd,dt,td,th,li)")].filter(el=>el.checkVisibility())
            .filter(el=>{const b=el.getBoundingClientRect();return b.left<-1 || b.right>wide+1 || (el.matches("td,th,li button,b") && el.scrollWidth>el.clientWidth+1 && getComputedStyle(el).display!=="inline");}).map(el=>el.tagName+" "+el.innerText);
          if (document.documentElement.scrollWidth>wide) out.push("page");
          return out;
        })).toEqual([]);
      }
    });
});
