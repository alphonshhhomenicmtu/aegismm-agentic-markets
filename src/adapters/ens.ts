import { createPublicClient, http } from "viem";
import { mainnet, sepolia } from "viem/chains";
import { normalize } from "viem/ens";
import type {
  AgentIdentity,
  AgentPolicy,
  AgentStatus,
  HexAddress,
} from "../types.js";

export const ENS_SEPOLIA_REGISTRY: HexAddress =
  "0x00000000000C2E074eC69A0dFb2997BA6C7d2e1e";

export const PUBLIC_SEPOLIA_RPC =
  "https://ethereum-sepolia-rpc.publicnode.com";
export const PUBLIC_MAINNET_RPC = "https://ethereum-rpc.publicnode.com";

export const ENS_TEXT_KEYS = {
  role: "agent.role",
  strategy: "agent.strategy",
  status: "agent.status",
  maxSlippageBps: "agent.maxSlippageBps",
  maxTradeUsd: "agent.maxTradeUsd",
  maxTwapDeviationBps: "agent.maxTwapDeviationBps",
  maxOracleAgeSec: "agent.maxOracleAgeSec",
  maxInventoryShareBps: "agent.maxInventoryShareBps",
  allowedPairs: "agent.allowedPairs",
  hederaTopicId: "agent.hederaTopicId",
  hederaAccountId: "agent.hederaAccountId",
} as const;

/** Keys without a safe default: an agent missing any of these cannot be bound. */
export const REQUIRED_AGENT_KEYS = ["hederaTopicId"] as const;

export interface EnsAgentRecordProbe {
  ensName: string;
  network: "sepolia" | "mainnet";
  address: HexAddress | null;
  records: Record<keyof typeof ENS_TEXT_KEYS, string | null>;
  missingRequired: Array<keyof typeof ENS_TEXT_KEYS>;
}

export interface EnsAgentRegistry {
  resolveAgent(ensName: string): Promise<AgentIdentity>;
}

const VALID_STATUSES: ReadonlySet<AgentStatus> = new Set([
  "active",
  "paused",
  "revoked",
]);

/**
 * Parses raw ENS text records into a validated AgentPolicy.
 */
export function parseAgentPolicyFromRecords(
  records: Partial<Record<keyof typeof ENS_TEXT_KEYS, string | null>>
): AgentPolicy {
  const maxSlippageBps = Number(records.maxSlippageBps ?? 50);
  const maxTradeUsd = Number(records.maxTradeUsd ?? 1000);
  const maxTwapDeviationBps = Number(records.maxTwapDeviationBps ?? 250);
  const maxOracleAgeSec = Number(records.maxOracleAgeSec ?? 60);
  const rawInventoryShare = records.maxInventoryShareBps?.trim();
  const maxInventoryShareBps = rawInventoryShare
    ? Number(rawInventoryShare)
    : undefined;
  const hederaTopicId = records.hederaTopicId?.trim();
  const rawStatus = (records.status?.trim().toLowerCase() ||
    "active") as AgentStatus;

  if (!VALID_STATUSES.has(rawStatus)) {
    throw new Error(`Invalid agent.status: ${records.status}`);
  }
  if (
    !Number.isFinite(maxSlippageBps) ||
    maxSlippageBps <= 0 ||
    maxSlippageBps > 5000
  ) {
    throw new Error(`Invalid agent.maxSlippageBps: ${records.maxSlippageBps}`);
  }
  if (!Number.isFinite(maxTradeUsd) || maxTradeUsd <= 0) {
    throw new Error(`Invalid agent.maxTradeUsd: ${records.maxTradeUsd}`);
  }
  if (
    !Number.isFinite(maxTwapDeviationBps) ||
    maxTwapDeviationBps <= 0 ||
    maxTwapDeviationBps > 5000
  ) {
    throw new Error(
      `Invalid agent.maxTwapDeviationBps: ${records.maxTwapDeviationBps}`
    );
  }
  if (!Number.isFinite(maxOracleAgeSec) || maxOracleAgeSec <= 0) {
    throw new Error(
      `Invalid agent.maxOracleAgeSec: ${records.maxOracleAgeSec}`
    );
  }
  if (
    maxInventoryShareBps !== undefined &&
    (!Number.isInteger(maxInventoryShareBps) ||
      maxInventoryShareBps < 5000 ||
      maxInventoryShareBps > 10_000)
  ) {
    throw new Error(
      `Invalid agent.maxInventoryShareBps: ${records.maxInventoryShareBps}`
    );
  }
  if (!hederaTopicId || !/^\d+\.\d+\.\d+$/.test(hederaTopicId)) {
    throw new Error(
      `Invalid or missing agent.hederaTopicId: ${records.hederaTopicId}`
    );
  }

  const allowedPairs = (records.allowedPairs ?? "WETH/USDC")
    .split(",")
    .map((p) => p.trim().toUpperCase())
    .filter(Boolean);

  return {
    role: records.role?.trim() || "market-maker",
    strategy: records.strategy?.trim() || "uniswap-v3-guarded-spread",
    status: rawStatus,
    maxSlippageBps,
    maxTradeUsd,
    maxTwapDeviationBps,
    maxOracleAgeSec,
    ...(maxInventoryShareBps !== undefined ? { maxInventoryShareBps } : {}),
    allowedPairs,
    hederaTopicId,
    hederaAccountId: records.hederaAccountId?.trim() || undefined,
  };
}

