import { generatePrivateKey } from "viem/accounts";
import {
  custom,
  decodeFunctionData,
  encodeFunctionResult,
  type Hex,
  type Transport,
} from "viem";
import { describe, expect, it, vi } from "vitest";
import {
  ERC20_ABI,
  QUOTER_V2_ABI,
  SWAP_ROUTER_02_ABI,
  HederaLiveHcs,
  SepoliaLiveExecutor,
  hashScanTopicUrl,
  hashScanTransactionUrl,
  isDryRun,
  mirrorTopicMessagesUrl,
  redactSecrets,
  runRealTestnetTx,
  sepoliaAddressUrl,
  sepoliaTxUrl,
  type AuditEvent,
} from "../src/index.js";
import { SEPOLIA_UNISWAP_ADDRESSES } from "../src/adapters/uniswap.js";
import {
  SEPOLIA_QUOTER_V2,
  SEPOLIA_SWAP_ROUTER_02,
} from "../src/live/sepoliaLiveExecutor.js";

const QUOTER = SEPOLIA_UNISWAP_ADDRESSES.v3QuoterV2.toLowerCase();
const ROUTER = SEPOLIA_UNISWAP_ADDRESSES.swapRouter02.toLowerCase();
const TOKEN_IN = "0xfff9976782d46cc05630d1f6ebab18b2324d6b14"; // gitleaks:allow (public Sepolia token address)
const TOKEN_OUT = "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238"; // gitleaks:allow (public Sepolia token address)
const QUOTE_OUT = 2_500_000n;
const SENTINEL = "cafebabe-sentinel-key-material-do-not-leak";

const SAMPLE_EVENT: AuditEvent = {
  type: "SWAP_EXECUTED",
  ensName: "agent.aegismm.eth",
  pair: "WETH/USDC",
  timestamp: "2026-11-27T00:00:00.000Z",
  amountIn: "1000",
  amountOut: "2500",
  slippageBps: 12,
};

function encodeQuote(): Hex {
  return encodeFunctionResult({
    abi: QUOTER_V2_ABI,
    functionName: "quoteExactInputSingle",
    result: [QUOTE_OUT, 1n, 2, 50_000n],
  });
}

function encodeAllowance(value: bigint): Hex {
  return encodeFunctionResult({
    abi: ERC20_ABI,
    functionName: "allowance",
    result: value,
  });
}

function encodeSwapOut(): Hex {
  return encodeFunctionResult({
    abi: SWAP_ROUTER_02_ABI,
    functionName: "exactInputSingle",
    result: QUOTE_OUT,
  });
}

function receipt(hash: Hex) {
  return {
    transactionHash: hash,
    transactionIndex: "0x0",
    blockHash: `0x${"11".repeat(32)}`,
    blockNumber: "0x10",
    from: "0x0000000000000000000000000000000000000001",
    to: SEPOLIA_UNISWAP_ADDRESSES.swapRouter02,
    cumulativeGasUsed: "0x5208",
    gasUsed: "0x5208",
    contractAddress: null,
    logs: [],
    logsBloom: `0x${"00".repeat(256)}`,
    status: "0x1",
    effectiveGasPrice: "0x1",
    type: "0x2",
  };
}

