// Public Testnet transactions from 2026-12-23. Used only in verification tools, never loaded in the app.
// Sequence is the pre-payment sequence. Reserve is a local planning constraint and is not part of the XDR.
import { units } from "../src/lib/payments/amount";
import { STARTING_PLAN } from "../src/lib/payments/plan";
import type { Pending } from "../src/lib/stellar/receipt";

const terminal = {
  source: "GCX75V4XD5UVOQZGSDS2G6SUOUVZRYNBBJIWSEEGL5NEHFZ2XFVX2BVW",
  an: "GCLNBZQN6LOQCBZFQYMHXHKFRAOYESSWFY2NXF3U2UTC2MC3LZT7BUHD",
  binh: "GA77IUER5LCVU25B7G4Z4HHJBLSK2SRHAYGYM6226PNXF4FQ2FXBTJ4Y",
  issuer: "GDUEAWQGFRAMAEZG6QHFC76MBX2QMDBAS6V7B5APCGW57GEEYPRLB3SL",
};

const browser = {
  source: "GCQDRQAVRGZBRAE7YX5FZWDL4W3WO67Q6C6SMHXGP47D3R7VGGO7E6Z2",
  an: "GBOKJ37EJ5TJ5GAL46ZKJW5XNSK5DMNDVICUVBC6357QN5FOZPK4FC2Q",
  binh: "GC22MWZYBFONKDR2KTGOKIXWXVZC3EOI2CCXW6K7SKZ55QSOYMXW5EGE",
  issuer: "GCYRYO52F6GX4SKTM5SNUYA4554LQUHNH7WKJUAB3K6TYC44C3ICQ5RR",
};

const corrected = { ...STARTING_PLAN, binh: units("250") };

export const PUBLIC_RECORDS: (Pending & { ledger: number; status: "SUCCESS" | "FAILED" })[] = [
  {
    hash: "0e1d2621cb557577196775eab6c6645b93f6af58d943feb12e6e00bd987aac36",
    spec: {
      book: terminal,
      plan: STARTING_PLAN,
      sequence: 27461892041605120n,
      expires: 1797993627,
    },
    ledger: 6393971,
    status: "FAILED",
  },
  {
    hash: "08853e4285c6b07391fe96eca1b5a0f0a921ec365668c56ef0deae5c486fea9f",
    spec: { book: terminal, plan: corrected, sequence: 27461892041605121n, expires: 1797993692 },
    ledger: 6393973,
    status: "SUCCESS",
  },
  {
    hash: "96bfc2bfb23161a58f2782c4a49cec79b2c70e1d36f11eb8562492e7359d01d4",
    spec: { book: browser, plan: corrected, sequence: 27462751035064320n, expires: 1797994687 },
    ledger: 6394172,
    status: "SUCCESS",
  },
];
