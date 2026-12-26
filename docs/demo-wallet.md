# Running a Stellar diagram

[Step controls](screens/demo-step.png) · [Portfolio](screens/demo-portfolio.png) · [Mobile](screens/demo-step-mobile.png)

## Demo workflow

Open the [local board](http://127.0.0.1:3401/?view=flow) in a fresh browser profile. The header shows **1,000 USDC** available in the local wallet. The source card shows the budget for the diagram. These amounts diverge as soon as a step spends funds.

1. Choose **Dry run**. Check the projected cash and the status on each branch. The wallet stays unchanged.
2. Open **Options** and choose **Step by step** to book the first step. Continue on the next card or choose **Resume batch**. A batch processes one step at a time in the order of the validated plan. Every parent precedes its children.
3. Pause a batch while a card is highlighted. Resume from the first unbooked step, even after reloading. If a different diagram is open, **Restore diagram** recovers the last saved plan.
4. Open **Demo wallet** to inspect asset quantities, outstanding principal and run receipts. **End current run** retains booked positions. **New run** clears completion markers while keeping the wallet. **Reset demo wallet** clears all demo positions and run history after confirmation.

If a quote is missing, stale or for a different amount, the [blocked branch](screens/demo-recovery.png) turns amber. Open **Details** to inspect the market error. Choose **Refresh rates**, then **Resume batch** once the new quote is available. Refreshing alone never spends funds.

## Inspect a step

Select a completed card to open its [receipt](screens/demo-receipt.png) or [mobile view](screens/demo-receipt-mobile.png). The table compares each affected account before and after that step. Use the arrow keys, navigation buttons or another completed card to move through the run. Unfinished steps have no receipt. Escape returns to the drawing.

For an earlier run, expand it under **Demo wallet → Activity** and select **View on diagram**. The view reconstructs balances from the journal up to that point, including cash outside the plan budget. It uses the recorded conversion output at full precision. Opening it makes no price or model request and leaves the active diagram, draft and wallet unchanged. The receipt shows the time the step was booked. The portfolio also shows the observation time for a market input.

## Ask about the demo wallet

The [local assistant](../src/lib/demo/questions.ts) answers “Số dư ví demo?”, “Ví demo còn bao nhiêu XLM?”, “Đã chạy đến bước nào?” and their English equivalents in the browser. The **Wallet balance** shortcut fills the input and waits for you to send it. On a fresh drawing “How much is left?” describes the planned allocation. During a run it reports available assets, including funds outside the plan.

In the [sample captured on 25 December 2026 at 10:24 UTC](screens/demo-balance.png), the first step supplied 600 USDC. The wallet had 400 USDC available. A dry run projected 150 USDC after the remaining steps. The [completed run](screens/demo-portfolio.png) used the Stellar quote observed at capture time. DeepSeek was selected in the UI, but these balance and progress questions made no model calls.

## A run generated in Vietnamese

In a fresh session, select **AI trên máy** and ask “Có 1000 USDC, gửi 50% vào Blend, đổi 30% sang XLM và giữ phần còn lại.” The assistant creates a new allocation. The initial sample uses a different split.

Open **Tùy chọn**, select **Từng bước** and ask “Ví demo còn bao nhiêu USDC?” The [chat and diagram](screens/demo-ai-progress.png) show 500 USDC available and one of three steps complete. The bilingual starters fit a fresh 1,000 USDC wallet. A missing live conversion rate still requires a valid quote or an explicit scenario rate.

On 25 December 2026 at 09:14 UTC, the [first step](screens/demo-ai-step.png) moved 500 USDC into the simulated deposit. The [two remaining steps](screens/demo-ai-portfolio.png) used the public Stellar quote for 300 USDC and kept 200 USDC available. The XLM amount in the capture is specific to that quote. Generating the graph and previewing it both left the wallet journal empty until the first explicit step.

## What moves

| Step | Demo accounting |
| --- | --- |
| Supply | Move the input from cash to supplied principal. No future interest is credited. |
| Borrow | Add the modeled amount to both cash and outstanding debt. A prior deposit is required. This model does not check loan eligibility or liquidation. |
| Swap | Debit the source and credit the destination. For a Stellar quote, carry the exact received quantity into downstream steps. |
| Recurring buys | Simulate all purchases immediately using one rate, including the final rounding remainder. No orders are scheduled. |
| Pool | Hold the remaining source half and the converted counter-asset in the pool bucket. No LP shares or fees are invented. |
| Payment | Remove the amount from cash and record the recipient label on the diagram. No funds reach an external account. |
| Reserve | Mark the step complete. The amount remains liquid, including a zero remainder. |

The wallet starts with USDC only. Another starting asset must already be available from a prior demo run. A new run checks the full diagram budget. **Use available** changes the budget only with an explicit click. Fixed amounts still need to fit. Amounts use integers with seven decimal places. Portfolio balances exclude interest and network fees. The market panel and historical replay have separate cost assumptions.

## Implementation and trust boundary

- [Ledger](../src/lib/demo/ledger.ts) adapts the original DaNeon `strategy-runs`, `demo/run`, `inventory`, `settle` and `reconcile` logic to the Stellar compiler. Every step reconciles its receipt against a private inventory draft. Deposits, debt, pool assets, payments and spendable balances occupy different accounts.
- [Runner](../src/lib/demo/run.ts) and [controls](../src/components/strategy/DemoControls.tsx) adapt the original execution panel's single-step and ordered batch paths. Dry runs have no commit path. An error, stop or page exit cancels the current unbooked step. A successfully written receipt remains committed.
- [Market binding](../src/lib/market/bind.ts) keeps booked prices fixed. Each new live step checks its feed at execution time, including the exact quote amount and direction. A stale rate requires a refresh. Manual inputs remain scenario assumptions. A new topology, budget or incompatible booked amount requires restoring or ending the run first.
- [Storage](../src/lib/demo/storage.ts) uses the Stellar-only key and exclusive Web Lock `daneon.stellar.demo.wallet.v1`. Each write checks the previous snapshot under that lock. A competing tab, missing lock or unavailable storage blocks writes. A dry run can work without Web Locks. Test on localhost or HTTPS.
- The bounded journal contains up to 40 plans with step receipts, including simulated payee labels. Loading validates its schema and rebuilds balances from the initial 1,000 USDC. A corrupt journal is preserved for explicit recovery. This browser-owned history is editable by its owner and has no evidentiary value on-chain.
- No chat transcripts, credentials or wallet keys enter the journal. The planner cannot trigger the runner. Model output crosses the existing plan validator. The demo code has no signing, RPC submission, model or Solana dependency. Replay mode hides the execution controls.

## Verification and rollback

Run `npm test -- tests/demo.test.ts tests/demo-review.test.ts`, then `npm run build` and `npm run test:e2e -- e2e/demo.spec.ts`. With Qwen running on port 3422, prefix the browser command with `LIVE_STRATEGY_MODEL=1` to test the Vietnamese recurring buy and pool through the local model. Browser tests use isolated contexts. Market fixtures stay in tests. The demo needs no database, secret or chain write. The journal format is unchanged from the first version of the demo wallet. Restoring the older board leaves it intact.
