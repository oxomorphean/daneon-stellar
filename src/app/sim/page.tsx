import { Workspace } from "@/components/Workspace";
import { strategyProviders } from "@/lib/strategy/providers";

export const dynamic = "force-dynamic";

export default function Simulation() {
  const {available,preferred} = strategyProviders();
  return <Workspace view="sim" startWithMarket={process.env.DANEON_MARKETS !== "manual"}
    providers={available} preferred={preferred} />;
}
