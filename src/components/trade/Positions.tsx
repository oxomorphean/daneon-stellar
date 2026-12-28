import { useEffect, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import { decimal, units } from "@/lib/payments/amount";
import {
  testnetPositions,
  type ExitAction,
  type ExitReview,
  type Position,
} from "@/lib/settlement/positions";
import { testnetRuns } from "@/lib/settlement/strategy";
import { afterFailure, explorerLink, type SettlementFault } from "@/lib/settlement/testnet";
import { show } from "../canvas/parts";
import { factor, price, usd } from "../sim/format";
import { faultMessage } from "../strategy/Checkout";
import { useAccount } from "../wallet/Account";
import { useSend } from "../wallet/useSend";
import { Mark, Pills, Waiting } from "./parts";

type Open = {
  key: string;
  row: Position;
  share: number;
  review?: ExitReview;
  fault?: SettlementFault;
};

const keyOf = (row: Position) => row.kind + (row.kind === "pool" ? "" : row.coin);

function actionFor(row: Position, share: number): ExitAction {
  if (row.kind === "pool") return { kind: "leave", share };
  return {
    kind: row.kind === "debt" ? "repay" : "withdraw",
    coin: row.coin,
    amount: share === 100 ? "all" : decimal((units(row.amount) * BigInt(share)) / 100n),
  };
}

/** The network was read again while this was open, and the amount is no longer the one reviewed. */
function moved(old: Position, now: Position) {
  const size = (row: Position) => Number(row.kind === "pool" ? row.shares : row.amount);
  return Math.abs(size(now) / size(old) - 1) > 0.002;
}

/** What the Testnet wallet owes and has lent, read from the network, with a way out of each. */
export function Positions() {
  const { t } = useLanguage(),
    { account, positions, positionsFailed, positionsBusy, reload, trial } = useAccount(),
    [open, setOpen] = useState<Open>(),
    [last, setLast] = useState<{ hash: string; changes?: ExitReview["changes"] }>(),
    [lost, setLost] = useState<string>();
  const { state, busy, run, clear } = useSend(reload),
    asking = useRef<AbortController>(undefined),
    [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    let live = true;
    void testnetRuns.pending().then(
      (hash) => {
        if (live) setLost(hash);
      },
      () => {},
    );
    return () => {
      live = false;
      asking.current?.abort();
    };
  }, []);
  const review = open?.review;
  useEffect(() => {
    if (!review) return;
    const tick = () => setNow(Date.now()),
      first = setTimeout(tick),
      timer = setInterval(tick, 500);
    return () => {
      clearTimeout(first);
      clearInterval(timer);
    };
  }, [review]);
  const left = review ? Math.max(0, Math.ceil((review.expiresAt - now) / 1000)) : 0,
    unknown = state?.hash && !state.stage ? state.hash : lost;
  async function pick(row: Position, share: number) {
    asking.current?.abort();
    const stop = (asking.current = new AbortController()),
      base = { key: keyOf(row), row, share };
    clear();
    setLast(undefined);
    setOpen(base);
    try {
      const next = await testnetPositions.prepare(actionFor(row, share), stop.signal);
      if (!stop.signal.aborted)
        setOpen(
          next.address === account?.address
            ? { ...base, review: next }
            : { ...base, fault: "changed" },
        );
    } catch (e) {
      if (!stop.signal.aborted) setOpen({ ...base, fault: afterFailure(e).fault ?? "network" });
    }
  }
  /** What the journal says, after anything that may have left or settled a transaction. */
  const recheck = () => testnetRuns.pending().then(setLost, () => {});
  const close = () => {
    asking.current?.abort();
    setOpen(undefined);
    clear();
  };
  async function sign() {
    if (!review || !open) return;
    if (
      await run(open.key, async (signal, track) => {
        const done = await testnetPositions.submit(review, signal, track);
        setLast(done);
        return done;
      })
    )
      setOpen(undefined);
    await recheck();
  }
  async function check() {
    if (
      unknown &&
      (await run(
        open?.key ?? "lost",
        async (signal) => {
          const done = await testnetRuns.check(unknown, signal);
          if (done) setLast({ hash: unknown });
          return done;
        },
        unknown,
      ))
    )
      setOpen(undefined);
    await recheck();
  }
  const names = {
    supply: "Blend",
    collateral: t("Blend, thế chấp", "Blend, collateral"),
    debt: t("Nợ Blend", "Blend debt"),
    pool: "Pool XLM / USDC",
  };
  const verb = (row: Position) =>
    row.kind === "debt" ? t("Trả nợ", "Repay") : t("Rút", "Withdraw");
  const worth = (row: Position) => {
    if (!positions) return 0;
    const m = positions.market;
    return row.kind === "pool"
      ? Number(row.XLM) * m + Number(row.USDC)
      : Number(row.amount) * (row.coin === "XLM" ? m : 1) * (row.kind === "debt" ? -1 : 1);
  };
  const fault = open?.fault ?? (state?.fault && !state.hash ? state.fault : undefined);
  return (
    <section
      className="panel"
      data-wide="true"
      aria-label={t("Vị thế Testnet", "Testnet positions")}
    >
      <div className="toolbar">
        <h2>{t("Vị thế", "Positions")}</h2>
        <span className="tag">Testnet</span>
      </div>
      {unknown && (
        <div className="run-sign" role="alert">
          <p>
            {t(
              "Một giao dịch chưa rõ kết quả. Đừng ký lại.",
              "A transaction has no known result. Do not sign again.",
            )}
          </p>
          <div>
            <button type="button" data-lead="true" disabled={busy} onClick={() => void check()}>
              {busy ? t("Đang kiểm tra…", "Checking…") : t("Kiểm tra trạng thái", "Check status")}
            </button>
          </div>
        </div>
      )}
      {last && (
        <p className="run-past" role="status">
          <span>
            {t("Đã xong", "Done")}
            {last.changes
              ?.filter((c) => c.place === "wallet")
              .map(
                (c) =>
                  " " + (c.amount < 0 ? "\u2212" : "+") + show(Math.abs(c.amount)) + " " + c.coin,
              )
              .join("")}
          </span>
          <a href={explorerLink(last.hash)} target="_blank" rel="noreferrer">
            {last.hash.slice(0, 6)}…
          </a>
        </p>
      )}
      {!positions ? (
        positionsFailed ? (
          <p className="review-alert" role="alert">
            {t("Chưa đọc được vị thế.", "Positions could not be read.")}{" "}
            <button type="button" className="link" onClick={reload}>
              {t("Thử lại", "Try again")}
            </button>
          </p>
        ) : (
          <Waiting retry={reload} rows={2} />
        )
      ) : !positions.rows.length ? (
        <p className="waiting">{t("Chưa có vị thế.", "No open positions.")}</p>
      ) : (
        <>
          <dl className="stats">
            <div data-lead="true">
              <dt>{t("Giá trị ròng", "Net value")}</dt>
              <dd>
                {usd(positions.rows.reduce((sum, row) => sum + worth(row), 0))} <small>USDC</small>
              </dd>
            </div>
            {positions.health !== null && (
              <div>
                <dt>Health factor</dt>
                <dd data-testid="positions-health" data-bad={positions.health < 1.15}>
                  {factor(positions.health)}
                </dd>
              </div>
            )}
            <div>
              <dt>{t("Giá XLM", "XLM price")}</dt>
              <dd>
                {price(positions.market)} <small>Blend {price(positions.oracle)}</small>
              </dd>
            </div>
          </dl>
          <ul className="exits">
            {positions.rows.map((row) => {
              const key = keyOf(row),
                mine = open?.key === key,
                stale = mine && !busy && moved(open.row, row),
                who = verb(row) + " " + (row.kind === "pool" ? "pool" : row.coin);
              return (
                <li key={key} data-open={mine}>
                  <Mark token={row.kind === "pool" ? "XLM" : row.coin} />
                  <p>
                    <b>
                      {row.kind === "pool"
                        ? show(Number(row.XLM)) + " XLM + " + show(Number(row.USDC)) + " USDC"
                        : show(Number(row.amount)) + " " + row.coin}
                    </b>
                    <span>{names[row.kind]}</span>
                  </p>
                  <span data-sign={row.kind === "debt" ? -1 : 0}>{usd(worth(row))} USDC</span>
                  {!mine && (
                    <button
                      type="button"
                      disabled={busy || positionsBusy || !!unknown}
                      aria-label={who}
                      onClick={() => void pick(row, 100)}
                    >
                      {verb(row)}
                    </button>
                  )}
                  {mine && (
                    <div className="run-sign">
                      <Pills
                        label={who}
                        value={open.share}
                        options={[
                          [25, "25%"],
                          [50, "50%"],
                          [100, t("Tất cả", "All")],
                        ]}
                        pick={(share) => {
                          if (!busy) void pick(row, share);
                        }}
                      />
                      {state?.stage ? (
                        <p role="status">
                          {state.stage === "signing"
                            ? trial
                              ? t("Đang ký", "Signing")
                              : t("Mở ví để ký", "Open your wallet to sign")
                            : t("Đang xác nhận", "Confirming")}
                        </p>
                      ) : fault ? (
                        <p role="alert">
                          {fault === "changed" &&
                          row.kind === "collateral" &&
                          positions.health !== null
                            ? t(
                                "Rút mức này sẽ đưa khoản vay sát thanh lý. Trả nợ trước.",
                                "That would bring the loan close to liquidation. Repay first.",
                              )
                            : fault === "funds"
                              ? t("Ví không đủ ", "Not enough ") +
                                (row.kind === "pool" ? "XLM" : row.coin) +
                                t(" để làm bước này.", " for this.")
                              : faultMessage(fault, t)}
                        </p>
                      ) : review ? (
                        <>
                          <ul>
                            {review.changes.map((c) => (
                              <li key={c.place + c.coin}>
                                <b>
                                  {
                                    {
                                      wallet: t("Ví", "Wallet"),
                                      supply: "Blend",
                                      debt: t("Nợ", "Debt"),
                                      pool: "Pool",
                                    }[c.place]
                                  }
                                </b>
                                <span
                                  data-sign={Math.sign(c.amount) * (c.place === "debt" ? -1 : 1)}
                                >
                                  {(c.amount < 0 ? "\u2212" : "+") + show(Math.abs(c.amount))}{" "}
                                  {c.coin}
                                </span>
                              </li>
                            ))}
                          </ul>
                          <small>
                            {review.health !== null &&
                              "Health factor " + factor(review.health) + " · "}
                            {t("phí tối đa ", "fee up to ")}
                            {Number(review.feeXlm)} XLM ·{" "}
                            {left
                              ? Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
                              : t("hết hạn", "expired")}
                            {stale && " · " + t("vị thế vừa đổi", "the position just changed")}
                          </small>
                        </>
                      ) : (
                        <p role="status">
                          {t("Đang chuẩn bị giao dịch…", "Preparing the transaction…")}
                        </p>
                      )}
                      <div>
                        {(!state?.stage || state.stage === "signing") && (
                          <button type="button" onClick={close}>
                            {t("Hủy", "Cancel")}
                          </button>
                        )}
                        {!state?.stage &&
                          !unknown &&
                          (review && left && !fault && !stale ? (
                            <button type="button" data-lead="true" onClick={() => void sign()}>
                              {trial ? t("Ký", "Sign") : t("Ký trong ví", "Sign in wallet")}
                            </button>
                          ) : (
                            (fault || review) && (
                              <button
                                type="button"
                                data-lead="true"
                                onClick={() => void pick(row, open.share)}
                              >
                                {t("Lấy số mới", "Refresh")}
                              </button>
                            )
                          ))}
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
}
