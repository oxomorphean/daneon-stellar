import { amount, plain } from "../sim/sentence";
import { findToken, type Token } from "../trade/tokens";
import { named } from "./sell";

/** The parts an exit can be laid out with. The model picks and orders them, the app fills in every figure. */
export const panels = ["sizes", "routes", "schedule", "options"] as const;
export type Panel = (typeof panels)[number];
/** What a word of the sentence stands for on screen. `lead` is the first part, `past` a wish that was taken back. */
export type Part = "amount" | "limit" | "lead" | "past";
type Terms = { asset: Token; amount: number; limit: number };

const NUMBER =
    /(\d+(?:[.,]\d+)*)\s*(k|m|nghìn|ngàn|triệu|million|tỷ|tỉ|billion|bn)?(?![\p{L}\d])/giu,
  LONGEST = 140;

const value = (raw: string, scale?: string) => amount(raw, scale && plain(scale)),
  near = (a: number, b: number) => Math.abs(a - b) < 1e-9;

/** The sentence with its token, amount and limit in braces, so they can follow the screen. Undefined when it names neither token nor amount. */
export function template(words: string, { asset, amount: size, limit }: Terms): string | undefined {
  const text = words.replace(/[{}]/g, "").trim();
  if (!text || text.length > LONGEST || /\n/.test(text)) return;
  let sized = false,
    coin = false;
  const marked = text
    .replace(NUMBER, (all: string, raw: string, scale: string | undefined, at: number) => {
      const share = /^\s*(%|percent|phần trăm)/iu.test(text.slice(at + all.length)),
        same = near(value(raw, scale), share ? limit : size);
      if (!same || (!share && sized)) return all;
      if (!share) sized = true;
      return "{" + all.trimEnd() + "}" + all.slice(all.trimEnd().length);
    })
    .replace(/\p{L}+/gu, (word: string) =>
      findToken(word) === asset ? ((coin = true), "{" + word + "}") : word,
    );
  return sized || coin ? marked : undefined;
}

const whole = (ask: string) =>
  /\{\d[^}]*\}(?!\s*(%|percent|phần trăm))/iu.test(ask) && /\{\p{L}+\}/u.test(ask);

/** A new sentence with its own token and amount takes over. Any other one changes the block and leaves the sentence as it was. */
export function askFor(words: string, terms: Terms, before?: string) {
  const own = template(words, terms);
  return before && !(own && whole(own)) ? before : own;
}

const LIMIT =
  /(?:(?:lỗ|mất|chịu|loss|lose|losing|limit|slippage|trượt giá)\s+)?(?:(?:tối đa|không quá|dưới|at most|max|under|below|up to|no more than)\s+)?\{\d[^}]*\}\s*(?:%|percent|phần trăm)(?:\s+(?:loss|max|at most|slippage|lỗ|tối đa)(?!\p{L}))*/giu;

const AMOUNT = /\{\d[^}]*\}(?:\s*(?:\{\p{L}+\}|usdc|usd))?|\{\p{L}+\}/giu;

/** The sentence in pieces. A figure moved on screen is moved here too. */
export function pieces(
  {
    ask = "",
    because,
    show: laid = ["sizes"],
    asset,
    amount: size,
    limit,
  }: Terms & { ask?: string; because?: string; show?: Panel[] },
  show: (n: number) => string,
): { text: string; part?: Part }[] {
  const found: { at: number; end: number; part: Part }[] = [],
    add = (at: number, length: number, part: Part) => {
      if (at >= 0 && !found.some((f) => at < f.end && at + length > f.at))
        found.push({ at, end: at + length, part });
    };
  for (const m of ask.matchAll(LIMIT)) add(m.index, m[0].length, "limit");
  for (const m of ask.matchAll(AMOUNT)) add(m.index, m[0].length, "amount");
  const at = because ? ask.toLowerCase().indexOf(because.toLowerCase()) : -1,
    wish = leaning(ask);
  if (at >= 0) add(at, because!.length, "lead");
  else if (wish && !laid.includes(wish.show[0]))
    add(ask.indexOf(wish.because), wish.because.length, "past");
  const fill = (text: string) =>
    text.replace(/\{([^}]*)\}(\s*(?:%|percent|phần trăm))?/giu, (_, held: string, sign = "") => {
      const n = [...held.matchAll(NUMBER)][0],
        now = sign ? limit : size;
      return (
        (n
          ? near(value(n[1], n[2]), now)
            ? held
            : show(now)
          : findToken(held) === asset
            ? held
            : asset) + sign
      );
    });
  const out: { text: string; part?: Part }[] = [];
  let from = 0;
  for (const { at, end, part } of found.sort((a, b) => a.at - b.at)) {
    if (at > from) out.push({ text: fill(ask.slice(from, at)) });
    out.push({ text: fill(ask.slice(at, end)), part });
    from = end;
  }
  if (from < ask.length) out.push({ text: fill(ask.slice(from)) });
  return out;
}

