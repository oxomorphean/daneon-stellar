import { useEffect, useMemo, useRef, useState } from "react";
import { useLanguage } from "@/lib/language";
import {
  assumes,
  checkBlock,
  eventSchema,
  holdsSecret,
  MAX_ASK,
  MAX_BLOCKS,
  readings,
  repriced,
  sampleReadings,
  type Block,
  type CanvasEvent,
} from "@/lib/canvas/blocks";
import { composeLocally } from "@/lib/canvas/local";
import type { Live } from "@/lib/market/types";
import {
  brief,
  hideAddresses,
  maskAddresses,
  shorten,
  walletLoan,
  walletSchema,
  type Wallet,
} from "@/lib/wallet/wallet";
import { streamType } from "@/lib/canvas/deepseek";
import { bringsOther, sameSale } from "@/lib/exit/sell";
import { useRead } from "../strategy/useMarket";
import { usePulse } from "./usePulse";

/** `before` is what a strategy looked like until the last rewrite, so both can be drawn. */
export type Item = { block: Block; assumed: boolean; touched: number; before?: Block };
/** A block made by the app, checked when it is added. */
export type Draft = { id: string } & Record<string, unknown>;
export type Step = { id: string; name: string };

export type Made = {
  id: string;
  title: string;
  type: Block["type"];
  gone?: boolean;
  /** Laid out anew with the figures it had. */
  same?: boolean;
};

export type Read = { address: string; data?: Wallet; error?: string; loading: boolean };

/** The model knows wallets as w1, w2. People see the start and end of the address. */
export const named = (wallets: Record<string, Read>, words: string) =>
  words.replace(/\bw[1-9]\d?\b/g, (id) => (wallets[id] ? shorten(wallets[id].address) : id));

/** `sent` is what the model may see: wallet addresses are replaced by short names. */
export type Turn = {
  id: number;
  ask: string;
  sent: string;
  reading?: boolean;
  say: string;
  made: Made[];
  error?: string;
};

type Start = Extract<CanvasEvent, { type: "start" }>["kind"];

const PROBE: Parameters<typeof useRead>[0] = {
  kind: "live",
  blend: true,
  quotes: [{ id: 1, from: "XLM", amount: "1000" }],
};

async function* events(response: Response): AsyncGenerator<CanvasEvent> {
  const reader = response.body!.getReader(),
    decoder = new TextDecoder();
  let pending = "";
  for (;;) {
    const { value, done } = await reader.read();
    const lines = (pending + (value ? decoder.decode(value, { stream: true }) : "")).split("\n");
    pending = lines.pop() ?? "";
    for (const line of done ? [...lines, pending] : lines)
      if (line.trim()) yield eventSchema.parse(JSON.parse(line));
    if (done) return;
  }
}

