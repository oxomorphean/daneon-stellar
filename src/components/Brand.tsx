"use client";

import { useId } from "react";
import { useLanguage } from "@/lib/language";

export function LanguageSelect() {
  const { t, locale, setLocale } = useLanguage();
  return (
    <select
      className="language-select"
      aria-label={t("Ngôn ngữ", "Language")}
      value={locale}
      onChange={(e) => setLocale(e.target.value === "vi" ? "vi" : "en")}
    >
      <option lang="vi" value="vi">
        Tiếng Việt
      </option>
      <option lang="en" value="en">
        English
      </option>
    </select>
  );
}

export function Wordmark() {
  // Two of these can share a page, so the gradient belongs to each.
  const id = useId();
  return (
    <span className="wordmark">
      <svg aria-hidden="true" width="28" height="28" viewBox="0 0 28 28">
        <defs>
          <linearGradient id={id} x2="1" y2="1">
            <stop stopColor="#FF6A00" />
            <stop offset="1" stopColor="#FFBE0B" />
          </linearGradient>
        </defs>
        <rect width="28" height="28" rx="9" fill={"url(#" + id + ")"} />
        <path
          d="M8 20V8l12 12V8"
          fill="none"
          stroke="#1C1206"
          strokeWidth="2.8"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      DaNeon
    </span>
  );
}