function mockSepoliaTransport(allowance: bigint): { transport: Transport; calls: string[] } {
  const calls: string[] = [];
  let sent = 0;
  const transport = custom({
    async request({ method, params }) {
      calls.push(method);
      const first = Array.isArray(params) ? params[0] : undefined;
      switch (method) {
        case "eth_chainId":
          return "0xaa36a7";
        case "eth_blockNumber":
          return "0x10";
        case "eth_getTransactionCount":
          return "0x1";
        case "eth_gasPrice":
        case "eth_maxPriorityFeePerGas":
          return "0x3b9aca00";
        case "eth_estimateGas":
          return "0x1e8480";
        case "eth_feeHistory":
          return {
            oldestBlock: "0x1",
            baseFeePerGas: ["0x1", "0x1"],
            gasUsedRatio: [0.5],
            reward: [["0x1"]],
          };
        case "eth_getBlockByNumber":
          return {
            number: "0x10",
            timestamp: "0x65",
            baseFeePerGas: "0x3b9aca00",
            gasLimit: "0x1c9c380",
            hash: `0x${"22".repeat(32)}`,
            parentHash: `0x${"33".repeat(32)}`,
            miner: "0x0000000000000000000000000000000000000000",
            difficulty: "0x0",
            nonce: "0x0000000000000000",
            extraData: "0x",
            transactions: [],
          };
        case "eth_call": {
          const call = first as { to?: string; data?: Hex };
          const to = call.to?.toLowerCase();
          if (to === QUOTER) {
            return encodeQuote();
          }
          if (!call.data) {
            return encodeAllowance(allowance);
          }
          const decoded = decodeFunctionData({
            abi: [...ERC20_ABI, ...SWAP_ROUTER_02_ABI],
            data: call.data,
          });
          if (decoded.functionName === "allowance") {
            return encodeAllowance(allowance);
          }
          if (decoded.functionName === "exactInputSingle") {
            return encodeSwapOut();
          }
          return "0x";
        }
        case "eth_sendRawTransaction": {
          sent += 1;
          return `0x${sent.toString(16).padStart(64, "a")}` as Hex;
        }
        case "eth_getTransactionReceipt":
          return receipt((first as Hex) ?? `0x${"ab".repeat(32)}`);
        default:
          throw new Error(`unexpected rpc method ${method}`);
      }
    },
  });
  return { transport, calls };
}

describe("live env gates", () => {
  it("defaults to dry-run and accepts an explicit broadcast flag", () => {
    expect(isDryRun({})).toBe(true);
    expect(isDryRun({ DRY_RUN: "true" })).toBe(true);
    expect(isDryRun({ PRIVATE_KEY: "0x11", RPC_URL: "http://127.0.0.1:8545" })).toBe(true);
    expect(isDryRun({ DRY_RUN: "false" })).toBe(false);
    expect(isDryRun({ DRY_RUN: "0" })).toBe(false);
  });

  it("redacts secret fragments without writing them back", () => {
    const cleaned = redactSecrets(`failed with ${SENTINEL} and 0x${"ab".repeat(32)}`, [
      SENTINEL,
      `0x${"ab".repeat(32)}`,
    ]);
    expect(cleaned).not.toContain(SENTINEL);
    expect(cleaned).not.toContain("ab".repeat(16));
    expect(cleaned).toContain("[redacted]");
  });
});

