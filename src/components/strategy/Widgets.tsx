import { useStrategyLanguage } from "./copy";
import { useMemo, useState, type ReactNode } from "react";
import { explain, isInterest, money, poolChange, tranches, type Drawing, type FlowNode } from "@/lib/strategy/compiler";
import { availablePanels, panelFor, PlanError, type Panel, type Plan } from "@/lib/strategy/schema";
import { updateStep } from "@/lib/strategy/edits";
import { formatted, units } from "@/lib/payments/amount";
import { scenarioRows, type Comparison } from "@/lib/strategy/comparisons";
import { BacktestView, MarketView, ReplayedSplit, type MarketProps } from "./MarketViews";

export const panelNames: Record<Panel,string> = {
  allocation:"Allocation", interest:"Interest", exchange:"Exchange rates", schedule:"Buy schedule",
  payouts:"Payouts", liquidity:"Pool risk",
};
const panelNamesVi:Record<Panel,string>={
  allocation:"Phân bổ",interest:"Tiền lãi",exchange:"Tỷ giá",schedule:"Lịch mua",
  payouts:"Chi trả",liquidity:"Rủi ro thanh khoản",
};
type PanelProps = {
  drawing:Drawing;
  update:(plan:Plan,key:string)=>void;
  select:(id:number)=>void;
  disabled:boolean;
};

export function Parameter({ label, value, commit, integer = false, disabled }: {
  label:ReactNode; value:string; commit:(raw:string)=>void; integer?:boolean; disabled:boolean;
}) {
  const {t,problem}=useStrategyLanguage();
  const [draft,setDraft] = useState<string>();
  const [error,setError] = useState("");
  return <label className="sg-param">{label}
    <input type="text" inputMode={integer ? "numeric" : "decimal"} placeholder={t("Nhập giá trị","Enter value")} disabled={disabled}
      maxLength={integer ? 4 : 20} value={draft ?? value} aria-invalid={!!error}
      onChange={event => {
        const raw = event.target.value;
        setDraft(raw);
        try { commit(raw); setError(""); }
        catch (e) { setError(e instanceof PlanError ? e.message : "Check this value."); }
      }}
      onKeyDown={e => { if (e.key === "Enter" || e.key === "Escape") e.currentTarget.blur(); }}
      onBlur={() => { setDraft(undefined); setError(""); }} />
    {error && <span role="alert" className="error">{problem(error)} {t("Sơ đồ giữ giá trị hợp lệ gần nhất.","Last valid value shown in the diagram.")}</span>}
  </label>;
}

function RateFields({ node, drawing, update, disabled }: PanelProps & { node: FlowNode }) {
  const {t}=useStrategyLanguage();
  const step = node.step!;
  const interest = isInterest(step.kind);
  function change(key:"rate"|"term", value:string) {
    update(updateStep(drawing.plan,node.id,{ [key]:value }),key + "-" + node.id);
  }
  return <div className="sg-fields">
    <Parameter label={interest ? "APR (%)" : node.asset + t(" mỗi "," per ") + node.source} value={step.rate}
      commit={value => change("rate",value)} disabled={disabled} />
    {(interest || step.kind === "dca") && <Parameter integer label={interest ? t("Số ngày","Days") : t("Số lần mua","Number of buys")} value={step.term}
      commit={value => change("term",value)} disabled={disabled} />}
  </div>;
}

function Interest({ node }: { node:FlowNode }) {
  const {t,copy}=useStrategyLanguage();
  const step = node.step!;
  if (node.interest === undefined || !node.input) return <p>{node.issue ? copy(node.issue) : t("Nhập APR và số ngày để ước tính lãi.","Enter an APR and number of days to estimate interest.")}</p>;
  const lending = step.kind === "lend";
  const term = BigInt(step.term);
  const values = [30n,90n,365n,term].filter((v,i,a) => a.indexOf(v) === i).sort((a,b) => Number(a - b));
  return <>
    <p>{lending ? t("Lãi ước tính trước phí","Estimated gross interest") : t("Chi phí vay ước tính","Estimated borrowing cost")} {t("trong","over")} {step.term} {t("ngày","days")}</p>
    <strong className="sg-metric">{money(node.interest,node.source)}</strong>
    <details><summary>{t("So sánh kỳ hạn","Compare holding periods")}</summary>
      <dl className="sg-table">{values.map(days =>
        <div key={String(days)}><dt>{String(days)} {t("ngày","days")}</dt><dd>{money(node.input! * units(step.rate,true) * days / (units("100") * 365n),node.source)}</dd></div>)}</dl>
    </details>
  </>;
}

