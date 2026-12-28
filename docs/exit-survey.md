# What it costs to leave

Measured on Stellar Mainnet at 2026-12-28 01:43 UTC, for the 19 tokens DaNeon lists. Each figure is a real quote for selling that much into USDC in one go, against the price of a very small sale. It covers Stellar’s own exchange and pools only, and it changes with the market.

More than 1% is lost on **9 of 19** tokens at 1,000 USDC, **10 of 19** at 10,000 USDC and **14 of 19** at 100,000 USDC.

| Token | 1,000 USDC | 10,000 USDC | 100,000 USDC |
| --- | ---: | ---: | ---: |
| XRF | 78.3% | 97.3% | 98.2% |
| USDGLO | 49.7% | 90.9% | 99.0% |
| BLND | 39.3% | 74.5% | 96.6% |
| USDY | 9.3% | 67.0% | 96.7% |
| USDZ | 5.2% | 35.6% | 84.7% |
| ETH | 3.9% | 28.8% | 80.2% |
| yBTC | 2.3% | 20.2% | 96.3% |
| VELO | 2.0% | 19.2% | 70.5% |
| BTC | 2.3% | 14.2% | 70.2% |
| SHX | 0.47% | 4.8% | 31.4% |
| AQUA | 0.84% | 0.84% | 2.4% |
| yXLM | 0.03% | 0.15% | 0.68% |
| XLM | 0.01% | 0.12% | 0.55% |
| EURC | 0.01% | 0.04% | 36.1% |
| yUSDC | 0.00% | 0.04% | 0.18% |
| CETES | 0.00% | 0.03% | 0.08% |
| PYUSD | 0.00% | 0.02% | 4.1% |
| TESOURO | 0.00% | 0.02% | 45.7% |
| USTRY | 0.00% | 0.01% | 0.06% |

Run it again with `node --import tsx scripts/exit-survey.ts`. The raw figures are in [survey.json](../src/lib/exit/survey.json).