const word = (list: string) => new RegExp("(?<!\\p{L})(?:" + list + ")(?!\\p{L})", "iu");

const leans: [RegExp, Panel[]][] = [
  [
    word(
      "không (?:cần )?(?:vội|gấp)|từ từ|bán dần|dần dần|thong thả|phần còn lại|phần (?:không|chưa) bán(?: được)?|khong (?:can )?(?:voi|gap)|tu tu|ban dan|phan con lai|no rush|no hurry|not in a hurry|not urgent|slowly|over time|gradually|bit by bit|the rest|the remainder|part that does not sell",
    ),
    ["schedule", "sizes"],
  ],
  [
    word(
      "cần (?:bán |thoát |ra )?gấp|gấp|khẩn cấp|ngay lập tức|càng nhanh càng tốt|(?:trong |ngay )?hôm nay|(?:can|ban|thoat|ra) gap|gap hom nay|(?:trong |ngay )?hom nay|urgent(?:ly)?|asap|right now|right away|immediately|(?:out )?today|in a hurry",
    ),
    ["routes", "sizes"],
  ],
  [
    word(
      "phân vân|chưa biết|nên bán hay giữ|bán hay giữ|hay là giữ|so các cách|phan van|(?:nen )?ban hay giu|not sure|unsure|undecided|sell or hold|or hold|or keep it",
    ),
    ["options"],
  ],
  // Asked where to sell, the ways out answer first. A hurry or a doubt says more, so this comes last.
  [
    word(
      "(?:bán )?ở đâu|chỗ nào|đường nào|sàn nào|giá tốt nhất|(?:ban )?o dau|cho nao|gia tot nhat|where|which (?:route|venue|exchange)|best (?:price|route|place|venue)",
    ),
    ["routes", "sizes"],
  ],
];

/** What the words lean to, and the words that say so. */
export function leaning(words: string): { show: Panel[]; because: string } | undefined {
  for (const [said, show] of leans) {
    const m = words.match(said);
    if (m) return { show, because: m[0] };
  }
}

const VERB = /^(?:thoát|bán|exit|sell|get out)$/iu;

// One letter stays one letter, so a place in the bare text is the same place in the sentence.
const bare = (s: string) =>
  s
    .normalize("NFC")
    .toLowerCase()
    .replace(/\p{L}/gu, (c) => (c === "đ" ? "d" : c.normalize("NFD")[0]));

/** The person's own words, or nothing. Figures and token names have their own place on screen. Accents they left out are forgiven. */
function quoted(because: string | undefined, sentence: string) {
  const words = sentence.normalize("NFC"),
    text = because?.trim().replace(/^["“']|["”'.,?!]+$/g, "");
  let at = text ? words.toLowerCase().indexOf(text.toLowerCase()) : -1;
  if (text && at < 0 && bare(words) === words.toLowerCase()) at = bare(words).indexOf(bare(text));
  return !text ||
    text.length < 2 ||
    at < 0 ||
    /\d/.test(text) ||
    named(text).length ||
    VERB.test(text)
    ? undefined
    : words.slice(at, at + text.length);
}

/** A layout other than the plain one has to rest on something the person said. */
export function layout<T extends { show: Panel[]; because?: string }>(
  { show, because }: T,
  words: string,
  before?: T,
): { show: Panel[]; because?: string } {
  const said = quoted(because, words);
  // The part the words ask for answers first.
  const first = said && leaning(said)?.show[0];
  if (said)
    return {
      show: first && show.includes(first) ? [first, ...show.filter((p) => p !== first)] : show,
      because: said,
    };
  if (before) return { show, because: before.show[0] === show[0] ? before.because : undefined };
  const heard = leaning(words);
  return heard
    ? { show: heard.show[0] === show[0] ? show : heard.show, because: heard.because }
    : { show: ["sizes"], because: undefined };
}
