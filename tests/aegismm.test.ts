import { describe, expect, it, vi } from "vitest";
import {
  AgentMarketEngine,
  DEFAULT_DEMO_IDENTITIES,
  FallbackEnsAgentRegistry,
  HederaMirrorReader,
  MockEnsAgentRegistry,
  SimulatedHederaAuditLog,
  SimulatedUniswapExecutor,
  checkOracleFreshness,
  checkTwapCircuitBreaker,
  computeAgentReputation,
  computeConstantProductAmountOut,
  computeDecisionCommitment,
  computeMinAmountOut,
  computePriceImpactBps,
  computeSlippageBps,
  computeTwapDeviationBps,
  createUniswapV3PoolModel,
  evaluateTradePolicy,
  parseAgentPolicyFromRecords,
  sqrtPriceX96ToPrice,
  verifyDecisionCommitment,
  type AgentIdentity,
  type AuditEvent,
  type AuditRecord,
  type EnsAgentRegistry,
  type SwapQuote,
  type SwapReceipt,
  type TradeIntent,
  type UniswapExecutor,
} from "../src/index.js";

const SAMPLE_IDENTITY: AgentIdentity = {
  ensName: "mm-alpha.aegismm.eth",
  address: "0x1111111111111111111111111111111111111111",
  resolvedFrom: "offline-mock",
  policy: {
    role: "market-maker",
    strategy: "uniswap-v4-dynamic-spread",
    status: "active",
    maxSlippageBps: 50,
    maxTradeUsd: 1000,
    maxTwapDeviationBps: 250,
    maxOracleAgeSec: 60,
    allowedPairs: ["WETH/USDC", "WBTC/USDC"],
    hederaTopicId: "0.0.5123456",
    hederaAccountId: "0.0.5123400",
  },
};

const SAMPLE_INTENT: TradeIntent = {
  ensName: "mm-alpha.aegismm.eth",
  pair: "WETH/USDC",
  tokenIn: "0x2222222222222222222222222222222222222222",
  tokenOut: "0x3333333333333333333333333333333333333333",
  amountIn: 1_000_000_000_000_000_000n,
  estimatedValueUsd: 500,
  market: {
    spotPriceUsd: 2500,
    twapPriceUsd: 2502,
    oracleTimestampMs: 1_700_000_000_000 - 5_000,
    nowMs: 1_700_000_000_000,
  },
};

