# ETHGlobal Agentic Markets: Submission Packet (`AegisMM`)

## 1. ETHGlobal Portal Fields (Copy-Paste Ready)

- **Project Name:** `AegisMM`
- **Short Tagline:** `ENS-governed autonomous market-making and arbitrage agents settling on Uniswap with Hedera HCS SHA-256 verifiable audit trails.`
- **GitHub Repository:** `https://github.com/alphonshhhomenicmtu/aegismm-agentic-markets`
- **Live Demo URL:** `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/` (HTTP 200 on 2026-11-27)
- **Architecture Deck (10-Slide 16:9 PDF):** `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf`
- **Demo Video URL (YouTube, 2m 15s, 1080p):** `https://www.youtube.com/watch?v=u7LpbzdVYrQ` (`https://youtu.be/u7LpbzdVYrQ`, oEmbed HTTP 200 on 2026-11-27)
- **Demo Video Mirror (Google Drive Public):** `https://drive.google.com/file/d/1oeEA5V37RzrDAcLSewj4DJclGp8XveF3/view?usp=sharing`
- **Uniswap Builder Feedback:** [`FEEDBACK.md`](./FEEDBACK.md)
- **Selected Partner Prizes (Up to 3):**
  1. **Hedera** ($15,000 pool)
  2. **Uniswap** ($5,000 pool)
  3. **ENS** ($5,000 pool)

### Project Description
Autonomous AI trading agents are deploying real capital across DeFi, yet most operate without verifiable pre-trade risk guardrails or tamper-proof post-trade audit trails. **AegisMM** binds every agent's identity, risk policy, DEX execution, and consensus audit log into one deterministic loop:

1. **ENS Policy & Identity Layer (`ViemEnsAgentRegistry` / `MockEnsAgentRegistry`):** Resolves `agent.aegismm.eth` text records (`agent.status`, `agent.maxSlippageBps`, `agent.maxTradeUsd`, `agent.maxTwapDeviationBps`, `agent.maxOracleAgeSec`, `agent.allowedPairs`, `agent.hederaTopicId`). Flipping `agent.status=revoked` or `paused` acts as an instant, zero-redeploy decentralized kill switch.
2. **Uniswap v3/v4 Execution & Deterministic Risk Engine (`AgentMarketEngine` / `createUniswapV3PoolModel`):** Reconstructs `@uniswap/v3-sdk` `Pool` state, computes `minAmountOut` from the ENS slippage ceiling, and enforces four deterministic pre-trade circuit breakers: flash-crash TWAP deviation, stale oracle age, slippage ceiling, and ENS policy revocation.
3. **Hedera Consensus Service (HCS) Audit & Reputation (`HederaHcsAuditLog` / `HederaMirrorReader`):** Canonicalizes every `SWAP_EXECUTED` and `RISK_VETOED` decision, seals it with SHA-256 (`verifyDecisionCommitment`), submits to Hedera HCS via `@hashgraph/sdk`, and computes a live verifiable agent reputation score from Hedera Mirror Node messages.
4. **Live Sepolia Uniswap V3 + Hedera HCS publishers (`SepoliaLiveExecutor` / `HederaLiveHcs`):** `src/live/sepoliaLiveExecutor.ts` quotes and can broadcast Uniswap V3 `exactInputSingle` through Sepolia SwapRouter02 `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E` (QuoterV2 `0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3`). `src/live/hederaLiveHcs.ts` seals the same decision and can submit it to a Hedera Testnet topic. Both default to dry-run. Broadcast requires `DRY_RUN=false` plus `RPC_URL`/`PRIVATE_KEY` or `HEDERA_OPERATOR_ID`/`HEDERA_OPERATOR_KEY`. `tests/liveExecution.test.ts` covers this with a mocked viem transport and an injected HCS submitter. It does not send a public transaction. `npm run live:dry-run` calls `src/live/runRealTestnetTx.ts` and skips Hedera when no topic is configured.

---

## 2. Sponsor-Track Qualification Matrix

