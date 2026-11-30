import type { EnsAgentRegistry } from "../adapters/ens.js";
import type { HederaAuditLog } from "../adapters/hederaMirror.js";
import {
  computePolicySnapshotHash,
  extractTxHash,
} from "../adapters/auditIntegrity.js";
import {
  checkOracleFreshness,
  checkTwapCircuitBreaker,
  computeMinAmountOut,
  type UniswapExecutor,
} from "../adapters/uniswap.js";
import type {
  AgentIdentity,
  AuditEvent,
  AuditRecord,
  ExecutionResult,
  InventorySnapshot,
  TradeIntent,
} from "../types.js";

export const DEFAULT_MAX_INVENTORY_SHARE_BPS = 8000;

export interface InventoryCheckResult {
  withinCap: boolean;
  preTradeShareBps: number;
  postTradeShareBps: number;
  reason?: string;
}

/**
 * Inventory skew guard. Computes the largest single-asset share of vault value
 * before and after the trade. A trade is rejected when it would breach the cap
 * and make skew worse; trades that rebalance toward 50/50 are always allowed,
 * so a skewed vault can recover instead of locking itself up.
 */
export function checkInventoryCap(
  inventory: InventorySnapshot,
  tradeValueUsd: number,
  maxShareBps: number
): InventoryCheckResult {
  const { baseValueUsd, quoteValueUsd, side } = inventory;
  if (
    ![baseValueUsd, quoteValueUsd, tradeValueUsd].every(Number.isFinite) ||
    baseValueUsd < 0 ||
    quoteValueUsd < 0 ||
    baseValueUsd + quoteValueUsd <= 0
  ) {
    return {
      withinCap: false,
      preTradeShareBps: 10_000,
      postTradeShareBps: 10_000,
      reason: "Inventory guard: invalid inventory snapshot",
    };
  }

  const delta = side === "buyBase" ? tradeValueUsd : -tradeValueUsd;
  const postBase = baseValueUsd + delta;
  const postQuote = quoteValueUsd - delta;
  const share = (a: number, b: number) =>
    Math.round((Math.max(a, b) / (a + b)) * 10_000);
  const preTradeShareBps = share(baseValueUsd, quoteValueUsd);

  if (postBase < 0 || postQuote < 0) {
    return {
      withinCap: false,
      preTradeShareBps,
      postTradeShareBps: 10_000,
      reason: `Inventory guard: trade of $${tradeValueUsd} exceeds available ${side === "buyBase" ? "quote" : "base"} inventory`,
    };
  }

  const postTradeShareBps = share(postBase, postQuote);
  if (postTradeShareBps > maxShareBps && postTradeShareBps > preTradeShareBps) {
    return {
      withinCap: false,
      preTradeShareBps,
      postTradeShareBps,
      reason: `Inventory cap breach: post-trade single-asset share ${postTradeShareBps} bps exceeds ENS maxInventoryShareBps ${maxShareBps} bps`,
    };
  }
  return { withinCap: true, preTradeShareBps, postTradeShareBps };
}

export interface PolicyEvaluation {
  allowed: boolean;
  reason?: string;
  effectiveMaxSlippageBps: number;
}

/**
 * Evaluates a TradeIntent against the agent's ENS-resolved policy guardrails,
 * including status revocation, pair allowlist, trade cap, input sanity, a mandatory
 * market snapshot (oracle freshness + TWAP circuit breaker), and the inventory skew cap.
 * Every check fails closed: malformed or missing data is a veto, never a pass.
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
  const veto = (reason: string): PolicyEvaluation => ({
    allowed: false,
    reason,
    effectiveMaxSlippageBps,
  });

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

  if (
    !Number.isFinite(intent.estimatedValueUsd) ||
    intent.estimatedValueUsd <= 0
  ) {
    return veto(
      `Invalid estimatedValueUsd: ${intent.estimatedValueUsd} (must be a positive finite number)`
    );
  }

  if (
    intent.maxSlippageBps !== undefined &&
    (!Number.isInteger(intent.maxSlippageBps) ||
      intent.maxSlippageBps < 0 ||
      intent.maxSlippageBps > 10_000)
  ) {
    return veto(`Invalid intent maxSlippageBps: ${intent.maxSlippageBps}`);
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

  // Fail closed: without a market snapshot the stale-oracle and flash-crash
  // breakers cannot run, so the intent is vetoed instead of silently passing.
  if (!intent.market) {
    return veto(
      "Missing market snapshot: stale-oracle and flash-crash breakers cannot run (fail closed)"
    );
  }

  const nowMs = intent.market.nowMs ?? Date.now();
  const freshness = checkOracleFreshness(
    intent.market.oracleTimestampMs,
    nowMs,
    policy.maxOracleAgeSec
  );
  if (!freshness.fresh) {
    return veto(freshness.reason ?? "Stale oracle rejected");
  }

  let twap;
  try {
    twap = checkTwapCircuitBreaker(
      intent.market.spotPriceUsd,
      intent.market.twapPriceUsd,
      policy.maxTwapDeviationBps
    );
  } catch (error) {
    return veto(
      `Flash-crash circuit breaker: invalid price feed (${(error as Error).message})`
    );
  }
  if (!twap.healthy) {
    return veto(twap.reason ?? "Flash-crash circuit breaker tripped");
  }

  if (intent.inventory) {
    const inventory = checkInventoryCap(
      intent.inventory,
      intent.estimatedValueUsd,
      policy.maxInventoryShareBps ?? DEFAULT_MAX_INVENTORY_SHARE_BPS
    );
    if (!inventory.withinCap) {
      return veto(inventory.reason ?? "Inventory cap breach");
    }
  }

  return {
    allowed: true,
    effectiveMaxSlippageBps,
  };
}

export interface AgentMarketEngineOptions {
  /**
   * Publish a TRADE_INTENT commitment to HCS before any quote or swap, and link
   * every outcome to it via `intentCommitment`. Pair with `SequencedAuditLog` so
   * `verifyAuditTrail` can prove no outcome was withheld. Default false.
   */
  commitIntents?: boolean;
}

