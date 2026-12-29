# How a sentence becomes an interface

The model never writes HTML, code, prices or transactions. It returns typed blocks, one JSON object per line. The app checks each one, computes every figure and draws it.

## From request to block

1. **Browser.** [useCanvas](../src/components/canvas/useCanvas.ts) replaces wallet addresses with short names such as `w1`, then sends the request, the last four exchanges, the current blocks and any selected block or step.
2. **Server.** [/api/canvas](../src/app/api/canvas/route.ts) accepts same-origin requests of up to 600 characters. It refuses secret keys, recovery phrases and addresses, then applies the daily limits.
3. **Model.** [compose.ts](../src/lib/canvas/compose.ts) holds the instructions and reads the DeepSeek answer as it arrives. Each finished object is checked at once, so the first block appears before the answer ends.
4. **Checks.** A block that fails goes back to the model once, with the reason. If it fails again it is left out, and the canvas stays as it was.
5. **Screen.** [blocks.tsx](../src/components/canvas/blocks.tsx) draws the block with live readings. Sliders, drags and edits are local and need no model call.

## Blocks

| Block | Shows |
| --- | --- |
| `strategy` | A diagram of up to nine linked steps, with profit and loss, health, liquidation prices, shocks and signing |
| `loan` | One Blend loan under a price move, and the ways to rescue it |
| `exit`, `compare` | How much of a token can be sold inside a loss limit, for one token or several. `exit` has four parts (sizes, routes, schedule, options). The model picks and orders them, and must quote the words that led it there. [asked.ts](../src/lib/exit/asked.ts) checks the quote. Each sale is quoted on Stellar’s own exchange and on [Aquarius](../src/lib/trade/aquarius.ts) |
| `token`, `market`, `price` | Candles or order book, a ranked table, price history |
| `swap`, `plan` | An order ticket and a payment plan, both ready to sign |
| `rates`, `wallet` | Blend rates, and a read-only look at a public address |
| `tool` | A calculator the model invents when no block fits |

The schemas are in [blocks.ts](../src/lib/canvas/blocks.ts).

## How fresh the figures are

The figures on a block are never frozen at the moment it was drawn.

| Figure | Renewed |
| --- | --- |
| XLM price, and the profit, liquidation price and health factor worked out from it | About every 5 seconds, pushed by [/api/price](../src/app/api/price/route.ts) |
| Exit, comparison and swap quotes, and the prices in the token table | Every 10 seconds |
| Aquarius quotes in an exit or a comparison | Every minute, for the whole sale only, because its public server allows few questions. If it does not answer in 2.5 seconds the rest is shown, and the block says so |
| Order book | Every 5 seconds |
| Blend rates | Every 45 seconds |
| Candles, 24-hour change and volume | Up to 20 minutes late, because the public Horizon server limits these reads |

One server reads for everyone, so more visitors do not mean more reads of the same price. An exit is asked again in full only when the market moved, or after 45 seconds. A price that stops coming stays on screen with its age next to it. A page in the background stops asking, and asks at once when it is back.

## What the checks stop

- **Invented figures.** A sentence that states a number is dropped, unless the person typed it or a block was set to it. Prices and rates come from [named live readings](../src/lib/canvas/blocks.ts), never from the model. A calculator with a price typed from memory is sent back.
- **A sentence that does not match.** The model speaks after its blocks, and the server holds the sentence against them. One that keeps “the rest” when nothing is kept, or says a token has no market, is dropped.
- **Unsafe formulas.** [expr.ts](../src/lib/canvas/expr.ts) parses arithmetic only. A result that ignores its inputs is removed.
- **A strategy that points the wrong way.** One meant to gain from a fall is run against a fall first. “x2” must hold twice the capital, and “100 a week” must budget every week.
- **The wrong token.** If the person named a token, the block must use it.
- **Claims of action.** The model cannot say it signed, closed or repaid anything. Only the person can sign.

Without a DeepSeek key, [local.ts](../src/lib/canvas/local.ts) understands a few fixed kinds of request.

## Limits

A valid block is still one reading of the request, so check the steps before signing. The text typed into the chat goes to DeepSeek. Do not put private data in it.
