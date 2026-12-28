import { Asset, Keypair, Operation, type xdr } from "@stellar/stellar-sdk/base";
import type { Exit } from "../exit/mirror";
import { ratio } from "../exit/mirror";
import { decimal, SCALE, units } from "../payments/amount";
import { ensureTestnet, FRIEND_BOT, testnet } from "../stellar/network";
import type { Journal } from "../stellar/pending";
import { isFresh } from "../stellar/read";
import { disposableSigner, type Signer } from "../stellar/sign";
import { requireState, SettlementError } from "./errors";
import { builder, readJson } from "./ledger";
import { runtime } from "./service";
import { memory, review, submit, type Stage } from "./submission";
import type { TransactionReceipt } from "./testnet";

// Testnet has no USDY and nobody to buy it. A replay issues test copies of the token and of USDC, and offers to buy
// at the prices and depth Mainnet just quoted. Every key is made here, lives in this tab and only ever holds test money.

/** What an issuer needs to exist and to keep a few offers open. */
const ISSUER_XLM = "30";
export type Assets = { token: Asset; usdc: Asset };

export const copies = (code: string, issuer: string): Assets => ({
  token: new Asset(code, issuer),
  usdc: new Asset("USDC", issuer),
});

/** Signed by the holder: the issuer comes to life and the holder agrees to hold its two tokens. */
export function openingOps(issuer: string, { token, usdc }: Assets): xdr.Operation[] {
  return [
    Operation.createAccount({ destination: issuer, startingBalance: ISSUER_XLM }),
    Operation.changeTrust({ asset: token }),
    Operation.changeTrust({ asset: usdc }),
  ];
}

/** Signed by the issuer: the holding, and one offer for each price step. */
export function marketOps(
  holder: string,
  { token, usdc }: Assets,
  { held, levels }: Pick<Exit, "held" | "levels">,
): xdr.Operation[] {
  requireState(levels.length > 0 && levels.length <= 40, "unavailable");
  return [
    Operation.payment({ destination: holder, asset: token, amount: held }),
    ...levels.map(({ sold, got }, i) =>
      Operation.manageSellOffer({
        selling: usdc,
        buying: token,
        // Rounding inside the exchange must not leave the last token of a full sale without a buyer.
        amount: decimal(i === levels.length - 1 ? got + got / 100n + 1n : got),
        price: ratio(sold, got),
        offerId: "0",
      }),
    ),
  ];
}

/** Signed by the holder: both orders or neither. The ledger refuses the sale below the floor. */
export function exitOps(
  holder: string,
  { token, usdc }: Assets,
  { sell, wait }: Pick<Exit, "sell" | "wait">,
): xdr.Operation[] {
  requireState(sell || wait, "unavailable");
  return [
    ...(sell
      ? [
          Operation.pathPaymentStrictSend({
            sendAsset: token,
            sendAmount: sell.amount,
            destination: holder,
            destAsset: usdc,
            destMin: sell.floor,
            path: [],
          }),
        ]
      : []),
    ...(wait
      ? [
          Operation.manageSellOffer({
            selling: token,
            buying: usdc,
            amount: wait.amount,
            price: ratio(units(wait.price), SCALE),
            offerId: "0",
          }),
        ]
      : []),
  ];
}

async function send(
  signer: Signer,
  store: Journal,
  ops: xdr.Operation[],
  signal: AbortSignal,
  stage: Stage = () => {},
) {
  const [account, fees, latest] = await Promise.all([
    testnet.getAccount(signer.source),
    testnet.getFeeStats(),
    testnet.getLatestLedger(),
  ]);
  const { ledgers } = await testnet.getLedgers({
      startLedger: latest.sequence,
      pagination: { limit: 1 },
    }),
    closed = Number(ledgers[0]?.headerXdr.header.scpValue.closeTime);
  requireState(isFresh(closed));
  const draft = builder({
    source: signer.source,
    sequence: BigInt(account.sequenceNumber()),
    closed,
    bid: BigInt(Math.min(10_000, Math.max(100, Number(fees.inclusionFee.p95)))),
  });
  ops.forEach((op) => draft.addOperation(op));
  return submit(store, review(draft.build()), signer, signal, stage, async () => {
    await runtime.issuer(signal);
  });
}

export type Replay = {
  /** Signs the plan: sell now and leave the rest waiting. */
  sign: (signal: AbortSignal, stage?: Stage) => Promise<TransactionReceipt>;
  /** Tries everything in one sale at the same loss limit. Resolves with the hash the ledger refused, or with what it brought. */
  sellAll: (floor: string, signal: AbortSignal) => Promise<{ hash: string; refused: boolean }>;
};

/** Copies the market onto Testnet and hands the holding to a new throwaway wallet. `made` hears of each finished part: the wallet, its two tokens, then the buyers. */
export async function openReplay(
  exit: Exit,
  signal: AbortSignal,
  made: (hash?: string) => void = () => {},
): Promise<Replay> {
  await Promise.all([ensureTestnet(), runtime.issuer(signal)]);
  const holder = disposableSigner(Keypair.random()),
    issuer = disposableSigner(Keypair.random()),
    assets = copies(exit.asset, issuer.source),
    store = memory(),
    bank = memory();
  await readJson(FRIEND_BOT + "/?addr=" + holder.source, signal);
  await found(holder.source, signal);
  made();
  made((await send(holder, store, openingOps(issuer.source, assets), signal)).hash);
  made((await send(issuer, bank, marketOps(holder.source, assets, exit), signal)).hash);
  return {
    sign: (signal, stage) =>
      send(holder, store, exitOps(holder.source, assets, exit), signal, stage),
    async sellAll(floor, signal) {
      let hash = "";
      try {
        await send(
          holder,
          store,
          exitOps(holder.source, assets, { sell: { amount: exit.held, floor, quoted: floor } }),
          signal,
          (_, sent) => {
            hash = sent ?? hash;
          },
        );
        return { hash, refused: false };
      } catch (e) {
        if (!hash || !(e instanceof SettlementError) || e.code !== "failed") throw e;
        requireState(await belowFloor(hash));
        return { hash, refused: true };
      }
    },
  };
}

async function found(source: string, signal: AbortSignal) {
  for (let i = 0; i < 8; i++) {
    signal.throwIfAborted();
    if (
      await testnet.getAccount(source).then(
        () => true,
        () => false,
      )
    )
      return;
    await new Promise((done) => setTimeout(done, 1000));
  }
  throw new SettlementError("network");
}

/** The ledger's own reason, so a refusal for anything else is not shown as the loss limit at work. */
async function belowFloor(hash: string) {
  const sent = await testnet.getTransaction(hash);
  if (sent.status !== "FAILED" || sent.resultXdr.result.type !== "txFailed") return false;
  const [first] = sent.resultXdr.result.results;
  return (
    first.type === "opInner" &&
    first.tr.type === "pathPaymentStrictSend" &&
    ["pathPaymentStrictSendUnderDestmin", "pathPaymentStrictSendTooFewOffers"].includes(
      first.tr.pathPaymentStrictSendResult.type,
    )
  );
}
