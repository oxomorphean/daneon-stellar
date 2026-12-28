# Bàn giao backend: sơ đồ → giao dịch Stellar Testnet

> **Cập nhật 27/12/2026:** `testnetSettlement` đã được viết và chạy thật trên Testnet. Cách bật, hash giao dịch và phần còn thiếu nằm trong [backend-status.md](backend-status.md). Tài liệu dưới đây giữ làm đặc tả. Các màn hình cũ được nhắc trong đó đã gỡ.

Frontend đã có đủ màn hình. Việc còn lại là viết **một object** theo interface `TestnetSettlement` rồi gán vào `testnetSettlement` trong [testnet.ts](../src/lib/settlement/testnet.ts). Khi biến đó còn là `undefined`, ví thật chỉ kết nối để xem, còn mọi lệnh ghi vào ví demo.

Mục tiêu đầu tiên: mở `/trade/XLM`, mua XLM bằng 100 USDC thử nghiệm, ký bằng Varial và nhận **một hash thật mở được trên explorer**.

## Xem trước mọi trạng thái ký

```sh
npm run build
DANEON_SETTLEMENT=rehearsal npm run demo
```

Bấm **Kết nối ví**, mở một lệnh rồi chọn tình huống ở cuối hộp thoại: thành công, từ chối ký, giá đổi, thiếu số dư, chưa mở token, Stellar từ chối, hết hạn, mất kết quả. Bản diễn tập [rehearsal.ts](../src/lib/settlement/rehearsal.ts) không dựng, ký hay gửi gì. Nó cũng là mẫu ngắn nhất cho đúng interface cần viết. Không dùng nó làm bằng chứng giao dịch.

## Ví và ký trên trang giao dịch: frontend đã có

| Phần | File |
| --- | --- |
| Đọc địa chỉ và mạng từ Varial, không ký | [extension.ts](../src/lib/wallet/extension.ts) |
| Trạng thái ví chung, chọn ví để ký | [Account.tsx](../src/components/wallet/Account.tsx) |
| Nút và menu ví | [AccountMenu.tsx](../src/components/wallet/AccountMenu.tsx) |
| Hộp ký của Giao dịch và Sinh lãi | [Review.tsx](../src/components/trade/Review.tsx) |

Gán `testnetSettlement` xong và đặt `DANEON_TESTNET_WRITES=on` thì hộp ký tự dùng ví thật khi Varial ở Testnet. Không phải sửa giao diện.

- Mỗi lệnh là một kế hoạch một bước. Đổi token là nhóm `payments`, gửi Blend là nhóm `blend`.
- `PrepareRequest.minimums` là số nhận ít nhất người dùng đã thấy. Dùng nó làm `destMin`. Nếu không đạt thì ném `changed`. Giao diện cũng tự chặn khi `Prepared.minimums` thấp hơn.
- Token ngoài XLM và USDC có thể nằm trong `plan`. Tra issuer Testnet riêng, chưa có thì ném `unavailable`.
- `balances` (tùy chọn) trả số dư tiêu được theo mã token. Không có thì ô nhập không hiện số dư.
- `TransactionReceipt.received` (tùy chọn) là số thực nhận. Không có thì biên nhận ghi "Nhận ít nhất".
- Đóng hộp thoại khi ví đang mở sẽ hủy `signal`. Sau đó không được gửi gì nữa.
- Lệnh chờ XLM/USDC đã ký bằng ví Testnet, xem [backend-status.md](backend-status.md). Token khác ghi vào ví demo.

## Chạy chiến lược trên bảng AI

Trên sơ đồ ở `/` chỉ có một nút: **Ký thật trên Testnet**, hoặc **Chạy trong ví demo** khi có token không có trên Testnet. **Chạy thử** và **Từng bước** nằm trong **Chi tiết**. Chiến lược chỉ có XLM và USDC được ký bằng ví Testnet qua `testnetRuns`. Chiến lược khác chạy trên một ví demo riêng, trong bộ nhớ của tab, và lấy báo giá Stellar thật cho mỗi lần đổi.

