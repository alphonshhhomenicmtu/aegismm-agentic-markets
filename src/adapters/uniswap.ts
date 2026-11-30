import { Percent, Token } from "@uniswap/sdk-core";
import { FeeAmount, Pool } from "@uniswap/v3-sdk";
import { createPublicClient, http, parseAbi } from "viem";
import { sepolia } from "viem/chains";
import type {
  HexAddress,
  SwapQuote,
  SwapReceipt,
  TradeIntent,
} from "../types.js";

/**
 * Sepolia Uniswap deployments. The execution path uses v3 only (QuoterV2 for
 * quotes, SwapRouter02 `exactInputSingle` for swaps). `v4PoolManager` and
 * `universalRouter` are kept as reference addresses for the v4 hook roadmap and
 * are not called anywhere in this codebase.
 */
export const SEPOLIA_UNISWAP_ADDRESSES = {
  v4PoolManager: "0xE03A1074c86CFeDd5C142C4F04F1a1536e203543" as HexAddress,
  universalRouter: "0x3fC91A3afd70395Cd496C647d5a6CC9D4B2b7FAD" as HexAddress,
  swapRouter02: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E" as HexAddress,
  v3QuoterV2: "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3" as HexAddress,
} as const;

export const UNISWAP_V3_POOL_ABI = parseAbi([
  "function slot0() external view returns (uint160 sqrtPriceX96, int24 tick, uint16 observationIndex, uint16 observationCardinality, uint16 observationCardinalityNext, uint8 feeProtocol, bool unlocked)",
  "function liquidity() external view returns (uint128)",
  "function fee() external view returns (uint24)",
]);

export interface UniswapExecutor {
  getQuote(intent: TradeIntent): Promise<SwapQuote>;
  executeSwap(intent: TradeIntent, minAmountOut: bigint): Promise<SwapReceipt>;
}

export interface TwapCheckResult {
  healthy: boolean;
  deviationBps: number;
  reason?: string;
}

export interface OracleFreshnessResult {
  fresh: boolean;
  ageSec: number;
  reason?: string;
}

/**
 * Computes minimum acceptable output amount given a slippage tolerance in bps.
 */
export function computeMinAmountOut(
  expectedAmountOut: bigint,
  maxSlippageBps: number
): bigint {
  if (expectedAmountOut < 0n) {
    throw new Error("expectedAmountOut must be non-negative");
  }
  if (
    !Number.isInteger(maxSlippageBps) ||
    maxSlippageBps < 0 ||
    maxSlippageBps > 10_000
  ) {
    throw new Error(`Invalid slippage bps: ${maxSlippageBps}`);
  }
  return (expectedAmountOut * BigInt(10_000 - maxSlippageBps)) / 10_000n;
}

/**
 * Computes realized slippage in basis points relative to expected output.
 */
export function computeSlippageBps(
  expectedAmountOut: bigint,
  actualAmountOut: bigint
): number {
  if (expectedAmountOut <= 0n) {
    return 0;
  }
  if (actualAmountOut >= expectedAmountOut) {
    return 0;
  }
  const diff = expectedAmountOut - actualAmountOut;
  return Number((diff * 10_000n) / expectedAmountOut);
}

/**
 * Converts a Uniswap v3 sqrtPriceX96 value into human-readable token1/token0 price.
 */
export function sqrtPriceX96ToPrice(
  sqrtPriceX96: bigint,
  decimals0 = 18,
  decimals1 = 6
): number {
  if (sqrtPriceX96 <= 0n) {
    throw new Error("sqrtPriceX96 must be positive");
  }
  const q96 = 2 ** 96;
  const ratio = Number(sqrtPriceX96) / q96;
  const rawPrice = ratio * ratio;
  const decimalAdjustment = 10 ** (decimals0 - decimals1);
  return rawPrice * decimalAdjustment;
}

/**
 * Constant-product AMM output calculation with Uniswap fee tier (e.g., 500, 3000, 10000).
 */
export function computeConstantProductAmountOut(
  amountIn: bigint,
  reserveIn: bigint,
  reserveOut: bigint,
  feePips = 3000
): bigint {
  if (amountIn <= 0n) {
    throw new Error("amountIn must be positive");
  }
  if (reserveIn <= 0n || reserveOut <= 0n) {
    throw new Error("Pool reserves must be positive");
  }
  if (!Number.isInteger(feePips) || feePips < 0 || feePips >= 1_000_000) {
    throw new Error(`Invalid feePips: ${feePips}`);
  }
  const amountInWithFee = amountIn * BigInt(1_000_000 - feePips);
  const numerator = amountInWithFee * reserveOut;
  const denominator = reserveIn * 1_000_000n + amountInWithFee;
  return numerator / denominator;
}

