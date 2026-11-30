import { useEffect, useMemo, useRef, useState } from "react";
import {
  AgentMarketEngine,
  DEFAULT_DEMO_IDENTITIES,
  HederaMirrorReader,
  ENS_TEXT_KEYS,
  MockEnsAgentRegistry,
  SequencedAuditLog,
  SimulatedHederaAuditLog,
  SimulatedUniswapExecutor,
  ViemEnsAgentRegistry,
  computeAgentReputation,
  verifyAuditTrail,
  verifyDecisionCommitment,
  type AgentIdentity,
  type AuditRecord,
  type AuditTrailReport,
  type EnsAgentRecordProbe,
  type ExecutionResult,
  type TradeIntent,
} from "@aegismm/core";

const AGENT_NAME = "agent.aegismm.eth";
const WETH_SEPOLIA = "0x2222222222222222222222222222222222222222" as const;
const USDC_SEPOLIA = "0x3333333333333333333333333333333333333333" as const;

type EnsNetwork = "mainnet" | "sepolia";

interface MirrorResult {
  topicId: string;
  count: number;
  report?: AuditTrailReport;
  error?: string;
}

function LiveBadge({ label }: { label: string }) {
  return <span className="badge badge-live">LIVE &middot; {label}</span>;
}

function SimBadge({ label }: { label: string }) {
  return <span className="badge badge-sim">SIMULATED &middot; {label}</span>;
}

