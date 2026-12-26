import { Asset, Keypair, Operation, Networks, TransactionBuilder } from "@stellar/stellar-sdk/base";
import { units } from "../payments/amount";
import { ASSET_CODE, BID_PER_OPERATION } from "../payments/check";
import { ensureTestnet, FRIEND_BOT, hex, PaymentError, requirePayment, testnet } from "./network";
import { readSnapshot } from "./read";
import { disposableSigner } from "./sign";

export type SetupProgress = (caption: string) => void;
const delay = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

async function fundIssuer(id: string) {
  const response = await fetch(FRIEND_BOT + "/?addr=" + encodeURIComponent(id), {
    cache: "no-store", redirect: "error", signal: AbortSignal.timeout(40_000),
    credentials: "omit", referrerPolicy: "no-referrer",
  });
  requirePayment(response.ok, "Friendbot could not fund a new Testnet issuer. Wait and try again.");
  // The faucet and the RPC index can observe different ledger heights momentarily.
  for (let attempt = 0; attempt < 6; attempt++) {
    try {
      return await testnet.getAccount(id);
    } catch {
      if (attempt < 5) await delay(1600);
    }
  }
  throw new PaymentError("The test issuer is not yet visible to Stellar RPC. No payouts were sent.");
}

/** This explicit action only sets up fresh test identities. It never pays a user-supplied address. */
export async function createTestSession(progress: SetupProgress = () => {}) {
  await ensureTestnet();
  const issuer = Keypair.random();
  const team = Keypair.random();
  const an = Keypair.random();
  const binh = Keypair.random();
  const book = { issuer: issuer.publicKey(), source: team.publicKey(), an: an.publicKey(), binh: binh.publicKey() };
  progress("Funding a new Testnet issuer with Friendbot…");
  const account = await fundIssuer(book.issuer);
  const asset = new Asset(ASSET_CODE, book.issuer);
  const setup = new TransactionBuilder(account, {
    networkPassphrase: Networks.TESTNET, fee: String(BID_PER_OPERATION),
  });
  for (const destination of [book.source, book.an, book.binh]) {
    setup.addOperation(Operation.createAccount({ destination, startingBalance: "10" }));
  }
  for (const source of [book.source, book.an, book.binh]) {
    setup.addOperation(Operation.changeTrust({
      source, asset, limit: source === book.binh ? "250" : "2000",
    }));
  }
  const tx = setup.addOperation(Operation.payment({ destination: book.source, amount: "1000", asset }))
    .setTimeout(120).build();
  tx.sign(issuer, team, an, binh);
  const setupHash = hex(tx.hash());
  progress("Creating test accounts and issuing 1,000 DUSD…");
  const submission = await testnet.sendTransaction(tx);
  requirePayment(submission.hash === setupHash && ["PENDING", "DUPLICATE"].includes(submission.status),
    "Testnet did not accept the setup transaction. No payouts were sent.");
  for (let attempt = 0; attempt < 15; attempt++) {
    await delay(1800);
    const result = await testnet.getTransaction(setupHash);
    if (result.status === "NOT_FOUND") continue;
    requirePayment(result.status === "SUCCESS" && result.resultXdr.result.type === "txSuccess"
      && result.resultXdr.result.results.length === 7
      && result.envelopeXdr.toXdr("base64") === tx.toXdr(),
      "The test accounts could not be verified. No payouts were sent.");
    progress("Reading balances and trustline limits from Stellar…");
    const view = await readSnapshot(book);
    requirePayment(view.ledger >= result.ledger && view.issuerExists && view.source?.line?.balance === units("1000")
      && view.an?.line?.balance === 0n && view.binh?.line?.balance === 0n && view.binh.line.limit === units("250"),
      "Testnet setup balances differ from the expected starting state.");
    return { signer: disposableSigner(team), view, setupHash };
  }
  throw new PaymentError("Testnet setup is still unconfirmed. No payouts were sent. Setup hash " + setupHash);
}
