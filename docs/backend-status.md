# DaNeon Stellar · Backend Testnet

Kiểm tra ngày 27/12/2026 trên nhánh `codex-backend`. Đã chạy giao dịch thật trên **Stellar Testnet** bằng khóa tạm từ Friendbot qua cùng bộ dựng, ký, gửi và đối soát của ứng dụng. Đường Varial dùng `connectVarial()` trong trình duyệt. Test tự động thay extension bằng mock. Chưa thao tác với Varial thật hay chạy Playwright.

## Bật và dùng thử

Cần HTTPS hoặc localhost có Web Locks, localStorage hoạt động và ví Varial ở Testnet có XLM. Sau khi build, có thể dùng issuer demo đã tạo trong lần kiểm tra này.

```sh
DANEON_TESTNET_WRITES=on \
DANEON_TESTNET_USDC_ISSUER=GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56 \
npx next start --hostname 127.0.0.1 --port 3510
```

- Đặt `DANEON_TESTNET_WRITES=off` để tắt. Nếu bỏ biến, ứng dụng giữ quy ước hiện có là bật. `DANEON_SETTLEMENT=rehearsal` chọn diễn tập và chặn đường ghi thật. Khởi động lại tiến trình khi đổi cấu hình. Kiểm tra cả giá trị mà script khởi động truyền vào.
- `GET /api/testnet` chỉ đọc cấu hình công khai, không cache. Trình duyệt kiểm tra lại quyền ghi và issuer trước và sau khi ví ký. Không có API máy chủ nhận khóa hoặc gửi XDR. CSP thêm đúng Horizon Testnet.
- Một phiên dùng **một issuer USDC**. Bỏ biến issuer thì dùng USDC của Blend. Muốn dùng Circle Testnet thì đặt địa chỉ của Circle. Để mua XLM bằng 100 USDC, ví phải có ít nhất 100 USDC đúng issuer. Có thể đổi XLM lấy USDC trước, trustline mới được mở cùng giao dịch. Ví phát hành và ví tạo thanh khoản không dùng làm ví giao dịch.
- Giá và đường đi trên giao diện hiện lấy từ Mainnet. Nếu Testnet không đạt mức đã thấy, backend trả `changed`. Không hạ mức bảo vệ để demo. Số liệu demo trong bảng dưới đây là kết quả từng giao dịch, không phải giá hiện tại.

## Bằng chứng trên mạng

Mỗi liên kết mở giao dịch Testnet. Thời gian lưu lịch sử RPC có giới hạn và Testnet có thể reset.

