# Reuse map

DaNeon began as our own project for another chain. These parts were adapted from it. Its Solana wallet, network calls, transaction building and signing were not.

| Original DaNeon source | In this repository |
| --- | --- |
| `components/workbench/right/RightSidebar.tsx`, `RightAiChatPane.tsx` | The chat: recent turns, suggestions, Enter and Shift+Enter, stop, and one request at a time. [Chat.tsx](../src/components/canvas/Chat.tsx) |
| `lib/genui/assistant-starters.ts`, `planner-context.ts` | Bilingual suggestions, and the current blocks as context for an edit |
| `lib/i18n.tsx` | Vietnamese and English copy. [language.tsx](../src/lib/language.tsx) |
| `app/api/whiteboard-plan/route.ts` | Same-origin, size-limited streaming of one JSON event per line. [route.ts](../src/app/api/canvas/route.ts) |
| `lib/strategy-ir/llm-translator.ts` | DeepSeek chat completions with server-only settings and errors that hide provider text. [deepseek.ts](../src/lib/canvas/deepseek.ts) |
| `lib/agent-genui.ts`, `components/genui/DynamicGenUiRenderer.tsx` | The idea that the model picks from a fixed list and the app draws the controls |
| `panels/execution/ExecutionFlowPanel.tsx`, `lib/strategy-runs.ts` | Dry run, step by step, batch and resume |
| `panels/portfolio/PortfolioPanel.tsx`, `lib/demo/receipt.ts` | Receipts and the portfolio |
| `lib/demo/run.ts`, `inventory.ts`, `settle.ts`, `reconcile.ts`, `stored-runs.ts` | The [demo wallet](demo-wallet.md) |
