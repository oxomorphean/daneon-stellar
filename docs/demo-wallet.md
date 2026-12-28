# Demo wallet

Swap tickets for tokens that Testnet does not have, such as BTC or AQUA, trade in a demo wallet. An exit plan does not need it: it [signs on Testnet](../src/lib/settlement/replay.ts) against a copy of the market, unless signing is off. It starts with **1,000 USDC**. When you sell a token it does not hold, the ticket offers to add it. The wallet lives in this browser and sends nothing to the network.

## What books into it

- **Orders** from a swap block, at the quote shown. A limit order waits until its price is reached, and tokens in a waiting sell order cannot be sold twice.
- **Payment plans**, one step at a time. A run can be paused, and it continues from the first step not yet booked, even after a reload.

Strategy runs are separate. They keep their own balances in the tab and are lost on reload.

| Step | What moves |
| --- | --- |
| Deposit | Cash becomes supplied principal. No future interest is added |
| Borrow | Adds to both cash and debt. An earlier deposit is required |
| Swap | Uses the exact quoted output |
| Repeated buys | All purchases settle at once, at one rate |
| Pool | Half stays, half is converted. No fees are invented |
| Payment | Leaves the wallet. Nobody receives it |
| Reserve | Stays in cash |

## Safeguards

- Amounts are integers with seven decimals.
- A quote that is old, or was made for another amount, cannot be booked.
- Every step has a receipt. On load, [the ledger](../src/lib/demo/ledger.ts) rebuilds the balances from the first 1,000 USDC and the tokens you added, and rejects a history that does not add up.
- [Storage](../src/lib/demo/storage.ts) takes a browser lock for each write, so two tabs cannot book over each other.
- A damaged history is kept until the person chooses to reset it.

Tests: [ledger](../tests/demo.test.ts), [receipts](../tests/demo-review.test.ts), [browser](../e2e/plan.spec.ts).
