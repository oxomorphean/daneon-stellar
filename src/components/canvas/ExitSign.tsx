import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import type { Exit } from "@/lib/exit/mirror";
import {
  afterFailure,
  explorerLink,
  type SettlementFault,
  type SubmitStage,
  type TransactionReceipt,
} from "@/lib/settlement/testnet";
import { guard, requireState } from "@/lib/settlement/errors";
import type { Replay } from "@/lib/settlement/replay";
import { usd } from "../sim/format";
import { faultMessage } from "../strategy/Checkout";
import { ControlIcon } from "../strategy/ControlIcon";
import { px } from "../trade/parts";
import { brief, useAccount } from "../wallet/Account";
import { Progress, show } from "./parts";

type State = {
  at: "idle" | "opening" | "ready" | "signing" | "trying" | "done";
  /** The connected wallet that holds the copy. Without one it is a throwaway of this tab. */
  by?: string;
  /** Parts of the copy that are finished, each with its transaction if it had one. */
  made?: (string | undefined)[];
  stage?: SubmitStage;
  exit?: Exit;
  floor?: string;
  receipt?: TransactionReceipt;
  /** The one sale the ledger refused. */
  refused?: string;
  fault?: SettlementFault;
};

const Proof = ({ hash }: { hash: string }) => (
  <a href={explorerLink(hash)} target="_blank" rel="noreferrer">
    {hash.slice(0, 6)}…
  </a>
);

