# ETHGlobal Agentic Markets — Submission Packet (`AegisMM`)

## 1. ETHGlobal Portal Fields (Copy-Paste Ready)

- **Project Name:** `AegisMM`
- **Short Tagline:** `ENS-governed autonomous market-making and arbitrage agents settling on Uniswap with Hedera HCS SHA-256 verifiable audit trails.`
- **GitHub Repository:** `https://github.com/alphonshhhomenicmtu/aegismm-agentic-markets`
- **Live Demo URL:** `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/`
- **Architecture Deck (10-Slide 16:9 PDF):** `https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf`
- **Demo Video URL (YouTube Public, 2m 15s, 1080p):** `https://www.youtube.com/watch?v=u7LpbzdVYrQ` (`https://youtu.be/u7LpbzdVYrQ`)
- **Demo Video Mirror (Google Drive Public):** `https://drive.google.com/file/d/1oeEA5V37RzrDAcLSewj4DJclGp8XveF3/view?usp=sharing`
- **Selected Partner Prizes (Up to 3):**
  1. **Hedera** ($15,000 pool)
  2. **Uniswap** ($5,000 pool)
  3. **ENS** ($5,000 pool)

### Project Description
Autonomous AI trading agents are deploying real capital across DeFi, yet most operate without verifiable pre-trade risk guardrails or tamper-proof post-trade audit trails. **AegisMM** binds every agent's identity, risk policy, DEX execution, and consensus audit log into one deterministic loop:

1. **ENS Policy & Identity Layer (`ViemEnsAgentRegistry` / `MockEnsAgentRegistry`):** Resolves `agent.aegismm.eth` text records (`agent.status`, `agent.maxSlippageBps`, `agent.maxTradeUsd`, `agent.maxTwapDeviationBps`, `agent.maxOracleAgeSec`, `agent.allowedPairs`, `agent.hederaTopicId`). Flipping `agent.status=revoked` acts as an instant, zero-redeploy decentralized kill switch.
2. **Uniswap v3/v4 Execution & Deterministic Risk Engine (`AgentMarketEngine` / `UniswapMath`):** Quotes swaps, computes `minAmountOut` from the ENS slippage ceiling, and enforces four deterministic pre-trade circuit breakers: flash-crash TWAP deviation, stale oracle age, slippage ceiling, and ENS policy revocation.
3. **Hedera Consensus Service (HCS) Audit & Reputation (`HederaHcsAdapter` / `HederaMirrorReader`):** Canonicalizes every `SWAP_EXECUTED` and `RISK_VETOED` decision, seals it with SHA-256 (`verifyDecisionCommitment`), submits to Hedera HCS, and computes a live verifiable agent reputation score from Hedera Mirror Node messages.

---

## 2. Explicit AI-Tool Disclosure

In accordance with ETHGlobal hackathon rules:
- AI coding assistants (LLM-assisted TypeScript/React refactoring, Vitest test generation, and ffmpeg/Python demo-video scripting) were used as developer productivity tools.
- All architecture decisions, ENS policy schemas, Uniswap slippage/TWAP circuit-breaker math, Hedera HCS commitment hashing, live browser QA, and all 25/25 Vitest assertions were reviewed, executed, and verified by the human builder.

---

## 3. Partner Track Checklists

### Hedera ($15,000)
- [x] Uses `@hashgraph/sdk` (`^2.81.0`) for HCS topic submission (`HederaHcsAdapter`) and Hedera Testnet Mirror Node REST API (`https://testnet.mirrornode.hedera.com/api/v1`) via `HederaMirrorReader`.
- [x] Canonical SHA-256 commitment hashing (`verifyDecisionCommitment`) verified in-browser in the Web Console (`SHA-256 Verified`) and in `tests/aegismm.test.ts`.
- [x] Live reputation scoring (`computeAgentReputation`) derived deterministically from HCS `SWAP_EXECUTED` and `RISK_VETOED` records.

### Uniswap ($5,000)
- [x] Uses `@uniswap/v3-sdk` (`^3.31.11`) and `@uniswap/sdk-core` (`^7.22.0`) alongside deterministic `minAmountOut`, `sqrtPriceX96`, price impact, and TWAP deviation math (`src/uniswap/`).
- [x] Enforces pre-trade slippage ceiling (`50 bps`) and TWAP flash-crash circuit breaker (`250 bps`) before any swap reaches Uniswap.
- [x] Live Web Console plots real-time execution slippage against the ENS ceiling and tracks vault inventory skew (`WETH / USDC`).

### ENS ($5,000)
- [x] Uses `viem` (`^2.40.0`) ENS resolution (`ViemEnsAgentRegistry`) supporting live Ethereum Mainnet / Sepolia ENS lookups directly from the Web Console (`Read Live ENS`).
- [x] Uses ENS text records (`agent.maxSlippageBps`, `agent.maxTradeUsd`, `agent.maxTwapDeviationBps`, `agent.maxOracleAgeSec`, `agent.allowedPairs`, `agent.hederaTopicId`, `agent.status`) as a decentralized agent risk policy & cross-chain audit pointer.
- [x] Instant `agent.status=revoked` kill-switch tested in both Vitest (Scenario 4) and the live Web Console.

---

## 4. Verification Summary

- `npm run typecheck`: **PASS**
- `npm run build:all`: **PASS**
- `npm test`: **25/25 PASS** (`tests/aegismm.test.ts`)
- Live Web Console headless Chrome QA (`1920x1080`, 5 screenshots in `docs/screenshots/`): **0 console errors, 0 page errors, 0 CJK, 0 overlap**
- YouTube oEmbed check: **HTTP 200** (`https://www.youtube.com/watch?v=u7LpbzdVYrQ`)
