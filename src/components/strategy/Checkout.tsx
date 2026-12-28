import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  balance,
  deriveStrategyRunStatus,
  type DemoAccount,
  type DemoInput,
} from "@/lib/demo/ledger";
import { formatted, units } from "@/lib/payments/amount";
import {
  projectBalances,
  signingGroups,
  type BalanceChange,
  type SigningGroup,
} from "@/lib/settlement/groups";
import {
  addressShape,
  explorerLink,
  type GroupState,
  type SettlementFault,
  type TestnetSettlement,
} from "@/lib/settlement/testnet";
import { money, type FlowNode } from "@/lib/strategy/compiler";
import type { Translate } from "@/lib/language";
import { ControlIcon } from "./ControlIcon";
import { useStrategyLanguage } from "./copy";
import { demoMessage } from "./demoCopy";
import { StepIcon } from "./StepIcon";
import type { DemoWallet } from "./useDemoWallet";
import { useTestnet } from "./useTestnet";

type Phase = "review" | "sign" | "receipt";
type RowState = "waiting" | "active" | "done" | "failed";

export function faultMessage(code: SettlementFault, t: Translate) {
  switch (code) {
    case "rejected":
      return t(
        "Bạn đã từ chối ký. Chưa có khoản tiền nào được gửi.",
        "You declined the signature. Nothing was sent.",
      );
    case "expired":
      return t(
        "Giao dịch đã hết hạn và không được ghi. Hãy kiểm tra lại.",
        "The transaction expired and was not recorded. Review it again.",
      );
    case "changed":
      return t(
        "Số dư hoặc giá đã đổi. Hãy kiểm tra lại trước khi ký.",
        "Balances or prices changed. Review again before signing.",
      );
    case "funds":
      return t("Ví Testnet không đủ số dư.", "The Testnet wallet balance is too low.");
    case "trustline":
      return t(
        "Người nhận chưa thể nhận tài sản này.",
        "A recipient cannot receive this asset yet.",
      );
    case "network":
      return t("Không kết nối được với Stellar Testnet.", "Could not reach Stellar Testnet.");
    case "failed":
      return t(
        "Stellar đã từ chối giao dịch. Các lệnh trong nhóm này không được thực hiện.",
        "Stellar rejected the transaction. No step in this group was applied.",
      );
    case "unavailable":
      return t("Testnet chưa hỗ trợ sơ đồ này.", "Testnet does not support this diagram yet.");
  }
}

function StepRow({
  node,
  state,
  minimum,
  address,
}: {
  node: FlowNode;
  state: RowState;
  minimum?: string;
  address?: string;
}) {
  const { t, title } = useStrategyLanguage();
  const kind = node.step!.kind;
  const received =
    (kind === "swap" || kind === "dca" || kind === "pool") && node.output !== undefined;
  const detail = minimum
    ? t("Nhận ít nhất ", "Receive at least ") + minimum
    : received
      ? t("Nhận ", "Receive ") + money(node.output, node.asset)
      : kind === "pay"
        ? address
          ? address.slice(0, 6) + "…" + address.slice(-6)
          : t("Người nhận", "Recipient")
        : kind === "lend"
          ? node.step!.rate
            ? node.step!.rate + "% APR"
            : t("Tiền gửi", "Deposit")
          : kind === "borrow"
            ? t("Cộng vào ví, ghi nhận nợ", "Added to wallet as debt")
            : "";
  return (
    <li className="pay-row" data-state={state}>
      <span className="pay-icon" aria-hidden="true">
        {state === "done" ? <ControlIcon name="check" size={18} /> : <StepIcon node={node} />}
      </span>
      <span className="pay-about">
        <b>{kind === "pay" ? t("Trả ", "Pay ") + node.title : title(node)}</b>
        <small>{detail}</small>
      </span>
      <span className="pay-amount">
        {node.input === undefined ? "—" : money(node.input, node.source)}
      </span>
      <span className="visually-hidden">
        {state === "done"
          ? t("Đã xong", "Done")
          : state === "active"
            ? t("Đang xử lý", "In progress")
            : state === "failed"
              ? t("Đã dừng", "Stopped")
              : ""}
      </span>
    </li>
  );
}

