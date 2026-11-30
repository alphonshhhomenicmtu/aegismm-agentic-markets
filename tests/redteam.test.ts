import { describe, expect, it } from "vitest";
import {
  AgentMarketEngine,
  MockEnsAgentRegistry,
  SimulatedHederaAuditLog,
  SimulatedUniswapExecutor,
  checkInventoryCap,
  checkOracleFreshness,
  evaluateTradePolicy,
  parseAgentPolicyFromRecords,
  type AgentIdentity,
  type TradeIntent,
  type UniswapExecutor,
} from "../src/index.js";

const NOW = 1_700_000_000_000;
const AGENT = "mm-alpha.aegismm.eth";

const IDENTITY: AgentIdentity = {
  ensName: AGENT,
  address: "0x1111111111111111111111111111111111111111",
  resolvedFrom: "offline-mock",
  policy: {
    role: "market-maker",
    strategy: "uniswap-v3-guarded-spread",
    status: "active",
    maxSlippageBps: 50,
    maxTradeUsd: 1000,
    maxTwapDeviationBps: 250,
    maxOracleAgeSec: 60,
    maxInventoryShareBps: 7000,
    allowedPairs: ["WETH/USDC"],
    hederaTopicId: "0.0.5123456",
  },
};

const HEALTHY: TradeIntent = {
  ensName: AGENT,
  pair: "WETH/USDC",
  tokenIn: "0x2222222222222222222222222222222222222222",
  tokenOut: "0x3333333333333333333333333333333333333333",
  amountIn: 1_000_000_000_000_000n,
  estimatedValueUsd: 500,
  market: {
    spotPriceUsd: 2500,
    twapPriceUsd: 2502,
    oracleTimestampMs: NOW - 5_000,
    nowMs: NOW,
    quotedSlippageBps: 20,
  },
};

function makeEngine() {
  const hedera = new SimulatedHederaAuditLog();
  const engine = new AgentMarketEngine(
    new MockEnsAgentRegistry({ [AGENT]: IDENTITY }),
    new SimulatedUniswapExecutor(),
    hedera
  );
  return { engine, hedera };
}

describe("Red-team: fail-closed market data", () => {
  it("vetoes an intent with no market snapshot instead of skipping both breakers", async () => {
    const { engine, hedera } = makeEngine();
    const { market: _omit, ...noMarket } = HEALTHY;
    const result = await engine.executeIntent(noMarket);
    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("Missing market snapshot");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });

  it.each([Number.NaN, 0, -1, Number.POSITIVE_INFINITY])(
    "stale oracle: rejects invalid oracle timestamp %s",
    (ts) => {
      expect(checkOracleFreshness(ts, NOW, 60).fresh).toBe(false);
      const evaluation = evaluateTradePolicy(IDENTITY, {
        ...HEALTHY,
        market: { ...HEALTHY.market!, oracleTimestampMs: ts },
      });
      expect(evaluation.allowed).toBe(false);
      expect(evaluation.reason).toContain("Stale oracle rejected");
    }
  );

  it("stale oracle: rejects a future-dated timestamp that would read as age 0", () => {
    const result = checkOracleFreshness(NOW + 3_600_000, NOW, 60);
    expect(result.fresh).toBe(false);
    expect(result.reason).toContain("in the future");
    // small clock skew is tolerated
    expect(checkOracleFreshness(NOW + 2_000, NOW, 60).fresh).toBe(true);
  });

  it("stale oracle: boundary at exactly maxOracleAgeSec passes, one second over fails", () => {
    expect(checkOracleFreshness(NOW - 60_000, NOW, 60).fresh).toBe(true);
    expect(checkOracleFreshness(NOW - 61_000, NOW, 60).fresh).toBe(false);
  });

  it.each([
    [Number.NaN, 2500],
    [0, 2500],
    [2500, -1],
  ])("flash crash: malformed price feed spot=%s twap=%s is an audited veto, not a throw", async (spot, twap) => {
    const { engine, hedera } = makeEngine();
    const result = await engine.executeIntent({
      ...HEALTHY,
      market: { ...HEALTHY.market!, spotPriceUsd: spot, twapPriceUsd: twap },
    });
    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("invalid price feed");
    expect(hedera.records).toHaveLength(1);
  });

  it("flash crash: pump above TWAP trips the breaker as well as a dump", () => {
    const evaluation = evaluateTradePolicy(IDENTITY, {
      ...HEALTHY,
      market: { ...HEALTHY.market!, spotPriceUsd: 2800, twapPriceUsd: 2500 },
    });
    expect(evaluation.allowed).toBe(false);
    expect(evaluation.reason).toContain("Flash-crash circuit breaker");
  });
});

