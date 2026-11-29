# AegisMM Red-Team Audit (2026-11-29)

Scope: one bounded pass over `src/engine/marketEngine.ts`, `src/adapters/{uniswap,ens}.ts`, `src/types.ts`, the test suites, the web console wiring (`web/src/App.tsx`) and the README quickstart. I read it as an ETHGlobal technical judge would: does the risk engine actually do what the README claims, and can I break it with bad input?

Baseline before fixes: typecheck clean, 41/41 tests, `build:all` clean.
After fixes: typecheck clean, **69/69 tests** (28 new in `tests/redteam.test.ts`), `build:all` clean, `npm run live:dry-run` OK (offline path).

## Findings

| # | Sev | Finding | Status |
|---|-----|---------|--------|
| 1 | P0 | **Circuit breakers fail open when `market` is omitted.** `TradeIntent.market` was optional and both the stale-oracle and the flash-crash checks sat inside `if (intent.market)`. An intent with no snapshot skipped both and executed. Four existing tests relied on this. | Fixed. A missing snapshot is now a `RISK_VETOED` decision written to the audit log. |
| 2 | P0 | **NaN oracle timestamp read as fresh.** `Math.max(0, NaN)` is `NaN`, and `NaN > maxAge` is `false`, so the freshness check passed. | Fixed. Non-finite or non-positive timestamps are rejected. |
| 3 | P1 | **A future-dated oracle timestamp read as age 0**, so a spoofed or clock-skewed feed passed as perfectly fresh. | Fixed. Anything more than 5 s ahead (`MAX_ORACLE_FUTURE_SKEW_SEC`) is rejected. |
| 4 | P1 | **NaN `estimatedValueUsd` got past `maxTradeUsd`** (`NaN > cap` is false), and so did negative or zero values. | Fixed. The value must be a positive finite number. |
| 5 | P1 | **A malformed price feed threw instead of vetoing.** `computeTwapDeviationBps` threw on NaN, zero or negative prices, so the engine rejected the trade with no audit record. | Fixed. This is now an audited flash-crash veto. |
| 6 | P1 | **A NaN quoted slippage from the executor passed the slippage ceiling.** Invalid intent `maxSlippageBps` values (NaN, negative, fractional, >10000) only failed deep inside `computeMinAmountOut`. | Fixed. Both are validated up front. A quote with `expectedAmountOut <= 0` is also vetoed. |
| 7 | P1 | **The inventory skew was display-only.** The README and the console advertise "Inventory Skew", but nothing in the engine enforced a cap. A judge reading the code would spot this. | Fixed. Added `checkInventoryCap` and the optional ENS record `agent.maxInventoryShareBps` (5000–10000, default 8000). A trade is vetoed when it would breach the cap *and* worsen the skew, or when it overdraws inventory. Rebalancing trades are always allowed, so a skewed vault can recover. |
| 8 | P1 | **A swap revert left a gap in the audit trail.** If `executeSwap` threw (minOut guard or RPC failure), the decision was never written to HCS. | Fixed. It is now logged as `RISK_VETOED` with `Swap execution failed: ...`. |
| 9 | P2 | **`tokenIn`/`tokenOut` are not tied to `pair`.** The allowlist checks the pair *label* only, so an agent can label a trade `WETH/USDC` and route any tokens. | Open. This needs a pair→address registry in ENS or in config. Mention it as a known limitation, or add `agent.pairTokens` later. |
| 10 | P2 | **The test files are not typechecked.** `tsconfig.json` includes only `src/**`, so `npm run typecheck` never sees `tests/`. I checked the new test file manually with a temporary tsconfig and it is clean. | Open (low risk). |
| 11 | P2 | **The web console never passes `inventory`**, so the skew bar in the UI is still cosmetic. The engine guard is covered by tests. | Open. A small follow-up could pass `{baseValueUsd, quoteValueUsd, side}` from `wethSharePct`, then rebuild gh-pages. |
| 12 | P2 | **The real testnet round trip is still dry-run only.** ETHGlobal wants a video of a real Sepolia + Hedera transaction. | Open. Needs funded keys from a human operator. |

## What a judge will like (unchanged)
- The policy lives in ENS text records, with strict parsing and range checks.
- The decision is hashed with SHA-256 and the commitment is published to HCS. A Mirror Node reader verifies it.
- `minAmountOut` is derived from the ENS slippage ceiling, with bigint math throughout.

## New regression coverage (`tests/redteam.test.ts`, 28 cases)
- Fail-closed handling of a missing snapshot. Oracle timestamps that are NaN, 0, -1, Infinity or future-dated. The `maxOracleAgeSec` boundary (60 s passes, 61 s fails).
- Malformed spot/TWAP inputs produce an audited veto. A pump above TWAP trips the breaker, just like a dump.
- NaN, negative and zero trade sizes. Invalid intent slippage values. A NaN-slippage quote is never executed. A swap revert is audited.
- Inventory cap: a breach, rebalancing while over the cap, overdraw, a malformed snapshot, and ENS record parsing.
- Recovery: flash crash → reconverged spot executes. Stale → fresh tick executes. Revoked → active resumes.

## Not touched
- The gh-pages build was not redeployed. The web bundle builds cleanly and its scenarios still pass a full market snapshot, so the live demo behaves exactly as before.
