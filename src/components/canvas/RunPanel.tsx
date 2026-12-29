import { useEffect, useState } from "react";
import { useLanguage } from "@/lib/language";
import { localizedError } from "@/lib/localized-error";
import type { DeskTerms, Node } from "@/lib/sim/desk";
import { holdings, worth, type Change, type Receipt } from "@/lib/sim/execute";
import { usd } from "../sim/format";
import { ControlIcon } from "../strategy/ControlIcon";
import { px } from "../trade/parts";
import { Progress, show } from "./parts";
import { signatures, type RunPreview, type Short } from "@/lib/settlement/strategy";
import { explorerLink } from "@/lib/settlement/testnet";
import { faultMessage } from "../strategy/Checkout";
import { brief, useAccount } from "../wallet/Account";
import type { RunModel, Signing } from "./useRun";

const by = (c: Pick<Change, "coin" | "amount">) =>
  (c.amount < 0 ? "\u2212" : "+") + show(Math.abs(c.amount)) + " " + c.coin;

const walletOf = (changes: Change[]) => changes.filter((c) => c.place === "wallet");

function Delta({ change }: { change: Change }) {
  return <span data-sign={Math.sign(change.amount)}>{by(change)}</span>;
}

/** One line for a card: what the step took from the wallet, or what it brought. */
export function Moved({ changes }: { changes: Change[] }) {
  const list = walletOf(changes),
    first = list.find((c) => c.amount < 0) ?? list[0];
  return first ? <Delta change={first} /> : null;
}

/** Brings the bar to the top, where what a run is doing stays in sight. */
export const toRun = (id: string) =>
  document.getElementById("run-" + id)?.scrollIntoView({
    block: "start",
    behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth",
  });

type Props = {
  run: RunModel;
  receipts: Receipt[];
  active: string[];
  nodes: Node[];
  name: (node: Node) => string;
};

