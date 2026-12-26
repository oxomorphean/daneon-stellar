import { Brand, LanguageSelect } from "@/components/Brand";
import { Testnet } from "@/components/Testnet";

export const dynamic = "force-dynamic";
export const metadata = { title: "Stellar Testnet · DaNeon" };

export default function TestnetPage() {
  return <>
    <Brand label="Testnet" />
    <Testnet writesEnabled={process.env.DANEON_TESTNET_WRITES !== "off"} />
    <div className="board-return"><LanguageSelect/></div>
  </>;
}
