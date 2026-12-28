"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { useLanguage } from "@/lib/language";
import { savedRuns } from "@/lib/settlement/runJournal";
import { tokenBlocks } from "./canvas/blocks";
import { Canvas } from "./canvas/Canvas";
import { useOpening } from "./canvas/scenes";
import { useCanvas } from "./canvas/useCanvas";
import { Drawer } from "./Drawer";
import { Shell } from "./Shell";
import { PortfolioPage } from "./trade/PortfolioPage";
import { AccountProvider, useAccount, type Signing } from "./wallet/Account";

type Options = { smart: boolean; startWithMarket: boolean };

export function Workspace({ signing, ...options }: Options & { signing: Signing }) {
  return (
    <AccountProvider signing={signing}>
      <Screen {...options} />
    </AccountProvider>
  );
}

/** One screen. The address only says whether the portfolio is open over it, so Back and reload agree. */
function Screen({ smart, startWithMarket }: Options) {
  const { t, locale } = useLanguage(),
    portfolio = usePathname() === "/portfolio",
    { positions } = useAccount();
  const context = () => ({
    ...(positions?.rows.length && { positions: positions.rows.slice(0, 6) }),
    ran: savedRuns
      .list()
      .filter((r) => r.receipts.length)
      .slice(0, 6)
      .map((r) => ({ id: r.id, done: r.receipts.length, total: r.nodes.length - 1 })),
  });
  const canvas = useCanvas({ smart, live: startWithMarket, context }),
    opening = useOpening(canvas, !portfolio);
  const go = (path: string) => {
      if (path !== window.location.pathname) window.history.pushState(null, "", path);
    },
    home = () => go("/"),
    openPortfolio = () => go("/portfolio");
  useEffect(() => {
    document.title = (portfolio ? t("Danh mục", "Portfolio") : "AI") + " · DaNeon";
  }, [portfolio, t, locale]);
  return (
    <Shell canvas={canvas} opening={opening} home={home} openPortfolio={openPortfolio}>
      <Canvas canvas={canvas} opening={opening} openPortfolio={openPortfolio} />
      {portfolio && (
        <Drawer label={t("Danh mục", "Portfolio")} close={home}>
          <PortfolioPage
            canvas={canvas}
            open={(code) => {
              home();
              canvas.add(...tokenBlocks(code, t));
            }}
            toCanvas={home}
          />
        </Drawer>
      )}
    </Shell>
  );
}