export function RunBar({
  id,
  run,
  receipts,
  active,
  nodes,
  name,
  blocked,
  sample,
  positions,
  restore,
  lower,
}: Props & {
  id: string;
  /** Sets the capital and goes on. */
  lower: (amount: number) => void;
  positions: () => void;
  /** Brings back the version that is half run. */
  restore: (sign: string) => void;
  blocked?: string;
  /** A sample is playing. It never touches a wallet. */
  sample?: boolean;
}) {
  const { t, locale } = useLanguage(),
    total = nodes.length - 1,
    done = receipts.length,
    ended = done === total,
    node = nodes.find((n) => n.id === active[0]),
    signing = sample ? undefined : run.signing;
  const busy = sample ? active.length > 0 : run.busy,
    waiting = !!signing && !busy,
    real = !sample && run.real;
  // One button. A strategy Testnet can hold is signed there, and any other runs in the demo wallet.
  const { trial, tryOut } = useAccount(),
    signs = !sample && run.signable && (real || !done),
    count = signatures(nodes),
    place = real
      ? (trial ? t("Ví thử", "Test wallet") : brief(real)) + " · Testnet"
      : signs
        ? t("Ví thử trên Testnet", "Test wallet on Testnet")
        : t("Ví demo", "Demo wallet"),
    only = !sample && !real && run.missing.length > 0 && !!(run.wallet || tryOut);
  const failed = run.problem && nodes.find((n) => n.id === run.problem?.id);
  return (
    <section
      className="run"
      id={"run-" + id}
      aria-label={t("Chạy chiến lược", "Run the strategy")}
      data-busy={busy}
    >
      <div className="run-bar">
        <p role="status">
          {busy && node ? (
            <>
              <b>
                {t("Bước ", "Step ")}
                {done + 1}/{total}
              </b>
              <span>{name(node)}</span>
            </>
          ) : ended ? (
            <>
              <b>
                <ControlIcon name="check" size={16} />
                {t("Hoàn tất ", "Complete ")}
                {total}/{total}
              </b>
              <span>{place}</span>
            </>
          ) : done ? (
            <>
              <b>
                {t("Đã chạy ", "Done ")}
                {done}/{total}
              </b>
              <span>
                {t("Tiếp theo: ", "Next: ")}
                {name(nodes[done + 1])}
              </span>
            </>
          ) : (
            <>
              <b>
                {total} {t("bước", total === 1 ? "step" : "steps")}
                {signs && ", " + count + t(" chữ ký", count === 1 ? " signature" : " signatures")}
              </b>
              <span>
                {place}
                {only
                  ? " · " +
                    run.missing.slice(0, 3).join(", ") +
                    t(" chưa có trên Testnet", " not on Testnet")
                  : t(", vốn ", ", ") + show(nodes[0].amount) + " " + nodes[0].coin}
              </span>
            </>
          )}
        </p>
        <div>
          {busy ? (
            (!signing?.stage || signing.stage === "signing") && (
              <button type="button" data-lead={!signs} onClick={run.stop}>
                {signs ? (
                  t("Hủy", "Cancel")
                ) : (
                  <>
                    <ControlIcon name="pause" size={15} />
                    {t("Tạm dừng", "Pause")}
                  </>
                )}
              </button>
            )
          ) : waiting ? null : ended ? (
            <>
              {real && (
                <button type="button" onClick={positions}>
                  {t("Vị thế", "Positions")}
                </button>
              )}
              <button type="button" onClick={run.reset}>
                <ControlIcon name="refresh" size={15} />
                {t("Chạy lại", "Run again")}
              </button>
            </>
          ) : (
            <>
              {done > 0 && (
                <button type="button" onClick={run.reset}>
                  {t("Làm lại", "Reset")}
                </button>
              )}
              <button
                type="button"
                data-lead="true"
                disabled={!!blocked}
                title={blocked}
                onClick={() => {
                  void run.start("batch");
                  // On a phone the chat covers the lower half.
                  if (matchMedia("(max-width: 819px)").matches) toRun(id);
                }}
              >
                {done
                  ? t("Tiếp tục", "Continue")
                  : signs
                    ? t("Ký thật trên Testnet", "Sign for real on Testnet")
                    : t("Chạy trong ví demo", "Run in the demo wallet")}
              </button>
            </>
          )}
        </div>
        <i style={{ width: (done / total) * 100 + "%" }} aria-hidden="true" />
      </div>
      {!sample && run.earlier && !signing && (
        <p className="run-past">
          <span>
            {t("Bản trước đã chạy ", "An earlier version ran ")}
            {run.earlier.receipts.length}/{run.earlier.nodes.length - 1}
          </span>
          <button type="button" className="link" onClick={() => restore(run.earlier!.sign)}>
            {t("Quay lại bản đó", "Go back to it")}
          </button>
        </p>
      )}
      {run.opening && !sample ? (
        <div className="run-open">
          <Progress
            steps={[
              t("Mở ví thử, nhận 10,000 XLM thử", "Open a test wallet with 10,000 test XLM"),
              t("Đọc giá Testnet", "Read Testnet prices"),
              ...(run.opening.buys
                ? [t("Đổi XLM thử sang USDC cho đủ vốn", "Swap test XLM to USDC for the capital")]
                : []),
              t("Chuẩn bị chữ ký đầu tiên", "Prepare the first signature"),
            ].slice(run.opening.joined ? 1 : 0)}
            done={Array.from({ length: run.opening.done }, (_, i) =>
              i === (run.opening!.joined ? 1 : 2) &&
              run.opening!.buys &&
              run.opening!.swap?.hash ? (
                <TxLink key={i} hash={run.opening!.swap.hash} />
              ) : null,
            )}
          />
        </div>
      ) : (
        signing && (
          <RunSign
            run={run}
            lower={lower}
            signing={signing}
            nodes={nodes}
            name={name}
            turn={
              signing.mode === "batch" && !ended
                ? count - signatures(nodes, done) + 1 + "/" + count
                : undefined
            }
          />
        )
      )}
      {run.problem && failed && (
        <p className="run-alert" role="alert">
          <ControlIcon name="info" size={16} />
          {t("Dừng ở ", "Stopped at ")}
          {name(failed)}. {localizedError(run.problem.message, locale)}
        </p>
      )}
    </section>
  );
}