describe("ENS Policy Parsing, Validation & Fallback", () => {
  it("parses valid ENS text records into AgentPolicy with defaults", () => {
    const policy = parseAgentPolicyFromRecords({
      role: "intent-solver",
      strategy: "uniswap-v4-twap",
      maxSlippageBps: "35",
      maxTradeUsd: "2500",
      allowedPairs: "WETH/USDC, UNI/USDC",
      hederaTopicId: "0.0.998877",
      hederaAccountId: "0.0.998800",
    });

    expect(policy).toEqual({
      role: "intent-solver",
      strategy: "uniswap-v4-twap",
      status: "active",
      maxSlippageBps: 35,
      maxTradeUsd: 2500,
      maxTwapDeviationBps: 250,
      maxOracleAgeSec: 60,
      allowedPairs: ["WETH/USDC", "UNI/USDC"],
      hederaTopicId: "0.0.998877",
      hederaAccountId: "0.0.998800",
    });
  });

  it("parses revoked status and custom TWAP/oracle caps", () => {
    const policy = parseAgentPolicyFromRecords({
      status: "revoked",
      maxSlippageBps: "40",
      maxTradeUsd: "1500",
      maxTwapDeviationBps: "150",
      maxOracleAgeSec: "30",
      hederaTopicId: "0.0.123456",
    });
    expect(policy.status).toBe("revoked");
    expect(policy.maxTwapDeviationBps).toBe(150);
    expect(policy.maxOracleAgeSec).toBe(30);
  });

  it("rejects invalid agent.status", () => {
    expect(() =>
      parseAgentPolicyFromRecords({
        status: "compromised",
        hederaTopicId: "0.0.123456",
      })
    ).toThrow(/agent\.status/);
  });

  it("rejects out-of-range maxSlippageBps", () => {
    expect(() =>
      parseAgentPolicyFromRecords({
        maxSlippageBps: "9000",
        hederaTopicId: "0.0.123456",
      })
    ).toThrow(/maxSlippageBps/);
  });

  it("rejects non-positive maxTradeUsd and maxOracleAgeSec", () => {
    expect(() =>
      parseAgentPolicyFromRecords({
        maxTradeUsd: "0",
        hederaTopicId: "0.0.123456",
      })
    ).toThrow(/maxTradeUsd/);
    expect(() =>
      parseAgentPolicyFromRecords({
        maxOracleAgeSec: "-5",
        hederaTopicId: "0.0.123456",
      })
    ).toThrow(/maxOracleAgeSec/);
  });

  it("rejects missing or malformed Hedera topic ID", () => {
    expect(() =>
      parseAgentPolicyFromRecords({
        maxSlippageBps: "50",
        maxTradeUsd: "1000",
        hederaTopicId: "invalid-topic",
      })
    ).toThrow(/hederaTopicId/);
  });

  it("falls back to MockEnsAgentRegistry when primary RPC fails", async () => {
    const failingPrimary: EnsAgentRegistry = {
      resolveAgent: async () => {
        throw new Error("RPC timeout");
      },
    };
    const fallback = new FallbackEnsAgentRegistry(
      failingPrimary,
      new MockEnsAgentRegistry(DEFAULT_DEMO_IDENTITIES)
    );
    const resolved = await fallback.resolveAgent("agent.aegismm.eth");
    expect(resolved.ensName).toBe("agent.aegismm.eth");
    expect(resolved.resolvedFrom).toBe("offline-mock");
  });
});

