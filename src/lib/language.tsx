"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";

export type Locale = "vi" | "en";
export type Translate = (vi:string, en:string) => string;
type Language = {locale:Locale; setLocale:(value:Locale)=>void; t:Translate};
const LanguageContext = createContext<Language | null>(null);

// Keep the DaNeon language API. The Stellar preference is isolated from
// other DaNeon apps and available on the server for the first render.
export function LanguageProvider({initial,children}:{initial:Locale;children:ReactNode}) {
  const [locale,select] = useState<Locale>(initial);
  const t:Translate = (vi,en) => locale === "vi" ? vi : en;
  function setLocale(value:Locale) {
    select(value);
    document.cookie = "daneon_stellar_lang=" + value + "; Path=/; Max-Age=31536000; SameSite=Lax" +
      (location.protocol === "https:" ? "; Secure" : "");
  }
  useEffect(() => {
    document.documentElement.lang = locale;
    document.title = locale === "vi" ? "DaNeon · Sơ đồ chiến lược Stellar" : "DaNeon · Stellar strategy builder";
  },[locale]);
  return <LanguageContext.Provider value={{locale,setLocale,t}}>{children}</LanguageContext.Provider>;
}

export function useLanguage() {
  const context = useContext(LanguageContext);
  if (!context) throw new Error("LanguageProvider is required.");
  return context;
}
