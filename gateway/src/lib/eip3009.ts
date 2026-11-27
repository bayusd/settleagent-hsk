import { ethers } from "ethers";

/** EIP-3009 transferWithAuthorization typed-data helpers.
 *  Domain is read from the token contract itself (DOMAIN_SEPARATOR), so the
 *  same code works for official HSK-testnet USDC and for the SettleUSD
 *  stand-in. Signing uses EIP-712 (ethers signTypedData). */

export const TRANSFER_WITH_AUTHORIZATION_TYPE =
  "TransferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)";

export interface Eip3009Auth {
  from: string;
  to: string;
  value: string; // base units, decimal string
  validAfter: string; // unix seconds, decimal string
  validBefore: string;
  nonce: string; // bytes32 hex
  v: number;
  r: string;
  s: string;
}

export interface TokenDomain {
  name: string;
  version: string;
  chainId: number;
  verifyingContract: string;
}

const TOKEN_ABI = [
  "function name() view returns (string)",
  "function version() view returns (string)",
  "function DOMAIN_SEPARATOR() view returns (bytes32)",
  "function balanceOf(address) view returns (uint256)",
  "function authorizationState(address,bytes32) view returns (bool)",
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
];

export async function getTokenDomain(
  provider: ethers.Provider,
  tokenAddress: string,
): Promise<TokenDomain> {
  const token = new ethers.Contract(tokenAddress, TOKEN_ABI, provider);
  const [name, version] = await Promise.all([token.name(), token.version()]);
  const net = await provider.getNetwork();
  return { name, version, chainId: Number(net.chainId), verifyingContract: tokenAddress };
}

export async function verifyDomainSeparator(
  provider: ethers.Provider,
  tokenAddress: string,
  domain: TokenDomain,
): Promise<boolean> {
  const token = new ethers.Contract(tokenAddress, TOKEN_ABI, provider);
  const onChain: string = await token.DOMAIN_SEPARATOR();
  const computed = ethers.TypedDataEncoder.hashDomain(domain);
  return onChain.toLowerCase() === computed.toLowerCase();
}

export async function signTransferAuthorization(
  wallet: ethers.Wallet,
  domain: TokenDomain,
  value: { from: string; to: string; value: bigint; validAfter: bigint; validBefore: bigint; nonce: string },
): Promise<Eip3009Auth> {
  const types = {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  };
  const sig = await wallet.signTypedData(domain, types, value);
  const { v, r, s } = ethers.Signature.from(sig);
  return {
    from: value.from,
    to: value.to,
    value: value.value.toString(),
    validAfter: value.validAfter.toString(),
    validBefore: value.validBefore.toString(),
    nonce: value.nonce,
    v,
    r,
    s,
  };
}

/** Recover the EIP-3009 signer (ecrecover over the EIP-712 digest). */
export function recoverAuthSigner(domain: TokenDomain, auth: Eip3009Auth): string {
  const types = {
    TransferWithAuthorization: [
      { name: "from", type: "address" },
      { name: "to", type: "address" },
      { name: "value", type: "uint256" },
      { name: "validAfter", type: "uint256" },
      { name: "validBefore", type: "uint256" },
      { name: "nonce", type: "bytes32" },
    ],
  };
  const value = {
    from: auth.from,
    to: auth.to,
    value: BigInt(auth.value),
    validAfter: BigInt(auth.validAfter),
    validBefore: BigInt(auth.validBefore),
    nonce: auth.nonce,
  };
  return ethers.verifyTypedData(domain, types, value, ethers.Signature.from({ v: auth.v, r: auth.r, s: auth.s }));
}

export const TRANSFER_WITH_AUTHORIZATION_ABI = [
  "function transferWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce,uint8 v,bytes32 r,bytes32 s)",
];
