import { expect, test, type Page } from "@playwright/test";

const real=process.env.LIVE_STRATEGY_MODEL==="1" || process.env.LIVE_MARKETS==="1";
const word=(page:Page,name:string)=>page.getByRole("textbox",{name,exact:true});
const verdict=(page:Page)=>page.locator(".room-result h1");
async function say(page:Page,text:string) {
  await page.locator("#say").fill(text);
  await page.locator("#say").press("Enter");
}
const reserve={supply:"0.5",borrow:"9",utilization:.6,bRate:"1000000000000"};
/** 1,000 XLM sells for 200 USDC, so a price can never be mistaken for the sample. */
function reading() {
  const at=Date.now();
  return {at,pool:{id:"CBAKAZUEJBAFA2DCGBRS2WKJT3FNIMJBHTFL76AY7XMAVEINQNNIQWAO",ledger:4242,at,status:0,
    USDC:{...reserve,last:at,collateral:.95,liability:.95},XLM:{...reserve,last:at,collateral:.75,liability:.75}},
    quotes:[{id:1,from:"XLM",amount:"1000",received:"200",at,hops:0}]};
}

test.describe("The simulation room",()=>{
  test.skip(real,"Uses sample numbers");
  test.use({locale:"vi-VN"});

  test("answers a loan question asked on the home page without any request",async({page})=>{
    const calls:string[]=[];
    page.on("request",r=>{if (r.url().includes("/api/")) calls.push(r.url());});
    await page.goto("/sign");
    await say(page,"Thế chấp 20.000 XLM, vay 60% rồi giữ USDC, giá rơi 45% thì sao?");
    await expect(page).toHaveURL(/\/sim$/);
    await expect(word(page,"Số XLM thế chấp")).toHaveValue("20,000");
    await expect(word(page,"Tỷ lệ vay")).toHaveValue("60");
    await expect(verdict(page)).toHaveText("Bị thanh lý.");
    await expect(page.getByTestId("health")).toHaveText("0.64");
    await expect(page.locator(".room-terms")).toContainText("Số mẫu, không phải giá thị trường");
    // 20,000 × 0.115 × 60% owed with interest, over the XLM that Blend counts.
    await expect(page.getByTestId("break-liquidation")).toContainText("0.0975");
    await page.getByRole("button",{name:/Giảm vay còn 35%/}).click();
    await expect(verdict(page)).toHaveText("Vẫn trụ được.");
    await expect(word(page,"Tỷ lệ vay")).toHaveValue("35");
    await page.getByRole("button",{name:"Quay lại"}).click();
    await expect(word(page,"Tỷ lệ vay")).toHaveValue("60");
    expect(calls).toEqual([]);
  });

  test("sinks the sun below the horizon by hand, and one step brings it back",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await page.goto("/sim");
    await expect(verdict(page)).toHaveText("Vẫn trụ được.");
    const grip=page.locator(".sky-grip"), box=(await grip.boundingBox())!;
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2+120,{steps:10});
    await expect(page.locator(".sky")).toHaveAttribute("data-dark","true");
    await expect(verdict(page)).toHaveText("Bị thanh lý.");
    await page.mouse.up();
    const moved=Number(await word(page,"Mức biến động giá").inputValue());
    expect(moved).toBeGreaterThan(44);
    await expect(page.locator(".room-table tr[data-now=true]")).toContainText("−"+moved+"%");
    await page.getByRole("button",{name:"Quay lại"}).click();
    await expect(word(page,"Mức biến động giá")).toHaveValue("30");
    await page.getByRole("slider",{name:"Biến động giá XLM"}).focus();
    await page.keyboard.press("ArrowUp");
    await expect(word(page,"Mức biến động giá")).toHaveValue("29");
  });

  test("keeps the sentence, the table and the limits in step",async({page})=>{
    await page.goto("/sim");
    await say(page,"vay 50% mua thêm XLM, lặp 3 vòng, giá tăng 20%");
    await expect(word(page,"Số vòng")).toHaveValue("3");
    await expect(page.getByTestId("pnl")).toContainText("+");
    await page.getByRole("button",{name:"−15%"}).click();
    await expect(word(page,"Mức biến động giá")).toHaveValue("15");
    await expect(page.locator(".room-table tr[data-now=true] td").nth(2)).toHaveText((await page.getByTestId("pnl").innerText()).split(" ")[0]);
    await page.getByRole("button",{name:"mua thêm XLM"}).click();
    await expect(word(page,"Số vòng")).toHaveCount(0);
    await word(page,"Mức lỗ chịu được").fill("50");
    await word(page,"Mức lỗ chịu được").press("Enter");
    await expect(page.locator(".room-result [role=status]")).toContainText("Nhưng đã lỗ quá 50.00 USDC");
    await word(page,"Tỷ lệ vay").fill("90");
    await word(page,"Tỷ lệ vay").press("Enter");
    await expect(verdict(page)).toHaveText("Blend không cho vay nhiều vậy.");
    await word(page,"Tỷ lệ vay").fill("0");
    await word(page,"Tỷ lệ vay").press("Enter");
    await expect(page.getByTestId("break-liquidation")).toContainText("Không có");
  });

  test("explains what it cannot test and keeps the position",async({page})=>{
    await page.goto("/sim");
    await say(page,"thế chấp 500 USDC vay XLM");
    await expect(page.locator(".stage-message [role=alert]")).toContainText("chưa có chiều ngược lại");
    await say(page,"bầu trời hôm nay đẹp quá");
    await expect(page.locator(".stage-message [role=alert]")).toContainText("Thử nói");
    await expect(word(page,"Tỷ lệ vay")).toHaveValue("40");
  });

  test("uses verified Stellar numbers when asked, and keeps them if a refresh fails",async({page})=>{
    let broken=false;
    await page.route("**/api/market",async route=>{
      expect(route.request().postDataJSON()).toEqual({kind:"live",blend:true,quotes:[{id:1,from:"XLM",amount:"1000"}]});
      await (broken ? route.fulfill({status:502,json:{message:"No Stellar path for this amount."}}) : route.fulfill({json:reading()}));
    });
    await page.goto("/sim");
    await page.getByRole("button",{name:"Lấy giá thật"}).click();
    await expect(page.locator(".room-terms")).toContainText("Số liệu thật trên Stellar");
    await expect(page.locator(".room-terms")).toContainText("sổ cái 4242");
    await expect(word(page,"Giá XLM đang dùng")).toHaveValue("0.2");
    await expect(word(page,"Lãi vay")).toHaveValue("9");
    broken=true;
    await page.getByRole("button",{name:"Lấy lại giá"}).click();
    await expect(page.locator(".room-terms [role=alert]")).toContainText("đang giữ số lần trước");
    await expect(word(page,"Giá XLM đang dùng")).toHaveValue("0.2");
  });

  for (const [width,height] of [[320,568],[390,844],[768,1024],[1024,700],[1440,900]] as const)
    test("fits at "+width+"×"+height,async({page})=>{
      await page.setViewportSize({width,height});
      await page.emulateMedia({reducedMotion:"reduce"});
      await page.goto("/sim");
      for (const text of ["thế chấp 1234567 XLM, vay 40%, giá rơi 30%","vay 70% mua thêm XLM, lặp 6 vòng, trong 365 ngày, giá rơi 85%","vay 20% giữ USDC, giá tăng 100%"]) {
        await say(page,text);
        await expect(page.locator("#say")).toHaveValue("");
        expect(await page.evaluate(()=>{
          const wide=document.documentElement.clientWidth, sky=document.querySelector(".sky")!.getBoundingClientRect();
          const out=Array.from(document.querySelectorAll<HTMLElement>(".room :is(h1,h2,button,textarea,.word,.room-numbers dd,.room-breaks b,td)"))
            .filter(el=>!el.classList.contains("visually-hidden") && el.checkVisibility()).filter(el=>{const b=el.getBoundingClientRect();return b.left<-1 || b.right>wide+1;}).map(el=>el.className+" "+el.innerText);
          for (const el of document.querySelectorAll(".sky-price,.sky-mark")) {
            const b=el.getBoundingClientRect();if (b.top<sky.top-1 || b.bottom>sky.bottom+1) out.push("sky "+el.textContent);
          }
          if (document.documentElement.scrollWidth>wide) out.push("page");
          return out;
        })).toEqual([]);
      }
      await expect(page.locator("#say")).toBeInViewport({ratio:1});
    });
});