| Ledger | Kết quả | Hash |
|---|---|---|
| 6463623 | Mở trustline Circle, đổi 1 XLM → 1,6609364 USDC với destMin 0,1 | [4659d612ee597fe587681ff3b582c2679cfa261f0ff7265e570698bce38190a4](https://stellar.expert/explorer/testnet/tx/4659d612ee597fe587681ff3b582c2679cfa261f0ff7265e570698bce38190a4) |
| 6463645 | Đổi 1 XLM → 1,6609338 USDC Circle cho lần thử nhiều bước | [036342aa8b8326d90fd099c2eaadfa74a8574667360e15a04e6f18cc6bf4d13b](https://stellar.expert/explorer/testnet/tx/036342aa8b8326d90fd099c2eaadfa74a8574667360e15a04e6f18cc6bf4d13b) |
| 6463648 | Đổi USDC → 14,6181363 XLM và trả 4,3635136 XLM cho ví do createRecipients tạo. Khoản trả bằng 30% của destMin 14,5450456, làm tròn xuống | [33da6d008c68d1d4ffbc0c2987c63a04ac2f04a5ce31aac80008ce23c3bbd0ab](https://stellar.expert/explorer/testnet/tx/33da6d008c68d1d4ffbc0c2987c63a04ac2f04a5ce31aac80008ce23c3bbd0ab) |
| 6463663 | Một submit Blend, thế chấp 100 XLM và vay 1 XLM. Kết quả có collateral và liabilities | [b598a8863a3b6ed0b88f8b8d9b0014a077c8f3ab4bc8c59811069fdcf89f51f2](https://stellar.expert/explorer/testnet/tx/b598a8863a3b6ed0b88f8b8d9b0014a077c8f3ab4bc8c59811069fdcf89f51f2) |
| 6463689 | Seed mở trustline | [232e6514e8b4f45e7e55e63c2ca74bd6c1cc9ca304d9fd8bb20fee033b7db65a](https://stellar.expert/explorer/testnet/tx/232e6514e8b4f45e7e55e63c2ca74bd6c1cc9ca304d9fd8bb20fee033b7db65a) |
| 6463690 | Phát hành 20.000 USDC thử | [cf76fcc23493d952bc13fa081d954933a763c794f18a9c67f4dd839edabcf157](https://stellar.expert/explorer/testnet/tx/cf76fcc23493d952bc13fa081d954933a763c794f18a9c67f4dd839edabcf157) |
| 6463691 | Đặt hai phía XLM/USDC | [97bbb46cdfc2a9a39f96265cdd733a1daf66397aeb524a01d2622dc57fb95299](https://stellar.expert/explorer/testnet/tx/97bbb46cdfc2a9a39f96265cdd733a1daf66397aeb524a01d2622dc57fb95299) |
| 6463695 | Mở trustline, đổi 1.000 XLM → 159,84 USDC thử | [40f0a3b78d2e62cbcf3bbb0524f7f8f4f0f9994c2b746e498fcd37921ac4acf1](https://stellar.expert/explorer/testnet/tx/40f0a3b78d2e62cbcf3bbb0524f7f8f4f0f9994c2b746e498fcd37921ac4acf1) |
| 6463696 | **Đổi 100 USDC thử → 624,3756243 XLM**, destMin 621,2537461 XLM | [af9b5b23c52746fd54e1f8ab12f17b0803a7d3c37e9ba77f308b5b2c7cce0c69](https://stellar.expert/explorer/testnet/tx/af9b5b23c52746fd54e1f8ab12f17b0803a7d3c37e9ba77f308b5b2c7cce0c69) |
| 6463698 | Đổi nửa vốn, mở trustline pool, nạp và nhận 3,9879919 pool share | [396a07cf67a432fbd59376909c1502592af44a7c0f967cfb918b68f85321c26e](https://stellar.expert/explorer/testnet/tx/396a07cf67a432fbd59376909c1502592af44a7c0f967cfb918b68f85321c26e) |
| 6463699 | Đặt lệnh bán 1 XLM giá 3 USDC thử | [773f12cad6e7f12beff0f14a892045d97e41c1afbd02c93580e3bbc570154c2a](https://stellar.expert/explorer/testnet/tx/773f12cad6e7f12beff0f14a892045d97e41c1afbd02c93580e3bbc570154c2a) |
| 6463700 | Hủy lệnh 1471598 với lượng 0, đọc lại danh sách rỗng | [a603742941217bc2e1f44b84cd7a77d7a3daea2ecfec577d302d0584aef146e3](https://stellar.expert/explorer/testnet/tx/a603742941217bc2e1f44b84cd7a77d7a3daea2ecfec577d302d0584aef146e3) |
| 6463710 | Kế hoạch 5 bước, nhóm 1. Hai swap liên tiếp, swap thứ hai chi đúng 15,90408 USDC tối thiểu | [cc180ec47be78b3ca0c6579e86acd4c7a66169a2acf4342b1ffcfa0ee1f569c9](https://stellar.expert/explorer/testnet/tx/cc180ec47be78b3ca0c6579e86acd4c7a66169a2acf4342b1ffcfa0ee1f569c9) |
| 6463711 | Nhóm 2. Thế chấp đúng 98,8046928 XLM tối thiểu rồi vay 0,9880469 XLM | [83ca1097b828fd2354e3c8e590152a3593aab2c23e94ecbd6cb2f725e39f1a1b](https://stellar.expert/explorer/testnet/tx/83ca1097b828fd2354e3c8e590152a3593aab2c23e94ecbd6cb2f725e39f1a1b) |
| 6463712 | Nhóm 3. Trả 30% tiền vay, tức 0,296414 XLM | [2622dcc3df79288109b8302ea7d7884c3306f9f2805a238a82be33ff48ad0f8e](https://stellar.expert/explorer/testnet/tx/2622dcc3df79288109b8302ea7d7884c3306f9f2805a238a82be33ff48ad0f8e) |

## Địa chỉ và nguồn

[Blend Deployments](https://docs.blend.capital/mainnet-deployments#testnet-deployments) trỏ đến [danh sách Testnet chính thức](https://github.com/blend-capital/blend-utils/blob/main/testnet.contracts.json). Tại ledger 6463645, RPC trả về instance TestnetV2 có đúng WASM hash, ResList chứa XLM và USDC, cả hai SAC đều có metadata 7 chữ số thập phân. Trước mỗi lần chuẩn bị Blend, backend kiểm tra lại WASM, ResList và SAC của tài sản từ passphrase Testnet.

| Vai trò | Địa chỉ hoặc giá trị kiểm tra |
|---|---|
| Pool TestnetV2 | `CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF` |
| WASM của pool | `a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e` |
| SAC XLM | `CDLZFC3SYJYDZT7K67VZ75HPJVIEUVNIXF47ZG2FB2RMQQVU2HHGCYSC` |
| SAC USDC của Blend | `CAQCFVLOBK5GIULPNZRGATJJMIZL5BSP7X5YJVMGCPTUEPFM4AVSRCJU` |
| Issuer USDC từ metadata SAC Blend | `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56` |
| [Issuer Circle Testnet](https://developers.circle.com/stablecoins/usdc-contract-addresses#testnet) | `GBBD47IF6LWK7P7MDEVSCWR7DPUWV3NY3DTQEVFL4NAT4AQH3ZLLFLA5` |
| Issuer demo riêng do seed tạo | `GDMHFEM34JGMXUONS4AUJNIW3N5SNSGZ3QE5AT532D75SXYY7H7WBD6F` |

USDC cùng tên nhưng khác issuer là các tài sản khác nhau. Muốn gửi USDC vào Blend phải cấu hình đúng issuer Blend và có token đó. Đã kiểm tra SAC và logic chặn sai issuer. Giao dịch Blend USDC thật nằm ở phần cuối. Lệnh Supply riêng 1 XLM đã qua simulation trên RPC, chưa gửi. [Hướng dẫn Blend](https://docs.blend.capital/tech-docs/integrations/integrate-pool) và [mã RequestType](https://github.com/blend-capital/blend-contracts-v2/blob/main/pool/src/pool/actions.rs) mô tả `submit`. Gửi riêng dùng Supply (0), có vay dùng SupplyCollateral (2) và Borrow (4). Cả ba địa chỉ from, spender, to đều là ví nguồn. Kiểm tra simulation và cây ủy quyền, chỉ cho phép transfer đúng token, đích và lượng. Phí tối đa gồm phí tài nguyên, chặn trên 1 XLM. Hợp đồng có thể từ chối nếu thanh khoản, hệ số thế chấp hoặc giới hạn thay đổi.

## Cách tái hiện

Chạy từ gốc worktree. Các lệnh dưới đây ghi lên Testnet trừ khi đặt `DANEON_TESTNET_WRITES=off`. Dùng issuer do seed in ra khi chạy trên máy khác.

```sh
node --import tsx scripts/testnet-proof.ts --confirm-testnet
node --import tsx scripts/testnet-proof.ts --confirm-testnet --blend
node scripts/testnet-seed.mjs --confirm-testnet
export DANEON_TESTNET_USDC_ISSUER=GDMHFEM34JGMXUONS4AUJNIW3N5SNSGZ3QE5AT532D75SXYY7H7WBD6F
node --import tsx scripts/testnet-proof.ts --confirm-testnet --seeded
node --import tsx scripts/testnet-proof.ts --confirm-testnet --groups
```

- Seed dùng Friendbot cho issuer và maker riêng. Khóa chỉ ở `.artifacts/testnet-seed/keys.json` (0600, gitignored). Không chia sẻ thư mục này. Giá lấy từ Mainnet lúc chạy, mỗi phía lệch 0,1%. Có thể đặt `DANEON_SEED_PRICE` từ 0,05 đến 2 trước lần đầu. Đây là tham số thử nghiệm. Hai lệnh có lượng hữu hạn. Chạy lại bỏ qua bước đã xác nhận và kiểm tra đường đổi hai chiều, không tự bổ sung thanh khoản.
- Với seed còn hash, lần chạy sau chỉ tra hash của bước đó trước khi đi tiếp. Nếu Friendbot hoặc bước seed đã thất bại, cần kiểm tra lịch sử và trạng thái lưu trước khi tạo bộ demo mới. Script proof dùng khóa tạm trong bộ nhớ. Nếu có `.artifacts/proof-pending.json`, lần chạy sau chỉ kiểm tra hash cũ rồi dừng.
- `createRecipients` tạo ví tạm, nạp XLM và mở trustline từng ví, không giữ khóa. Chỉ dùng cho người nhận thử. Quá trình cấp ví tách khỏi lệnh chi trả và có thể thành công một phần nếu Friendbot chậm.

## Quy tắc vận hành và giới hạn

- Tất cả XDR được dựng và kiểm chữ ký trên Testnet. Kiểm checksum G, tài khoản, số dư tiêu được sau reserve và liabilities, hạn mức trustline, sequence và ví. Chỉ hỗ trợ một chữ ký master. Số tiền là bigint qua units/decimal. Không gửi địa chỉ vào AI.
- [Strict send](https://developers.stellar.org/docs/build/guides/transactions/path-payments) lấy đường mới từ Horizon Testnet khi prepare. Dùng nguyên minimums đã duyệt. Nếu Checkout không truyền, lấy 99,5% báo giá, làm tròn xuống và trả lại để hiển thị. Hạn 90 giây kể từ ledger đọc số dư. Các bước con chia từ mức tối thiểu, phần vượt còn trong ví. Nhiều lệnh có thể tranh cùng thanh khoản, khi đó nhóm thất bại nguyên tử.
- [Nạp pool](https://developers.stellar.org/docs/learn/fundamentals/liquidity-on-stellar-sdex-liquidity-pools) đổi một nửa đầu vào, giữ số dư lẻ ở phía gốc, giới hạn phía còn lại bằng destMin. Mở pool share nếu thiếu, tính hai base reserve. Chặn nếu tỷ lệ pool lệch hơn 1% so với tỷ lệ hai lượng tối đa. Phần chưa nạp ở lại ví.
- Mỗi nhóm có một chữ ký. Chỉ chuẩn bị nhóm kế tiếp từ biên nhận đã xác nhận trong cùng phiên, cùng ví, issuer, kế hoạch và người nhận. Nhóm đã ghi không rollback nếu nhóm sau thất bại. Reload chỉ khôi phục hash đang chờ, không tự tiếp tục cả kế hoạch.
- So khớp hash XDR đã duyệt, xác minh chữ ký và kiểm tra abort trước khi gửi. Web Locks và journal dùng chung cho settlement, mở ví nhận và offer trên cùng origin. Journal `daneon.stellar.settlement.testnet.v1` lưu hash và XDR chưa ký trước khi gửi, không chứa secret hoặc chữ ký. Không lưu được thì dừng. Mất kết quả chỉ tra hash. Chỉ kết luận hết hạn khi NOT_FOUND và lịch sử RPC bao trùm từ đầu cửa sổ đến sau hạn. Nếu lịch sử bị cắt, giữ trạng thái chưa rõ. Không xóa dữ liệu trình duyệt hoặc chuyển máy để thử lại. Khóa cục bộ không đồng bộ giữa các thiết bị.
- Chỉ hỗ trợ XLM và USDC đã cấu hình. DCA, token khác, ví đa chữ ký, vay chéo tài sản và lệnh dừng chưa hỗ trợ. Schema hiện tại cho khoản vay cùng token với tiền gửi. Không thay đổi trang /testnet, demo hoặc luồng DUSD cũ.

## Frontend cần nối

1. Giữ `Prepared` nguyên đối tượng khi gọi submit. Hai trường tùy chọn mới là `Prepared.inputs` (stepId, asset, amount và via nếu có đổi) và `Prepared.usdcIssuer`. Dùng chúng trong Checkout và Review để hiện số từng bước, đường đi và issuer đúng Testnet. Với pool, amount là tổng ngân sách. Nên hiển thị thêm mức khóa reserve tách khỏi phí.
2. Ticket vẫn dùng quote Mainnet, Review vẫn hiện đường đi và APR từ draft. Chuyển nguồn báo giá và APR sang Testnet nếu muốn số dự kiến khớp ngay từ đầu. Không dùng issuer demo để gắn nhãn Circle hay cho Blend.
3. `src/lib/trade/orders.ts` xuất riêng `testnetOffers`. Giữ `demoOffers` mặc định. Khi ví thật ở Testnet và cho phép ghi, thay nguồn ở Ticket, Review và danh sách lệnh. Dùng `await place(order, signal, onStage)` và `await cancel(id, signal, onStage)`, hiển thị hash và xử lý unknown qua connect/check như swap. Cả hai trả Promise biên nhận. Theo dõi `subscribe`, `list` giữ nguyên tham chiếu khi dữ liệu như cũ. Có `refresh()` và `error()`. Danh sách cập nhật sau ghi và mỗi 15 giây khi có người theo dõi, Horizon có thể trễ. Cặp hỗ trợ là XLM/USDC, buy chi USDC và sell chi XLM. Lệnh có thể khớp ngay.
4. Khi tạo ví nhận bị mất kết quả, cho phép kết nối để tra hash trước khi buộc nhập đủ địa chỉ. Cập nhật kỳ vọng Testnet bị khóa trong e2e theo cấu hình khi frontend tiếp quản. Không sửa component, CSS, page hoặc e2e ở worktree này.

## Kiểm chứng cuối

- `npx tsc --noEmit` và `npx eslint src tests scripts` đều trả exit 0, không có chẩn đoán.
- `npx vitest run` đạt 464/464 test trong 29 file, gồm 18 test settlement mới.
- `npx next build` trả exit 0, sinh đủ 11/11 trang tĩnh. Route `/api/testnet` là dynamic.
- Đã tra lại 15 hash ở bảng trên bằng RPC Testnet và đối soát với hàm `reconcile`. Cả 15 đều SUCCESS và khớp ledger. Đã kiểm tra các operation chính qua Horizon và đọc lại request cùng kết quả của Blend qua RPC.
- Đã gọi handler cấu hình ở ba chế độ on, off và rehearsal. Chỉ on trả enabled=true. Chưa kiểm chứng giao diện với extension thật. Không chạy Playwright theo phạm vi bàn giao.

## Đã nối vào giao diện

Hộp ký lệnh lấy mức nhận tối thiểu và đường đi từ báo giá Testnet, không mang số Mainnet sang. [settle.spec.ts](../e2e/settle.spec.ts) bán 1.000 XLM rồi mua lại bằng 50 USDC qua khối đặt lệnh trên bảng, với khóa Friendbot trả lời thay extension: [eea563a7…](https://stellar.expert/explorer/testnet/tx/eea563a76709cb63886b7845fb111a2d757c34e8c542fe453361797339571432), [ed973b34…](https://stellar.expert/explorer/testnet/tx/ed973b3475d0323074d66b7e3c9feee17d3ecd40c182119e2e668d5f12908390). Chạy lại bằng `LIVE_STELLAR_TESTNET=1 npm run test:e2e -- e2e/settle.spec.ts`.

**Lệnh chờ.** Ticket, Review và danh sách lệnh dùng `testnetOffers` khi ví thật ở Testnet và cặp là XLM/USDC. `prepare` khóa giao dịch để xem lại, `send` ký đúng giao dịch đó. Token khác ghi vào ví demo. Giá trong ô là giá được ký, tối đa 7 chữ số thập phân.

**Chiến lược ở trang chủ.** [strategy.ts](../src/lib/settlement/strategy.ts) là interface, [runs.ts](../src/lib/settlement/runs.ts) dựng giao dịch từ các bước trên sơ đồ.

- Chỉ ký khi mọi token là XLM hoặc USDC, không thì chạy ví demo. **Chạy thử** không bao giờ ký.
- Các bước đổi, nạp pool liền nhau chung một chữ ký. Các bước Blend liền nhau chung một chữ ký riêng. Ví chưa nhận USDC thì ký thêm một lần để mở.
- Trong một giao dịch, bước sau tính theo mức tối thiểu của bước trước. Sang giao dịch kế tiếp thì tính theo số thực nhận.
- Khoản vay tính theo oracle của Blend, hiện 0,42 USDC mỗi XLM. Giá trên sàn thử khoảng 0,116, sát giá thật, nên số thật khác số mô phỏng trên bảng.
- Nạp pool theo đúng tỷ lệ của pool, phần dư ở lại ví.
- Ví phải có đủ toàn bộ vốn trước chữ ký đầu tiên. Bước đã ghi không hoàn tác nếu bước sau dừng.
- Mất kết quả thì khóa mọi nút ký, chỉ còn **Kiểm tra trạng thái**. Tải lại trang giữa chừng thì biên nhận và tiến độ vẫn còn ([runJournal.ts](../src/lib/settlement/runJournal.ts)), tra xong hash là chạy tiếp được.
- **Thoát token** ký bằng ví đã kết nối nếu ví ở Testnet, không thì bằng ví tạm của tab. Ví đã kết nối mở hai popup: nhận hai token thử, rồi ký lệnh. Friendbot nạp cho nơi phát hành, không lấy XLM của ví. Mỗi lần chép thị trường, ví giữ thêm hai token thử, khóa 1 XLM, và 0,5 XLM nữa nếu còn lệnh chờ.
- **Chạy thử** với ví thật đọc giá, thanh khoản và hạn mức Testnet, báo số chữ ký và bước nào sẽ dừng. Không ký.
- Chỉ khoản gửi được một bước vay dùng tới mới tính là thế chấp.

**Ví dùng thử.** [session.ts](../src/lib/settlement/session.ts) tạo khóa tạm, lấy XLM từ Friendbot và tự ký. Khóa chỉ nằm trong bộ nhớ của tab, tải lại trang là mất. Dành cho người chưa cài ví.

**Vị thế.** Trang Danh mục đọc nợ, tiền gửi và phần pool thẳng từ mạng ([exits.ts](../src/lib/settlement/exits.ts)). Trả nợ, rút hoặc rời pool theo 25%, 50% hay tất cả, mỗi lần một chữ ký. Chặn mức rút đưa health factor xuống dưới 1,05. Biên nhận lấy số thực chuyển từ metadata của giao dịch.

**Giao dịch Blend ngay sau một giao dịch khác.** Mô phỏng trong cùng ledger bỏ qua bước ghi `EmisData`, nên mạng từ chối khi thời gian trôi thêm (54381b78…). `simulateSubmit` nhận ra trường hợp này và mô phỏng lại ở ledger sau.

**USDC dùng cho cả Blend và đổi token.** Issuer `GATALTGT…5V56`. Tạo sàn và bù thanh khoản:

```sh
node scripts/testnet-seed.mjs --confirm-testnet --blend
node scripts/testnet-seed.mjs --confirm-testnet --blend --refill
```

Khóa của maker ở `.artifacts/testnet-blend/keys.json` (0600, gitignored). Sàn này nhỏ, khoảng 100 USDC ở mỗi mức giá, nên bán trên 500 XLM sẽ trượt giá mạnh. Blend Testnet cũng chỉ còn vài trăm USDC để vay. Chạy `--refill` trước buổi demo: vay thêm cho đủ 400 USDC, kéo pool về giá và đặt lại lệnh hai phía. Nếu khoản vay đã chạm health 1,5, script thế chấp thêm XLM thử rồi mới vay, và chừa lại 1.000 XLM. Phần tính ở [loan.ts](../scripts/loan.ts). Script tự đọc giá XLM trên Mainnet ([price.ts](../scripts/price.ts)). Đặt giá khác bằng `DANEON_SEED_PRICE`. Ví thử có thể tự nhận USDC này ở testnet.blend.capital.

Đường đổi lấy thị trường trực tiếp nếu có. Testnet có lệnh rác khiến đường vòng trả 65.962 XLM cho 50 USDC. Horizon chỉ liệt kê vài đường tốt nhất, nên đường trực tiếp có thể bị đẩy khỏi danh sách. Khi đó [direct.ts](../src/lib/settlement/direct.ts) tự tính từ sổ lệnh và pool.

Blend Testnet gần chạm trần cho vay USDC và phần còn lại hao dần vì lãi. Mẫu **Hedge XLM** vay XLM nên không vướng chỗ này.

Đã ghi thật, tra lại trên Horizon:

| Việc | Hash |
| --- | --- |
| Long XLM vay vòng, 5 bước | [51c56929…](https://stellar.expert/explorer/testnet/tx/51c56929ec51a7301ae6cd5d905498ac64a5dd68cb126e599a4ad8c3600ed841), [2e4bfa85…](https://stellar.expert/explorer/testnet/tx/2e4bfa852c776c5aa3aa2b3b00eab771a3040169aa3fce374430a072e4782275), [0c3c0b6d…](https://stellar.expert/explorer/testnet/tx/0c3c0b6dd59c19bac5f7f492cb2d66c3556e2c9465c6f539f09cb0245b0b286d) |
| Vay rồi trả ngay, hai lần liên tiếp | [fe12560e…](https://stellar.expert/explorer/testnet/tx/fe12560e35aa6f77f1e183b7c56351468886d8d0d5f059adbf72b28f6642c684), [1fc17151…](https://stellar.expert/explorer/testnet/tx/1fc171515c22698a102dde19404328f89124242b492c59961ea9a251e621b90a) |
| Trả hết nợ, rút hết khỏi Blend | [575b60a3…](https://stellar.expert/explorer/testnet/tx/575b60a3e00176365b3838da294ce92c5016e1d1b66ed91a76a292c12a8316a0), [1ed650cc…](https://stellar.expert/explorer/testnet/tx/1ed650cc25805f4431d92c094cea3ccce30a3b45c5123bfca72f7d54cbbcda59) |
| Rời pool | [4ac9fa18…](https://stellar.expert/explorer/testnet/tx/4ac9fa18213ea53ef68d74e77a346958a7098374345e0ecbc98cd0cf9dc2df1b) |
| Nạp pool từ một phía | [25dceb60…](https://stellar.expert/explorer/testnet/tx/25dceb60c4728d830e92f1a2d05316a720fa6def1b47ceac6785ac4db48dc770) |
| Delta-neutral: gửi USDC, vay XLM, nạp pool | [3f273041…](https://stellar.expert/explorer/testnet/tx/3f273041519757da543b3abe927b4902321efae019468705b363e97ed1a603b4), [7812930b…](https://stellar.expert/explorer/testnet/tx/7812930b5fb38b9e47eae7170117e31687a4c49df43082acd2ca21481acbd3b4) |

`e2e/settle.spec.ts` còn đặt rồi hủy lệnh chờ, từ chối ký, và cắt mạng sau khi gửi rồi tra lại. Khóa Friendbot trả lời thay extension, chưa thử với ví Varial thật. [trial.spec.ts](../e2e/trial.spec.ts) đi hết đường của người chưa có ví: mở ví dùng thử, chạy thử, ký cả chiến lược, trả bớt nợ. `node --import tsx scripts/testnet-roundtrip.ts --confirm-testnet` mở rồi đóng mọi vị thế, thêm `--immediate` để vay rồi trả ngay.
