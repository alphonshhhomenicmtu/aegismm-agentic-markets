import {
  createPublicClient,
  createWalletClient,
  http,
  parseAbi,
  type Address,
  type Hex,
  type PublicClient,
  type Transport,
  type WalletClient,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { sepolia } from "viem/chains";
import type { HexAddress } from "../types.js";
import { isDryRun, readTrimmed, rethrowRedacted, type Env } from "./env.js";

/** Same contracts as `SEPOLIA_UNISWAP_ADDRESSES` in the offline adapter. */
export const SEPOLIA_SWAP_ROUTER_02: HexAddress =
  "0x3bFA4769FB09eefC5a80d6E87c3B9C650f7Ae48E";
export const SEPOLIA_QUOTER_V2: HexAddress =
  "0xEd1f6473345F45b75F8179591dd5bA1888cf2FB3";

export const SEPOLIA_CHAIN_ID = 11_155_111;

/** Canonical Uniswap Sepolia WETH9. */
export const SEPOLIA_WETH: HexAddress =
  "0xfff9976782d46cc05630d1f6ebab18b2324d6b14";

/** Circle USDC on Sepolia. */
export const SEPOLIA_USDC: HexAddress =
  "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238";

const FEE_TIERS = new Set([100, 500, 3000, 10000]);

export const ERC20_ABI = parseAbi([
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function balanceOf(address account) external view returns (uint256)",
  "function decimals() external view returns (uint8)",
]);

export const QUOTER_V2_ABI = parseAbi([
  "function quoteExactInputSingle((address tokenIn, address tokenOut, uint256 amountIn, uint24 fee, uint160 sqrtPriceLimitX96) params) external returns (uint256 amountOut, uint160 sqrtPriceX96After, uint32 initializedTicksCrossed, uint256 gasEstimate)",
]);

export const SWAP_ROUTER_02_ABI = parseAbi([
  "function exactInputSingle((address tokenIn, address tokenOut, uint24 fee, address recipient, uint256 amountIn, uint256 amountOutMinimum, uint160 sqrtPriceLimitX96) params) external payable returns (uint256 amountOut)",
]);

export interface SepoliaSwapRequest {
  tokenIn: HexAddress;
  tokenOut: HexAddress;
  fee: number;
  amountIn: bigint;
  amountOutMinimum?: bigint;
  recipient?: HexAddress;
  sqrtPriceLimitX96?: bigint;
}

export interface SepoliaQuote {
  amountOut: bigint;
  sqrtPriceX96After: bigint;
  initializedTicksCrossed: number;
  gasEstimate: bigint;
  quoter: HexAddress;
  etherscanUrl: string;
}

export interface SepoliaLiveResult {
  mode: "dry-run" | "broadcast";
  chainId: typeof SEPOLIA_CHAIN_ID;
  router: HexAddress;
  quoter: HexAddress;
  tokenIn: HexAddress;
  tokenOut: HexAddress;
  fee: number;
  amountIn: string;
  amountOutMinimum: string;
  quotedAmountOut?: string;
  approvalRequired?: boolean;
  approvalTxHash?: HexAddress;
  txHash?: HexAddress;
  blockNumber?: string;
  effectiveSlippageBps?: number;
  signer?: HexAddress;
  etherscanUrl: string;
  approvalEtherscanUrl?: string;
}

export interface SepoliaLiveExecutorOptions {
  env?: Env;
  /** Replaces the HTTP transport. Tests pass viem `custom()` so no socket is opened. */
  transport?: Transport;
}

interface QuoteTuple {
  amountOut: bigint;
  sqrtPriceX96After: bigint;
  initializedTicksCrossed: number;
  gasEstimate: bigint;
}

function assertAddress(value: string, label: string): HexAddress {
  if (!/^0x[0-9a-fA-F]{40}$/.test(value)) {
    throw new Error(`${label} must be a 20-byte hex address`);
  }
  return value as HexAddress;
}

export function normalizePrivateKey(raw: string | undefined): Hex | undefined {
  if (raw === undefined) {
    return undefined;
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return undefined;
  }
  const prefixed = trimmed.startsWith("0x") || trimmed.startsWith("0X")
    ? `0x${trimmed.slice(2)}`
    : `0x${trimmed}`;
  if (!/^0x[0-9a-fA-F]{64}$/.test(prefixed)) {
    throw new Error("PRIVATE_KEY must be a 32-byte hex string");
  }
  return prefixed as Hex;
}

export function sepoliaTxUrl(txHash: string): string {
  return `https://sepolia.etherscan.io/tx/${txHash}`;
}

export function sepoliaAddressUrl(address: string): string {
  return `https://sepolia.etherscan.io/address/${address}`;
}

function slippageFloorBps(expectedAmountOut: bigint, minAmountOut: bigint): number {
  if (expectedAmountOut <= 0n || minAmountOut >= expectedAmountOut) {
    return 0;
  }
  return Number(((expectedAmountOut - minAmountOut) * 10_000n) / expectedAmountOut);
}

function readQuote(result: unknown): QuoteTuple {
  if (Array.isArray(result) && typeof result[0] === "bigint") {
    return {
      amountOut: result[0] as bigint,
      sqrtPriceX96After: (result[1] as bigint) ?? 0n,
      initializedTicksCrossed: Number(result[2] ?? 0),
      gasEstimate: (result[3] as bigint) ?? 0n,
    };
  }
  if (result && typeof result === "object" && "amountOut" in result) {
    const row = result as QuoteTuple;
    if (typeof row.amountOut !== "bigint") {
      throw new Error("QuoterV2 returned an unexpected quote shape");
    }
    return {
      amountOut: row.amountOut,
      sqrtPriceX96After: row.sqrtPriceX96After ?? 0n,
      initializedTicksCrossed: Number(row.initializedTicksCrossed ?? 0),
      gasEstimate: row.gasEstimate ?? 0n,
    };
  }
  throw new Error("QuoterV2 returned an unexpected quote shape");
}

function validateRequest(request: SepoliaSwapRequest): void {
  assertAddress(request.tokenIn, "tokenIn");
  assertAddress(request.tokenOut, "tokenOut");
  if (request.tokenIn.toLowerCase() === request.tokenOut.toLowerCase()) {
    throw new Error("tokenIn and tokenOut must differ");
  }
  if (!FEE_TIERS.has(request.fee)) {
    throw new Error(`Unsupported Uniswap V3 fee tier: ${request.fee}`);
  }
  if (request.amountIn <= 0n) {
    throw new Error("amountIn must be positive");
  }
  if (
    request.amountOutMinimum !== undefined &&
    request.amountOutMinimum < 0n
  ) {
    throw new Error("amountOutMinimum must be non-negative");
  }
  if (request.recipient) {
    assertAddress(request.recipient, "recipient");
  }
}

/**
 * Sepolia Uniswap V3 exactInputSingle executor.
 * Dry-run unless DRY_RUN=false. Reads RPC_URL and PRIVATE_KEY from the environment only.
 */
export class SepoliaLiveExecutor {
  private readonly env: Env;
  private readonly transport?: Transport;

  constructor(options: SepoliaLiveExecutorOptions = {}) {
    this.env = options.env ?? process.env;
    this.transport = options.transport;
  }

  async quote(request: SepoliaSwapRequest): Promise<SepoliaQuote> {
    validateRequest(request);
    const publicClient = this.requirePublicClient();
    await this.assertSepolia(publicClient);
    const secrets = [readTrimmed(this.env, "PRIVATE_KEY")];
    try {
      const simulated = await publicClient.simulateContract({
        address: SEPOLIA_QUOTER_V2,
        abi: QUOTER_V2_ABI,
        functionName: "quoteExactInputSingle",
        args: [
          {
            tokenIn: request.tokenIn,
            tokenOut: request.tokenOut,
            amountIn: request.amountIn,
            fee: request.fee,
            sqrtPriceLimitX96: request.sqrtPriceLimitX96 ?? 0n,
          },
        ],
        account: request.recipient ?? "0x0000000000000000000000000000000000000001",
      });
      const parsed = readQuote(simulated.result);
      return {
        ...parsed,
        quoter: SEPOLIA_QUOTER_V2,
        etherscanUrl: sepoliaAddressUrl(SEPOLIA_QUOTER_V2),
      };
    } catch (error) {
      rethrowRedacted(error, secrets);
    }
  }

  async execute(request: SepoliaSwapRequest): Promise<SepoliaLiveResult> {
    validateRequest(request);
    const dryRun = isDryRun(this.env);
    const rpcUrl = readTrimmed(this.env, "RPC_URL");
    const privateKey = this.readPrivateKey();
    const router = SEPOLIA_SWAP_ROUTER_02;
    const quoter = SEPOLIA_QUOTER_V2;
    const minOut = request.amountOutMinimum ?? 0n;

    const base: SepoliaLiveResult = {
      mode: dryRun ? "dry-run" : "broadcast",
      chainId: SEPOLIA_CHAIN_ID,
      router,
      quoter,
      tokenIn: request.tokenIn,
      tokenOut: request.tokenOut,
      fee: request.fee,
      amountIn: request.amountIn.toString(),
      amountOutMinimum: minOut.toString(),
      etherscanUrl: sepoliaAddressUrl(router),
    };

    if (!rpcUrl && !this.transport) {
      if (!dryRun) {
        throw new Error("RPC_URL is required for a live Sepolia broadcast");
      }
      if (privateKey) {
        base.signer = privateKeyToAccount(privateKey).address;
      }
      return base;
    }

    const publicClient = this.requirePublicClient();
    await this.assertSepolia(publicClient);
    const quoted = await this.quote(request);
    base.quotedAmountOut = quoted.amountOut.toString();

    if (dryRun) {
      if (privateKey) {
        base.signer = privateKeyToAccount(privateKey).address;
        base.approvalRequired = await this.readApprovalRequired(
          publicClient,
          request,
          base.signer
        );
      }
      return base;
    }

    if (!privateKey) {
      throw new Error("PRIVATE_KEY is required for a live Sepolia broadcast");
    }
    if (request.amountOutMinimum === undefined) {
      throw new Error("amountOutMinimum is required for a live Sepolia broadcast");
    }

    const account = privateKeyToAccount(privateKey);
    const wallet = this.createWallet(privateKey);
    const recipient = request.recipient ?? account.address;
    const secrets = [privateKey, readTrimmed(this.env, "PRIVATE_KEY")];

    try {
      const allowance = await publicClient.readContract({
        address: request.tokenIn,
        abi: ERC20_ABI,
        functionName: "allowance",
        args: [account.address, router],
      });
      base.signer = account.address;
      base.approvalRequired = allowance < request.amountIn;

      if (allowance < request.amountIn) {
        const approvalHash = await wallet.writeContract({
          address: request.tokenIn,
          abi: ERC20_ABI,
          functionName: "approve",
          args: [router, request.amountIn],
          account,
          chain: sepolia,
        });
        await publicClient.waitForTransactionReceipt({
          hash: approvalHash,
          pollingInterval: 20,
        });
        base.approvalTxHash = approvalHash;
        base.approvalEtherscanUrl = sepoliaTxUrl(approvalHash);
      }

      const txHash = await wallet.writeContract({
        address: router,
        abi: SWAP_ROUTER_02_ABI,
        functionName: "exactInputSingle",
        args: [
          {
            tokenIn: request.tokenIn,
            tokenOut: request.tokenOut,
            fee: request.fee,
            recipient,
            amountIn: request.amountIn,
            amountOutMinimum: request.amountOutMinimum,
            sqrtPriceLimitX96: request.sqrtPriceLimitX96 ?? 0n,
          },
        ],
        account,
        chain: sepolia,
      });
      const receipt = await publicClient.waitForTransactionReceipt({
        hash: txHash,
        pollingInterval: 20,
      });
      if (receipt.status !== "success") {
        throw new Error(`Sepolia swap reverted: ${txHash}`);
      }
      base.mode = "broadcast";
      base.txHash = txHash;
      base.blockNumber = receipt.blockNumber.toString();
      base.etherscanUrl = sepoliaTxUrl(txHash);
      base.effectiveSlippageBps = slippageFloorBps(
        quoted.amountOut,
        request.amountOutMinimum
      );
      return base;
    } catch (error) {
      rethrowRedacted(error, secrets);
    }
  }

  private readPrivateKey(): Hex | undefined {
    const raw = readTrimmed(this.env, "PRIVATE_KEY");
    try {
      return normalizePrivateKey(raw);
    } catch (error) {
      rethrowRedacted(error, [raw]);
    }
  }

  private requirePublicClient(): PublicClient {
    const rpcUrl = readTrimmed(this.env, "RPC_URL") ?? "http://127.0.0.1:8545";
    return createPublicClient({
      chain: sepolia,
      pollingInterval: 20,
      transport: this.transport ?? http(rpcUrl),
    });
  }

  private createWallet(privateKey: Hex): WalletClient {
    const rpcUrl = readTrimmed(this.env, "RPC_URL") ?? "http://127.0.0.1:8545";
    return createWalletClient({
      account: privateKeyToAccount(privateKey),
      chain: sepolia,
      transport: this.transport ?? http(rpcUrl),
    });
  }

  private async assertSepolia(publicClient: PublicClient): Promise<void> {
    const chainId = await publicClient.getChainId();
    if (chainId !== SEPOLIA_CHAIN_ID) {
      throw new Error(
        `RPC_URL must point at Sepolia (chainId ${SEPOLIA_CHAIN_ID}), received ${chainId}`
      );
    }
  }

  private async readApprovalRequired(
    publicClient: PublicClient,
    request: SepoliaSwapRequest,
    owner: Address
  ): Promise<boolean> {
    const allowance = await publicClient.readContract({
      address: request.tokenIn,
      abi: ERC20_ABI,
      functionName: "allowance",
      args: [owner, SEPOLIA_SWAP_ROUTER_02],
    });
    return allowance < request.amountIn;
  }
}