function Schedule({ node }: { node:FlowNode }) {
  const {t,copy}=useStrategyLanguage();
  if (!node.input || !node.step?.term || node.input < BigInt(node.step.term)) return <p>{node.issue ? copy(node.issue) : t("Nhập số lần mua.","Enter a purchase count.")}</p>;
  const { count, each, final } = tranches(node.input,node.step.term);
  return <>
    <p>{String(count)} {t("lần mua với vốn chia đều","equal-budget purchase"+(count===1n ? "" : "s"))}</p>
    <strong className="sg-metric">{money(each,node.source)} {t("mỗi lần","each")}</strong>
    {final !== each && <p>{t("Lần cuối sau làm tròn","Last purchase including rounding")} · {money(final,node.source)}</p>}
    <p>{node.issue ? copy(node.issue) : t("Tổng theo tỷ giá cố định · ","Total at this fixed rate · ") + money(node.output,node.asset)}</p>
  </>;
}

function Liquidity({ node, disabled }: { node:FlowNode; disabled:boolean }) {
  const {t,copy}=useStrategyLanguage();
  const [shock,setShock] = useState(0);
  return <>
    <p>{copy(explain(node))}</p>
    <div className="sg-shock">
      <label>{t("Biến động giá tương đối","Relative price change")} · {shock > 0 ? "+" : ""}{shock}%
        <input type="range" min="-90" max="200" step="5" value={shock} disabled={disabled}
          onChange={e => setShock(Number(e.target.value))} />
      </label>
      <span><b>{poolChange(shock)}%</b> {t("so với giữ riêng hai tài sản","vs. holding both assets")}</span>
    </div>
  </>;
}

function Breakdown({ drawing, select, disabled, onlyPayments }: PanelProps & { onlyPayments:boolean }) {
  const {t,copy,title}=useStrategyLanguage();
  const nodes = drawing.nodes.filter(n => onlyPayments ? n.step?.kind === "pay" : !!n.step);
  const totals = new Map<string,bigint>();
  const complete = nodes.every(n => n.output !== undefined && !n.issue);
  if (onlyPayments && complete) for (const node of nodes) {
    totals.set(node.asset, (totals.get(node.asset) ?? 0n) + node.output!);
  }
  return <>
    <dl className="sg-table">
      {nodes.map(n => <div key={n.id}>
        <dt><button className="text-action" disabled={disabled} onClick={() => select(n.id)}>{title(n)}</button>
          <span> · {title(drawing.nodes[n.parent])}</span></dt>
        <dd>{n.input !== undefined ? money(n.input,n.source) : t("Chờ số tiền","Waiting for input")}
          {n.issue && <small>{copy(n.issue)}</small>}</dd>
      </div>)}
      {onlyPayments && [...totals.entries()].map(([asset,sum]) =>
        <div key={asset}><dt>{t("Tổng bằng","Total in")} {asset}</dt><dd>{formatted(sum)} {asset}</dd></div>)}
    </dl>
    {onlyPayments && <p>{t("Tên chỉ để minh họa. Chưa kiểm tra tài khoản và hạn mức nhận tiền.","Names are labels. Recipient accounts and trustlines have not been checked.")}</p>}
  </>;
}

const notes: Partial<Record<Panel,string>> = {
  interest:"Simple interest over a 365-day year at the displayed APR. Borrowing limits and liquidation risk are not evaluated.",
  exchange:"Quoted output uses the requested amount. Editing the rate switches to a fixed assumption. Network fees are excluded here.",
  liquidity:"50/50 constant-product model before fees. Change one price relative to the other to compare with holding.",
  schedule:"Each purchase uses the same assumed rate. No orders are scheduled.",
  allocation:"Each row uses its own funding source. Downstream amounts are not additional starting capital.",
};

const notesVi:Partial<Record<Panel,string>>={
  interest:"Tính lãi đơn theo APR hiển thị với 365 ngày mỗi năm. Chưa xét hạn mức vay hay nguy cơ thanh lý.",
  exchange:"Báo giá theo số tiền đổi, chưa gồm phí mạng. Tỷ giá bạn nhập sẽ được giữ cố định.",
  liquidity:"Mô hình tích không đổi 50/50 trước phí. Đổi giá tương đối để so sánh với giữ riêng hai tài sản.",
  schedule:"Mỗi lần mua dùng cùng một tỷ giá giả định. Chưa đặt lệnh.",
  allocation:"Mỗi dòng có nguồn vốn riêng. Tiền ở bước sau đã được tính ở bước trước.",
};