/**
 * Computes deterministic price impact in bps for a trade against pool reserveIn.
 */
export function computePriceImpactBps(
  amountIn: bigint,
  reserveIn: bigint
): number {
  if (amountIn <= 0n || reserveIn <= 0n) {
    return 0;
  }
  return Number((amountIn * 10_000n) / (reserveIn + amountIn));
}

/**
 * Computes absolute spot-vs-TWAP deviation in basis points.
 */
export function computeTwapDeviationBps(
  spotPriceUsd: number,
  twapPriceUsd: number
): number {
  if (
    !Number.isFinite(spotPriceUsd) ||
    !Number.isFinite(twapPriceUsd) ||
    spotPriceUsd <= 0 ||
    twapPriceUsd <= 0
  ) {
    throw new Error("Prices must be positive finite numbers");
  }
  return Math.round(
    (Math.abs(spotPriceUsd - twapPriceUsd) / twapPriceUsd) * 10_000
  );
}

/**
 * Deterministic TWAP/spread circuit breaker for flash-crash protection.
 */
export function checkTwapCircuitBreaker(
  spotPriceUsd: number,
  twapPriceUsd: number,
  maxDeviationBps: number
): TwapCheckResult {
  const deviationBps = computeTwapDeviationBps(spotPriceUsd, twapPriceUsd);
  if (deviationBps > maxDeviationBps) {
    return {
      healthy: false,
      deviationBps,
      reason: `Flash-crash circuit breaker: spot $${spotPriceUsd.toFixed(2)} deviates ${deviationBps} bps from TWAP $${twapPriceUsd.toFixed(2)} (max ${maxDeviationBps} bps)`,
    };
  }
  return { healthy: true, deviationBps };
}

/** Max tolerated clock skew for an oracle timestamp that is ahead of local time. */
export const MAX_ORACLE_FUTURE_SKEW_SEC = 5;

/**
 * Deterministic oracle staleness check. Fails closed on non-finite input and on
 * timestamps dated in the future beyond MAX_ORACLE_FUTURE_SKEW_SEC, which would
 * otherwise read as "age 0" and pass as perfectly fresh.
 */
export function checkOracleFreshness(
  oracleTimestampMs: number,
  nowMs: number,
  maxAgeSec: number
): OracleFreshnessResult {
  if (
    !Number.isFinite(oracleTimestampMs) ||
    !Number.isFinite(nowMs) ||
    oracleTimestampMs <= 0
  ) {
    return {
      fresh: false,
      ageSec: Number.POSITIVE_INFINITY,
      reason: `Stale oracle rejected: invalid oracle timestamp ${oracleTimestampMs}`,
    };
  }
  const rawAgeSec = Math.round((nowMs - oracleTimestampMs) / 1000);
  if (rawAgeSec < -MAX_ORACLE_FUTURE_SKEW_SEC) {
    return {
      fresh: false,
      ageSec: rawAgeSec,
      reason: `Stale oracle rejected: timestamp is ${-rawAgeSec}s in the future (max skew ${MAX_ORACLE_FUTURE_SKEW_SEC}s)`,
    };
  }
  const ageSec = Math.max(0, rawAgeSec);
  if (ageSec > maxAgeSec) {
    return {
      fresh: false,
      ageSec,
      reason: `Stale oracle rejected: age ${ageSec}s exceeds maxOracleAgeSec ${maxAgeSec}s`,
    };
  }
  return { fresh: true, ageSec };
}

export interface ReadOnlyPoolState {
  sqrtPriceX96: bigint;
  tick: number;
  liquidity: bigint;
  fee: number;
}

export interface UniswapV3PoolModelParams {
  chainId?: number;
  token0Address: HexAddress;
  token0Decimals: number;
  token0Symbol: string;
  token1Address: HexAddress;
  token1Decimals: number;
  token1Symbol: string;
  feeTier: 500 | 3000 | 10000;
  sqrtPriceX96: bigint;
  liquidity: bigint;
  tick?: number;
}

/**
 * Constructs a canonical @uniswap/v3-sdk Pool instance from on-chain slot0/liquidity state
 * and returns mid-price quotes alongside the SDK Pool model.
 */
