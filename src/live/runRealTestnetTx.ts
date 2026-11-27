import type { AuditEvent } from "../types.js";
import { isDryRun, type Env } from "./env.js";
import { HederaLiveHcs, type HederaLiveResult } from "./hederaLiveHcs.js";
import {
  SEPOLIA_USDC,
  SEPOLIA_WETH,
  SepoliaLiveExecutor,
  type SepoliaLiveExecutorOptions,
  type SepoliaLiveResult,
} from "./sepoliaLiveExecutor.js";
import type { HederaLiveHcsOptions } from "./hederaLiveHcs.js";

export interface RealTestnetReport {
  dryRun: boolean;
  sepolia: SepoliaLiveResult;
  hedera: HederaLiveResult | { skipped: true; reason: string };
}

export interface RealTestnetDeps {
  sepolia?: SepoliaLiveExecutorOptions;
  hedera?: HederaLiveHcsOptions;
}

const SAMPLE_AMOUNT_IN = 1_000_000_000_000_000n;

/**
 * Quotes a 0.001 WETH -> USDC SwapRouter02 swap and, when HEDERA_TOPIC_ID is set,
 * publishes one HCS audit message. Broadcasts only when DRY_RUN=false.
 */
export async function runRealTestnetTx(
  env: Env,
  deps: RealTestnetDeps = {}
): Promise<RealTestnetReport> {
  const executor = new SepoliaLiveExecutor({ ...deps.sepolia, env });
  const request = {
    tokenIn: SEPOLIA_WETH,
    tokenOut: SEPOLIA_USDC,
    fee: 3000,
    amountIn: SAMPLE_AMOUNT_IN,
  };
  const dryRun = isDryRun(env);
  let amountOutMinimum: bigint | undefined;
  if (!dryRun && (env.RPC_URL || deps.sepolia?.transport)) {
    const quoted = await executor.quote(request);
    amountOutMinimum = (quoted.amountOut * 9_900n) / 10_000n;
  }
  const sepolia = await executor.execute({
    ...request,
    amountOutMinimum,
  });

  const topicId = env.HEDERA_TOPIC_ID?.trim();
  if (!topicId) {
    return {
      dryRun,
      sepolia,
      hedera: { skipped: true, reason: "HEDERA_TOPIC_ID not set" },
    };
  }

  const event: AuditEvent = {
    type: "SWAP_EXECUTED",
    ensName: "agent.aegismm.eth",
    pair: "WETH/USDC",
    timestamp: "2026-11-27T00:00:00.000Z",
    amountIn: SAMPLE_AMOUNT_IN.toString(),
    amountOut: sepolia.quotedAmountOut,
    slippageBps: 100,
    sepoliaTxHash: sepolia.txHash,
  };
  const hedera = await new HederaLiveHcs({ ...deps.hedera, env }).submit(
    topicId,
    event
  );
  return { dryRun, sepolia, hedera };
}