function ScenarioTable({ drawing, spec, update, disabled,market }:PanelProps & { spec:Comparison;market:MarketProps }) {
  const {t,copy,title,problem}=useStrategyLanguage();
  const step = drawing.nodes[spec.step];
  const rows=useMemo(()=>scenarioRows(drawing,spec),[drawing,spec]);
  const data=market.data;
  const historical=spec.axis==="share" && data.mode?.history;
  return <div>
    <h2>{title(step)} · {t("So sánh","Compare")} {copy(spec.label)}</h2>
    {historical && data.mode ? <>
      <p>{t(data.mode.days+" ngày lịch sử · giữ "+data.mode.hold+" ngày · tác động giá "+data.mode.impact/100+"% mỗi lần đổi. Các kỳ theo giờ chồng lấn. Kết quả ròng tính phí ước tính và giả định rút được tiền.",
        data.mode.days+" days of history · "+data.mode.hold+"-day holds · "+data.mode.impact/100+"% impact per swap. Hourly entries overlap. Net results include estimated fees and assume successful exits.")}</p>
      {data.running && <p role="status">{t("Đang lấy dữ liệu lịch sử…","Reading historical inputs…")}</p>}
      {data.replayError && <p className="sg-amber">{problem(data.replayError)}</p>}
    </> : <p>{t("Chọn một giá trị để tính lại sơ đồ. Các thông số khác được giữ nguyên.","Try a value to recalculate the diagram. The comparison uses fixed inputs.")}</p>}
    <ul className="sg-comparison">
      {rows.map(row => <li key={row.value}>
        <b>{row.value}{spec.axis === "apr" || spec.axis === "share" ? "%" : ""}</b>
        {historical && row.fundingIssue ? <p className="sg-amber">{copy(row.fundingIssue)}</p> :
          <div>{(historical ? row.lines.slice(0,1):row.lines).map((line,i) => <p key={i}>{copy(line)}</p>)}
            {historical && <ReplayedSplit data={data} plan={row.plan}/>}
          </div>}
        <button type="button" className="text-action" disabled={disabled || row.applied || !!(historical && row.fundingIssue)}
          aria-label={(row.applied ? t("Đang chọn ","Current ") : t("Dùng ","Use ")) + row.value + " " + copy(spec.label)}
          onClick={() => update(row.plan,"")}>{row.applied ? t("Đang chọn","Current") : t("Dùng","Use")}</button>
      </li>)}
    </ul>
  </div>;
}

export type View = Panel | "comparison" | "market" | "backtest";
export function Widgets(props: PanelProps & { active:View; choose:(p:View)=>void; comparison?:Comparison; market:MarketProps }) {
  const {t,copy,title,locale}=useStrategyLanguage();
  const { drawing, active, choose, disabled, comparison, market } = props;
  const views = [...new Set([...drawing.plan.widgets,...availablePanels(drawing.plan.steps)])];
  const nodes = drawing.nodes.filter(n => n.step && panelFor[n.step.kind] === active);
  return <section className="sg-panels" aria-label={t("Góc nhìn chiến lược","Strategy views")}>
    <div className="sg-views" role="group" aria-label={t("Chọn nội dung","Choose view")}>
      {comparison && <button type="button" disabled={disabled} onClick={() => choose("comparison")}
        aria-pressed={active === "comparison"}>{t("So sánh","Compare")}</button>}
      {["allocation" as const,...views.filter(v=>v!=="allocation")].map(p => <button type="button" disabled={disabled} key={p} onClick={() => choose(p)}
        aria-pressed={p === active}>{t(panelNamesVi[p],panelNames[p])}</button>)}
      <button type="button" disabled={disabled} onClick={()=>choose("market")} aria-pressed={active==="market"}>{t("Thị trường","Market data")}</button>
      <button type="button" disabled={disabled} onClick={()=>choose("backtest")} aria-pressed={active==="backtest"}>{t("Lịch sử","Backtest")}</button>
    </div>
    <div key={active} className="sg-panel" data-panel={active}>
      {active==="backtest" ? <BacktestView {...market}/> : active==="market" ? <MarketView {...market}/> :
        active === "comparison" && comparison ? <ScenarioTable {...props} spec={comparison} /> :
        active === "payouts" || active === "allocation" ? <Breakdown {...props} onlyPayments={active === "payouts"} /> :
        nodes.map(n => <div key={n.id} className="sg-scenario">
          <div>
            <h2>{title(n)} · {money(n.input,n.source)}</h2>
            <RateFields node={n} {...props} />
          </div>
          <div className="sg-results">
            {active === "interest" && <Interest node={n} />}
            {active === "schedule" && <Schedule node={n} />}
            {active === "liquidity" && <Liquidity node={n} disabled={disabled} />}
            {active === "exchange" && <>
              <p>{t("Dự kiến nhận","Estimated output")}</p><strong className="sg-metric">{copy(n.issue ?? money(n.output,n.asset))}</strong>
            </>}
          </div>
        </div>)}
      {active !== "comparison" && active!=="market" && active!=="backtest" && notes[active] &&
        <p className="sg-footnote">{locale==="vi" ? notesVi[active] : notes[active]}</p>}
    </div>
  </section>;
}