const TxLink = ({ hash }: { hash: string }) => (
  <a href={explorerLink(hash)} target="_blank" rel="noreferrer">
    {hash.slice(0, 6)}…
  </a>
);

/** Why the capital is not there, and how much would be. */
const lack = ({ coin, most, market }: Short, t: (vi: string, en: string) => string) =>
  market
    ? most
      ? t(
          "Testnet đang bán ít USDC. Vốn lớn nhất ký được lúc này là ",
          "Testnet has little USDC for sale. The most you can start with right now is ",
        ) +
        show(most) +
        " USDC."
      : t(
          "Testnet đang hết USDC để bán. Hãy thử lại sau, hoặc bắt đầu bằng XLM.",
          "Testnet has no USDC for sale right now. Try again later, or start with XLM.",
        )
    : most
      ? t("Ví này chỉ đủ cho vốn ", "This wallet only covers ") + show(most) + " " + coin + "."
      : t(
          "Ví này không đủ " + coin + " Testnet.",
          "This wallet has too little Testnet " + coin + ".",
        );

/** The exact transaction the wallet is about to be asked for, and what became of it. */
function RunSign({
  run,
  signing,
  nodes,
  name,
  turn,
  lower,
}: Pick<Props, "run" | "nodes" | "name"> & {
  lower: (amount: number) => void;
  signing: Signing;
  /** Which of how many signatures this is. */
  turn?: string;
}) {
  const { t } = useLanguage(),
    { trial } = useAccount(),
    { review, stage, fault, hash, earlier, short, swap } = signing,
    [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!review) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [review]);
  const left = review ? Math.max(0, Math.ceil((review.expiresAt - now) / 1000)) : 0;
  if (stage || (!review && !fault && !hash))
    return (
      <p className="run-sign" role="status">
        {stage === "signing"
          ? trial
            ? t("Đang ký", "Signing")
            : t("Mở ví để ký", "Open your wallet to sign")
          : stage === "submitting"
            ? t("Đang gửi lên Testnet", "Sending to Testnet")
            : stage
              ? t("Đang xác nhận", "Confirming")
              : turn
                ? t("Đang chuẩn bị chữ ký ", "Preparing signature ") + turn + "…"
                : t("Đang chuẩn bị giao dịch…", "Preparing the transaction…")}
      </p>
    );
  const again = (
      <button type="button" data-lead="true" onClick={() => void run.start(signing.mode)}>
        {signing.shut ? t("Thử lại", "Try again") : t("Lấy số mới", "Refresh")}
      </button>
    ),
    drop = (
      <button type="button" onClick={run.stop}>
        {t("Hủy", "Cancel")}
      </button>
    );
  if (hash)
    return (
      <div className="run-sign" role="alert">
        <p>
          {earlier
            ? t(
                "Một giao dịch trước chưa rõ kết quả. Đừng ký lại.",
                "An earlier transaction has no known result. Do not sign again.",
              )
            : t(
                "Đã gửi nhưng chưa rõ kết quả. Đừng ký lại.",
                "Sent, but the result is unknown. Do not sign again.",
              )}
        </p>
        <div>
          {drop}
          <button type="button" data-lead="true" onClick={() => void run.check()}>
            {t("Kiểm tra trạng thái", "Check status")}
          </button>
        </div>
      </div>
    );
  if (short)
    return (
      <div className="run-sign" role="alert">
        <p>{lack(short, t)}</p>
        <div>
          {drop}
          {short.most > 0 ? (
            <button type="button" data-lead="true" onClick={() => lower(short.most)}>
              {t("Giảm vốn còn ", "Lower the capital to ") + show(short.most) + " " + short.coin}
            </button>
          ) : (
            again
          )}
        </div>
      </div>
    );
  if (fault)
    return (
      <div className="run-sign" role="alert">
        <p>
          {signing.shut
            ? t(
                "Chưa mở được ví thử. Testnet đang bận hoặc mất mạng.",
                "Could not open a test wallet. Testnet is busy or out of reach.",
              )
            : fault === "unavailable"
              ? t(
                  "Testnet không nhận bước này. Blend có thể thiếu thanh khoản, hoặc LTV quá cao.",
                  "Testnet refused this step. Blend may lack liquidity, or the LTV is too high.",
                )
              : fault === "trustline"
                ? t("Ví chưa mở nhận USDC.", "This wallet does not accept USDC yet.")
                : faultMessage(fault, t)}
        </p>
        <div>
          {drop}
          {again}
        </div>
      </div>
    );
  return (
    review && (
      <div className="run-sign">
        <ul>
          {review.setup ? (
            <li>
              <b>{t("Mở nhận USDC trong ví", "Let the wallet hold USDC")}</b>
            </li>
          ) : (
            review.planned.map((r) => {
              const n = nodes.find((n) => n.id === r.id)!;
              return (
                <li key={r.id}>
                  <b>{name(n)}</b>
                  <span>
                    {r.changes.length
                      ? walletOf(r.changes).map((c) => (
                          <span key={c.coin}>
                            {r.fill &&
                              c.amount > 0 &&
                              n.kind !== "pool" &&
                              t("ít nhất ", "at least ")}
                            <Delta change={c} />
                          </span>
                        ))
                      : show(r.out) + " " + n.coin}
                  </span>
                </li>
              );
            })
          )}
        </ul>
        <small>
          {turn && !review.setup && (
            <>
              <b>{t("Chữ ký ", "Signature ") + turn}</b> ·{" "}
            </>
          )}
          {t("Giá Testnet, khác giá thị trường", "Testnet prices, not the market")} ·{" "}
          {t("phí tối đa ", "fee up to ")}
          {Number(review.feeXlm)} XLM ·{" "}
          {left
            ? Math.floor(left / 60) + ":" + String(left % 60).padStart(2, "0")
            : t("hết hạn", "expired")}
          {swap?.hash && (
            <>
              {" "}
              · {t("đã đổi XLM sang USDC ", "swapped XLM to USDC ")}
              <TxLink hash={swap.hash} />
            </>
          )}
        </small>
        <div>
          {drop}
          {left ? (
            <button type="button" data-lead="true" onClick={() => void run.approve()}>
              {trial ? t("Ký", "Sign") : t("Ký trong ví", "Sign in wallet")}
            </button>
          ) : (
            again
          )}
        </div>
      </div>
    )
  );
}

