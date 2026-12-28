import { useEffect, useMemo, useState } from "react";
import { checkBlock, type Block } from "@/lib/canvas/blocks";
import { askFor } from "@/lib/exit/asked";
import { useLanguage, type Translate } from "@/lib/language";
import type { CanvasModel } from "./useCanvas";

type Patch = Record<string, object>;

/** One sentence and what it does. `move` drags a figure of the first block. `edit` rewrites blocks and keeps the old ones to compare. `show` brings in one more block. */
type Act = {
  ask: string;
  /** The reply, for a change its figures do not show. */
  say?: string;
  move?: readonly [from: number, to: number];
  edit?: Patch;
  show?: string;
  /** Plays the steps of the first block. */
  run?: number;
};

/** Words of the sentence and the parts of the first block they turn into, in the order they are read. */
export type Cue = { word: string; makes: string[] };
/** A sample opens with its first block only. Everything after that is asked for, one sentence at a time. */
export type Scene = { name: string; ask: string; cues: Cue[]; blocks: Block[]; acts: Act[] };

export function scenes(t: Translate): Scene[] {
  const leg = (id: string, kind: string, ...from: [string, number][]) => ({
      id,
      kind,
      from: from.map(([id, share]) => ({ id, share })),
    }),
    to = (token: string, l: object, times?: number) => ({
      ...l,
      to: token,
      ...(times && { times }),
    });
  const basket = (btc: number, eth: number, ltv: number) => [
    to("BTC", leg("btc", "buy", ["wallet", btc])),
    to("ETH", leg("eth", "buy", ["wallet", eth])),
    leg("lend", "supply", ["wallet", 40]),
    leg("loan", "borrow", ["lend", ltv]),
    leg("hedge", "buy", ["loan", 100]),
    to("AQUA", leg("aqua", "dca", ["wallet", 10]), 12),
    leg("cash", "keep", ["wallet", 50 - btc - eth]),
  ];
  const cover = (ltv: number) => [
    leg("sell", "buy", ["wallet", 50]),
    leg("lend", "supply", ["sell", 100]),
    leg("loan", "borrow", ["lend", ltv]),
    leg("short", "buy", ["loan", 100]),
    leg("cash", "keep", ["wallet", 50]),
  ];
  const desk = (id: string, title: string, amount: number, asset: string, legs: object[]) => [
    checkBlock({ id, type: "strategy", title, wide: true, amount, asset, legs }),
  ];
  const stress = (shock: number, from = 0, of = t("thị trường", "the market")): Act => ({
    ask: t(
      "Nếu " + of + " giảm " + Math.abs(shock) + "%?",
      "What if " + of + " falls " + Math.abs(shock) + "%?",
    ),
    move: [from, shock],
  });
  const batch = (run: number): Act => ({
    ask: t("Chạy trong ví demo", "Run in the demo wallet"),
    run,
  });
  const way = { asset: "USDY", amount: 10_000, limit: 1 } as const,
    out = t("Thoát 10,000 USDY, lỗ tối đa 1%", "Exit 10,000 USDY, 1% loss at most");
  return [
    {
      name: t("Thoát USDY", "Exit USDY"),
      ask: out,
      cues: [
        { word: t("Thoát", "Exit"), makes: ["bars"] },
        { word: "10,000 USDY", makes: ["hold"] },
        { word: t("lỗ tối đa 1%", "1% loss at most"), makes: ["limit"] },
      ],
      blocks: [
        {
          id: "ex_exit",
          type: "exit",
          title: t("Thoát USDY", "Exit USDY"),
          wide: true,
          ...way,
          ask: askFor(out, way),
        },
        {
          id: "ex_peers",
          type: "compare",
          title: t("Chi phí thoát token kho bạc", "Exit cost, treasury tokens"),
          wide: true,
          assets: ["USDY", "USTRY", "CETES"],
          amount: 10_000,
        },
      ].map(checkBlock),
      acts: [
        {
          ask: t("Phần còn lại thì sao?", "What about the rest?"),
          say: t(
            "Phần còn lại chờ bán dần, xếp theo ngày.",
            "The rest waits for buyers, laid out by day.",
          ),
          edit: {
            ex_exit: { show: ["schedule", "sizes"], because: t("Phần còn lại", "the rest") },
          },
        },
        {
          ask: t("Nếu cần ra gấp hôm nay?", "What if I must be out today?"),
          say: t(
            "Gấp nên xếp các đường ra ngay.",
            "In a hurry, so the ways out right now come first.",
          ),
          edit: {
            ex_exit: { show: ["routes", "sizes"], because: t("cần ra gấp", "must be out today") },
          },
        },
        {
          ask: t("Nếu chỉ giữ 1,000 USDY?", "What if I held only 1,000 USDY?"),
          say: t("Đã dựng lại cho 1,000 USDY.", "Rebuilt for 1,000 USDY."),
          edit: { ex_exit: { amount: 1000 } },
        },
        { ask: t("So với USTRY và CETES", "Compare with USTRY and CETES"), show: "ex_peers" },
      ],
    },
    {
      name: t("Hedge XLM", "XLM hedge"),
      ask: t(
        "Bán nửa, short XLM trên Blend, vốn 100 XLM",
        "Sell half, short XLM on Blend, 100 XLM",
      ),
      cues: [
        { word: t("Bán nửa", "Sell half"), makes: ["sell", "cash"] },
        { word: "short XLM", makes: ["loan", "short"] },
        { word: "Blend", makes: ["lend"] },
        { word: "100 XLM", makes: ["wallet"] },
      ],
      blocks: desk("ex_cover", t("Hedge túi XLM", "Hedged XLM bag"), 100, "XLM", cover(45)),
      acts: [
        stress(-40, 0, "XLM"),
        { ask: t("Hạ LTV còn 25%", "Cut LTV to 25%"), edit: { ex_cover: { legs: cover(25) } } },
      ],
    },
    {
      name: t("Rổ BTC / ETH", "BTC / ETH basket"),
      ask: t(
        "Rổ BTC, ETH, DCA AQUA, hedge short XLM, vốn 5,000 USDC",
        "BTC, ETH and AQUA DCA, hedged with an XLM short, 5,000 USDC",
      ),
      cues: [
        { word: "BTC", makes: ["btc"] },
        { word: "ETH", makes: ["eth"] },
        { word: t("DCA AQUA", "AQUA DCA"), makes: ["aqua"] },
        {
          word: t("hedge short XLM", "hedged with an XLM short"),
          makes: ["lend", "loan", "hedge"],
        },
        { word: "5,000 USDC", makes: ["wallet", "cash"] },
      ],
      blocks: desk(
        "ex_basket",
        t("Rổ BTC / ETH có hedge", "Hedged BTC / ETH basket"),
        5000,
        "USDC",
        basket(25, 15, 40),
      ),
      acts: [
        stress(-35),
        {
          ask: t("Tăng hedge, LTV 60%", "Raise the hedge, 60% LTV"),
          edit: { ex_basket: { legs: basket(25, 15, 60) } },
        },
        batch(7),
      ],
    },
  ];
}

