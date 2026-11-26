# AegisMM — Demo Video Narration Script (135s / 2m 15s)

**Target Duration:** ~2 minutes 15 seconds (135 seconds, 1920x1080 @ 30fps)
**Tracks:** ETHGlobal Agentic Markets — Hedera ($15k), Uniswap ($5k), ENS ($5k)

---

### Scene 1 — Title & Problem Statement (0:00 – 0:18, 18s)
> "Autonomous AI trading agents are moving real capital on-chain, yet most lack verifiable pre-trade guardrails or tamper-proof post-trade audit logs. AegisMM solves this by binding every agent's identity, risk policy, Uniswap execution, and Hedera Consensus Service audit trail into one deterministic loop."

### Scene 2 — Architecture & Command Center Baseline (0:18 – 0:40, 22s)
> "Here is the live AegisMM Command Center deployed on GitHub Pages. On the left, the agent resolves `agent.aegismm.eth` via ENS text records, loading a 50 basis point slippage ceiling, a 2,500 dollar trade cap, a 250 basis point TWAP deviation limit, a 60-second oracle age cap, and its Hedera HCS topic ID `0.0.5123456`. Two baseline 0.5 WETH swaps settle cleanly at 18 basis points, bringing the agent's reputation score to 89 out of 100."

### Scene 3 — Uniswap Slippage & Inventory Guardrails (0:40 – 1:02, 22s)
> "In the Uniswap Execution Slippage and Inventory Skew panel, every quote is checked against the ENS-governed 50 basis point ceiling shown by the dashed amber line. When a pool quote spikes to 115 basis points, or spot price drops 13 percent below TWAP, AegisMM vetoes the trade before a single wei hits Uniswap."

### Scene 4 — ENS Identity & Instant Policy Revocation (1:02 – 1:24, 22s)
> "ENS acts as a decentralized kill switch. Flipping `agent.status` to `revoked` updates the agent badge to red and immediately halts all execution with a deterministic `RISK VETOED` verdict—no smart contract redeployment required. Operators can also query live Ethereum Mainnet ENS names directly from the console."

### Scene 5 — 4-Scenario Adversarial Stress Lab (1:24 – 1:46, 22s)
> "The Adversarial Stress Lab lets judges test all four failure modes in one click: a 1,297 basis point flash-crash circuit breaker, a 185-second stale-oracle reject, a 115 basis point slippage block, and instant ENS policy revocation—each emitting a canonical SHA-256 commitment."

### Scene 6 — Hedera HCS SHA-256 Audit Stream & Outro (1:46 – 2:15, 29s)
> "Every `SWAP_EXECUTED` and `RISK_VETOED` decision is sealed with SHA-256 and logged to Hedera Consensus Service, where anyone can verify commitments in-browser or query the live Hedera Testnet Mirror Node. AegisMM is open-source, passes 25 out of 25 Vitest unit and adversarial tests, and is ready for production agentic markets."
