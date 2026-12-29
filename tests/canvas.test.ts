import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST } from "@/app/api/canvas/route";
import {
  askSchema,
  assumes,
  checkBlock,
  checkWords,
  holdsSecret,
  pricedIn,
  sampleReadings,
  toolEnv,
  formulas,
  type Ask,
  type Block,
  type BlockOf,
  type CanvasEvent,
  tongue,
} from "@/lib/canvas/blocks";
import { compose, objects } from "@/lib/canvas/compose";
import { offline } from "@/components/canvas/Chat";
import { followUps } from "@/components/canvas/followUps";
import { scenes, script } from "@/components/canvas/scenes";
import { parse } from "@/lib/canvas/expr";
import { composeLocally } from "@/lib/canvas/local";

const loan = { id: "loan", type: "loan", title: "Loan", xlm: 10000, ltv: 40 };

const tool = {
  id: "dca",
  type: "tool",
  title: "DCA",
  inputs: [
    { key: "weekly", label: "Weekly", value: 50, min: 5, max: 500, unit: "USDC" },
    { key: "price", label: "Price", value: "xlm_price", min: 0.01, max: 1, unit: "USDC" },
  ],
  outputs: [{ label: "Bought", expr: "weekly*26/price", unit: "XLM" }],
  plot: { x: "price", expr: "weekly*26/price", label: "Bought", unit: "XLM" },
};

/** The opening strategy with a hedge. */
const basket = () =>
  scenes((_, en) => en)
    .flatMap((s) => s.blocks)
    .find((b) => b.id === "ex_basket")!;

describe("Formulas from the model", () => {
  const run = (source: string, env = { a: 2, b: 3 }) => parse(source, new Set(["a", "b"]))(env);
  it("follows ordinary precedence", () => {
    expect(run("1+a*b")).toBe(7);
    expect(run("(1+a)*b")).toBe(9);
    expect(run("2^3^2")).toBe(512);
    expect(run("-a^2")).toBe(-4);
    expect(run("a*-b")).toBe(-6);
    expect(run("10-4-3")).toBe(3);
    expect(run("if(a>b,1,max(a,b,9))")).toBe(9);
    expect(run("100*(1+0.12/12)^12-100")).toBeCloseTo(12.6825, 4);
  });
  it("accepts arithmetic only", () => {
    for (const bad of [
      "process",
      "a.b",
      "a[0]",
      "fetch(1)",
      "constructor(1)",
      "toString(1)",
      "__proto__",
      "a=>1",
      "1;2",
      "a b",
      "(a",
      "min()",
      "pow(1)",
      "",
      "`x`",
      "a".repeat(300),
      "(".repeat(60) + "1" + ")".repeat(60),
    ])
      expect(() => run(bad), bad).toThrow();
  });
});