describe("Uniswap v3/v4 Math & Circuit Breakers", () => {
  it("computes minAmountOut accurately for 50 bps and 100 bps", () => {
    expect(computeMinAmountOut(10_000n, 50)).toBe(9_950n);
    expect(computeMinAmountOut(1_000_000n, 100)).toBe(990_000n);
  });

  it("rejects negative expectedAmountOut or invalid slippage bps", () => {
    expect(() => computeMinAmountOut(-1n, 50)).toThrow();
    expect(() => computeMinAmountOut(1000n, 10_001)).toThrow();
  });

  it("computes realized slippage in bps", () => {
    expect(computeSlippageBps(10_000n, 9_960n)).toBe(40);
    expect(computeSlippageBps(10_000n, 10_050n)).toBe(0);
    expect(computeSlippageBps(0n, 100n)).toBe(0);
  });

  it("converts sqrtPriceX96 to human-readable price", () => {
    // sqrt(2500 / 10^12) * 2^96 ~= 3961408125713216879677197
    const sqrtPriceX96 = 3_961_408_125_713_216_879_677_197n;
    const price = sqrtPriceX96ToPrice(sqrtPriceX96, 18, 6);
    expect(price).toBeGreaterThan(2490);
    expect(price).toBeLessThan(2510);
  });

  it("rejects non-positive sqrtPriceX96", () => {
    expect(() => sqrtPriceX96ToPrice(0n)).toThrow();
  });

  it("computes constant-product amountOut with Uniswap fee tier", () => {
    const out3000 = computeConstantProductAmountOut(
      1_000_000_000_000_000_000n,
      500_000_000_000_000_000_000n,
      1_500_000_000_000n,
      3000
    );
    const out500 = computeConstantProductAmountOut(
      1_000_000_000_000_000_000n,
      500_000_000_000_000_000_000n,
      1_500_000_000_000n,
      500
    );
    expect(out500).toBeGreaterThan(out3000);
    expect(out3000).toBeGreaterThan(2_980_000_000n);
  });

  it("rejects invalid reserves or fee tiers in constant-product math", () => {
    expect(() => computeConstantProductAmountOut(0n, 100n, 100n)).toThrow();
    expect(() => computeConstantProductAmountOut(10n, 0n, 100n)).toThrow();
    expect(() =>
      computeConstantProductAmountOut(10n, 100n, 100n, 1_000_000)
    ).toThrow();
  });

  it("computes price impact and TWAP deviation bps", () => {
    expect(computePriceImpactBps(5_000_000_000_000_000_000n, 500_000_000_000_000_000_000n)).toBe(99);
    expect(computeTwapDeviationBps(2250, 2500)).toBe(1000);
  });

  it("triggers TWAP circuit breaker and stale oracle checks deterministically", () => {
    const twapFail = checkTwapCircuitBreaker(2180, 2500, 250);
    expect(twapFail.healthy).toBe(false);
    expect(twapFail.deviationBps).toBe(1280);

    const oracleFail = checkOracleFreshness(1_000_000, 1_185_000, 60);
    expect(oracleFail.fresh).toBe(false);
    expect(oracleFail.ageSec).toBe(185);
  });

  it("constructs a @uniswap/v3-sdk Pool model and Percent slippage tolerance", () => {
    const model = createUniswapV3PoolModel({
      token0Address: "0x2222222222222222222222222222222222222222",
      token0Decimals: 18,
      token0Symbol: "WETH",
      token1Address: "0x3333333333333333333333333333333333333333",
      token1Decimals: 6,
      token1Symbol: "USDC",
      feeTier: 3000,
      sqrtPriceX96: 3_961_408_125_713_216_879_677_197n,
      liquidity: 10_000_000_000_000_000_000n,
    });

    expect(Number(model.token0PriceUsd)).toBeGreaterThan(2490);
    expect(Number(model.token0PriceUsd)).toBeLessThan(2510);
    expect(model.slippagePercent(50).toFixed(2)).toBe("0.50");
    expect(model.pool.fee).toBe(3000);
  });
});