export function HashLine({ hash, practice }: { hash: string; practice?: boolean }) {
  const { t } = useStrategyLanguage();
  const [copied, setCopied] = useState(false);
  if (practice)
    return (
      <p className="pay-hash">
        <code>{hash}</code>
        <span>{t("Mã diễn tập", "Rehearsal reference")}</span>
      </p>
    );
  return (
    <p className="pay-hash">
      <code title={hash}>
        {hash.slice(0, 8)}…{hash.slice(-8)}
      </code>
      <button
        type="button"
        className="sg-icon"
        aria-label={t("Sao chép mã giao dịch", "Copy transaction hash")}
        onClick={() =>
          void navigator.clipboard?.writeText(hash).then(
            () => setCopied(true),
            () => {},
          )
        }
      >
        <ControlIcon name={copied ? "check" : "copy"} size={16} />
      </button>
      <a href={explorerLink(hash)} target="_blank" rel="noreferrer">
        {t("Xem trên explorer", "View on explorer")}
        <ControlIcon name="external" size={15} />
      </a>
    </p>
  );
}

function Addresses({
  people,
  live,
  create,
}: {
  people: FlowNode[];
  live: ReturnType<typeof useTestnet>;
  create?: () => void;
}) {
  const { t } = useStrategyLanguage();
  return (
    <section className="pay-group pay-addresses">
      <header>
        <h3>{t("Địa chỉ người nhận", "Recipient addresses")}</h3>
        {create && (
          <button type="button" className="text-action" disabled={live.busy} onClick={create}>
            {t("Tạo ví nhận thử", "Create test wallets")}
          </button>
        )}
      </header>
      {people.map((n) => {
        const value = live.recipients[n.id] ?? "",
          wrong = !!value && !addressShape.test(value);
        return (
          <label key={n.id}>
            <span>{n.title}</span>
            <input
              type="text"
              value={value}
              placeholder="G…"
              maxLength={56}
              spellCheck="false"
              autoComplete="off"
              autoCapitalize="characters"
              disabled={live.busy}
              aria-invalid={wrong}
              onChange={(e) =>
                live.setRecipients({ ...live.recipients, [n.id]: e.target.value.trim() })
              }
            />
            {wrong && (
              <small className="sg-amber">
                {t(
                  "Cần địa chỉ công khai bắt đầu bằng G, đủ 56 ký tự.",
                  "Use a 56-character public address starting with G.",
                )}
              </small>
            )}
          </label>
        );
      })}
      <p className="pay-note">
        {t(
          "Chỉ dán địa chỉ công khai. Không bao giờ nhập khóa bí mật.",
          "Paste public addresses only. Never enter a secret key.",
        )}
      </p>
    </section>
  );
}

function Group({
  group,
  many,
  state,
  practice,
  children,
}: {
  group: SigningGroup;
  many: boolean;
  state?: GroupState;
  practice?: boolean;
  children: ReactNode;
}) {
  const { t } = useStrategyLanguage();
  const labels: Record<GroupState["status"], string> = {
    waiting: "",
    signing: t("Chờ ví ký…", "Waiting for wallet…"),
    submitting: t("Đang gửi…", "Submitting…"),
    confirming: t("Đang xác nhận…", "Confirming…"),
    done: t("Đã ghi vào sổ cái", "Recorded on the ledger"),
    failed: t("Không thực hiện", "Not applied"),
    unknown: t("Chưa rõ kết quả", "Result unknown"),
  };
  const hash = state?.hash;
  return (
    <section className="pay-group">
      <header>
        <h3>{many ? t("Chữ ký ", "Signature ") + group.id : t("Một chữ ký", "One signature")}</h3>
        <span role={state ? "status" : undefined}>
          {state && labels[state.status]
            ? labels[state.status]
            : group.kind === "blend"
              ? t("Hợp đồng Blend", "Blend contract")
              : group.steps.length > 1
                ? state
                  ? t("Cùng thành công hoặc cùng hủy", "All succeed or none do")
                  : t("Gộp một giao dịch trên Stellar", "One transaction on Stellar")
                : t("Giao dịch Stellar", "Stellar transaction")}
        </span>
      </header>
      <ul>{children}</ul>
      {hash && <HashLine hash={hash} practice={practice} />}
    </section>
  );
}