| Phần | File |
| --- | --- |
| Quy tắc từng bước, số dư và biên nhận (không mạng, không React) | [execute.ts](../src/lib/sim/execute.ts) |
| Chạy, tạm dừng, chạy tiếp, giữ kết quả | [useRun.ts](../src/components/canvas/useRun.ts) |
| Thanh nút và bảng biên nhận | [RunPanel.tsx](../src/components/canvas/RunPanel.tsx) |

Phần dựng và gửi giao dịch nằm ở [runs.ts](../src/lib/settlement/runs.ts). Bước sau luôn tính theo `out` của bước trước. Bước DCA chỉ đặt lệnh đầu tiên.

Trước chữ ký đầu, `testnetRuns.fund` ở [fund.ts](../src/lib/settlement/fund.ts) kiểm tra vốn đã có trong ví chưa. Ví thử dùng một lần chỉ có XLM từ Friendbot, nên tự đổi phần USDC còn thiếu bằng một giao dịch và hiện link. Nó mua tối đa một nửa số USDC đang bán gần giá tốt nhất. Nếu vốn lớn hơn, hàm trả số lớn nhất ký được và màn hình có nút giảm vốn. Ví thật không bao giờ bị tự đổi, chỉ được báo số tối đa.

## Các trang giao dịch: đã xong gì, còn nối gì

Mọi trang dưới đây chạy bằng dữ liệu Mainnet công khai và ví demo. Không trang nào gửi giao dịch.

| Trang | File | Dữ liệu |
| --- | --- | --- |
| Khung, menu, chat dùng chung | [Shell.tsx](../src/components/Shell.tsx), [Chat.tsx](../src/components/canvas/Chat.tsx), [Workspace.tsx](../src/components/Workspace.tsx) | địa chỉ trang quyết định màn hình |
| `/market` | [Market.tsx](../src/components/trade/Market.tsx) | `board` |
| `/trade/<token>` | `TradePage.tsx`, [Ticket.tsx](../src/components/trade/Ticket.tsx), [Review.tsx](../src/components/trade/Review.tsx) | `candles`, `book`, `trades`, `quote`, `facts` |
| `/earn` | `EarnPage.tsx` | `earn`, `series` |
| `/portfolio` | [PortfolioPage.tsx](../src/components/trade/PortfolioPage.tsx) | ví demo, `board`, `/api/wallet` |

`POST /api/trade` nhận một trong các `kind` ở trên. Hình dạng câu hỏi và câu trả lời nằm trong [types.ts](../src/lib/trade/types.ts), phần đọc nguồn trong [server.ts](../src/lib/trade/server.ts). Đổi nguồn dữ liệu thì giữ nguyên hai schema đó, giao diện không phải sửa gì.

### Việc cần làm, theo thứ tự

1. **Nguồn dữ liệu riêng.** Máy chủ Horizon công khai chỉ cho khoảng 100 lượt đọc lịch sử giá trong 5 phút, tính theo địa chỉ IP. Bảng giá cần 37 lượt cho lần đọc đầu. Một người dùng thì đủ. Nhiều người xem nhiều token cùng lúc sẽ hết lượt: giá vẫn chạy, còn nến và mức đổi hiện "—". Đặt `DANEON_HORIZON_URL` trỏ tới nhà cung cấp riêng, hoặc lưu lịch sử vào cơ sở dữ liệu. Bộ nhớ đệm hiện nằm trong một tiến trình và mất khi khởi động lại.
2. **Ký lệnh đổi.** Dựng `pathPaymentStrictSend` với `destMin` lấy từ `minimums`, mở trustline nếu thiếu, và tuân theo "Quy tắc an toàn bắt buộc" bên dưới. Phải lấy báo giá mới nếu báo giá cũ hơn 90 giây.
3. **Lệnh chờ. Đã xong cho XLM/USDC.** Cách làm: một object theo `OfferService` trong [orders.ts](../src/lib/trade/orders.ts) thay cho `demoOffers`: `place` là `manageSellOffer` hoặc `manageBuyOffer`, `cancel` là cùng lệnh với số lượng 0, `list` trả bản chụp từ `/accounts/{id}/offers`. `list` phải trả cùng một mảng khi chưa có gì đổi, vì React so sánh theo tham chiếu.
4. **Lệnh dừng (cắt lỗ, chốt lời).** Stellar không có sẵn. AI hiện chỉ tính trước lãi, lỗ và nói rõ là chưa đặt được. Muốn làm thật cần một dịch vụ canh giá.
5. **Gửi Blend.** Một lần gọi `submit` của pool Blend cho XLM hoặc USDC. EURC chưa có trong bộ dựng kế hoạch nên nút đang khóa.

