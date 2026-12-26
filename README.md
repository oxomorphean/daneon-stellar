# DaNeon Stellar

**Ask, and the interface builds itself.** Chat with DeepSeek beside the canvas. It picks, arranges and edits live Stellar blocks, and when none fits it invents a small calculator with sliders and a chart. The model never supplies a price or a result: the app reads Stellar and computes every number.

![A question becomes a working tool](docs/screens/canvas-tool.png)

[Wallet](docs/screens/canvas-wallet.png) · [Loan](docs/screens/canvas-loan.png) · [Plan](docs/screens/canvas-plan.png) · [Start](docs/screens/canvas-home.png) · [Phone](docs/screens/canvas-mobile.png) · [Exit check](docs/screens/exit-costly.png) · [An exit that fits](docs/screens/exit-fits.png) · [Step estimates](docs/screens/estimates.png) · [Simulation room](docs/screens/sim-loan.png) · [Liquidated](docs/screens/sim-liquidated.png) · [Home](docs/screens/stage-home.png) · [Signing](docs/screens/stage-sign.png) · [Arrived](docs/screens/stage-done.png) · [Mobile](docs/screens/stage-mobile.png) · [One-minute demo](docs/verification.md) · [Assistant design](docs/assistant-workspace.md) · [Generative UI](docs/generative-ui.md) · [Market sources and method](docs/market-replay.md) · [Backend handoff](docs/backend-handoff.md)

| Screen | What it is for |
| --- | --- |
| `/` | **Bảng AI** · **AI canvas**. Chat on the right, blocks on the left. Point at a block to change it by chat, drag its sliders, undo, or open it at full size. |
| `/sign` | Say, check, sign. The app writes your request back as a sentence. Drag any number in it, use the arrow keys or type. Hold the button for one second to sign. |
| `/sim` | **Mô phỏng** · **Simulate**. Borrow USDC against XLM on Blend, then drag the sun to move the XLM price. Profit and loss, breaking points, health factor and a price shock table follow. |
| `/exit` | **Đường thoát** · **Exit check**. Buy a token with USDC, sell it straight back, and see what is lost at six order sizes. Live Stellar quotes for XLM, EURC, AQUA, SHX and yBTC. |
| `/studio` | **Phân tích** · **Analyze**. The same plan as editable cards, with comparisons, market data, replay and step-by-step runs. |

The microphone button uses the browser's own speech recognition, which may send audio to the browser vendor. DaNeon receives only the text. The button is hidden when the browser has no support. Signing uses the demo wallet until the [Testnet service](docs/backend-handoff.md) is connected. No wallet is required, and opening the page makes no AI request. Each chat message sends DeepSeek the request, the last four exchanges and the blocks on the canvas, never a wallet address.

**Paste a public address (G…)** to see what an account is worth if sold now, its Blend loan and the risks found on the ledger. It is read only: no wallet connection and no signature. The browser swaps the address for a short name, so DeepSeek receives only token codes, rough shares and which checks fired. The app computes every figure and every risk.

## Analysis screen

A request also builds up to two tools under the diagram: an editable payout list, loan risk, projected interest, price moves, a buying plan or pool risk. The model may only order tools from that list. The app calculates every number.

The bold figure on each card is the amount drawn from its parent. In the sample the three allocations add up to 1,000 USDC. The smaller XLM figure is the quoted output. Select the card to see the full figure and trace its funding. **Details** opens the analysis views. The header button hides or restores the request bar on a desktop without clearing your draft.

### Run on the diagram

The **Demo wallet** in the header starts with **1,000 USDC**. Only an explicit button press can book a step. Generating or editing a diagram, asking a question and inspecting history cannot move the demo balance.

| Control | Effect |
| --- | --- |
| **Kiểm tra và ký** · **Review and sign** | Shows each signature, the balances before and after, then records every step in the demo wallet and opens a receipt. Stellar Testnet appears here as “Coming soon” until the [signing service](docs/backend-handoff.md) is connected. |
| **Chạy thử** · **Dry run** | Checks the remaining steps on a private copy and shows projected cash. The wallet and history stay unchanged. |
| **Từng bước** · **Step by step** | Books the next step. Continue from the highlighted card or the action row. |
| **Chạy batch** · **Run batch** | Runs the remaining steps in funding order. Pause or correct a blocked step and resume. Each completed step stays booked. |
| **Ví demo** · **Demo wallet** | Shows available assets, deposits, pool balances, debt and per-step receipts. End an unfinished run here, or explicitly reset the whole demo wallet. |