function Balances({ rows }: { rows: BalanceChange[] }) {
  const { t } = useStrategyLanguage();
  const labels: Record<DemoAccount, string> = {
    wallet: t("Ví", "Wallet"),
    supply: t("Gửi Blend", "Blend deposit"),
    debt: t("Nợ", "Debt"),
    lp: "Pool",
    payment: t("Đã trả", "Paid"),
  };
  return (
    <table className="demo-balances">
      <caption className="visually-hidden">
        {t("Số dư trước và sau", "Balances before and after")}
      </caption>
      <thead>
        <tr>
          <th scope="col">{t("Số dư", "Balance")}</th>
          <th scope="col">{t("Trước", "Before")}</th>
          <th scope="col">{t("Sau", "After")}</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.account + r.asset}>
            <th scope="row">
              {labels[r.account]} · {r.asset}
            </th>
            <td>{formatted(r.before)}</td>
            <td className={r.after < 0n || r.account === "debt" ? "sg-amber" : undefined}>
              {formatted(r.after)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function Checkout({
  wallet,
  input,
  settlement,
  start,
  close,
  openPortfolio,
}: {
  wallet: DemoWallet;
  input: DemoInput;
  settlement?: TestnetSettlement;
  start: () => void;
  close: () => void;
  openPortfolio: () => void;
}) {
  const { t, title, copy } = useStrategyLanguage();
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const [network, setNetwork] = useState<"demo" | "testnet">("demo");
  const { drawing, plan } = input;
  const { book, run, operation, issue } = wallet;
  const signing = useMemo(() => signingGroups(drawing), [drawing]);
  const live = useTestnet(settlement, plan, signing.groups);
  // Freeze the first balances so the receipt still shows where the money came from.
  const [before] = useState(() =>
    book ? projectBalances(book.inventory, drawing, run?.steps.length) : [],
  );
  const onTestnet = network === "testnet";
  const completed = run?.steps.length ?? 0;
  const finished = onTestnet
    ? live.finished
    : !!run && deriveStrategyRunStatus(run) === "completed";
  const running = onTestnet
    ? live.busy &&
      live.states.some((s) => ["signing", "submitting", "confirming"].includes(s.status))
    : !!operation;
  const started = onTestnet ? live.states.some((s) => s.status !== "waiting") : completed > 0;
  const phase: Phase = finished ? "receipt" : running ? "sign" : "review";
  const available = book ? balance(book.inventory, plan.asset) : 0n;
  const short = !onTestnet && !started && available < units(plan.capital);
  const problem = drawing.issues[0];
  const demoFault = !onTestnet && (issue ?? wallet.fault);
  const people = signing.groups
    .flatMap((g) => g.steps)
    .map((id) => drawing.nodes[id])
    .filter((n) => n.step!.kind === "pay");
  const addressed = people.every((n) => addressShape.test(live.recipients[n.id] ?? ""));
  const message = onTestnet
    ? live.unknown || live.blocked
      ? t(
          "Đã gửi nhưng chưa có kết quả. Đừng ký lại. Hãy kiểm tra trạng thái trước.",
          "Sent, but the result is not known. Do not sign again. Check its status first.",
        )
      : live.earlier?.settled && !live.prepared && !started
        ? live.earlier.settled === "done"
          ? t(
              "Giao dịch trước đã được ghi. Xem lại để tránh trả hai lần.",
              "The earlier transaction was recorded. Check it so you do not pay twice.",
            )
          : t(
              "Giao dịch trước không được thực hiện. Bạn có thể kiểm tra và ký lại.",
              "The earlier transaction was not applied. You can review and sign again.",
            )
        : live.fault && faultMessage(live.fault, t)
    : demoFault
      ? demoMessage(demoFault, t)
      : short
        ? t("Ví chỉ còn ", "The wallet only has ") + money(available, plan.asset) + "."
        : problem
          ? (problem.id ? title(problem) + " · " : "") + copy(problem.issue ?? "")
          : "";
  const blocked = !!problem || short || !!wallet.fault;
  const kept = signing.kept.reduce((sum, id) => sum + (drawing.nodes[id].input ?? 0n), 0n);
  const shown = signing.groups;
  // The demo ledger can also record steps that one Stellar signature cannot cover.
  const separate = signing.unsupported;

  useEffect(() => {
    dialog.current?.showModal();
  }, []);
  useEffect(() => {
    if (dialog.current) dialog.current.scrollTop = 0;
    heading.current?.focus({ preventScroll: true });
  }, [phase]);

  function rowState(id: number, group?: SigningGroup): RowState {
    if (onTestnet) {
      const status = group && live.states[group.id - 1]?.status;
      return status === "done"
        ? "done"
        : status === "failed" || status === "unknown"
          ? "failed"
          : status && status !== "waiting"
            ? "active"
            : "waiting";
    }
    return id <= completed
      ? "done"
      : operation?.id === id
        ? "active"
        : issue?.stepId === id
          ? "failed"
          : "waiting";
  }
  const row = (id: number, group?: SigningGroup) => {
    const least =
      onTestnet &&
      live.prepared?.group.id === group?.id &&
      live.prepared?.minimums.find((m) => m.stepId === id);
    return (
      <StepRow
        key={id}
        node={drawing.nodes[id]}
        state={rowState(id, group)}
        minimum={least ? money(units(least.amount), least.asset) : undefined}
        address={onTestnet && live.address ? live.recipients[id] : undefined}
      />
    );
  };
  const steps = [
    ["review", t("Kiểm tra", "Review")],
    ["sign", t("Ký", "Sign")],
    ["receipt", t("Biên nhận", "Receipt")],
  ] as const;
  const at = steps.findIndex(([key]) => key === phase);
  const when = finished
    ? onTestnet
      ? live.states.at(-1)?.receipt?.at
      : run?.steps.at(-1)?.at
    : undefined;
  const signatures = shown.length;
  const practice = !!settlement?.rehearsal;
  const testnetReady = !!settlement && separate.length === 0 && signatures > 0;
  const action = onTestnet
    ? live.blocked
      ? { label: t("Kiểm tra trạng thái", "Check status"), run: live.recheckEarlier }
      : live.unknown
        ? { label: t("Kiểm tra trạng thái", "Check status"), run: live.recheck }
        : !live.address
          ? { label: t("Kết nối ví", "Connect wallet"), run: live.connect }
          : !live.prepared
            ? { label: t("Kiểm tra lại", "Review again"), run: live.prepare }
            : {
                label:
                  signatures > 1
                    ? t("Ký ", "Sign ") + (live.next + 1) + "/" + signatures
                    : t("Ký và gửi", "Sign and send"),
                run: live.sign,
              }
    : {
        label: completed
          ? t("Tiếp tục bằng ví demo", "Continue with demo wallet")
          : t("Ký bằng ví demo", "Sign with demo wallet"),
        run: start,
      };

  return (
    <dialog
      ref={dialog}
      className="pay"
      aria-labelledby="pay-title"
      data-phase={phase}
      onClose={close}
    >
      <header className="pay-top">
        <ol aria-label={t("Tiến trình", "Progress")}>
          {steps.map(([key, label], i) => (
            <li key={key} aria-current={i === at ? "step" : undefined} data-past={i < at}>
              {label}
            </li>
          ))}
        </ol>
        <button
          type="button"
          className="sg-icon"
          aria-label={t("Đóng", "Close")}
          onClick={() => dialog.current?.close()}
        >
          <ControlIcon name="close" />
        </button>
      </header>
      <div className="pay-body">
        <div className="pay-title">
          {phase === "receipt" && (
            <span className="pay-seal" aria-hidden="true">
              <ControlIcon name="check" size={26} />
            </span>
          )}
          <h2 id="pay-title" ref={heading} tabIndex={-1}>
            {phase === "review"
              ? t("Kiểm tra trước khi ký", "Review before signing")
              : phase === "sign"
                ? t("Đang thực hiện", "In progress")
                : t("Đã hoàn tất", "All done")}
          </h2>
          <p className="pay-total">
            {formatted(units(plan.capital))} <span>{plan.asset}</span>
          </p>
          <p>
            {plan.steps.length} {t("bước", plan.steps.length === 1 ? "step" : "steps")}
            {when && (
              <>
                {" "}
                ·{" "}
                <time dateTime={new Date(when).toISOString()}>
                  {new Date(when).toISOString().slice(0, 16).replace("T", " ")} UTC
                </time>
              </>
            )}
          </p>
          {phase === "sign" && (
            <progress
              max={plan.steps.length}
              value={
                onTestnet
                  ? (live.states.filter((s) => s.status === "done").length / signatures) *
                    plan.steps.length
                  : completed
              }
              aria-label={t("Tiến độ", "Progress")}
            />
          )}
        </div>
        {phase === "review" && !started && (
          <fieldset className="pay-network">
            <legend className="visually-hidden">{t("Mạng", "Network")}</legend>
            <label>
              <input
                type="radio"
                name="network"
                checked={!onTestnet}
                onChange={() => setNetwork("demo")}
                disabled={live.busy}
              />
              <span>
                <b>{t("Ví demo", "Demo wallet")}</b>
                <small>{t("Không gửi lên mạng", "Nothing is sent")}</small>
              </span>
            </label>
            <label>
              <input
                type="radio"
                name="network"
                checked={onTestnet}
                onChange={() => setNetwork("testnet")}
                disabled={!testnetReady}
              />
              <span>
                <b>{practice ? t("Diễn tập Testnet", "Testnet rehearsal") : "Stellar Testnet"}</b>
                <small>
                  {testnetReady
                    ? practice
                      ? t("Không gửi lên mạng", "Nothing is sent")
                      : t("Ký bằng ví của bạn", "Sign with your wallet")
                    : settlement
                      ? t("Chưa hỗ trợ sơ đồ này", "Diagram not supported")
                      : t("Sắp có", "Coming soon")}
                </small>
              </span>
            </label>
          </fieldset>
        )}
        {message && (
          <p className="pay-alert" role="alert">
            {message}
          </p>
        )}
        {onTestnet && live.earlier && !started && (
          <HashLine hash={live.earlier.hash} practice={practice} />
        )}
        {onTestnet && !live.address && people.length > 0 && (
          <Addresses
            people={people}
            live={live}
            create={
              settlement?.createRecipients &&
              (() => void live.createRecipients(people.map((n) => n.id)))
            }
          />
        )}
        {shown.map((g) => (
          <Group
            key={g.id}
            group={g}
            many={signatures > 1}
            practice={practice}
            state={onTestnet ? live.states[g.id - 1] : undefined}
          >
            {g.steps.map((id) => row(id, g))}
          </Group>
        ))}
        {separate.length > 0 && (
          <section className="pay-group">
            <header>
              <h3>{t("Chỉ có trong ví demo", "Demo wallet only")}</h3>
            </header>
            <ul>{separate.map((id) => row(id))}</ul>
          </section>
        )}
        {kept > 0n && signing.kept.length > 0 && (
          <p className="pay-kept">
            <ControlIcon name="reserve" />
            <span>{t("Giữ lại trong ví", "Kept in your wallet")}</span>
            <b>
              {[...new Set(signing.kept.map((id) => drawing.nodes[id].asset))]
                .map((asset) =>
                  money(
                    signing.kept.reduce(
                      (sum, id) =>
                        drawing.nodes[id].asset === asset
                          ? sum + (drawing.nodes[id].input ?? 0n)
                          : sum,
                      0n,
                    ),
                    asset,
                  ),
                )
                .join(" + ")}
            </b>
          </p>
        )}
        {!onTestnet && before.length > 0 && phase !== "sign" && !problem && (
          <Balances rows={before} />
        )}
        {onTestnet && live.prepared && (
          <p className="pay-kept">
            <span>{t("Phí mạng tối đa", "Maximum network fee")}</span>
            <b>{live.prepared.feeXlm} XLM</b>
          </p>
        )}
        <p className="pay-note">
          {onTestnet
            ? practice
              ? t(
                  "Diễn tập. Không có gì được ký hay gửi lên mạng.",
                  "Rehearsal. Nothing is signed or sent.",
                )
              : t(
                  "Tiền thử nghiệm trên Stellar Testnet, không có giá trị thật.",
                  "Test funds on Stellar Testnet have no real value.",
                )
            : phase === "receipt"
              ? t(
                  "Biên nhận ví demo nên không có mã giao dịch trên mạng.",
                  "This is a demo receipt, so there is no network transaction hash.",
                )
              : t(
                  "Ví demo ghi lần lượt từng bước trên trình duyệt này. Số dư chưa tính lãi và phí mạng.",
                  "The demo wallet records one step at a time in this browser. Balances exclude interest and network fees.",
                )}
        </p>
      </div>
      <footer className="pay-actions">
        {phase === "receipt" ? (
          <>
            {!onTestnet && (
              <button
                type="button"
                className="secondary"
                onClick={() => {
                  dialog.current?.close();
                  openPortfolio();
                }}
              >
                {t("Xem vị thế", "View positions")}
              </button>
            )}
            <button type="button" className="primary" onClick={() => dialog.current?.close()}>
              {t("Xong", "Done")}
            </button>
          </>
        ) : running ? (
          <>
            <p role="status">
              {onTestnet
                ? t("Đừng đóng cửa sổ này.", "Keep this window open.")
                : operation && t("Bước ", "Step ") + operation.id + "/" + plan.steps.length}
            </p>
            {!onTestnet && (
              <button type="button" className="secondary" onClick={wallet.stop}>
                {t("Tạm dừng", "Pause")}
              </button>
            )}
          </>
        ) : (
          <>
            <button type="button" className="secondary" onClick={() => dialog.current?.close()}>
              {t("Đóng", "Close")}
            </button>
            <button
              type="button"
              className="primary"
              disabled={blocked || wallet.busy || (onTestnet && (live.busy || !addressed))}
              onClick={() => void action.run()}
            >
              {onTestnet && live.busy ? t("Đang kiểm tra…", "Checking…") : action.label}
            </button>
          </>
        )}
      </footer>
    </dialog>
  );
}
