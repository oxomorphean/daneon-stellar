"use client";

import { useState, type FormEvent } from "react";
import { usePayoutLanguage } from "./payout-language";
import { type Directory } from "@/lib/stellar/network";

export type Contacts = Omit<Directory, "source">;

type Props = {
  progress: string;
  error: string;
  start: (contacts?: Contacts) => void;
};

export function ConnectTestnet({ progress, error, start }: Props) {
  const {t,label}=usePayoutLanguage();
  const [extension, setExtension] = useState(false);
  const busy = Boolean(progress);
  function requestWallet(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const value = (key: string) => String(data.get(key) ?? "").trim();
    start({ issuer: value("issuer"), an: value("an"), binh: value("binh") });
  }
  return <section className="screen">
    {!extension ? <>
      <h1>{t("Thử chi trả trên Stellar Testnet.","Try a payout on Stellar Testnet.")}</h1>
      <p>{t("Tạo ví nhóm có 1.000 DUSD, một đơn vị phát hành và hai người nhận. Bình có thể nhận tối đa 250 DUSD.","Create a team wallet with 1,000 DUSD, an issuer and two recipients. Bình can receive up to 250 DUSD.")}</p>
      <p>{t("Friendbot tạo bản ghi công khai trên Testnet. Token thử nghiệm không có giá trị tiền tệ. Khóa tạm thời mất khi bạn rời trang hoặc tải lại. Bạn sẽ kiểm tra cả hai khoản trước khi ký.","Setup creates public Testnet records using Friendbot. These tokens have no monetary value.\n        Temporary keys disappear when you leave or reload. You’ll review both payouts before signing.")}</p>
      <div className="actions">
        <button className="primary" disabled={busy} onClick={() => start()}>
          {busy ? t("Đang tạo ví…","Creating wallets…") : t("Tạo ví thử nghiệm","Create test wallets")}
        </button>
        <button className="secondary" disabled={busy} onClick={() => setExtension(true)}>{t("Dùng Varial","Use Varial")}</button>
      </div>
    </> : <>
      <h1>{t("Kết nối ví nhóm Testnet.","Connect a Testnet team wallet.")}</h1>
      <p>{t("Dùng Varial trên Stellar Testnet. Nhập ba địa chỉ G công khai đã kiểm tra. Chỉ hỗ trợ tài khoản một người ký và chuyển DUSD trực tiếp không kèm ghi chú.","Use Varial on Stellar Testnet. Enter three public G addresses you’ve verified.\n        Only single-signer accounts and direct DUSD payments without a memo are supported.")}</p>
      <form onSubmit={requestWallet} className="addresses" autoComplete="off">
        {(["issuer", "an", "binh"] as const).map((key,i) => <label className="field" key={key}>
          {[t("Đơn vị phát hành DUSD","DUSD issuer"), "An", "Bình"][i]}
          <input type="text" name={key} required pattern="G[A-Z2-7]{55}" spellCheck={false} maxLength={56}
            autoComplete="off" placeholder="G…" title={t("Nhập địa chỉ Stellar công khai gồm 56 ký tự, bắt đầu bằng G.","Enter a 56-character Stellar public address starting with G.")} disabled={busy} />
        </label>)}
        <div className="actions">
          <button type="submit" className="primary" disabled={busy}>{busy ? t("Đang kết nối…","Connecting…") : t("Kết nối Varial","Connect Varial")}</button>
          <button type="button" className="secondary" disabled={busy} onClick={() => setExtension(false)}>{t("Quay lại","Back")}</button>
        </div>
      </form>
    </>}
    {progress && <p role="status">{label(progress)}</p>}
    {error && <p role="alert" className="error">{label(error)}</p>}
  </section>;
}
