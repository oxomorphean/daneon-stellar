import { useEffect, useRef, useState, type FormEvent } from "react";
import { useStrategyLanguage } from "./copy";
import { isInterest, money, type Drawing } from "@/lib/strategy/compiler";
import { removeStep, updateStep } from "@/lib/strategy/edits";
import { checkPlan, fraction, needsAsset, PlanError, type Plan } from "@/lib/strategy/schema";
import { ControlIcon } from "./ControlIcon";

type EditorProps = {
  drawing:Drawing;
  id:number;
  save:(plan:Plan)=>void;
  close:()=>void;
  branch:(parent:number)=>void;
};

export function Inspector({ drawing, id, save, close, branch }: EditorProps) {
  const {t,copy,title,problem}=useStrategyLanguage();
  const { plan, nodes } = drawing;
  const node = nodes[id];
  const step = node.step;
  const [sizeType, setSizeType] = useState(!step ? "amount" : fraction(step.size) ? "percent" :
    ["equal","rest"].includes(step.size) ? step.size : "amount");
  const [error,setError] = useState("");
  const [confirm,setConfirm] = useState(false);
  const section = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const editor = section.current;
    editor?.querySelector<HTMLElement>("input,select")?.focus({preventScroll:true});
    editor?.scrollIntoView({ block:"nearest" });
  },[]);

  function edit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const read = (name:string) => String(data.get(name) ?? "").trim();
    try {
      const size = sizeType === "amount" ? read("amount") : sizeType === "percent" ? read("amount") + "%" : sizeType;
      const next = step ? updateStep(plan,id,{
        size, rate:read("rate"), term:read("term"),
        target:step.kind === "pay" ? read("recipient") : step.target,
      }) : checkPlan({ ...plan, capital:size });
      save(next);
    } catch (e) { setError(e instanceof PlanError ? e.message : "Check the values for this step."); }
  }

  function remove() {
    if (node.children.length && !confirm) { setConfirm(true); return; }
    try { save(removeStep(plan,id)); }
    catch (e) { setError(e instanceof PlanError ? e.message : "Could not remove this branch."); }
  }

  const source = nodes[node.parent];
  return <div ref={section} id="node-editor" className="sg-editor" role="region" aria-label={t("Chỉnh sửa bước","Edit step")}
    onKeyDown={event => { if (event.key === "Escape") close(); }}>
    <div className="sg-row">
      <h2>{step ? t("Bước ","Step ") + id + " · " + title(node) : t("Chỉnh vốn ban đầu","Edit starting balance")}</h2>
      <button type="button" className="sg-icon" aria-label={t("Đóng","Close")} onClick={close}><ControlIcon name="close"/></button>
    </div>
    {source && <p>{t("Từ","From")} {title(source)} · {copy(money(source.output,source.asset))}
      {(step?.kind==="swap" || step?.kind==="dca") && node.output!==undefined && !node.issue &&
        t(" · Dự kiến nhận "," · Estimated output ")+money(node.output,node.asset)}
      {step?.kind === "borrow" && t(". Khoản vay dựa trên tiền gửi. Chưa kiểm tra điều kiện vay.",". This loan is modeled against the deposit. Eligibility is unknown.")}</p>}
    <form onSubmit={edit} onChange={() => { setError(""); setConfirm(false); }}>
      <div className="sg-fields">
        {step?.kind === "pay" && <label>{t("Người nhận","Recipient")}<input type="text" name="recipient" defaultValue={step.target} maxLength={22} required /></label>}
        {step && <label>{t("Phân bổ","Allocation")}
          <select value={sizeType} onChange={e => setSizeType(e.target.value)}>
            <option value="percent">{t("Tỷ lệ","Percentage")}</option><option value="amount">{t("Số tiền cố định","Fixed amount")}</option>
            <option value="rest">{t("Phần còn lại","Remainder")}</option><option value="equal">{t("Chia đều","Equal share")}</option>
          </select>
        </label>}
        {(sizeType === "amount" || sizeType === "percent") &&
          <label>{sizeType === "amount" ? t("Số tiền bằng ","Amount in ") + node.source : t("Tỷ lệ (%)","Share (%)")}
            <input type="text" name="amount" key={sizeType} maxLength={20} inputMode="decimal" required
              defaultValue={!step ? plan.capital : sizeType === "percent" ? fraction(step.size) ?? "" :
                /^\d+(?:\.\d+)?$/.test(step.size) ? step.size : ""} />
          </label>}
        {step && (isInterest(step.kind) || needsAsset(step.kind)) &&
          <label>{isInterest(step.kind) ? "APR (%)" : node.asset + t(" mỗi "," per ") + node.source}
            <input type="text" inputMode="decimal" name="rate" maxLength={20} defaultValue={step.rate} placeholder={t("Nhập tỷ lệ","Enter a rate")} />
          </label>}
        {step && (isInterest(step.kind) || step.kind === "dca") &&
          <label>{step.kind === "dca" ? t("Số lần mua","Number of buys") : t("Số ngày","Days")}
            <input type="text" inputMode="numeric" name="term" maxLength={4} defaultValue={step.term} placeholder={t("Nhập số","Enter a number")} />
          </label>}
      </div>
      {error && <p className="error" role="alert">{problem(error)}</p>}
      {confirm && <p className="error" role="alert">{t("Xóa bước này sẽ xóa cả các nhánh phụ thuộc.","Removing this step will also remove all of its downstream branches.")}</p>}
      <div className="sg-buttons">
        <button className="secondary">{t("Áp dụng","Apply changes")}</button>
        {(!step || step.kind === "swap" || step.kind === "borrow") && node.output && !node.issue ?
          <button type="button" className="text-action" onClick={() => branch(id)}>{t("Thêm nhánh","Add a branch")}</button> : null}
        {step && <button type="button" className="text-action sg-remove" onClick={remove}>{confirm ? t("Xóa cả các nhánh","Remove with branches") : t("Xóa bước","Remove step")}</button>}
      </div>
    </form>
  </div>;
}
