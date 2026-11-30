# Uniswap Developer Experience Feedback (`AegisMM`)

Building **AegisMM** for ETHGlobal Agentic Markets gave us direct hands-on experience integrating `@uniswap/sdk-core` (`^7.22.0`), `@uniswap/v3-sdk` (`^3.31.11`), and the Sepolia Uniswap v3 deployments (`QuoterV2`, `SwapRouter02`) alongside `viem`. Our execution path is Uniswap v3 only. We also looked up the Sepolia v4 `PoolManager` for a planned `beforeSwap` hook, which is roadmap work and not shipped code; feedback item 2 comes from that address research.

## What Worked Well

1. **Deterministic Pool & Slippage Primitives (`@uniswap/v3-sdk` + `@uniswap/sdk-core`)**
   - `Pool`, `Token`, `Percent`, `FeeAmount`, and `TickMath.getTickAtSqrtRatio` make it straightforward to reconstruct pool state from raw `slot0()` and `liquidity()` RPC reads and derive `minAmountOut` ceilings from external policy guardrails (in our case, ENS text records).
2. **Clean Separation of Quote vs. Settlement**
   - Reading QuoterV2 and pool `slot0()` before committing a SwapRouter02 `exactInputSingle` fits naturally into an agentic pre-trade risk pipeline (`evaluateTradePolicy` -> `getQuote` -> `computeMinAmountOut` -> `executeSwap`). The `amountOutMinimum` argument gives a hard onchain floor that matches the ENS slippage ceiling exactly.

## Friction Points & Suggestions

1. **Native Node.js ESM (`"type": "module"`) Extensionless Imports in `@uniswap/sdk-core@7.22.0`**
   - When importing `@uniswap/sdk-core` directly under Node.js 24 native ESM (`"type": "module"` without a bundler), Node throws `ERR_MODULE_NOT_FOUND` because `dist/esm/src/index.js` re-exports `./addresses` without a `.js` extension.
   - Vite and Vitest resolve the extensionless re-export through their bundler pipelines. Standalone Node.js agent runtimes using `NodeNext` ESM hit `ERR_MODULE_NOT_FOUND` immediately unless they bundle or use a custom loader. Adding explicit `.js` extensions (or `exports` subpaths) in `dist/esm` would make server-side TypeScript/Node agents work out of the box.
2. **Testnet Address Discovery Across v3 and v4 (Research for Our v4 Roadmap)**
   - While planning the v4 hook, we had to cross-reference separate docs pages for v3 and v4 Sepolia addresses. Consolidating canonical testnet addresses (`PoolManager`, `UniversalRouter`, `QuoterV2`, `SwapRouter02`) per chain ID inside a single versioned `@uniswap/sdk-core` or `@uniswap/v4-sdk` export would save builders from cross-referencing docs across v3 and v4 deployments.
3. **Browser-Safe BigInt-Native Math**
   - `@uniswap/v3-sdk` still relies on JSBI internally for `sqrtRatioX96` and `liquidity` strings, whereas modern `viem` contract reads return native `bigint`. Exposing first-class `bigint` overloads in `Pool` and `TickMath` would remove string-conversion boilerplate for `viem` users.

## Relevant Integration Files

- [`src/live/sepoliaLiveExecutor.ts`](./src/live/sepoliaLiveExecutor.ts): QuoterV2 `quoteExactInputSingle` and SwapRouter02 `exactInputSingle` on Sepolia.
- [`src/adapters/uniswap.ts`](./src/adapters/uniswap.ts): `SEPOLIA_UNISWAP_ADDRESSES`, `ReadOnlyUniswapPoolReader`, `createUniswapV3PoolModel`, `SimulatedUniswapExecutor`, `computeMinAmountOut`, `checkTwapCircuitBreaker`, `checkOracleFreshness`.
- [`src/engine/marketEngine.ts`](./src/engine/marketEngine.ts): Pre-trade policy evaluation, slippage ceiling veto, and `minAmountOut` enforcement.
- [`tests/aegismm.test.ts`](./tests/aegismm.test.ts): Deterministic unit and adversarial stress tests covering Uniswap math, SDK `Pool` modeling, and slippage vetoes.
- [`tests/liveExecution.test.ts`](./tests/liveExecution.test.ts): QuoterV2 and SwapRouter02 calls over a mocked viem transport.

Verification on 2026-12-01: `npm test` **80/80 PASS** (Vitest 3.2.7). See [README.md](./README.md#verification-2026-12-01) for the per-file breakdown.