describe("4-Scenario Adversarial Stress Lab & Market Engine", () => {
  it("Scenario 1: Flash-crash circuit breaker vetoes trade when spot deviates from TWAP", async () => {
    const ens = new MockEnsAgentRegistry({ "mm-alpha.aegismm.eth": SAMPLE_IDENTITY });
    const uniswap = new SimulatedUniswapExecutor();
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const nowMs = 1_700_000_000_000;
    const result = await engine.executeIntent({
      ...SAMPLE_INTENT,
      market: {
        spotPriceUsd: 2150,
        twapPriceUsd: 2500,
        oracleTimestampMs: nowMs - 5_000,
        nowMs,
      },
    });

    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("Flash-crash circuit breaker");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });

  it("Scenario 2: Stale-oracle reject vetoes trade when feed exceeds maxOracleAgeSec", async () => {
    const ens = new MockEnsAgentRegistry({ "mm-alpha.aegismm.eth": SAMPLE_IDENTITY });
    const uniswap = new SimulatedUniswapExecutor();
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const nowMs = 1_700_000_000_000;
    const result = await engine.executeIntent({
      ...SAMPLE_INTENT,
      market: {
        spotPriceUsd: 2500,
        twapPriceUsd: 2502,
        oracleTimestampMs: nowMs - 180_000,
        nowMs,
      },
    });

    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("Stale oracle rejected");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });

  it("Scenario 3: Slippage ceiling block vetoes trade when quoted slippage exceeds ENS limit", async () => {
    const ens: EnsAgentRegistry = {
      resolveAgent: async () => SAMPLE_IDENTITY,
    };
    const uniswap: UniswapExecutor = {
      getQuote: async (intent): Promise<SwapQuote> => ({
        pair: intent.pair,
        tokenIn: intent.tokenIn,
        tokenOut: intent.tokenOut,
        amountIn: intent.amountIn,
        expectedAmountOut: 2500_000_000n,
        quotedSlippageBps: 120,
        routerAddress: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
      }),
      executeSwap: async () => {
        throw new Error("Should not execute high-slippage trade");
      },
    };
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const result = await engine.executeIntent(SAMPLE_INTENT);

    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("120 bps");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });

  it("Scenario 4: ENS policy revocation immediately halts execution", async () => {
    const ens = new MockEnsAgentRegistry({ "mm-alpha.aegismm.eth": SAMPLE_IDENTITY });
    ens.setAgentStatus("mm-alpha.aegismm.eth", "revoked");
    const uniswap = new SimulatedUniswapExecutor();
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const result = await engine.executeIntent(SAMPLE_INTENT);

    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("ENS policy revoked");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });

  it("Scenario 4b: ENS paused status also halts execution until reactivated", async () => {
    const ens = new MockEnsAgentRegistry({ "mm-alpha.aegismm.eth": SAMPLE_IDENTITY });
    ens.setAgentStatus("mm-alpha.aegismm.eth", "paused");
    const uniswap = new SimulatedUniswapExecutor();
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const result = await engine.executeIntent(SAMPLE_INTENT);

    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("ENS policy paused");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });

  it("vetoes trade when pair is not allowed or trade exceeds maxTradeUsd", async () => {
    const ens = new MockEnsAgentRegistry({ "mm-alpha.aegismm.eth": SAMPLE_IDENTITY });
    const uniswap = new SimulatedUniswapExecutor();
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const badPair = await engine.executeIntent({
      ...SAMPLE_INTENT,
      pair: "DOGE/USDC",
    });
    expect(badPair.status).toBe("vetoed");
    expect(badPair.vetoReason).toContain("DOGE/USDC");

    const evalOver = evaluateTradePolicy(SAMPLE_IDENTITY, {
      ...SAMPLE_INTENT,
      estimatedValueUsd: 5000,
    });
    expect(evalOver.allowed).toBe(false);
    expect(evalOver.reason).toContain("maxTradeUsd");
  });

  it("executes swap within ENS limits and logs SWAP_EXECUTED with SHA-256 commitment", async () => {
    let capturedMinOut = 0n;
    const ens: EnsAgentRegistry = {
      resolveAgent: async () => SAMPLE_IDENTITY,
    };
    const uniswap: UniswapExecutor = {
      getQuote: async (intent): Promise<SwapQuote> => ({
        pair: intent.pair,
        tokenIn: intent.tokenIn,
        tokenOut: intent.tokenOut,
        amountIn: intent.amountIn,
        expectedAmountOut: 100_000n,
        quotedSlippageBps: 20,
        routerAddress: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
      }),
      executeSwap: async (intent, minOut): Promise<SwapReceipt> => {
        capturedMinOut = minOut;
        return {
          txHash: "0xaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
          blockNumber: 7123456n,
          amountIn: intent.amountIn,
          amountOut: 99_800n,
          effectiveSlippageBps: 20,
          routerAddress: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
        };
      },
    };
    const hedera = new SimulatedHederaAuditLog();
    const engine = new AgentMarketEngine(ens, uniswap, hedera);

    const result = await engine.executeIntent(SAMPLE_INTENT);

    expect(result.status).toBe("executed");
    expect(capturedMinOut).toBe(99_500n);
    expect(result.receipt?.txHash).toMatch(/^0x[a-f0-9]{64}$/);
    expect(result.auditRecord.commitmentHash).toMatch(/^0x[a-f0-9]{64}$/);
    expect(
      await verifyDecisionCommitment(
        result.auditRecord.event,
        result.auditRecord.commitmentHash
      )
    ).toBe(true);
  });
});

