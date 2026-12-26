import { useLanguage } from "@/lib/language";
import type { FlowNode } from "@/lib/strategy/compiler";
import type { Provider } from "@/lib/strategy/providers";
import { localizedError } from "@/lib/localized-error";

export const sourceLabel: Record<Provider,string> = {
  deepseek:"DeepSeek",device:"Local AI",remote:"Remote AI",offline:"Offline rules",
};
const labels:Record<string,string> = {
  "Local AI":"AI trên máy","Remote AI":"AI từ xa","Offline rules":"Ngoại tuyến","Example":"Sơ đồ mẫu","Edited":"Đã chỉnh sửa",
  "Starting balance":"Vốn ban đầu","Fully allocated":"Đã phân bổ hết","Deposit":"Tiền gửi","Loan principal":"Nợ gốc",
  "Equal share":"Chia đều","Payment":"Chi trả","Remaining balance":"Phần còn lại","Reserve":"Dự phòng",
  "Pending":"Đang chờ","Manual":"Nhập tay","Days":"Số ngày","Number of buys":"Số lần mua","allocation":"tỷ lệ phân bổ",
  "No funds left for this step":"Bước này không còn vốn","Too little for this many buys":"Không đủ tiền để chia nhỏ",
  "Set the number of buys":"Nhập số lần mua","Too little per purchase":"Mỗi lần mua quá nhỏ",
  "Output exceeds the amount limit":"Vượt hạn mức tài sản","Below asset precision":"Nhỏ hơn đơn vị tối thiểu",
  "Percentages exceed 100%":"Tổng tỷ lệ vượt 100%","Enter an APR":"Nhập APR","Enter a duration":"Nhập kỳ hạn",
  "View updated.":"Đã mở mục bạn yêu cầu.","Starting balance updated.":"Đã cập nhật vốn ban đầu.",
  "Branch added. All amounts have been recalculated.":"Đã thêm nhánh và tính lại số tiền.",
  "Drawing cancelled. Your diagram is unchanged.":"Đã dừng. Sơ đồ vẫn được giữ nguyên.",
  "There is no interest-bearing step in this strategy.":"Sơ đồ này không có bước tính lãi.",
  "This diagram leaves no unallocated funds or reserves.":"Bạn đã phân bổ hết vốn và không có khoản dự phòng.",
  "All branches fit the amounts in this scenario. Wallet balances and trade execution are unchecked.":
    "Các nhánh đều nằm trong ngân sách. DaNeon chưa kiểm tra ví hay khả năng giao dịch.",
};

// Translate compiler output at the view boundary. Asset symbols, recipients and
// the decimal representation used by the editor and ledger stay intact.
function vietnamese(value:string):string {
  if (Object.hasOwn(labels,value)) return labels[value];
  return value
    .replace(/Starting balance|starting balance/g,"Vốn ban đầu")
    .replace(/\bLend on Blend\b/g,"Gửi vào Blend").replace(/\bBorrow on Blend\b/g,"Vay trên Blend")
    .replace(/\bLend\b/g,"Cho vay").replace(/\bBorrow\b/g,"Vay")
    .replace(/Swap to |swap to /g,"Đổi sang ").replace(/Pool with /g,"Tạo cặp với ")
    .replace(/Buy (\w+) over time/g,"Mua $1 định kỳ").replace(/Keep liquid/g,"Dự phòng")
    .replace(/\bWaiting for /g,"Đang chờ ").replace(/Over budget at /g,"Vượt vốn tại ")
    .replace(/\bover budget\b/g,"vượt ngân sách").replace(/^Set /,"Nhập tỷ giá ")
    .replace(/(\w+) per ([A-Z]\w*)/g,"$1 mỗi $2")
    .replace(/^From /,"Từ ").replace(/ days\b/g," ngày").replace(/ buys\b/g," lần mua")
    .replace(/ unallocated\b/g," chưa phân bổ").replace(/ allocated\b/g," đã phân bổ")
    .replace(/ reserved\b/g," dự phòng").replace(/ received\b/g," nhận được").replace(/ total\b/g," tổng cộng")
    .replace(/ per buy before rounding/g," mỗi lần mua trước khi làm tròn").replace(/ on the second side/g," ở phía tài sản thứ hai")
    .replace(/ in costs?\b| cost\b/g," chi phí").replace(/(?: in)? gross interest/g," tiền lãi trước phí")
    .replace(/Some amounts are unresolved\./g,"Một số khoản chưa tính được.")
    .replace(/Enter an APR and term/g,"Nhập APR và số ngày").replace(/Select the card to edit it\./g,"Chọn thẻ để chỉnh sửa.")
    .replace(/ updated\.$/," đã được cập nhật.").replace(/^Removed /,"Đã xóa ").replace(/ and its dependent steps/g," và các bước phụ thuộc");
}

export function useStrategyLanguage() {
  const language=useLanguage();
  const {locale}=language;
  const copy=(value:string)=>locale==="vi" ? vietnamese(value) : value;
  const title=(node:FlowNode)=>node.step?.kind==="pay" ? node.title : copy(node.title);
  const problem=(value:string)=>localizedError(value,locale);
  return {...language,copy,title,problem};
}
