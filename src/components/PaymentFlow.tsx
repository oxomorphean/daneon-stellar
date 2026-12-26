import { usePayoutLanguage } from "./payout-language";
import { formatted } from "@/lib/payments/amount";
import type { Assessment } from "@/lib/payments/check";
import { NAMES, PAYEES, type Plan } from "@/lib/payments/plan";

type Props = { plan: Plan } & (
  { assessment: Assessment; status?: never } |
  { status: "SUCCESS" | "FAILED" | "PENDING"; assessment?: never }
);

function flowData(props: Props) {
  if (props.assessment) {
    const { balance, left, branches } = props.assessment;
    return {
      source: "Team wallet", balance, branches,
      caption: left === null ? "Balance unverified" : left < 0n ?
        formatted(-left) + " DUSD short" : formatted(left) + " DUSD left if sent",
    };
  }
  const paid = props.status === "SUCCESS";
  const failed = props.status === "FAILED";
  const branch = { reason: paid ? "ok" : "hold", label: paid ? "Paid" : failed ? "Not paid" : "Unconfirmed" };
  return {
    source: paid ? "Total paid" : "Planned total",
    balance: props.plan.an + props.plan.binh,
    caption: paid ? "One transaction" : failed ? "No DUSD moved" : "Awaiting confirmation",
    branches: { an: branch, binh: branch },
  };
}

export function PaymentFlow(props: Props) {
  const {t,label}=usePayoutLanguage();
  const { plan } = props;
  const { source, balance, caption, branches } = flowData(props);
  const long = PAYEES.some(k => formatted(plan[k]).length > 6 || label(branches[k].label).length > 16);
  const row = long ? 124 : 88;
  const center = row + 12;
  const turn = 16 + row / 2;
  return (
    <figure className="flow" data-long={long} data-an={branches.an.reason} data-binh={branches.binh.reason}
      aria-label={props.status ? t("Số tiền và trạng thái trên mạng","Payment amounts and network status") : t("Số tiền và hạn mức nhận","Payment amounts and recipient limits")}>
      <div className="node wallet">
        <span>{label(source)}</span>
        {balance === null ? <strong>{t("Không có dữ liệu","Unavailable")}</strong> :
          <span className="balance" data-long={formatted(balance).length > 5}>
            <strong>{formatted(balance)}</strong> DUSD
          </span>}
        <span className="leftover">{label(caption)}</span>
      </div>
      <svg className="wire wide" aria-hidden="true" viewBox={"0 0 244 " + center * 2} preserveAspectRatio="none">
        <path d={"M0 " + center + "h54"} className="stem" />
        <path d={"M54 " + center + "c76 0 77 -" + (center-row/2) + " 169 -" + (center-row/2) + "h21"} className="to-an" />
        <path d={"M54 " + center + "c76 0 77 " + (center-row/2) + " 169 " + (center-row/2) + "h21"} className="to-binh" />
      </svg>
      <svg className="wire narrow" aria-hidden="true" viewBox={"0 0 30 " + (2*row+32)} preserveAspectRatio="none">
        <path d={"M11 0V" + (turn-19)} className="stem" />
        <path d={"M11 " + (turn-19) + "q0 19 19 19"} className="to-an" />
        <path d={"M11 " + (turn-19) + "v" + (row+16) + "q0 19 19 19"} className="to-binh" />
      </svg>
      {PAYEES.map(key => (
        <div key={key} className={"node recipient " + key} data-blocked={branches[key].reason !== "ok"}>
          <span className="avatar" aria-hidden="true">{NAMES[key][0]}</span>
          <div className="who">
            <span className="name">{NAMES[key]}</span>
            <span className="status">{label(branches[key].label)}</span>
          </div>
          <span className="payout">{formatted(plan[key])} DUSD</span>
        </div>
      ))}
    </figure>
  );
}
