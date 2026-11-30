# AegisMM — ETHGlobal Agentic Markets Flagship Plan

> **Note:** This is the original pre-build plan, kept for history. What actually shipped, and what is live versus simulated, is documented in [README.md](./README.md) and [SUBMISSION_READY.md](./SUBMISSION_READY.md). The execution path is Uniswap v3 only; v4 is roadmap.

> **Event:** ETHGlobal Agentic Markets (Async Online Hackathon)
> **Dates:** December 3 – December 10, 2026 (Signup: Dec 2, 17:00 UTC)
> **Prize Pool:** $25,000 USD (Solo-eligible)
> **Target Tracks:** ENS + Uniswap + Hedera + Finalist Overall

---

## 1. Event & Submission Intelligence

### 1.1 Official Submission Requirements
- **Format:** Async online hackathon via ETHGlobal Hacker Dashboard (strict countdown lock).
- **Required Deliverables:**
  1. Public GitHub repository with clean structure (`/src`, `/contracts` if applicable, `README.md`, open-source license, deployed testnet addresses & instructions).
  2. Live working demo URL (e.g., Vercel-hosted Next.js dashboard or live testnet runner UI).
  3. **Demo Video (strictly 2 to 4 minutes):** Must show Problem, Live Demo (real testnet transactions on Sepolia & Hedera Testnet), and Technical Architecture. Videos <2m or >4m risk automatic rejection.
  4. **Partner Prizes:** Select up to **3 partner prizes** on the submission form.
- **Classic ("From Scratch") Rule:** Core hackathon code must be written during Dec 3–10, 2026; pre-event preparation covers architecture planning, SDK/testnet verification, and clean adapter interfaces.

### 1.2 Judging Criteria (Standard ETHGlobal Rubric)
| Pillar | Weight | How AegisMM Scores High |
|---|---|---|
| **Technical Difficulty** | 25% | Cross-network autonomous agent loop binding ENS text-record policies, Uniswap Sepolia execution, and Hedera HCS consensus attestations. |
| **Originality** | 25% | Treating ENS not just as a username, but as an on-chain *risk & audit pointer* (`agent.hederaTopicId`, `agent.maxSlippageBps`) enforced before Uniswap execution. |
| **Usefulness / Impact** | 25% | Solves institutional/DeFi trust in autonomous trading agents: verifiable pre-trade guardrails + immutable post-trade audit logs. |
| **Presentation / UX** | 25% | Clean operator console showing live ENS resolution -> Policy Check -> Uniswap Sepolia Tx -> Hedera Mirror Node HCS proof & reputation score. |

---

## 2. Public Testnet Infrastructure & SDKs

### 2.1 SDK Versions (Verified Nov 2026)
- `@hashgraph/sdk`: `^2.81.0` (Hedera HCS `TopicCreateTransaction`, `TopicMessageSubmitTransaction`, Mirror Node queries)
- `@hashgraph/hedera-agent-kit`: `4.2.0` (optional agent tooling integration)
- `viem`: `^2.58.7` (Ethereum Sepolia RPC, ENS resolution `getEnsAddress` / `getEnsText`, Uniswap contract calls)
- `@uniswap/v3-sdk`: `^3.31.11` & `@uniswap/sdk-core`: `^7.22.0` (quote/tick/slippage math)
- `vitest`: `^5.1.2` & `typescript`

### 2.2 Testnet Contracts & Faucets
- **Ethereum Sepolia (Chain ID: `11155111`)**
  - **ENS Registry:** `0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e`
  - **Uniswap v4 `PoolManager` (roadmap reference only):** `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`
  - **Uniswap `UniversalRouter`:** `0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD`
  - **Uniswap `SwapRouter02`:** `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E`
  - **Faucets:** Alchemy / Infura / Google Cloud Web3 Sepolia Faucet
- **Hedera Testnet**
  - **Mirror Node REST API:** `https://testnet.mirrornode.hedera.com/api/v1`
  - **Faucet & Portal:** `https://portal.hedera.com/` (provides testnet HBAR + ECDSA/ED25519 account ID)

---

## 3. Unified Flagship Architecture: **AegisMM**

