import { useState, type CSSProperties, type FormEvent } from "react";
import { useLanguage } from "@/lib/language";
import { titleFor } from "@/lib/strategy/compiler";
import { isToken, type Token } from "@/lib/trade/tokens";
import { holdings, worth } from "@/lib/sim/execute";
import type { CanvasModel } from "../canvas/useCanvas";
import { useRuns } from "../canvas/useRun";
import { WalletBlock } from "../canvas/Wallet";
import { show } from "../canvas/parts";
import { useStrategyLanguage } from "../strategy/copy";
import { Orders } from "./Orders";
import { Positions } from "./Positions";
import { Change, Mark, px, Waiting } from "./parts";
import { useBook, useOrders } from "./useBook";
import { FAST, useFeed } from "./useFeed";
import { brief, useAccount } from "../wallet/Account";

export function PortfolioPage({
  canvas,
  open,
  toCanvas,
}: {
  canvas: CanvasModel;
  open: (token: Token) => void;
  toCanvas: () => void;
}) {
  const { t, locale } = useLanguage(),
    { copy } = useStrategyLanguage(),
    book = useBook(),
    { orders, real } = useOrders(),
    board = useFeed<"board">({ kind: "board" }, FAST);
  const [address, setAddress] = useState(""),
    [bad, setBad] = useState(false),
    [alias, setAlias] = useState<string>(),
    [shock, setShock] = useState(0);
  const price = (code: string) =>
    code === "USDC" ? 1 : (board.data?.rows.find((r) => r.code === code)?.price ?? undefined);
  const places: Record<string, string> = {
    wallet: "",
    supply: "Blend",
    debt: t("Nợ Blend", "Blend debt"),
    lp: t("Trong bể", "In a pool"),
  };
  const rows = book
    ? [...book.inventory]
        .map(([key, n]) => {
          const [where, asset] = key.split("/"),
            amount = Number(n) / 1e7,
            p = price(asset);
          return {
            key,
            where,
            asset,
            amount,
            value: p === undefined ? undefined : amount * p * (where === "debt" ? -1 : 1),
          };
        })
        .filter((r) => r.where in places && r.amount > 0)
        .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
    : [];
  const total = rows.reduce((s, r) => s + (r.value ?? 0), 0),
    gross = rows.reduce((s, r) => s + Math.max(0, r.value ?? 0), 0) || 1;
  const missing = rows.filter((r) => r.value === undefined).map((r) => r.asset);
  const history = book
    ? book.runs
        .flatMap((run) => run.steps.map((step) => ({ run, step })))
        .sort((a, b) => b.step.at - a.step.at)
        .slice(0, 10)
    : [];
  const runs = useRuns(),
    terms = {
      ...canvas.market.now.desk,
      prices: Object.fromEntries(
        (board.data?.rows ?? []).flatMap((r) => (r.price === null ? [] : [[r.code, r.price]])),
      ),
    };
  const { account, settlement } = useAccount();
  function look(event: FormEvent) {
    event.preventDefault();
    find(address);
  }
  function find(address: string) {
    const id = canvas.track(address);
    setBad(!id);
    if (id) {
      setAlias(id);
      setAddress("");
    }
  }
  return (
    <div className="page">
      <header className="page-head">
        <h1>{t("Danh mục", "Portfolio")}</h1>
      </header>
      <div className="desk" data-kind="portfolio">
        {real && <Positions key={account?.address} />}
        <section className="panel">
          <div className="toolbar">
            <h2>{t("Ví demo", "Demo wallet")}</h2>
          </div>
          {!book ? (
            <Waiting retry={() => {}} rows={3} />
          ) : (
            <>
              <dl className="stats">
                <div data-lead="true">
                  <dt>{t("Tổng giá trị", "Total value")}</dt>
                  <dd data-testid="portfolio-total">
                    {board.loading && missing.length ? "…" : show(total)} <small>USDC</small>
                  </dd>
                </div>
              </dl>
              {!board.loading && missing.length > 0 && (
                <p className="review-alert" role="alert">
                  {t("Chưa gồm ", "Not counting ")}
                  {missing.join(", ")}
                  {t(", vì chưa lấy được giá.", ", because no price came back.")}{" "}
                  <button type="button" className="link" onClick={board.retry}>
                    {t("Thử lại", "Try again")}
                  </button>
                </p>
              )}
              <div className="mix" aria-hidden="true">
                {rows
                  .filter((r) => (r.value ?? 0) > 0)
                  .map((r, i) => (
                    <i
                      key={r.key}
                      data-line={i % 4}
                      style={{ "--w": (r.value! / gross) * 100 + "%" } as CSSProperties}
                    />
                  ))}
              </div>
              <table className="market holdings">
                <tbody>
                  {rows.map((r) => {
                    const row = board.data?.rows.find((b) => b.code === r.asset);
                    return (
                      <tr
                        key={r.key}
                        onClick={() => {
                          if (isToken(r.asset)) open(r.asset === "USDC" ? "XLM" : r.asset);
                        }}
                      >
                        <th scope="row">
                          <Mark token={r.asset} />
                          <span>
                            <b>{r.asset}</b>
                            <small>{places[r.where] || px(price(r.asset))}</small>
                          </span>
                        </th>
                        <td>{show(r.amount)}</td>
                        <td>
                          <b>{r.value === undefined ? "—" : show(r.value)}</b>
                        </td>
                        <td>{row ? <Change value={row.day} /> : ""}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          )}
        </section>
        <section className="panel">
          <h2>
            {t("Lệnh chờ", "Open orders")}
            {real && <span className="tag">Testnet</span>}
          </h2>
          <Orders orders={orders} real={real} board={board.data} open={(o) => open(o.asset)} />
          <h2>{t("Hoạt động", "Activity")}</h2>
          {history.length ? (
            <ul className="orders">
              {history.map(({ run, step }) => {
                const s = run.plan.steps[step.stepId - 1],
                  out = step.changes.filter((c) => c.account !== "payment");
                return (
                  <li key={run.id + step.stepId}>
                    <p>
                      <b>{s.kind === "pay" ? titleFor(s) : copy(titleFor(s))}</b>
                      <span>
                        {new Date(step.at).toLocaleString(locale === "vi" ? "vi-VN" : "en-GB", {
                          day: "numeric",
                          month: "numeric",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                    </p>
                    <span>
                      {out.map((c) => (
                        <em key={c.account + c.asset}>
                          {show(Number(c.amount)).replace(/^(?!−)/, "+")} {c.asset}
                        </em>
                      ))}
                    </span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="waiting">{t("Chưa có giao dịch.", "No activity yet.")}</p>
          )}
        </section>
        {runs.length > 0 && (
          <section
            className="panel"
            data-wide="true"
            aria-label={t("Chiến lược đã chạy", "Strategies run")}
          >
            <div className="toolbar">
              <h2>{t("Chiến lược đã chạy", "Strategies run")}</h2>
              <span className="tag">
                {t(
                  "Mỗi chiến lược một ví demo, hoặc ví Testnet của bạn",
                  "A demo wallet each, or your Testnet wallet",
                )}
              </span>
            </div>
            <table className="market holdings">
              <tbody>
                {runs.map((r) => {
                  const now = worth(holdings(r.nodes, r.receipts), terms),
                    start = worth(holdings(r.nodes, []), terms),
                    total = r.nodes.length - 1;
                  return (
                    <tr key={r.id + r.on} data-testid={"run-" + r.id} onClick={toCanvas}>
                      <th scope="row">
                        <button type="button" className="link" onClick={toCanvas}>
                          {r.title}
                        </button>
                      </th>
                      <td>
                        {r.receipts.length}/{total} {t("bước", "steps")}
                      </td>
                      {r.on !== "demo" ? (
                        <>
                          <td>{brief(r.on)}</td>
                          <td>Testnet</td>
                        </>
                      ) : (
                        <>
                          <td>{show(now)} USDC</td>
                          <td
                            data-sign={Math.abs(now - start) < 0.005 ? 0 : Math.sign(now - start)}
                          >
                            PnL{" "}
                            {(now - start < 0 ? "\u2212" : "+") + Math.abs(now - start).toFixed(2)}
                          </td>
                        </>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        )}
        <section className="panel" data-wide="true">
          <div className="toolbar">
            <h2>{t("Ví Stellar thật", "A real Stellar wallet")}</h2>
            <span className="tag">{t("Mainnet, chỉ đọc", "Mainnet, read only")}</span>
          </div>
          {account && !settlement?.rehearsal && (
            <button type="button" className="quiet" onClick={() => find(account.address)}>
              {t("Xem ví đang kết nối", "View connected wallet")}
            </button>
          )}
          <form className="look" onSubmit={look}>
            <input
              value={address}
              spellCheck={false}
              autoComplete="off"
              placeholder={t("Địa chỉ công khai, bắt đầu bằng G", "Public address, starts with G")}
              aria-label={t("Địa chỉ ví", "Wallet address")}
              aria-invalid={bad}
              onChange={(event) => {
                setAddress(event.target.value.trim());
                setBad(false);
              }}
            />
            <button className="act" disabled={!address}>
              {t("Xem", "Look up")}
            </button>
          </form>
          {bad && (
            <p className="review-alert" role="alert">
              {t(
                "Địa chỉ Stellar không đúng. Kiểm tra xem có thiếu ký tự không.",
                "This is not a valid Stellar address. Check for a missing character.",
              )}
            </p>
          )}
          {alias && canvas.wallets[alias] && (
            <WalletBlock
              block={{
                id: "look",
                type: "wallet",
                title: "",
                wide: true,
                wallet: alias,
                shock,
                show: ["holdings", "risks"],
              }}
              read={canvas.wallets[alias]}
              refresh={() => void canvas.readWallet(alias, canvas.wallets[alias].address)}
              change={(patch) => {
                setShock((patch as { shock: number }).shock);
                return true;
              }}
              add={(block) => {
                canvas.add(block);
                toCanvas();
              }}
            />
          )}
        </section>
      </div>
    </div>
  );
}