Dry run, single steps and batch are under **Tùy chọn** · **Options**. Select a completed card to see [balances before and after the step](docs/screens/demo-receipt.png). To review an older diagram, open **Demo wallet → Activity**, expand a run and choose **View on diagram**. The active drawing stays open underneath.

**Số dư ví** fills in a balance question. Send it or ask “Đã chạy đến bước nào?” to check progress. The browser answers these shortcuts locally and [separates available cash from a dry run](docs/screens/demo-balance.png).

Reserves remain spendable. Balances track principal and asset quantities, excluding future yield and network fees. Recurring purchases use a single scenario rate. A batch can finish partially. It never signs or submits a Stellar transaction. [Execution rules and recovery](docs/demo-wallet.md) cover the local journal, rate freshness and restart behavior.

## Run the strategy builder

Use Node.js 22.12+ on the 22 line, Node 24 or Node 26, and npm. In this directory run `npm ci` once.

### DeepSeek on localhost

Configure `DEEPSEEK_API_KEY` on the server using [the environment example](.env.example). The default model is `deepseek-flash`. Alternatively pass a trusted local environment file to the launcher. It reads the dedicated key or, for an official DeepSeek host, the existing `LLM_API_KEY` and `LLM_MODEL`. It does not source the file or write a second copy.

```sh
npm run build
npm run start:deepseek -- /path/to/trusted/.env.local
```