/** Runs the plan on Testnet with one signature, against a copy of the market the quotes came from. A connected wallet signs in its own popup, and a throwaway one signs here. `floor` is for selling it all at once. Without a plan there is nothing to start, but what has begun goes on. */
export function ExitSign({ plan, floor: lowest }: { plan?: Exit; floor?: string }) {
  const { t } = useLanguage(),
    { tryOut, account, signer, settlement, trial } = useAccount(),
    [state, setState] = useState<State>({ at: "idle" }),
    replay = useRef<Replay>(undefined),
    stop = useRef<AbortController>(undefined);
  useEffect(() => () => stop.current?.abort(), []);
  const own = trial || settlement?.rehearsal ? undefined : account,
    mine = signer === "wallet" ? own?.address : undefined;
  // The copy sits in a wallet that is no longer connected, so it cannot be signed any more.
  if (state.at === "ready" && state.by && state.by !== mine) setState({ at: "idle" });
  // Signing is switched off on this server.
  const { at, made = [], stage, receipt, refused, fault } = state;
  // Quotes refresh meanwhile. What is on Testnet is the market as it was when this began.
  const { exit, floor, by } = at === "idle" ? { exit: plan, floor: lowest, by: mine } : state;
  if (!tryOut || !exit) return null;
  const { asset, sell, wait } = exit,
    both = !!sell && !!wait,
    busy = at === "opening" || at === "signing" || at === "trying";
  async function task(
    during: State["at"],
    back: State["at"],
    work: (
      signal: AbortSignal,
      tell: (change: (old: State) => Partial<State>) => void,
    ) => Promise<Partial<State>>,
  ) {
    const own = (stop.current = new AbortController()),
      // Someone reads the popup before approving it.
      signal = AbortSignal.any([own.signal, AbortSignal.timeout(by ? 180_000 : 90_000)]),
      base: State = {
        ...state,
        exit,
        floor,
        by,
        made: undefined,
        stage: undefined,
        fault: undefined,
      };
    setState({ ...base, at: during });
    try {
      const next = await work(signal, (change) => {
        if (!own.signal.aborted) setState((old) => ({ ...old, ...change(old) }));
      });
      if (!own.signal.aborted) setState({ ...base, at: back, ...next });
    } catch (e) {
      if (!own.signal.aborted)
        setState({ ...base, at: back === "done" ? "ready" : back, fault: afterFailure(e).fault });
    }
  }
  const open = () =>
    task("opening", "idle", async (signal, tell) => {
      const [{ openReplay }, { currentSigner }] = await Promise.all([
          import("@/lib/settlement/replay"),
          import("@/lib/settlement/session"),
        ]),
        wallet = by ? await guard(currentSigner, "rejected") : undefined;
      requireState(wallet?.source === by, "changed");
      replay.current = await openReplay(
        exit,
        signal,
        (hash) => tell((old) => ({ made: [...(old.made ?? []), hash] })),
        wallet,
      );
      return { at: "ready" };
    });
  const sign = () =>
    task("signing", "done", async (signal, tell) => ({
      receipt: await replay.current!.sign(signal, (stage) => tell(() => ({ stage }))),
    }));
  const cancel = () => {
    stop.current?.abort();
    setState({ at: "idle" });
  };
  const all = () =>
    task("trying", "ready", async (signal) => {
      const tried = await replay.current!.sellAll(floor!, signal);
      return tried.refused ? { refused: tried.hash } : { fault: "changed" };
    });
  const amount = (n: string) => show(Number(n)) + " " + asset,
    done = at === "done" && receipt;
  return (
    <section
      className="exit-sign"
      aria-label={t("Ký trên Testnet", "Sign on Testnet")}
      aria-busy={busy}
    >
      {at === "opening" ? (
        <>
          <div>
            <p>
              <b>
                {t(
                  "Đang chép thị trường " + asset + " sang Testnet",
                  "Copying the " + asset + " market to Testnet",
                )}
              </b>
              <span>
                {by
                  ? t("Duyệt trong ví khi popup mở", "Approve it in your wallet when it opens")
                  : t("Thường 15–30 giây, rồi bạn ký", "Usually 15–30 seconds, then you sign")}
              </span>
            </p>
            <button type="button" className="act" data-quiet="true" onClick={cancel}>
              {t("Hủy", "Cancel")}
            </button>
          </div>
          <Progress
            steps={[
              ...(by
                ? [
                    t("Tạo nơi phát hành token thử", "Create the test issuer"),
                    t(
                      "Cho ví nhận " + asset + " và USDC thử",
                      "Let your wallet hold test " + asset + " and USDC",
                    ),
                  ]
                : [
                    t("Mở ví thử", "Open a test wallet"),
                    t("Phát hành " + asset + " và USDC thử", "Issue test " + asset + " and USDC"),
                  ]),
              t(
                "Đặt " + exit.levels.length + " lệnh mua theo giá Mainnet vừa đọc",
                "Place " +
                  exit.levels.length +
                  (exit.levels.length === 1 ? " buy offer" : " buy offers") +
                  " at the Mainnet prices just read",
              ),
            ]}
            done={made.map((hash) => hash && <Proof key={hash} hash={hash} />)}
          />
        </>
      ) : at === "idle" ? (
        <div>
          <p>
            <b>
              {both
                ? t("Một chữ ký cho cả hai lệnh", "One signature for both orders")
                : sell
                  ? t("Bán ", "Sell ") +
                    amount(sell.amount) +
                    t(", đúng ngưỡng lỗ", ", inside the loss limit")
                  : t("Chờ bán ", "Offer ") +
                    amount(wait!.amount) +
                    t(" ở giá ", " at ") +
                    px(Number(wait!.price))}
            </b>
            <span>
              {by
                ? t(
                    "Ví " + brief(by) + " mở hai popup: nhận token thử, rồi ký lệnh",
                    "Wallet " + brief(by) + " opens twice: to accept test tokens, then to sign",
                  )
                : own && own.network !== "testnet"
                  ? t(
                      "Ví của bạn không ở Testnet, nên dùng ví thử tạm",
                      "Your wallet is not on Testnet, so a throwaway one is used",
                    )
                  : t(
                      "Chạy trên bản sao Testnet của thị trường vừa đọc",
                      "Runs on a Testnet copy of the market just read",
                    )}
            </span>
          </p>
          <button type="button" className="act" onClick={() => void open()}>
            {t("Ký thật trên Testnet", "Sign for real on Testnet")}
          </button>
        </div>
      ) : (
        <>
          <ul>
            {sell && (
              <li data-done={!!done}>
                {done && <ControlIcon name="check" size={16} />}
                <b>{t("Bán ", "Sell ") + amount(sell.amount)}</b>
                <span data-testid="exit-received">
                  {done
                    ? t("nhận ", "received ") + usd(Number(receipt.received)) + " USDC"
                    : t("nhận ít nhất ", "for at least ") + usd(Number(sell.floor)) + " USDC"}
                </span>
              </li>
            )}
            {wait && (
              <li data-done={!!done}>
                {done && <ControlIcon name="check" size={16} />}
                <b>
                  {(done && receipt.offer === "filled"
                    ? t("Đã bán ", "Sold ")
                    : t("Chờ bán ", "Offer ")) + amount(wait.amount)}
                </b>
                <span data-testid="exit-offer">
                  {t("giá ", "at ") +
                    px(Number(wait.price)) +
                    (done && receipt.offer !== "filled"
                      ? t(", đang chờ người mua", ", waiting for a buyer")
                      : "")}
                </span>
              </li>
            )}
            {refused && (
              <li data-refused="true">
                <ControlIcon name="close" size={16} />
                <b>{t("Bán hết một lần", "Sell it all at once")}</b>
                <span>
                  {t(
                    "sổ cái từ chối, dưới ngưỡng lỗ ",
                    "refused by the ledger, below the loss limit ",
                  )}
                  <Proof hash={refused} />
                </span>
              </li>
            )}
          </ul>
          <div>
            {done ? (
              <p>
                <b>
                  {t("Xong, một giao dịch ", "Done, one transaction ")}
                  <Proof hash={receipt.hash} />
                </b>
                <span>
                  {sell &&
                    t("Mainnet báo ", "Mainnet quoted ") + usd(Number(sell.quoted)) + " USDC. "}
                  {t(
                    "Token thử, không phải " + asset + " thật.",
                    "Test tokens, not real " + asset + ".",
                  )}
                </span>
              </p>
            ) : (
              <>
                <p>
                  <span role="status">
                    {at === "signing"
                      ? stage === "confirming"
                        ? t("Đã gửi, chờ sổ cái ghi nhận…", "Sent, waiting for the ledger…")
                        : stage === "submitting"
                          ? t("Đang gửi lên Testnet…", "Sending to Testnet…")
                          : by
                            ? t("Duyệt trong ví…", "Approve it in your wallet…")
                            : t("Đang ký…", "Signing…")
                      : at === "trying"
                        ? by
                          ? t(
                              "Duyệt trong ví để thử bán hết…",
                              "Approve the full sale in your wallet…",
                            )
                          : t("Đang thử bán hết…", "Trying to sell it all…")
                        : by
                          ? t(
                              "Token thử. Giá xấu hơn mức này thì sổ cái từ chối.",
                              "Test tokens. At a worse price the ledger refuses.",
                            )
                          : t(
                              "Ví thử, token thử. Giá xấu hơn mức này thì sổ cái từ chối.",
                              "Test wallet, test tokens. At a worse price the ledger refuses.",
                            )}
                  </span>
                </p>
                {floor && !refused && (
                  <button
                    type="button"
                    className="act"
                    data-quiet="true"
                    disabled={busy}
                    onClick={() => void all()}
                  >
                    {t("Thử bán hết một lần", "Try selling it all")}
                  </button>
                )}
                <button type="button" className="act" disabled={busy} onClick={() => void sign()}>
                  {by ? t("Ký trong ví", "Sign in wallet") : t("Ký", "Sign")}
                </button>
              </>
            )}
          </div>
        </>
      )}
      {fault && (
        <p className="exit-fault" role="alert">
          {faultMessage(fault, t)}
        </p>
      )}
    </section>
  );
}