/** The sentence in pieces, each marked with the cue it belongs to. */
export function cut(ask: string, cues: Cue[]) {
  const parts: { at: number; text: string; cue?: number }[] = [];
  let at = 0;
  cues.forEach(({ word }, cue) => {
    const start = ask.indexOf(word, at);
    if (start < 0) return;
    if (start > at) parts.push({ at, text: ask.slice(at, start) });
    parts.push({ at: start, text: word, cue });
    at = start + word.length;
  });
  if (at < ask.length) parts.push({ at, text: ask.slice(at) });
  return parts;
}

/** One request in the sample session. Without `to` it is still being worked on. `made` names the blocks it brought in. */
export type Entry = {
  ask: string;
  say?: string;
  from?: Patch;
  to?: Patch;
  made?: string[];
  ran?: number;
};

/** What is on screen at one moment. `edited` names the blocks a request rewrote. `coming` marks a block on its way. */
export type Frame = {
  ms: number;
  log: Entry[];
  shown: string[];
  patch: Patch;
  edited?: Patch;
  coming?: boolean;
  /** Steps already run. */
  ran?: number;
};

const begin = ({ ask, blocks: [{ id }] }: Scene): Frame[] => [
  { ms: 700, log: [{ ask }], shown: [], patch: {}, coming: true },
  { ms: 0, log: [{ ask, to: {}, made: [id] }], shown: [id], patch: {} },
];

