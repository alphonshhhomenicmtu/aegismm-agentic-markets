import { afterEach, describe, expect, it, vi } from "vitest";
import {
  AUDIT_CHAIN_GENESIS,
  AgentMarketEngine,
  HederaMirrorReader,
  MockEnsAgentRegistry,
  SequencedAuditLog,
  SimulatedHederaAuditLog,
  SimulatedUniswapExecutor,
  computePolicySnapshotHash,
  extractTxHash,
  verifyAuditTrail,
  type AgentIdentity,
  type AuditRecord,
  type SwapReceipt,
  type TradeIntent,
  type UniswapExecutor,
} from "../src/index.js";

const NOW = 1_700_000_000_000;
const AGENT = "mm-alpha.aegismm.eth";
const TOPIC = "0.0.5123456";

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
    allowedPairs: ["WETH/USDC"],
    hederaTopicId: TOPIC,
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

const FLASH_CRASH: TradeIntent = {
  ...HEALTHY,
  market: { ...HEALTHY.market!, spotPriceUsd: 2100 },
};

function makeStack(uniswap: UniswapExecutor = new SimulatedUniswapExecutor()) {
  const ens = new MockEnsAgentRegistry({ [AGENT]: IDENTITY });
  const raw = new SimulatedHederaAuditLog();
  const log = new SequencedAuditLog(raw);
  const engine = new AgentMarketEngine(ens, uniswap, log, {
    commitIntents: true,
  });
  return { ens, raw, log, engine };
}

/** Three decisions: execute, veto, execute -> six HCS messages. */
async function honestTrail() {
  const stack = makeStack();
  await stack.engine.executeIntent(HEALTHY);
  await stack.engine.executeIntent(FLASH_CRASH);
  await stack.engine.executeIntent(HEALTHY);
  return { ...stack, records: [...stack.raw.records] };
}

const codes = (issues: Array<{ code: string }>) => issues.map((i) => i.code);