### Quy ước dữ liệu

- `price` là điểm giữa của giá mua và giá bán cho lệnh 20 USDC. Chênh trên 8% thì dùng giao dịch cuối.
- `day`, `week`, `volume` là `null` khi chưa đọc được. Đừng trả 0, vì 0 nghĩa là không có giao dịch.
- `book`: lượng luôn tính bằng token đang xem. Horizon trả bên mua bằng tài sản kia, `levels()` đã đổi.
- `earn`: lãi suất đã tính bằng %/năm, chưa gồm thưởng BLND.
- Thêm token: thêm một dòng vào [tokens.ts](../src/lib/trade/tokens.ts). AI, bảng giá và ô chọn tự nhận. Phải kiểm tra issuer với trang chính thức. VELO và BLND không khai báo tên miền trên tài khoản phát hành, nên cần tự đối chiếu thêm trước khi cho giao dịch tiền thật.

## Đã có sẵn, không cần làm lại

| Phần | File |
| --- | --- |
| Gom các bước thành từng chữ ký, tính số dư trước/sau | [groups.ts](../src/lib/settlement/groups.ts) |
| Interface, mã lỗi, quy tắc khi mất kết quả | [testnet.ts](../src/lib/settlement/testnet.ts) |
| Trình tự kết nối → chuẩn bị → ký → kiểm tra | [useTestnet.ts](../src/components/strategy/useTestnet.ts) |
| Màn kiểm tra, ký, biên nhận, nhập địa chỉ | [Checkout.tsx](../src/components/strategy/Checkout.tsx) |
| Bảng AI `/`: chat DeepSeek dựng giao diện | [Canvas.tsx](../src/components/canvas/Canvas.tsx), [blocks.ts](../src/lib/canvas/blocks.ts), [compose.ts](../src/lib/canvas/compose.ts) |
| Màn ký `/sign`: mặt trời, dòng tiền, giữ để ký | `Stage.tsx`, `scene.ts` |
| Phòng mô phỏng `/sim`: khoản vay USDC thế chấp XLM | `Room.tsx`, [Sky.tsx](../src/components/sim/Sky.tsx), [loan.ts](../src/lib/sim/loan.ts), [sentence.ts](../src/lib/sim/sentence.ts) |
| Kết nối và ký bằng Varial, ví tạm | [sign.ts](../src/lib/stellar/sign.ts) |
| Mẫu gửi, tra cứu, lưu hash trước khi gửi | [receipt.ts](../src/lib/stellar/receipt.ts), [pending.ts](../src/lib/stellar/pending.ts) |
| Tạo tài khoản thử bằng Friendbot | `setup.ts` |

`buildPayments`, `verifyReceipt` và `pending.ts` hiện chỉ dành cho đúng hai người nhận DUSD ở `/testnet`. Hãy tham khảo cách làm và viết bản tổng quát trong `src/lib/settlement/`. Không sửa chúng, để trang đó và test cũ vẫn chạy.

Màn ký `/sign` tự sáng lên theo kết quả Testnet: `Checkout` gửi `NetworkProgress` (bước đã ghi, bước đang chạy, hash) cho `Stage`. Backend không cần gọi gì thêm. Ở `/sign`, người dùng chọn Testnet trong **Kiểm tra từng bước**, còn nút **Giữ để ký** ở đó dùng ví demo.

