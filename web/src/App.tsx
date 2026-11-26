import { useEffect, useMemo, useRef, useState } from "react";
import {
  AgentMarketEngine,
  DEFAULT_DEMO_IDENTITIES,
  HederaMirrorReader,
  MockEnsAgentRegistry,
  SimulatedHederaAuditLog,
  SimulatedUniswapExecutor,
  ViemEnsAgentRegistry,
  computeAgentReputation,
  verifyDecisionCommitment,
  type AgentIdentity,
  type AuditRecord,
  type ExecutionResult,
  type TradeIntent,
} from "@aegismm/core";

const AGENT_NAME = "agent.aegismm.eth";
const WETH_SEPOLIA = "0x2222222222222222222222222222222222222222" as const;
const USDC_SEPOLIA = "0x3333333333333333333333333333333333333333" as const;

interface SlippagePoint {
  seq: number;
  bps: number;
  status: "executed" | "vetoed";
}

export default function App() {
  const ensRegistryRef = useRef(new MockEnsAgentRegistry(DEFAULT_DEMO_IDENTITIES));
  const uniswapRef = useRef(new SimulatedUniswapExecutor());
  const hederaRef = useRef(new SimulatedHederaAuditLog());

  const [identity, setIdentity] = useState<AgentIdentity>(
    DEFAULT_DEMO_IDENTITIES[AGENT_NAME]
  );
  const [auditRecords, setAuditRecords] = useState<AuditRecord[]>([]);
  const [lastResult, setLastResult] = useState<ExecutionResult | null>(null);
  const [slippageHistory, setSlippageHistory] = useState<SlippagePoint[]>([]);
  const [wethSharePct, setWethSharePct] = useState<number>(50);
  const [ensLookupInput, setEnsLookupInput] = useState<string>("vitalik.eth");
  const [ensLookupNote, setEnsLookupNote] = useState<string>("");
  const [mirrorNote, setMirrorNote] = useState<string>("");
  const [verifiedHashes, setVerifiedHashes] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<boolean>(false);
  const [sessionVersion, setSessionVersion] = useState<number>(0);

  const engine = useMemo(
    () =>
      new AgentMarketEngine(
        ensRegistryRef.current,
        uniswapRef.current,
        hederaRef.current
      ),
    [sessionVersion]
  );

  const reputation = useMemo(
    () =>
      computeAgentReputation(
        identity.ensName,
        identity.policy.hederaTopicId,
        auditRecords
      ),
    [identity, auditRecords]
  );

  async function seedBaseline(): Promise<void> {
    ensRegistryRef.current = new MockEnsAgentRegistry(DEFAULT_DEMO_IDENTITIES);
    uniswapRef.current = new SimulatedUniswapExecutor();
    hederaRef.current = new SimulatedHederaAuditLog();
    setSessionVersion((v) => v + 1);
    setIdentity(DEFAULT_DEMO_IDENTITIES[AGENT_NAME]);
    setAuditRecords([]);
    setSlippageHistory([]);
    setWethSharePct(50);
    setVerifiedHashes({});
    setLastResult(null);
    setMirrorNote("");
    setEnsLookupNote("");
  }

  useEffect(() => {
    void seedBaseline();
  }, []);

  async function runScenario(
    kind:
      | "normal"
      | "flash-crash"
      | "stale-oracle"
      | "slippage-block"
      | "ens-revoked"
  ): Promise<void> {
    setBusy(true);
    try {
      const nowMs = Date.now();

      if (kind === "ens-revoked") {
        ensRegistryRef.current.setAgentStatus(AGENT_NAME, "revoked");
      } else {
        ensRegistryRef.current.setAgentStatus(AGENT_NAME, "active");
      }

      const updatedIdentity = await ensRegistryRef.current.resolveAgent(AGENT_NAME);
      setIdentity(updatedIdentity);

      const baseIntent: TradeIntent = {
        ensName: AGENT_NAME,
        pair: "WETH/USDC",
        tokenIn: WETH_SEPOLIA,
        tokenOut: USDC_SEPOLIA,
        amountIn: 500_000_000_000_000_000n,
        estimatedValueUsd: 1250,
        market: {
          spotPriceUsd: 2500,
          twapPriceUsd: 2505,
          oracleTimestampMs: nowMs - 4_000,
          nowMs,
          poolFeeTier: 3000,
          quotedSlippageBps: 18,
        },
      };

      if (kind === "flash-crash") {
        baseIntent.market = {
          ...baseIntent.market!,
          spotPriceUsd: 2180,
          twapPriceUsd: 2505,
        };
      } else if (kind === "stale-oracle") {
        baseIntent.market = {
          ...baseIntent.market!,
          oracleTimestampMs: nowMs - 185_000,
        };
      } else if (kind === "slippage-block") {
        baseIntent.market = {
          ...baseIntent.market!,
          quotedSlippageBps: 115,
        };
      }

      const result = await engine.executeIntent(baseIntent);
      setLastResult(result);
      const records = await hederaRef.current.fetchEvents(
        updatedIdentity.policy.hederaTopicId
      );
      setAuditRecords([...records].reverse());

      const recordedBps =
        result.receipt?.effectiveSlippageBps ??
        result.quote?.quotedSlippageBps ??
        0;
      setSlippageHistory((prev) => [
        ...prev.slice(-11),
        {
          seq: result.auditRecord.sequenceNumber,
          bps: recordedBps,
          status: result.status,
        },
      ]);

      if (result.status === "executed") {
        setWethSharePct((prev) => Math.max(20, Math.min(80, prev - 4)));
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleToggleRevoke(): Promise<void> {
    const nextStatus =
      identity.policy.status === "revoked" ? "active" : "revoked";
    ensRegistryRef.current.setAgentStatus(AGENT_NAME, nextStatus);
    const updated = await ensRegistryRef.current.resolveAgent(AGENT_NAME);
    setIdentity(updated);
  }

  async function handleLiveEnsLookup(): Promise<void> {
    setBusy(true);
    setEnsLookupNote("Querying Ethereum Mainnet ENS via public viem RPC...");
    try {
      const viemRegistry = new ViemEnsAgentRegistry(undefined, "mainnet");
      const resolved = await viemRegistry.resolveAgent(ensLookupInput.trim());
      setIdentity(resolved);
      setEnsLookupNote(`Resolved ${resolved.ensName} from ${resolved.resolvedFrom}`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEnsLookupNote(
        `Public ENS lookup note: ${msg} (AegisMM custom text records like agent.hederaTopicId are required for full policy binding).`
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleLiveMirrorRead(): Promise<void> {
    setBusy(true);
    setMirrorNote("Fetching Hedera Testnet Mirror Node HCS topic...");
    try {
      const reader = new HederaMirrorReader();
      const liveRecords = await reader.fetchEvents(identity.policy.hederaTopicId);
      setMirrorNote(
        `Mirror Node responded: ${liveRecords.length} HCS messages on topic ${identity.policy.hederaTopicId}.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMirrorNote(`Mirror Node query info: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleVerifyHash(record: AuditRecord): Promise<void> {
    const ok = await verifyDecisionCommitment(record.event, record.commitmentHash);
    setVerifiedHashes((prev) => ({
      ...prev,
      [record.commitmentHash]: ok,
    }));
  }

  const maxSlippage = identity.policy.maxSlippageBps;

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <h1>AegisMM — Agentic Market Maker &amp; Arbitrage Command Center</h1>
          <p>
            ENS-Governed Policy Guardrails &bull; Uniswap v3/v4 Slippage &amp; TWAP
            Engine &bull; Hedera HCS Verifiable Audit Trail
          </p>
        </div>
        <div className="topbar-metrics">
          <div className="metric-pill">
            Reputation Score<strong>{reputation.score}/100</strong>
          </div>
          <div className="metric-pill">
            Executed<strong>{reputation.executedSwaps}</strong>
          </div>
          <div className="metric-pill">
            Vetoed<strong>{reputation.vetoedTrades}</strong>
          </div>
          <button onClick={() => void seedBaseline()} disabled={busy}>
            Reset Session
          </button>
        </div>
      </header>

      <main className="grid-main">
        {/* ENS Agent Identity Card */}
        <section className="card col-5">
          <div className="card-header">
            <h2>ENS Agent Identity &amp; Policy</h2>
            <span
              className={`badge ${
                identity.policy.status === "active"
                  ? "badge-green"
                  : "badge-red"
              }`}
            >
              {identity.policy.status}
            </span>
          </div>

          <div className="kv-grid">
            <div className="kv-item">
              <div className="kv-label">ENS Name</div>
              <div className="kv-value">{identity.ensName}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Source</div>
              <div className="kv-value">{identity.resolvedFrom ?? "mock"}</div>
            </div>
            <div className="kv-item" style={{ gridColumn: "span 2" }}>
              <div className="kv-label">Resolved Settlement Address</div>
              <div className="kv-value">{identity.address}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">agent.maxSlippageBps</div>
              <div className="kv-value">{identity.policy.maxSlippageBps} bps</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">agent.maxTradeUsd</div>
              <div className="kv-value">${identity.policy.maxTradeUsd}</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">agent.maxTwapDeviationBps</div>
              <div className="kv-value">
                {identity.policy.maxTwapDeviationBps} bps
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-label">agent.maxOracleAgeSec</div>
              <div className="kv-value">{identity.policy.maxOracleAgeSec}s</div>
            </div>
            <div className="kv-item">
              <div className="kv-label">agent.allowedPairs</div>
              <div className="kv-value">
                {identity.policy.allowedPairs.join(", ")}
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-label">agent.hederaTopicId</div>
              <div className="kv-value">{identity.policy.hederaTopicId}</div>
            </div>
          </div>

          <div className="row-actions">
            <button
              className={
                identity.policy.status === "active"
                  ? "btn-danger"
                  : "btn-success"
              }
              onClick={() => void handleToggleRevoke()}
            >
              {identity.policy.status === "active"
                ? "Revoke ENS Policy"
                : "Restore ENS Policy"}
            </button>
          </div>

          <div className="row-actions">
            <input
              type="text"
              value={ensLookupInput}
              onChange={(e) => setEnsLookupInput(e.target.value)}
              placeholder="vitalik.eth or agent.aegismm.eth"
            />
            <button
              className="btn-primary"
              onClick={() => void handleLiveEnsLookup()}
              disabled={busy}
            >
              Read Live ENS
            </button>
          </div>
          {ensLookupNote && (
            <p className="muted" style={{ marginTop: 8, marginBottom: 0 }}>
              {ensLookupNote}
            </p>
          )}
        </section>

        {/* Uniswap Execution & Inventory Skew */}
        <section className="card col-7">
          <div className="card-header">
            <h2>Uniswap Execution Slippage &amp; Inventory Skew</h2>
            <span className="badge badge-blue">Uniswap v3 / v4 Guarded</span>
          </div>

          <div className="chart-row">
            <div className="chart-box">
              <div className="chart-title">
                Slippage vs ENS Ceiling ({maxSlippage} bps)
              </div>
              <svg viewBox="0 0 320 120" width="100%" height="120">
                <line
                  x1="0"
                  y1={120 - Math.min(110, (maxSlippage / 140) * 110)}
                  x2="320"
                  y2={120 - Math.min(110, (maxSlippage / 140) * 110)}
                  stroke="#f59e0b"
                  strokeDasharray="4 4"
                  strokeWidth="1.5"
                />
                {slippageHistory.map((pt, idx) => {
                  const barHeight = Math.max(
                    6,
                    Math.min(110, (pt.bps / 140) * 110)
                  );
                  const x = idx * 26 + 8;
                  const y = 115 - barHeight;
                  return (
                    <rect
                      key={`${pt.seq}-${idx}`}
                      x={x}
                      y={y}
                      width="18"
                      height={barHeight}
                      rx="3"
                      fill={pt.status === "executed" ? "#22c55e" : "#ef4444"}
                    />
                  );
                })}
                {slippageHistory.length === 0 && (
                  <text x="16" y="64" fill="#8b9bb4" fontSize="12">
                    Run a scenario below to plot execution slippage
                  </text>
                )}
              </svg>
            </div>

            <div className="chart-box">
              <div className="chart-title">
                Vault Inventory Skew (WETH {wethSharePct}% / USDC{" "}
                {100 - wethSharePct}%)
              </div>
              <svg viewBox="0 0 320 120" width="100%" height="120">
                <rect
                  x="10"
                  y="38"
                  width="300"
                  height="26"
                  rx="6"
                  fill="#1f2a40"
                />
                <rect
                  x="10"
                  y="38"
                  width={(300 * wethSharePct) / 100}
                  height="26"
                  rx="6"
                  fill="#38bdf8"
                />
                <text x="14" y="88" fill="#e6edf7" fontSize="12">
                  WETH: {wethSharePct}%
                </text>
                <text x="220" y="88" fill="#8b9bb4" fontSize="12">
                  USDC: {100 - wethSharePct}%
                </text>
              </svg>
            </div>
          </div>

          <div className="kv-grid" style={{ marginTop: 14 }}>
            <div className="kv-item">
              <div className="kv-label">Last Quoted Output</div>
              <div className="kv-value">
                {lastResult?.quote
                  ? `${lastResult.quote.expectedAmountOut.toString()} units`
                  : "—"}
              </div>
            </div>
            <div className="kv-item">
              <div className="kv-label">Last Effective / Quoted Slippage</div>
              <div className="kv-value">
                {lastResult?.receipt
                  ? `${lastResult.receipt.effectiveSlippageBps} bps`
                  : lastResult?.quote
                    ? `${lastResult.quote.quotedSlippageBps} bps (blocked)`
                    : "—"}
              </div>
            </div>
          </div>
        </section>

        {/* 4-Scenario Adversarial Stress Lab */}
        <section className="card col-12">
          <div className="card-header">
            <h2>Adversarial Stress Lab (4 Risk Scenarios + Baseline)</h2>
            <span className="badge badge-amber">Deterministic Policy Engine</span>
          </div>

          <div className="scenario-grid">
            <button
              className="scenario-btn btn-success"
              onClick={() => void runScenario("normal")}
              disabled={busy}
            >
              <strong>Baseline: Normal Swap</strong>
              <span>0.5 WETH within spread, fresh oracle, 18 bps slippage</span>
            </button>
            <button
              className="scenario-btn"
              onClick={() => void runScenario("flash-crash")}
              disabled={busy}
            >
              <strong>1. Flash-Crash Circuit Breaker</strong>
              <span>Spot drops 13% vs TWAP (exceeds 250 bps cap)</span>
            </button>
            <button
              className="scenario-btn"
              onClick={() => void runScenario("stale-oracle")}
              disabled={busy}
            >
              <strong>2. Stale-Oracle Reject</strong>
              <span>Oracle feed age 185s (exceeds 60s maxOracleAgeSec)</span>
            </button>
            <button
              className="scenario-btn"
              onClick={() => void runScenario("slippage-block")}
              disabled={busy}
            >
              <strong>3. Slippage Ceiling Block</strong>
              <span>Pool quote 115 bps (exceeds 50 bps ENS limit)</span>
            </button>
            <button
              className="scenario-btn btn-danger"
              onClick={() => void runScenario("ens-revoked")}
              disabled={busy}
            >
              <strong>4. ENS Policy Revocation</strong>
              <span>Sets agent.status=revoked &amp; halts execution</span>
            </button>
          </div>

          {lastResult && (
            <div className={`verdict-box ${lastResult.status}`}>
              <strong>
                {lastResult.status === "executed"
                  ? "SWAP EXECUTED"
                  : "RISK VETOED"}
              </strong>{" "}
              &mdash;{" "}
              {lastResult.status === "executed"
                ? `Tx ${lastResult.receipt?.txHash} settled with ${lastResult.receipt?.effectiveSlippageBps} bps slippage.`
                : lastResult.vetoReason}
              <div className="mono muted" style={{ marginTop: 6 }}>
                HCS Commitment: {lastResult.auditRecord.commitmentHash}
              </div>
            </div>
          )}
        </section>

        {/* Hedera HCS Immutable Audit-Log Stream */}
        <section className="card col-12">
          <div className="card-header">
            <h2>Hedera HCS Immutable Audit-Log Stream</h2>
            <button
              className="btn-primary"
              onClick={() => void handleLiveMirrorRead()}
              disabled={busy}
            >
              Query Live Hedera Testnet Mirror
            </button>
          </div>

          {mirrorNote && (
            <p className="muted" style={{ marginTop: 0 }}>
              {mirrorNote}
            </p>
          )}

          <div className="audit-list">
            {auditRecords.length === 0 && (
              <div className="muted">
                No audit events yet. Trigger a scenario in the Adversarial Stress
                Lab above to emit signed SHA-256 HCS commitments.
              </div>
            )}
            {auditRecords.map((rec) => {
              const verified = verifiedHashes[rec.commitmentHash];
              return (
                <div
                  className="audit-item"
                  key={`${rec.sequenceNumber}-${rec.commitmentHash}`}
                >
                  <div className="audit-top">
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span
                        className={`badge ${
                          rec.event.type === "SWAP_EXECUTED"
                            ? "badge-green"
                            : "badge-red"
                        }`}
                      >
                        {rec.event.type}
                      </span>
                      <span className="mono">
                        #{rec.sequenceNumber} &bull; {rec.event.pair}
                      </span>
                    </div>
                    <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                      <span className="muted">{rec.consensusTimestamp}</span>
                      <button onClick={() => void handleVerifyHash(rec)}>
                        {verified === true
                          ? "SHA-256 Verified"
                          : verified === false
                            ? "Mismatch"
                            : "Verify SHA-256"}
                      </button>
                    </div>
                  </div>
                  <div className="muted">
                    {rec.event.reason ??
                      `Tx ${rec.event.sepoliaTxHash} | Slippage ${rec.event.slippageBps ?? 0} bps`}
                  </div>
                  <div className="mono muted">
                    Commitment: {rec.commitmentHash}
                  </div>
                </div>
              );
            })}
          </div>
        </section>
      </main>
    </div>
  );
}