export const DEFAULT_DEMO_IDENTITIES: Record<string, AgentIdentity> = {
  "agent.aegismm.eth": {
    ensName: "agent.aegismm.eth",
    address: "0x71C7656EC7ab88b098defB751B7401B5f6d8976F",
    resolvedFrom: "offline-mock",
    policy: {
      role: "market-maker",
      strategy: "uniswap-v3-guarded-spread",
      status: "active",
      maxSlippageBps: 50,
      maxTradeUsd: 2500,
      maxTwapDeviationBps: 250,
      maxOracleAgeSec: 60,
      allowedPairs: ["WETH/USDC", "WBTC/USDC", "UNI/USDC"],
      hederaTopicId: "0.0.5123456",
      hederaAccountId: "0.0.5123400",
    },
  },
  "mm-alpha.aegismm.eth": {
    ensName: "mm-alpha.aegismm.eth",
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
      allowedPairs: ["WETH/USDC", "WBTC/USDC"],
      hederaTopicId: "0.0.5123456",
      hederaAccountId: "0.0.5123400",
    },
  },
};

/**
 * Deterministic offline ENS registry for CI, tests, and local simulation.
 */
export class MockEnsAgentRegistry implements EnsAgentRegistry {
  private readonly records = new Map<string, AgentIdentity>();

  constructor(initial: Record<string, AgentIdentity> = DEFAULT_DEMO_IDENTITIES) {
    for (const [name, identity] of Object.entries(initial)) {
      this.records.set(name.toLowerCase(), identity);
    }
  }

  setAgentIdentity(identity: AgentIdentity): void {
    this.records.set(identity.ensName.toLowerCase(), identity);
  }

  setAgentStatus(ensName: string, status: AgentStatus): void {
    const existing = this.records.get(ensName.toLowerCase());
    if (!existing) {
      throw new Error(`Unknown mock ENS agent: ${ensName}`);
    }
    this.records.set(ensName.toLowerCase(), {
      ...existing,
      policy: {
        ...existing.policy,
        status,
      },
    });
  }

  async resolveAgent(ensName: string): Promise<AgentIdentity> {
    const found = this.records.get(ensName.toLowerCase());
    if (!found) {
      throw new Error(`ENS name not found in mock registry: ${ensName}`);
    }
    return {
      ...found,
      policy: {
        ...found.policy,
        allowedPairs: [...found.policy.allowedPairs],
      },
    };
  }
}

/**
 * Live read-only Ethereum Sepolia or Mainnet ENS adapter powered by viem.
 */
export class ViemEnsAgentRegistry implements EnsAgentRegistry {
  private readonly client;
  private readonly network: "sepolia" | "mainnet";

  constructor(
    rpcUrl?: string,
    network: "sepolia" | "mainnet" = "sepolia"
  ) {
    this.network = network;
    const defaultRpc =
      network === "mainnet" ? PUBLIC_MAINNET_RPC : PUBLIC_SEPOLIA_RPC;
    this.client = createPublicClient({
      chain: network === "mainnet" ? mainnet : sepolia,
      transport: http(rpcUrl ?? defaultRpc),
    });
  }

  /**
   * Raw live read: the resolved address plus every `agent.*` text record
   * (null when unset). Does not validate, so a UI can show exactly which keys
   * a name is missing before the fail-closed parser refuses to bind it.
   */
  async readAgentRecords(ensName: string): Promise<EnsAgentRecordProbe> {
    const normalized = normalize(ensName);
    const address = await this.client.getEnsAddress({ name: normalized });
    const keys = Object.keys(ENS_TEXT_KEYS) as Array<keyof typeof ENS_TEXT_KEYS>;
    const values = await Promise.all(
      keys.map((key) =>
        this.client.getEnsText({ name: normalized, key: ENS_TEXT_KEYS[key] })
      )
    );
    const records = Object.fromEntries(
      keys.map((key, i) => [key, values[i] ?? null])
    ) as EnsAgentRecordProbe["records"];
    return {
      ensName: normalized,
      network: this.network,
      address: address ?? null,
      records,
      missingRequired: REQUIRED_AGENT_KEYS.filter((key) => !records[key]),
    };
  }

  async resolveAgent(ensName: string): Promise<AgentIdentity> {
    const probe = await this.readAgentRecords(ensName);
    if (!probe.address) {
      throw new Error(`ENS name did not resolve to an address: ${ensName}`);
    }
    const policy = parseAgentPolicyFromRecords(probe.records);
    return {
      ensName: probe.ensName,
      address: probe.address,
      resolvedFrom: this.network === "mainnet" ? "mainnet-rpc" : "sepolia-rpc",
      policy,
    };
  }
}

/**
 * Resolves via live read-only viem ENS first, falling back to deterministic mock if unavailable.
 */
export class FallbackEnsAgentRegistry implements EnsAgentRegistry {
  constructor(
    private readonly primary: EnsAgentRegistry,
    private readonly fallback: EnsAgentRegistry = new MockEnsAgentRegistry()
  ) {}

  async resolveAgent(ensName: string): Promise<AgentIdentity> {
    try {
      return await this.primary.resolveAgent(ensName);
    } catch {
      return await this.fallback.resolveAgent(ensName);
    }
  }
}