## Các hàm cần viết

| Hàm | Khi nào giao diện gọi | Phải làm |
| --- | --- | --- |
| `connect` | Bấm "Kết nối ví" | Kết nối ví, xác nhận đang ở Testnet. Trả `pending` nếu còn hash cũ chưa rõ kết quả. |
| `createRecipients` (tùy chọn) | Bấm "Tạo ví nhận thử" | Tạo ví nhận có XLM và trustline USDC. Nếu không viết, nút tự ẩn. |
| `prepare` | Sau khi kết nối và trước mỗi chữ ký | Đọc số dư, trustline, giá. Dựng và **đóng băng** đúng giao dịch sẽ ký. Trả phí tối đa và số nhận tối thiểu. |
| `submit` | Bấm "Ký và gửi" | Báo `signing` → ký → **lưu hash** → báo `submitting` kèm hash → gửi → báo `confirming` → trả biên nhận. |
| `check` | Bấm "Kiểm tra trạng thái" | Tra hash. `undefined` nếu vẫn chờ. Ném `failed` hoặc `expired` nếu chắc chắn không thành công. Xóa hash đã lưu khi có kết quả cuối. |

Lỗi luôn ném bằng `SettlementError` với mã: `rejected`, `expired`, `changed`, `funds`, `trustline`, `network`, `failed`, `unavailable`. Giao diện đã có câu tiếng Việt và tiếng Anh cho từng mã.

## Ánh xạ bước → Stellar

| Bước | Lệnh |
| --- | --- |
| `pay` | `Operation.payment` tới `recipients[stepId]` |
| `swap` | `Operation.pathPaymentStrictSend`, đích là chính ví nguồn |
| `pool` | `Operation.liquidityPoolDeposit`, cần trustline cho pool share. Có thể làm sau, tạm ném `unavailable`. |
| `lend`, `borrow` | Một lần gọi `submit` của pool Blend, gộp nhiều request |
| `reserve` | Không có lệnh |
| `dca` | Không hỗ trợ trên Testnet, giao diện đã tự chặn |

- Nhóm `payments`: mọi lệnh nằm trong một giao dịch, theo đúng thứ tự `group.steps`.
- Nhóm `blend`: giao dịch gọi hợp đồng chỉ được chứa một lệnh, nên luôn là chữ ký riêng.
- Nhóm sau chỉ được chuẩn bị khi nhóm trước đã xác nhận. Biên nhận trước nằm trong `completed`.
- Nếu một bước tiêu tiền vừa đổi (đổi sang XLM rồi chuyển 30% số XLM sang ví khác), số tiền đó phải tính từ **mức nhận tối thiểu**, nếu không cả giao dịch có thể thất bại.

## Quy tắc an toàn bắt buộc

1. **Không bao giờ gửi lần hai khi chưa rõ kết quả lần một.** Hết thời gian chờ không có nghĩa là thất bại.
2. Lưu hash **trước** khi gửi. Nếu không lưu được thì không gửi.
3. Chỉ ném `expired` khi sổ cái mới nhất đã qua thời hạn **và** tra hash không thấy.
4. Kiểm tra lại giao dịch ví trả về phải giống hệt giao dịch đã duyệt.
5. Số tiền dùng `bigint` 7 số thập phân qua `units()` và `decimal()`, không dùng `number`.
6. Địa chỉ phải qua `StrKey.isValidEd25519PublicKey`. Giao diện chỉ kiểm tra hình dạng.
7. AI không được tạo địa chỉ, giá, phí hay giao dịch. Không gửi địa chỉ cho mô hình AI.

## Dễ vấp

