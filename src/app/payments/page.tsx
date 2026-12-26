"use client";

import { useState } from "react";
import Link from "next/link";
import { Brand, LanguageSelect } from "@/components/Brand";
import { useLanguage } from "@/lib/language";
import { Planner } from "@/components/Planner";
import { initialDraft } from "@/lib/payments/draft";
import { SAMPLE } from "@/lib/payments/sample";

export default function PaymentExample() {
  const {t}=useLanguage();
  const [draft, setDraft] = useState(initialDraft);
  return <>
    <Brand label={t("Dữ liệu mẫu","Sample data")} />
    <Planner view={SAMPLE} draft={draft} setDraft={setDraft} />
    <div className="board-return"><Link href="/">{t("Quay về sơ đồ chiến lược","Back to strategy builder")}</Link>
      <LanguageSelect/></div>
  </>;
}