describe("Blocks", () => {
  it("fills what the model may leave out and refuses what does not fit", () => {
    expect(checkBlock(loan)).toMatchObject({
      use: "keep",
      loops: 1,
      days: 30,
      shock: -30,
      controls: ["shock", "ltv"],
      wide: false,
    });
    for (const bad of [
      { ...loan, html: "<b>" },
      { ...loan, ltv: 140 },
      { ...loan, type: "iframe" },
      { ...loan, id: "A b" },
      { id: "x", type: "exit", title: "x", asset: "DOGE", amount: 5 },
      {
        id: "p",
        type: "plan",
        title: "p",
        capital: "100",
        asset: "USDC",
        steps: [{ kind: "lend", size: "140%", target: "Blend" }],
      },
    ])
      expect(() => checkBlock(bad)).toThrow();
  });
  it("starts a tool from the live price and rejects formulas that do not work", () => {
    const block = checkBlock(tool) as BlockOf<"tool">;
    expect(formulas(block)[0](toolEnv(block, { ...sampleReadings, xlm_price: 0.13 }))).toBeCloseTo(
      10_000,
    );
    for (const patch of [
      { outputs: [{ label: "x", expr: "weekly/0", unit: "" }] },
      { outputs: [{ label: "x", expr: "other*2", unit: "" }] },
      { plot: { ...tool.plot, x: "nope" } },
      { inputs: [tool.inputs[0], { ...tool.inputs[0] }] },
      { inputs: [{ ...tool.inputs[0], value: 1000 }, tool.inputs[1]] },
      { inputs: [{ ...tool.inputs[0], key: "xlm_price" }, tool.inputs[1]] },
    ])
      expect(() => checkBlock({ ...tool, ...patch })).toThrow();
  });
  it("reads the live price of any listed token, and knows which ones", () => {
    const block = checkBlock({
      ...tool,
      inputs: [
        { key: "held", label: "BTC held", value: 0.5, min: 0, max: 10, unit: "BTC" },
        {
          key: "btc_price",
          label: "BTC price",
          value: "btc_price",
          min: 1,
          max: 1e6,
          unit: "USDC",
        },
      ],
      outputs: [{ label: "In ETH", expr: "held*btc_price/eth_price", unit: "ETH" }],
      plot: undefined,
    }) as BlockOf<"tool">;
    expect(pricedIn(block)).toEqual(["BTC", "ETH"]);
    const now = {
      ...sampleReadings,
      desk: { ...sampleReadings.desk, prices: { BTC: 50_000, ETH: 2000 } },
    };
    expect(formulas(block)[0](toolEnv(block, now))).toBe(12.5);
  });
  it("sends back a price, a rate or a formula from memory", () => {
    const calc = (input: object, outputs: object[] = [{ label: "Out", expr: "weekly*26" }]) =>
        ({
          ...checkBlock(tool),
          title: "Calc",
          inputs: [
            { key: "weekly", label: "Weekly", value: 50, min: 1, max: 500, unit: "USDC" },
            { min: 0, max: 1e6, unit: "USDC", ...input },
          ],
          outputs: outputs.map((o) => ({ unit: "", ...o })),
          plot: undefined,
        }) as Block,
      check = (block: Block, words: string, before?: Block) => () =>
        checkWords(block, words, "vi", before);
    const price = calc({ key: "gia", label: "Giá mua", value: 60_000 });
    expect(check(price, "Hòa vốn khi mua BTC")).toThrow("btc_price");
    expect(check(price, "Tôi mua BTC lúc 60,000")).not.toThrow();
    expect(check(price, "tăng phí", price)).not.toThrow();
    expect(
      check(calc({ key: "goal", label: "Giá mục tiêu", value: 60_000 }), "Hòa vốn BTC"),
    ).not.toThrow();
    expect(
      check(calc({ key: "worth", label: "Giá trị BTC", value: 60_000 }), "Lãi BTC"),
    ).not.toThrow();
    expect(
      check(calc({ key: "fx", label: "Tỷ giá EUR/USD", value: 1.08 }), "EURC lệch bao nhiêu?"),
    ).toThrow("exchange rate");
    expect(
      check(calc({ key: "x", label: "Ngưỡng thanh lý", value: 80 }), "Health factor là gì?"),
    ).toThrow("loan block");
    const lost = (expr: string) =>
      check(
        calc({ key: "m", label: "Price move", value: 20, min: -90, max: 300, unit: "%" }, [
          { label: "Impermanent loss", expr },
        ]),
        "What is impermanent loss?",
      );
    expect(lost("(2*sqrt(1+m/100)/(1+m/100)-1)*100")).toThrow("2+m/100");
    expect(lost("(2*sqrt(1+m/100)/(2+m/100)-1)*100")).not.toThrow();
    expect(lost("weekly*(1-2*sqrt(1+m/100)/(2+m/100))")).not.toThrow();
  });
  it("counts an order in what the person counted", () => {
    const ticket = (patch: object) =>
      checkBlock({ id: "t", type: "swap", title: "Lệnh", asset: "AQUA", amount: 5000, ...patch });
    const buy = checkWords(ticket({}), "Mua 5,000 AQUA", "vi");
    expect(buy).toMatchObject({ want: 5000 });
    expect(checkWords(ticket({}), "Mua AQUA bằng 5,000 USDC", "vi")).not.toHaveProperty("want");
    // What was wanted stays through an edit that is about something else, and goes once USDC is named.
    expect(checkWords(buy, "trả bằng XLM", "vi", buy)).toMatchObject({ want: 5000 });
    expect(
      checkWords({ ...buy, amount: 50 } as Block, "thôi mua 50 USDC", "vi", buy),
    ).not.toHaveProperty("want");
    expect(() =>
      checkWords(ticket({ side: "sell", asset: "XLM", amount: 1000 }), "Bán 1000 USDC XLM", "vi"),
    ).toThrow("exit block");
    expect(
      checkWords(
        ticket({ side: "sell", asset: "XLM", amount: 1000 }),
        "đổi 1000 XLM sang USDC",
        "vi",
      ),
    ).toMatchObject({ amount: 1000 });
  });
  it("sends back a strategy that is not what the sentence asked for", () => {
    const start = (patch: object) =>
        checkBlock({
          id: "s",
          type: "strategy",
          title: "Plan",
          amount: 2000,
          asset: "XLM",
          ...patch,
        }),
      loop = (share: number, title = "Long XLM") =>
        start({
          title,
          legs: [
            ["s1", "supply", "wallet", 100],
            ["b1", "borrow", "s1", share],
            ["x1", "buy", "b1", 100],
            ["s2", "supply", "x1", 100],
            ["b2", "borrow", "s2", share],
            ["x2", "buy", "b2", 100],
          ].map(([id, kind, from, n]) => ({ id, kind, from: [{ id: from, share: n }] })),
        }),
      check = (block: Block, words: string) => () => checkWords(block, words, "vi");
    expect(check(loop(45), "Long XLM x2 với 2,000 XLM")).toThrow("1.65");
    expect(check(loop(62), "Long XLM x2 với 2,000 XLM")).not.toThrow();
    expect(check(loop(62, "Long XLM 3x"), "Long XLM 3x with 2,000 XLM")).toThrow("out of reach");
    expect(check(loop(62), "Long XLM 3x with 2,000 XLM")).not.toThrow();
    const weekly = (amount: number) =>
      start({
        asset: "USDC",
        amount,
        legs: [
          { id: "d", kind: "dca", from: [{ id: "wallet", share: 100 }], to: "BTC", times: 26 },
        ],
      });
    expect(check(weekly(100), "DCA 100 USDC mỗi tuần vào BTC trong 6 tháng")).toThrow(
      "whole budget",
    );
    expect(check(weekly(2600), "DCA 100 USDC mỗi tuần vào BTC trong 6 tháng")).not.toThrow();
    const held = start({
      amount: 10_000,
      legs: [{ id: "h", kind: "keep", from: [{ id: "wallet", share: 100 }] }],
    });
    expect(check(held, "XLM lên 0.5 thì 10,000 XLM đáng bao nhiêu?")).toThrow("target price");
    expect(check({ ...held, shock: 20 } as Block, "XLM lên 20% thì sao?")).not.toThrow();
  });
  it("compares only what was asked about", () => {
    const all = checkBlock({
      id: "c",
      type: "compare",
      title: "Exit cost",
      assets: ["USDY", "USTRY"],
      amount: 10_000,
    });
    expect(() => checkWords(all, "Where do I get the best price for 10,000 USDY?", "en")).toThrow(
      "USDY alone",
    );
    expect(() => checkWords(all, "How does USDY compare with the others?", "en")).not.toThrow();
  });
  it("marks figures the person never gave", () => {
    const block = checkBlock(loan);
    expect(assumes(block, "Thế chấp 10k XLM, vay 40%, giá rơi 30%")).toBe(false);
    expect(assumes(block, "Thế chấp 10k XLM thì sao")).toBe(true);
    expect(assumes(checkBlock({ ...loan, ltv: 55 }), "vay 55%", block)).toBe(false);
    expect(assumes(checkBlock({ id: "r", type: "rates", title: "Blend" }), "")).toBe(false);
  });
  it("answers three kinds of question without a model", () => {
    expect(composeLocally("Thế chấp 10000 XLM, vay 40%, giá rơi 30% thì sao?", true)).toMatchObject(
      { type: "loan", xlm: 10000, ltv: 40, shock: -30 },
    );
    expect(composeLocally("Mua 5000 USDC SHX rồi bán lại thì mất bao nhiêu?", true)).toMatchObject({
      type: "exit",
      asset: "SHX",
      amount: 5000,
      unit: "USDC",
    });
    expect(composeLocally("Thoát 200,000 AQUA, lỗ tối đa 1%", true)).toMatchObject({
      type: "exit",
      asset: "AQUA",
      amount: 200_000,
      unit: "token",
      limit: 1,
    });
    expect(
      composeLocally(
        "Có 1000 USDC, gửi 60% vào Blend, đổi 25% sang XLM và giữ phần còn lại.",
        true,
      ),
    ).toMatchObject({ type: "strategy", amount: 1000, asset: "USDC" });
    expect(composeLocally("xin chào", true)).toBeUndefined();
  });
  it("recognizes secrets", () => {
    expect(holdsSecret("key S" + "A".repeat(55))).toBe(true);
    expect(
      holdsSecret(
        "my recovery phrase: abandon ability able about above absent absorb abstract absurd abuse access accident",
      ),
    ).toBe(true);
    expect(holdsSecret("Thế chấp 10000 XLM, vay 40% trên Blend rồi mua thêm")).toBe(false);
  });
});

