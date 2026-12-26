import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import { describe, type Plan, writePlan } from "@/lib/payments/plan";

const labels:Record<string,string>={
  "Team wallet":"Ví nhóm","Balance unverified":"Chưa xác minh số dư","Paid":"Đã trả",
  "Not paid":"Chưa trả","Unconfirmed":"Chưa xác nhận","Total paid":"Đã chi trả",
  "Planned total":"Tổng dự kiến","One transaction":"Một giao dịch","No DUSD moved":"Chưa chuyển DUSD",
  "Awaiting confirmation":"Đang chờ xác nhận","No account":"Thiếu tài khoản","No trustline":"Thiếu trustline",
  "Not authorized":"Chưa được phép","Can receive":"Có thể nhận",
  "The DUSD issuer could not be verified.":"Chưa xác minh được đơn vị phát hành DUSD.",
  "The team wallet does not exist on Testnet.":"Chưa có ví nhóm trên Testnet.",
  "Choose a wallet with a single authorized master signer.":"Chọn ví chỉ có một khóa chính được phép ký.",
  "The team wallet needs a trustline for this DUSD issuer.":"Ví nhóm cần trustline với đơn vị phát hành DUSD này.",
  "This wallet cannot send the selected DUSD.":"Ví này không thể gửi loại DUSD đã chọn.",
  "Not enough spendable XLM to cover the fee limit.":"Không đủ XLM khả dụng cho mức phí tối đa.",
  "The network fee is above this app’s bid limit.":"Phí mạng vượt trần phí của ứng dụng.",
};

export function usePayoutLanguage() {
  const language=useLanguage();
  const {locale}=language;
  function label(text:string) {
    if (locale==="en") return text;
    if (Object.hasOwn(labels,text)) return labels[text];
    return localizedError(text,locale)
      .replace(/^(.+)’s account does not exist on Testnet\.$/,"$1 chưa có tài khoản trên Testnet.")
      .replace(/^(.+) needs a trustline for this DUSD issuer\.$/,"$1 cần trustline với đơn vị phát hành DUSD này.")
      .replace(/^(.+) is not authorized to hold this DUSD\.$/,"$1 chưa được phép giữ loại DUSD này.")
      .replace(/^(.+) can only receive ([\d,.]+) DUSD\.$/,"$1 chỉ có thể nhận $2 DUSD.")
      .replace(/^(.+) can receive this payment\.$/,"$1 có thể nhận khoản này.")
      .replace(/^([\d,.]+) over limit$/,"Vượt $1")
      .replace(/^([\d,.]+) DUSD short$/,"Thiếu $1 DUSD")
      .replace(/^([\d,.]+) DUSD left if sent$/,"Còn $1 DUSD nếu gửi")
      .replace(/^Reduce payments by ([\d,.]+) DUSD to keep the reserve\.$/,"Giảm $1 DUSD để giữ đủ dự phòng.");
  }
  function description(plan:Plan) {
    if (locale==="en") return describe(plan);
    const p=writePlan(plan);
    return "Trả An "+p.an+" DUSD và Bình "+p.binh+" DUSD. Giữ ít nhất "+p.reserve+" DUSD.";
  }
  return {...language,label,description};
}
