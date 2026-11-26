import type { EnsAgentRegistry } from "../adapters/ens.js";
import type { HederaAuditLog } from "../adapters/hederaMirror.js";
import {
  checkOracleFreshness,
  checkTwapCircuitBreaker,
  computeMinAmountOut,
  type UniswapExecutor,
} from "../adapters/uniswap.js";
import type { AgentIdentity, ExecutionResult, TradeIntent } from "../types.js";

export interface PolicyEvaluation {
  allowed: boolean;
  reason?: string;
  effectiveMaxSlippageBps: number;
}

/**
 * Evaluates a TradeIntent against the agent's ENS-resolved policy guardrails,
 * including status revocation, pair allowlist, trade cap, oracle freshness, and TWAP circuit breaker.
 */
export function evaluateTradePolicy(
  identity: AgentIdentity,
  intent: TradeIntent
): PolicyEvaluation {
  const { policy } = identity;
  const normalizedPair = intent.pair.trim().toUpperCase();
  const effectiveMaxSlippageBps = Math.min(
    policy.maxSlippageBps,
    intent.maxSlippageBps ?? policy.maxSlippageBps
  );

  if (policy.status === "revoked") {
    return {
      allowed: false,
      reason: `ENS policy revoked: agent ${identity.ensName} has agent.status=revoked`,
      effectiveMaxSlippageBps,
    };
  }

  if (policy.status === "paused") {
    return {
      allowed: false,
      reason: `ENS policy paused: agent ${identity.ensName} has agent.status=paused`,
      effectiveMaxSlippageBps,
    };
  }

  if (!policy.allowedPairs.includes(normalizedPair)) {
    return {
      allowed: false,
      reason: `Pair ${normalizedPair} is not in ENS allowedPairs (${policy.allowedPairs.join(", ")})`,
      effectiveMaxSlippageBps,
    };
  }

  if (intent.estimatedValueUsd > policy.maxTradeUsd) {
    return {
      allowed: false,
      reason: `Trade size $${intent.estimatedValueUsd} exceeds ENS maxTradeUsd $${policy.maxTradeUsd}`,
      effectiveMaxSlippageBps,
    };
  }

  if (intent.amountIn <= 0n) {
    return {
      allowed: false,
      reason: "amountIn must be greater than zero",
      effectiveMaxSlippageBps,
    };
  }

  if (intent.market) {
    const nowMs = intent.market.nowMs ?? Date.now();
    const freshness = checkOracleFreshness(
      intent.market.oracleTimestampMs,
      nowMs,
      policy.maxOracleAgeSec
    );
    if (!freshness.fresh) {
      return {
        allowed: false,
        reason: freshness.reason,
        effectiveMaxSlippageBps,
      };
    }

    const twap = checkTwapCircuitBreaker(
      intent.market.spotPriceUsd,
      intent.market.twapPriceUsd,
      policy.maxTwapDeviationBps
    );
    if (!twap.healthy) {
      return {
        allowed: false,
        reason: twap.reason,
        effectiveMaxSlippageBps,
      };
    }
  }

  return {
    allowed: true,
    effectiveMaxSlippageBps,
  };
}

/**
 * Coordinates ENS identity/policy resolution, Uniswap execution, and Hedera HCS auditing.
 */
export class AgentMarketEngine {
  constructor(
    private readonly ensRegistry: EnsAgentRegistry,
    private readonly uniswap: UniswapExecutor,
    private readonly hederaLog: HederaAuditLog
  ) {}

  async executeIntent(intent: TradeIntent): Promise<ExecutionResult> {
    const identity = await this.ensRegistry.resolveAgent(intent.ensName);
    const evaluation = evaluateTradePolicy(identity, intent);

    if (!evaluation.allowed) {
      const auditRecord = await this.hederaLog.publishEvent(
        identity.policy.hederaTopicId,
        {
          type: "RISK_VETOED",
          ensName: identity.ensName,
          pair: intent.pair.toUpperCase(),
          timestamp: new Date().toISOString(),
          amountIn: intent.amountIn.toString(),
          reason: evaluation.reason,
        }
      );

      return {
        status: "vetoed",
        identity,
        auditRecord,
        vetoReason: evaluation.reason,
      };
    }

    const quote = await this.uniswap.getQuote(intent);
    if (quote.quotedSlippageBps > evaluation.effectiveMaxSlippageBps) {
      const reason = `Quoted slippage ${quote.quotedSlippageBps} bps exceeds ENS limit ${evaluation.effectiveMaxSlippageBps} bps`;
      const auditRecord = await this.hederaLog.publishEvent(
        identity.policy.hederaTopicId,
        {
          type: "RISK_VETOED",
          ensName: identity.ensName,
          pair: intent.pair.toUpperCase(),
          timestamp: new Date().toISOString(),
          amountIn: intent.amountIn.toString(),
          slippageBps: quote.quotedSlippageBps,
          reason,
        }
      );

      return {
        status: "vetoed",
        identity,
        quote,
        auditRecord,
        vetoReason: reason,
      };
    }

    const minAmountOut = computeMinAmountOut(
      quote.expectedAmountOut,
      evaluation.effectiveMaxSlippageBps
    );
    const receipt = await this.uniswap.executeSwap(intent, minAmountOut);

    const auditRecord = await this.hederaLog.publishEvent(
      identity.policy.hederaTopicId,
      {
        type: "SWAP_EXECUTED",
        ensName: identity.ensName,
        pair: intent.pair.toUpperCase(),
        timestamp: new Date().toISOString(),
        sepoliaTxHash: receipt.txHash,
        amountIn: receipt.amountIn.toString(),
        amountOut: receipt.amountOut.toString(),
        slippageBps: receipt.effectiveSlippageBps,
      }
    );

    return {
      status: "executed",
      identity,
      quote,
      receipt,
      auditRecord,
    };
  }
}