function why(
  { code, available, coin, short }: NonNullable<RunPreview["problem"]>,
  t: (vi: string, en: string) => string,
) {
  const left =
    available === undefined
      ? ""
      : " " + t("Có ", "Available: ") + show(Number(available)) + (coin ? " " + coin : "") + ".";
  switch (code) {
    case "funds":
      return short
        ? lack(short, t)
        : t("Ví không đủ số dư.", "The wallet balance is too low.") + left;
    case "liquidity":
      return (
        t("Blend Testnet không đủ thanh khoản cho vay.", "Blend Testnet cannot lend that much.") +
        left
      );
    case "ltv":
      return t("LTV quá cao so với hạn mức của Blend.", "The LTV is over Blend’s limit.");
    case "trustline":
      return t("Ví chưa nhận được USDC.", "The wallet cannot receive USDC.");
    case "route":
      return t("Không có đường đổi cho cỡ lệnh này.", "No route for this size.");
    case "network":
      return t("Không kết nối được với Stellar Testnet.", "Could not reach Stellar Testnet.");
  }
}

const places = ["wallet", "supply", "pool", "debt"] as const;

export function RunLog({
  run,
  receipts,
  nodes,
  name,
  terms,
  priced,
}: Omit<Props, "active"> & { terms: DeskTerms; priced: boolean }) {
  const { t } = useLanguage(),
    trial = run.trial,
    rows = trial ?? receipts,
    held = holdings(nodes, rows),
    drift = worth(held, terms) - worth(holdings(nodes, []), terms);
  const names = { wallet: t("Ví", "Wallet"), supply: "Blend", debt: t("Nợ", "Debt"), pool: "Pool" };
  const stop = run.preview?.problem,
    signatures = run.preview && run.preview.groups.length + (run.preview.setup ? 1 : 0);
  return (
    (rows.length > 0 || !!run.preview) && (
      <div className="run-log" data-trial={!!trial}>
        <header>
          <h3>
            {run.preview
              ? t("Chạy thử trên Testnet, chưa ký", "Testnet dry run, nothing signed")
              : trial
                ? t("Kết quả chạy thử, số dư chưa đổi", "Dry run, balances unchanged")
                : rows.some((r) => r.hash)
                  ? t("Biên nhận Testnet", "Testnet receipts")
                  : t("Biên nhận", "Receipts")}
          </h3>
          {trial && (
            <button
              type="button"
              onClick={run.closeTrial}
              aria-label={t("Đóng kết quả chạy thử", "Close the dry run")}
            >
              <ControlIcon name="close" size={15} />
            </button>
          )}
        </header>
        <ol>
          {rows.map((r, i) => {
            const n = nodes[i + 1],
              f = r.fill;
            return (
              <li key={r.id}>
                <b>{name(n)}</b>
                <p>
                  {r.changes.length ? (
                    walletOf(r.changes).map((c) => <Delta key={c.coin} change={c} />)
                  ) : (
                    <span data-sign="0">
                      {show(r.out)} {n.coin}
                    </span>
                  )}
                </p>
                <small>
                  {f ? (
                    <>
                      {n.kind === "dca" && t("Lần 1/", "Buy 1/") + n.times + " · "}
                      {px(f.from === "USDC" ? f.spent / f.received : f.received / f.spent)}{" "}
                      {f.from === "USDC" ? "USDC" : f.to}
                      {f.live ? (
                        <>
                          {typeof f.impact === "number" &&
                            " · " + t("trượt ", "impact ") + f.impact.toFixed(2) + "%"}
                          {f.via.length > 0 && " · " + t("qua ", "via ") + f.via.join(", ")}
                        </>
                      ) : (
                        " · " + t("giá mô hình", "model price")
                      )}
                    </>
                  ) : n.kind === "supply" || n.kind === "borrow" ? (
                    "Blend"
                  ) : n.kind === "pool" ? (
                    name(n)
                  ) : (
                    t("Giữ trong ví", "Stays in the wallet")
                  )}
                  {r.estimated && " · " + t("số nạp ước tính", "deposit estimated")}
                  {r.hash && (
                    <>
                      {" "}
                      ·{" "}
                      <a href={explorerLink(r.hash)} target="_blank" rel="noreferrer">
                        {r.hash.slice(0, 6)}…
                      </a>
                    </>
                  )}
                </small>
              </li>
            );
          })}
        </ol>
        {stop && (
          <p className="run-alert" role="alert">
            <ControlIcon name="info" size={16} />
            {t("Dừng ở ", "Stops at ")}
            {name(nodes.find((n) => n.id === stop.id) ?? nodes[0])}. {why(stop, t)}
          </p>
        )}
        <dl>
          {signatures !== undefined && signatures > 0 && (
            <div>
              <dt>{t("Chữ ký", "Signatures")}</dt>
              <dd>{signatures}</dd>
            </div>
          )}
          {places.map((place) => {
            const list = held.filter((h) => h.place === place);
            return (
              list.length > 0 && (
                <div key={place} data-debt={place === "debt"}>
                  <dt>{names[place]}</dt>
                  <dd>
                    {list.map((h) => (
                      <span key={h.coin}>
                        {place === "debt" && "\u2212"}
                        {show(h.amount)} {h.coin}
                      </span>
                    ))}
                  </dd>
                </div>
              )
            );
          })}
          {priced && !run.preview && !rows.some((r) => r.hash) && (
            <div>
              <dt>{t("Chi phí khớp lệnh", "Cost to enter")}</dt>
              <dd data-sign={Math.abs(drift) < 0.005 ? 0 : Math.sign(drift)}>
                {usd(drift, true)} USDC
              </dd>
            </div>
          )}
        </dl>
      </div>
    )
  );
}