describe("Sepolia live executor", () => {
  const request = {
    tokenIn: TOKEN_IN,
    tokenOut: TOKEN_OUT,
    fee: 3000,
    amountIn: 1_000_000_000_000_000n,
  } as const;

  it("dry-runs with no RPC and returns the SwapRouter02 Etherscan address URL", async () => {
    const executor = new SepoliaLiveExecutor({ env: {} });
    const result = await executor.execute(request);
    expect(SEPOLIA_SWAP_ROUTER_02).toBe(SEPOLIA_UNISWAP_ADDRESSES.swapRouter02);
    expect(SEPOLIA_QUOTER_V2).toBe(SEPOLIA_UNISWAP_ADDRESSES.v3QuoterV2);
    expect(result.mode).toBe("dry-run");
    expect(result.txHash).toBeUndefined();
    expect(result.etherscanUrl).toBe(sepoliaAddressUrl(SEPOLIA_UNISWAP_ADDRESSES.swapRouter02));
    expect(result.router).toBe(SEPOLIA_UNISWAP_ADDRESSES.swapRouter02);
  });

  it("quotes through a mocked viem transport and does not broadcast", async () => {
    const { transport, calls } = mockSepoliaTransport(0n);
    const privateKey = generatePrivateKey();
    const executor = new SepoliaLiveExecutor({
      env: {
        RPC_URL: "http://127.0.0.1:8545",
        PRIVATE_KEY: privateKey,
        DRY_RUN: "true",
      },
      transport,
    });
    const result = await executor.execute(request);
    expect(result.mode).toBe("dry-run");
    expect(result.quotedAmountOut).toBe(QUOTE_OUT.toString());
    expect(result.approvalRequired).toBe(true);
    expect(result.etherscanUrl).toContain("https://sepolia.etherscan.io/address/0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E");
    expect(result.signer?.startsWith("0x")).toBe(true);
    expect(JSON.stringify(result)).not.toContain(privateKey);
    expect(calls).toContain("eth_call");
    expect(calls).not.toContain("eth_sendRawTransaction");
  });

  it("broadcasts exactInputSingle on DRY_RUN=false and returns the tx Etherscan URL", async () => {
    const { transport, calls } = mockSepoliaTransport(0n);
    const privateKey = generatePrivateKey();
    const executor = new SepoliaLiveExecutor({
      env: {
        RPC_URL: "http://127.0.0.1:8545",
        PRIVATE_KEY: privateKey,
        DRY_RUN: "false",
      },
      transport,
    });
    const result = await executor.execute({
      ...request,
      amountOutMinimum: 1n,
    });
    expect(result.mode).toBe("broadcast");
    expect(result.txHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(result.approvalTxHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(result.etherscanUrl).toBe(sepoliaTxUrl(result.txHash as string));
    expect(result.approvalEtherscanUrl).toBe(sepoliaTxUrl(result.approvalTxHash as string));
    expect(calls.filter((method) => method === "eth_sendRawTransaction")).toHaveLength(2);
    expect(JSON.stringify(result)).not.toContain(privateKey.slice(2));
  });

  it("skips approve when allowance already covers amountIn", async () => {
    const { transport, calls } = mockSepoliaTransport(request.amountIn);
    const executor = new SepoliaLiveExecutor({
      env: {
        RPC_URL: "http://127.0.0.1:8545",
        PRIVATE_KEY: generatePrivateKey(),
        DRY_RUN: "false",
      },
      transport,
    });
    const result = await executor.execute({ ...request, amountOutMinimum: 1n });
    expect(result.approvalRequired).toBe(false);
    expect(result.approvalTxHash).toBeUndefined();
    expect(calls.filter((method) => method === "eth_sendRawTransaction")).toHaveLength(1);
  });

  it("refuses a live broadcast without PRIVATE_KEY and rejects a bad key without echoing it", async () => {
    const { transport } = mockSepoliaTransport(0n);
    const missing = new SepoliaLiveExecutor({
      env: { RPC_URL: "http://127.0.0.1:8545", DRY_RUN: "false" },
      transport,
    });
    await expect(
      missing.execute({ ...request, amountOutMinimum: 1n })
    ).rejects.toThrow(/PRIVATE_KEY is required/);

    const bad = new SepoliaLiveExecutor({
      env: {
        RPC_URL: "http://127.0.0.1:8545",
        DRY_RUN: "false",
        PRIVATE_KEY: SENTINEL,
      },
      transport,
    });
    await expect(
      bad.execute({ ...request, amountOutMinimum: 1n })
    ).rejects.toThrow(/32-byte hex/);
    try {
      await bad.execute({ ...request, amountOutMinimum: 1n });
    } catch (error) {
      expect((error as Error).message).not.toContain(SENTINEL);
    }
  });

  it("rejects a non-Sepolia chain id from the mocked transport", async () => {
    const transport = custom({
      async request({ method }) {
        if (method === "eth_chainId") {
          return "0x1";
        }
        throw new Error(`unexpected rpc method ${method}`);
      },
    });
    const executor = new SepoliaLiveExecutor({
      env: { RPC_URL: "http://127.0.0.1:8545" },
      transport,
    });
    await expect(executor.quote(request)).rejects.toThrow(/chainId 11155111/);
  });
});

describe("Hedera live HCS", () => {
  it("dry-runs even when an operator key is present and returns HashScan plus Mirror URLs", async () => {
    const submitter = { submitTopicMessage: vi.fn() };
    const hcs = new HederaLiveHcs({
      env: {
        DRY_RUN: "true",
        HEDERA_OPERATOR_ID: "0.0.1001",
        HEDERA_OPERATOR_KEY: SENTINEL,
      },
      submitter,
    });
    const result = await hcs.submit("0.0.5555", SAMPLE_EVENT);
    expect(result.mode).toBe("dry-run");
    expect(result.hashScanUrl).toBe(hashScanTopicUrl("0.0.5555"));
    expect(result.mirrorNodeUrl).toBe(mirrorTopicMessagesUrl("0.0.5555"));
    expect(result.commitmentHash).toMatch(/^0x[0-9a-f]{64}$/);
    expect(submitter.submitTopicMessage).not.toHaveBeenCalled();
    expect(JSON.stringify(result)).not.toContain(SENTINEL);
  });

  it("submits through an injected submitter and returns the HashScan transaction URL", async () => {
    const submitter = {
      submitTopicMessage: vi.fn(async () => ({
        transactionId: "0.0.1001@1700000000.000000123",
        sequenceNumber: 7,
        consensusTimestamp: "1700000000.000000123",
      })),
    };
    const hcs = new HederaLiveHcs({
      env: {
        DRY_RUN: "false",
        HEDERA_OPERATOR_ID: "0.0.1001",
        HEDERA_OPERATOR_KEY: SENTINEL,
      },
      submitter,
    });
    const result = await hcs.submit("0.0.5555", SAMPLE_EVENT);
    expect(submitter.submitTopicMessage).toHaveBeenCalledOnce();
    const payload = submitter.submitTopicMessage.mock.calls[0][1] as string;
    expect(payload).toContain("SWAP_EXECUTED");
    expect(payload).not.toContain(SENTINEL);
    expect(result.mode).toBe("broadcast");
    expect(result.hashScanUrl).toBe(
      hashScanTransactionUrl("0.0.1001@1700000000.000000123")
    );
    expect(result.hashScanUrl).toBe(
      "https://hashscan.io/testnet/transaction/0.0.1001-1700000000-000000123"
    );
    expect(result.mirrorNodeUrl).toBe(
      "https://testnet.mirrornode.hedera.com/api/v1/topics/0.0.5555/messages/7"
    );
  });

  it("rejects a live submit without a key and does not echo a bad key", async () => {
    const hcs = new HederaLiveHcs({
      env: { DRY_RUN: "false", HEDERA_OPERATOR_ID: "0.0.1001" },
    });
    await expect(hcs.submit("0.0.5555", SAMPLE_EVENT)).rejects.toThrow(
      /HEDERA_OPERATOR_KEY is required/
    );

    const bad = new HederaLiveHcs({
      env: {
        DRY_RUN: "false",
        HEDERA_OPERATOR_ID: "0.0.1001",
        HEDERA_OPERATOR_KEY: SENTINEL,
      },
    });
    try {
      await bad.submit("0.0.5555", SAMPLE_EVENT);
      throw new Error("expected parse failure");
    } catch (error) {
      expect((error as Error).message).toMatch(/could not be parsed|HEDERA_OPERATOR_KEY/);
      expect((error as Error).message).not.toContain(SENTINEL);
    }
  });
});

describe("runRealTestnetTx", () => {
  it("stays offline and skips Hedera when no topic is configured", async () => {
    const report = await runRealTestnetTx({});
    expect(report.dryRun).toBe(true);
    expect(report.sepolia.mode).toBe("dry-run");
    expect(report.sepolia.etherscanUrl).toMatch(/^https:\/\/sepolia\.etherscan\.io\/address\/0x/);
    expect(report.hedera).toEqual({ skipped: true, reason: "HEDERA_TOPIC_ID not set" });
  });

  it("threads the mocked transport into both legs", async () => {
    const { transport, calls } = mockSepoliaTransport(10n ** 18n);
    const submitter = {
      submitTopicMessage: vi.fn(async () => ({
        transactionId: "0.0.42@1710000000.000000001",
        sequenceNumber: 1,
      })),
    };
    const report = await runRealTestnetTx(
      {
        DRY_RUN: "true",
        RPC_URL: "http://127.0.0.1:8545",
        HEDERA_TOPIC_ID: "0.0.7777",
        HEDERA_OPERATOR_ID: "0.0.42",
        HEDERA_OPERATOR_KEY: SENTINEL,
      },
      { sepolia: { transport }, hedera: { submitter } }
    );
    expect(report.sepolia.quotedAmountOut).toBe(QUOTE_OUT.toString());
    expect(report.sepolia.etherscanUrl).toContain("sepolia.etherscan.io");
    expect(report.hedera).toMatchObject({
      mode: "dry-run",
      hashScanUrl: "https://hashscan.io/testnet/topic/0.0.7777",
    });
    expect(submitter.submitTopicMessage).not.toHaveBeenCalled();
    expect(calls).not.toContain("eth_sendRawTransaction");
    expect(JSON.stringify(report)).not.toContain(SENTINEL);
  });
});
