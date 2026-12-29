# DaNeon Stellar

**Say what you hold and how much you can lose. Get a plan to sell it on Stellar, built as a working interface.**

**Try it now: [daneon-stellar.vercel.app](https://daneon-stellar.vercel.app)**. The AI chat is on, and there is nothing to install.

Tokens are easy to buy on Stellar and can be hard to leave. On 29 December 2026 we asked Mainnet what selling 10,000 USDC worth of each of the 19 tokens DaNeon lists would bring, on Stellar’s own exchange and on Aquarius. **On 8 of them, more than 1% was lost even at the better of the two.** Selling 1 BTC in one go returned 22,617 USDC, less than half of its price. [All 19 results](docs/exit-survey.md), and the script to run it again.

Type *“Exit 1 BTC, 3% loss at most”*:

![The words of a sentence turn into an interface. Then the same sentence is asked for real and becomes a signed exit: sell 0.0358 BTC now, offer the other 0.9642, and the ledger refuses to sell it all at once](docs/screens/exit.gif)

1. **See the edge.** Every size is a real quote. 0.0358 BTC loses 3%, and 0.1 already loses 7%. The same sale is quoted on Aquarius, and when Aquarius pays more, the answer says so.
2. **Say what you want and the layout follows.** *“I must be out today”* brings every way out right now, *“no rush”* spreads the sale over days, *“not sure”* puts selling and holding side by side. Your sentence stays on top: a word leads to its control, and a slider rewrites the sentence.
3. **Sign once.** One transaction sells what fits and offers the rest. Your loss limit is written into it, so at a worse price the Stellar ledger refuses both orders. **Try selling it all** shows that refusal on the ledger.

Testnet has no BTC and nobody to buy it. DaNeon issues test copies there and offers to buy them at the prices and depth Mainnet just quoted. The transaction and its receipt are real. The tokens are not. (The animation skips the waiting, about 30 seconds in all.)

**The same canvas does more.** Describe a strategy and it becomes a live diagram: where each token goes, profit and loss at every price, the health factor and the price that liquidates it. Change it by chat or by dragging, dry-run it, then sign it on Testnet and close the position again.

![A hedged XLM bag, signed on Testnet from the diagram](docs/screens/en-signed.png)

**Who it is for:** people who hold tokens on Stellar and need to know what leaving, borrowing or hedging will cost before they do it.

![The same 1 BTC laid out twice: every way out today, and a sale spread over days](docs/screens/en-layouts.png)

**What is different:** the AI builds the interface, not the numbers. It picks and arranges blocks and the parts inside them, has to quote the words that made it choose, and writes small calculators when no block fits. Prices, amounts, risk and transactions come from code that reads Stellar. A strategy meant to gain from a fall is checked against those numbers before it is shown.

![One question becomes a strategy with its risk worked out](docs/screens/en-asked.png)

## How to run

Node 22.12+, 24 or 26+. No wallet, account or key is needed.

```sh
npm ci
npm run demo
```

Open <http://127.0.0.1:3401>. Chrome is the tested browser.

To turn on free-form chat, copy `.env.example` to `.env.local`, set `DEEPSEEK_API_KEY` and run the second command again. Without a key the samples, live quotes and Testnet signing all work, and the chat understands a few fixed kinds of request.

## Try it in three minutes

1. The page opens by showing how it works: a sentence is typed, and its words turn into the parts of an interface. Choose **Exit BTC** in the chat on the right: it is asked for you and the interface is built from live quotes.
2. Choose the suggestions above the input: **What if I must be out today?**, then **What about the rest?** Each one lays the same exit out again. Choose a highlighted word to reach its control, or drag a slider and watch the sentence change.
3. **Sign for real on Testnet**. The market is copied in three steps, shown as they finish, in 15 to 30 seconds. Then **Try selling it all** and **Sign**. Both links open the transaction: one refused, one with two operations and one signature. If you connected Varial on Testnet first, it opens its own popup for each signature. Otherwise a throwaway wallet signs in the tab.
4. Choose the logo to go home, then **XLM hedge**, then **Sign for real on Testnet**. It opens a throwaway wallet with 10,000 test XLM from Friendbot, reads Testnet prices and prepares the first signature. The key stays in the tab and is gone on reload.
5. **Sign** three times: a swap, a Blend deposit with a loan against it, and a second swap. Every step links to its transaction.
6. Under **Details**, **Dry run** checks Testnet prices, liquidity and limits without signing, and **Step by step** signs one step at a time.
7. **Positions** reads the loan back from the network. Repay **All**, then withdraw.
8. Start over with **BTC / ETH basket**. Drag a price under **Scenario** and watch the health factor. **Details** opens the profit curve and the stress test.
9. On the [live site](https://daneon-stellar.vercel.app), or with your own DeepSeek key, ask *“I think XLM will fall. I have 1,000 USDC, what can I do?”*, then *“safer”*, or *“Rescue a loan, 20,000 XLM collateral, 1,300 USDC debt”*. **Sign for real on Testnet** works on the first one too. Friendbot gives XLM only, so the throwaway wallet swaps some for USDC first. Testnet sells little USDC, so the app names the most it can sign and one button lowers the capital to it.

## What is real and what is not

| | |
| --- | --- |
| **Signed on Testnet** | Swaps, limit orders, payments, pool deposits and exits, Blend deposits, loans, repayments and withdrawals. XLM and USDC only |
| **Signed on Testnet, against a copied market** | The exit of any listed token. The test token, the test USDC and the offers that buy it come from throwaway keys made in your tab. With a wallet connected, that wallet holds the tokens and signs. Their prices follow the Mainnet quotes for the sizes shown, and prices between two sizes are averaged |
| **Live Mainnet data, read only** | Prices, candles, order books, routes, Aquarius quotes for an exit, Blend rates and any public address you paste. [How fresh each one is](docs/generative-ui.md#how-fresh-the-figures-are) |
| **Simulated** | Swap tickets and strategies with another token, such as BTC or AQUA, run in a local demo wallet at live quotes. A demo order does not move the market |
| **Estimated** | The days a waiting order needs. It is the average trading of the last 30 days, as if every trade bought from you, so expect longer |
| **Not built** | Mainnet signing, selling through Aquarius (it is quoted to compare, not signed), quotes from other venues such as Soroswap, redeeming a token with its issuer, and our own contract. The ledger already enforces the loss limit, so DaNeon calls Blend and Stellar’s own exchange and pools |
| **Not tested** | The real Varial extension. Browser tests answer in its place, and the throwaway wallet signs for real |

Testnet prices differ from Mainnet, and the small XLM/USDC market we keep there moves on trades above a few hundred XLM. Its Blend pool often has little USDC left to lend, so a leveraged long may stop there. The dry run says so before you sign. A throwaway wallet buys at most half of the USDC on sale near the best price, so the next visitor finds some too.

## Proof on Testnet

| What | Transactions |
| --- | --- |
| Exit 1 BTC at 3%: sell 0.0358 and offer 0.9642, one signature (the animation) | [d531f412…](https://stellar.expert/explorer/testnet/tx/d531f412407d3698f4586d8552df24fbf37854d2ba47a7020c78ee5dd4416c03) |
| Selling the whole 1 BTC at the same limit, **refused** | [f82a32e8…](https://stellar.expert/explorer/testnet/tx/f82a32e8f2504b21deb6386d9823fc0e4821490ff5cbd1326ab6c19c584752fe) |
| The same exit through a connected wallet, with a test key standing in for Varial | [f52728a1…](https://stellar.expert/explorer/testnet/tx/f52728a157842273b5ec2035b8010c8193a076777730450ea1e893b18d48eae8) |
| Exit 10,000 USDY at 1%: sell 250 and offer 9,750 | [6fcdd827…](https://stellar.expert/explorer/testnet/tx/6fcdd827e022975baee198bb8bec63122efeb435060a26c5285eaf0557b209ae) |
| The same a day earlier: sell 1,500 and offer 8,500 | [9e800e0d…](https://stellar.expert/explorer/testnet/tx/9e800e0da4ff28b3fc8e7a5b9b17951fed5119790716ab8a035ab19d84157dde) · [50d2d45e…](https://stellar.expert/explorer/testnet/tx/50d2d45ed48de8d3fe3f51aa0479044bac54d6144c82d6ca109846b54ed75756) |
| Selling all 10,000 USDY at the same limit, **refused** | [88dcea40…](https://stellar.expert/explorer/testnet/tx/88dcea40ba39716dcbf3d8850b7f7cdc3618aa39fdd723206657c8462b375a73) · [15567c61…](https://stellar.expert/explorer/testnet/tx/15567c61bf503553fa1b896bec71aa9cc56d0d98ea2527c2848d6b3a5eaa345d) · [b1fc283f…](https://stellar.expert/explorer/testnet/tx/b1fc283f4e310d1f50f1511680370953c94b9f3bf065731ebd3896b8d2ba6570) |
| Exit 1 BTC at 1%, and 200,000 BLND at 2% | [a0dd29c8…](https://stellar.expert/explorer/testnet/tx/a0dd29c842269d6357ba9bba793152eeb3ae006ebcc07061cb0a9d76d6cd5fc7) · [7c3a69e8…](https://stellar.expert/explorer/testnet/tx/7c3a69e8e5a3cd373f4fdcc36a5dda9b6127ebf4b9ca566ded9455da0627271f) |
| Hedge an XLM bag, 5 steps, 3 signatures (the picture) | [0a742cd1…](https://stellar.expert/explorer/testnet/tx/0a742cd1596e2724988a775ca8787b31e6a7a36d7d1e5d2dac6fb15fafc70874) · [786e4867…](https://stellar.expert/explorer/testnet/tx/786e48674f6d776184dab57b7b087d5a3dee5743e4ce80a4f5183b293b0438e9) · [e2ebb32a…](https://stellar.expert/explorer/testnet/tx/e2ebb32aa170922dcff508bf14465dd54bc4392cbae02d8246d8c79595079ced) |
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
| [`src/lib/exit`](src/lib/exit) | How much of a token can be sold, at what cost, what to do with the rest, and the market copied to Testnet |
| [`src/lib/market`](src/lib/market), [`trade`](src/lib/trade) | Live reads from Horizon, Stellar RPC, Blend and Aquarius |
| [`src/components/canvas`](src/components/canvas) | The canvas, chat and strategy blocks |

**Signing rules.** Testnet only. What is sent must match what was reviewed. The hash is stored before sending, and nothing can be signed again while a result is unknown. Amounts are integers, never floats. Reloading keeps receipts and progress.

**What the model sees.** The request, the last four exchanges, the blocks on the canvas, sizes of open positions and progress. Wallet addresses are replaced in the browser and never sent. Do not type private data into the chat.

Everything happens on one screen. `/portfolio` opens over it. More detail: [how a sentence becomes an interface](docs/generative-ui.md), [the demo wallet](docs/demo-wallet.md) and [what the tests cover](docs/verification.md).

## Tests

```sh
npm run verify      # types, lint, unit tests, build
npm run test:e2e    # Chrome, no network writes
LIVE_STELLAR_TESTNET=1 npm run test:e2e -- e2e/trial.spec.ts   # signs on Testnet with a throwaway wallet
node --import tsx scripts/exit-proof.ts --confirm-testnet BTC 1 3   # any token, amount and loss limit, without a browser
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

**Hosting.** Signing needs HTTPS. Limits are counted in memory, so run a single long-lived instance: a restart or a second copy counts from zero. The live site runs on Vercel, where that can happen, so the credit on its DeepSeek account is the real limit. Set `DANEON_AI_DAILY` to what you can afford, since one question can use two model calls, and keep little credit on that DeepSeek account.

## Earlier work

DaNeon began as our own project for another chain, started on 4 December 2026. The name, the idea of planning by chat and several patterns come from it, and parts were adapted: the chat pane, the DeepSeek adapter, and the demo wallet’s ledger and runner. The [reuse map](docs/reuse-map.md) lists them. This repository was started on 23 December 2026. Everything that touches Stellar was written for it: strategy graph, simulation, market reads, transaction building, signing and positions.

## License

[MIT](LICENSE). Dependencies, fonts and models keep their own licenses.