function IntegrityLine({ report }: { report: AuditTrailReport }) {
  return (
    <div className={`integrity ${report.intact ? "ok" : "bad"}`}>
      <strong>
        {report.intact ? "Trail intact" : `Trail broken (${report.issues.length} issue${report.issues.length === 1 ? "" : "s"})`}
      </strong>{" "}
      &mdash; {report.checkedRecords} messages, agentSeq 1..{report.lastAgentSeq}, hash chain{" "}
      {report.intact ? "linked" : "checked"}
      {report.pendingIntent ? ", 1 intent in flight" : ""}
      {report.issues.length > 0 && (
        <ul>
          {report.issues.map((issue, i) => (
            <li key={i}>
              <span className="mono">{issue.code}</span>: {issue.detail}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

const BIND_COMMANDS = `# Sepolia, once the agent wallet holds test ETH (Foundry cast).
# Never paste a key into a shell history; use an encrypted keystore account.
export RPC=https://ethereum-sepolia-rpc.publicnode.com
export NAME=agent.aegismm.eth
export NODE=$(cast namehash $NAME)
export RESOLVER=$(cast call 0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e \\
  "resolver(bytes32)(address)" $NODE --rpc-url $RPC)

for kv in "agent.status=active" "agent.maxSlippageBps=50" \\
          "agent.maxTradeUsd=2500" "agent.maxTwapDeviationBps=250" \\
          "agent.maxOracleAgeSec=60" "agent.maxInventoryShareBps=8000" \\
          "agent.allowedPairs=WETH/USDC" "agent.hederaTopicId=0.0.<topic>"; do
  cast send $RESOLVER "setText(bytes32,string,string)" $NODE \\
    "\${kv%%=*}" "\${kv#*=}" --rpc-url $RPC --account aegismm-agent
done

# Kill switch: one transaction, no redeploy.
cast send $RESOLVER "setText(bytes32,string,string)" $NODE \\
  agent.status revoked --rpc-url $RPC --account aegismm-agent`;

interface SlippagePoint {
  seq: number;
  bps: number;
  status: "executed" | "vetoed";
}

export default function App() {
  const ensRegistryRef = useRef(new MockEnsAgentRegistry(DEFAULT_DEMO_IDENTITIES));
  const uniswapRef = useRef(new SimulatedUniswapExecutor());
  const hederaRef = useRef(new SequencedAuditLog(new SimulatedHederaAuditLog()));

  const [identity, setIdentity] = useState<AgentIdentity>(
    DEFAULT_DEMO_IDENTITIES[AGENT_NAME]
  );
  const [auditRecords, setAuditRecords] = useState<AuditRecord[]>([]);
  const [lastResult, setLastResult] = useState<ExecutionResult | null>(null);
  const [slippageHistory, setSlippageHistory] = useState<SlippagePoint[]>([]);
  const [wethSharePct, setWethSharePct] = useState<number>(50);
  const [ensLookupInput, setEnsLookupInput] = useState<string>("vitalik.eth");
  const [ensLookupNote, setEnsLookupNote] = useState<string>("");
  const [ensNetwork, setEnsNetwork] = useState<EnsNetwork>("mainnet");
  const [ensProbe, setEnsProbe] = useState<EnsAgentRecordProbe | null>(null);
  const [mirrorNote, setMirrorNote] = useState<string>("");
  const [mirrorTopic, setMirrorTopic] = useState<string>("");
  const [mirrorResult, setMirrorResult] = useState<MirrorResult | null>(null);
  const [localIntegrity, setLocalIntegrity] = useState<AuditTrailReport | null>(null);
  const [omissionDemo, setOmissionDemo] = useState<AuditTrailReport | null>(null);
  const [verifiedHashes, setVerifiedHashes] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState<boolean>(false);
  const [sessionVersion, setSessionVersion] = useState<number>(0);

  const engine = useMemo(
    () =>
      new AgentMarketEngine(
        ensRegistryRef.current,
        uniswapRef.current,
        hederaRef.current,
        { commitIntents: true }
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
    hederaRef.current = new SequencedAuditLog(new SimulatedHederaAuditLog());
    setSessionVersion((v) => v + 1);
    setIdentity(DEFAULT_DEMO_IDENTITIES[AGENT_NAME]);
    setAuditRecords([]);
    setSlippageHistory([]);
    setWethSharePct(50);
    setVerifiedHashes({});
    setLastResult(null);
    setMirrorNote("");
    setMirrorResult(null);
    setEnsLookupNote("");
    setEnsProbe(null);
    setLocalIntegrity(null);
    setOmissionDemo(null);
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
      setLocalIntegrity(
        await verifyAuditTrail(records, { ensName: updatedIdentity.ensName })
      );
      setOmissionDemo(null);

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
    setEnsProbe(null);
    const name = ensLookupInput.trim();
    setEnsLookupNote(`Reading ${name} and all agent.* text records from ${ensNetwork} ENS...`);
    try {
      const viemRegistry = new ViemEnsAgentRegistry(undefined, ensNetwork);
      const probe = await viemRegistry.readAgentRecords(name);
      setEnsProbe(probe);
      if (!probe.address) {
        setEnsLookupNote(`${probe.ensName} has no address on ${ensNetwork}. Nothing to bind.`);
        return;
      }
      try {
        const resolved = await viemRegistry.resolveAgent(name);
        setIdentity(resolved);
        setEnsLookupNote(
          `Bound live policy from ${resolved.ensName} (${resolved.resolvedFrom}). The identity card now shows the onchain records.`
        );
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setEnsLookupNote(
          `Live read succeeded, but the policy parser refused to bind it: ${msg}. ` +
            `That is the fail-closed path working: a name without AegisMM agent.* records ` +
            `(for example vitalik.eth) never becomes a trading policy. The simulator keeps ` +
            `using the demo record for agent.aegismm.eth.`
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setEnsLookupNote(`ENS RPC read failed: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleLiveMirrorRead(): Promise<void> {
    const topicId = (mirrorTopic.trim() || identity.policy.hederaTopicId).trim();
    setBusy(true);
    setMirrorResult(null);
    setMirrorNote(`Fetching topic ${topicId} from the Hedera Testnet Mirror Node...`);
    try {
      const reader = new HederaMirrorReader();
      const liveRecords = await reader.fetchEvents(topicId);
      const report =
        liveRecords.length > 0 ? await verifyAuditTrail(liveRecords) : undefined;
      setMirrorResult({ topicId, count: liveRecords.length, report });
      setMirrorNote(
        liveRecords.length > 0
          ? `Mirror Node returned ${liveRecords.length} HCS messages on ${topicId}. Integrity check below runs in your browser.`
          : `Mirror Node returned no messages for ${topicId}. The demo topic id is a placeholder until a funded operator creates the topic; paste any live topic id to verify it.`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      setMirrorResult({ topicId, count: 0, error: msg });
      setMirrorNote(`Mirror Node request for ${topicId} failed: ${msg}`);
    } finally {
      setBusy(false);
    }
  }

  async function handleSimulateOmission(): Promise<void> {
    const records = await hederaRef.current.fetchEvents(identity.policy.hederaTopicId);
    const lastVeto = [...records].reverse().find((r) => r.event.type === "RISK_VETOED");
    if (!lastVeto) {
      setOmissionDemo(null);
      setMirrorNote("Run a vetoed scenario first (1, 2, 3, or 4), then simulate the rogue omission.");
      return;
    }
    const withheld = records.filter((r) => r !== lastVeto);
    setOmissionDemo(await verifyAuditTrail(withheld, { ensName: identity.ensName }));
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
          <h1>AegisMM &mdash; Risk-Governed Agent Execution Console</h1>
          <p>
            ENS policy guardrails &bull; Uniswap v3 (QuoterV2 + SwapRouter02)
            slippage &amp; TWAP checks &bull; Hedera HCS sequenced audit trail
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

      <div className="mode-strip">
        <div>
          <LiveBadge label="public network read" /> Runs in your browser against a
          real network: Ethereum ENS over a public RPC, and the Hedera Testnet Mirror
          Node REST API. No wallet, no keys.
        </div>
        <div>
          <SimBadge label="local engine" /> The same TypeScript policy engine and
          SHA-256 commitments the CLI uses, wired to an in-memory Uniswap v3 quote model
          and an in-memory HCS log. Nothing here is broadcast.
        </div>
      </div>

      <main className="grid-main">
        {/* ENS Agent Identity Card */}
        <section className="card col-5">
          <div className="card-header">
            <h2>ENS Agent Identity &amp; Policy</h2>
            {identity.resolvedFrom === "offline-mock" ? (
              <SimBadge label="demo record" />
            ) : (
              <LiveBadge label={identity.resolvedFrom ?? "rpc"} />
            )}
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
              <div className="kv-label">agent.maxInventoryShareBps</div>
              <div className="kv-value">
                {identity.policy.maxInventoryShareBps ?? 8000} bps
                {identity.policy.maxInventoryShareBps === undefined ? " (default)" : ""}
              </div>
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

          <div className="subpanel-title">
            <LiveBadge label="ENS read" /> Read any name&apos;s agent.* records
          </div>
          <div className="row-actions">
            <select
              value={ensNetwork}
              onChange={(e) => setEnsNetwork(e.target.value as EnsNetwork)}
              aria-label="ENS network"
            >
              <option value="mainnet">Mainnet</option>
              <option value="sepolia">Sepolia</option>
            </select>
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
          {ensProbe && (
            <table className="records-table">
              <tbody>
                <tr>
                  <td className="mono">address</td>
                  <td className="mono">{ensProbe.address ?? "not set"}</td>
                </tr>
                {(Object.keys(ENS_TEXT_KEYS) as Array<keyof typeof ENS_TEXT_KEYS>).map(
                  (key) => (
                    <tr key={key}>
                      <td className="mono">{ENS_TEXT_KEYS[key]}</td>
                      <td className={ensProbe.records[key] ? "mono" : "mono muted"}>
                        {ensProbe.records[key] ??
                          (ensProbe.missingRequired.includes(key)
                            ? "missing (required)"
                            : "not set (default applies)")}
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          )}
        </section>

        {/* Uniswap Execution & Inventory Skew */}
        <section className="card col-7">
          <div className="card-header">
            <h2>Uniswap Execution Slippage &amp; Inventory Skew</h2>
            <SimBadge label="Uniswap v3 quote model" />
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
            <SimBadge label="deterministic stress tests" />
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
                Intent commitment (published first): {lastResult.intentRecord?.commitmentHash}
              </div>
              <div className="mono muted">
                Outcome commitment: {lastResult.auditRecord.commitmentHash}
              </div>
            </div>
          )}
        </section>

        {/* Hedera HCS Immutable Audit-Log Stream */}
        <section className="card col-12">
          <div className="card-header">
            <h2>Hedera HCS Sequenced Audit Trail</h2>
            <SimBadge label="in-memory HCS log" />
          </div>

          <p className="muted" style={{ marginTop: 0 }}>
            Every decision publishes a <span className="mono">TRADE_INTENT</span> before
            any quote or swap, then a <span className="mono">SWAP_EXECUTED</span> or{" "}
            <span className="mono">RISK_VETOED</span> outcome that points back at it.
            Each message carries a per-agent <span className="mono">agentSeq</span> and the
            previous message&apos;s commitment, so a withheld message leaves a visible gap.
          </p>

          {localIntegrity && <IntegrityLine report={localIntegrity} />}

          <div className="row-actions">
            <button className="btn-danger" onClick={() => void handleSimulateOmission()} disabled={busy}>
              Simulate rogue agent: hide the last veto
            </button>
          </div>
          {omissionDemo && (
            <>
              <p className="muted" style={{ marginBottom: 4 }}>
                Verifier output after deleting the newest RISK_VETOED from a copy of the trail:
              </p>
              <IntegrityLine report={omissionDemo} />
            </>
          )}

          <div className="subpanel-title" style={{ marginTop: 16 }}>
            <LiveBadge label="Hedera Testnet Mirror Node" /> Verify any live topic
          </div>
          <div className="row-actions">
            <input
              type="text"
              value={mirrorTopic}
              onChange={(e) => setMirrorTopic(e.target.value)}
              placeholder={`${identity.policy.hederaTopicId} (placeholder until the topic is created)`}
            />
            <button
              className="btn-primary"
              onClick={() => void handleLiveMirrorRead()}
              disabled={busy}
            >
              Query Live Hedera Testnet Mirror
            </button>
          </div>
          {mirrorNote && (
            <p className="muted" style={{ marginTop: 8 }}>
              {mirrorNote}
            </p>
          )}
          {mirrorResult?.report && <IntegrityLine report={mirrorResult.report} />}

          <div className="subpanel-title" style={{ marginTop: 16 }}>
            <SimBadge label="local trail" /> Messages
          </div>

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
                            : rec.event.type === "TRADE_INTENT"
                              ? "badge-blue"
                              : "badge-red"
                        }`}
                      >
                        {rec.event.type}
                      </span>
                      <span className="mono">
                        HCS #{rec.sequenceNumber} &bull; agentSeq {rec.event.agentSeq ?? "-"} &bull; {rec.event.pair}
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
                    {rec.event.type === "TRADE_INTENT"
                      ? `Committed before quoting. Policy snapshot ${rec.event.policySnapshotHash?.slice(0, 18)}...`
                      : rec.event.reason ??
                        `Simulated tx ${rec.event.sepoliaTxHash} | Slippage ${rec.event.slippageBps ?? 0} bps`}
                  </div>
                  <div className="mono muted">
                    Commitment: {rec.commitmentHash}
                  </div>
                </div>
              );
            })}
          </div>
        </section>

        <section className="card col-12">
          <div className="card-header">
            <h2>Bind a Live ENS Agent (Judge Notes)</h2>
            <span className="badge badge-amber">Not yet broadcast</span>
          </div>
          <p className="muted" style={{ marginTop: 0 }}>
            <span className="mono">agent.aegismm.eth</span> in the simulator is a local demo
            record. Public names like <span className="mono">vitalik.eth</span> resolve live
            but carry no <span className="mono">agent.*</span> keys, so the parser refuses
            them by design. Writing the records below to a Sepolia name, then reading it
            with the Sepolia option above, binds a real onchain policy with no code change.
          </p>
          <pre className="code-block">{BIND_COMMANDS}</pre>
        </section>
      </main>
    </div>
  );
}