### 3.1 Core Concept
**AegisMM** is an autonomous market-making and intent-execution system where every AI trading agent is:
1. **Identified & Governed by ENS** (Ethereum Sepolia),
2. **Settled on Uniswap** (Ethereum Sepolia), and
3. **Audited & Scored on Hedera HCS** (Hedera Testnet).

Zero fake mocks in live mode: every trade decision reads real ENS text records, checks real Uniswap pool/router quotes, executes real Sepolia transactions, and writes real Hedera Consensus Service messages verifiable on HashScan / Mirror Node.

### 3.2 End-to-End Execution Flow
```text
[1. ENS Discovery & Policy]
   Resolve `mm-alpha.aegismm.eth` on Sepolia
   -> Owner/Signer address
   -> Text records: `agent.maxSlippageBps`, `agent.maxTradeUsd`,
      `agent.allowedPairs`, `agent.hederaTopicId`, `agent.hederaAccountId`
            │
            ▼
[2. Deterministic Risk & Policy Engine]
   Validate proposed market-making / swap intent against ENS guardrails.
   If violated -> VETO & log `RISK_VETOED` to Hedera HCS.
            │
            ▼
[3. Uniswap Execution (Sepolia)]
   Fetch quote -> Compute minAmountOut from `agent.maxSlippageBps`
   -> Execute via SwapRouter02 exactInputSingle (v4 PoolManager hook: roadmap)
   -> Capture `txHash`, `blockNumber`, `effectivePrice`, `actualSlippageBps`.
            │
            ▼
[4. Hedera HCS Audit & Reputation]
   Submit canonical JSON attestation (`SWAP_EXECUTED`) to `agent.hederaTopicId`.
   Query Hedera Mirror Node to compute live verifiable Reputation Score:
   - Total verified executions
   - Policy compliance rate (no unauthorized slippage breaches)
   - Average execution slippage vs. guardrail limit
```

### 3.3 Track-Stacking Matrix
1. **ENS Track:** Uses ENS not only for human-readable agent naming (`*.aegismm.eth`), but as a decentralized **Agent Policy & Cross-Chain Audit Registry** via standardized `agent.*` text records.
2. **Uniswap Track:** Autonomous market-making / rebalancing engine quoting and settling real swaps on Sepolia (`SwapRouter02`; a v4 `PoolManager` hook is roadmap) with strict slippage enforcement derived from on-chain ENS policy.
3. **Hedera Track:** Sub-second, low-fee immutable audit stream on **Hedera Consensus Service (HCS)** + Mirror Node verification computing a tamper-proof agent reputation score.
4. **Finalist Track:** Cohesive full-stack UX + live end-to-end multi-network verification with zero mocked chain data.

---

## 4. Dec 3–10 Execution Sprint Schedule

- **Pre-Event (Completed Now):**
  - `PLAN.md`, TypeScript project scaffold, clean adapter interfaces (`EnsAgentRegistry`, `UniswapExecutor`, `HederaAuditLog`), deterministic `AgentMarketEngine`, and passing Vitest unit suite.
- **Day 1 (Dec 3 — Kickoff):**
  - Fund Sepolia & Hedera Testnet wallets via faucets; register/configure test ENS subname(s) on Sepolia; create live Hedera HCS topic.
- **Day 2–3 (Dec 4–5):**
  - Implement live `ViemEnsAdapter` (Sepolia), `UniswapSepoliaAdapter` (real quote + swap tx), and `HederaHcsAdapter` (`@hashgraph/sdk` + Mirror Node).
  - Run live integration test script executing a real ENS -> Policy -> Uniswap Sepolia -> Hedera HCS round-trip.
- **Day 4–5 (Dec 6–7):**
  - Build Next.js / React Operator & Verifier Dashboard (ENS Agent Directory, Live Trade Trigger, Sepolia Tx Links, Hedera HashScan / Mirror Node Audit Feed, Reputation Leaderboard).
  - Deploy frontend to Vercel.
- **Day 6 (Dec 8–9):**
  - End-to-end QA, edge-case hardening (slippage veto demo, Mirror Node lag retry), polish `README.md` with live contract/topic IDs.
- **Day 7 (Dec 10 — Submission):**
  - Record crisp 3-minute demo video (strictly 2–4 min), verify public GitHub repo + live Vercel URL, and submit to ETHGlobal Hacker Dashboard with **ENS, Uniswap, Hedera** selected as the 3 partner prizes.
