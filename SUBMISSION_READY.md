# ETHGlobal Agentic Markets: Submission Packet (`AegisMM`)

## 1. ETHGlobal Portal Fields (Copy-Paste Ready)

- **Project Name:** `AegisMM`
- **Short Tagline:** `Risk-governed agent execution: ENS-held risk policy, Uniswap v3 pre-trade guardrails, and a sequenced Hedera HCS audit trail that exposes withheld trades.`
- **GitHub Repository:** `https://github.com/alphonshhhomenicmtu/aegismm-agentic-markets`
- **Live Demo URL:** `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/` (HTTP 200 on 2026-12-01)
- **Architecture Deck (10-Slide 16:9 PDF):** `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf` (HTTP 200 on 2026-12-01)
- **Demo Video URL (YouTube, 2m 15s, 1080p):** `https://www.youtube.com/watch?v=u7LpbzdVYrQ` (oEmbed HTTP 200 on 2026-12-01). The video walks through the Web Console and the test suite; it does not show a public testnet broadcast.
- **Demo Video Mirror (Google Drive Public):** `https://drive.google.com/file/d/1oeEA5V37RzrDAcLSewj4DJclGp8XveF3/view?usp=sharing`
- **Uniswap Builder Feedback:** [`FEEDBACK.md`](./FEEDBACK.md)
- **Selected Partner Prizes (Up to 3):**
  1. **Hedera** ($15,000 pool)
  2. **Uniswap** ($5,000 pool)
  3. **ENS** ($5,000 pool)

### Project Description
Autonomous trading agents are starting to move real capital, but most run without verifiable pre-trade limits and keep logs they can edit or leave out. **AegisMM** binds each agent's identity, risk policy, DEX execution, and audit trail into one deterministic loop. It is a risk-governed single-hop executor with inventory-aware sizing, not an LP manager or a multi-pool arbitrage router.

1. **ENS policy and identity (`ViemEnsAgentRegistry` / `MockEnsAgentRegistry`):** Reads the agent's text records: `agent.status`, `agent.maxSlippageBps`, `agent.maxTradeUsd`, `agent.maxTwapDeviationBps`, `agent.maxOracleAgeSec`, `agent.maxInventoryShareBps`, `agent.allowedPairs`, `agent.hederaTopicId`, and optional `agent.hederaAccountId`. Setting `agent.status` to `revoked` or `paused` is a one-transaction kill switch with no redeploy. A name without `agent.hederaTopicId` is refused, never traded on defaults.
2. **Deterministic risk engine (`evaluateTradePolicy` / `AgentMarketEngine`):** Five pre-trade circuit breakers, all fail-closed: flash-crash TWAP deviation, stale or future-dated oracle, slippage ceiling, ENS policy revocation, and inventory skew cap (rebalancing trades are always allowed).
3. **Uniswap v3 execution (`createUniswapV3PoolModel` / `SepoliaLiveExecutor`):** Rebuilds `@uniswap/v3-sdk` `Pool` state, quotes on Sepolia QuoterV2 `0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3`, derives `minAmountOut` from the ENS slippage ceiling, and swaps with `exactInputSingle` on SwapRouter02 `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E`. Uniswap v4 is roadmap only (see section 4).
4. **Hedera HCS audit integrity (`SequencedAuditLog` / `verifyAuditTrail` / `HederaMirrorReader`):** The engine commits a `TRADE_INTENT` to HCS before quoting, then a `SWAP_EXECUTED` or `RISK_VETOED` outcome that references it. Every message carries a per-agent `agentSeq`, the previous message's commitment, and a SHA-256 commitment over the canonical payload. An independent verifier reads the Mirror Node and flags edited payloads, sequence gaps, intents with no outcome, and Sepolia swaps from the agent wallet that never reached HCS.
5. **Live publishers (`SepoliaLiveExecutor` / `HederaLiveHcs`):** Both default to dry-run. Broadcasting needs `DRY_RUN=false` plus `RPC_URL`/`PRIVATE_KEY` or `HEDERA_OPERATOR_ID`/`HEDERA_OPERATOR_KEY`. `tests/liveExecution.test.ts` covers them with a mocked viem transport and an injected HCS submitter; no public transaction has been sent yet.

### Live vs. Simulated

