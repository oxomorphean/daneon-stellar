import { afterEach, describe, expect, it, vi } from "vitest";
import { Keypair } from "@stellar/stellar-sdk/base";
import { POST as canvasPost } from "@/app/api/canvas/route";
import { compose } from "@/lib/canvas/compose";
import type { CanvasEvent } from "@/lib/canvas/blocks";
import { TOKEN_ISSUERS, ISSUER } from "@/lib/market/types";
import {
  breaksAt,
  brief,
  hideAddresses,
  holdsAddress,
  loanHealth,
  maskAddresses,
  needsAddress,
  risks,
  walletSchema,
  worth,
  type Holding,
  type Wallet,
} from "@/lib/wallet/wallet";
import { getWallet } from "@/lib/wallet/server";

const other = Keypair.random().publicKey();

const hold = (
  code: string,
  issuer: string | null,
  value: string | null,
  extra: Partial<Holding> = {},
): Holding => ({
  code,
  issuer,
  balance: "100",
  locked: "0",
  value,
  frozen: false,
  clawback: false,
  ...extra,
});

const wallet = (extra: Partial<Wallet> = {}): Wallet =>
  walletSchema.parse({
    at: 1,
    ledger: 1,
    price: 0.1,
    spendable: "50",
    shared: false,
    holdings: [],
    pools: [],
    more: 0,
    blend: null,
    blendMissing: false,
    ...extra,
  });

const kinds = (w: Wallet) => risks(w).map((r) => r.kind);

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Addresses", () => {
  it("leave the text before the model sees it", () => {
    const names = new Map<string, string>(),
      name = (a: string) => names.get(a) ?? (names.set(a, "w" + (names.size + 1)), names.get(a)!);
    expect(hideAddresses("xem " + other + " rồi " + other.toLowerCase(), name)).toEqual({
      text: "xem w1 rồi w1",
      ids: ["w1"],
      wrong: false,
    });
    expect(hideAddresses("xem " + other.slice(0, 54), name)).toEqual({
      text: "xem ?",
      ids: [],
      wrong: true,
    });
    expect(hideAddresses("xem C" + other.slice(1), name).wrong).toBe(true);
    expect(maskAddresses("xem " + other)).toBe("xem " + other.slice(0, 4) + "…" + other.slice(-4));
    expect([holdsAddress("Thế chấp 10000 XLM"), holdsAddress("a " + other)]).toEqual([false, true]);
  });
  it("are refused by the AI route even if a page sends one", async () => {
    vi.stubEnv("DEEPSEEK_API_KEY", "unit");
    const fetcher = vi.fn();
    vi.stubGlobal("fetch", fetcher);
    const response = await canvasPost(
      new Request("http://127.0.0.1/api/canvas", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "http://127.0.0.1",
          Host: "127.0.0.1",
        },
        body: JSON.stringify({ text: "check " + other, locale: "en", turns: [], blocks: [] }),
      }),
    );
    expect(response.status).toBe(400);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("Risks", () => {
  // 10,000 XLM at 0.1 is 1,000. Collateral counts 75%, and debt is divided by 0.95.
  const blend = {
    partial: false,
    reserves: [
      {
        code: "USDC" as const,
        supplied: "0",
        backing: "0",
        debt: "570",
        collateral: 0.95,
        liability: 0.95,
      },
      {
        code: "XLM" as const,
        supplied: "10000",
        backing: "10000",
        debt: "0",
        collateral: 0.75,
        liability: 0.75,
      },
    ],
  };
  it("measure a loan by hand-worked numbers", () => {
    const w = wallet({ blend });
    expect(loanHealth(w)).toBeCloseTo(750 / 600, 9);
    expect(breaksAt(w)).toBeCloseTo(-20, 9);
    expect(loanHealth(w, breaksAt(w))).toBeCloseTo(1, 9);
    expect(worth(w)).toMatchObject({ assets: 1000, debt: 570, total: 430 });
    expect(worth(w, -20).total).toBeCloseTo(230, 9);
    expect(risks(w).find((r) => r.kind === "loan")).toMatchObject({ level: "watch" });
  });
  it("never state a health factor when part of the loan is unknown", () => {
    const w = wallet({ blend: { ...blend, partial: true } });
    expect([loanHealth(w), breaksAt(w)]).toEqual([undefined, undefined]);
    expect(kinds(w)).toContain("partial");
  });
  it("tell an official token from a copy", () => {
    expect(
      kinds(wallet({ holdings: [hold("USDC", ISSUER, "100"), hold("XLM", null, "20")] })),
    ).toEqual([]);
    expect(
      risks(wallet({ holdings: [hold("USDC", other, "100"), hold("XLM", other, null)] }))[0],
    ).toMatchObject({ kind: "lookalike", level: "high", codes: ["USDC", "XLM"] });
  });
  it("find thin markets, issuer powers and missing fees", () => {
    const w = wallet({
      spendable: "0.2",
      shared: true,
      holdings: [
        hold("SHX", TOKEN_ISSUERS.SHX, "900", { slip: 14, balance: "325000" }),
        hold("ABC", other, "200", { slip: 3, clawback: true, freezable: true }),
        hold("DEF", other, "100", { freezable: true, frozen: true }),
        hold("NOPE", other, null),
      ],
    });
    expect(kinds(w)).toEqual([
      "frozen",
      "slip",
      "slip",
      "stuck",
      "concentrated",
      "clawback",
      "freezable",
      "shared",
      "gas",
    ]);
    expect(risks(w)[1]).toMatchObject({ asset: "SHX", amount: 325_000, level: "high" });
    expect(risks(w)[2].asset).toBeUndefined();
  });
  it("ignore dust", () =>
    expect(kinds(wallet({ holdings: [hold("ABC", other, "0.01", { clawback: true })] }))).toEqual(
      [],
    ));
  it("reach the model without an address or an exact balance", () => {
    const sent = JSON.stringify(
      brief(
        "w1",
        wallet({
          holdings: [hold("SHX", TOKEN_ISSUERS.SHX, "1234.567", { balance: "98765.4321" })],
        }),
      ),
    );
    expect(sent).toContain('"size":1000');
    expect(sent).not.toMatch(/1234|98765|G[A-Z2-7]{20}/);
  });
});