| Partner Track | Requirement / Rubric | Implementation Proof (File & Lines) | Test & Live QA Proof | Judge Demo Flow |
| --- | --- | --- | --- | --- |
| **Hedera ($15,000)** | `@hashgraph/sdk` HCS topic submission + Testnet Mirror Node REST integration | [`src/adapters/hedera.ts#L19-L60`](src/adapters/hedera.ts#L19-L60) (`HederaHcsAuditLog`), [`src/adapters/hederaMirror.ts#L113-L155`](src/adapters/hederaMirror.ts#L113-L155) (`HederaMirrorReader`) | `tests/aegismm.test.ts`: Mirror Node REST base64 decoding + 4 SHA-256 & reputation tests | Click **Query Live Hedera Testnet Mirror** in Web Console |
| **Hedera ($15,000)** | Verifiable agent audit commitments & reputation scoring | [`src/adapters/hederaMirror.ts#L18-L108`](src/adapters/hederaMirror.ts#L18-L108) (`canonicalizeAuditEvent`, `computeDecisionCommitment`, `verifyDecisionCommitment`, `computeAgentReputation`) | Key-order invariance + tamper detection pass in `npm test` | Trigger any scenario -> click **Verify SHA-256** on any HCS record -> badge turns `SHA-256 Verified` |
| **Uniswap ($5,000)** | `@uniswap/v3-sdk`, `@uniswap/sdk-core`, & v3/v4 router/pool integration | [`src/adapters/uniswap.ts#L1-L26`](src/adapters/uniswap.ts#L1-L26), [`#L217-L268`](src/adapters/uniswap.ts#L217-L268) (`createUniswapV3PoolModel`), [`#L270-L310`](src/adapters/uniswap.ts#L270-L310) (`ReadOnlyUniswapPoolReader`) | `tests/aegismm.test.ts`: `@uniswap/v3-sdk` `Pool` + `Percent` test & 9 AMM/TWAP math tests | View live Slippage vs ENS Ceiling chart & Vault Inventory Skew in Web Console |
| **Uniswap ($5,000)** | Pre-trade slippage and TWAP circuit breakers plus the `FEEDBACK.md` deliverable | [`src/adapters/uniswap.ts#L45-L188`](src/adapters/uniswap.ts#L45-L188), [`src/engine/marketEngine.ts#L21-L195`](src/engine/marketEngine.ts#L21-L195), [`FEEDBACK.md`](./FEEDBACK.md) | Scenarios 1, 2, and 3 veto flash-crash, stale oracle, and 120 bps slippage before swap execution | Click **Baseline: Normal Swap**, then **1. Flash-Crash** and **3. Slippage Ceiling Block** |
| **ENS ($5,000)** | Functional `viem` ENS address + text-record policy resolution (Mainnet/Sepolia) | [`src/adapters/ens.ts#L18-L105`](src/adapters/ens.ts#L18-L105) (`ENS_TEXT_KEYS`, `parseAgentPolicyFromRecords`), [`#L192-L299`](src/adapters/ens.ts#L192-L299) (`ViemEnsAgentRegistry`, `FallbackEnsAgentRegistry`) | 7 ENS parsing, validation, and RPC fallback tests in `npm test` | Enter an ENS name (`vitalik.eth`) and click **Read Live ENS** |
| **ENS ($5,000)** | Dynamic decentralized kill-switch via `agent.status` | [`src/engine/marketEngine.ts#L32-L46`](src/engine/marketEngine.ts#L32-L46) (`revoked` / `paused` guards) | Scenarios 4 & 4b verify immediate veto on `revoked` and `paused` | Click **Revoke ENS Policy** or **4. ENS Policy Revocation** -> swap immediately vetoed |

---

## 3. Explicit AI-Tool Disclosure

In accordance with ETHGlobal hackathon rules:
- AI coding assistants (LLM-assisted TypeScript/React refactoring, Vitest test generation, and ffmpeg/Python demo-video scripting) were used as developer productivity tools.
- Architecture decisions, ENS policy schemas, Uniswap slippage and TWAP math, Hedera HCS commitment hashing, and the Vitest suite were checked against this repo. `npm test` on 2026-11-29 is **69/69** (Vitest 3.2.7): 28 in `tests/aegismm.test.ts`, 13 in `tests/liveExecution.test.ts`, and 28 in `tests/redteam.test.ts`. The 13 live-module tests mock Sepolia and Hedera. They do not broadcast a public transaction.

---

## 4. Verification Summary

- `npm run typecheck`: **PASS**
- `npm run build:all`: **PASS** (TypeScript + Vite Web Console)
- `npm test`: **69/69 PASS** on 2026-11-29, Vitest 3.2.7 (`tests/aegismm.test.ts` 28, `tests/liveExecution.test.ts` 13, `tests/redteam.test.ts` 28). Live-module cases use a mocked transport and an injected submitter. They do not broadcast a public Sepolia or Hedera transaction.
- `gitleaks detect --no-git`: **0 leaks found**
- Live Web Console headless Chrome QA (local `web/dist` and live GitHub Pages `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/`): **HTTP 200, 0 console errors, 0 page errors, 0 failed requests**
- Architecture Deck PDF (`https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf`): **HTTP 200**
- YouTube oEmbed check: **HTTP 200** (`https://www.youtube.com/watch?v=u7LpbzdVYrQ`)