Omit the path if the server already has a dedicated key. This launcher binds [port 3401 on loopback](http://127.0.0.1:3401), selects DeepSeek when configured, and defaults to Vietnamese with Testnet signing off. The normal startup defaults to on-device AI when available and offline rules otherwise. Set `DANEON_DEFAULT_ENGINE=deepseek` to explicitly prefer DeepSeek there.

DeepSeek calls can incur charges and share the quota of the configured account. A new drawing sends the current request, plus validated public inputs for an eligible market-informed proposal. Some follow-ups send a single question, the list of step types and the selected step number. The browser computes the answers from the drawing. Simple edits and balance questions run locally. Use the mode selector to switch providers. Keep private data and addresses out of prompts.

### Local AI on Apple Silicon

```sh
npm run demo:ai
```

Open [the strategy builder](http://127.0.0.1:3401). The helper starts Qwen3 on loopback port 3422, builds the app and serves it on port 3401. Stop both with Ctrl+C. The first run downloads about 2.52 GB from the pinned [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b13638) and [Qwen3-4B model repository](https://huggingface.co/Qwen/Qwen3-4B-GGUF/tree/bc640142c66e1fdd12af0bd68f40445458f3869b). The helper verifies SHA-256 before extraction and loading. The binaries and weights stay under `.artifacts/local-ai`, outside the source archive and version control. No paid API key is needed.

### Manual mode or another model

Run `npm run dev` for the development server or `npm run build` followed by `npm start` for a local production build. Only one app server can use port 3401. With no strategy model configured, the page shows **Offline rules**. This mode parses a smaller set of explicit instructions in the browser. It supports the examples with specified amounts, direct edits and comparisons. It cannot generate AI proposals.

Generation mode and market data are independent. By default the board reads public market data even when the text parser runs offline. To start with fixed scenario inputs, set `DANEON_MARKETS=manual` before starting the server. For a completely offline session keep the offline parser, use manual inputs and avoid market and backtest actions. A configured AI proposal can use the server’s validated rates, a one-XLM reference and recent fee estimates. The proposal details show what the model received.

For a separate server, `npm run ai:strategy` starts just the Apple Silicon model. Use the `DANEON_STRATEGY_ENDPOINT` and `DANEON_STRATEGY_MODEL` variables in [the example](.env.example) for the app. An external chat completions endpoint needs HTTPS, strict JSON schema output and a server-side `DANEON_STRATEGY_KEY`. External AI is opt-in in the mode selector. Model requests can incur charges or be retained. Never paste credentials, wallet addresses or private data.

## Try a diagram

Use a dot for decimals and up to seven decimal places. Write the source as an amount followed by its symbol. Use `1000 USDC` for clarity. The composer previews the interpretation of grouped Vietnamese openings such as “Tôi có 1.000 USDC”. A percentage applies to the step that funds it. Press Enter to submit, Shift+Enter for a new line, or choose a starter to edit before sending. On small screens, **Chat** focuses the assistant below the graph.

| Ask | What changes |
| --- | --- |
| Tôi có 1000 USDC, hãy thiết kế cho tôi một chiến lược trên Stellar. | A model proposes a Blend deposit and reserve with editable amounts |
| Giữ lại 30% dự phòng, phần còn lại chia thành hai chiến lược. | On the previous example, 30% stays liquid and the rest is illustrated with two branches, Blend and XLM |
| Giải thích bước 2 | Reads the second step from the current drawing |
| Đổi bước này thành 20% | Changes only the selected card's percentage |
| Vì sao cần giữ tiền dự phòng? | DeepSeek selects the reserve explanation. The app reads the amount locally |
| Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại. Backtest 60 ngày, giữ 7 ngày. | A diagram with amount-specific prices, current supply APR and a rolling net replay |
| So sánh tỷ lệ gửi 30%, 50% và 70% | Replays all three allocations using the same history and estimated costs when a backtest is active |
| Tự lấy lãi suất, tỷ giá, phí giao dịch rồi tạo chiến lược cho 1000 USDC và backtest 60 ngày, giữ 7 ngày | Reads public market inputs before asking the model for an illustrative split, then verifies each branch and replays it |
| Tỷ giá XLM/USDC hôm nay? | Inspects the market without replacing a manual rate |
| Backtest 90 days with 3-day holds | Reuses this diagram, changes the horizon and displays excluded entries |
| Có 1000 USDC, gợi ý cách chia giữa Blend và tiền dự phòng. | An AI-labelled split with an adjustable percentage and a reactive reserve |
| Swap 800 USDC to XLM at 4 XLM per USDC. Then pay Mai 30% of the XLM and keep the rest. | A second level under the exchange with 960 XLM for Mai and a 2,240 XLM reserve |
| Add pay Lan 50 from step 1 | A new branch funded by the previous swap. The reserve becomes 2,190 XLM. |
| Change Mai to 40% | Edits Mai’s share using the current XLM output |
| Bỏ nhánh Lan | Removes that recipient from the current drawing |
| Tôi còn lại bao nhiêu? | Reports reserves and unallocated amounts in their own currencies |
| Compare swap rates of 2, 3 and 4 | A table of exchange outputs and the corresponding downstream allocations |
| Chia đều 900 XLM cho Lan, Phúc và Minh. | Three equal branches using the named recipients |
| Có 1000 USDC, gửi 50% vào Blend với lãi suất 5% trong 90 ngày và giữ phần còn lại. So sánh tỷ lệ gửi 30%, 50% và 70%. | A new graph and a comparison of gross interest and remaining funds in one request |

Select a card to edit it, adjust its slider, or choose a value in the comparison. **Undo** and **Redo** keep up to 24 edits in this tab. **Clear chat** clears the last 16 question and answer pairs while retaining the drawing and its undo history. Reloading clears the strategy and transcript. Only the language preference uses a Stellar-specific cookie. The pencil beside the title reopens the initial request, which may differ from a manually adjusted draft.

Select **Replay on diagram** to see one historical entry and exit on the same cards. Move the entry-hour slider or choose **Worst**, **Best** or **Latest**. The starting card shows the whole portfolio after estimated costs. Each first-level branch shows its own net change. A parent includes its children. **Back to editing** restores the editable graph and its current or manual rates.

[Historical window](docs/screens/market-window.png) · [Nested branches](docs/screens/market-window-chain.png) · [Mobile replay](docs/screens/market-window-mobile.png) · [Market sources and receipts](docs/screens/market-sources.png)

### What is generated

- For a new strategy or a new branch the model returns a typed graph of up to 12 steps and suggests views. The app validates structure, literal evidence and asset references. It computes amounts independently and creates controls from the step types. The model has no tools to sign, send, fetch quotes or provide executable UI.
- An explicit request for a proposed split with only a starting balance allows illustrative shares. The cash buffer absorbs changes to other shares. AI proposals cannot supply market rates, fees, expected returns, loans or payees. An incomplete or invalid model response leaves the previous diagram available. There is no silent switch to offline mode.
- Simple edits, explanations and comparison tables run locally. The comparison values come from the request. A missing exchange rate blocks dependent outputs. An over-budget split is shown as a problem. A valid diagram is still an interpretation of the request. Review its branches.
- **Market data** reads Blend Fixed v2.1, strict-send paths for native XLM and Circle USDC, classic fees and recent Blend transaction receipts. Exact quotes and editable rates have separate sources. The **Interest** view uses simple interest, and **Buy schedule** uses a fixed rate for illustration. The pool view models a hypothetical 50/50 pair.
- **Backtest** uses actual hourly observations over 30, 60 or 90 days. It models deposits, reserves, swaps and recurring purchases. A replay replaces the diagram’s spot rates with time-specific data. Network costs use recent observations as estimates. The view shows net results in the starting asset and USD when available, the number of positive overlapping and non-overlapping windows, and possible liquidity issues at exit. Set an impact per swap or exclude partial and high-rate periods. The CSV contains each included entry and exit. Loans, LP shares and payouts have no supported replay.
- Results are hypothetical. Even when all modeled windows are positive, they may overlap and assume successful withdrawals. Borrower eligibility, liquidations, smart contract loss, order book depth and real fills are outside the model. The board cannot trade or move funds.

## Separate payout exercise

[Open the payout sample](http://127.0.0.1:3401/payments) to try the earlier two-recipient demonstration. It has a separate draft and AI classifier. No generated strategy can be passed into the Testnet signer.

The sample opens with a 1,000 DUSD wallet. An can receive 500. Bình can receive 250 of the requested 300. The two payments share one transaction, so both are on hold. Try **What if Bình gets 250?** to compare the revised total of 750 with the original request. Applying a draft never sends money.

![Sample payout plan with Bình 50 DUSD over the limit](docs/screens/sample.png)

[Mobile layout](docs/screens/sample-390.png) · [Successful Testnet receipt](docs/screens/verified-6394172.png) · [Failed Testnet receipt](docs/screens/verified-6393971.png)

Select **Edit** to enter a request. The interface is in English. Both input modes accept a limited vocabulary in English and Vietnamese.

| Try typing | Result |
| --- | --- |
| Pay An 450 DUSD and Bình 220 DUSD. Keep at least 200 DUSD. | Preview a new two-person plan |
| Tại sao An cũng chưa được trả? | Explain why both payments are on hold |
| Nếu đợt này trả Bình 250 thì sao? | Preview one change and show the difference |
| Set Bình to 245. | Revise one amount after review |
| How much is left? | Calculate the remaining funds from this draft |
| What is the fee? | Explain the separate XLM fee limit |

Use a period for decimals, up to seven places. Each payout must be positive. A zero reserve is allowed. Unspecified fields keep the current draft value, shown in the request line. Unknown recipients, assets, payment types or ambiguous amounts are rejected. Undo restores up to ten prior revisions in this tab.

## Try the separate Stellar Testnet demo

1. Select **Try Testnet**. The sample and the Testnet workspace have separate drafts. No sample balances or edits are reused.
2. Select **Create test wallets**. This writes public records on Testnet. Friendbot funds a newly generated issuer. A setup transaction creates a team wallet and two recipients, establishes three trustlines and issues 1,000 DUSD to the team. DUSD is a disposable test token with no monetary value. The browser holds temporary keys in memory. Reloading before submission ends the temporary signing session.
3. Check the ledger, then try **What if Bình gets 250?** and **Apply to draft**. The difference of 50 DUSD is informational. No debt or future payment is scheduled.
4. Select **Review transaction**. Verify the full source, both destinations, issuer, amounts, reserve, maximum XLM fee and expiration. Only the separate confirmation and signing step submits a payout.
5. Wait for the verified receipt. Save its hash before selecting **Finish session**. If connectivity is interrupted, reopen [Testnet](http://127.0.0.1:3401/testnet) on the same origin and browser profile. Checking again only looks up the existing hash.

For **Use Varial**, install the [wallet extension](https://github.com/stellar/freighter-developer-docs/blob/main/extension/installation.md) and select Stellar Testnet. Supply the public G addresses of the issuer and both verified recipients. The connected team wallet supplies the fourth address. All must differ. The wallet must hold the same issuer’s DUSD and sufficient spendable XLM. The app supports one master signer, no other signers, no memos and no muxed destinations. Never paste a secret key.

The [Testnet](https://developers.stellar.org/docs/networks) can reset. Start with fresh test wallets for each demonstration. This signer can only create and review the two-recipient DUSD demonstration on Stellar Testnet.

## Optional payout classifier

**Edit → Use AI for this request** is available when the server has a configured model. Without this selection the command stays in the browser. An AI request sends the current validated question to the configured server and model. The app supplies no wallet addresses, keys, ledger snapshot, transaction or conversation history. Never include secrets in a question.

The model returns one classification. The parser binds names and decimal literals independently. The client checks the response against the original request. A disagreement or timeout keeps the draft unchanged and displays an error. The model cannot supply an operation or sign anything.

### Payout model on Apple Silicon

Run the following in one terminal. The first run downloads about 509 MB from the pinned [llama.cpp release](https://github.com/ggml-org/llama.cpp/releases/tag/b13638) and [Qwen model repository](https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct-GGUF/tree/9217f5db79a29953eb74d5343926648285ec7e67). The script verifies SHA-256 before extraction or loading. It caches the files under `.artifacts/local-ai/`, outside version control. It binds only to 127.0.0.1 on port 3421. Use Ctrl+C to stop it.

```sh
npm run ai:local
```

In another terminal, start the app with the model settings. Stop any existing server on port 3401 first.

```sh
DANEON_AI_ENDPOINT=http://127.0.0.1:3421/v1/chat/completions DANEON_AI_MODEL=daneon-test npm run dev
```

### Other providers for payout classification

Set server variables in `.env.local` using [the example](.env.example). Use a chat completions endpoint that accepts strict JSON schema output. `DANEON_AI_ENDPOINT` is the full endpoint URL. Set `DANEON_AI_MODEL` to the model identifier. A non-loopback endpoint requires HTTPS and `DANEON_AI_KEY`. The key stays server-side. A remote provider may retain questions or charge for requests. No remote provider is configured by default.

## Verify

```sh
npm run verify
npm run test:e2e
```

The first command runs Next type generation, TypeScript, ESLint, Vitest and a production build. The second serves that build on loopback port 3411. Playwright uses installed Chrome on macOS or a Playwright Chromium installation elsewhere. For the latter, use `npx playwright install chromium` if needed.

The default suite skips live integrations. Additional checks are opt-in. Start the relevant models before requesting integration checks.

| Command | Effect |
| --- | --- |
| `npm test -- tests/demo.test.ts` | Verify funding, receipts, exact quantities, abort, retry and wallet isolation |
| `npm run test:e2e -- e2e/demo.spec.ts` | Check dry runs, step and batch controls, reload, partial failure, two tabs, the portfolio and mobile layouts |
| `npm run test:e2e -- e2e/workspace.spec.ts` | Check Vietnamese and English, the sidebar, selected steps, conversation clearing and the separate payout flow |
| `LIVE_MARKETS=1 npm run test:e2e -- e2e/market.spec.ts --grep "uses only spot data"` | Intercept market reads and verify the first screen and a new drawing never request history or model output |
| `npm run verify:markets -- --save` | Read public data, check six strategies and write a timestamped snapshot plus 18 CSVs and a summary under `.artifacts` |
| `npm run verify:markets -- --replay path/to/snapshot.json` | Recompute a saved run locally with no network reads |
| `LIVE_MARKETS=1 LIVE_STRATEGY_MODEL=1 npm run test:e2e -- e2e/market.spec.ts` | Opt-in local Qwen3 and public market integration on a production build, including comparison and mobile geometry |
| `npm run verify:receipts` | Read three recorded public hashes through Stellar RPC and check their signatures, operations, fees and results |
| `CHECK_PUBLIC_RECEIPTS=1 npm run test:e2e -- e2e/history.spec.ts` | Reopen two recorded Testnet receipts in the browser, read only |
| `LIVE_STRATEGY_MODEL=1 npm run test:e2e -- e2e/strategy.spec.ts` | Generate new diagrams, a follow-up branch, a proposal and a strategy with comparisons through Qwen3 on port 3422 |
| `LIVE_LOCAL_MODEL=1 npm run test:e2e -- e2e/assistant.spec.ts` | Run nine requests through the local model on port 3421, plus browser failure tests |
| `npm run test:testnet -- --confirm-testnet` | **Writes to Testnet.** Creates new temporary wallets, deliberately submits one over-limit negative control outside the UI and checks one valid payout |
| `LIVE_STELLAR_TESTNET=1 npm run test:e2e -- e2e/live.spec.ts` | **Writes to Testnet.** Creates a separate wallet set in Chrome, confirms the valid draft, double-clicks the signing button and reloads the receipt |

The recorded transactions are verification inputs only. The running app never loads them as a substitute for a network response. Expired RPC history produces an explicit verification failure.

See [the verification notes](docs/verification.md) for transaction evidence, trust boundaries, limitations and the demo script.

## Scope and provenance

This is a standalone implementation. DaNeon’s name, conversational planning, flow diagrams and paper-trading workbench predate this project. The [reuse map](docs/assistant-workspace.md) and [demo ledger notes](docs/demo-wallet.md) identify the adaptations. Stellar has its own source tree, runtime, asset arithmetic, storage, tests and deployment configuration. The optional local launcher can read an authorized DeepSeek configuration from a separate file without copying it.

The project is local and private. The owner still needs to select the source license and approve any public release. Third-party code, fonts, model weights and binaries retain their own licenses.
