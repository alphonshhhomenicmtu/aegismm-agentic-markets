import {
  Client,
  PrivateKey,
  TopicId,
  TopicMessageSubmitTransaction,
} from "@hashgraph/sdk";
import type { AuditEvent } from "../types.js";
import {
  HEDERA_TESTNET_MIRROR_URL,
  computeDecisionCommitment,
} from "../adapters/hederaMirror.js";
import { isDryRun, readTrimmed, rethrowRedacted, type Env } from "./env.js";

const TOPIC_ID_PATTERN = /^\d+\.\d+\.\d+$/;

export interface HederaSubmitReceipt {
  transactionId: string;
  sequenceNumber: number;
  consensusTimestamp?: string;
}

export interface HederaTopicSubmitter {
  submitTopicMessage(
    topicId: string,
    message: string
  ): Promise<HederaSubmitReceipt>;
}

export interface HederaLiveResult {
  mode: "dry-run" | "broadcast";
  topicId: string;
  commitmentHash: string;
  messageBytes: number;
  sequenceNumber?: number;
  transactionId?: string;
  consensusTimestamp?: string;
  hashScanUrl: string;
  mirrorNodeUrl: string;
}

export interface HederaLiveHcsOptions {
  env?: Env;
  /** Test double. Production uses the Hedera testnet SDK submitter. */
  submitter?: HederaTopicSubmitter;
  mirrorUrl?: string;
}

export function hashScanTopicUrl(topicId: string): string {
  return `https://hashscan.io/testnet/topic/${topicId}`;
}

/**
 * HashScan transaction routes replace `@` and the nanos dot with hyphens.
 * `0.0.1001@1700000000.000000123` -> `0.0.1001-1700000000-000000123`.
 */
export function hashScanTransactionUrl(transactionId: string): string {
  const at = transactionId.indexOf("@");
  if (at === -1) {
    return `https://hashscan.io/testnet/transaction/${transactionId}`;
  }
  const account = transactionId.slice(0, at);
  const rest = transactionId.slice(at + 1);
  const dot = rest.indexOf(".");
  const seconds = dot === -1 ? rest : rest.slice(0, dot);
  const nanos = dot === -1 ? "000000000" : rest.slice(dot + 1);
  return `https://hashscan.io/testnet/transaction/${account}-${seconds}-${nanos}`;
}

export function mirrorTopicMessagesUrl(topicId: string, mirrorUrl = HEDERA_TESTNET_MIRROR_URL): string {
  const root = mirrorUrl.replace(/\/$/, "");
  return `${root}/topics/${encodeURIComponent(topicId)}/messages`;
}

export function parseHederaOperatorKey(raw: string): PrivateKey {
  const trimmed = raw.trim();
  try {
    if (trimmed.startsWith("0x") || trimmed.startsWith("0X") || /^[0-9a-fA-F]{64}$/.test(trimmed)) {
      const hex = trimmed.startsWith("0x") || trimmed.startsWith("0X")
        ? trimmed
        : `0x${trimmed}`;
      return PrivateKey.fromStringECDSA(hex);
    }
    return PrivateKey.fromString(trimmed);
  } catch {
    throw new Error("HEDERA_OPERATOR_KEY could not be parsed");
  }
}

/**
 * Real Hedera testnet SDK submitter. Connects only when submitTopicMessage is called.
 */
export function createHederaTestnetSubmitter(
  operatorId: string,
  operatorKey: string
): HederaTopicSubmitter {
  const parsed = parseHederaOperatorKey(operatorKey);
  return {
    async submitTopicMessage(topicId: string, message: string) {
      const client = Client.forTestnet();
      try {
        client.setOperator(operatorId, parsed);
        const response = await new TopicMessageSubmitTransaction({
          topicId: TopicId.fromString(topicId),
          message,
        }).execute(client);
        const receipt = await response.getReceipt(client);
        return {
          transactionId: response.transactionId.toString(),
          sequenceNumber: Number(receipt.topicSequenceNumber?.toString() ?? "0"),
        };
      } finally {
        client.close();
      }
    },
  };
}

function assertTopicId(topicId: string): void {
  if (!TOPIC_ID_PATTERN.test(topicId)) {
    throw new Error("topicId must look like 0.0.1234");
  }
}

/**
 * Hedera Testnet HCS publisher. Dry-run unless DRY_RUN=false.
 * Live submit needs HEDERA_OPERATOR_ID and HEDERA_OPERATOR_KEY from the environment.
 */
export class HederaLiveHcs {
  private readonly env: Env;
  private readonly submitter?: HederaTopicSubmitter;
  private readonly mirrorUrl: string;

  constructor(options: HederaLiveHcsOptions = {}) {
    this.env = options.env ?? process.env;
    this.submitter = options.submitter;
    this.mirrorUrl = options.mirrorUrl ?? HEDERA_TESTNET_MIRROR_URL;
  }

  async submit(topicId: string, event: AuditEvent): Promise<HederaLiveResult> {
    assertTopicId(topicId);
    const commitmentHash = await computeDecisionCommitment(event);
    const payload = JSON.stringify({ ...event, commitmentHash });
    const dryRun = isDryRun(this.env);
    const operatorId = readTrimmed(this.env, "HEDERA_OPERATOR_ID");
    const operatorKey = readTrimmed(this.env, "HEDERA_OPERATOR_KEY");

    if (dryRun) {
      return {
        mode: "dry-run",
        topicId,
        commitmentHash,
        messageBytes: new TextEncoder().encode(payload).length,
        hashScanUrl: hashScanTopicUrl(topicId),
        mirrorNodeUrl: mirrorTopicMessagesUrl(topicId, this.mirrorUrl),
      };
    }

    if (!operatorId) {
      throw new Error("HEDERA_OPERATOR_ID is required for a live HCS submit");
    }
    if (!operatorKey && !this.submitter) {
      throw new Error("HEDERA_OPERATOR_KEY is required for a live HCS submit");
    }

    const submitter =
      this.submitter ?? createHederaTestnetSubmitter(operatorId, operatorKey as string);

    try {
      const receipt = await submitter.submitTopicMessage(topicId, payload);
      const sequence =
        Number.isFinite(receipt.sequenceNumber) && receipt.sequenceNumber > 0
          ? receipt.sequenceNumber
          : undefined;
      return {
        mode: "broadcast",
        topicId,
        commitmentHash,
        messageBytes: new TextEncoder().encode(payload).length,
        sequenceNumber: receipt.sequenceNumber,
        transactionId: receipt.transactionId,
        consensusTimestamp: receipt.consensusTimestamp,
        hashScanUrl: hashScanTransactionUrl(receipt.transactionId),
        mirrorNodeUrl: sequence
          ? `${mirrorTopicMessagesUrl(topicId, this.mirrorUrl)}/${sequence}`
          : mirrorTopicMessagesUrl(topicId, this.mirrorUrl),
      };
    } catch (error) {
      rethrowRedacted(error, [operatorKey, operatorId]);
    }
  }
}
