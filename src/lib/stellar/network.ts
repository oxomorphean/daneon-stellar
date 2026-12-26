import { Networks, StrKey } from "@stellar/stellar-sdk/base";
import { Server } from "@stellar/stellar-sdk/rpc";

export const TESTNET_RPC = "https://soroban-testnet.stellar.org";
export const FRIEND_BOT = "https://friendbot.stellar.org";
export const testnet = new Server(TESTNET_RPC, { timeout: 20_000 });
testnet.httpClient.defaults.maxRedirects = 0;

export class PaymentError extends Error {}

export function requirePayment(condition: unknown, message: string): asserts condition {
  if (!condition) throw new PaymentError(message);
}

export function readableFailure(error: unknown) {
  return error instanceof PaymentError ? error.message :
    "Could not verify the Stellar Testnet response. Check your connection and try again.";
}

export function nowSeconds() {
  return Math.floor(Date.now() / 1000);
}

export type Directory = Readonly<{ source: string; issuer: string; an: string; binh: string }>;

export function validateDirectory(book: Directory) {
  const keys = [book.source, book.issuer, book.an, book.binh];
  requirePayment(keys.every(k => typeof k === "string" && StrKey.isValidEd25519PublicKey(k)),
    "Use four valid Stellar G addresses. Never enter a secret key.");
  requirePayment(new Set(keys).size === keys.length,
    "The team, issuer, An and Bình must have different addresses.");
}

export async function ensureTestnet(server: Pick<Server, "getNetwork"> = testnet) {
  const network = await server.getNetwork();
  requirePayment(network.passphrase === Networks.TESTNET, "Wrong network. Only Stellar Testnet is supported.");
}

export function hex(bytes: Uint8Array): string {
  return Array.from(bytes, v => v.toString(16).padStart(2, "0")).join("");
}
