import {
  Client,
  PrivateKey,
  TopicMessageSubmitTransaction,
} from "@hashgraph/sdk";
import type { AuditEvent, AuditRecord } from "../types.js";
import {
  HEDERA_TESTNET_MIRROR_URL,
  HederaMirrorReader,
  computeDecisionCommitment,
  type HederaAuditLog,
} from "./hederaMirror.js";

export * from "./hederaMirror.js";

/**
 * Live Hedera Testnet HCS adapter using @hashgraph/sdk and Mirror Node REST API.
 */
export class HederaHcsAuditLog implements HederaAuditLog {
  private readonly client: Client;
  private readonly reader: HederaMirrorReader;

  constructor(
    operatorId: string,
    operatorKey: string,
    mirrorUrl: string = HEDERA_TESTNET_MIRROR_URL
  ) {
    this.client = Client.forTestnet();
    this.client.setOperator(operatorId, PrivateKey.fromStringECDSA(operatorKey));
    this.reader = new HederaMirrorReader(mirrorUrl);
  }

  async publishEvent(topicId: string, event: AuditEvent): Promise<AuditRecord> {
    const commitmentHash = await computeDecisionCommitment(event);
    const enrichedEvent: AuditEvent = {
      ...event,
      commitmentHash,
    };
    const payload = JSON.stringify(enrichedEvent);
    const tx = await new TopicMessageSubmitTransaction({
      topicId,
      message: payload,
    }).execute(this.client);

    const receipt = await tx.getReceipt(this.client);
    const sequenceNumber = Number(receipt.topicSequenceNumber ?? 0);

    return {
      topicId,
      sequenceNumber,
      consensusTimestamp: new Date().toISOString(),
      event: enrichedEvent,
      commitmentHash,
    };
  }

  async fetchEvents(topicId: string): Promise<AuditRecord[]> {
    return this.reader.fetchEvents(topicId);
  }
}
