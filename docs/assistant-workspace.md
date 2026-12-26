# Stellar assistant workspace

> Layout update: the request bar now sits above the diagram in a single column, and the conversation appears above the bar. Behavior and trust boundaries below still apply. White is the canvas. Flame, amber and sun mark money and the main action. Red marks a problem.

## Scope and acceptance

The previous Stellar home placed a single prompt above a sample and opened historical results automatically. This iteration moves the conversation to the right of the editable diagram. Vietnamese and English share the same draft. The initial page shows where a budget goes. History is opt-in. The user can request a diagram, adjust a branch, ask a follow-up, stop generation and switch language. A stale answer, unsupported action, invalid graph or provider error leaves the last verified drawing intact.

The home, chat, widgets and translation provider are client views. The strategy API is the boundary for provider settings, public market reads and model access. Keep the existing compiler, exact amount arithmetic, independent evidence validation and payment boundary. Use a dedicated Stellar namespace for preferences. Never import the Solana application at runtime, write its storage, copy its environment into source, or send a wallet, full conversation, or current ledger to a text model. No database migration or signing changes.

## Reading the diagram

Each editable card leads with its funding amount. Only sibling allocations from one parent can be added directly. A conversion shows its output underneath. The ≈ symbol marks a rounded preview. The editor and detail views retain the original precision. Selecting a card highlights its upstream path. Pending quotes use neutral lines. Blocked branches remain dashed and amber.

The initial screen keeps analysis collapsed. **Details** reveals the relevant views. A direct comparison or market question opens the requested view. The assistant can be hidden while presenting on a desktop. A narrow layout puts the composer under the diagram and before suggestions. The header chat button focuses it. **Simulation** explains the execution boundary and links to the separate payout exercise.

## Reuse map

| Original DaNeon source | Adaptation to Stellar |
| --- | --- |
| `components/workbench/right/RightSidebar.tsx`, `RightAiChatPane.tsx` | Two-pane workspace, recent turns, prompt prefill, context-aware follow-ups, Enter and Shift+Enter, stop, in-flight guard and stream cleanup |
| `lib/genui/assistant-starters.ts`, `planner-context.ts` | Bilingual starters and a selected diagram as the source of truth for edits and explanations |
| `lib/i18n.tsx` | Locale context, typed language selection and two-language copy. Separate preference and server-rendered first language |
| `app/api/whiteboard-plan/route.ts` | Same-origin, bounded NDJSON events for trace, result and errors. Stop the reader on cancellation |
| `lib/strategy-ir/llm-translator.ts` | DeepSeek chat completions, server-only settings, JSON output, disabled thinking, bounded responses and errors without provider text |
| `lib/agent-genui.ts`, `components/genui/DynamicGenUiRenderer.tsx` | Local adjustments and questions first, then a validated model graph. The app builds the actual controls from allowlisted steps |
| `panels/execution/ExecutionFlowPanel.tsx`, `lib/strategy-runs.ts` | Shared step and batch control flow, progress, resume and separate dry runs on the diagram |
| `panels/portfolio/PortfolioPanel.tsx`, `lib/demo/receipt.ts` | Reopen a [recorded diagram](../src/components/strategy/DemoReview.tsx) from the portfolio or inspect one completed card. The Stellar view reconstructs affected balances from recorded steps. |
| `lib/demo/run.ts`, `inventory.ts`, `settle.ts`, `reconcile.ts`, `stored-runs.ts` | [Stellar demo ledger](demo-wallet.md) with exact input and output, per-step receipts, validation on reload and an exclusive browser lock |

The Solana wallet, RPC calls, transaction routes, simulation defaults and signing logic are outside this integration. Stellar amounts and issuer checks remain authoritative. The assistant can request fixed read-only operations. It cannot define tools, network destinations, rates, HTML or transaction instructions.

Recognized [wallet and progress questions](../src/lib/demo/questions.ts) are handled locally before model selection. The demo ledger supplies spendable balances. A dry run is labeled separately and expires on changes to the wallet or drawing. Entering other free text may still send that text to the chosen provider.

## Checks

Check an English and Vietnamese creation and follow-up, changing the active graph through the slider first. Cover language changes, clearing a conversation, undo, responsive layout, error recovery, no automatic replay, missing credentials, invalid provider output, duplicate requests, fragmented streaming responses and aborted late results. Verify the isolated production build with Chrome and compare the Solana worktree before and after. Use only a separately authorized credential for a billable smoke test.

## Runtime limits

DeepSeek generation uses [JSON output](https://api-docs.deepseek.com/guides/json_mode/). The server and client both verify the plan. For a natural-language inspection the server requests exactly one [function call](https://api-docs.deepseek.com/guides/tool_calls/) named `inspect_strategy`. Only its topic is accepted. The browser supplies the localized explanation and current amounts. Names, rates, balances and full history are excluded from the context object. The typed question itself goes to the selected provider, so a name written into a question remains visible to it.

The stream reports real processing stages. It never renders partial drafts or hidden model reasoning. Each new message gets a cancellation controller. A trace can update the progress label only. The final result must match the selected engine and request. Aborting a remote call cannot revoke data already sent or guarantee cancellation of a provider charge.

The paid launcher is for a trusted local user. The key remains in the server process. Same-origin checks and a per-process request limit are not account authentication or a shared spending cap. A public demo would need its own credentials, access controls and usage budget. The local demo is independent of the Solana runtime. A shared account still shares its quota.

For rollback, stop only the Stellar process and build the previous source archive in a separate directory. No stored wallet data or database format needs conversion. The language cookie is independent of wallet state.
