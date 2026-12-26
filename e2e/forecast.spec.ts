import { expect, test, type Page } from "@playwright/test";

const real=process.env.LIVE_AI==="1" || process.env.LIVE_MARKETS==="1";
const row=(page:Page,name:string)=>page.locator(".fc-row").filter({hasText:name});
const drag=async(page:Page,key:string,times:number)=>{for (let i=0;i<times;i++) await page.locator(".fc-rail input").press(key);};
async function sample(page:Page) {
  await page.goto("/sign");
  await page.getByRole("button",{name:"Gửi Blend và mua XLM"}).click();
  await expect(page.locator(".stage")).toHaveAttribute("data-phase","plan");
}

test.describe("Step estimates",()=>{
  test.skip(real,"Uses offline rules");
  test.use({locale:"vi-VN"});

  test("shows what leaves and arrives at every step, and the result under a price change",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await sample(page);
    await expect(page.locator(".fc-line")).toContainText("Dự tính sau 90 ngày +7.40 USDC");
    await expect(page.locator(".fc-line")).toContainText("XLM rơi 30% −67.60 USDC");
    await expect(row(page,"Gửi vào Blend").locator(".fc-chip")).toHaveText(["−600 USDC","+600 USDC trên Blend"]);
    await expect(row(page,"Gửi vào Blend")).toContainText("+7.40 USDC sau 90 ngày");
    await expect(row(page,"Đổi sang XLM").locator(".fc-chip")).toHaveText(["−250 USDC","+2,150 XLM"]);
    await expect(row(page,"Đổi sang XLM").locator(".fc-wallet")).toHaveText("150 USDC, 2,150 XLM");
    const stress=page.locator(".fc-stress strong");
    await expect(stress).toContainText("−67.60 USDC −6.8%");
    await drag(page,"ArrowRight",10);
    await expect(page.locator(".fc-stress label")).toHaveText("Nếu XLM tăng 20%");
    await expect(stress).toContainText("+57.40 USDC");
    // Every number follows the sentence.
    await page.getByRole("textbox",{name:"Số tiền bước 1"}).fill("50");
    await page.getByRole("textbox",{name:"Số tiền bước 1"}).press("Enter");
    await expect(row(page,"Gửi vào Blend").locator(".fc-chip")).toHaveText(["−500 USDC","+500 USDC trên Blend"]);
    await expect(page.locator(".fc-line")).toContainText("+6.16 USDC");
  });

  test("replaces a grouped number when it is clicked and typed over",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await sample(page);
    const capital=page.getByRole("textbox",{name:"Vốn ban đầu"});
    await capital.click();
    await page.keyboard.type("2000");
    await page.keyboard.press("Enter");
    await expect(capital).toHaveValue("2,000");
    await expect(page.locator(".fc-line")).toContainText("+14.79 USDC");
  });

  test("marks a loan as debt with interest to pay",async({page})=>{
    await page.goto("/sign");
    await page.locator("#say").fill("Gửi 1000 USDC vào Blend với lãi suất 5% trong 180 ngày. Vay 25% với lãi suất 8% trong 90 ngày, sau đó đổi khoản vay sang XLM với tỷ giá 4 XLM mỗi USDC.");
    await page.locator("#say").press("Enter");
    const debt=page.locator('.fc-chip[data-sign="debt"]');
    await expect(debt).toHaveText("Nợ +250 USDC");
    await expect(page.locator('.fc-later[data-sign="minus"]')).toContainText("−4.93 USDC sau 90 ngày");
    // 24.66 earned, 4.93 owed
    await expect(page.locator(".fc-line")).toContainText("Dự tính sau 180 ngày +19.73 USDC");
  });

  test("carries the same estimates into the analysis screen",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await sample(page);
    await page.getByRole("button",{name:"Phân tích"}).click();
    await expect(page.locator('[data-kind="lend"] .sg-value')).toHaveText("−600 USDC");
    await expect(page.locator('[data-kind="lend"] .sg-later')).toHaveText("+7.40 USDC sau 90 ngày");
    await expect(page.locator('[data-kind="source"] .sg-brief')).toContainText("Dự tính sau 90 ngày+7.40 USDC");
    await expect(page.locator(".fc-row")).toHaveCount(5);
  });

  for (const [width,height] of [[320,568],[390,844],[768,1024],[1024,700],[1440,900]] as const)
    test("fits at "+width+"×"+height,async({page})=>{
      await page.setViewportSize({width,height});
      await page.emulateMedia({reducedMotion:"reduce"});
      await sample(page);
      await page.getByRole("textbox",{name:"Vốn ban đầu"}).fill("1234567.89");
      await page.getByRole("textbox",{name:"Vốn ban đầu"}).press("Enter");
      await expect(page.locator(".fc-result")).toContainText("9,132");
      await expect.poll(()=>page.evaluate(()=>{
        const wide=document.documentElement.clientWidth;
        const out=[...document.querySelectorAll<HTMLElement>(".fc :is(h2,p,span,b,strong,small,label,input), .fc-line *, .spot-label *")].filter(el=>el.checkVisibility())
          .filter(el=>{const b=el.getBoundingClientRect();return b.left<-1 || b.right>wide+1 || (el.closest(".fc-row") && el.scrollWidth>el.clientWidth+1 && getComputedStyle(el).display!=="inline");})
          .map(el=>el.className+" "+el.innerText);
        if (document.documentElement.scrollWidth>wide) out.push("page");
        return out;
      })).toEqual([]);
    });

  test("keeps the picture clear of the controls once the sentence grows",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await page.emulateMedia({reducedMotion:"reduce"});
    await sample(page);
    await expect.poll(()=>page.evaluate(()=>{
      const dock=document.querySelector(".stage-dock")!.getBoundingClientRect().top;
      return [...document.querySelectorAll(".spot-label")].every(el=>el.getBoundingClientRect().bottom<=dock);
    })).toBe(true);
  });
});
