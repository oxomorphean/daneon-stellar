import { z } from "zod";
import { tokens } from "../trade/tokens";
import { legKinds, MAX_LEGS, type Node } from "../sim/desk";
import type { Receipt } from "../sim/execute";
import type { Journal } from "../stellar/pending";

export type SavedRun = {
  v: 1;
  id: string;
  on: string;
  sign: string;
  title: string;
  nodes: Node[];
  receipts: Receipt[];
  at: number;
};

type Entry = Omit<SavedRun, "v" | "at">;
export const RUNS_KEY = "daneon.stellar.runs.v1";

const key = RUNS_KEY,
  coin = z.enum(tokens),
  id = z.string().min(1).max(80),
  n = z.number(),
  time = z.int().positive();

const node = z.strictObject({
  id,
  kind: z.enum(["wallet", ...legKinds]),
  depth: z.int().nonnegative(),
  coin,
  pair: coin.optional(),
  times: z.int().positive().optional(),
  amount: n.nonnegative(),
  value: n.nonnegative(),
  free: n,
  from: z
    .array(
      z.strictObject({
        id,
        coin,
        share: n.positive().max(100),
        amount: n.nonnegative(),
        value: n.nonnegative(),
      }),
    )
    .max(2),
});

const receipt = z.strictObject({
  id,
  at: time,
  out: n.nonnegative(),
  hash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
  estimated: z.literal(true).optional(),
  changes: z
    .array(z.strictObject({ place: z.enum(["wallet", "supply", "pool", "debt"]), coin, amount: n }))
    .max(8),
  fill: z
    .strictObject({
      from: coin,
      to: coin,
      spent: n.nonnegative(),
      received: n.nonnegative(),
      via: z.array(z.string().max(100)).max(10),
      live: z.boolean(),
      impact: n.nullish(),
    })
    .optional(),
});

export const savedSchema = z
  .strictObject({
    v: z.literal(1),
    id,
    on: z.string().regex(/^(demo|G[A-Z2-7]{55})$/),
    sign: z.string().max(16000),
    title: z.string().max(200),
    nodes: z
      .array(node)
      .min(2)
      .max(MAX_LEGS + 1),
    receipts: z.array(receipt).max(MAX_LEGS),
    at: time,
  })
  .refine(
    ({ nodes, receipts, on }) =>
      nodes[0].kind === "wallet" &&
      new Set(nodes.map((x) => x.id)).size === nodes.length &&
      nodes
        .slice(1)
        .every(
          (x, i) =>
            x.kind !== "wallet" &&
            x.from.length &&
            x.from.every((f) =>
              nodes.slice(0, i + 1).some((a) => a.id === f.id && a.coin === f.coin),
            ),
        ) &&
      receipts.every(
        (r, i) =>
          nodes[i + 1]?.id === r.id &&
          (on === "demo" ? !r.hash : !!r.hash || nodes[i + 1].kind === "keep"),
      ),
  );

const empty: SavedRun[] = [],
  listeners = new Set<() => void>();

let rows = empty,
  raw: string | null | undefined,
  volatile = false;

function list(): SavedRun[] {
  if (typeof window === "undefined") return empty;
  if (volatile) return rows;
  try {
    const value = window.localStorage.getItem(key);
    if (value !== raw) {
      const parsed =
        value && value.length < 800000
          ? z.array(savedSchema).max(12).safeParse(JSON.parse(value))
          : undefined;
      rows = parsed?.success ? parsed.data.sort((a, b) => b.at - a.at) : empty;
      raw = value;
    }
  } catch (e) {
    if (e instanceof SyntaxError) {
      rows = empty;
      raw = undefined;
    }
  }
  return rows;
}

function notify() {
  for (const fn of listeners) fn();
}

function changed(e: StorageEvent) {
  if (!volatile && (!e.key || e.key === key)) notify();
}

function write(next: SavedRun[]) {
  rows = next;
  try {
    raw = JSON.stringify(rows);
    window.localStorage.setItem(key, raw);
    volatile = false;
  } catch {
    volatile = true;
  }
  notify();
}

const without = (items: SavedRun[], id: string, on: string) =>
  items.filter((r) => r.id !== id || r.on !== on);

export const savedRuns = {
  list,
  subscribe(fn: () => void) {
    listeners.add(fn);
    if (typeof window !== "undefined") window.addEventListener("storage", changed);
    return () => {
      listeners.delete(fn);
      if (!listeners.size && typeof window !== "undefined")
        window.removeEventListener("storage", changed);
    };
  },
  save(run: Entry) {
    write(
      [
        savedSchema.parse({ ...run, v: 1, at: Date.now() }),
        ...without(list(), run.id, run.on),
      ].slice(0, 12),
    );
  },
  remove(id: string, on: string) {
    write(without(list(), id, on));
  },
};

// A confirmed transaction stays pending until its receipts can be recovered from durable storage.
export function archive(store: Journal, run: SavedRun) {
  const old = store.getItem(key);
  const previous = old ? z.array(savedSchema).max(12).parse(JSON.parse(old)) : [];
  const next = [savedSchema.parse(run), ...without(previous, run.id, run.on)].slice(0, 12),
    encoded = JSON.stringify(next);
  store.setItem(key, encoded);
  if (store.getItem(key) !== encoded) throw new Error("Could not persist run");
  if (typeof window !== "undefined" && store === window.localStorage) {
    raw = encoded;
    rows = next;
    volatile = false;
    notify();
  }
}