describe("Reading an account", () => {
  const line = (code: string, issuer: string, balance: string, extra = {}) => ({
    balance,
    asset_type: code.length > 4 ? "credit_alphanum12" : "credit_alphanum4",
    asset_code: code,
    asset_issuer: issuer,
    selling_liabilities: "0.0000000",
    is_authorized: true,
    ...extra,
  });
  function horizon(address: string, balances: object[], status = 200) {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = new URL(input);
        calls.push(url.pathname + url.search);
        if (init?.method === "POST") return new Response("{}", { status: 503 });
        if (url.pathname === "/ledgers")
          return Response.json({
            _embedded: {
              records: [
                {
                  sequence: 9,
                  closed_at: new Date().toISOString(),
                  base_reserve_in_stroops: 5_000_000,
                },
              ],
            },
          });
        if (url.pathname === "/accounts/" + address)
          return status === 200
            ? Response.json({
                id: address,
                subentry_count: 2,
                thresholds: { low_threshold: 0, med_threshold: 2, high_threshold: 2 },
                signers: [
                  { key: address, weight: 2 },
                  { key: other, weight: 1 },
                ],
                balances,
              })
            : new Response("{}", { status });
        if (url.pathname.startsWith("/accounts/"))
          return Response.json({
            id: url.pathname.slice(10),
            home_domain: "x.io",
            flags: { auth_revocable: true },
          });
        const q = url.searchParams,
          code = q.get("source_asset_code"),
          size = Number(q.get("source_amount"));
        // DEEP loses a tenth when all of it is sold; NOPE has no route.
        const got =
          code === "NOPE" ? undefined : code === "DEEP" ? size * (size > 5 ? 0.9 : 1) : size * 0.1;
        return Response.json({
          _embedded: {
            records:
              got === undefined
                ? []
                : [
                    {
                      source_asset_type: q.get("source_asset_type"),
                      ...(code && {
                        source_asset_code: code,
                        source_asset_issuer: q.get("source_asset_issuer"),
                      }),
                      source_amount: q.get("source_amount"),
                      destination_asset_code: "USDC",
                      destination_asset_issuer: ISSUER,
                      destination_amount: got.toFixed(7),
                    },
                  ],
          },
        });
      }),
    );
    return calls;
  }
  it("values each holding at its own full size and keeps the reserve out of spendable XLM", async () => {
    const me = Keypair.random().publicKey();
    horizon(me, [
      line("DEEP", other, "100.0000000"),
      line("NOPE", other, "5.0000000"),
      line("ZERO", other, "0.0000000"),
      { balance: "52.0000000", asset_type: "native", selling_liabilities: "10.0000000" },
    ]);
    const w = await getWallet(me),
      deep = w.holdings.find((h) => h.code === "DEEP")!;
    expect(w.holdings.map((h) => [h.code, h.value])).toEqual([
      ["XLM", "5.2"],
      ["DEEP", "90"],
      ["NOPE", null],
    ]);
    expect(deep.slip).toBeCloseTo(10, 6);
    expect(deep.freezable).toBe(true);
    expect([w.spendable, w.price, w.shared]).toEqual(["40", 0.1, false]);
    // Blend was unreachable, which must not look like having no loan.
    expect([w.blend, w.blendMissing]).toEqual([null, true]);
  });
  it("explains an unknown account and refuses a mistyped one without a request", async () => {
    const me = Keypair.random().publicKey(),
      calls = horizon(me, [], 404);
    await expect(getWallet(me)).rejects.toThrow("not active on Stellar");
    calls.length = 0;
    expect(() => getWallet(me.slice(0, 55) + (me[55] === "A" ? "B" : "A"))).toThrow(
      "not a valid Stellar address",
    );
    expect(calls).toEqual([]);
  });
});

