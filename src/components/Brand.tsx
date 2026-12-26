"use client";

import { useLanguage } from "@/lib/language";

export function LanguageSelect() {
  const {t,locale,setLocale} = useLanguage();
  return <select className="language-select" aria-label={t("Ngôn ngữ","Language")} value={locale}
    onChange={e=>setLocale(e.target.value==="vi" ? "vi" : "en")}>
    <option lang="vi" value="vi">Tiếng Việt</option>
    <option lang="en" value="en">English</option>
  </select>;
}

export function Brand({ label, language=false, children }: {
  label:React.ReactNode; language?:boolean; children?:React.ReactNode;
}) {
  return (
    <header className="brandbar">
      <span className="wordmark">
        <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
          <defs><linearGradient id="brand" x2="1" y2="1"><stop stopColor="#FF6A00"/><stop offset="1" stopColor="#FFBE0B"/></linearGradient></defs>
          <rect width="28" height="28" rx="9" fill="url(#brand)" />
          <path d="M8 20V8l12 12V8" fill="none" stroke="#1C1206" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
        DaNeon
      </span>
      <span className="brand-network">Stellar</span>
      <span className="network">{label}</span>
      {language && <LanguageSelect/>}
      {children}
    </header>
  );
}
