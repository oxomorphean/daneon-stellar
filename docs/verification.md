# Verification notes

## Strategy builder

The home page turns a sentence into a flow and signs it with one hold. [Scene tests](../tests/scene.test.ts) check that areas and widths match the amounts, and [stage tests](../e2e/stage.spec.ts) cover dragging, signing, pausing, speech input and five screen sizes. The analysis screen at `/studio` holds the editable diagram. The [wallet tests](../tests/demo.test.ts), [receipt checks](../tests/demo-review.test.ts) and [browser checks](../e2e/demo.spec.ts) cover local paper execution. Public transaction receipts below belong to the separate payout exercise.

- [Market method](market-replay.md) documents public reads, time boundaries, estimated fees, data exclusions and the reproducible snapshot command.
- [Source checks](../tests/market-sources.test.ts) cover rate arithmetic, identity, cache and transport. [Routing](../tests/market-intent.test.ts) and [model-context checks](../tests/market-proposal.test.ts) verify that market inputs stay separate from model-generated amounts.
- [Replay tests](../tests/market-replay.test.ts) cover withdrawals, fee deductions, prices, comparisons in USD, missing evidence and the positive-window denominator. [Market browser checks](../e2e/market.spec.ts) separate deterministic data fixtures from opt-in public-market and local AI integration.

- [Compiler checks](../tests/strategy.test.ts) cover source-relative percentages, residual units, overflow, missing rates, debt, rounding and malformed graphs.
- [Intent checks](../tests/strategy-intent.test.ts) exercise bilingual requests, edits, exact names and numbers, illustrative splits, and comparisons. [API tests](../tests/strategy-api.test.ts) use controlled responses to exercise validation, privacy, malformed output, cancellation and request limits.
- [Browser tests](../e2e/strategy.spec.ts) exercise keyboard and slider changes, downstream updates, undo, error recovery and geometry across eight widths from 320 to 1440 px. The opt-in local model tests use the configured Qwen3 server for real graph generation. The cancellation test intercepts requests to force a late or incorrect response.

[Simulation tests](../tests/sim.test.ts) check a hand-worked loan, looped borrowing, interest, exact breaking points and how Vietnamese and English sentences are read. [Room tests](../e2e/sim.spec.ts) cover dragging the sun, undo, live readings, a failed refresh and five screen sizes.

[Estimate tests](../tests/forecast.test.ts) check money out and in, debt, interest, payments, pools, fees and price changes by hand-worked numbers. [Estimate browser tests](../e2e/forecast.spec.ts) cover both screens and five sizes.

[Exit tests](../tests/exit.test.ts) check the round-trip arithmetic, token issuers, stale answers, missing routes and how sentences are read. [Exit browser tests](../e2e/exit.spec.ts) cover the live request, a failed refresh and five sizes.

[Canvas tests](../tests/canvas.test.ts) cover the formula parser, block checks, streaming, the single repair, and refused requests. [Canvas browser tests](../e2e/canvas.spec.ts) use fixed answers in place of DeepSeek and cover editing, undo, failure and five sizes.

[Strategy tests](../tests/desk.test.ts) check the graph against the single-loan model, exact liquidation prices for longs and shorts, impossible graphs, and strategies that point the wrong way.

[Wallet tests](../tests/wallet.test.ts) check loan health, liquidation price, each risk, reserves, route pricing and that no address reaches the model.

### Trading pages

`tests/wallet-connect.test.ts` and `e2e/wallet.spec.ts` cover connecting, a missing or declined extension, the wrong network, and every signing outcome. The extension is simulated in both, and signing runs against the rehearsal service, so no real wallet approval or network submission is claimed for these pages.

`tests/trade.test.ts` covers joined prices, live midpoints, candles, order book units, request limits and exact settlement between any two tokens. `e2e/trade.spec.ts` covers sorting, Back, a signed purchase, a waiting order, a failed source, a missing price, the AI blocks and three screen sizes. Every read is answered inside the test, so neither needs a network.

To see it live: open `/market`, choose AQUA, press **50%**, then **Mua AQUA** and hold the button. Open `/portfolio`. Back on `/trade/AQUA`, ask the chat “Vào AQUA 500 USDC, cắt lỗ 10%, chốt lời 30%”.

### One-minute demonstration