it("lets the model show only a wallet that was read", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        "data: " +
          JSON.stringify({
            choices: [
              {
                delta: {
                  content:
                    '{"say":"ok"}\n{"put":{"id":"a","type":"wallet","title":"A","wallet":"w1"}}\n{"put":{"id":"b","type":"wallet","title":"B","wallet":"w2"}}',
                },
              },
            ],
          }) +
          "\n\ndata: [DONE]\n\n",
      ),
  );
  vi.stubGlobal("fetch", fetcher);
  const out: CanvasEvent[] = [];
  for await (const e of compose(
    { text: "check w1", locale: "en", turns: [], blocks: [], wallets: [brief("w1", wallet())] },
    { url: "https://api.deepseek.com/v1/chat/completions", token: "unit", model: "m" },
    new AbortController().signal,
  ))
    out.push(e);
  expect(
    out.flatMap((e) => (e.type === "put" && e.block.type === "wallet" ? [e.block.wallet] : [])),
  ).not.toContain("w2");
  expect(String(fetcher.mock.calls[0][1]?.body)).toContain("WALLETS");
});

it("asks for an address instead of letting the model guess about an unseen wallet", async () => {
  const fetcher = vi.fn();
  vi.stubGlobal("fetch", fetcher);
  for (const text of [
    "Xem ví của tôi có an toàn không",
    "danh mục của mình rủi ro gì",
    "is my wallet safe?",
  ]) {
    const out: CanvasEvent[] = [];
    for await (const e of compose(
      { text, locale: "vi", turns: [], blocks: [], wallets: [] },
      { url: "https://api.deepseek.com/v1/chat/completions", token: "unit", model: "m" },
      new AbortController().signal,
    ))
      out.push(e);
    expect(
      out.map((e) => e.type),
      text,
    ).toEqual(["say", "done"]);
  }
  expect(fetcher).not.toHaveBeenCalled();
  expect(
    [
      "Ví tôi có 1000 USDC, chia an toàn",
      "ví dụ về vay thế chấp",
      "So sánh phí thoát AQUA, SHX",
      "ví Stellar là gì?",
    ].filter(needsAddress),
  ).toEqual([]);
});
