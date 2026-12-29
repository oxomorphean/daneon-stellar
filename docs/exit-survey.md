# What it costs to leave

Measured on Stellar Mainnet at 2026-12-29 02:57 UTC, for the 19 tokens DaNeon lists. Each figure is a real quote for selling that much into USDC in one go, against the price of a very small sale. Two places were asked: Stellar’s own exchange with its pools, and Aquarius. The loss is the one where the sale brings most. Splitting a sale between them can bring more, and other venues were not asked. The figures change with the market.

More than 1% is lost on **5 of 19** tokens at 1,000 USDC, **8 of 19** at 10,000 USDC and **12 of 19** at 100,000 USDC. On Stellar’s own exchange alone it would be 6, 10 and 14.

| Token | 1,000 USDC | 10,000 USDC | 100,000 USDC | 10,000 on the exchange | 10,000 on Aquarius |
| --- | ---: | ---: | ---: | ---: | ---: |
| BLND | 0.00% | 63.8% | 94.6% | 70.8% | 63.8% |
| XRF | 8.5% | 56.1% | 92.9% | 97.3% | 56.1% |
| USDZ | 0.08% | 35.8% | 84.7% | 35.8% | no route |
| ETH | 3.1% | 23.3% | 78.5% | 29.1% | 23.3% |
| yBTC | 2.7% | 20.6% | 79.5% | 20.6% | 24.7% |
| VELO | 2.0% | 19.6% | 70.8% | 19.6% | 48.4% |
| BTC | 2.0% | 14.0% | 70.4% | 14.0% | 24.7% |
| SHX | 0.42% | 4.6% | 31.6% | 4.6% | 4.6% |
| USDY | 0.01% | 0.99% | 8.9% | 77.5% | 0.99% |
| AQUA | 0.00% | 0.59% | 1.8% | 0.62% | 0.59% |
| XLM | 0.07% | 0.20% | 0.82% | 0.20% | 0.57% |
| yXLM | 0.07% | 0.20% | 0.98% | 0.20% | 0.76% |
| EURC | 0.00% | 0.08% | 27.7% | 0.08% | 0.71% |
| yUSDC | 0.00% | 0.03% | 0.06% | 0.05% | 0.03% |
| PYUSD | 0.00% | 0.02% | 0.10% | 0.02% | 0.10% |
| CETES | 0.00% | 0.02% | 0.07% | 0.02% | 1.0% |
| TESOURO | 0.00% | 0.02% | 46.3% | 0.02% | 15.1% |
| USTRY | 0.00% | 0.01% | 0.06% | 0.01% | 1.3% |
| USDGLO | 0.00% | 0.00% | 0.00% | 90.8% | 0.00% |

Run it again with `node --import tsx scripts/exit-survey.ts`. The raw figures are in [survey.json](../src/lib/exit/survey.json).
