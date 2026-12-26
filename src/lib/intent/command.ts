import { FIELDS, type Field, type Plan } from "../payments/plan";
import { decimal, units } from "../payments/amount";

export type Intent = {
  kind: "create" | "revise" | "preview" | "explain";
  amounts: Partial<Record<Field, string>>;
  focus?: "limits" | "balance" | "fees";
};

export const MAX_PROMPT = 320;

export class CommandError extends Error {}

const numeric = /^(?:0|[1-9]\d{0,11})(?:\.\d{1,7})?$/;
const fieldWords: Record<string, Field> = { an: "an", binh: "binh", reserve: "reserve" };

export function protectPrompt(raw: string) {
  if (!raw.trim() || raw.length > MAX_PROMPT)
    throw new CommandError("Enter a short payment request, up to 320 characters.");
  if (/https?:|www\.|@|[a-zA-Z0-9_-]{24,}|[^\S \n\t\r]|\p{Cf}/u.test(raw) ||
      /\b(secret|seed|mnemonic|passphrase|address|wallet key|private key|api key|token key)\b/i.test(raw)) {
    throw new CommandError("Use An, Bình and amounts only. Never enter wallet addresses or secrets.");
  }
}

function tokens(raw: string) {
  protectPrompt(raw);
  const normalized = raw.toLowerCase().normalize("NFD")
    .replace(/\p{M}/gu, "").replaceAll("đ", "d").trim();
  const line = normalized.replace(/(\d)dusd\b/g, "$1 dusd").replaceAll("’", "'");
  if (/[^a-z0-9?!',. \t\n\r]|\d,\d|\d\s*\.\s+\d|(?:^|\s)\.\d|\.\.|\d\.\d+\.\d|\d[a-z]|[a-z]\d/.test(line)) {
    throw new CommandError("Use positive DUSD amounts with a decimal point. Omit commas, percentages and arithmetic.");
  }
  return line
    .replace(/\b(?:keep(?:ing)?|leave|retain|save|set aside|hold back|giu(?: lai)?|de lai|du tru)\b/g,"reserve")
    .replace(/\breserve\s+(?:at least|it nhat|toi thieu)\b/g,"reserve")
    .replace(/[?!,]|\.(?!\d)/g, " ")
    .trim().split(/\s+/);
}

const BASIC_WORDS = new Set((
  "pay pays paying get gets receive receives send sends transfer give to for and with the i we my our " +
  "can could would please like want need let us should if what happens happen instead now change update revise adjust " +
  "make amount payment payout payments batch this round try preview set reduce lower increase raise " +
  "how about is are it minimum of as new dusd an binh reserve " +
  "tra thanh toan chuyen cho va neu thi sao thu gia su doi sua dieu chinh khoan cua con la " +
  "giam tang len xuong muon toi minh nhan duoc hay nay dot lan tien giup voi"
).split(" "));

const EXPLANATION = /^(why|explain|what (?:is|went|blocks|blocked|are)|how much|who|tell me|tai sao|vi sao|giai thich|ai|con bao nhieu|phi|so du|gioi han)\b/;
const EXPLAIN_WORDS = new Set((
  "why explain what is are went wrong the on hold both payments payment plan blocked blocking blocks block limit limits receive " +
  "can cannot can't couldn't wallet trustline how much left after we pay i send balance who will be paid this batch for " +
  "tell me about an binh and or my in it not to reserve available does that mean dusd would remaining " +
  "xlm fee fees cost transaction network charge spendable money funds team headroom " +
  "did anyone anything yet get together could which show checks sending more than " +
  "tai sao vi giai thich ai chua duoc tra bi chan gioi han cung khong the nhan con bao nhieu tien lai cua ca hai " +
  "khoan thanh toan cho toi nay phi mang so du kha dung la chi dang mat dot co"
).split(" "));
const QUESTION_WORDS = new Set([
  ...EXPLAIN_WORDS,
  ...("what's stopping stop stops keeps from going through room enough cover afford clear transfers funds first second " +
    "there go charges failing fails fail failure price happen happens need space additional capacity " +
    "out pocket behind due to makes fit walk me result remaining senders recipients recipient please help " +
    "neu giu sau khi da het vuong o dau thay doi ton gi loi").split(" "),
]);

export function knownFocus(words: string[]): Intent["focus"] {
  if (words.some(w => ["fee","fees","cost","xlm","phi","charge"].includes(w))) return "fees";
  if (words.some(w => ["limit","limits","receive","trustline","hold","han","nhan","chan","blocking","blocked","who"].includes(w))) return "limits";
  if (words.some(w => ["balance","reserve","remaining","left","spendable","nhieu","du"].includes(w))) return "balance";
}

function amountFor(token: string, field: Field) {
  try { return decimal(units(token, field === "reserve")); }
  catch { throw new CommandError("Use exact amounts with at most seven decimals. Only the reserve can be zero."); }
}

export type Evidence = { amounts: Intent["amounts"]; hint: Intent["kind"]; words: string[] };

/** Independently bind every literal to a contact or the reserve. A model cannot invent a field or number. */
export function evidence(raw: string, contextual = false): Evidence {
  const words = tokens(raw);
  const text = words.join(" ");
  const explanation = EXPLANATION.test(text) && words.every(w => EXPLAIN_WORDS.has(w) || numeric.test(w));
  const question = contextual && raw.trim().endsWith("?") && words.every(w => QUESTION_WORDS.has(w))
    && words.some(w => EXPLAIN_WORDS.has(w));
  if (explanation || question) {
    return { hint: "explain", amounts: {}, words };
  }
  if (words.some(w => /\d/.test(w) && !numeric.test(w))) {
    throw new CommandError("Use plain amounts with up to seven decimal places.");
  }
  if (/\b(?:usd|usdc|usdt|xlm|sol|btc|eur|memo|swap|sell|buy|sign|execute|split|except|cancel|khong|not|dont|never|minus|plus|more|less|twice|each|per|them|bot|chia|tu|or|hoac|between|from|only)\b/.test(text)) {
    throw new CommandError("Use exact DUSD amounts for An and Bình. No other assets or operations are supported.");
  }
  if (!words.every(word => BASIC_WORDS.has(word) || numeric.test(word))) {
    throw new CommandError("I could not match that request. Use only An, Bình, DUSD and the reserve.");
  }

  const facts = words.map((word, index) => ({ word, index }))
    .filter(({ word }) => Object.hasOwn(fieldWords, word) || numeric.test(word));
  if (!facts.length || facts.length % 2 !== 0 || facts.length > 6) {
    throw new CommandError("Name each recipient and amount. For example, “Pay An 500 and Bình 250. Keep 200.”");
  }
  const amounts: Intent["amounts"] = {};
  for (let i = 0; i < facts.length; i += 2) {
    const [first, second] = [facts[i], facts[i + 1]];
    const nameFirst = Object.hasOwn(fieldWords, first.word);
    const who = nameFirst ? first.word : second.word;
    const value = nameFirst ? second.word : first.word;
    const connector = words.slice(first.index + 1, second.index).join(" ");
    const direct = nameFirst
      ? /^(?:|gets?|receives?|to|at|of|is|nhan|duoc nhan|thanh|con|len|xuong|la)$/.test(connector)
      : who !== "reserve" && /^(?:dusd )?(?:to|for|cho)$/.test(connector);
    const relative = /^(reduce|lower|increase|raise|giam|tang)$/.test(words[first.index - 1]);
    if (!Object.hasOwn(fieldWords, who) || !numeric.test(value) || !direct ||
      (relative && !/^(to|xuong|len|con)$/.test(connector)) || amounts[fieldWords[who]] !== undefined) {
      throw new CommandError("Use one amount beside each name. An amount or recipient is ambiguous.");
    }
    const key = fieldWords[who];
    amounts[key] = amountFor(value, key);
  }
  const hypothetical = /\b(what if|how about|if|try|preview|neu|gia su|thu|thi sao|could|would|can|should)\b/.test(text);
  const explicitEdit = /\b(change|revise|update|set|make|adjust|reduce|increase|lower|raise|instead|doi|sua|giam|tang|dieu chinh)\b/.test(text);
  if (!hypothetical && !explicitEdit && (!amounts.an || !amounts.binh)) {
    throw new CommandError("This plan pays two people. Include both names, or ask “What if Bình gets 250?” to edit one amount.");
  }
  return { amounts, hint: hypothetical ? "preview" : explicitEdit ? "revise" : "create", words };
}

export function localIntent(text: string): Intent {
  const { hint, amounts, words } = evidence(text);
  if (hint === "explain") return { kind: hint, amounts, focus: knownFocus(words) ?? "limits" };
  return { kind: hint, amounts };
}

export function verifyProposal(text: string, proposal: Intent) {
  const { hint, amounts, words } = evidence(text, true);
  const focus = knownFocus(words);
  const hasExpectedFocus = hint === "explain"
    ? Boolean(proposal.focus) && (!focus || focus === proposal.focus)
    : !proposal.focus;
  if (proposal.kind !== hint || !hasExpectedFocus || FIELDS.some(key => amounts[key] !== proposal.amounts[key])) {
    throw new CommandError("The response does not match your request. Nothing changed.");
  }
  return proposal;
}

export function applyIntent(plan: Plan, intent: Intent): Plan {
  if (intent.kind === "explain") return plan;
  const updated = { ...plan };
  for (const key of FIELDS) {
    const amount = intent.amounts[key];
    if (amount !== undefined) updated[key] = units(amount, key === "reserve");
  }
  return updated;
}
