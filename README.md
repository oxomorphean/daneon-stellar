# DaNeon Stellar

**Describe a DeFi strategy in one sentence. Get a working interface for it, then sign it on Stellar.**

DaNeon draws the strategy as a live diagram: where each token goes, profit and loss at every price, the health factor and the price that liquidates it. Change it by chat or by dragging. Dry-run it, then sign it on Testnet and close the position again. Ask how to get out of a token or a loan, and it finds how much can be sold and at what cost.

![A hedged XLM bag, signed on Testnet from the diagram](docs/screens/en-signed.png)

**Who it is for:** people who already hold XLM or USDC and want to lend, borrow, hedge or provide liquidity without working out by hand what happens when the price moves.

**What is different:** the AI builds the interface, not the numbers. It picks and arranges blocks, and writes small calculators when no block fits. Prices, amounts, risk and transactions come from code that reads Stellar. A strategy meant to gain from a fall is checked against those numbers before it is shown.

![One question becomes a strategy with its risk worked out](docs/screens/en-asked.png)

![Selling 10,000 USDY at once loses most of it, so the app finds the part that fits](docs/screens/en-exit.png)

## How to run

Node 22.12+, 24 or 26+. No wallet, account or key is needed.

```sh
npm ci
npm run demo
```

Open <http://127.0.0.1:3401>. Chrome is the tested browser.

To turn on free-form chat, copy `.env.example` to `.env.local`, set `DEEPSEEK_API_KEY` and run the second command again. Without a key the samples, live quotes and Testnet signing all work, and the chat understands a few fixed kinds of request.

## Try it in three minutes

1. The home page opens on a strategy over BTC, ETH, AQUA and an XLM hedge. Drag a price under **Scenario** and watch the health factor and the curve.
2. Choose **XLM hedge**, then **Sign for real on Testnet**. This opens a throwaway wallet with 10,000 test XLM from Friendbot. Its key stays in the tab and is gone on reload.
3. **Dry run** reads Testnet prices, liquidity and limits, and shows how many signatures are needed. Nothing is signed.
4. **Run batch**, then **Sign** three times: a swap, a Blend deposit with a loan against it, and a second swap. Every step links to its transaction.
5. **Positions** reads the loan back from the network. Repay **All**, then withdraw.
6. Choose **Exit USDY**. It asks Stellar for a real quote for each size and finds the most that can be sold inside the loss limit.
7. With a DeepSeek key, ask *“I think XLM will fall. I have 1,000 USDC, what can I do?”*, then *“safer”*, or *“Rescue a loan, 20,000 XLM collateral, 1,300 USDC debt”*.

## What is real and what is not

| | |
| --- | --- |
| **Signed on Testnet** | Swaps, limit orders, payments, pool deposits and exits, Blend deposits, loans, repayments and withdrawals. XLM and USDC only |
| **Live Mainnet data, read only** | Prices, candles, order books, routes, Blend rates and any public address you paste |
| **Simulated** | Anything with another token, such as BTC, ETH or AQUA, runs in a local demo wallet at live quotes. Testnet has no such tokens |
| **Not built** | Mainnet signing and our own contract. DaNeon calls Blend and Stellar’s own exchange and pools |
| **Not tested** | The real Varial extension. Browser tests answer in its place, and the throwaway wallet signs for real |

Testnet prices differ from Mainnet, and the small XLM/USDC market we keep there moves on trades above a few hundred XLM. Its Blend pool often has little USDC left to lend, so a leveraged long may stop there. The dry run says so before you sign.

## Proof on Testnet

