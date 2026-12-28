import type { Locale } from "./language";

// Preserve the API's English errors for existing clients. Only translate known
// messages in the presentation layer, never parse them to authorize an action.
const messages: Record<string, string> = {
  "DeepSeek is not connected.":
    "Chưa nối DeepSeek. Hiện chỉ hiểu câu về vay XLM, đường thoát và chia tiền.",
  "The model did not respond. Your canvas is unchanged.": "AI chưa phản hồi. Thử lại nhé.",
  "Stopped.": "Đã dừng.",
  "AI could not build this. Try saying it another way.": "AI chưa dựng được. Thử nói cách khác.",
  "AI could not finish this layout. Try a shorter request.": "Yêu cầu hơi dài. Thử nói ngắn hơn.",
  "Never share a secret key or recovery phrase.": "Đừng gửi khóa bí mật hay cụm từ khôi phục.",
  "Use a request of up to 600 characters.": "Yêu cầu dài tối đa 600 ký tự.",
  "DeepSeek rejected the configured key. Check the server settings.":
    "DeepSeek từ chối khóa hiện tại. Kiểm tra cấu hình máy chủ.",
  "DeepSeek has insufficient credit. Select a different mode.":
    "Số dư DeepSeek không đủ. Hãy chọn chế độ khác.",
  "DeepSeek is rate limited. Try again later.":
    "Đã đạt giới hạn yêu cầu DeepSeek. Hãy thử lại sau.",
  "DeepSeek is temporarily unavailable. Your diagram is unchanged.":
    "DeepSeek đang gián đoạn. Sơ đồ được giữ nguyên.",
  "A payment was matched to the wrong name. Put each name next to its amount.":
    "Sai tên người nhận ứng với số tiền. Hãy viết mỗi tên cạnh số tiền của họ.",
  "The starting balance does not match your request.": "Vốn ban đầu không khớp với yêu cầu.",
  "A named asset is missing from this diagram.": "Sơ đồ còn thiếu một tài sản bạn nêu.",
  "An amount was assigned to the wrong step. Put the amount next to its action.":
    "Một khoản bị gán sai bước. Viết số tiền cạnh thao tác tương ứng.",
  "The annual rate was not matched to a lending or borrowing step.":
    "Lãi suất chưa khớp với bước gửi hoặc vay.",
  "The duration or number of purchases does not match your request.":
    "Kỳ hạn hoặc số lần mua chưa đúng với yêu cầu.",
  "The equal split needs all the named recipients.": "Cần đủ tên người nhận để chia đều.",
  "This market is unavailable. Use Stellar XLM/USDC or Blend Fixed v2.1. The diagram is unchanged.":
    "Chưa hỗ trợ thị trường này. Chọn XLM/USDC trên Stellar hoặc Blend Fixed v2.1. Sơ đồ được giữ nguyên.",
  "This board supports scenario lending, borrowing, swaps, pools, recurring buys, payments and reserves. Use your own APR or rate.":
    "Hỗ trợ mô phỏng gửi, vay, đổi tiền, tạo cặp, mua định kỳ, chi trả và dự phòng. Bạn có thể nhập lãi suất hoặc tỷ giá.",
  "I couldn’t match every amount to your request. Include a starting balance and one amount per step.":
    "Chưa khớp được tất cả số tiền. Nêu vốn ban đầu và một số tiền cho mỗi bước.",
  "The proposed split must use only the activities named in your request.":
    "Gợi ý chỉ được gồm các thao tác đã yêu cầu.",
  "A proposed split must use percentages without assumed rates, terms, payments or loans.":
    "Gợi ý chỉ dùng tỷ lệ, không tự đặt giá, lãi, kỳ hạn, khoản trả hay khoản vay.",
  "The suggested shares must allocate exactly the starting balance.":
    "Tổng các nhánh gợi ý phải bằng vốn ban đầu.",
  "Name only the activities to include in your proposed split.":
    "Chỉ nêu những thao tác bạn muốn có trong sơ đồ.",
  "Name the starting asset in your request.": "Nêu tên tài sản ban đầu.",
  "Put the starting amount next to its asset, for example 1,000 USDC.":
    "Viết số vốn cạnh tài sản, chẳng hạn 1000 USDC.",
  "The diagram contained a step you did not ask for. Try one short sentence per action.":
    "Sơ đồ có bước ngoài yêu cầu. Thử viết một câu ngắn cho mỗi thao tác.",
  "A requested step is missing. Say which asset funds each branch.":
    "Thiếu một bước. Hãy nêu nguồn tiền cho từng nhánh.",
  "I couldn’t verify a recipient, asset or protocol. Spell out the name in your request.":
    "Chưa xác minh được tên người nhận, tài sản hoặc giao thức. Hãy viết rõ tên.",
  "Give each recipient a name.": "Nêu tên cho từng người nhận.",
  "Specify equal shares or an amount for each branch.":
    "Nêu cách chia đều hoặc số tiền cho từng nhánh.",
  "Say which branch should take the remainder.": "Chỉ rõ nhánh nhận phần còn lại.",
  "Try a starting balance followed by separate actions. For example, “With 800 USDC, lend 40% on Blend, swap 30% to XLM and keep the rest.”":
    "Bắt đầu bằng số vốn, rồi nêu từng bước. Thử “Có 800 USDC, gửi 40% vào Blend, đổi 30% sang XLM và giữ phần còn lại.”",
  "List the names after “equally between” or “chia đều cho”.":
    "Viết danh sách tên sau cụm “chia đều cho”.",
  "Use at least two names for an equal split.": "Cần ít nhất hai người nhận để chia đều.",
  "Use a separate clause for each amount and label annual rates with APR.":
    "Tách mỗi số tiền thành một vế và ghi APR cho lãi suất năm.",
  "An AI proposal needs a model. In offline mode, provide your own amounts or percentages.":
    "Chọn AI để nhận gợi ý hoặc tự nhập số tiền và tỷ lệ khi ngoại tuyến.",
  "Use positive amounts with up to seven decimals and a dot for the decimal point.":
    "Dùng số dương và dấu chấm với tối đa 7 chữ số thập phân.",
  "Describe a strategy in up to 750 characters.": "Mô tả chiến lược trong 750 ký tự.",
  "This is a planning tool. Leave out addresses, secrets, links and transaction instructions.":
    "Đây là công cụ lập kế hoạch. Hãy bỏ địa chỉ ví, khóa bí mật, liên kết và lệnh giao dịch.",
  "Use positive decimals such as 250.50, with up to seven places.":
    "Dùng số dương như 250.50, tối đa 7 chữ số sau dấu chấm.",
  "A branch can use at most 100% of its source.": "Mỗi nhánh chỉ được dùng tối đa 100% nguồn vốn.",
  "Name a different asset for the second side of the exchange.":
    "Chọn tài sản đích khác với tài sản nguồn.",
  "Use a short recipient name for each payment.": "Dùng tên ngắn cho mỗi người nhận.",
  "Only Blend or an unnamed lending scenario is supported.":
    "Chọn Blend hoặc bỏ trống giao thức để mô phỏng.",
  "A reserve keeps the original asset.": "Dự phòng giữ nguyên tài sản ban đầu.",
  "This step does not use a rate.": "Bước này không dùng tỷ lệ.",
  "Only lending, borrowing and recurring buys use a term. Leave it empty on other steps.":
    "Chỉ bước gửi, vay và mua định kỳ mới có kỳ hạn hoặc số lần mua.",
  "Use 1–3,650 days for interest or 1–365 purchases for recurring buys.":
    "Dùng 1–3.650 ngày tính lãi hoặc 1–365 lần mua.",
  "Use a scenario APR from 0 to 1,000%.": "Dùng APR từ 0 đến 1.000%.",
  "Use a starting amount, an asset and 1–12 supported steps.":
    "Nêu số vốn, tài sản và từ 1 đến 12 bước được hỗ trợ.",
  "Each branch needs a valid earlier source. Borrowing needs a lending step.":
    "Mỗi nhánh cần một nguồn trước nó. Muốn vay cần có bước gửi.",
  "Combine repeated branches to the same destination.": "Gộp các nhánh trùng đích đến.",
  "Only one remainder can be used from each source.": "Mỗi nguồn chỉ có một phần còn lại.",
  "The requested controls do not match these steps.":
    "Các điều khiển chưa khớp với bước trong sơ đồ.",
  "Live markets cover XLM and Circle USDC.":
    "Dữ liệu thị trường chỉ bao gồm XLM và USDC của Circle.",
  "LP reserves and pool fees are not available.":
    "Chưa có dữ liệu dự trữ và phí của pool thanh khoản.",
  "A swap needs a known, funded input before it can be quoted.":
    "Cần xác định số tiền đổi trước khi lấy báo giá.",
  "Set a funded purchase count before requesting a rate.":
    "Chọn số lần mua phù hợp với số vốn trước khi lấy giá.",
  "This Blend pool is not accepting new loans.": "Pool Blend này chưa nhận khoản vay mới.",
  "The market source did not respond.": "Nguồn giá chưa phản hồi. Chạy lại bước này.",
  "No route for this size.": "Không có đường đổi cho cỡ lệnh này.",
  "Too small to swap.": "Số tiền quá nhỏ để đổi.",
  "No verified response. Please retry.": "Chưa có phản hồi xác minh được. Thử lại.",
  "No verified response. Refresh to try again.":
    "Chưa có phản hồi xác minh được. Chọn Cập nhật để thử lại.",
  "Send this request from DaNeon.": "Gửi yêu cầu từ trang DaNeon.",
  "Today’s AI limit is reached. Samples, trading and signing still work.":
    "Đã hết lượt hỏi AI hôm nay. Mẫu, giao dịch và ký vẫn dùng được.",
  "Please wait a minute before asking the model again.": "Đợi một phút rồi thử lại.",
  "Request cancelled.": "Đã hủy yêu cầu.",
  "Unsupported market data request.": "Yêu cầu dữ liệu thị trường chưa được hỗ trợ.",
  "Rate limit reached. Retry in a minute.": "Đã đạt giới hạn. Thử lại sau một phút.",
  "The market data could not be verified. Retry or edit the diagram.":
    "Chưa xác minh được dữ liệu thị trường. Thử lại hoặc chỉnh sơ đồ.",
  "Expected JSON.": "Cần dữ liệu JSON.",
  "Stale or mismatched Blend data. Refresh the snapshot.":
    "Dữ liệu Blend cũ hoặc không khớp. Hãy cập nhật lại.",
  "A quote is stale or belongs to a different amount.": "Báo giá đã cũ hoặc ứng với số tiền khác.",
  "Stale or mismatched fee receipts. Retry.": "Biên nhận phí cũ hoặc không khớp. Thử lại.",
  "History does not match the requested period or asset.":
    "Lịch sử không khớp với thời gian hoặc tài sản đã chọn.",
  "Quote no longer matches this branch.": "Báo giá không còn khớp nhánh này.",
  "Quoted rate falls below display precision.": "Tỷ giá nhỏ hơn độ chính xác hiển thị.",
  "Quote belongs to another diagram.": "Báo giá thuộc sơ đồ khác.",
  "Unexpected asset contract.": "Hợp đồng tài sản không đúng dự kiến.",
  "Stellar RPC is behind the current ledger.": "Stellar RPC đang chậm hơn sổ cái hiện tại.",
  "Invalid reserve totals.": "Tổng dự trữ không hợp lệ.",
  "The pool and network ledgers disagree.": "Sổ cái của pool và mạng không khớp.",
  "Mismatched contract data.": "Dữ liệu hợp đồng không khớp.",
  "Fixed v2.1 contract code changed.": "Mã hợp đồng Fixed v2.1 đã thay đổi.",
  "Unexpected pool identity.": "Pool không đúng dự kiến.",
  "Blend reserve and asset index disagree.": "Dự trữ và chỉ mục tài sản Blend không khớp.",
  "Stale Blend reserve. Retry when the pool updates.":
    "Dự trữ Blend đã cũ. Thử lại sau khi pool cập nhật.",
  "Receipt does not match the pool event.": "Biên nhận không khớp sự kiện của pool.",
  "The charged transaction has an unexpected envelope.":
    "Định dạng giao dịch đã thu phí không đúng dự kiến.",
  "No recent deposit and withdrawal fee samples.": "Thiếu mẫu phí gửi và rút gần đây.",
  "Stale or inconsistent network fee statistics.": "Thống kê phí mạng cũ hoặc không nhất quán.",
  "Wrong Blend pool or reserve in history.": "Lịch sử thuộc pool hoặc tài sản dự trữ Blend khác.",
  "Duplicate or unexpected rate timestamp.": "Mốc lãi suất trùng hoặc ngoài dự kiến.",
  "Rate observation outside its hour.": "Mẫu lãi suất nằm ngoài giờ tương ứng.",
  "Inconsistent Blend yield breakdown.": "Thành phần lợi suất Blend không nhất quán.",
  "Duplicate USD reference.": "Mốc tham chiếu USD bị trùng.",
  "No XLM/USDC trade history for this period.": "Không có lịch sử giao dịch XLM/USDC trong kỳ này.",
  "No Stellar path for this amount.": "Stellar không tìm thấy đường đổi cho số tiền này.",
  "Unexpected path, asset issuer or source amount.":
    "Đường đổi, đơn vị phát hành hoặc vốn nguồn không khớp.",
  "Inconsistent trade timestamps.": "Thời gian giao dịch không nhất quán.",
  "A market source is temporarily unavailable. Retry in a moment.":
    "Một nguồn thị trường tạm thời không phản hồi. Thử lại sau.",
  "The market response exceeded its limit.": "Phản hồi thị trường vượt giới hạn.",
  "Stellar RPC could not verify this pool.": "Stellar RPC không xác minh được pool này.",
  "Could not verify the Stellar Testnet response. Check your connection and try again.":
    "Chưa thể xác minh phản hồi Stellar Testnet. Kiểm tra kết nối và thử lại.",
  "Use four valid Stellar G addresses. Never enter a secret key.":
    "Dùng bốn địa chỉ G hợp lệ của Stellar. Không nhập khóa bí mật.",
  "The team, issuer, An and Bình must have different addresses.":
    "Ví nhóm, đơn vị phát hành, An và Bình phải có địa chỉ khác nhau.",
  "Wrong network. Only Stellar Testnet is supported.": "Sai mạng. Chỉ hỗ trợ Stellar Testnet.",
  "The pending record is unavailable or invalid. Check the wallet history before another payment.":
    "Bản ghi chờ bị thiếu hoặc không hợp lệ. Xem lịch sử ví trước khi trả tiền lần nữa.",
  "A previous payment is still being reconciled.": "Khoản chi trước đang được đối soát.",
  "Could not save the transaction hash. Nothing was submitted.":
    "Không thể lưu mã giao dịch. Chưa gửi giao dịch.",
  "The pending record changed. Reload before continuing.":
    "Bản ghi đang chờ đã thay đổi. Tải lại trang trước khi tiếp tục.",
  "The wallet reserve could not be verified.": "Chưa xác minh được mức dự trữ của ví.",
  "Unexpected account or asset in the ledger response.":
    "Tài khoản hoặc tài sản trong phản hồi sổ cái không khớp.",
  "Missing ledger number.": "Thiếu số thứ tự sổ cái.",
  "Ledger header does not match the balances. Refresh the plan.":
    "Thông tin sổ cái không khớp với số dư. Cập nhật kế hoạch.",
  "Stale ledger. Check the clock and refresh the accounts.":
    "Sổ cái đã cũ. Kiểm tra đồng hồ và tải lại tài khoản.",
  "The network fee or reserve is missing.": "Thiếu phí mạng hoặc mức dự trữ.",
  "Invalid transaction hash.": "Mã giao dịch không hợp lệ.",
  "Unknown network status.": "Chưa rõ trạng thái mạng.",
  "Transaction identifiers could not be reconciled.": "Không thể đối chiếu mã giao dịch.",
  "The receipt does not match the submitted transaction.":
    "Biên nhận không khớp với giao dịch đã gửi.",
  "The reported fee is outside the reviewed limit.": "Phí được báo vượt giới hạn đã duyệt.",
  "The two payment results were not confirmed.": "Chưa xác nhận được kết quả của cả hai khoản.",
  "Inconsistent transaction status.": "Trạng thái giao dịch không nhất quán.",
  "The test wallet changed.": "Ví thử nghiệm đã thay đổi.",
  "Unexpected test wallet.": "Ví thử nghiệm không khớp.",
  "Could not reach Varial.": "Không thể kết nối Varial.",
  "Install or unlock the Varial extension first.": "Cài đặt hoặc mở khóa tiện ích Varial trước.",
  "Wallet access was cancelled or timed out.": "Đã hủy yêu cầu truy cập ví hoặc hết thời gian chờ.",
  "Wallet access was not granted.": "Chưa được cấp quyền truy cập ví.",
  "Wallet check timed out. Reconnect and try again.":
    "Hết thời gian kiểm tra ví. Kết nối lại rồi thử lại.",
  "Wallet account changed. Reconnect to continue.":
    "Tài khoản ví đã thay đổi. Kết nối lại để tiếp tục.",
  "Switch Varial to Stellar Testnet and reconnect.":
    "Chuyển Varial sang Stellar Testnet rồi kết nối lại.",
  "Signing was cancelled or timed out. Nothing was submitted.":
    "Đã hủy ký hoặc hết thời gian chờ. Chưa gửi giao dịch.",
  "Signing was declined or the signer changed. Nothing was submitted.":
    "Đã từ chối ký hoặc người ký thay đổi. Chưa gửi giao dịch.",
  "Wallet differs from the reviewed source.": "Ví không trùng với nguồn đã kiểm tra.",
  "The ledger moved backwards. Review again.":
    "Sổ cái trả về cũ hơn lần trước. Vui lòng kiểm tra lại.",
  "Use a browser with Web Locks on localhost or HTTPS to sign.":
    "Để ký, dùng trình duyệt có Web Locks qua localhost hoặc HTTPS.",
  "Another tab is signing a payment.": "Một thẻ khác đang ký giao dịch.",
  "Invalid transaction sequence or expiration.": "Số thứ tự giao dịch hoặc thời hạn không hợp lệ.",
  "Refresh the Testnet accounts before review.":
    "Tải lại các tài khoản Testnet trước khi kiểm tra.",
  "Resolve all payment checks before review.": "Xử lý hết lỗi thanh toán trước khi kiểm tra.",
  "The review expired. Review a new transaction.":
    "Đã hết hạn kiểm tra. Vui lòng xem lại giao dịch mới.",
  "The ledger is stale. Refresh and review again.": "Sổ cái cũ. Tải lại và kiểm tra lần nữa.",
  "The balances, contacts or signing conditions changed. Review the new plan.":
    "Số dư, người nhận hoặc điều kiện ký đã đổi. Kiểm tra kế hoạch mới.",
  "The transaction does not match this review.": "Giao dịch không khớp nội dung đã kiểm tra.",
  "Unexpected operation, recipient, asset or amount.":
    "Thao tác, người nhận, tài sản hoặc số tiền không đúng dự kiến.",
  "Unexpected signature count.": "Số chữ ký không đúng dự kiến.",
  "The signature does not match this Testnet wallet.": "Chữ ký không khớp ví Testnet này.",
  "This is not a valid Stellar address. Check for a missing character.":
    "Địa chỉ Stellar không đúng. Kiểm tra xem có thiếu ký tự không.",
  "The wallet could not be read. Retry in a moment.": "Chưa đọc được ví. Thử lại sau giây lát.",
  "Stellar · No verified response. Please retry.": "Chưa đọc được dữ liệu Stellar. Thử lại.",
  "The public Stellar server has reached its limit. Prices return within five minutes.":
    "Máy chủ công khai của Stellar đã hết lượt đọc. Giá trở lại trong 5 phút.",
  "Stellar · The public Stellar server has reached its limit. Prices return within five minutes.":
    "Máy chủ công khai của Stellar đã hết lượt đọc. Giá trở lại trong 5 phút.",
  "Stellar paths · The public Stellar server has reached its limit. Prices return within five minutes.":
    "Máy chủ công khai của Stellar đã hết lượt đọc. Giá trở lại trong 5 phút.",
  "Stellar · A market source is temporarily unavailable. Retry in a moment.":
    "Stellar đang bận. Thử lại sau giây lát.",
  "Stellar · This account is not active on Stellar.": "Tài khoản này chưa kích hoạt trên Stellar.",
  "Wallet addresses stay out of the AI request. Paste the address again.":
    "Địa chỉ ví không được gửi cho AI. Dán lại địa chỉ.",
};

export function localizedError(text: string, locale: Locale) {
  if (locale === "en") return text;
  if (Object.hasOwn(messages, text)) return messages[text];
  const source = text.match(
    /^The amount uses a different asset from its source\. This step requires (\w+) but its source supplies (\w+)\./,
  );
  if (source)
    return (
      "Bước này cần " + source[1] + " nhưng nguồn cấp " + source[2] + ". Hãy chọn nguồn phù hợp."
    );
  return text
    .replace(/^No Blend feed for (.+) in (\w+)\.$/, "Chưa có dữ liệu Blend cho $2.")
    .replace(/^No path feed for (\w+) to (\w+)\.$/, "Chưa có báo giá đổi $1 sang $2.");
}
