# Verification notes

`npm run verify` runs types, lint, unit tests and a production build. `npm run test:e2e` serves that build and drives it in Chrome. Neither one writes to a network.

## What the tests cover

| Area | Unit | Browser |
| --- | --- | --- |
| Canvas, model output, refused requests | [canvas](../tests/canvas.test.ts), [quota](../tests/quota.test.ts) | [canvas](../e2e/canvas.spec.ts), with fixed answers in place of DeepSeek |
| Strategy graph, liquidation prices, runs | [desk](../tests/desk.test.ts), [execute](../tests/execute.test.ts) | [canvas](../e2e/canvas.spec.ts) |
| An exit signed against a copied market | [exit sign](../tests/exit-sign.test.ts) | [canvas](../e2e/canvas.spec.ts), and for real in [trial](../e2e/trial.spec.ts) |
| Loans and ways out, selling a token | [sim](../tests/sim.test.ts), [sell](../tests/sell.test.ts) | [canvas](../e2e/canvas.spec.ts) |
| Aquarius beside Stellar’s own exchange | [aquarius](../tests/aquarius.test.ts) | [canvas](../e2e/canvas.spec.ts), with fixed answers |
| Prices, order book, tickets, limit orders | [trade](../tests/trade.test.ts), [sources](../tests/market-sources.test.ts) | [trade](../e2e/trade.spec.ts) |
| Prices that renew themselves, and old ones marked as old | [live price](../tests/live-price.test.ts) | [live](../e2e/live.spec.ts), with a market whose prices the test moves or takes away |
| Payment plans and the demo wallet | [strategy](../tests/strategy.test.ts), [demo](../tests/demo.test.ts), [forecast](../tests/forecast.test.ts) | [plan](../e2e/plan.spec.ts) |
| Wallet reading and risks | [wallet](../tests/wallet.test.ts) | [canvas](../e2e/canvas.spec.ts) |
| Connecting, signing, lost results | [connect](../tests/wallet-connect.test.ts), [settlement](../tests/settlement.test.ts), [Testnet](../tests/testnet-settlement.test.ts), [runs](../tests/testnet-runs.test.ts), [session](../tests/testnet-session.test.ts) | [wallet](../e2e/wallet.spec.ts), against a rehearsal service |

The browser tests check widths from 320 to 1440 px.

Two suites sign real Testnet transactions, and run only with `LIVE_STELLAR_TESTNET=1`: [trial](../e2e/trial.spec.ts) uses throwaway wallets for a hedge and for an exit the ledger first refuses, and [settle](../e2e/settle.spec.ts) covers swaps, a limit order, a hedge, a declined signature and a lost result. Their transactions are in the [README](../README.md#proof-on-testnet) and the [backend notes](backend-status.md).

## Limits

- **The wallet extension.** Tests answer in place of Varial. No approval in the real extension is claimed.
- **Repeated signing.** A browser lock and a stored hash protect one browser. They cannot cover a second device or cleared storage. After a lost result, check the hash before signing again.
- **Paid questions.** [Limits](../src/lib/intent/quota.ts) are counted in one process, and an address can be forged. The daily total is the real guard.
- **Users.** No user study has been run.

`DANEON_TESTNET_WRITES=off` stops new signing. It cannot reverse a transaction already sent.

## First payout exercise

The first version of this project paid two people and refused a payment that one of them could not receive. Its screen is gone. The three transactions from 23 December 2026 remain as evidence, and `npm run verify:receipts` rebuilds each hash from its [public inputs](../scripts/public-records.ts) and checks the result on Stellar.

| Run | Ledger | Outcome |
| --- | ---: | --- |
| [Negative control](https://horizon-testnet.stellar.org/transactions/0e1d2621cb557577196775eab6c6645b93f6af58d943feb12e6e00bd987aac36) | [6393971](screens/verified-6393971.png) | 500 + 300 failed. One operation reported `paymentSuccess`, the other `paymentLineFull`. No DUSD moved |
| [Corrected payout](https://horizon-testnet.stellar.org/transactions/08853e4285c6b07391fe96eca1b5a0f0a921ec365668c56ef0deae5c486fea9f) | 6393973 | 500 + 250 succeeded |
| [Browser payout](https://horizon-testnet.stellar.org/transactions/96bfc2bfb23161a58f2782c4a49cec79b2c70e1d36f11eb8562492e7359d01d4) | [6394172](screens/verified-6394172.png) | One payout was sent despite a double click |

Testnet history expires, so a missing record proves nothing either way.
