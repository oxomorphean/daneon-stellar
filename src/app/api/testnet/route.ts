import { StrKey } from "@stellar/stellar-sdk/base";

/** Blend’s Testnet USDC, so one token can be lent, borrowed and swapped. */
const BLEND_USDC = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";
export const dynamic = "force-dynamic";

export function GET() {
  const issuer = process.env.DANEON_TESTNET_USDC_ISSUER?.trim() || BLEND_USDC;
  const enabled =
    StrKey.isValidEd25519PublicKey(issuer) &&
    process.env.DANEON_TESTNET_WRITES !== "off" &&
    process.env.DANEON_SETTLEMENT !== "rehearsal";
  return Response.json(
    { enabled, issuer: enabled ? issuer : undefined },
    { headers: { "Cache-Control": "no-store" } },
  );
}