describe("Composing with DeepSeek", () => {
  const config = {
    url: "https://api.deepseek.com/v1/chat/completions",
    token: "unit",
    model: "deepseek-flash",
  };
  const ask: Ask = { text: "hello", locale: "en", turns: [], blocks: [], wallets: [] };
  const lines = (...objects: unknown[]) =>
    objects.map((o) => (typeof o === "string" ? o : JSON.stringify(o))).join("\n");
  // Cut into odd pieces, as a real stream is.
  function reply(text: string) {
    const encoder = new TextEncoder(),
      pieces = text.match(/[\s\S]{1,17}/g) ?? [];
    const whole =
        pieces
          .map(
            (content) => "data: " + JSON.stringify({ choices: [{ delta: { content } }] }) + "\n\n",
          )
          .join("") + "data: [DONE]\n\n",
      bytes = encoder.encode(whole);
    return new Response(
      new ReadableStream({
        start(c) {
          for (let i = 0; i < bytes.length; i += 41) c.enqueue(bytes.slice(i, i + 41));
          c.close();
        },
      }),
    );
  }
  async function run(input: Ask, ...replies: string[]) {
    const fetcher = vi.fn<typeof fetch>();
    for (const text of replies) fetcher.mockResolvedValueOnce(reply(text));
    vi.stubGlobal("fetch", fetcher);
    const out: CanvasEvent[] = [];
    for await (const event of compose(input, config, new AbortController().signal)) out.push(event);
    return {
      out,
      fetcher,
      sent: (i: number) =>
        JSON.parse(String(fetcher.mock.calls[i][1]!.body)) as { messages: { content: string }[] },
    };
  }
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("answers a sale of nothing itself, without asking the model", async () => {
    const zero = await run({
      ...ask,
      text: "Exit 0 USDY, 1% loss at most",
      positions: [{ kind: "debt", coin: "XLM", amount: "2.5" }],
    });
    expect(zero.out).toEqual([
      { type: "say", text: "The amount to sell must be above 0." },
      { type: "done" },
    ]);
    const most = await run({ ...ask, locale: "vi", text: "Thoát 999999999999999 USDY" });
    expect(most.out[0]).toEqual({ type: "say", text: "Mỗi lần bán tối đa 1 tỷ token." });
    expect(zero.fetcher).not.toHaveBeenCalled();
    expect(most.fetcher).not.toHaveBeenCalled();
  });
  it("counts a scale written out as a figure the person gave", () => {
    const sale = (amount: number) =>
      checkBlock({
        id: "out",
        type: "exit",
        title: "Exit",
        wide: true,
        asset: "USDY",
        amount,
        unit: "token",
        limit: 1,
      });
    for (const [words, n] of [
      ["Thoát 1 tỷ USDY", 1e9],
      ["bán 2 triệu USDY", 2e6],
      ["bán 20 nghìn USDY", 2e4],
      ["Exit 3 million USDY", 3e6],
      ["Thoát 10,000 USDY", 1e4],
    ] as const)
      expect(assumes(sale(n), words)).toBe(false);
    expect(assumes(sale(1000), "bán hết USDY của tôi")).toBe(true);
  });
  it("answers in the language of the request, whatever the page is in", async () => {
    for (const words of [
      "what is the safest way to earn on 2000 USDC?",
      "make me some money",
      "Exit 10k USDY, 1% loss at most",
      "make it 25%",
    ])
      expect(tongue(words, "vi")).toBe("en");
    for (const words of [
      "Hedge XLM giúp tôi",
      "ban het SHX cua toi",
      "the chap 10000 XLM vay 40%, giu lai tien",
    ])
      expect(tongue(words, "en")).toBe("vi");
    for (const words of ["hedge XLM", "the chap 10000 XLM", "can to"]) {
      expect(tongue(words, "vi")).toBe("vi");
      expect(tongue(words, "en")).toBe("en");
    }
    const { sent } = await run(
      { ...ask, locale: "vi", text: "what is the safest way to earn on 2000 USDC?" },
      lines({ say: "Most is lent on Blend." }),
    );
    expect(sent(0).messages.at(-1)!.content).toMatch(/^LANG en\n/);
    // A board in the other language would pull the reply towards it.
    expect(sent(0).messages.at(-1)!.content).not.toContain("This request is in");
    const mixed = await run(
      {
        ...ask,
        locale: "vi",
        text: "what is the safest way to earn on 2000 USDC?",
        blocks: [{ ...basket(), title: "Hedge túi XLM" }],
      },
      lines({ say: "Most is lent on Blend." }),
    );
    expect(mixed.sent(0).messages.at(-1)!.content).toContain(
      "This request is in English, so SAY is too.\nwhat is",
    );
  });
  it("passes an adopted opening strategy and anonymised positions to an edit", async () => {
    const block = basket();
    const input = askSchema.parse({
      ...ask,
      text: "Halve this hedge",
      blocks: [block],
      positions: [{ kind: "debt", coin: "USDC", amount: "2.5" }],
      ran: [{ id: block.id, done: 1, total: 7 }],
    });
    const { sent } = await run(input, lines({ say: "Adjust the hedge." }, { put: block }));
    const text = sent(0).messages.at(-1)!.content;
    expect(text).toContain("CANVAS " + JSON.stringify([block]));
    expect(text).toContain("POSITIONS " + JSON.stringify(input.positions));
    expect(text).toContain("RAN " + JSON.stringify(input.ran));
    for (const positions of [
      [{ ...input.positions![0], address: "x" }],
      Array(7).fill(input.positions![0]),
      [{ kind: "debt", coin: "XLM", amount: "1e4" }],
    ])
      expect(askSchema.safeParse({ ...input, positions }).success).toBe(false);
    expect(askSchema.safeParse({ ...input, ran: [{ id: "x", done: 2, total: 1 }] }).success).toBe(
      false,
    );
  });
  it("drops numeric claims and constant outputs without discarding the working tool", async () => {
    for (const say of [
      "XLM costs 0.45 USDC",
      "Lãi suất là 8%",
      "I closed your position.",
      "Lãi suất tám phần trăm",
    ]) {
      const { out } = await run(
        ask,
        lines(
          { say },
          {
            put: {
              ...tool,
              outputs: [
                ...tool.outputs,
                { label: "Price", expr: "42" },
                { label: "APR", expr: "weekly*0+8" },
              ],
            },
          },
          { put: loan },
        ),
      );
      expect(out.some((e) => e.type === "say")).toBe(false);
      expect(out.filter((e) => e.type === "put")).toMatchObject([
        { block: { outputs: tool.outputs } },
        { block: { id: "loan" } },
      ]);
    }
  });

  it("lets the model repeat the person's own figures and nothing else", async () => {
    const own = { ...ask, text: "Thế chấp 10000 XLM, vay 40%" };
    const said = async (say: string) =>
      (await run(own, lines({ say }, { put: loan }))).out.some((e) => e.type === "say");
    expect(await said("Vay 40% trên 10000 XLM qua Blend.")).toBe(true);
    expect(await said("Vay USDC trên Blend, giữ phần còn lại.")).toBe(true);
    expect(await said("So theo % thay đổi từ cùng một mốc.")).toBe(true);
    expect(await said("Vay 45% trên 10000 XLM.")).toBe(false);
    expect(await said("Đã ký 10000 XLM.")).toBe(false);
  });

  it("holds the sentence against the blocks that came", async () => {
    const legs = (...kinds: [string, string, string, number, string?][]) =>
      kinds.map(([id, kind, from, share, to]) => ({
        id,
        kind,
        from: [{ id: from, share }],
        ...(to && { to }),
      }));
    const plan = {
      id: "plan",
      type: "strategy",
      title: "Vay mua BTC",
      amount: 10_000,
      asset: "XLM",
      legs: legs(
        ["lend", "supply", "wallet", 100],
        ["loan", "borrow", "lend", 40],
        ["btc", "buy", "loan", 100, "BTC"],
      ),
    };
    const said = async (text: string, say: string, ...blocks: unknown[]) =>
      (
        await run({ ...ask, locale: "vi", text }, lines(...blocks.map((put) => ({ put })), { say }))
      ).out.flatMap((e) => (e.type === "say" ? [e.text] : []));
    const borrow = "Thế chấp 10,000 XLM, vay 40% rồi mua BTC";
    // Every XLM is lent, so nothing is left to keep.
    expect(await said(borrow, "Vay USDC mua BTC, phần còn lại giữ.", plan)).toEqual([]);
    expect(await said(borrow, "Vay USDC mua BTC.", plan)).toHaveLength(1);
    const kept = {
      ...plan,
      legs: [
        ...plan.legs.map((l) =>
          l.id === "lend" ? { ...l, from: [{ id: "wallet", share: 70 }] } : l,
        ),
        ...legs(["cash", "keep", "wallet", 30]),
      ],
    };
    expect(await said(borrow, "Vay USDC mua BTC, phần còn lại giữ.", kept)).toHaveLength(1);
    // A figure set in a block is no claim, one that is nowhere is.
    expect(await said("an toàn hơn", "Vay còn 40%, giữ 30% trong ví.", kept)).toHaveLength(1);
    expect(await said("an toàn hơn", "Vay còn 40%, lãi 12%.", kept)).toEqual([]);
    const sale = { id: "out", type: "exit", title: "Thoát USDY", asset: "USDY", amount: 10_000 };
    expect(await said("Bán 10,000 USDY", "Các cỡ bán của 10,000 USDC.", sale)).toEqual([]);
    expect(
      await said(
        "USDY có pool không? Bán 10,000 USDY",
        "USDY không có pool nào trong danh sách.",
        sale,
      ),
    ).toEqual([]);
    // Nothing to show and nothing true to say still gets an answer.
    expect(await said("Tạo LP USDY/XLM", "USDY không có pool nào.")).toEqual([
      "Chưa dựng được yêu cầu này ở đây.",
    ]);
    const { out } = await run(
      { ...ask, text: "make it safer" },
      lines({ put: loan }, { say: "Giảm mức vay." }),
    );
    expect(out.map((e) => e.type)).toEqual(["start", "put", "done"]);
  });
  it("lets a refusal stand when its block was refused too", async () => {
    const short = {
        ...basket(),
        id: "short",
        view: "down",
        legs: [{ id: "keep", kind: "keep", from: [{ id: "wallet", share: 100 }] }],
      },
      answer = lines({ put: short }, { say: "Only XLM can be shorted here." });
    const { out } = await run({ ...ask, text: "Short BTC with 1000 USDC" }, answer, answer);
    expect(out.filter((e) => e.type !== "start")).toEqual([
      { type: "say", text: "Only XLM can be shorted here." },
      { type: "done" },
    ]);
  });
  it("reads objects out of text that is still arriving", () => {
    const reader = objects();
    expect(reader.push('```json\n{"say":"a } \\" {"}')).toEqual(['{"say":"a } \\" {"}']);
    expect(reader.push('\n{"put":{"a"')).toEqual([]);
    expect(reader.push(":1}}")).toEqual(['{"put":{"a":1}}']);
  });
  it("announces a block, checks it, then sends it", async () => {
    const { out, fetcher } = await run(
      ask,
      lines({ say: "Pull the price down." }, { put: loan }, { put: tool }),
    );
    expect(out.map((e) => e.type)).toEqual(["start", "put", "start", "put", "say", "done"]);
    expect(out[1]).toMatchObject({ block: { id: "loan", days: 30 } });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
  it("reports a refused block instead of only talking about it", async () => {
    const other = {
        id: "x",
        type: "exit",
        title: "Exit",
        asset: "AQUA",
        amount: 50_000,
        unit: "token",
        limit: 1,
      },
      input = { ...ask, text: "I hold 50,000 USTRY, get me out" };
    await expect(
      run(
        input,
        lines({ say: "Exit cost of the position." }, { put: other }),
        lines({ put: other }),
      ),
    ).rejects.toThrow("AI could not build this");
    const { out } = await run(
      input,
      lines({ say: "Exit cost of the position." }, { put: other }),
      lines({ put: { ...other, asset: "USTRY" } }),
    );
    expect(out.filter((e) => e.type === "put")).toMatchObject([
      { block: { asset: "USTRY", amount: 50_000 } },
    ]);
  });
  it("knows a sample from the person's own work", async () => {
    const block = basket(),
      input = askSchema.parse({ ...ask, text: "Compare exits", blocks: [block], sample: true });
    const { out, sent } = await run(input, lines({ say: "Here." }, { put: block }, { put: loan }));
    expect(sent(0).messages.at(-1)!.content).toContain("SAMPLE");
    expect(out.flatMap((e) => (e.type === "put" ? [e.block.id] : []))).toEqual(["loan"]);
    const { out: edited } = await run(
      input,
      lines({ say: "Here." }, { put: { ...block, shock: -20 } }),
    );
    expect(edited.filter((e) => e.type === "put")).toHaveLength(1);
    const { sent: own } = await run(
      { ...input, sample: undefined },
      lines({ say: "Here." }, { put: loan }),
    );
    expect(own(0).messages.at(-1)!.content).not.toContain("\nSAMPLE");
  });
  it("repairs a broken block once and never lets it through unchecked", async () => {
    const { out, sent, fetcher } = await run(
      ask,
      lines({ say: "Here." }, { put: { ...loan, ltv: 400 } }),
      lines({ put: loan }),
    );
    expect(out.filter((e) => e.type === "put")).toHaveLength(1);
    expect(sent(1).messages.at(-1)!.content).toContain("ltv");
    expect(fetcher).toHaveBeenCalledTimes(2);
    // A sentence that promises a block must not stand alone when the block never came.
    await expect(
      run(
        ask,
        lines({ say: "Here." }, { put: { ...loan, ltv: 400 } }),
        lines({ put: { ...loan, ltv: 400 } }),
      ),
    ).rejects.toThrow(/could not build/);
    await expect(run(ask, "no idea", "still no idea")).rejects.toThrow(/could not build/);
  });
  it("edits and removes only what is on the canvas", async () => {
    const { out, sent } = await run(
      { ...ask, blocks: [checkBlock(loan)], focus: "loan" },
      lines({ say: "Done." }, { remove: ["loan", "ghost"] }),
    );
    expect(out).toContainEqual({ type: "remove", ids: ["loan"] });
    expect(sent(0).messages.at(-1)!.content).toMatch(/CANVAS \[\{"id":"loan"[\s\S]*FOCUS loan/);
    const full = Array.from({ length: 8 }, (_, i) =>
      checkBlock({ ...loan, id: "b" + i }),
    ) as Block[];
    expect(
      (
        await run(
          { ...ask, blocks: full },
          lines({ say: "More." }, { put: { ...loan, id: "b9" } }, { put: { ...loan, id: "b3" } }),
        )
      ).out.filter((e) => e.type === "put"),
    ).toMatchObject([{ block: { id: "b3" } }]);
  });

  describe("route", () => {
    const post = (body: unknown, headers: Record<string, string> = {}) =>
      POST(
        new Request("http://127.0.0.1:3401/api/canvas", {
          method: "POST",
          body: JSON.stringify(body),
          headers: {
            "Content-Type": "application/json",
            host: "127.0.0.1:3401",
            origin: "http://127.0.0.1:3401",
            ...headers,
          },
        }),
      );
    beforeEach(() => {
      for (const name of ["DEEPSEEK_MODEL"]) vi.stubEnv(name, "");
      vi.stubEnv("DEEPSEEK_API_KEY", "unit-key");
    });
    it("refuses other sites, secrets and bad requests before calling the model", async () => {
      const fetcher = vi.fn();
      vi.stubGlobal("fetch", fetcher);
      expect((await post(ask, { origin: "https://evil.example" })).status).toBe(403);
      expect((await post({ ...ask, text: "S" + "A".repeat(55) })).status).toBe(400);
      expect((await post({ ...ask, text: "x".repeat(601) })).status).toBe(400);
      expect((await post({ ...ask, blocks: [{ type: "script" }] })).status).toBe(400);
      vi.stubEnv("DEEPSEEK_API_KEY", "");
      expect((await post(ask)).status).toBe(503);
      expect(fetcher).not.toHaveBeenCalled();
    });
    it("streams events without the key", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn().mockResolvedValue(reply(lines({ say: "Hi." }, { put: loan }))),
      );
      const text = await (await post(ask)).text();
      expect(
        text
          .trim()
          .split("\n")
          .map((line) => JSON.parse(line).type),
      ).toEqual(["start", "put", "say", "done"]);
      expect(text).not.toContain("unit-key");
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("", { status: 402 })));
      expect(await (await post(ask)).text()).toContain("insufficient credit");
    });
  });
});

