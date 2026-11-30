import type {
  AgentPolicy,
  AuditEvent,
  AuditRecord,
} from "../types.js";
import {
  computeDecisionCommitment,
  type HederaAuditLog,
} from "./hederaMirror.js";

/**
 * `prevCommitment` value of an agent's first message on a topic.
 */
export const AUDIT_CHAIN_GENESIS = `0x${"0".repeat(64)}`;

const TX_HASH_PATTERN = /0x[0-9a-fA-F]{64}/;

/**
 * SHA-256 over the canonical (sorted-key) ENS policy. Binding this hash into the
 * TRADE_INTENT lets a verifier prove which policy the agent claimed to be under
 * when it decided, and compare it with the ENS text records at that block.
 */
export async function computePolicySnapshotHash(
  policy: AgentPolicy
): Promise<string> {
  const sorted: Record<string, unknown> = {};
  for (const key of Object.keys(policy).sort() as Array<keyof AgentPolicy>) {
    const value = policy[key];
    if (value === undefined) continue;
    sorted[key] = Array.isArray(value) ? [...value].sort() : value;
  }
  const bytes = new TextEncoder().encode(JSON.stringify(sorted));
  const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
  return `0x${Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")}`;
}

/**
 * Pulls a 32-byte transaction hash out of an execution error, e.g.
 * `Sepolia swap reverted: 0xabc...`. A reverted swap is still an onchain
 * transaction, so its hash must land in the RISK_VETOED record to reconcile.
 */
export function extractTxHash(message: string): `0x${string}` | undefined {
  const match = TX_HASH_PATTERN.exec(message);
  return match ? (match[0].toLowerCase() as `0x${string}`) : undefined;
}

interface ChainHead {
  seq: number;
  commitment: string;
}

function headKey(topicId: string, ensName: string): string {
  return `${topicId}|${ensName.toLowerCase()}`;
}

/**
 * Wraps any HederaAuditLog and stamps every message with a per-agent monotonic
 * `agentSeq` plus the previous message's commitment (`prevCommitment`). Both fields
 * are inside the SHA-256 preimage, so the trail is a hash chain: dropping,
 * reordering, or editing any message breaks it in a way `verifyAuditTrail` reports.
 *
 * Publishes are serialized so concurrent intents cannot race for the same number.
 * A failed publish does not advance the head; the retry reuses the same number.
 */
export class SequencedAuditLog implements HederaAuditLog {
  private readonly heads = new Map<string, ChainHead>();
  private queue: Promise<unknown> = Promise.resolve();

  constructor(private readonly inner: HederaAuditLog) {}

  /**
   * Restart safety: rebuild the chain head for one agent from the records already
   * on the topic, so a restarted agent continues at N+1 instead of reusing 1.
   */
  async resume(topicId: string, ensName: string): Promise<ChainHead> {
    const records = (await this.inner.fetchEvents(topicId))
      .filter(
        (r) =>
          r.event.ensName.toLowerCase() === ensName.toLowerCase() &&
          typeof r.event.agentSeq === "number"
      )
      .sort((a, b) => (a.event.agentSeq ?? 0) - (b.event.agentSeq ?? 0));
    const last = records[records.length - 1];
    const head: ChainHead = last
      ? { seq: last.event.agentSeq as number, commitment: last.commitmentHash }
      : { seq: 0, commitment: AUDIT_CHAIN_GENESIS };
    this.heads.set(headKey(topicId, ensName), head);
    return head;
  }

  publishEvent(topicId: string, event: AuditEvent): Promise<AuditRecord> {
    const run = async (): Promise<AuditRecord> => {
      const key = headKey(topicId, event.ensName);
      const head = this.heads.get(key) ?? {
        seq: 0,
        commitment: AUDIT_CHAIN_GENESIS,
      };
      const stamped: AuditEvent = {
        ...event,
        agentSeq: head.seq + 1,
        prevCommitment: head.commitment,
      };
      const record = await this.inner.publishEvent(topicId, stamped);
      this.heads.set(key, {
        seq: head.seq + 1,
        commitment: record.commitmentHash,
      });
      return record;
    };
    const next = this.queue.then(run, run);
    this.queue = next.catch(() => undefined);
    return next;
  }

  fetchEvents(topicId: string): Promise<AuditRecord[]> {
    return this.inner.fetchEvents(topicId);
  }
}

export type AuditIssueCode =
  | "COMMITMENT_MISMATCH"
  | "UNSEQUENCED"
  | "SEQUENCE_GAP"
  | "SEQUENCE_REPLAY"
  | "CHAIN_BREAK"
  | "MISSING_INTENT"
  | "ORPHAN_OUTCOME"
  | "UNRESOLVED_INTENT"
  | "UNREPORTED_ONCHAIN_TX";

export interface AuditIssue {
  code: AuditIssueCode;
  detail: string;
  agentSeq?: number;
  hcsSequenceNumber?: number;
}

export interface AuditTrailOptions {
  /** Only check this agent's messages (topics can be shared by several agents). */
  ensName?: string;
  /** Every outcome must resolve a prior TRADE_INTENT. Default true. */
  requireIntents?: boolean;
  /**
   * Swap transactions sent from the agent's settlement address, as read from
   * Etherscan or an RPC trace (success or revert). Each must appear in the trail.
   */
  onchainTxHashes?: string[];
  /** Start of the window being checked, when not verifying from genesis. */
  expectedFirstSeq?: number;
  expectedFirstPrevCommitment?: string;
}

