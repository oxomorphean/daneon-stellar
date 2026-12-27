import type { Metadata } from "next";
import { cookies, headers } from "next/headers";
import { LanguageProvider } from "@/lib/language";
import "@fontsource-variable/inter";
import "./globals.css";
import "./flow.css";
import "./testnet.css";
import "./strategy.css";
import "./market.css";
import "./workspace.css";
import "./demo.css";
import "./product.css";
import "./theme.css";
import "./stage.css";
import "./room.css";
import "./forecast.css";
import "./exit.css";
import "./canvas.css";
import "./trade.css";
import "./strat.css";

export const metadata: Metadata = {
  title: "DaNeon",
  description: "Ask about Stellar DeFi and get a working interface for the answer.",
};

export default async function RootLayout({ children }: { children: React.ReactNode }) {
  const saved = (await cookies()).get("daneon_stellar_lang")?.value;
  const preferred = saved === "vi" || saved === "en" ? saved : process.env.DANEON_DEFAULT_LOCALE;
  const locale = preferred === "vi" || preferred === "en" ? preferred :
    (await headers()).get("accept-language")?.startsWith("en") ? "en" : "vi";
  return <html lang={locale}><body><LanguageProvider initial={locale}>
    <main className="layout">{children}</main>
  </LanguageProvider></body></html>;
}
