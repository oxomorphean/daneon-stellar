import { TOKEN_ISSUERS, ISSUER } from "../market/types";

export type Group = "major" | "defi" | "stable" | "yield";
type Info = { name: string; issuer: string | null; group: Group };

const ultra = "Ultra Capital",
  etherfuse = "GCRYUGD5NVARGXT56XEZI5CIFCQETYHAPQQTHO2O3IQZTHDH4LATMYWC";

/** Tokens the app lists. Issuers were matched with the home domain on each account, except VELO and BLND, which set none. */
export const TOKENS = {
  XLM: { name: "Stellar Lumens", issuer: null, group: "major" },
  USDC: { name: "USD Coin, Circle", issuer: ISSUER, group: "stable" },
  BTC: {
    name: "Bitcoin, " + ultra,
    issuer: "GDPJALI4AZKUU2W426U5WKMAT6CN3AJRPIIRYR2YM54TL2GDWO5O2MZM",
    group: "major",
  },
  ETH: {
    name: "Ether, " + ultra,
    issuer: "GBFXOHVAS43OIWNIO7XLRJAHT3BICFEIKOJLZVXNT572MISM4CMGSOCC",
    group: "major",
  },
  AQUA: { name: "Aquarius", issuer: TOKEN_ISSUERS.AQUA, group: "defi" },
  SHX: { name: "Stronghold", issuer: TOKEN_ISSUERS.SHX, group: "defi" },
  VELO: {
    name: "Velo",
    issuer: "GDM4RQUQQUVSKQA7S6EM7XBZP3FCGH4Q7CL6TABQ7B2BEJ5ERARM2M5M",
    group: "defi",
  },
  BLND: {
    name: "Blend",
    issuer: "GDJEHTBE6ZHUXSWFI642DCGLUOECLHPF3KSXHPXTSTJ7E3JF6MQ5EZYY",
    group: "defi",
  },
  XRF: {
    name: "Reflector",
    issuer: "GCHI6I3X62ND5XUMWINNNKXS2HPYZWKFQBZZYBSMHJ4MIP2XJXSZTXRF",
    group: "defi",
  },
  yXLM: {
    name: "XLM, " + ultra,
    issuer: "GARDNV3Q7YGT4AKSDF25LT32YSCCW4EV22Y2TV3I2PU2MMXJTEDL5T55",
    group: "defi",
  },
  yBTC: { name: "yBTC, " + ultra, issuer: TOKEN_ISSUERS.yBTC, group: "major" },
  EURC: { name: "Euro Coin, Circle", issuer: TOKEN_ISSUERS.EURC, group: "stable" },
  PYUSD: {
    name: "PayPal USD, Paxos",
    issuer: "GDQE7IXJ4HUHV6RQHIUPRJSEZE4DRS5WY577O2FY6YQ5LVWZ7JZTU2V5",
    group: "stable",
  },
  USDZ: {
    name: "zeam USD",
    issuer: "GAKTLPC4ZV37SSCITQ5IS5AQ4WPF4CF4VZJQPPAROSGXMYOATF5U6XPR",
    group: "stable",
  },
  USDGLO: {
    name: "Glo Dollar",
    issuer: "GBBS25EGYQPGEZCGCFBKG4OAGFXU6DSOQBGTHELLJT3HZXZJ34HWS6XV",
    group: "stable",
  },
  yUSDC: {
    name: "USDC, " + ultra,
    issuer: "GDGTVWSM4MGS4T7Z6W4RPWOCHE2I6RDFCIFZGS3DOA63LWQTRNZNTTFF",
    group: "stable",
  },
  USDY: {
    name: "Ondo US Dollar Yield",
    issuer: "GAJMPX5NBOG6TQFPQGRABJEEB2YE7RFRLUKJDZAZGAD5GFX4J7TADAZ6",
    group: "yield",
  },
  USTRY: { name: "US Treasury, Etherfuse", issuer: etherfuse, group: "yield" },
  CETES: { name: "Mexico CETES, Etherfuse", issuer: etherfuse, group: "yield" },
  TESOURO: { name: "Brazil Tesouro, Etherfuse", issuer: etherfuse, group: "yield" },
} as const satisfies Record<string, Info>;

export type Token = keyof typeof TOKENS;
export const tokens = Object.keys(TOKENS) as [Token, ...Token[]];
/** Everything with a USDC price of its own. */
export const listed = tokens.filter((t) => t !== "USDC") as [Token, ...Token[]];
export const isToken = (code: string): code is Token => Object.hasOwn(TOKENS, code);

/** Finds a token however the letters are typed. */
export const findToken = (code: string) =>
  tokens.find((t) => t.toLowerCase() === code.toLowerCase());