describe("Hedera HCS Commitment Integrity & Mirror Reader", () => {
  it("produces deterministic SHA-256 commitment and detects tampering", async () => {
    const event: AuditEvent = {
      type: "SWAP_EXECUTED",
      ensName: "agent.aegismm.eth",
      pair: "WETH/USDC",
      timestamp: "2026-12-03T12:00:00.000Z",
      slippageBps: 18,
    };

    const hashA = await computeDecisionCommitment(event);
    const hashB = await computeDecisionCommitment({ ...event });
    expect(hashA).toBe(hashB);
    expect(await verifyDecisionCommitment(event, hashA)).toBe(true);

    const tampered: AuditEvent = { ...event, slippageBps: 99 };
    expect(await verifyDecisionCommitment(tampered, hashA)).toBe(false);
  });

  it("produces identical SHA-256 commitments regardless of object key insertion order", async () => {
    const eventA: AuditEvent = {
      type: "SWAP_EXECUTED",
      ensName: "agent.aegismm.eth",
      pair: "WETH/USDC",
      timestamp: "2026-12-03T12:00:00.000Z",
      slippageBps: 18,
    };
    const eventB: AuditEvent = {
      slippageBps: 18,
      timestamp: "2026-12-03T12:00:00.000Z",
      pair: "WETH/USDC",
      ensName: "agent.aegismm.eth",
      type: "SWAP_EXECUTED",
    };

    expect(await computeDecisionCommitment(eventA)).toBe(
      await computeDecisionCommitment(eventB)
    );
  });

  it("decodes Hedera Mirror Node REST HCS topic messages", async () => {
    const sampleEvent: AuditEvent = {
      type: "RISK_VETOED",
      ensName: "agent.aegismm.eth",
      pair: "WETH/USDC",
      timestamp: "2026-12-03T12:05:00.000Z",
      reason: "Stale oracle rejected",
    };
    const encoded = Buffer.from(JSON.stringify(sampleEvent), "utf8").toString(
      "base64"
    );

    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        messages: [
          {
            sequence_number: 7,
            consensus_timestamp: "1700000000.000000000",
            message: encoded,
          },
        ],
      }),
    });
    vi.stubGlobal("fetch", fetchMock);

    try {
      const reader = new HederaMirrorReader();
      const records = await reader.fetchEvents("0.0.5123456");
      expect(records).toHaveLength(1);
      expect(records[0].sequenceNumber).toBe(7);
      expect(records[0].event.type).toBe("RISK_VETOED");
      expect(records[0].commitmentHash).toMatch(/^0x[a-f0-9]{64}$/);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("computes deterministic reputation from audit records", async () => {
    const records: AuditRecord[] = [
      {
        topicId: "0.0.5123456",
        sequenceNumber: 1,
        consensusTimestamp: "2026-12-03T12:00:00Z",
        commitmentHash: "0x" + "1".repeat(64),
        event: {
          type: "SWAP_EXECUTED",
          ensName: "mm-alpha.aegismm.eth",
          pair: "WETH/USDC",
          timestamp: "2026-12-03T12:00:00Z",
          slippageBps: 15,
        },
      },
      {
        topicId: "0.0.5123456",
        sequenceNumber: 2,
        consensusTimestamp: "2026-12-03T12:01:00Z",
        commitmentHash: "0x" + "2".repeat(64),
        event: {
          type: "SWAP_EXECUTED",
          ensName: "mm-alpha.aegismm.eth",
          pair: "WETH/USDC",
          timestamp: "2026-12-03T12:01:00Z",
          slippageBps: 25,
        },
      },
    ];

    const rep = computeAgentReputation(
      "mm-alpha.aegismm.eth",
      "0.0.5123456",
      records
    );
    expect(rep.executedSwaps).toBe(2);
    expect(rep.vetoedTrades).toBe(0);
    expect(rep.complianceRate).toBe(1);
    expect(rep.averageSlippageBps).toBe(20);
    expect(rep.score).toBe(89);
  });
});
