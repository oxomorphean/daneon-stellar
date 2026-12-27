import { checkPlan } from "./schema";

export const introduction = "With 1,000 USDC, lend 50% on Blend at 5% APR for 90 days, swap 30% to XLM at 4 XLM per USDC and keep the rest.";
export const proposalPrompt = "I have 1000 USDC. Suggest a split between lending on Blend, swapping to XLM and a liquid reserve.";

export const initial = checkPlan({
  capital:"1000", asset:"USDC", steps:[
    { parent:0, kind:"lend", size:"50%", target:"Blend", rate:"5", term:"90" },
    { parent:0, kind:"swap", size:"30%", target:"XLM", rate:"4", term:"" },
    { parent:0, kind:"reserve", size:"rest", target:"", rate:"", term:"" },
  ], widgets:["interest","exchange","allocation"],
});

export const marketPrompt = "With 1000 USDC, lend 60% on Blend, swap 25% to XLM and keep the rest.";
export const marketPromptVi = "Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại.";
export const introductionVi = "Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày, đổi 30% sang XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.";
export const proposalPromptVi = "Tôi có 1000 USDC. Gợi ý cách chia giữa gửi vào Blend, đổi sang XLM và giữ dự phòng.";

export const examples = [
  { label:"Swap and split",vi:"Đổi rồi chia XLM",promptVi:"Đổi 800 USDC sang XLM với tỷ giá 4 XLM mỗi USDC. Sau đó trả Vault 30% số XLM và giữ phần còn lại.", text:"Swap 800 USDC to XLM at 4 XLM per USDC. Then pay Vault 30% of the XLM and keep the rest." },
  { label:"Borrow on Blend",vi:"Vay trên Blend",promptVi:"Gửi 1000 USDC vào Blend với lãi suất 5% trong 180 ngày. Vay 25% với lãi suất 8% trong 90 ngày, sau đó đổi khoản vay sang XLM.", text:"Supply 1000 USDC to Blend at 5% APR for 180 days. Borrow 25% at 8% APR for 90 days, then swap the loan to XLM." },
  { label:"Recurring buys",vi:"Mua XLM định kỳ",promptVi:"Có 1000 USDC, dùng 60% mua XLM định kỳ 6 lần với tỷ giá 4 XLM mỗi USDC, 20% vào pool XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.", text:"With 1000 USDC, use 60% to buy XLM in 6 purchases at 4 XLM per USDC, put 20% in an XLM liquidity pool at 4 XLM per USDC and keep the rest." },
  { label:"Split across wallets",vi:"Chia ra các ví",promptVi:"Có 1000 USDC, trả Vault 300, Grid 250 và Hedge 400. Giữ phần còn lại.", text:"With 1000 USDC, pay Vault 300, Grid 250 and Hedge 400. Keep the rest." },
  { label:"Compare splits",vi:"So sánh tỷ lệ gửi",promptVi:"Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày và giữ phần còn lại. So sánh tỷ lệ gửi 30%, 50% và 70%.", text:"With 1000 USDC, lend 50% on Blend at 5% APR for 90 days and keep the rest. Compare lending allocations of 30%, 50% and 70%." },
];