1. Open [the canvas](http://127.0.0.1:3401) with DeepSeek connected. Let the first example run: XLM falls and little is lost, XLM rises and the loan breaks, one sentence repairs it.
2. Ask “Tôi nghĩ XLM sẽ giảm, có 1000 USDC thì làm gì?”, then “an toàn hơn”. Compare the two lines. Click **Vay XLM** on the diagram, choose **Sửa bằng lời** and change only that step. Then “thêm chỉ số lãi vay mỗi tháng”.
3. Paste your own public address: “Kiểm tra ví G…”. Move **Giá XLM đổi**, then choose **Mô phỏng** or **Thử thoát** where a risk offers it.
4. Ask “Chia 1000 USDC, ưu tiên an toàn”. Move a share, then choose **Mở màn ký**.
5. Hold **Giữ để ký** for one second.

### Demonstrating the analysis screen

1. Open [the board](http://127.0.0.1:3401/studio) in a fresh browser profile with live market data enabled. The [Vietnamese workspace](screens/workspace-home.png) shows a 1,000 USDC demo wallet and three allocations of 600, 250 and 150 USDC.
2. Choose **AI trên máy** if configured, or an authorized DeepSeek account. Type “Có 1000 USDC, gửi 50% vào Blend, đổi 30% sang XLM và giữ phần còn lại.” The [generated diagram](screens/demo-ai-step.png) shows a deposit, a conversion and a 200 USDC reserve. Wait for the public quote.
3. Ask “Giải thích bước 3”. The browser reads the 200 USDC from the reserve card. Move the Blend slider from 50% to 51%, then ask “Tôi còn lại bao nhiêu?” The reserve now shows 190 USDC. Converted XLM is denominated separately.
4. Open **Tùy chọn** and choose **Chạy thử** to preview the remaining cash. The header still shows 1,000 USDC. Choose **Từng bước** once from the same menu. Ask “Số dư ví demo?” The first step leaves 490 USDC available. Select the Blend card to see the change, then press Escape.
5. Select **Tiếp tục batch** and open **Xem danh mục**. Show the 510 USDC deposit, quoted XLM quantity and 190 USDC available. Expand the run, choose **Xem trên sơ đồ** and select the conversion. The receipt shows the USDC balance changing from 490 to 190. No connected wallet or historical test is needed.

If the quote expires, choose **Lấy giá mới** and resume the batch. The first deposit stays booked. With DeepSeek selected, an optional “Vì sao cần giữ tiền dự phòng?” asks the provider to choose an explanation. This can incur a charge.

For an entirely offline demo, start with `DANEON_MARKETS=manual` and choose **Ngoại tuyến**. Use “Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày, đổi 30% sang XLM với tỷ giá 4 XLM mỗi USDC và giữ phần còn lại.” These are manual scenario inputs. The conversion yields 1,200 XLM in this example. The [conversation tests](../tests/conversation.test.ts), [DeepSeek boundary tests](../tests/deepseek.test.ts) and [workspace browser tests](../e2e/workspace.spec.ts) cover both languages, interrupted responses, selected-step targeting and repeated inputs.

The [earlier DeepSeek capture](screens/workspace-deepseek.png) records the original integration check before the layout change. The current [branch editor](screens/workspace-branch.png) separates the amount spent from the quoted output.

## Recorded Testnet evidence

The following runs used temporary accounts on 23 December 2026 UTC. These hashes are from two separate wallet sets. All three transactions contained two payment operations and each cost 0.00002 test XLM. Each link opens the corresponding public Horizon record.

| Run | Ledger | Outcome |
| --- | ---: | --- |
| [Deliberate negative control](https://horizon-testnet.stellar.org/transactions/0e1d2621cb557577196775eab6c6645b93f6af58d943feb12e6e00bd987aac36) | 6393971 | 500 + 300 failed. An’s operation reported `paymentSuccess`, Bình’s reported `paymentLineFull`. Balances remained 1,000 / 0 / 0 DUSD. |
| [Corrected payout](https://horizon-testnet.stellar.org/transactions/08853e4285c6b07391fe96eca1b5a0f0a921ec365668c56ef0deae5c486fea9f) | 6393973 | 500 + 250 succeeded. Team, An and Bình ended with 250 / 500 / 250 DUSD. |
| [Browser payout](https://horizon-testnet.stellar.org/transactions/96bfc2bfb23161a58f2782c4a49cec79b2c70e1d36f11eb8562492e7359d01d4) | 6394172 | Chrome used a fresh issuer and wallet set. One setup and one payout were submitted despite a double click. Reloading restored the reviewed hash. A separate ledger read verified 250 / 500 / 250 DUSD. |

The app blocked the original request before a signature. Only the isolated integration script intentionally submitted the invalid transaction. The failed transaction moved no DUSD but charged an XLM fee. This follows Stellar’s [transaction semantics](https://developers.stellar.org/docs/learn/fundamentals/transactions/operations-and-transactions).

[Public inputs](../scripts/public-records.ts) include the identities, pre-payment sequence, amounts and time bounds needed to reconstruct each hash. [The verifier](../scripts/verify-receipts.ts) compares those inputs with [getTransaction](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getTransaction). Network retention is limited. A missing historical record is inconclusive. The dated screenshots document observed screens rather than current network status.

## Payout checks

- **Commands.** The client accepts the two fixed aliases, one issued asset and a minimum reserve. The AI route receives a short validated prompt with an explicit engine. Zod rejects unexpected fields. The provider receives only static instructions, examples and that request. The model classifies the request, while the application computes every amount. A preview must be applied explicitly.
- **Ledger reads.** [The reader](../src/lib/stellar/read.ts) requests the issuer, source, recipients and exact-issuer trustlines together through [getLedgerEntries](https://developers.stellar.org/docs/data/apis/rpc/api-reference/methods/getLedgerEntries). It checks the matching ledger header, keys and asset identity. A stale or inconsistent read stops review. The UI reports ledger time in UTC.
- **Amounts.** [The checks](../src/lib/payments/check.ts) use integer units of 0.0000001. Spendable DUSD after payment equals source balance minus sell liabilities and both payouts. The result must cover the user’s reserve. Receiving capacity equals trustline limit minus current balance and buy liabilities. The UI distinguishes total remaining balance from spendable funds. XLM is checked separately after minimum reserves, sponsorship adjustments and sell liabilities.
- **Signing.** [The builder](../src/lib/stellar/transaction.ts) uses the Testnet passphrase, two ordered payments, no memo and a time limit 180 seconds after the reviewed ledger closed. The total fee bid is 0.0002 XLM. [Authorization](../src/lib/stellar/sign.ts) rechecks the wallet and the ledger around signing. Decoding the signed transaction checks its body hash, sequence, signer and operations. The network can still change before inclusion.
- **Recovery.** Web Locks serialize signing on the same origin. Before submitting, the app records public details and the hash in browser local storage. No signed envelope or secret is stored there. The [receipt check](../src/lib/stellar/receipt.ts) validates the returned hash, signature, transaction, status, both operation results and actual fee. A timeout, duplicate or missing response leaves the outcome uncertain. There is no automatic resubmission.

If a result remains unknown, save the hash and check the team account independently. After the deadline and an additional minute, an unresolved status allows explicit manual reconciliation. Clearing browser data removes the local guard. Different devices or browser profiles do not share it. An invalid record blocks signing.

## Risks and limits

| Risk | Mitigation and remaining exposure |
| --- | --- |
| Model or user supplies a different payment | A strict action enum, literal binding, preview and manual confirmation constrain the flow. Unsupported phrasing can be rejected. |
| Wallet or account changes | The app verifies network, signer, balances and transaction contents. Users must verify that each public address really belongs to the intended person. |
| Network, extension or browser compromise | Testnet only. The app relies on the browser, wallet and configured Stellar RPC. A privileged extension or compromised browser is outside its protection. Temporary signers are for valueless test assets only. |
| Repeated submissions | A local lock and pending record guard the current origin. They cannot cover a second device, cleared storage or an independent wallet action. |
| Public or paid model endpoint | The per-process request limit is for local use. Add authentication, shared quotas and privacy controls before exposing a paid provider to the internet. |

Set `DANEON_TESTNET_WRITES=off` and restart the app to disable wallet setup and signing in newly loaded workspaces while allowing pending receipts to be checked. Close existing signing tabs. This switch only affects the UI. No database migration or Solana rollback is involved. Restarting the app cannot reverse a submitted transaction.

The live browser test used disposable keys. Varial account switches, network mismatches and rejection were covered with a simulated adapter and real SDK signatures. The no-extension case was also tested in Chrome. A real extension approval and independent usability testing remain unverified.

## A short payout demonstration

1. Open `/payments`. Point to the 1,000 DUSD wallet. Ask why a fully funded request is blocked. Select **Why is An on hold?**
2. Choose **What if Bình gets 250?** Show the 50 DUSD reduction, 750 DUSD total and 250 DUSD remaining. Choose **Keep original** to show that a question changes no payment.
3. For the AI path, select **Edit**, opt in to the configured model and ask “Nếu đợt này trả Bình 250 thì sao?” Apply the preview. The sample cannot sign.
4. For a live run, use a separate fresh Testnet session. Recheck the two addresses, issuer and fee limit, then review and sign only if everything matches. Wait for the network result. If presenting an earlier receipt, show its recorded hash and date.

For a first-use study, show five new people the opening screen without instructions. Record whether they can explain the purpose in five seconds, edit a plan in fifteen and identify the blocking recipient within thirty. Ask whether anyone has been paid and how much less Bình would get. The target is four of five. No user-study outcome is claimed.