describe("The opening", () => {
  it("leads with the strategy that can be signed, then the exit", () =>
    expect(scenes((_, en) => en).map((s) => s.blocks[0].id)).toEqual([
      "ex_cover",
      "ex_exit",
      "ex_basket",
    ]));
  it("suggests only what works without a model", () => {
    for (const pair of offline)
      pair.forEach((words, i) => expect(composeLocally(words, i === 0), words).toBeDefined());
  });
  it("shows one block first and the rest only when asked", () => {
    const [, exit] = scenes((_, en) => en),
      last = (...asked: number[]) => script(exit, asked).at(-1)!;
    expect(last().shown).toEqual(["ex_exit"]);
    expect(last(0).patch.ex_exit).toMatchObject({
      show: ["schedule", "sizes"],
      because: "the rest",
    });
    expect(last(0, 1).patch.ex_exit).toMatchObject({ show: ["routes", "sizes"] });
    expect(last(0, 2).patch.ex_exit).toMatchObject({ show: ["schedule", "sizes"], amount: 0.1 });
    expect(last(3, 0).shown).toEqual(["ex_exit", "ex_peers"]);
  });
  it("suggests the next sentence once, and only what fits the board", () => {
    const en = (_: string, words: string) => words,
      exit = checkBlock({
        id: "out",
        type: "exit",
        title: "Exit",
        asset: "USDY",
        amount: 10,
        limit: 1,
      });
    const all = followUps([exit], [], en),
      [rest] = all;
    expect(all.map((f) => f.ask)).toEqual([
      "What about the rest?",
      "What if I must be out today?",
      "Not sure, sell or hold?",
      "Compare exit cost with USTRY and CETES",
    ]);
    expect(followUps([exit], [rest.ask], en)[0].ask).toBe("What if I must be out today?");
    // Without a model the same change is made directly, and is not offered twice.
    const laid = checkBlock({ ...exit, ...rest.patch });
    expect(laid).toMatchObject({ show: ["schedule", "sizes"], because: "the rest" });
    expect(followUps([laid], [], en).map((f) => f.ask)).not.toContain(rest.ask);
    expect(followUps([], [], en)).toEqual([]);
    const fallen = (shock: number) =>
      followUps([checkBlock({ ...basket(), shock })], [], en)[1].ask;
    expect([fallen(0), fallen(-30)]).toEqual([
      "What if the market falls 30%?",
      "What if the market rises 20%?",
    ]);
  });
  it("keeps every example valid from its first figure to its last", () => {
    for (const say of [(vi: string) => vi, (_: string, en: string) => en])
      for (const scene of scenes(say))
        for (const frame of script(
          scene,
          scene.acts.map((_, i) => i),
        ))
          for (const patch of [frame.patch, frame.edited ?? {}])
            for (const [id, value] of Object.entries(patch))
              expect(
                () => checkBlock({ ...scene.blocks.find((b) => b.id === id), ...value }),
                scene.name + id,
              ).not.toThrow();
  });
});