| What | Transactions |
| --- | --- |
| Hedge an XLM bag, 5 steps, 3 signatures | [cc72b0eb…](https://stellar.expert/explorer/testnet/tx/cc72b0ebd0762123199428c0638b3dde78ff74853f11c8b9a512f278496245dd) · [33b0f9a9…](https://stellar.expert/explorer/testnet/tx/33b0f9a97fd6bb908af110c3442ac75a792ebdf1551469ba18d38dde1a3415e7) · [3fc9ff6c…](https://stellar.expert/explorer/testnet/tx/3fc9ff6cdf09eda600c7ade6fc695f488b54a629e1d32e777a7666f041cac4a4) |
| Repay that loan in full | [7a6cabff…](https://stellar.expert/explorer/testnet/tx/7a6cabffe86bfe75d61d0a055d4f57843e1d15435a25cbb25d43940574b86d4a) |
| Looped XLM long on Blend | [51c56929…](https://stellar.expert/explorer/testnet/tx/51c56929ec51a7301ae6cd5d905498ac64a5dd68cb126e599a4ad8c3600ed841) · [2e4bfa85…](https://stellar.expert/explorer/testnet/tx/2e4bfa852c776c5aa3aa2b3b00eab771a3040169aa3fce374430a072e4782275) · [0c3c0b6d…](https://stellar.expert/explorer/testnet/tx/0c3c0b6dd59c19bac5f7f492cb2d66c3556e2c9465c6f539f09cb0245b0b286d) |
| Delta-neutral LP | [3f273041…](https://stellar.expert/explorer/testnet/tx/3f273041519757da543b3abe927b4902321efae019468705b363e97ed1a603b4) · [7812930b…](https://stellar.expert/explorer/testnet/tx/7812930b5fb38b9e47eae7170117e31687a4c49df43082acd2ca21481acbd3b4) |
| Repay and withdraw everything | [575b60a3…](https://stellar.expert/explorer/testnet/tx/575b60a3e00176365b3838da294ce92c5016e1d1b66ed91a76a292c12a8316a0) · [1ed650cc…](https://stellar.expert/explorer/testnet/tx/1ed650cc25805f4431d92c094cea3ccce30a3b45c5123bfca72f7d54cbbcda59) |

Contracts used: Blend’s TestnetV2 pool [`CCEBVDYM…QH44HGF`](https://stellar.expert/explorer/testnet/contract/CCEBVDYM32YNYCVNRXQKDFFPISJJCV557CDZEIRBEE4NCV4KHPQ44HGF) and its USDC, issued by `GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56`. More hashes are in the [backend notes](docs/backend-status.md) (Vietnamese).

## How it works

```
sentence ─▶ /api/canvas ─▶ DeepSeek ─▶ typed blocks ─▶ checks ─▶ diagram
                                                                   │
                      Stellar prices, Blend rates ─▶ simulation ◀──┤
                                                                   ▼
              your wallet signs ◀─ review ◀─ transaction built from the diagram
                      │
                      ▼
               Stellar Testnet ─▶ receipt read back from the ledger
```

| Path | Role |
| --- | --- |
| [`src/lib/canvas`](src/lib/canvas) | Prompt, block schema, formula parser, checks on what the model returns |
| [`src/lib/sim`](src/lib/sim) | Strategy graph, profit and loss, liquidation price, demo runs |
| [`src/lib/settlement`](src/lib/settlement) | Builds, reviews, submits and reconciles Testnet transactions |
| [`src/lib/exit`](src/lib/exit) | How much of a token can be sold, and at what cost |
| [`src/lib/market`](src/lib/market), [`trade`](src/lib/trade) | Live reads from Horizon, Stellar RPC and Blend |
| [`src/components/canvas`](src/components/canvas) | The canvas, chat and strategy blocks |

**Signing rules.** Testnet only. What is sent must match what was reviewed. The hash is stored before sending, and nothing can be signed again while a result is unknown. Amounts are integers, never floats. Reloading keeps receipts and progress.

**What the model sees.** The request, the last four exchanges, the blocks on the canvas, sizes of open positions and progress. Wallet addresses are replaced in the browser and never sent. Do not type private data into the chat.

Everything happens on one screen. `/portfolio` opens over it. More detail: [how a sentence becomes an interface](docs/generative-ui.md), [the demo wallet](docs/demo-wallet.md) and [what the tests cover](docs/verification.md).

## Tests

```sh
npm run verify      # types, lint, unit tests, build
npm run test:e2e    # Chrome, no network writes
LIVE_STELLAR_TESTNET=1 npm run test:e2e -- e2e/trial.spec.ts   # signs on Testnet with a throwaway wallet
```

## Settings

Everything is optional. The full list is in [.env.example](.env.example).

| Variable | Default | Effect |
| --- | --- | --- |
| `DEEPSEEK_API_KEY` | none | Turns on free-form chat. Server only |
| `DANEON_AI_DAILY` | 400 | Paid AI questions per day, all visitors together. `0` turns them off |
| `DANEON_AI_DAILY_PER_VISITOR` | 40 | Per address, and at most 8 a minute |
| `DANEON_TESTNET_WRITES` | on | `off` disables signing |
| `DANEON_DEFAULT_LOCALE` | `en` with `npm run demo` | `vi` for Vietnamese. The globe button switches at any time |
| `PORT`, `HOST` | 3401, 127.0.0.1 | Where `npm run demo` listens |

**Hosting.** Signing needs HTTPS. Limits are counted in memory, so run a single long-lived instance: a restart or a second copy counts from zero. Set `DANEON_AI_DAILY` to what you can afford, since one question can use two model calls, and keep little credit on that DeepSeek account.

## Earlier work

DaNeon began as our own project for another chain, started on 4 December 2026. The name, the idea of planning by chat and several patterns come from it, and parts were adapted: the chat pane, the DeepSeek adapter, and the demo wallet’s ledger and runner. The [reuse map](docs/reuse-map.md) lists them. This repository was started on 23 December 2026. Everything that touches Stellar was written for it: strategy graph, simulation, market reads, transaction building, signing and positions.

## License

[MIT](LICENSE). Dependencies, fonts and models keep their own licenses.