export interface AuditTrailReport {
  intact: boolean;
  checkedRecords: number;
  lastAgentSeq: number;
  headCommitment: string;
  /** Last TRADE_INTENT if it is still waiting for its outcome (in flight). */
  pendingIntent?: string;
  issues: AuditIssue[];
}

/**
 * Independent verifier for an agent's HCS trail. Run it on Mirror Node output.
 *
 * It catches:
 * - edited messages (SHA-256 recomputed from the canonical event);
 * - withheld messages (gap in `agentSeq`, broken `prevCommitment` link);
 * - an intent whose outcome was never published (bad or reverted trade hidden);
 * - an outcome with no prior intent (decision made off the record);
 * - onchain swaps from the agent's wallet that never reached HCS.
 *
 * It cannot see an intent the agent never published and never traded on; such an
 * intent has no effect on chain, so there is nothing to hide.
 */
export async function verifyAuditTrail(
  records: AuditRecord[],
  options: AuditTrailOptions = {}
): Promise<AuditTrailReport> {
  const requireIntents = options.requireIntents ?? true;
  const ensFilter = options.ensName?.toLowerCase();
  const trail = records
    .filter((r) => !ensFilter || r.event.ensName.toLowerCase() === ensFilter)
    .sort((a, b) => a.sequenceNumber - b.sequenceNumber);

  const issues: AuditIssue[] = [];
  const openIntents = new Map<string, number>();
  const reportedTx = new Set<string>();
  let expectedSeq = options.expectedFirstSeq ?? 1;
  let expectedPrev = options.expectedFirstPrevCommitment ?? AUDIT_CHAIN_GENESIS;
  let lastAgentSeq = expectedSeq - 1;
  let headCommitment = expectedPrev;

  for (const record of trail) {
    const { event } = record;
    const at = {
      agentSeq: event.agentSeq,
      hcsSequenceNumber: record.sequenceNumber,
    };
    const recomputed = await computeDecisionCommitment(event);
    if (recomputed.toLowerCase() !== record.commitmentHash.toLowerCase()) {
      issues.push({
        code: "COMMITMENT_MISMATCH",
        detail: `HCS #${record.sequenceNumber}: payload does not hash to its stated commitment`,
        ...at,
      });
    }

    if (typeof event.agentSeq !== "number") {
      issues.push({
        code: "UNSEQUENCED",
        detail: `HCS #${record.sequenceNumber}: ${event.type} has no agentSeq`,
        ...at,
      });
    } else if (event.agentSeq > expectedSeq) {
      issues.push({
        code: "SEQUENCE_GAP",
        detail: `agentSeq ${expectedSeq}..${event.agentSeq - 1} missing before ${event.type} #${event.agentSeq}`,
        ...at,
      });
    } else if (event.agentSeq < expectedSeq) {
      issues.push({
        code: "SEQUENCE_REPLAY",
        detail: `agentSeq ${event.agentSeq} appears after ${expectedSeq - 1} (replayed or reordered)`,
        ...at,
      });
    }

    if (event.prevCommitment?.toLowerCase() !== expectedPrev.toLowerCase()) {
      issues.push({
        code: "CHAIN_BREAK",
        detail: `HCS #${record.sequenceNumber}: prevCommitment does not link to the previous message`,
        ...at,
      });
    }

    if (event.type === "TRADE_INTENT") {
      openIntents.set(record.commitmentHash.toLowerCase(), event.agentSeq ?? 0);
    } else if (event.type === "SWAP_EXECUTED" || event.type === "RISK_VETOED") {
      const ref = event.intentCommitment?.toLowerCase();
      if (!ref) {
        if (requireIntents) {
          issues.push({
            code: "MISSING_INTENT",
            detail: `${event.type} #${event.agentSeq ?? "?"} was not preceded by a TRADE_INTENT commitment`,
            ...at,
          });
        }
      } else if (!openIntents.delete(ref)) {
        issues.push({
          code: "ORPHAN_OUTCOME",
          detail: `${event.type} #${event.agentSeq ?? "?"} references an unknown or already-resolved intent`,
          ...at,
        });
      }
      if (event.sepoliaTxHash) reportedTx.add(event.sepoliaTxHash.toLowerCase());
    }

    if (typeof event.agentSeq === "number" && event.agentSeq >= expectedSeq) {
      expectedSeq = event.agentSeq + 1;
      lastAgentSeq = event.agentSeq;
    }
    expectedPrev = record.commitmentHash;
    headCommitment = record.commitmentHash;
  }

  // The newest intent may still be in flight; anything older is a hidden outcome.
  const last = trail[trail.length - 1];
  let pendingIntent: string | undefined;
  if (last?.event.type === "TRADE_INTENT") {
    pendingIntent = last.commitmentHash;
    openIntents.delete(last.commitmentHash.toLowerCase());
  }
  for (const [commitment, seq] of openIntents) {
    issues.push({
      code: "UNRESOLVED_INTENT",
      detail: `TRADE_INTENT #${seq} (${commitment.slice(0, 10)}...) has no SWAP_EXECUTED or RISK_VETOED outcome`,
      agentSeq: seq,
    });
  }

  for (const tx of options.onchainTxHashes ?? []) {
    if (!reportedTx.has(tx.toLowerCase())) {
      issues.push({
        code: "UNREPORTED_ONCHAIN_TX",
        detail: `Onchain swap ${tx} from the agent wallet is missing from the HCS trail`,
      });
    }
  }

  return {
    intact: issues.length === 0,
    checkedRecords: trail.length,
    lastAgentSeq,
    headCommitment,
    pendingIntent,
    issues,
  };
}
