import { Asset, Keypair, Operation, type xdr } from "@stellar/stellar-sdk/base";
import type { Exit } from "../exit/mirror";
import { ratio } from "../exit/mirror";
import { decimal, SCALE, units } from "../payments/amount";
import { ensureTestnet, FRIEND_BOT, testnet } from "../stellar/network";
import type { Journal } from "../stellar/pending";
import { isFresh } from "../stellar/read";
import { disposableSigner, type Signer } from "../stellar/sign";
import { guard, requireState, SettlementError } from "./errors";
import { builder, readJson } from "./ledger";
import { runtime } from "./service";
import { check, memory, pending, review, submit, type Stage } from "./submission";
import type { TransactionReceipt } from "./testnet";

// Testnet has no USDY and nobody to buy it. A replay issues test copies of the token and of USDC, and offers to buy
// at the prices and depth Mainnet just quoted. The issuer's key is made here, lives in this tab and only ever holds test
// money. So does the holder's, unless the person has connected a wallet: then that wallet holds the copies and signs.

/** What an issuer needs to exist and to keep a few offers open. */
const ISSUER_XLM = "30";
export type Assets = { token: Asset; usdc: Asset };

export const copies = (code: string, issuer: string): Assets => ({
  token: new Asset(code, issuer),
  usdc: new Asset("USDC", issuer),
});

/** Signed by the holder, who agrees to hold the two copies. Nothing leaves the wallet. */
export const trustOps = ({ token, usdc }: Assets): xdr.Operation[] => [
  Operation.changeTrust({ asset: token }),
  Operation.changeTrust({ asset: usdc }),
];

/** The same, and a throwaway holder also pays for the issuer to exist. */
export const openingOps = (issuer: string, assets: Assets): xdr.Operation[] => [
  Operation.createAccount({ destination: issuer, startingBalance: ISSUER_XLM }),
  ...trustOps(assets),
];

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

/**
 * Copies the market onto Testnet and hands the holding to `wallet`, or to a new throwaway one.
 * `made` hears of each finished part: the account Friendbot opened, the two tokens, then the buyers.
 */
export async function openReplay(
  exit: Exit,
  signal: AbortSignal,
  made: (hash?: string) => void = () => {},
  wallet?: Signer,
): Promise<Replay> {
  await Promise.all([ensureTestnet(), runtime.issuer(signal)]);
  if (wallet) await funded(wallet.source);
  const holder = wallet
      ? // A wallet that was switched meanwhile is not a network fault.
        { ...wallet, check: () => guard(() => wallet.check(), "changed") }
      : disposableSigner(Keypair.random()),
    issuer = disposableSigner(Keypair.random()),
    assets = copies(exit.asset, issuer.source),
    // A wallet outlives this page, and so must the record of what it sent.
    store = wallet ? runtime.store() : memory(),
    bank = memory(),
    fresh = wallet ? issuer : holder;
  /** What the holder last sent for each purpose, to know it again if the answer was lost. */
  const last = new Map<string, string>();
  async function hold(
    purpose: string,
    ops: xdr.Operation[],
    signal: AbortSignal,
    stage: Stage = () => {},
  ) {
    const work = async () => {
      const lost = pending(store);
      if (lost) {
        // Never sent twice: the ledger is asked first.
        const mine = lost.hash === last.get(purpose),
          receipt = await check(store, lost.hash, signal).catch((e) => {
            if (mine || !(e instanceof SettlementError) || !["failed", "expired"].includes(e.code))
              throw e;
          });
        if (mine) {
          requireState(receipt);
          return receipt;
        }
        requireState(!pending(store));
      }
      return send(holder, store, ops, signal, (at, hash) => {
        if (hash) last.set(purpose, hash);
        stage(at, hash);
      });
    };
    // Another tab may be signing with the same wallet.
    return wallet ? runtime.exclusive(work) : work();
  }
  await readJson(FRIEND_BOT + "/?addr=" + fresh.source, signal);
  await found(fresh.source, signal);
  made();
  const opening = wallet ? trustOps(assets) : openingOps(issuer.source, assets);
  made((await hold("open", opening, signal)).hash);
  made((await send(issuer, bank, marketOps(holder.source, assets, exit), signal)).hash);
  return {
    sign: (signal, stage) => hold("sign", exitOps(holder.source, assets, exit), signal, stage),
    async sellAll(floor, signal) {
      let hash = last.get("all") ?? "";
      try {
        const sold = await hold(
          "all",
          exitOps(holder.source, assets, { sell: { amount: exit.held, floor, quoted: floor } }),
          signal,
          (_, sent) => {
            hash = sent ?? hash;
          },
        );
        return { hash: sold.hash, refused: false };
      } catch (e) {
        if (!hash || !(e instanceof SettlementError) || e.code !== "failed") throw e;
        requireState(await belowFloor(hash));
        return { hash, refused: true };
      }
    },
  };
}

/** Friendbot is not asked to fill a wallet that belongs to someone. */
async function funded(source: string) {
  try {
    await testnet.getAccount(source);
  } catch (e) {
    throw new SettlementError(
      e instanceof Error && e.message.startsWith("Account not found") ? "funds" : "network",
    );
  }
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