describe("Red-team: malformed intent sizing", () => {
  it.each([Number.NaN, -500, 0])(
    "vetoes estimatedValueUsd=%s so NaN cannot slip past maxTradeUsd",
    (value) => {
      const evaluation = evaluateTradePolicy(IDENTITY, {
        ...HEALTHY,
        estimatedValueUsd: value,
      });
      expect(evaluation.allowed).toBe(false);
      expect(evaluation.reason).toContain("Invalid estimatedValueUsd");
    }
  );

  it.each([Number.NaN, -5, 1.5, 20_000])(
    "vetoes intent maxSlippageBps=%s",
    (bps) => {
      const evaluation = evaluateTradePolicy(IDENTITY, {
        ...HEALTHY,
        maxSlippageBps: bps,
      });
      expect(evaluation.allowed).toBe(false);
    }
  );

  it("vetoes a NaN-slippage quote from a faulty executor", async () => {
    const hedera = new SimulatedHederaAuditLog();
    let executed = false;
    const uniswap: UniswapExecutor = {
      getQuote: async (intent) => ({
        pair: intent.pair,
        tokenIn: intent.tokenIn,
        tokenOut: intent.tokenOut,
        amountIn: intent.amountIn,
        expectedAmountOut: 1_000n,
        quotedSlippageBps: Number.NaN,
        routerAddress: "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E",
      }),
      executeSwap: async () => {
        executed = true;
        throw new Error("must not execute");
      },
    };
    const engine = new AgentMarketEngine(
      new MockEnsAgentRegistry({ [AGENT]: IDENTITY }),
      uniswap,
      hedera
    );
    const result = await engine.executeIntent(HEALTHY);
    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("Invalid Uniswap quote");
    expect(executed).toBe(false);
  });

  it("records a swap revert on the audit trail instead of throwing", async () => {
    const hedera = new SimulatedHederaAuditLog();
    const simulator = new SimulatedUniswapExecutor();
    // Quote passes policy, but the on-chain minAmountOut guard reverts at execution.
    const reverting: UniswapExecutor = {
      getQuote: (intent) => simulator.getQuote(intent),
      executeSwap: async () => {
        throw new Error("Too little received");
      },
    };
    const engine = new AgentMarketEngine(
      new MockEnsAgentRegistry({ [AGENT]: IDENTITY }),
      reverting,
      hedera
    );
    const result = await engine.executeIntent(HEALTHY);
    expect(result.status).toBe("vetoed");
    expect(result.vetoReason).toContain("Swap execution failed: Too little received");
    expect(hedera.records[0].event.type).toBe("RISK_VETOED");
  });
});

describe("Red-team: inventory skew cap", () => {
  it("vetoes a buy that pushes WETH share past the ENS cap", () => {
    const evaluation = evaluateTradePolicy(IDENTITY, {
      ...HEALTHY,
      estimatedValueUsd: 500,
      inventory: { baseValueUsd: 1100, quoteValueUsd: 900, side: "buyBase" },
    });
    expect(evaluation.allowed).toBe(false);
    expect(evaluation.reason).toContain("Inventory cap breach");
  });

  it("allows a rebalancing trade even when the vault is already over the cap", () => {
    const check = checkInventoryCap(
      { baseValueUsd: 1800, quoteValueUsd: 200, side: "sellBase" },
      500,
      7000
    );
    expect(check.preTradeShareBps).toBe(9000);
    expect(check.postTradeShareBps).toBe(6500);
    expect(check.withinCap).toBe(true);
  });

  it("vetoes a trade larger than the inventory available to pay for it", () => {
    const check = checkInventoryCap(
      { baseValueUsd: 900, quoteValueUsd: 100, side: "buyBase" },
      500,
      10_000
    );
    expect(check.withinCap).toBe(false);
    expect(check.reason).toContain("exceeds available quote inventory");
  });

  it("rejects a malformed inventory snapshot", () => {
    expect(
      checkInventoryCap({ baseValueUsd: Number.NaN, quoteValueUsd: 1, side: "buyBase" }, 1, 8000).withinCap
    ).toBe(false);
    expect(
      checkInventoryCap({ baseValueUsd: 0, quoteValueUsd: 0, side: "buyBase" }, 1, 8000).withinCap
    ).toBe(false);
  });

  it("parses agent.maxInventoryShareBps from ENS and rejects out-of-range values", () => {
    const base = { hederaTopicId: "0.0.1" };
    expect(
      parseAgentPolicyFromRecords({ ...base, maxInventoryShareBps: "7500" }).maxInventoryShareBps
    ).toBe(7500);
    expect(parseAgentPolicyFromRecords(base).maxInventoryShareBps).toBeUndefined();
    expect(() => parseAgentPolicyFromRecords({ ...base, maxInventoryShareBps: "4000" })).toThrow();
    expect(() => parseAgentPolicyFromRecords({ ...base, maxInventoryShareBps: "abc" })).toThrow();
  });
});

describe("Red-team: circuit-breaker recovery", () => {
  it("trips on a flash crash, then executes once spot reconverges to TWAP", async () => {
    const { engine, hedera } = makeEngine();
    const crashed = await engine.executeIntent({
      ...HEALTHY,
      market: { ...HEALTHY.market!, spotPriceUsd: 2100 },
    });
    expect(crashed.status).toBe("vetoed");

    const recovered = await engine.executeIntent(HEALTHY);
    expect(recovered.status).toBe("executed");
    expect(hedera.records.map((r) => r.event.type)).toEqual([
      "RISK_VETOED",
      "SWAP_EXECUTED",
    ]);
  });

  it("stays tripped while the oracle is stale and recovers on a fresh tick", async () => {
    const { engine } = makeEngine();
    const stale = await engine.executeIntent({
      ...HEALTHY,
      market: { ...HEALTHY.market!, oracleTimestampMs: NOW - 120_000 },
    });
    expect(stale.status).toBe("vetoed");
    const fresh = await engine.executeIntent(HEALTHY);
    expect(fresh.status).toBe("executed");
  });

  it("revoked -> active ENS status resumes execution", async () => {
    const ens = new MockEnsAgentRegistry({ [AGENT]: IDENTITY });
    const engine = new AgentMarketEngine(
      ens,
      new SimulatedUniswapExecutor(),
      new SimulatedHederaAuditLog()
    );
    ens.setAgentStatus(AGENT, "revoked");
    expect((await engine.executeIntent(HEALTHY)).status).toBe("vetoed");
    ens.setAgentStatus(AGENT, "active");
    expect((await engine.executeIntent(HEALTHY)).status).toBe("executed");
  });
});