| Component | Status |
| --- | --- |
| Web Console, deck PDF, demo video | Live (HTTP 200 on 2026-12-01) |
| ENS text-record reads (Mainnet or Sepolia) | Live read from the browser |
| Hedera Testnet Mirror Node reads and trail verification | Live read from the browser |
| Policy engine, breakers, audit-trail verifier | Real code, shared by CLI, tests, and console |
| Uniswap quotes and swaps inside the console | Simulated Uniswap v3 quote model, nothing broadcast |
| Sepolia swap and Hedera HCS submit | Implemented, mocked in tests, not yet broadcast |
| `agent.aegismm.eth` policy records | Demo record; binding commands in [README.md](./README.md#bind-a-live-ens-agent-sepolia) |

---

## 2. Sponsor-Track Qualification Matrix

| Partner Track | Requirement / Rubric | Implementation Proof (File & Lines) | Test Proof | Judge Demo Flow |
| --- | --- | --- | --- | --- |
| **Hedera ($15,000)** | `@hashgraph/sdk` HCS topic submission + Testnet Mirror Node REST integration | [`src/adapters/hedera.ts#L19-L60`](src/adapters/hedera.ts#L19-L60) (`HederaHcsAuditLog`), [`src/adapters/hederaMirror.ts#L113-L155`](src/adapters/hederaMirror.ts#L113-L155) (`HederaMirrorReader`), [`src/live/hederaLiveHcs.ts`](src/live/hederaLiveHcs.ts) (`HederaLiveHcs`) | `tests/aegismm.test.ts`: Mirror Node base64 decoding; `tests/liveExecution.test.ts`: HCS submit via injected submitter | Paste a topic id and click **Query Live Hedera Testnet Mirror**; the trail is verified in the browser |
| **Hedera ($15,000)** | Tamper and omission evidence for agent decisions | [`src/adapters/auditIntegrity.ts#L67-L141`](src/adapters/auditIntegrity.ts#L67-L141) (`SequencedAuditLog`), [`#L178-L301`](src/adapters/auditIntegrity.ts#L178-L301) (`verifyAuditTrail`), [`src/engine/marketEngine.ts#L222-L363`](src/engine/marketEngine.ts#L222-L363) (`commitIntents`) | `tests/auditIntegrity.test.ts` (11): withheld veto, withheld intent + veto, unreported onchain swap, reverted swap, edited payload, replay, restart, concurrency, Mirror Node round trip | Run any vetoed scenario, then click **Simulate rogue agent: hide the last veto** |
| **Uniswap ($5,000)** | `@uniswap/v3-sdk` and `@uniswap/sdk-core` with Uniswap v3 QuoterV2 / SwapRouter02 | [`src/adapters/uniswap.ts#L247-L298`](src/adapters/uniswap.ts#L247-L298) (`createUniswapV3PoolModel`), [`#L300-L339`](src/adapters/uniswap.ts#L300-L339) (`ReadOnlyUniswapPoolReader`), [`src/live/sepoliaLiveExecutor.ts`](src/live/sepoliaLiveExecutor.ts) (`SepoliaLiveExecutor`) | `tests/aegismm.test.ts`: SDK `Pool` + `Percent`; `tests/liveExecution.test.ts`: QuoterV2 quote and `exactInputSingle` over a mocked transport | Watch the Slippage vs. ENS Ceiling chart while running scenarios |
| **Uniswap ($5,000)** | Pre-trade slippage and TWAP circuit breakers plus the `FEEDBACK.md` deliverable | [`src/adapters/uniswap.ts#L51-L200`](src/adapters/uniswap.ts#L51-L200), [`src/engine/marketEngine.ts#L37-L220`](src/engine/marketEngine.ts#L37-L220), [`FEEDBACK.md`](./FEEDBACK.md) | Scenarios 1 to 3 veto flash crash, stale oracle, and 115 bps slippage before any swap | Click **Baseline: Normal Swap**, then **1. Flash-Crash** and **3. Slippage Ceiling Block** |
| **ENS ($5,000)** | `viem` ENS address + text-record policy resolution (Mainnet/Sepolia) | [`src/adapters/ens.ts#L18-L132`](src/adapters/ens.ts#L18-L132) (`ENS_TEXT_KEYS`, `parseAgentPolicyFromRecords`), [`#L219-L293`](src/adapters/ens.ts#L219-L293) (`ViemEnsAgentRegistry.readAgentRecords`, `FallbackEnsAgentRegistry`) | 7 ENS parsing, validation, and RPC fallback tests | Pick a network, enter any name, click **Read Live ENS**; the console lists every `agent.*` record found. `vitalik.eth` resolves but is refused because it has no `agent.hederaTopicId`. |
| **ENS ($5,000)** | Decentralized kill switch via `agent.status` | [`src/engine/marketEngine.ts#L113-L127`](src/engine/marketEngine.ts#L113-L127) (`revoked` / `paused` guards) | Scenarios 4 and 4b veto on `revoked` and `paused` | Click **Revoke ENS Policy** or **4. ENS Policy Revocation** |

---

## 3. Explicit AI-Tool Disclosure

In accordance with ETHGlobal hackathon rules:
- AI coding assistants (LLM-assisted TypeScript/React refactoring, Vitest test generation, and ffmpeg/Python demo-video scripting) were used as developer productivity tools.
- Architecture decisions, ENS policy schemas, Uniswap slippage and TWAP math, Hedera HCS commitment hashing, the audit-integrity model, and the Vitest suite were checked against this repo. The verification below was rerun on 2026-12-01.

---

## 4. Uniswap v4 Roadmap (Not Yet Built)

- A `beforeSwap` hook on the Sepolia v4 `PoolManager` (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`) that checks the same ENS policy on chain, so the guardrails hold even if the offchain agent is bypassed.
- The hook would emit the intent commitment as an event, binding the swap and the HCS `TRADE_INTENT` in the same transaction.

---

## 5. Verification (2026-12-01)

- `npm run typecheck`: **PASS**
- `npm run build:all`: **PASS** (TypeScript + Vite Web Console, 0 warnings)
- `npm test`: **80/80 PASS**, Vitest 3.2.7
  - `tests/aegismm.test.ts` (28): ENS policy parsing and revocation, Uniswap v3 SDK slippage and TWAP math, 4-scenario stress lab, HCS SHA-256 commitments.
  - `tests/redteam.test.ts` (28): fail-closed market data, malformed oracle, price, and size input, inventory skew cap, swap-revert auditing, circuit-breaker recovery.
  - `tests/auditIntegrity.test.ts` (11): intent-before-outcome sequencing, withheld veto, withheld intent and veto pair, unreported onchain swap, reverted swap reconciliation, edited payload, replay, restart resume, concurrent publishes, Mirror Node round trip.
  - `tests/liveExecution.test.ts` (13): dry-run gates, Sepolia QuoterV2 / SwapRouter02 calls over a mocked viem transport, Hedera HCS submit through an injected submitter. No public transaction is sent.
- `gitleaks detect --no-git`: **0 leaks found**
- Live Web Console, deck PDF, and YouTube oEmbed: **HTTP 200**
