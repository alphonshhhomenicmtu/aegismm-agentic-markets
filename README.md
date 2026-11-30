# AegisMM: Risk-Governed Agentic Execution

> **Risk-governed agent execution and inventory-aware market making. Each agent's risk policy lives in ENS text records, every trade passes five deterministic pre-trade checks before a Uniswap v3 swap, and every decision lands in a sequenced, hash-chained Hedera Consensus Service (HCS) trail that an outside verifier can check for missing trades.**

- **Live Web Console:** https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/
- **Architecture Deck (PDF, 10 slides):** https://alphonshhhomenicmtu.github.io/aegismm-agentic-markets/aegismm-architecture-deck.pdf
- **Demo Video (YouTube, 1080p, 2m 15s):** https://www.youtube.com/watch?v=u7LpbzdVYrQ
- **Demo Video Mirror (Google Drive):** https://drive.google.com/file/d/1oeEA5V37RzrDAcLSewj4DJclGp8XveF3/view?usp=sharing
- **Submission Packet & Sponsor Matrix:** [SUBMISSION_READY.md](./SUBMISSION_READY.md)
- **Uniswap Developer Feedback:** [FEEDBACK.md](./FEEDBACK.md)

---

## What Is Live and What Is Simulated

| Component | Status | How to check it |
| --- | --- | --- |
| Web Console, deck PDF, demo video | **Live** (HTTP 200 on 2026-12-01) | Links above |
| ENS text-record reads (Mainnet or Sepolia) | **Live read** from the browser over a public RPC | Console: pick a network, enter a name, click **Read Live ENS**. The console lists every `agent.*` record it found. |
| Hedera Testnet Mirror Node reads | **Live read** from the browser | Console: paste any topic id, click **Query Live Hedera Testnet Mirror**. The trail is verified in the browser. |
| Policy engine, 5 circuit breakers, audit-trail verifier | **Real code**, same module in the CLI, tests, and console | `npm test` |
| Uniswap quotes and swaps inside the console | **Simulated**: in-memory Uniswap v3 quote model, nothing broadcast | Console cards carry a `SIMULATED` badge |
| Sepolia `exactInputSingle` swap and Hedera HCS submit | **Implemented, not yet broadcast.** Covered by a mocked viem transport and an injected HCS submitter. | `src/live/*`, `tests/liveExecution.test.ts`, `npm run live:dry-run` |
| `agent.aegismm.eth` policy records | **Demo record** in the console. Binding commands below. | [Bind a live ENS agent](#bind-a-live-ens-agent-sepolia) |

Every card in the console carries a `LIVE` or `SIMULATED` badge so it is clear which numbers came from a network.

---

## Architecture

```text
[1. ENS Discovery & Policy (Sepolia / Mainnet)]
   Resolve <agent>.eth text records:
   agent.status, agent.maxSlippageBps, agent.maxTradeUsd,
   agent.maxTwapDeviationBps, agent.maxOracleAgeSec,
   agent.maxInventoryShareBps, agent.allowedPairs,
   agent.hederaTopicId, agent.hederaAccountId (optional)
          │
          ▼
[2. HCS TRADE_INTENT commitment]  agentSeq n, prevCommitment, policySnapshotHash
          │
          ▼
[3. Deterministic Risk & Policy Engine]  (fails closed on missing or malformed data)
   5 pre-trade circuit breakers:
   1. Flash-crash TWAP deviation   2. Stale or future-dated oracle
   3. Slippage ceiling             4. ENS policy revocation (revoked / paused)
   5. Inventory skew cap (rebalancing trades always allowed)
          │
          ▼
[4. Uniswap v3 Execution]
   QuoterV2 quote -> minAmountOut from ENS maxSlippageBps -> SwapRouter02
   exactInputSingle, or VETO
          │
          ▼
[5. HCS outcome: SWAP_EXECUTED or RISK_VETOED]  agentSeq n+1, intentCommitment,
   Sepolia tx hash (including reverted swaps)
          │
          ▼
[6. Independent verifier]  Mirror Node -> verifyAuditTrail -> reputation
```

### Hedera Audit Integrity Model

HCS gives ordering and immutability, but a rogue agent could still skip publishing a bad or reverted trade. AegisMM closes that gap in four steps ([`src/adapters/auditIntegrity.ts`](./src/adapters/auditIntegrity.ts)):

1. **Intent first.** With `commitIntents: true`, the engine publishes a `TRADE_INTENT` to HCS before it evaluates policy, asks for a quote, or signs anything. The intent includes a SHA-256 `policySnapshotHash` of the ENS policy in force.
2. **Sequenced hash chain.** `SequencedAuditLog` stamps every message with a per-agent monotonic `agentSeq` and the previous message's commitment (`prevCommitment`). Both fields sit inside the SHA-256 preimage. Publishes are serialized, and a restarted agent resumes at `N+1` from the Mirror Node history.
3. **Outcome reconciliation.** Every `SWAP_EXECUTED` or `RISK_VETOED` references its intent through `intentCommitment`. A reverted swap keeps its Sepolia tx hash in the veto record.
4. **Independent verification.** `verifyAuditTrail(records, { onchainTxHashes })` runs on Mirror Node output and reports:
   - `COMMITMENT_MISMATCH`: an edited payload.
   - `SEQUENCE_GAP` and `CHAIN_BREAK`: a withheld message.
   - `UNRESOLVED_INTENT`: an intent with no published outcome, i.e. a hidden bad trade.
   - `MISSING_INTENT` and `ORPHAN_OUTCOME`: a decision made off the record, or a replayed one.
   - `UNREPORTED_ONCHAIN_TX`: a swap in the agent wallet's Sepolia history that never reached HCS.

The topic id is pinned in ENS (`agent.hederaTopicId`), so moving to a quieter topic takes a visible ENS update. In production, the topic should be created with the agent's key as its `submitKey`. One limit remains: an agent can always decide not to trade and never say so. That case has no onchain effect, so nothing is hidden from counterparties.

The console has a **Simulate rogue agent: hide the last veto** button that deletes the newest `RISK_VETOED` from a copy of the trail and shows the verifier output. `tests/auditIntegrity.test.ts` covers the same attacks.

---

## Live Console Screenshots (`1920x1080`)

Captured before the 2026-12-01 labeling pass; the live console now also shows `LIVE` / `SIMULATED` badges and the sequenced HCS trail.

1. **Command center and ENS policy.** The identity card shows every `agent.*` value the engine enforces (50 bps slippage ceiling, $2,500 trade cap, 250 bps TWAP band, 60 s oracle age).
   ![Command Center Baseline](docs/screenshots/01-command-center-baseline.png)
2. **ENS kill switch.** Flipping `agent.status` to `revoked` turns the next swap into a `RISK_VETOED` with no redeploy.
   ![ENS Policy Revocation](docs/screenshots/02-ens-identity-revocation.png)
3. **Uniswap slippage and inventory skew.** Executed swaps plot under the ENS ceiling; the 115 bps quote is blocked above it.
   ![Uniswap Slippage & Inventory](docs/screenshots/03-uniswap-slippage-inventory.png)
4. **Adversarial stress lab.** Flash crash (13% below TWAP), stale oracle (185 s), slippage breach (115 bps), and ENS revocation are all vetoed before any swap.
   ![Adversarial Stress Lab](docs/screenshots/04-stress-lab-4-scenarios.png)
5. **HCS SHA-256 audit stream.** **Verify SHA-256** recomputes each record's commitment in the browser and turns the badge to `SHA-256 Verified`; a payload that no longer matches shows `Mismatch`.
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

### Verification (2026-12-01)

- `npm run typecheck`: **PASS**
- `npm run build:all`: **PASS** (TypeScript + Vite Web Console, 0 warnings)
- `npm test`: **80/80 PASS**, Vitest 3.2.7
  - `tests/aegismm.test.ts` (28): ENS policy parsing and revocation, Uniswap v3 SDK slippage and TWAP math, 4-scenario stress lab, HCS SHA-256 commitments.
  - `tests/redteam.test.ts` (28): fail-closed market data, malformed oracle, price, and size input, inventory skew cap, swap-revert auditing, circuit-breaker recovery.
  - `tests/auditIntegrity.test.ts` (11): intent-before-outcome sequencing, withheld veto, withheld intent and veto pair, unreported onchain swap, reverted swap reconciliation, edited payload, replay, restart resume, concurrent publishes, Mirror Node round trip.
  - `tests/liveExecution.test.ts` (13): dry-run gates, Sepolia QuoterV2 / SwapRouter02 calls over a mocked viem transport, Hedera HCS submit through an injected submitter. No public transaction is sent.

### Key Source Pointers

- **ENS identity and policy:** [`src/adapters/ens.ts`](./src/adapters/ens.ts) (`ENS_TEXT_KEYS`, `parseAgentPolicyFromRecords`, `ViemEnsAgentRegistry.readAgentRecords`, `FallbackEnsAgentRegistry`)
- **Uniswap v3 SDK, math, and breakers:** [`src/adapters/uniswap.ts`](./src/adapters/uniswap.ts) (`createUniswapV3PoolModel`, `ReadOnlyUniswapPoolReader`, `computeMinAmountOut`, `checkTwapCircuitBreaker`)
- **Deterministic risk engine:** [`src/engine/marketEngine.ts`](./src/engine/marketEngine.ts) (`evaluateTradePolicy`, `checkInventoryCap`, `AgentMarketEngine`)
- **Hedera HCS and Mirror Node:** [`src/adapters/hedera.ts`](./src/adapters/hedera.ts) (`HederaHcsAuditLog`), [`src/adapters/hederaMirror.ts`](./src/adapters/hederaMirror.ts) (`HederaMirrorReader`, `computeDecisionCommitment`, `computeAgentReputation`)
- **Audit integrity:** [`src/adapters/auditIntegrity.ts`](./src/adapters/auditIntegrity.ts) (`SequencedAuditLog`, `verifyAuditTrail`, `computePolicySnapshotHash`)
- **Sepolia Uniswap v3 executor:** [`src/live/sepoliaLiveExecutor.ts`](./src/live/sepoliaLiveExecutor.ts). Quotes on QuoterV2 `0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3` and swaps with `exactInputSingle` on SwapRouter02 `0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E` (chain id 11155111). Broadcast needs `DRY_RUN=false`, `RPC_URL`, and `PRIVATE_KEY`.
- **Hedera HCS publisher:** [`src/live/hederaLiveHcs.ts`](./src/live/hederaLiveHcs.ts). Submits only with `DRY_RUN=false`, `HEDERA_OPERATOR_ID`, and `HEDERA_OPERATOR_KEY`.
- **Round-trip runner:** [`src/live/runRealTestnetTx.ts`](./src/live/runRealTestnetTx.ts) via `npm run live:dry-run`. With no RPC and no topic it stays offline and skips HCS.

---

## Bind a Live ENS Agent (Sepolia)

The console's `agent.aegismm.eth` is a demo record. Public names such as `vitalik.eth` resolve live but carry no `agent.*` keys; the parser refuses them (missing `agent.hederaTopicId`) instead of trading on defaults. To bind a real policy, write these records to a Sepolia name you control, then read it with the **Sepolia** option in the console:

```bash
# Foundry cast with an encrypted keystore account; never paste a key into shell history.
export RPC=https://ethereum-sepolia-rpc.publicnode.com
export NAME=agent.aegismm.eth
export NODE=$(cast namehash $NAME)
export RESOLVER=$(cast call 0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e \
  "resolver(bytes32)(address)" $NODE --rpc-url $RPC)

for kv in "agent.status=active" "agent.maxSlippageBps=50" \
          "agent.maxTradeUsd=2500" "agent.maxTwapDeviationBps=250" \
          "agent.maxOracleAgeSec=60" "agent.maxInventoryShareBps=8000" \
          "agent.allowedPairs=WETH/USDC" "agent.hederaTopicId=0.0.<topic>"; do
  cast send $RESOLVER "setText(bytes32,string,string)" $NODE \
    "${kv%%=*}" "${kv#*=}" --rpc-url $RPC --account aegismm-agent
done

# Kill switch: one transaction, no redeploy.
cast send $RESOLVER "setText(bytes32,string,string)" $NODE \
  agent.status revoked --rpc-url $RPC --account aegismm-agent
```

| ENS text record | Type | Default if unset | Enforced by |
| --- | --- | --- | --- |
| `agent.status` | `active` / `paused` / `revoked` | `active` | ENS revocation breaker |
| `agent.maxSlippageBps` | 1 to 5000 | 50 | Slippage ceiling, `minAmountOut` |
| `agent.maxTradeUsd` | > 0 | 1000 | Trade size cap |
| `agent.maxTwapDeviationBps` | 1 to 5000 | 250 | Flash-crash TWAP breaker |
| `agent.maxOracleAgeSec` | > 0 | 60 | Stale-oracle breaker |
| `agent.maxInventoryShareBps` | 5000 to 10000 | 8000 | Inventory skew cap |
| `agent.allowedPairs` | comma list | `WETH/USDC` | Pair allowlist |
| `agent.hederaTopicId` | `0.0.N` | **required** | HCS audit topic |
| `agent.hederaAccountId` | `0.0.N` | none | Informational |
| `agent.role`, `agent.strategy` | text | `market-maker`, `uniswap-v3-guarded-spread` | Informational |

---

## Scope and Roadmap

AegisMM today is a risk-governed single-hop executor with inventory-aware sizing. It does not manage LP ranges or route multi-pool arbitrage.

**Next: Uniswap v4 hook enforcement (not yet built).**
- A `beforeSwap` hook on the Sepolia v4 `PoolManager` (`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`) that checks the same ENS policy on chain, so the guardrails hold even if the offchain agent is bypassed.
- The hook would emit the intent commitment as an event, binding the swap and the HCS `TRADE_INTENT` in the same transaction.