function perform(
  { ask, say, move, edit, show, run }: Act,
  { log, shown, patch: from }: Frame,
  first: string,
): Frame[] {
  const frames: Frame[] = [{ ms: 800, log: [...log, { ask }], shown, patch: from, coming: !!show }],
    reach = (patch: Patch) => ({ shown, patch, log: [...log, { ask, say, from, to: patch }] });
  if (move)
    for (let i = 1, steps = Math.min(50, Math.abs(move[1] - move[0])); i <= steps; i++)
      frames.push({
        ms: 34,
        ...reach({
          ...from,
          [first]: {
            ...from[first],
            shock: Math.round(move[0] + ((move[1] - move[0]) * i) / steps),
          },
        }),
      });
  if (edit)
    frames.push({
      ms: 0,
      edited: { ...from },
      ...reach(
        Object.fromEntries(
          [...new Set([...Object.keys(from), ...Object.keys(edit)])].map((id) => [
            id,
            { ...from[id], ...edit[id] },
          ]),
        ),
      ),
    });
  if (show)
    frames.push({
      ms: 0,
      shown: [...shown, show],
      patch: from,
      log: [...log, { ask, from, to: from, made: [show] }],
    });
  if (run)
    for (let i = 0; i <= run; i++)
      frames.push({
        ms: 750,
        shown,
        patch: from,
        ran: i,
        log: [...log, { ask, from, to: from, ran: i }],
      });
  return frames;
}

/** The frames of the latest request, after the earlier ones in the order they were asked. */
export function script(scene: Scene, asked: number[] = []): Frame[] {
  return asked.reduce(
    (frames, i) => perform(scene.acts[i], frames.at(-1)!, scene.blocks[0].id),
    begin(scene),
  );
}

const none: Block[] = [];

/** Plays one request of an example, then waits for the person to ask for the next. */
export function useScenes(t: Translate, on: boolean) {
  const all = useMemo(() => scenes(t), [t]),
    [at, go] = useState<{ n: number; asked: number[]; f: number }>();
  const scene = at && all[at.n],
    frames = useMemo(() => (scene && at ? script(scene, at.asked) : []), [scene, at?.asked]); // eslint-disable-line react-hooks/exhaustive-deps
  const f = Math.min(at?.f ?? 0, frames.length - 1),
    frame = frames[f] as Frame | undefined,
    resting = f >= frames.length - 1;
  useEffect(() => {
    if (!on || !frame || resting) return;
    const still = matchMedia("(prefers-reduced-motion: reduce)").matches,
      timer = setTimeout(
        () => go((old) => old && { ...old, f: still ? frames.length - 1 : f + 1 }),
        still ? 0 : frame.ms,
      );
    return () => clearTimeout(timer);
  }, [on, frame, resting, frames, f]);
  const every = scene?.blocks,
    blocks = useMemo(
      () =>
        (frame?.shown ?? []).map(
          (id) => ({ ...every!.find((b) => b.id === id)!, ...frame!.patch[id] }) as Block,
        ),
      [every, frame],
    );
  const before = useMemo(
    () =>
      new Map(
        frame?.edited && every!.map((b) => [b.id, { ...b, ...frame.edited![b.id] } as Block]),
      ),
    [every, frame],
  );
  return {
    samples: all,
    on: !!at,
    resting,
    log: frame?.log ?? [],
    all: every ?? none,
    coming: frame?.coming ? every?.find((b) => !frame.shown.includes(b.id)) : undefined,
    blocks,
    before,
    ran: frame?.ran,
    /** What can be asked next, in order. */
    next:
      at && scene && resting
        ? scene.acts
            .map((act, i) => ({
              ask: act.ask,
              act: () => go({ ...at, asked: [...at.asked, i], f: 0 }),
            }))
            .filter((_, i) => !at.asked.includes(i))
        : [],
    pick: (n: number) => go({ n, asked: [], f: 0 }),
    stop: () => go(undefined),
  };
}

export type Play = ReturnType<typeof useScenes>;

/** The home page shows sentences turning into interfaces, with the chat beside it. A picked example fills the board until the person's own blocks do. */
export function useOpening(canvas: CanvasModel, home: boolean) {
  const { t } = useLanguage(),
    { items, turns, busy } = canvas,
    play = useScenes(t, home),
    empty = !items.length,
    example = empty && !busy && play.on && !turns.some((turn) => turn.made.length);
  const [shown, preview] = useState(0);
  const reset = () => {
    canvas.clear();
    play.stop();
  };
  return {
    play,
    example,
    /** The example on show before anything is picked. */
    shown,
    preview,
    /** Nothing on the board yet. */
    bare: empty && !busy && !example,
    /** Once touched, the blocks of an example belong to the person. */
    own: (blocks: Block[]) => canvas.adopt(blocks),
    pick: (n: number) => {
      canvas.clear();
      play.pick(n);
    },
    reset,
    /** An example gives way to the board that was there before it. */
    undo:
      canvas.undo &&
      (() => {
        if (empty) play.stop();
        canvas.undo!();
      }),
    remove: (id: string) => {
      if (items.length === 1) play.stop();
      canvas.remove(id);
    },
  };
}

export type Opening = ReturnType<typeof useOpening>;