/**
 * Coordinates ENS identity/policy resolution, Uniswap execution, and Hedera HCS auditing.
 */
export class AgentMarketEngine {
  constructor(
    private readonly ensRegistry: EnsAgentRegistry,
    private readonly uniswap: UniswapExecutor,
    private readonly hederaLog: HederaAuditLog,
    private readonly options: AgentMarketEngineOptions = {}
  ) {}

  async executeIntent(intent: TradeIntent): Promise<ExecutionResult> {
    const identity = await this.ensRegistry.resolveAgent(intent.ensName);
    const topicId = identity.policy.hederaTopicId;
    const pair = intent.pair.toUpperCase();

    let intentRecord: AuditRecord | undefined;
    if (this.options.commitIntents) {
      // Committed before policy evaluation, quoting, or signing: once this is on
      // HCS, the agent can no longer quietly drop the outcome.
      intentRecord = await this.hederaLog.publishEvent(topicId, {
        type: "TRADE_INTENT",
        ensName: identity.ensName,
        pair,
        timestamp: new Date().toISOString(),
        amountIn: intent.amountIn.toString(),
        policySnapshotHash: await computePolicySnapshotHash(identity.policy),
      });
    }
    const publishOutcome = (
      event: Omit<AuditEvent, "ensName" | "pair" | "timestamp">
    ) =>
      this.hederaLog.publishEvent(topicId, {
        amountIn: intent.amountIn.toString(),
        ...event,
        ensName: identity.ensName,
        pair,
        timestamp: new Date().toISOString(),
        ...(intentRecord ? { intentCommitment: intentRecord.commitmentHash } : {}),
      });

    const evaluation = evaluateTradePolicy(identity, intent);

    if (!evaluation.allowed) {
      const auditRecord = await publishOutcome({
        type: "RISK_VETOED",
        reason: evaluation.reason,
      });

      return {
        status: "vetoed",
        identity,
        auditRecord,
        intentRecord,
        vetoReason: evaluation.reason,
      };
    }

    const quote = await this.uniswap.getQuote(intent);
    const badQuote =
      !Number.isFinite(quote.quotedSlippageBps) ||
      quote.quotedSlippageBps < 0 ||
      quote.expectedAmountOut <= 0n;
    if (
      badQuote ||
      quote.quotedSlippageBps > evaluation.effectiveMaxSlippageBps
    ) {
      const reason = badQuote
        ? `Invalid Uniswap quote: slippage ${quote.quotedSlippageBps} bps, expectedAmountOut ${quote.expectedAmountOut}`
        : `Quoted slippage ${quote.quotedSlippageBps} bps exceeds ENS limit ${evaluation.effectiveMaxSlippageBps} bps`;
      const auditRecord = await publishOutcome({
        type: "RISK_VETOED",
        slippageBps: quote.quotedSlippageBps,
        reason,
      });

      return {
        status: "vetoed",
        identity,
        quote,
        auditRecord,
        intentRecord,
        vetoReason: reason,
      };
    }

    const minAmountOut = computeMinAmountOut(
      quote.expectedAmountOut,
      evaluation.effectiveMaxSlippageBps
    );
    let receipt;
    try {
      receipt = await this.uniswap.executeSwap(intent, minAmountOut);
    } catch (error) {
      const message = (error as Error).message;
      const reason = `Swap execution failed: ${message}`;
      const revertTx = extractTxHash(message);
      // A reverted swap still exists on chain; record its hash so wallet
      // history reconciles against the HCS trail.
      const auditRecord = await publishOutcome({
        type: "RISK_VETOED",
        slippageBps: quote.quotedSlippageBps,
        ...(revertTx ? { sepoliaTxHash: revertTx } : {}),
        reason,
      });
      return {
        status: "vetoed",
        identity,
        quote,
        auditRecord,
        intentRecord,
        vetoReason: reason,
      };
    }

    const auditRecord = await publishOutcome({
      type: "SWAP_EXECUTED",
      sepoliaTxHash: receipt.txHash,
      amountIn: receipt.amountIn.toString(),
      amountOut: receipt.amountOut.toString(),
      slippageBps: receipt.effectiveSlippageBps,
    });

    return {
      status: "executed",
      identity,
      quote,
      receipt,
      auditRecord,
      intentRecord,
    };
  }
}
