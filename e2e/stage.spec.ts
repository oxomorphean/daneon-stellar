import { expect, test, type Page } from "@playwright/test";

const real=process.env.LIVE_STRATEGY_MODEL==="1";
const payroll="Có 1000 USDC, trả An 300, trả Bình 250, đổi 25% sang XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.";
const phase=(page:Page,name:string)=>expect(page.locator(".stage")).toHaveAttribute("data-phase",name);
const word=(page:Page,name:string)=>page.getByRole("textbox",{name,exact:true});
const spot=(page:Page,id:number)=>page.locator('.spots [data-node="'+id+'"]');

async function open(page:Page) {
  await page.goto("/sign");
  await expect(page.locator(".stage-balance b")).toHaveText("1,000 USDC");
}
async function say(page:Page,text:string) {
  await page.locator("#say").fill(text);
  await page.locator("#say").press("Enter");
}
async function sign(page:Page) {
  const button=page.getByRole("button",{name:"Giữ để ký"});
  await expect(button).toBeEnabled();
  const box=(await button.boundingBox())!;
  await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
  await page.mouse.down();
  await expect(page.locator(".stage")).toHaveAttribute("data-phase",/sign|done/);
  await page.mouse.up();
}

test.describe("The stage",()=>{
  test.skip(real,"Uses offline rules");
  test.use({locale:"vi-VN"});

  test("turns one sentence into a flow, signs it with one hold and shows the receipt",async({page})=>{
    const outside:string[]=[];
    page.on("request",r=>{if (!r.url().startsWith("http://127.0.0.1:3411/") || r.url().includes("/api/")) outside.push(r.url());});
    await page.setViewportSize({width:1440,height:900});
    await open(page);
    await expect(page.getByRole("heading",{name:"Kế hoạch mới"})).toBeVisible();
    await say(page,payroll);
    await phase(page,"plan");
    await expect(spot(page,1)).toContainText("An−300 USDC");
    await expect(spot(page,3)).toContainText("+1,000 XLM");
    await expect(page.locator(".spot-kept")).toHaveText("Giữ lại 200 USDC");
    const button=page.getByRole("button",{name:"Giữ để ký"});
    await button.click();
    await expect(page.locator(".hold-hint")).toHaveText("Giữ lâu hơn một chút");
    await phase(page,"plan");
    await sign(page);
    await phase(page,"done");
    await expect(page.getByRole("heading",{name:"Tiền đã tới nơi."})).toBeVisible();
    await expect(page.locator(".stage-receipt")).toContainText("Đây là ví demo");
    await expect(page.locator(".spot-sun b")).toHaveText("200");
    await page.getByRole("button",{name:"Nói câu khác"}).click();
    await phase(page,"welcome");
    await expect(page.locator(".stage-balance b")).toHaveText("200 USDC");
    expect(outside).toEqual([]);
  });

  test("lets every number in the sentence be dragged, typed and undone",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await open(page);
    await say(page,payroll);
    const an=word(page,"Số tiền bước 1");
    await expect(an).toHaveValue("300");
    const box=(await an.boundingBox())!;
    await page.mouse.move(box.x+box.width/2,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x+box.width/2+25,box.y+box.height/2,{steps:5});
    await expect(an).toHaveValue("350");
    await expect(spot(page,1)).toContainText("350 USDC");
    await expect(page.locator(".spot-kept")).toHaveText("Giữ lại 150 USDC");
    // The source runs out at 500, and so does the drag.
    await page.mouse.move(box.x+box.width/2+400,box.y+box.height/2,{steps:8});
    await page.mouse.up();
    await expect(an).toHaveValue("500");
    await page.getByRole("button",{name:"Quay lại"}).click();
    await expect(an).toHaveValue("300");
    await an.focus();
    await an.fill("420");
    await an.press("Enter");
    await expect(spot(page,1)).toContainText("420 USDC");
    await an.fill("abc");
    await an.press("Enter");
    await expect(an).toHaveAttribute("aria-invalid","true");
    await expect(spot(page,1)).toContainText("420 USDC");
  });

  test("asks for the missing rate inside the sentence and assumes the wallet balance",async({page})=>{
    await page.setViewportSize({width:1280,height:720});
    await open(page);
    await say(page,"Trả An 300, đổi 25% sang XLM, giữ phần còn lại");
    await phase(page,"plan");
    await expect(word(page,"Vốn ban đầu")).toHaveValue("1,000");
    await expect(page.locator(".stage-trouble")).toContainText("Điền vào dấu ?");
    await expect(page.getByRole("button",{name:"Giữ để ký"})).toBeDisabled();
    await word(page,"Tỷ giá bước 2").fill("4");
    await word(page,"Tỷ giá bước 2").press("Enter");
    await expect(spot(page,2)).toContainText("+1,000 XLM");
    await expect(page.getByRole("button",{name:"Giữ để ký"})).toBeEnabled();
    await say(page,"thêm trả Lan 100");
    await expect(spot(page,4)).toContainText("Lan−100 USDC");
  });

  test("signs from the keyboard and pauses between steps",async({page})=>{
    await open(page);
    await say(page,payroll);
    const button=page.getByRole("button",{name:"Giữ để ký"});
    await expect(button).toBeEnabled();
    await button.focus();
    await page.keyboard.down("Enter");
    await phase(page,"sign");
    await page.keyboard.up("Enter");
    await expect(spot(page,1)).toHaveAttribute("data-state","done");
    await page.getByRole("button",{name:"Tạm dừng"}).click();
    await phase(page,"plan");
    await expect(spot(page,3)).toHaveAttribute("data-state","waiting");
    await expect(word(page,"Số tiền bước 1")).toBeDisabled();
    await sign(page);
    await phase(page,"done");
  });

  test("offers a way out when the wallet is short, and keeps the plan when a sentence fails",async({page})=>{
    await open(page);
    await say(page,"Có 5000 USDC, trả An 300 và giữ phần còn lại.");
    await expect(page.locator(".stage-trouble")).toContainText("Ví demo chỉ còn 1,000 USDC");
    await expect(page.getByRole("button",{name:"Giữ để ký"})).toBeDisabled();
    await say(page,"bầu trời hôm nay đẹp quá");
    await expect(page.locator(".stage-message [role=alert]")).toBeVisible();
    await expect(spot(page,1)).toContainText("300 USDC");
  });

  test("splits money across Stellar and follows the suggested edit",async({page})=>{
    await open(page);
    await page.getByRole("button",{name:"Gửi Blend và mua XLM"}).click();
    await expect(spot(page,1)).toContainText("600 USDC");
    await expect(spot(page,2)).toContainText("+2,150 XLM");
    await say(page,"giảm Blend còn 40%");
    await expect(spot(page,1)).toContainText("400 USDC");
  });

  test("carries the same plan to the analysis screen and back",async({page})=>{
    await page.setViewportSize({width:1280,height:800});
    await open(page);
    await say(page,payroll);
    await phase(page,"plan");
    await page.getByRole("button",{name:"Phân tích"}).click();
    await expect(page).toHaveURL(/\/studio$/);
    await expect(page.locator('[data-node="1"]')).toContainText("300 USDC");
    await page.getByRole("button",{name:"Trang chính"}).click();
    await expect(page).toHaveURL(/3411\/sign$/);
    await expect(spot(page,1)).toContainText("An−300 USDC");
  });

  test("writes down what the browser hears",async({page})=>{
    await page.addInitScript(()=>{
      class Fake {
        onresult:((event:unknown)=>void)|null=null; onend:(()=>void)|null=null; onerror=null; lang="";
        start() { setTimeout(()=>{this.onresult?.({results:[Object.assign([{transcript:"Có 1000 USDC trả An 300"}],{isFinal:true})]});this.onend?.();},150); }
        stop() { this.onend?.(); } abort() {}
      }
      Object.assign(window,{SpeechRecognition:Fake,webkitSpeechRecognition:Fake});
    });
    await open(page);
    await page.getByRole("button",{name:"Nói bằng giọng"}).click();
    await expect(page.locator("#say")).toHaveValue("Có 1000 USDC trả An 300");
    await expect(page.getByRole("button",{name:"Nói bằng giọng"})).toBeVisible();
  });

  for (const [width,height] of [[320,568],[390,844],[768,1024],[1024,700],[1440,900]] as const)
    test("fits every phase at "+width+"×"+height,async({page})=>{
      await page.setViewportSize({width,height});
      await page.emulateMedia({reducedMotion:"reduce"});
      await open(page);
      const clean=()=>expect.poll(()=>page.evaluate(()=>{
        const wide=document.documentElement.clientWidth;
        const out=Array.from(document.querySelectorAll<HTMLElement>(".stage :is(h1,button,textarea,.word,.spot-label,.spot-sun,.spot-kept,.stage-receipt)"))
          .filter(el=>!el.classList.contains("visually-hidden") && el.checkVisibility()).filter(el=>{const b=el.getBoundingClientRect();return b.left<-1 || b.right>wide+1;}).map(el=>el.className+" "+el.innerText);
        const labels=Array.from(document.querySelectorAll(".spot-label")).map(el=>el.getBoundingClientRect());
        for (const [i,a] of labels.entries()) for (const b of labels.slice(i+1))
          if (a.right>b.left && b.right>a.left && a.bottom>b.top+1 && b.bottom>a.top+1) out.push("overlap");
        if (document.documentElement.scrollWidth>wide) out.push("page");
        return out;
      })).toEqual([]);
      await expect(page.locator("#say")).toBeInViewport({ratio:1});
      await clean();
      for (const i of [0,1]) {
        if (i) await page.getByRole("button",{name:"Gửi Blend và mua XLM"}).click();
        else await say(page,payroll);
        await phase(page,"plan");
        await expect(page.locator(".hold-button")).toBeInViewport({ratio:1});
        await clean();
        if (i===0) { await page.goto("/sign"); await phase(page,"welcome"); }
      }
      await sign(page);
      await phase(page,"done");
      await clean();
    });
});