/** The conversation and the blocks it has built. The person can change any block by hand. */
export function useCanvas({
  smart,
  live,
  context,
}: {
  smart: boolean;
  live: boolean;
  /** What the person holds and has run, without an address. */
  context?: () => object;
}) {
  const { t, locale } = useLanguage();
  const [asked, setAsked] = useState(live),
    [version, setVersion] = useState(0);
  const [items, setItems] = useState<Item[]>([]),
    [past, setPast] = useState<{
      list: {
        items: Item[];
        /** The chat that went with a board that was cleared. */
        turns?: Turn[];
      }[];
      key: string;
    }>({ list: [], key: "" });
  const [turns, setTurns] = useState<Turn[]>([]),
    [busy, setBusy] = useState(false),
    [coming, setComing] = useState<Start>();
  const [focus, aim] = useState<string>(),
    [step, setStep] = useState<Step>(),
    [wallets, setWallets] = useState<Record<string, Read>>({});
  const count = useRef(0),
    running = useRef<AbortController>(undefined),
    names = useRef(new Map<string, string>());
  useEffect(() => () => running.current?.abort(), []);

  function setFocus(id?: string, at?: Step) {
    aim(id);
    setStep(at);
  }
  // Blend's rates come with this one. The price itself then moves with every ledger.
  const reading = useRead<Live>(asked ? PROBE : null, version, 45_000),
    pulse = usePulse(asked);
  const [seen, setSeen] = useState<{ live: Live; got: number }>();
  if (reading.data && reading.data !== seen?.live)
    setSeen({ live: reading.data, got: reading.got! });
  // The first reading may come from a cache that is some seconds old, so a running pulse wins over it.
  const first = useMemo(() => seen && readings(seen.live), [seen]),
    beat = pulse && seen && pulse.at > seen.got - 25_000 ? pulse : undefined,
    spot = beat?.price,
    measured = useMemo(() => first && (spot ? repriced(first, spot) : first), [first, spot]);
  const market = {
    now: measured ?? sampleReadings,
    real: !!measured,
    /** When the XLM price was last heard. */
    at: beat?.at ?? seen?.got,
    asked,
    version,
    loading: reading.loading,
    error: reading.error,
  };

  function keep(key = "", turns?: Turn[]) {
    setPast((old) =>
      key && key === old.key ? old : { list: [...old.list.slice(-19), { items, turns }], key },
    );
  }
  function place(block: Block, assumed: boolean) {
    const touched = ++count.current;
    setItems((old) =>
      old.some((i) => i.block.id === block.id)
        ? old.map((i) =>
            i.block.id === block.id
              ? { block, assumed, touched, before: block.type === "strategy" ? i.block : undefined }
              : i,
          )
        : [...old, { block, assumed, touched }],
    );
  }
  /** Adds blocks the person asked for from another block. */
  function add(...values: Draft[]) {
    if (busy) return;
    const made = values.map(checkBlock),
      known = new Set(items.map((i) => i.block.id)),
      room = MAX_BLOCKS - items.length;
    if (made.filter((b) => !known.has(b.id)).length > room) return;
    keep();
    made.forEach((block) => place(block, false));
  }
  function alias(address: string) {
    const known = names.current.get(address) ?? "w" + ((names.current.size % 99) + 1);
    names.current.set(address, known);
    return known;
  }
  async function readWallet(
    id: string,
    address: string,
    signal?: AbortSignal,
  ): Promise<Wallet | string> {
    const save = (patch: Partial<Read>) =>
      setWallets((old) => ({ ...old, [id]: { ...old[id], address, loading: false, ...patch } }));
    const failed = (error: string) => {
      save({ error });
      return error;
    };
    save({ loading: true, error: undefined });
    try {
      const response = await fetch("/api/wallet", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ address }),
        signal: AbortSignal.any([AbortSignal.timeout(45_000), ...(signal ? [signal] : [])]),
      });
      const body = (await response.json()) as unknown;
      if (!response.ok) return failed(String((body as { message?: unknown }).message));
      const data = walletSchema.parse(body);
      save({ data });
      return data;
    } catch {
      return failed(
        signal?.aborted ? "Stopped." : "The wallet could not be read. Retry in a moment.",
      );
    }
  }
  /** Starts reading an account typed on a page. Undefined when the text is not one address. */
  function track(address: string) {
    const { ids, wrong, text } = hideAddresses(address, alias);
    if (wrong || ids.length !== 1 || text !== ids[0]) return;
    void readWallet(ids[0], address.toUpperCase());
    return ids[0];
  }
  /** Makes an example the person's own, from the moment they change it. */
  function adopt(blocks: Block[]) {
    if (busy) return;
    keep();
    setItems(blocks.map((block) => ({ block, assumed: false, touched: 0 })));
  }
  function change(id: string, patch: object, key = "") {
    const item = items.find((i) => i.block.id === id);
    if (!item || busy) return false;
    let block: Block;
    try {
      block = checkBlock({ ...item.block, ...patch });
    } catch {
      return false;
    }
    keep(id + key);
    setItems((old) =>
      old.map((i) =>
        i.block.id === id
          ? { ...i, block, assumed: false, before: key === "fix" ? i.block : i.before }
          : i,
      ),
    );
    return true;
  }
  function remove(id: string) {
    keep();
    setItems((old) => old.filter((i) => i.block.id !== id));
    if (focus === id) setFocus(undefined);
  }
  function undo() {
    const previous = past.list.at(-1);
    if (!previous || busy) return;
    setPast({ list: past.list.slice(0, -1), key: "" });
    setItems(previous.items);
    setFocus(undefined);
    if (previous.turns) setTurns(previous.turns);
  }
  /** The earlier board comes back with undo, and its chat with it. An answer on its way is dropped. */
  function clear() {
    if (busy) stop();
    if (items.length) keep("", turns);
    setItems([]);
    setTurns([]);
    setFocus(undefined);
  }
  function stop() {
    running.current?.abort();
  }

  /** `shown` is the example on screen. It becomes the person’s own only if the answer changes it. */
  async function ask(raw: string, shown: Block[] = []) {
    const text = raw.trim().slice(0, MAX_ASK);
    if (!text || running.current) return;
    const id = ++count.current,
      hidden = hideAddresses(text, alias),
      sent = hidden.text,
      words = [...turns.map((turn) => turn.sent), sent].join("\n").replace(/\bw[1-9]\d?\b/g, "");
    const edit = (change: (turn: Turn) => Turn) =>
      setTurns((old) => old.map((turn) => (turn.id === id ? change(turn) : turn)));
    const fail = (error: string) => edit((turn) => ({ ...turn, error }));
    setTurns((old) => [
      ...old.slice(-19),
      { id, ask: maskAddresses(text), sent, say: "", made: [] },
    ]);
    if (holdsSecret(text)) {
      setTurns((old) =>
        old.map((turn) => (turn.id === id ? { ...turn, ask: t("(đã ẩn)", "(hidden)") } : turn)),
      );
      fail("Never share a secret key or recovery phrase.");
      return;
    }
    if (hidden.wrong) {
      fail("This is not a valid Stellar address. Check for a missing character.");
      return;
    }
    // Words with money of their own are about something else, so the model is not shown the example.
    const sample =
        !items.length &&
        smart &&
        !hidden.ids.length &&
        !bringsOther(
          sent,
          shown.map((b) => ("asset" in b ? b.asset : undefined)),
        )
          ? shown
          : [],
      blocks = [...sample, ...items.map((i) => i.block)],
      controller = (running.current = new AbortController());
    const finish = () => {
      running.current = undefined;
      setBusy(false);
      setComing(undefined);
      setFocus(undefined);
      edit((turn) => ({ ...turn, reading: false }));
    };
    setBusy(true);
    if (sample.length) setItems(sample.map((block) => ({ block, assumed: false, touched: 0 })));
    let edited = false;
    // Accounts named in this request, on the canvas, or earlier in the same conversation.
    const byId = new Map([...names.current].map(([address, name]) => [name, address])),
      read = new Map<string, Wallet>();
    const earlier = [
      ...blocks.flatMap((b) => (b.type === "wallet" ? [b.wallet] : [])),
      ...turns.slice(-4).flatMap((turn) => turn.sent.match(/\bw[1-9]\d?\b/g) ?? []),
    ];
    if (hidden.ids.length) {
      setComing("wallet");
      edit((turn) => ({ ...turn, reading: true }));
      const found = await Promise.all(
        hidden.ids
          .slice(0, 3)
          .map(
            async (name) =>
              [name, await readWallet(name, byId.get(name)!, controller.signal)] as const,
          ),
      );
      for (const [name, data] of found) {
        if (typeof data === "string") {
          fail(data);
          finish();
          return;
        }
        read.set(name, data);
      }
      setComing(undefined);
      edit((turn) => ({ ...turn, reading: false }));
    }
    for (const name of new Set(earlier))
      if (read.size < 3 && !read.has(name) && wallets[name]?.data)
        read.set(name, wallets[name].data);
    keep();
    const put = (made: Block) => {
      let block = made,
        exact = false;
      if (made.type === "loan" && made.wallet) {
        const { wallet: from, ...rest } = made,
          account = read.get(from),
          real = account && walletLoan(account);
        // A loan in other assets cannot be simulated here, and guessed figures would look like the real ones.
        if (!real) return;
        block = { ...rest, ...real };
        exact = true;
      }
      if (sample.some((b) => b.id === block.id)) edited = true;
      const old = blocks.find((b) => b.id === block.id),
        same = block.type === "exit" && old?.type === "exit" && sameSale(block, old);
      place(block, !exact && assumes(block, words, old));
      edit((turn) => ({
        ...turn,
        made: [
          ...turn.made.filter((m) => m.id !== block.id),
          { id: block.id, title: block.title, type: block.type, same },
        ],
      }));
    };
    if (!smart) {
      const [name] = hidden.ids,
        block = name
          ? checkBlock({
              id: "wallet",
              type: "wallet",
              title: t("Ví", "Wallet"),
              wide: true,
              wallet: name,
            })
          : composeLocally(sent, locale === "vi");
      if (block) put(block);
      else fail("DeepSeek is not connected.");
      finish();
      return;
    }
    try {
      const response = await fetch("/api/canvas", {
        method: "POST",
        cache: "no-store",
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(70_000)]),
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: sent,
          locale,
          focus,
          step: step?.id,
          blocks,
          ...(sample.length > 0 && { sample: true }),
          wallets: [...read].map(([name, data]) => brief(name, data)),
          ...(context && context()),
          turns: turns
            .filter((turn) => turn.say)
            .slice(-4)
            .flatMap((turn) => [
              { role: "user", text: turn.sent },
              { role: "assistant", text: turn.say },
            ]),
        }),
      });
      if (
        !response.ok ||
        !response.body ||
        response.headers.get("content-type")?.split(";")[0] !== streamType
      ) {
        const body = (await response.json().catch(() => null)) as { message?: unknown } | null;
        fail(
          typeof body?.message === "string"
            ? body.message
            : "The model did not respond. Your canvas is unchanged.",
        );
        return;
      }
      for await (const event of events(response)) {
        if (event.type === "say") edit((turn) => ({ ...turn, say: event.text }));
        else if (event.type === "start") setComing(event.kind);
        else if (event.type === "put") {
          setComing(undefined);
          put(event.block);
        } else if (event.type === "remove")
          setItems((old) => old.filter((i) => !event.ids.includes(i.block.id)));
        else if (event.type === "error") fail(event.message);
      }
    } catch {
      fail(
        controller.signal.aborted
          ? "Stopped."
          : "The model did not respond. Your canvas is unchanged.",
      );
    } finally {
      // An answer about something else replaces the example instead of piling on top of it.
      if (sample.length && !edited)
        setItems((old) => old.filter((i) => !sample.some((b) => b.id === i.block.id)));
      finish();
    }
  }
  return {
    smart,
    items,
    turns,
    busy,
    coming,
    focus,
    step,
    setFocus,
    market,
    wallets,
    add,
    adopt,
    track,
    readWallet,
    refresh: () => {
      setAsked(true);
      setVersion((v) => v + 1);
    },
    ask,
    stop,
    change,
    remove,
    undo: past.list.length && !busy ? undo : undefined,
    clear,
  };
}

export type CanvasModel = ReturnType<typeof useCanvas>;
export type Market = CanvasModel["market"];
