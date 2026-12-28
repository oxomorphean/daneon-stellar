import type { Translate } from "@/lib/language";
import type { DemoError } from "@/lib/demo/ledger";
import { money } from "@/lib/strategy/compiler";

export function demoMessage(error: DemoError, t: Translate) {
  switch (error.code) {
    case "funds": {
      const amount = error.shortfall ? money(error.shortfall.value, error.shortfall.asset) : "";
      return t("Ví demo thiếu " + amount + ".", "Demo wallet is short " + amount + ".");
    }
    case "branch":
      return t("Kiểm tra số tiền và tỷ giá.", "Check the amount and rate.");
    case "missing":
      return t("Chưa có dữ liệu thị trường hợp lệ.", "Market data unavailable or invalid.");
    case "stale":
      return t("Báo giá đã cũ.", "Quote expired.");
    case "pool":
      return t("Pool Blend đang ngừng cho vay.", "The Blend pool is not accepting loans.");
    case "overflow":
      return t("Số dư vượt giới hạn tài sản.", "Balance exceeds the asset limit.");
    case "different":
      return t(
        "Sơ đồ đã đổi. Hãy mở lại lượt đang dở.",
        "Diagram changed. Reopen the current run.",
      );
    case "completed":
      return t("Lượt này đã chạy xong.", "This run is complete.");
    case "limit":
      return t(
        "Bộ nhớ ví demo đã đầy. Xem danh mục để đặt lại ví.",
        "Demo history is full. Open your portfolio to reset.",
      );
    case "corrupt":
      return t(
        "Không xác minh được lịch sử ví. Dữ liệu cũ vẫn được giữ.",
        "Cannot verify wallet history. Existing data has been preserved.",
      );
    case "storage":
      return t(
        "Không đọc hoặc lưu được ví demo. Kiểm tra bộ nhớ trình duyệt.",
        "Cannot read or save the demo wallet. Check browser storage.",
      );
    case "lock":
      return t(
        "Trình duyệt cần hỗ trợ Web Locks trên HTTPS hoặc localhost.",
        "Web Locks on HTTPS or localhost are required.",
      );
    case "busy":
      return t("Một thẻ khác đang dùng ví demo.", "Another tab is using the demo wallet.");
    case "changed":
      return t(
        "Số dư đã thay đổi ở thẻ khác. Kiểm tra trước khi tiếp tục.",
        "Wallet changed in another tab. Check it before continuing.",
      );
    case "unexpected":
      return t(
        "Không thể ghi bước này. Kiểm tra lại danh mục.",
        "Could not record this step. Check your portfolio.",
      );
  }
}
