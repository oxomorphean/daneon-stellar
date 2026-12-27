# Earlier payout exercise

The first Testnet proof: two DUSD payments in one transaction. The app no longer links to it. `/payments` and `/testnet` still open by address, and their recorded receipts stay in [the verification notes](verification.md).

## Separate payout exercise

[Open the payout sample](http://127.0.0.1:3401/payments) to try the earlier two-recipient demonstration. It has a separate draft and AI classifier. No generated strategy can be passed into the Testnet signer.

The sample opens with a 1,000 DUSD wallet. An can receive 500. Bình can receive 250 of the requested 300. The two payments share one transaction, so both are on hold. Try **What if Bình gets 250?** to compare the revised total of 750 with the original request. Applying a draft never sends money.

![Sample payout plan with Bình 50 DUSD over the limit](screens/sample.png)

[Mobile layout](screens/sample-390.png) · [Successful Testnet receipt](screens/verified-6394172.png) · [Failed Testnet receipt](screens/verified-6393971.png)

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

Set server variables in `.env.local` using [the example](../.env.example). Use a chat completions endpoint that accepts strict JSON schema output. `DANEON_AI_ENDPOINT` is the full endpoint URL. Set `DANEON_AI_MODEL` to the model identifier. A non-loopback endpoint requires HTTPS and `DANEON_AI_KEY`. The key stays server-side. A remote provider may retain questions or charge for requests. No remote provider is configured by default.
