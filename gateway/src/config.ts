import fs from "node:fs";
import path from "node:path";
import os from "node:os";

function readKeyFile(name: string): { address: string; privateKey: string } {
  const p = path.join(os.homedir(), "workspace", "hsk-horizon", ".keys", name);
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

function readAppFile(): { app_key: string; app_secret: string } {
  const p = path.join(os.homedir(), "workspace", "hsk-horizon", ".keys", "app.json");
  return JSON.parse(fs.readFileSync(p, "utf8"));
}

export interface Config {
  rpcUrl: string;
  chainId: number;
  networkName: string;
  tokenAddress: string;
  tokenSymbol: string;
  tokenDecimals: number;
  receiptAddress: string;
  merchantName: string;
  merchantAddress: string;
  merchantPrivateKey: string;
  sellerAddress: string;
  buyerAddress: string;
  relayerAddress: string;
  relayerPrivateKey: string;
  appKey: string;
  appSecret: string;
  gatewayPort: number;
  gatewayBaseUrl: string;
  sellerPort: number;
  sellerBaseUrl: string;
  webhookUrl: string;
  safeConfs: number;
  finalConfs: number;
  dataDir: string;
  explorerTx: (hash: string) => string;
  explorerAddress: (addr: string) => string;
}

const app = readAppFile();
const merchant = readKeyFile("merchant.json");
const relayer = readKeyFile("relayer.json");
const buyer = readKeyFile("buyer.json");
const seller = readKeyFile("seller.json");

const ROOT = path.resolve(import.meta.dirname, "..", "..");

export const config: Config = {
  rpcUrl: process.env.RPC_URL || "https://testnet.hsk.xyz",
  chainId: Number(process.env.CHAIN_ID || 133),
  networkName: process.env.NETWORK_NAME || "hashkey-testnet",
  tokenAddress: process.env.TOKEN_ADDRESS || "0x8FE3cB719Ee4410E236Cd6b72ab1fCDC06eF53c6",
  tokenSymbol: process.env.TOKEN_SYMBOL || "USDC",
  tokenDecimals: Number(process.env.TOKEN_DECIMALS || 6),
  receiptAddress: process.env.RECEIPT_ADDRESS || "",
  merchantName: "DataVendor",
  merchantAddress: merchant.address,
  merchantPrivateKey: merchant.privateKey,
  sellerAddress: seller.address,
  buyerAddress: buyer.address,
  relayerAddress: relayer.address,
  relayerPrivateKey: relayer.privateKey,
  appKey: app.app_key,
  appSecret: app.app_secret,
  gatewayPort: Number(process.env.GATEWAY_PORT || 3000),
  gatewayBaseUrl: process.env.GATEWAY_BASE_URL || "http://127.0.0.1:3000",
  sellerPort: Number(process.env.SELLER_PORT || 3001),
  sellerBaseUrl: process.env.SELLER_BASE_URL || "http://127.0.0.1:3001",
  webhookUrl: process.env.WEBHOOK_URL || "http://127.0.0.1:3001/webhook",
  safeConfs: Number(process.env.SAFE_CONFS || 5),
  finalConfs: Number(process.env.FINAL_CONFS || 12),
  dataDir: process.env.DATA_DIR || path.join(ROOT, "data"),
  explorerTx: (h: string) => `https://testnet-explorer.hskchain.net/tx/${h}`,
  explorerAddress: (a: string) => `https://testnet-explorer.hskchain.net/address/${a}`,
};

export function buyerWallet(): { address: string; privateKey: string } {
  return buyer;
}
