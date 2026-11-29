export type HexAddress = `0x${string}`;

export type AgentStatus = "active" | "paused" | "revoked";

export interface AgentPolicy {
  role: string;
  strategy: string;
  status: AgentStatus;
  maxSlippageBps: number;
  maxTradeUsd: number;
  maxTwapDeviationBps: number;
  maxOracleAgeSec: number;
  /** Max share (bps of vault USD value) any single asset may hold after a trade. Default 8000. */
  maxInventoryShareBps?: number;
  allowedPairs: string[];
  hederaTopicId: string;
  hederaAccountId?: string;
}

export interface AgentIdentity {
  ensName: string;
  address: HexAddress;
  policy: AgentPolicy;
  resolvedFrom?: "sepolia-rpc" | "mainnet-rpc" | "offline-mock";
}

export interface MarketSnapshot {
  spotPriceUsd: number;
  twapPriceUsd: number;
  oracleTimestampMs: number;
  nowMs?: number;
  poolFeeTier?: 500 | 3000 | 10000;
  quotedSlippageBps?: number;
}

export interface TradeIntent {
  ensName: string;
  pair: string;
  tokenIn: HexAddress;
  tokenOut: HexAddress;
  amountIn: bigint;
  estimatedValueUsd: number;
  maxSlippageBps?: number;
  /** Required: the engine fails closed and vetoes any intent without a market snapshot. */
  market?: MarketSnapshot;
  inventory?: InventorySnapshot;
}

/**
 * Vault inventory before the trade. `side` says whether the trade buys or sells
 * the pair's base asset (e.g. WETH in WETH/USDC) against the quote asset.
 */
export interface InventorySnapshot {
  baseValueUsd: number;
  quoteValueUsd: number;
  side: "buyBase" | "sellBase";
}

export interface SwapQuote {
  pair: string;
  tokenIn: HexAddress;
  tokenOut: HexAddress;
  amountIn: bigint;
  expectedAmountOut: bigint;
  quotedSlippageBps: number;
  priceImpactBps?: number;
  feeTier?: number;
  routerAddress: HexAddress;
}

export interface SwapReceipt {
  txHash: HexAddress;
  blockNumber: bigint;
  amountIn: bigint;
  amountOut: bigint;
  effectiveSlippageBps: number;
  routerAddress: HexAddress;
}

export type AuditEventType =
  | "POLICY_CHECK"
  | "SWAP_EXECUTED"
  | "RISK_VETOED";

export interface AuditEvent {
  type: AuditEventType;
  ensName: string;
  pair: string;
  timestamp: string;
  sepoliaTxHash?: HexAddress;
  amountIn?: string;
  amountOut?: string;
  slippageBps?: number;
  reason?: string;
  commitmentHash?: string;
}

export interface AuditRecord {
  topicId: string;
  sequenceNumber: number;
  consensusTimestamp: string;
  event: AuditEvent;
  commitmentHash: string;
}

export interface AgentReputation {
  ensName: string;
  topicId: string;
  totalEvents: number;
  executedSwaps: number;
  vetoedTrades: number;
  complianceRate: number;
  averageSlippageBps: number;
  score: number;
}

export interface ExecutionResult {
  status: "executed" | "vetoed";
  identity: AgentIdentity;
  quote?: SwapQuote;
  receipt?: SwapReceipt;
  auditRecord: AuditRecord;
  vetoReason?: string;
}