describe("Hedera audit integrity: sequenced intent -> outcome trail", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("commits a TRADE_INTENT before every outcome, numbered 1..n and hash-linked", async () => {
    const { records } = await honestTrail();
    expect(records.map((r) => r.event.type)).toEqual([
      "TRADE_INTENT",
      "SWAP_EXECUTED",
      "TRADE_INTENT",
      "RISK_VETOED",
      "TRADE_INTENT",
      "SWAP_EXECUTED",
    ]);
    expect(records.map((r) => r.event.agentSeq)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(records[0].event.prevCommitment).toBe(AUDIT_CHAIN_GENESIS);
    for (let i = 1; i < records.length; i++) {
      expect(records[i].event.prevCommitment).toBe(records[i - 1].commitmentHash);
    }
    expect(records[1].event.intentCommitment).toBe(records[0].commitmentHash);
    expect(records[3].event.intentCommitment).toBe(records[2].commitmentHash);
    expect(records[0].event.policySnapshotHash).toBe(
      await computePolicySnapshotHash(IDENTITY.policy)
    );

    const report = await verifyAuditTrail(records, {
      ensName: AGENT,
      onchainTxHashes: [records[1].event.sepoliaTxHash!, records[5].event.sepoliaTxHash!],
    });
    expect(report).toMatchObject({ intact: true, checkedRecords: 6, lastAgentSeq: 6 });
    expect(report.issues).toEqual([]);
  });

  it("rogue agent drops the RISK_VETOED outcome: gap + unresolved intent", async () => {
    const { records } = await honestTrail();
    const withheld = records.filter((r) => r.event.type !== "RISK_VETOED");
    const report = await verifyAuditTrail(withheld);
    expect(report.intact).toBe(false);
    expect(codes(report.issues)).toEqual(
      expect.arrayContaining(["SEQUENCE_GAP", "CHAIN_BREAK", "UNRESOLVED_INTENT"])
    );
    expect(report.issues.find((i) => i.code === "SEQUENCE_GAP")?.detail).toContain(
      "agentSeq 4..4 missing"
    );
  });

  it("rogue agent drops the whole intent + veto pair: sequence gap still exposes it", async () => {
    const { records } = await honestTrail();
    const report = await verifyAuditTrail([...records.slice(0, 2), ...records.slice(4)]);
    expect(report.intact).toBe(false);
    expect(codes(report.issues)).toEqual(["SEQUENCE_GAP", "CHAIN_BREAK"]);
  });

  it("a swap that is on chain but never reached HCS is flagged on reconciliation", async () => {
    const { records } = await honestTrail();
    const hidden = `0x${"de".repeat(32)}`;
    const report = await verifyAuditTrail(records, {
      onchainTxHashes: [records[1].event.sepoliaTxHash!, hidden],
    });
    expect(codes(report.issues)).toEqual(["UNREPORTED_ONCHAIN_TX"]);
    expect(report.issues[0].detail).toContain(hidden);
  });

  it("reverted swap: the revert tx hash is recorded so wallet history still reconciles", async () => {
    const revertTx = `0x${"ab".repeat(32)}`;
    const reverting: UniswapExecutor = {
      getQuote: (intent) => new SimulatedUniswapExecutor().getQuote(intent),
      executeSwap: async (): Promise<SwapReceipt> => {
        throw new Error(`Sepolia swap reverted: ${revertTx}`);
      },
    };
    const { engine, raw } = makeStack(reverting);
    const result = await engine.executeIntent(HEALTHY);
    expect(result.status).toBe("vetoed");
    expect(result.auditRecord.event.sepoliaTxHash).toBe(revertTx);
    expect(result.auditRecord.event.intentCommitment).toBe(result.intentRecord?.commitmentHash);
    const report = await verifyAuditTrail(raw.records, { onchainTxHashes: [revertTx] });
    expect(report.intact).toBe(true);
  });

  it("an edited payload fails its SHA-256 commitment", async () => {
    const { records } = await honestTrail();
    const tampered: AuditRecord[] = records.map((r, i) =>
      i === 1 ? { ...r, event: { ...r.event, slippageBps: 1 } } : r
    );
    const report = await verifyAuditTrail(tampered);
    expect(codes(report.issues)).toEqual(["COMMITMENT_MISMATCH"]);
  });

  it("replayed or reordered messages and outcomes without intents are rejected", async () => {
    const { records } = await honestTrail();
    const replay = await verifyAuditTrail([
      ...records,
      { ...records[1], sequenceNumber: 99 },
    ]);
    expect(codes(replay.issues)).toEqual(
      expect.arrayContaining(["SEQUENCE_REPLAY", "CHAIN_BREAK", "ORPHAN_OUTCOME"])
    );

    // Legacy engine (no intents) behind the sequencer: chain is fine, intents are not.
    const raw = new SimulatedHederaAuditLog();
    const legacy = new AgentMarketEngine(
      new MockEnsAgentRegistry({ [AGENT]: IDENTITY }),
      new SimulatedUniswapExecutor(),
      new SequencedAuditLog(raw)
    );
    await legacy.executeIntent(HEALTHY);
    const report = await verifyAuditTrail(raw.records);
    expect(codes(report.issues)).toEqual(["MISSING_INTENT"]);
    expect((await verifyAuditTrail(raw.records, { requireIntents: false })).intact).toBe(true);
  });

  it("a restarted agent resumes at N+1 instead of reusing sequence numbers", async () => {
    const { raw } = await honestTrail();
    const restarted = new SequencedAuditLog(raw);
    expect(await restarted.resume(TOPIC, AGENT)).toMatchObject({ seq: 6 });
    const engine = new AgentMarketEngine(
      new MockEnsAgentRegistry({ [AGENT]: IDENTITY }),
      new SimulatedUniswapExecutor(),
      restarted,
      { commitIntents: true }
    );
    await engine.executeIntent(HEALTHY);
    expect(raw.records.slice(-2).map((r) => r.event.agentSeq)).toEqual([7, 8]);
    expect((await verifyAuditTrail(raw.records)).intact).toBe(true);
  });

  it("concurrent intents get distinct, gap-free numbers and a pending tail intent is not an error", async () => {
    const { engine, raw, log } = makeStack();
    await Promise.all([
      engine.executeIntent(HEALTHY),
      engine.executeIntent(FLASH_CRASH),
      engine.executeIntent(HEALTHY),
    ]);
    const seqs = raw.records.map((r) => r.event.agentSeq);
    expect(seqs).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await verifyAuditTrail(raw.records)).intact).toBe(true);

    await log.publishEvent(TOPIC, {
      type: "TRADE_INTENT",
      ensName: AGENT,
      pair: "WETH/USDC",
      timestamp: new Date(NOW).toISOString(),
    });
    const inFlight = await verifyAuditTrail(raw.records);
    expect(inFlight.intact).toBe(true);
    expect(inFlight.pendingIntent).toBe(raw.records[6].commitmentHash);
  });

  it("policy snapshot hash changes when the ENS kill switch flips", async () => {
    const active = await computePolicySnapshotHash(IDENTITY.policy);
    const reordered = await computePolicySnapshotHash({
      ...IDENTITY.policy,
      allowedPairs: [...IDENTITY.policy.allowedPairs].reverse(),
    });
    const revoked = await computePolicySnapshotHash({ ...IDENTITY.policy, status: "revoked" });
    expect(active).toBe(reordered);
    expect(revoked).not.toBe(active);
    expect(extractTxHash("no hash here")).toBeUndefined();
  });

  it("verifies a trail read back through the Hedera Mirror Node REST shape", async () => {
    const { records } = await honestTrail();
    const messages = records.map((r, i) => ({
      sequence_number: i + 1,
      consensus_timestamp: `1700000000.00000000${i}`,
      message: Buffer.from(
        JSON.stringify({ ...r.event, commitmentHash: r.commitmentHash }),
        "utf8"
      ).toString("base64"),
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({ ok: true, json: async () => ({ messages }) })
    );
    const fromMirror = await new HederaMirrorReader().fetchEvents(TOPIC);
    const report = await verifyAuditTrail(fromMirror, { ensName: AGENT });
    expect(report.intact).toBe(true);
    expect(report.headCommitment).toBe(records[5].commitmentHash);
  });
});
