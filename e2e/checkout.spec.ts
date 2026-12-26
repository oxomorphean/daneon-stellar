import { expect, test, type Page } from "@playwright/test";
import { DEMO_KEY } from "../src/lib/demo/storage";

const request="Có 1000 USDC, trả An 300 USDC, trả Bình 250 USDC, đổi 25% sang XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.";
const button=(page:Page,name:string)=>page.getByRole("button",{name,exact:true});
const stored=(page:Page)=>page.evaluate(k=>localStorage.getItem(k),DEMO_KEY);
async function draw(page:Page,text:string) {
  await page.goto("/studio");
  await expect(page.locator(".demo-review-open")).toBeEnabled();
  const mode=page.locator(".sg-mode select");
  if (await mode.count()) await mode.selectOption("offline");
  await page.locator(".sg-prompt textarea").fill(text);
  await page.locator(".sg-prompt textarea").press("Enter");
  await expect(page.locator(".gen-panel").first()).toBeVisible();
}
const overflow=(page:Page)=>page.evaluate(()=>[...document.querySelectorAll<HTMLElement>("body,.gen,.gen-panel,.gen-people,.pay,.pay-body,.pay-group,.pay-actions")]
  .filter(el=>el.scrollWidth>el.clientWidth+1).map(el=>el.className || el.tagName));

test.describe("one request, one review, one receipt",()=>{
  test.use({locale:"vi-VN"});
  test.skip(process.env.LIVE_MARKETS==="1","Uses explicit scenario rates");

  test("builds a payout tool, reviews one signature and records the exact receipt",async({page})=>{
    const calls:string[]=[];
    page.on("request",r=>{if (r.url().includes("/api/") || r.url().startsWith("https:")) calls.push(r.url());});
    await draw(page,request);
    const payouts=page.getByRole("region",{name:"Danh sách nhận tiền"});
    await expect(payouts.locator(".gen-value")).toHaveText("550 USDC");
    await payouts.getByRole("textbox",{name:"Số tiền cho Bình"}).fill("200");
    await expect(payouts.locator(".gen-value")).toHaveText("500 USDC");
    await expect(page.locator('[data-kind="reserve"] .sg-value')).toHaveText("250 USDC");
    await button(page,"Kiểm tra và ký").click();
    const dialog=page.getByRole("dialog");
    await expect(dialog.getByRole("heading",{name:"Kiểm tra trước khi ký"})).toBeFocused();
    await expect(dialog).toContainText("Một chữ ký");
    await expect(dialog).toContainText("Gộp một giao dịch trên Stellar");
    await expect(dialog.getByRole("radio",{name:/Stellar Testnet/})).toBeDisabled();
    await expect(dialog.locator("tbody tr").first().locator("td")).toHaveText(["1,000","250"]);
    expect(await stored(page)).toBeNull();
    await button(page,"Ký bằng ví demo").click();
    await expect(dialog.getByRole("heading",{name:"Đang thực hiện"})).toBeVisible();
    await expect(dialog.getByRole("heading",{name:"Đã hoàn tất"})).toBeVisible();
    await expect(dialog.locator('.pay-row[data-state="done"]')).toHaveCount(3);
    await expect(dialog.locator("tbody tr").first().locator("td")).toHaveText(["1,000","250"]);
    await expect(dialog).toContainText("không có mã giao dịch trên mạng");
    await expect(dialog.getByRole("link")).toHaveCount(0);
    await expect(page.locator(".demo-wallet")).toContainText("250 USDC");
    await button(page,"Xem vị thế").click();
    await expect(page.locator(".demo-portfolio dl")).toContainText("1,000 XLM");
    expect(calls).toEqual([]);
  });

  test("draws each ribbon as thick as its share and stops motion on request",async({page})=>{
    await page.setViewportSize({width:1440,height:900});
    await page.emulateMedia({reducedMotion:"reduce"});
    await draw(page,"Có 1000 USDC, trả An 600 USDC, trả Bình 300 USDC và giữ phần còn lại.");
    const widths=()=>page.locator(".sg-wires path").evaluateAll(all=>all.map(p=>Number(p.getAttribute("stroke-width"))));
    await expect.poll(async()=>{const [a,b,c]=await widths();return [Math.round(a/c),Math.round(b/c)];}).toEqual([6,3]);
    await expect(page.locator(".sg-spark").first()).toBeHidden();
  });

  test("shows loan risk and separate signatures for Blend",async({page})=>{
    await draw(page,"Gửi 1000 USDC vào Blend với lãi suất 5% trong 180 ngày. Vay 25% với lãi suất 8% trong 90 ngày, sau đó đổi khoản vay sang XLM với tỷ giá 4 XLM mỗi USDC.");
    const loan=page.getByRole("region",{name:"Rủi ro khoản vay"});
    await expect(loan.locator(".gen-value")).toHaveText("25%");
    await expect(loan).toContainText("50 USDC");
    await loan.getByRole("slider",{name:/Nếu XLM giảm/}).press("End");
    await expect(loan).toContainText("225 USDC");
    await loan.getByRole("slider",{name:/Tỷ lệ vay/}).press("ArrowRight");
    await expect(loan.locator(".gen-value")).toHaveText("26%");
    await button(page,"Kiểm tra và ký").click();
    await expect(page.locator(".pay-group h3")).toHaveText(["Chữ ký 1","Chữ ký 2"]);
  });

  test("blocks an unfunded plan, pauses safely and continues from the recorded step",async({page})=>{
    await draw(page,"Có 1200 USDC, trả An 300 USDC và giữ phần còn lại.");
    await button(page,"Kiểm tra và ký").click();
    await expect(page.getByRole("dialog").getByRole("alert")).toContainText("1,000 USDC");
    await expect(button(page,"Ký bằng ví demo")).toBeDisabled();
    await button(page,"Sửa sơ đồ").click();
    await expect(page.getByRole("dialog")).toHaveCount(0);
    await draw(page,request);
    await button(page,"Kiểm tra và ký").click();
    await button(page,"Ký bằng ví demo").click();
    await expect(page.locator('.pay-row[data-state="done"]')).toHaveCount(1);
    await page.getByRole("dialog").getByRole("button",{name:"Tạm dừng"}).click();
    const saved=await stored(page);
    await expect(button(page,"Tiếp tục bằng ví demo")).toBeEnabled();
    expect(await stored(page)).toBe(saved);
    await button(page,"Tiếp tục bằng ví demo").click();
    await expect(page.getByRole("heading",{name:"Đã hoàn tất"})).toBeVisible();
    await button(page,"Xong").click();
    await expect(page.locator(".demo-complete")).toContainText("4/4");
  });

  test("fits phones and desktops without horizontal overflow",async({page})=>{
    await draw(page,request);
    for (const width of [320,390,768,1440]) {
      await page.setViewportSize({width,height:width<700 ? 740 : 900});
      expect(await overflow(page)).toEqual([]);
      await button(page,"Kiểm tra và ký").click();
      await expect(button(page,"Ký bằng ví demo")).toBeInViewport({ratio:1});
      expect(await overflow(page)).toEqual([]);
      await page.keyboard.press("Escape");
      await expect(page.getByRole("dialog")).toHaveCount(0);
    }
  });
});
