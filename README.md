# AegisMM — ENS-Governed Agentic Market Maker

> **Autonomous DeFi market-making and arbitrage agents identified by ENS, guarded before Uniswap v3/v4 execution, and sealed with SHA-256 attestations on Hedera Consensus Service (HCS).**

- **Live Web Console:** https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/
- **Architecture Deck (PDF, 10 Slides):** https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf
- **Demo Video (YouTube, 1080p):** https://www.youtube.com/watch?v=u7LpbzdVYrQ
- **Demo Video Mirror (Google Drive):** https://drive.google.com/file/d/1oeEA5V37RzrDAcLSewj4DJclGp8XveF3/view?usp=sharing
- **Submission Packet & Sponsor Matrix:** [SUBMISSION_READY.md](./SUBMISSION_READY.md)
- **Uniswap Developer Feedback:** [FEEDBACK.md](./FEEDBACK.md)

---

## Architecture

```text
[1. ENS Discovery & Policy (Sepolia / Mainnet)]
   Resolve agent.aegismm.eth text records:
   agent.status, agent.maxSlippageBps, agent.maxTradeUsd,
   agent.maxTwapDeviationBps, agent.maxOracleAgeSec, agent.hederaTopicId
          │
          ▼
[2. Deterministic Risk & Policy Engine]
   4 Pre-Trade Circuit Breakers:
   1. Flash-Crash TWAP Deviation   2. Stale Oracle Reject
   3. Slippage Ceiling Block       4. ENS Policy Revocation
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

## Quickstart & Verification

```bash
npm install
npm run typecheck
npm run build:all
npm test
```

All **28/28 Vitest tests** pass across ENS policy parsing/revocation, Uniswap v3/v4 SDK & slippage/TWAP math, the 4-scenario adversarial stress lab, and Hedera HCS SHA-256 commitment verification.

### Key Source Pointers

- **ENS Identity & Policy Registry:** [`src/adapters/ens.ts`](./src/adapters/ens.ts) (`ViemEnsAgentRegistry`, `parseAgentPolicyFromRecords`, `FallbackEnsAgentRegistry`)
- **Uniswap v3/v4 SDK, Math & Circuit Breakers:** [`src/adapters/uniswap.ts`](./src/adapters/uniswap.ts) (`createUniswapV3PoolModel`, `ReadOnlyUniswapPoolReader`, `computeMinAmountOut`, `checkTwapCircuitBreaker`)
- **Hedera HCS & Mirror Node Audit:** [`src/adapters/hedera.ts`](./src/adapters/hedera.ts) (`HederaHcsAuditLog`) and [`src/adapters/hederaMirror.ts`](./src/adapters/hederaMirror.ts) (`HederaMirrorReader`, `computeDecisionCommitment`, `computeAgentReputation`)
- **Deterministic Risk Engine:** [`src/engine/marketEngine.ts`](./src/engine/marketEngine.ts) (`evaluateTradePolicy`, `AgentMarketEngine`)