- `ISSUER`, `SAC` và `POOL` trong [market/types.ts](../src/lib/market/types.ts) là của **Mainnet**. Testnet cần địa chỉ riêng, hãy tra tài liệu chính thức của Circle và Blend.
- Giá trên sơ đồ lấy từ Mainnet hoặc do người dùng nhập. Testnet có giá khác và có thể thiếu thanh khoản. Để demo ổn định, nên phát hành USDC thử và tự đặt lệnh mua bán USDC/XLM.
- CSP trong [next.config.ts](../next.config.ts) chỉ cho trình duyệt gọi Soroban RPC Testnet và Friendbot. Muốn dùng Horizon để tìm đường đổi tiền thì thêm địa chỉ đó hoặc gọi qua server.
- `DANEON_TESTNET_WRITES=off` phải tắt được cả luồng mới. `npm run demo` mặc định bật ký Testnet.

## Thứ tự nên làm

1. `swap` một bước bằng Varial, có hash thật. Đến đây đã demo được trên trang Giao dịch.
2. Nhiều bước trong một giao dịch cho màn ký `/sign`. Đây là điểm nhấn của bài thi.
3. Blend. Có thể bỏ qua nếu thiếu thời gian.
4. `pay` và `createRecipients`, cho kế hoạch chuyển sang ví khác.

Với bước 1, `prepare` ném `unavailable` nếu nhóm có lệnh chưa hỗ trợ.

## Nghiệm thu

- `npm run verify` và `npm run test:e2e` đều đạt. `checkout.spec.ts` đang kiểm tra Testnet bị khóa, hãy sửa dòng đó khi bật.
- Từ chối ký: không có gì được gửi, ký lại được.
- Ngắt mạng ngay sau khi gửi: hiện "Đừng ký lại", không còn nút ký.
- Đóng cửa sổ hoặc tải lại trang lúc đang chờ: mở lại phải thấy hash cũ và chưa ký được.
- Một người nhận thiếu trustline: không ai nhận được tiền.
- Biên nhận mở đúng giao dịch trên explorer.

## Phòng mô phỏng

`/sim` chỉ đọc và tính, không ký. Phòng gọi `POST /api/market` với `{kind:"live",blend:true,quotes:[{id:1,from:"XLM",amount:"1000"}]}`. Phản hồi đã có thêm `collateral` (`c_factor`) và `liability` (`l_factor`) cho từng tài sản, đọc từ `ResConfig` của Blend.

- Hệ số an toàn = giá trị XLM × `c_factor` × `l_factor` ÷ nợ USDC. Dưới 1 là bị thanh lý.
- Giá XLM hiện lấy từ sàn Stellar. Blend dùng oracle ghi trong `Config.oracle`. Nên đọc thêm giá oracle và hiển thị độ lệch.
- Chưa kiểm tra lượng USDC còn vay được, `max_util`, `supply_cap` và mức thế chấp tối thiểu. Cần kiểm tra trước khi cho ký khoản vay thật.

## Dự tính từng bước

[forecast.ts](../src/lib/forecast/forecast.ts) tính cho cả trang chính và **Phân tích**: tiền ra, tiền vào, nợ, tiền lãi, phí mạng và ví còn lại sau mỗi bước, rồi lãi lỗ chung khi giá đổi. Phần này chạy trên trình duyệt, chỉ dùng phản hồi `live` và `fees` sẵn có.

- Kế hoạch không ghi số ngày thì tạm tính lãi cho 30 ngày và ghi rõ trên màn hình.
- Phí vay trên Blend chưa có dữ liệu nên hiện "chưa đo". Backend có thể thêm `borrow` vào phản hồi `fees`, giống `supply` và `withdraw`.
- Lãi lỗ chưa trừ chênh lệch khi bán XLM về USDC. Đã có báo giá hai chiều ở `kind:"exit"` (xem dưới), có thể dùng để trừ phần này.

## Chi phí thoát lệnh (`/exit`)

`/exit` gọi `POST /api/market` với `{kind:"exit",asset:"AQUA",sizes:["100","500","1000"]}`, tối đa 6 cỡ lệnh. Phần này đã chạy thật: [horizon.ts](../src/lib/market/server/horizon.ts) hỏi Horizon giá mua, rồi hỏi giá bán đúng số token vừa nhận. Chân nào không có đường đi thì trả `null`.

