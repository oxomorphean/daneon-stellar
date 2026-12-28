import { Keypair, Networks, Transaction, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { ensureTestnet, nowSeconds, PaymentError, requirePayment } from "./network";
import { type Journal, readPending, savePending } from "./pending";
import { type Pending, submitSigned } from "./receipt";
import { readSnapshot } from "./read";
import { buildPayments, recheck, type Review, verifyEnvelope } from "./transaction";

export interface Signer {
  kind: "disposable" | "varial";
  source: string;
  check: () => Promise<void>;
  sign: (unsigned: string) => Promise<string>;
}

/** Local throwaway Testnet wallet, created in this tab only. No key import or export. */
export function disposableSigner(key: Keypair): Signer {
  const source = key.publicKey();
  return {
    kind: "disposable",
    source,
    async check() {
      requirePayment(key.publicKey() === source, "The test wallet changed.");
    },
    async sign(unsigned) {
      const tx = TransactionBuilder.fromXdr(unsigned, Networks.TESTNET);
      requirePayment(tx instanceof Transaction && tx.source === source, "Unexpected test wallet.");
      tx.sign(key);
      return tx.toXdr();
    },
  };
}

async function walletCall<T>(
  call: () => Promise<T>,
  message: string,
  timeout = 90_000,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      call(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new PaymentError(message)), timeout);
      }),
    ]);
  } catch {
    throw new PaymentError(message);
  } finally {
    clearTimeout(timer);
  }
}

export async function connectVarial(): Promise<Signer> {
  const wallet = await import("@stellar/varial-sdk");
  const connected = await walletCall(() => wallet.isConnected(), "Could not reach Varial.", 6_000);
  requirePayment(
    connected.isConnected && !connected.error,
    "Install or unlock the Varial extension first.",
  );
  const access = await walletCall(
    () => wallet.requestAccess(),
    "Wallet access was cancelled or timed out.",
  );
  requirePayment(!access.error && access.address, "Wallet access was not granted.");
  const source = access.address;
  async function check() {
    const [account, network] = await walletCall(
      () => Promise.all([wallet.getAddress(), wallet.getNetwork()]),
      "Wallet check timed out. Reconnect and try again.",
      10_000,
    );
    requirePayment(
      !account.error && account.address === source,
      "Wallet account changed. Reconnect to continue.",
    );
    requirePayment(
      !network.error && network.networkPassphrase === Networks.TESTNET,
      "Switch Varial to Stellar Testnet and reconnect.",
    );
  }
  await check();
  return {
    kind: "varial",
    source,
    check,
    async sign(unsigned) {
      const signed = await walletCall(
        () =>
          wallet.signTransaction(unsigned, {
            networkPassphrase: Networks.TESTNET,
            address: source,
          }),
        "Signing was cancelled or timed out. Nothing was submitted.",
      );
      requirePayment(
        !signed.error && signed.signerAddress === source && signed.signedTxXdr,
        "Signing was declined or the signer changed. Nothing was submitted.",
      );
      return signed.signedTxXdr;
    },
  };
}

const transport = { read: readSnapshot, send: submitSigned, ensureNetwork: ensureTestnet };

export async function authorizePayment(
  review: Review,
  signer: Signer,
  storage: Journal,
  io = transport,
  signal?: AbortSignal,
) {
  requirePayment(!readPending(storage), "A previous payment is still being reconciled.");
  const { spec, hash } = review;
  requirePayment(spec.book.source === signer.source, "Wallet differs from the reviewed source.");
  await signer.check();
  const fresh = await io.read(spec.book);
  recheck(review, fresh);
  const unsigned = buildPayments(spec).toXdr();
  verifyEnvelope(unsigned, spec, false);
  signal?.throwIfAborted();
  const signed = await signer.sign(unsigned);
  const tx = verifyEnvelope(signed, spec, true);
  // The extension may have been open for minutes. Re-check identity, network, and ledger.
  await signer.check();
  await io.ensureNetwork();
  const current = await io.read(spec.book);
  requirePayment(current.ledger >= fresh.ledger, "The ledger moved backwards. Review again.");
  recheck(review, current, nowSeconds());
  signal?.throwIfAborted();
  const record: Pending = { spec, hash };
  savePending(storage, record);
  const submitted = await io.send(tx);
  return { record, submitted };
}

// Across tabs on this origin, serialize the review-to-submit critical section.
// The durable record remains the guard after this short-lived lock is released.
export async function signOnce(review: Review, signer: Signer, signal?: AbortSignal) {
  requirePayment(
    typeof navigator.locks?.request === "function",
    "Use a browser with Web Locks on localhost or HTTPS to sign.",
  );
  return navigator.locks.request(
    "daneon-stellar:testnet:sign",
    { ifAvailable: true },
    async (lock) => {
      requirePayment(lock, "Another tab is signing a payment.");
      return authorizePayment(review, signer, window.localStorage, transport, signal);
    },
  );
}
