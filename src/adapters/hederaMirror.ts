import type {
  AgentReputation,
  AuditEvent,
  AuditRecord,
} from "../types.js";

export const HEDERA_TESTNET_MIRROR_URL =
  "https://testnet.mirrornode.hedera.com/api/v1";

export interface HederaAuditLog {
  publishEvent(topicId: string, event: AuditEvent): Promise<AuditRecord>;
  fetchEvents(topicId: string): Promise<AuditRecord[]>;
}

/**
 * Produces a canonical JSON string with sorted keys for deterministic SHA-256 hashing.
 */
export function canonicalizeAuditEvent(event: AuditEvent): string {
  const { commitmentHash: _ignored, ...rest } = event;
  const sortedKeys = Object.keys(rest).sort() as Array<keyof typeof rest>;
  const ordered: Record<string, unknown> = {};
  for (const key of sortedKeys) {
    if (rest[key] !== undefined) {
      ordered[key] = rest[key];
    }
  }
  return JSON.stringify(ordered);
}

/**
 * Computes a SHA-256 commitment digest (0x-prefixed 64-hex) using Web Crypto (Node 20+ & Browsers).
 */
export async function computeDecisionCommitment(
  event: AuditEvent
): Promise<string> {
  const canonical = canonicalizeAuditEvent(event);
  const bytes = new TextEncoder().encode(canonical);
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  const hex = Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
  return `0x${hex}`;
}

/**
 * Verifies that an AuditEvent matches its expected SHA-256 commitment hash.
 */
export async function verifyDecisionCommitment(
  event: AuditEvent,
  expectedHash: string
): Promise<boolean> {
  const actual = await computeDecisionCommitment(event);
  return actual.toLowerCase() === expectedHash.toLowerCase();
}

function decodeBase64Utf8(base64: string): string {
  const binary = globalThis.atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Computes a deterministic, verifiable agent reputation score (0-100)
 * from immutable Hedera HCS audit records.
 */
export function computeAgentReputation(
  ensName: string,
  topicId: string,
  records: AuditRecord[]
): AgentReputation {
  const executed = records.filter((r) => r.event.type === "SWAP_EXECUTED");
  const vetoed = records.filter((r) => r.event.type === "RISK_VETOED");
  const totalTrades = executed.length + vetoed.length;

  const complianceRate =
    totalTrades === 0 ? 1 : executed.length / totalTrades;

  const slippages = executed
    .map((r) => r.event.slippageBps)
    .filter((s): s is number => typeof s === "number");

  const averageSlippageBps =
    slippages.length === 0
      ? 0
      : Math.round(slippages.reduce((sum, s) => sum + s, 0) / slippages.length);

  const baseScore = complianceRate * 85;
  const executionBonus = Math.min(executed.length * 3, 15);
  const slippagePenalty = Math.min(averageSlippageBps * 0.1, 15);
  const score = Math.max(
    0,
    Math.min(100, Math.round(baseScore + executionBonus - slippagePenalty))
  );

  return {
    ensName,
    topicId,
    totalEvents: records.length,
    executedSwaps: executed.length,
    vetoedTrades: vetoed.length,
    complianceRate,
    averageSlippageBps,
    score,
  };
}

/**
 * Browser-safe read-only Hedera Mirror Node Testnet REST HCS topic reader.
 */
export class HederaMirrorReader {
  private readonly mirrorUrl: string;

  constructor(mirrorUrl: string = HEDERA_TESTNET_MIRROR_URL) {
    this.mirrorUrl = mirrorUrl.replace(/\/$/, "");
  }

  async fetchEvents(topicId: string): Promise<AuditRecord[]> {
    const res = await fetch(
      `${this.mirrorUrl}/topics/${encodeURIComponent(topicId)}/messages?order=asc`
    );
    if (!res.ok) {
      throw new Error(`Mirror Node error (${res.status}): ${await res.text()}`);
    }

    const data = (await res.json()) as {
      messages?: Array<{
        sequence_number: number;
        consensus_timestamp: string;
        message: string;
      }>;
    };

    const records: AuditRecord[] = [];
    for (const msg of data.messages ?? []) {
      const decoded = decodeBase64Utf8(msg.message);
      const parsed = JSON.parse(decoded) as AuditEvent;
      const commitmentHash =
        parsed.commitmentHash ?? (await computeDecisionCommitment(parsed));
      records.push({
        topicId,
        sequenceNumber: msg.sequence_number,
        consensusTimestamp: msg.consensus_timestamp,
        event: {
          ...parsed,
          commitmentHash,
        },
        commitmentHash,
      });
    }
    return records;
  }
}

/**
 * Deterministic in-memory Hedera HCS audit log with SHA-256 commitments (safe for CI & browser).
 */
export class SimulatedHederaAuditLog implements HederaAuditLog {
  public records: AuditRecord[] = [];

  async publishEvent(topicId: string, event: AuditEvent): Promise<AuditRecord> {
    const commitmentHash = await computeDecisionCommitment(event);
    const enrichedEvent: AuditEvent = {
      ...event,
      commitmentHash,
    };
    const record: AuditRecord = {
      topicId,
      sequenceNumber: this.records.length + 1,
      consensusTimestamp: new Date().toISOString(),
      event: enrichedEvent,
      commitmentHash,
    };
    this.records.push(record);
    return record;
  }

  async fetchEvents(topicId: string): Promise<AuditRecord[]> {
    return this.records.filter((r) => r.topicId === topicId);
  }
}
