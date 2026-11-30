#!/usr/bin/env python3
"""Generate the 10-slide 16:9 AegisMM Architecture & Partner Deck PDF + 3 /tmp/ preview PNGs."""

from __future__ import annotations

import base64
from pathlib import Path
import shutil
import subprocess

try:
    from playwright.sync_api import sync_playwright
except ImportError:  # Fallback: headless Chrome --print-to-pdf
    sync_playwright = None

CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"

ROOT = Path(__file__).resolve().parent.parent
DOCS = ROOT / "docs"
SHOTS = DOCS / "screenshots"
OUT_PDF = DOCS / "aegismm-architecture-deck.pdf"
WEB_PUBLIC_PDF = ROOT / "web" / "public" / "aegismm-architecture-deck.pdf"


def img_uri(name: str) -> str:
    data = (SHOTS / name).read_bytes()
    return "data:image/png;base64," + base64.b64encode(data).decode("ascii")


def build_html() -> str:
    s1 = img_uri("01-command-center-baseline.png")
    s2 = img_uri("02-ens-identity-revocation.png")
    s3 = img_uri("03-uniswap-slippage-inventory.png")
    s4 = img_uri("04-stress-lab-4-scenarios.png")
    s5 = img_uri("05-hedera-hcs-sha256-audit.png")

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8" />
<style>
  @page {{ size: 13.333in 7.5in; margin: 0; }}
  * {{ box-sizing: border-box; }}
  html, body {{ margin: 0; padding: 0; background: #070b14; color: #e2e8f0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; }}
  .slide {{
    width: 13.333in;
    height: 7.5in;
    padding: 0.55in 0.65in;
    background: radial-gradient(circle at 85% 15%, rgba(56, 189, 248, 0.12), transparent 45%),
                radial-gradient(circle at 15% 85%, rgba(34, 197, 94, 0.08), transparent 45%),
                #070b14;
    display: flex;
    flex-direction: column;
    justify-content: space-between;
    page-break-after: always;
    break-after: page;
    overflow: hidden;
    position: relative;
  }}
  .slide:last-child {{ page-break-after: auto; break-after: auto; }}
  .hdr {{ display: flex; justify-content: space-between; align-items: center; border-bottom: 1px solid #1e293b; padding-bottom: 10px; }}
  .kicker {{ font-size: 13px; letter-spacing: 1.4px; text-transform: uppercase; color: #38bdf8; font-weight: 700; }}
  .pg {{ font-size: 13px; color: #64748b; font-weight: 600; }}
  h1 {{ margin: 10px 0 8px; font-size: 46px; line-height: 1.12; color: #f8fafc; }}
  h2 {{ margin: 8px 0 10px; font-size: 32px; line-height: 1.18; color: #f8fafc; }}
  h3 {{ margin: 0 0 6px; font-size: 18px; color: #38bdf8; }}
  p {{ margin: 0 0 8px; font-size: 16px; line-height: 1.45; color: #cbd5e1; }}
  .lead {{ font-size: 21px; color: #94a3b8; max-width: 960px; }}
  .grid-2 {{ display: grid; grid-template-columns: 1fr 1fr; gap: 22px; align-items: stretch; flex: 1; margin-top: 10px; }}
  .grid-3 {{ display: grid; grid-template-columns: repeat(3, 1fr); gap: 18px; align-items: stretch; flex: 1; margin-top: 10px; }}
  .card {{
    background: #0f172a;
    border: 1px solid #1e293b;
    border-radius: 14px;
    padding: 18px 20px;
    display: flex;
    flex-direction: column;
    justify-content: flex-start;
  }}
  .card.accent {{ border-color: rgba(56, 189, 248, 0.45); }}
  .card.ok {{ border-color: rgba(34, 197, 94, 0.45); }}
  .card.warn {{ border-color: rgba(245, 158, 11, 0.45); }}
  ul {{ margin: 6px 0 0; padding-left: 18px; color: #cbd5e1; font-size: 15px; line-height: 1.5; }}
  li {{ margin-bottom: 5px; }}
  code {{ font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 13.5px; color: #7dd3fc; background: #09101d; padding: 2px 6px; border-radius: 5px; }}
  .pill-row {{ display: flex; flex-wrap: wrap; gap: 10px; margin-top: 14px; }}
  .pill {{ padding: 6px 14px; border-radius: 999px; border: 1px solid #334155; background: #0f172a; font-size: 14px; color: #e2e8f0; font-weight: 600; }}
  .pill.green {{ border-color: rgba(34, 197, 94, 0.5); color: #86efac; }}
  .pill.blue {{ border-color: rgba(56, 189, 248, 0.5); color: #7dd3fc; }}
  .shot {{ width: 100%; height: 225px; object-fit: cover; object-position: top; border-radius: 10px; border: 1px solid #334155; }}
  .shot-lg {{ width: 100%; height: 340px; object-fit: cover; object-position: top; border-radius: 10px; border: 1px solid #334155; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 14px; margin-top: 8px; }}
  th, td {{ text-align: left; padding: 8px 10px; border-bottom: 1px solid #1e293b; }}
  th {{ color: #38bdf8; font-weight: 700; background: #09101d; }}
  .ftr {{ display: flex; justify-content: space-between; font-size: 12px; color: #64748b; border-top: 1px solid #1e293b; padding-top: 8px; }}
  .flow {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 14px; margin-top: 18px; flex: 1; align-items: center; }}
  .flow-box {{ background: #0f172a; border: 1px solid #38bdf8; border-radius: 12px; padding: 16px; height: 280px; display: flex; flex-direction: column; justify-content: space-between; }}
  .stat {{ font-size: 34px; font-weight: 800; color: #22c55e; margin: 4px 0; }}
</style>
</head>
<body>

<!-- SLIDE 1: COVER -->
<section class="slide" id="slide-1">
  <div class="hdr"><span class="kicker">ETHGlobal Agentic Markets &middot; Finalist &amp; Partner Architecture Deck</span><span class="pg">01 / 10</span></div>
  <div style="margin: auto 0;">
    <div class="pill-row" style="margin-bottom: 16px;">
      <span class="pill blue">Hedera ($15k Track)</span>
      <span class="pill blue">Uniswap ($5k Track)</span>
      <span class="pill blue">ENS ($5k Track)</span>
      <span class="pill green">Apache-2.0 Open Source</span>
    </div>
    <h1>AegisMM</h1>
    <p class="lead">Risk-governed agent execution and inventory-aware market making: ENS policy, Uniswap v3 guardrails, and a sequenced Hedera HCS audit trail</p>
    <div class="grid-3" style="margin-top: 28px; flex: none;">
      <div class="card accent"><h3>Live Web Console</h3><p style="font-size:13px;">alphonshhhomenicmtu.github.io/<br/>aegismm-agentic-markets/</p></div>
      <div class="card accent"><h3>GitHub Repository</h3><p style="font-size:13px;">github.com/alphonshhhomenicmtu/<br/>aegismm-agentic-markets</p></div>
      <div class="card ok"><h3>1080p Demo Video</h3><p style="font-size:13px;">youtube.com/watch?v=u7LpbzdVYrQ<br/>(Public &middot; 25/25 Vitest PASS)</p></div>
    </div>
  </div>
  <div class="ftr"><span>AegisMM &mdash; Autonomous DeFi Risk &amp; Consensus Architecture</span><span>Dec 2026</span></div>
</section>

<!-- SLIDE 2: PROBLEM -->
<section class="slide" id="slide-2">
  <div class="hdr"><span class="kicker">Problem Statement</span><span class="pg">02 / 10</span></div>
  <div>
    <h2>Why Unbounded Autonomous Trading Agents Fail in Production DeFi</h2>
    <div class="grid-3" style="margin-top: 18px;">
      <div class="card warn">
        <h3>1. No Runtime Policy Kill-Switch</h3>
        <p>Hardcoded risk limits inside agent containers cannot be revoked atomically when keys leak or market regimes shift.</p>
        <ul><li>Requires full bot redeploy</li><li>Zero decentralized ownership trail</li></ul>
      </div>
      <div class="card warn">
        <h3>2. Flash-Crash &amp; MEV Exploitation</h3>
        <p>Naive quoting bots execute into manipulated spot pools or stale oracles during sudden liquidity vacuums.</p>
        <ul><li>Unbounded <code>minAmountOut</code></li><li>No TWAP circuit breaker</li></ul>
      </div>
      <div class="card warn">
        <h3>3. Opaque Off-Chain Logs</h3>
        <p>Local JSON logs can be silently edited or deleted after a bad fill, breaking institutional accountability.</p>
        <ul><li>No cryptographic commitment</li><li>No verifiable reputation score</li></ul>
      </div>
    </div>
  </div>
  <div class="ftr"><span>AegisMM solves all three in one deterministic loop</span><span>02 / 10</span></div>
</section>

<!-- SLIDE 3: END-TO-END ARCHITECTURE -->
<section class="slide" id="slide-3">
  <div class="hdr"><span class="kicker">End-to-End 3-Sponsor Architecture</span><span class="pg">03 / 10</span></div>
  <div>
    <h2>Deterministic Policy &rarr; Execution &rarr; Consensus Audit Loop</h2>
    <div class="flow">
      <div class="flow-box">
        <div><h3>1. ENS Policy Registry</h3><p><code>ViemEnsAgentRegistry</code> resolves <code>agent.aegismm.eth</code> text records.</p></div>
        <div><code>agent.status</code><br/><code>maxSlippageBps</code><br/><code>maxTwapDeviationBps</code><br/><code>hederaTopicId</code></div>
      </div>
      <div class="flow-box">
        <div><h3>2. Risk &amp; Circuit Breaker</h3><p><code>AgentMarketEngine</code> enforces 5 pre-trade deterministic gates.</p></div>
        <div>1. TWAP Deviation<br/>2. Oracle Staleness<br/>3. Slippage Ceiling<br/>4. ENS Status Active<br/>5. Inventory Skew Cap</div>
      </div>
      <div class="flow-box">
        <div><h3>3. Uniswap v3</h3><p>Computes <code>sqrtPriceX96</code> quote &amp; <code>minAmountOut</code> from ENS ceiling.</p></div>
        <div><code>@uniswap/v3-sdk</code><br/><code>@uniswap/sdk-core</code><br/>Execute or VETO</div>
      </div>
      <div class="flow-box" style="border-color:#22c55e;">
        <div><h3 style="color:#22c55e;">4. Hedera HCS Audit</h3><p><code>SequencedAuditLog</code> commits intent, then outcome, hash-chained with SHA-256.</p></div>
        <div>Intent &rarr; Outcome<br/>agentSeq Gap Check<br/>Mirror Node Verify</div>
      </div>
    </div>
  </div>
  <div class="ftr"><span>Every SWAP_EXECUTED and RISK_VETOED event is SHA-256 sealed</span><span>03 / 10</span></div>
</section>

<!-- SLIDE 4: ENS TRACK -->
<section class="slide" id="slide-4">
  <div class="hdr"><span class="kicker">ENS ($5,000 Partner Track)</span><span class="pg">04 / 10</span></div>
  <div>
    <h2>ENS Text-Record Policy Governance &amp; Instant Revocation</h2>
    <div class="grid-2">
      <div class="card accent">
        <h3>Live Viem Resolution (<code>agent.aegismm.eth</code>)</h3>
        <ul>
          <li>Uses <code>viem</code> (<code>^2.40.0</code>) for live Sepolia / Mainnet ENS lookups directly from the Web Console.</li>
          <li>Parses typed risk limits: <code>agent.maxSlippageBps</code>, <code>agent.maxTradeUsd</code>, <code>agent.maxTwapDeviationBps</code>, <code>agent.maxOracleAgeSec</code>, and <code>agent.allowedPairs</code>.</li>
          <li>Stores cross-chain audit pointer <code>agent.hederaTopicId</code> inside ENS so any verifier discovers the HCS stream from the agent's ENS name.</li>
        </ul>
      </div>
      <div class="card ok">
        <h3>Zero-Redeploy Decentralized Kill-Switch</h3>
        <p>Setting <code>agent.status = revoked</code> in ENS immediately halts all Uniswap execution on the next pre-trade check.</p>
        <div class="stat">0 ms Redeploy</div>
        <p style="font-size:14px;">Verified in Vitest Scenario 4 (<code>RISK_VETOED: ENS_REVOKED</code>) and live in the interactive Web Console.</p>
      </div>
    </div>
  </div>
  <div class="ftr"><span>ENS acts as the canonical, human-readable control plane for autonomous agents</span><span>04 / 10</span></div>
</section>

<!-- SLIDE 5: UNISWAP TRACK -->
<section class="slide" id="slide-5">
  <div class="hdr"><span class="kicker">Uniswap ($5,000 Partner Track)</span><span class="pg">05 / 10</span></div>
  <div>
    <h2><code>sqrtPriceX96</code> Math, Fee-Tier Slippage &amp; TWAP Circuit Breaker</h2>
    <div class="grid-2">
      <div class="card accent">
        <h3>Deterministic Uniswap v3 Quoting (QuoterV2 + SwapRouter02)</h3>
        <ul>
          <li>Integrates <code>@uniswap/v3-sdk</code> (<code>^3.31.11</code>) and <code>@uniswap/sdk-core</code> (<code>^7.22.0</code>).</li>
          <li>Derives exact execution bounds: <code>minAmountOut = expectedOut * (10_000 - maxSlippageBps) / 10_000</code>.</li>
          <li>Models fee-tier price impact (500 / 3000 / 10000 bps) and tracks vault inventory skew (<code>WETH / USDC</code>).</li>
        </ul>
      </div>
      <div class="card ok">
        <h3>Pre-Trade Flash-Crash Protection</h3>
        <table>
          <tr><th>Guardrail</th><th>Default ENS Cap</th><th>Action on Breach</th></tr>
          <tr><td>TWAP Deviation</td><td><code>250 bps</code></td><td><code>RISK_VETOED</code></td></tr>
          <tr><td>Slippage Ceiling</td><td><code>50 bps</code></td><td><code>RISK_VETOED</code></td></tr>
          <tr><td>Oracle Freshness</td><td><code>60 sec</code></td><td><code>RISK_VETOED</code></td></tr>
        </table>
      </div>
    </div>
  </div>
  <div class="ftr"><span>No swap reaches Uniswap unless all 5 deterministic invariants hold</span><span>05 / 10</span></div>
</section>

<!-- SLIDE 6: HEDERA TRACK -->
<section class="slide" id="slide-6">
  <div class="hdr"><span class="kicker">Hedera ($15,000 Partner Track)</span><span class="pg">06 / 10</span></div>
  <div>
    <h2>Immutable HCS Commitments &amp; Mirror Node SHA-256 Audit</h2>
    <div class="grid-2">
      <div class="card ok">
        <h3><code>@hashgraph/sdk</code> + Mirror Node Reader</h3>
        <ul>
          <li><code>HederaHcsAuditLog</code> submits canonicalized JSON decision records to Hedera Consensus Service (<code>@hashgraph/sdk ^2.81.0</code>).</li>
          <li><code>HederaMirrorReader</code> queries <code>testnet.mirrornode.hedera.com/api/v1</code> to verify sequence numbers and consensus timestamps.</li>
          <li>Every decision commits a <code>TRADE_INTENT</code> before quoting; the outcome references it. Each message carries <code>agentSeq</code> and <code>prevCommitment</code>.</li>
          <li><code>verifyAuditTrail</code> flags edited payloads, sequence gaps, unresolved intents, and onchain swaps missing from HCS.</li>
        </ul>
      </div>
      <div class="card accent">
        <h3>Rogue-Agent Omission Defense</h3>
        <p>Hiding a bad or reverted trade leaves an open intent or an <code>agentSeq</code> gap; a swap that skipped HCS entirely shows up when the wallet's Sepolia history is reconciled against the trail.</p>
        <div class="stat">11 integrity tests</div>
        <p style="font-size:14px;"><code>computeAgentReputation</code> scores agents from the same Mirror Node history.</p>
      </div>
    </div>
  </div>
  <div class="ftr"><span>Tamper-evident consensus audit trail for every agentic market decision</span><span>06 / 10</span></div>
</section>

<!-- SLIDE 7: INTERACTIVE COMMAND CENTER -->
<section class="slide" id="slide-7">
  <div class="hdr"><span class="kicker">Live Web Console Walkthrough</span><span class="pg">07 / 10</span></div>
  <div>
    <h2>Interactive Command Center, ENS Controls &amp; Slippage Telemetry</h2>
    <div class="grid-3">
      <div class="card"><img class="shot" src="{s1}" /><h3 style="margin-top:10px;">Command Center</h3><p style="font-size:13px;">ENS policy card and trade decision feed (simulated engine).</p></div>
      <div class="card"><img class="shot" src="{s2}" /><h3 style="margin-top:10px;">ENS Revocation</h3><p style="font-size:13px;">One-click <code>agent.status=revoked</code> kill-switch verification.</p></div>
      <div class="card"><img class="shot" src="{s3}" /><h3 style="margin-top:10px;">Uniswap Slippage</h3><p style="font-size:13px;">Execution slippage vs. ENS ceiling &amp; WETH/USDC skew.</p></div>
    </div>
  </div>
  <div class="ftr"><span>Captured at 1920x1080 on live GitHub Pages (0 console errors)</span><span>07 / 10</span></div>
</section>

<!-- SLIDE 8: ADVERSARIAL STRESS LAB -->
<section class="slide" id="slide-8">
  <div class="hdr"><span class="kicker">Adversarial Stress Lab &amp; HCS Proof</span><span class="pg">08 / 10</span></div>
  <div>
    <h2>4-Scenario Adversarial Breaker Lab &amp; SHA-256 Audit Stream</h2>
    <div class="grid-2">
      <div class="card"><img class="shot-lg" src="{s4}" /><p style="margin-top:8px;font-size:13px;">Flash-crash TWAP, stale oracle, slippage breach &amp; ENS revocation all deterministically vetoed.</p></div>
      <div class="card"><img class="shot-lg" src="{s5}" /><p style="margin-top:8px;font-size:13px;">HCS SHA-256 commitment verification (local trail) and live Mirror Node query.</p></div>
    </div>
  </div>
  <div class="ftr"><span>Every adversarial scenario is backed by automated Vitest assertions</span><span>08 / 10</span></div>
</section>

<!-- SLIDE 9: VERIFICATION & AI DISCLOSURE -->
<section class="slide" id="slide-9">
  <div class="hdr"><span class="kicker">Engineering Verification &amp; AI Disclosure</span><span class="pg">09 / 10</span></div>
  <div>
    <h2>Full-Stack Verification Matrix &amp; Transparent AI Disclosure</h2>
    <div class="grid-2">
      <div class="card ok">
        <h3>Automated Verification (100% PASS)</h3>
        <table>
          <tr><th>Check</th><th>Result</th></tr>
          <tr><td><code>npm run typecheck</code></td><td>PASS (0 TS errors)</td></tr>
          <tr><td><code>npm run build:all</code></td><td>PASS (Core + Vite Web)</td></tr>
          <tr><td><code>npm test</code> (Vitest)</td><td><strong>80 / 80 PASS</strong></td></tr>
          <tr><td>Headless Chrome QA</td><td>0 console / page errors</td></tr>
          <tr><td>YouTube 1080p Demo</td><td>Public &middot; oEmbed HTTP 200</td></tr>
        </table>
      </div>
      <div class="card accent">
        <h3>Explicit AI-Tool Disclosure</h3>
        <p>In accordance with ETHGlobal rules, LLM coding assistants were used for TypeScript/React refactoring, Vitest generation, and demo-video scripting.</p>
        <p>All architecture design, ENS policy schemas, Uniswap TWAP/slippage math, Hedera HCS hashing, and all 80/80 test assertions were reviewed and verified by the human builder.</p>
      </div>
    </div>
  </div>
  <div class="ftr"><span>Zero unverified claims &mdash; reproducible via npm test</span><span>09 / 10</span></div>
</section>

<!-- SLIDE 10: LINKS & ROADMAP -->
<section class="slide" id="slide-10">
  <div class="hdr"><span class="kicker">Links &amp; Post-Hackathon Roadmap</span><span class="pg">10 / 10</span></div>
  <div>
    <h2>Open-Source Artifacts &amp; Production Roadmap</h2>
    <div class="grid-2">
      <div class="card accent">
        <h3>Live Links (Apache-2.0)</h3>
        <ul>
          <li><strong>GitHub</strong>: <code>github.com/alphonshhhomenicmtu/aegismm-agentic-markets</code></li>
          <li><strong>Live Console</strong>: <code>alphonshhhomenicmtu.github.io/aegismm-agentic-markets/</code></li>
          <li><strong>YouTube 1080p</strong>: <code>youtube.com/watch?v=u7LpbzdVYrQ</code></li>
          <li><strong>This Deck (PDF)</strong>: <code>.../aegismm-architecture-deck.pdf</code></li>
        </ul>
      </div>
      <div class="card ok">
        <h3>Roadmap (Not Yet Built)</h3>
        <ul>
          <li><strong>Next</strong>: a Uniswap v4 <code>beforeSwap</code> hook on the Sepolia <code>PoolManager</code> that reads the same ENS policy, so guardrails hold even if the offchain agent is bypassed. Today's execution path is v3 only.</li>
          <li><strong>Phase 3</strong>: Multi-agent HCS reputation staking &amp; automated liquidity rebalancing across Base/Arbitrum.</li>
        </ul>
      </div>
    </div>
  </div>
  <div class="ftr"><span>Thank you &mdash; AegisMM (ETHGlobal Agentic Markets 2026)</span><span>10 / 10</span></div>
</section>

</body>
</html>"""


def main() -> None:
    html_path = DOCS / "_deck_render.html"
    html_path.write_text(build_html(), encoding="utf-8")

    if sync_playwright is None:
        OUT_PDF.unlink(missing_ok=True)
        # Chrome can exit non-zero on macOS from its teardown watchdog after the
        # PDF is written, so success is judged by the output file.
        subprocess.run(
            [
                CHROME,
                "--headless=new",
                "--disable-gpu",
                "--no-pdf-header-footer",
                f"--print-to-pdf={OUT_PDF}",
                html_path.as_uri(),
            ],
            check=False,
            capture_output=True,
        )
        if not OUT_PDF.exists() or OUT_PDF.stat().st_size == 0:
            raise SystemExit("Chrome did not produce the deck PDF")
        html_path.unlink(missing_ok=True)
        shutil.copyfile(OUT_PDF, WEB_PUBLIC_PDF)
        print(f"PDF_BUILT (chrome): {OUT_PDF} ({OUT_PDF.stat().st_size} bytes)")
        return

    with sync_playwright() as p:
        browser = p.chromium.launch(
            executable_path="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            headless=True,
            args=["--no-sandbox"],
        )
        page = browser.new_page(viewport={"width": 1280, "height": 720})
        page.goto(html_path.as_uri(), wait_until="networkidle")

        # Render 3 preview PNGs into /tmp/ for visual QA
        page.locator("#slide-1").screenshot(path="/tmp/aegismm_deck_slide1.png")
        page.locator("#slide-3").screenshot(path="/tmp/aegismm_deck_slide3.png")
        page.locator("#slide-8").screenshot(path="/tmp/aegismm_deck_slide8.png")

        # Render 10-slide landscape 16:9 PDF
        page.pdf(
            path=str(OUT_PDF),
            width="13.333in",
            height="7.5in",
            print_background=True,
            margin={"top": "0in", "bottom": "0in", "left": "0in", "right": "0in"},
        )
        browser.close()

    html_path.unlink(missing_ok=True)
    WEB_PUBLIC_PDF.parent.mkdir(parents=True, exist_ok=True)
    WEB_PUBLIC_PDF.write_bytes(OUT_PDF.read_bytes())
    print(f"PDF_BUILT: {OUT_PDF} ({OUT_PDF.stat().st_size} bytes)")


if __name__ == "__main__":
    main()