export function createUniswapV3PoolModel(params: UniswapV3PoolModelParams): {
  pool: Pool;
  token0: Token;
  token1: Token;
  token0PriceUsd: string;
  slippagePercent: (bps: number) => Percent;
} {
  const chainId = params.chainId ?? sepolia.id;
  const token0 = new Token(
    chainId,
    params.token0Address,
    params.token0Decimals,
    params.token0Symbol
  );
  const token1 = new Token(
    chainId,
    params.token1Address,
    params.token1Decimals,
    params.token1Symbol
  );

  const feeMap: Record<500 | 3000 | 10000, FeeAmount> = {
    500: FeeAmount.LOW,
    3000: FeeAmount.MEDIUM,
    10000: FeeAmount.HIGH,
  };

  const sqrtRatioX96Str = params.sqrtPriceX96.toString();
  const ratio = Number(params.sqrtPriceX96) / 2 ** 96;
  const tickCurrent =
    params.tick ?? Math.floor(Math.log(ratio * ratio) / Math.log(1.0001));

  const pool = new Pool(
    token0,
    token1,
    feeMap[params.feeTier],
    sqrtRatioX96Str,
    params.liquidity.toString(),
    tickCurrent
  );

  return {
    pool,
    token0,
    token1,
    token0PriceUsd: pool.token0Price.toSignificant(6),
    slippagePercent: (bps: number) => new Percent(bps, 10_000),
  };
}

/**
 * Read-only Sepolia Uniswap v3 pool state reader via viem public client.
 */
export class ReadOnlyUniswapPoolReader {
  private readonly client;

  constructor(rpcUrl = "https://ethereum-sepolia-rpc.publicnode.com") {
    this.client = createPublicClient({
      chain: sepolia,
      transport: http(rpcUrl),
    });
  }

  async fetchPoolState(poolAddress: HexAddress): Promise<ReadOnlyPoolState> {
    const [slot0, liquidity, fee] = await Promise.all([
      this.client.readContract({
        address: poolAddress,
        abi: UNISWAP_V3_POOL_ABI,
        functionName: "slot0",
      }),
      this.client.readContract({
        address: poolAddress,
        abi: UNISWAP_V3_POOL_ABI,
        functionName: "liquidity",
      }),
      this.client.readContract({
        address: poolAddress,
        abi: UNISWAP_V3_POOL_ABI,
        functionName: "fee",
      }),
    ]);

    return {
      sqrtPriceX96: slot0[0],
      tick: slot0[1],
      liquidity,
      fee,
    };
  }
}

/**
 * Deterministic offline Uniswap v3 simulator (constant-product approximation) for CI and interactive Web Console.
 */
export class SimulatedUniswapExecutor implements UniswapExecutor {
  private txCounter = 1;
  private readonly defaultReserveIn: bigint;
  private readonly defaultReserveOut: bigint;

  constructor(
    defaultReserveIn = 500_000_000_000_000_000_000n,
    defaultReserveOut = 1_500_000_000_000n
  ) {
    this.defaultReserveIn = defaultReserveIn;
    this.defaultReserveOut = defaultReserveOut;
  }

  async getQuote(intent: TradeIntent): Promise<SwapQuote> {
    const feeTier = intent.market?.poolFeeTier ?? 3000;
    const expectedAmountOut = computeConstantProductAmountOut(
      intent.amountIn,
      this.defaultReserveIn,
      this.defaultReserveOut,
      feeTier
    );
    const priceImpactBps = computePriceImpactBps(
      intent.amountIn,
      this.defaultReserveIn
    );
    const quotedSlippageBps =
      intent.market?.quotedSlippageBps ?? Math.max(12, priceImpactBps + 8);

    return {
      pair: intent.pair,
      tokenIn: intent.tokenIn,
      tokenOut: intent.tokenOut,
      amountIn: intent.amountIn,
      expectedAmountOut,
      quotedSlippageBps,
      priceImpactBps,
      feeTier,
      routerAddress: SEPOLIA_UNISWAP_ADDRESSES.swapRouter02,
    };
  }

  async executeSwap(
    intent: TradeIntent,
    minAmountOut: bigint
  ): Promise<SwapReceipt> {
    const quote = await this.getQuote(intent);
    const realizedOut =
      (quote.expectedAmountOut * BigInt(10_000 - quote.quotedSlippageBps)) /
      10_000n;

    if (realizedOut < minAmountOut) {
      throw new Error(
        `Uniswap slippage guard reverted: output ${realizedOut} < minAmountOut ${minAmountOut}`
      );
    }

    const suffix = (this.txCounter++).toString(16).padStart(64, "0");
    return {
      txHash: `0x${suffix}` as HexAddress,
      blockNumber: 7_250_000n + BigInt(this.txCounter),
      amountIn: intent.amountIn,
      amountOut: realizedOut,
      effectiveSlippageBps: computeSlippageBps(
        quote.expectedAmountOut,
        realizedOut
      ),
      routerAddress: SEPOLIA_UNISWAP_ADDRESSES.swapRouter02,
    };
  }
}
