import { Workspace } from "@/components/Workspace";
import { strategyProviders } from "@/lib/strategy/providers";

export const dynamic = "force-dynamic";

export default function Home() {
  const {available,preferred} = strategyProviders();
  return <Workspace view="canvas" startWithMarket={process.env.DANEON_MARKETS !== "manual"}
    providers={available} preferred={preferred} />;
}