- Màn hình: `Exit.tsx`. Phép tính: `exit.ts`. Đọc câu: `sentence.ts`.
- Token nằm trong `EXIT_ISSUERS` ở [types.ts](../src/lib/market/types.ts). Trước khi thêm, đối chiếu `home_domain` của tài khoản phát hành với `stellar.toml` của tên miền đó. VELO và BLND chưa có `home_domain` nên chưa thêm.
- Horizon chỉ thấy sổ lệnh và pool gốc của Stellar. Việc đáng làm tiếp: thêm báo giá từ Aquarius và Soroswap trên Soroban, rồi lấy đường tốt hơn.
- Mỗi lần hỏi tốn tối đa 12 yêu cầu Horizon. Có bộ nhớ đệm 20 giây và giới hạn 20 lượt mỗi phút cho cả máy chủ.

## Bảng AI

`POST /api/canvas` nhận câu hỏi, vài lượt trò chuyện gần nhất và các khối đang có. DeepSeek trả từng dòng JSON; [compose.ts](../src/lib/canvas/compose.ts) kiểm tra từng khối rồi mới gửi về trình duyệt. Khối sai được sửa một lần, vẫn sai thì bỏ.

- Có 12 loại khối: `strategy`, `market`, `token`, `swap`, `loan`, `exit`, `compare`, `price`, `rates`, `plan`, `tool`, `wallet`. Thêm loại mới: khai báo ở [blocks.ts](../src/lib/canvas/blocks.ts), mô tả cho AI trong `compose.ts`, vẽ ở [blocks.tsx](../src/components/canvas/blocks.tsx).
- `strategy` là khối chính: sơ đồ nhiều bước (`supply`, `borrow`, `buy`, `pool`, `keep`) và mọi bảng quanh nó. Toàn bộ phép tính ở [desk.ts](../src/lib/sim/desk.ts), vẽ ở [Strategy.tsx](../src/components/canvas/Strategy.tsx). `checkView` bắt AI sửa khi các bước chạy ngược hướng giá đã nói. Đây là mô phỏng: chỉ bước đổi sang XLM có nút đặt lệnh. Việc backend: ký `borrow` và `pool` trên Testnet, rồi gộp các bước.
- `tool` là công cụ AI tự nghĩ ra. Công thức đi qua [expr.ts](../src/lib/canvas/expr.ts), chỉ có số học, không chạy mã. Không thay bằng `eval`.
- AI không được cung cấp giá hay lãi suất. Trình duyệt điền số thật qua các tên trong `liveNames`.
- Giới hạn 20 câu mỗi phút cho cả máy chủ. Trước khi mở công khai cần giới hạn theo từng người dùng, vì mỗi câu tốn tiền DeepSeek.
- Việc nên làm tiếp: lưu bảng để chia sẻ bằng đường dẫn.

## Khối ví (chỉ đọc)

`POST /api/wallet` nhận `{address}` và trả danh mục đã kiểm tra. Đọc ở [server.ts](../src/lib/wallet/server.ts), tính rủi ro ở [wallet.ts](../src/lib/wallet/wallet.ts), vẽ ở [Wallet.tsx](../src/components/canvas/Wallet.tsx).

- Địa chỉ không đi tới DeepSeek. Trình duyệt đổi thành `w1`, `w2`; `/api/canvas` từ chối nếu thấy địa chỉ. Giữ nguyên quy tắc này.
- Giá trị là số USDC nhận được nếu bán hết từng tài sản ngay lúc đọc, theo đường đi tốt nhất của Horizon.
- Mới đọc: tài khoản thường (G…), 24 tài sản, 6 bể thanh khoản cổ điển và pool Blend Fixed v2.1. Chưa đọc: Blend pool khác, Aquarius, Soroswap, hợp đồng (C…).
- Một ví tốn tới khoảng 60 lượt gọi Horizon công cộng, vốn giới hạn theo IP. Trước khi mở cho nhiều người, cần Horizon riêng và giới hạn theo từng người (hiện là 12 ví mỗi phút cho cả máy chủ).
