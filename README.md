# AegisMM: ENS-Governed Agentic Market Maker

> **Autonomous DeFi market-making and arbitrage agents identified by ENS, guarded before Uniswap v3/v4 execution, and sealed with SHA-256 attestations on Hedera Consensus Service (HCS).**

- **Live Web Console:** https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/ (HTTP 200 on 2026-11-28)
- **Architecture Deck (PDF, 10 Slides):** https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf
- **Demo Video (YouTube, 1080p):** https://www.youtube.com/watch?v=u7LpbzdVYrQ (oEmbed HTTP 200 on 2026-11-28)
- **Demo Video Mirror (Google Drive):** https://drive.google.com/file/d/1oeEA5V37RzrDAcLSewj4DJclGp8XveF3/view?usp=sharing
- **Submission Packet & Sponsor Matrix:** [SUBMISSION_READY.md](./SUBMISSION_READY.md)
- **Uniswap Developer Feedback:** [FEEDBACK.md](./FEEDBACK.md)

---

## Architecture

```text
[1. ENS Discovery & Policy (Sepolia / Mainnet)]
   Resolve agent.aegismm.eth text records:
   agent.status, agent.maxSlippageBps, agent.maxTradeUsd,
   agent.maxTwapDeviationBps, agent.maxOracleAgeSec,
   agent.maxInventoryShareBps, agent.hederaTopicId
          │
          ▼
[2. Deterministic Risk & Policy Engine]  (fail closed on missing/malformed data)
   5 Pre-Trade Circuit Breakers:
   1. Flash-Crash TWAP Deviation   2. Stale / Future-Dated Oracle Reject
   3. Slippage Ceiling Block       4. ENS Policy Revocation
   5. Inventory Skew Cap (rebalancing trades always allowed)
          │
          ▼
[3. Uniswap v3/v4 Execution]
   Compute minAmountOut from ENS maxSlippageBps -> Execute or VETO
          │
          ▼
[4. Hedera HCS Verifiable Audit & Reputation]
   Canonical JSON + SHA-256 commitment -> HCS Topic -> Mirror Node Score
```

---

## Live Console Screenshots (`1920x1080`)

### 1. Command Center & ENS Policy Resolution
![Command Center Baseline](docs/screenshots/01-command-center-baseline.png)

### 2. Uniswap Execution Slippage & Inventory Skew
![Uniswap Slippage & Inventory](docs/screenshots/03-uniswap-slippage-inventory.png)

### 3. ENS Identity & Instant Policy Revocation
![ENS Policy Revocation](docs/screenshots/02-ens-identity-revocation.png)

### 4. 4-Scenario Adversarial Stress Lab
![Adversarial Stress Lab](docs/screenshots/04-stress-lab-4-scenarios.png)

### 5. Hedera HCS SHA-256 Verifiable Audit Stream
![Hedera HCS SHA-256 Audit](docs/screenshots/05-hedera-hcs-sha256-audit.png)

---

## 30-Second Judge Quickstart

```bash
npm install
npm run typecheck
npm run build:all
npm test
npm run live:dry-run
```

`npm test` on 2026-11-29: Vitest 3.2.7, **69 passed / 69** (28 in `tests/aegismm.test.ts` for ENS policy parsing/revocation, Uniswap v3/v4 SDK slippage/TWAP math, 4-scenario adversarial stress lab, and Hedera HCS SHA-256 commitment checks; 13 in `tests/liveExecution.test.ts` for dry-run gates, mocked Sepolia Uniswap V3 quote/swap, and mocked Hedera HCS submit; 28 in `tests/redteam.test.ts` for fail-closed market data, malformed oracle/price/size input, the inventory skew cap, swap-revert auditing, and circuit-breaker recovery). The live-module tests use a mocked viem transport and an injected submitter; they do not broadcast a public Sepolia or Hedera transaction. ETHGlobal still asks for a 2 to 4 minute video of a real testnet round trip, and this repo's default path is dry-run.

### Key Source Pointers

- **ENS Identity & Policy Registry:** [`src/adapters/ens.ts`](./src/adapters/ens.ts) (`ViemEnsAgentRegistry`, `parseAgentPolicyFromRecords`, `FallbackEnsAgentRegistry`)
- **Uniswap v3/v4 SDK, Math & Circuit Breakers:** [`src/adapters/uniswap.ts`](./src/adapters/uniswap.ts) (`createUniswapV3PoolModel`, `ReadOnlyUniswapPoolReader`, `computeMinAmountOut`, `checkTwapCircuitBreaker`)
- **Hedera HCS & Mirror Node Audit:** [`src/adapters/hedera.ts`](./src/adapters/hedera.ts) (`HederaHcsAuditLog`) and [`src/adapters/hederaMirror.ts`](./src/adapters/hederaMirror.ts) (`HederaMirrorReader`, `computeDecisionCommitment`, `computeAgentReputation`)
- **Live Sepolia Uniswap V3:** [`src/live/sepoliaLiveExecutor.ts`](./src/live/sepoliaLiveExecutor.ts) (`SepoliaLiveExecutor`). Quotes `quoteExactInputSingle` on QuoterV2 `0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3` and swaps with `exactInputSingle` on SwapRouter02 `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E` (chain id 11155111). Dry-run is the default. A broadcast needs `DRY_RUN=false`, `RPC_URL`, and `PRIVATE_KEY`.
- **Live Hedera HCS:** [`src/live/hederaLiveHcs.ts`](./src/live/hederaLiveHcs.ts) (`HederaLiveHcs`). Builds the SHA-256 commitment and, only when `DRY_RUN=false`, submits it with `HEDERA_OPERATOR_ID` and `HEDERA_OPERATOR_KEY`. Otherwise it returns HashScan and Mirror Node URLs without a consensus timestamp.
- **Offline round-trip runner:** [`src/live/runRealTestnetTx.ts`](./src/live/runRealTestnetTx.ts) and `npm run live:dry-run`. With no RPC and no Hedera topic, the runner stays offline and skips the HCS submit.
- **Deterministic Risk Engine:** [`src/engine/marketEngine.ts`](./src/engine/marketEngine.ts) (`evaluateTradePolicy`, `AgentMarketEngine`)
