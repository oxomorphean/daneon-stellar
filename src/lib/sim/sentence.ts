import { valid, type Loan } from "./loan";

export type Trouble = "unclear" | "side" | "asset" | "range";
export type Heard = { loan: Loan } | { trouble: Trouble };

export const N = String.raw`(\d+(?:[.,]\d+)*)\s*(k|nghin|ngan|trieu|million|m|ty|ti|billion|bn)?\b`;

// "rồi" (then) and "rơi" (fall) read the same without accents, so the first goes away early.
export function plain(text: string) {
  return text
    .normalize("NFC")
    .toLowerCase()
    .replace(/(?<!\p{L})rồi(?!\p{L})/gu, " , ")
    .replaceAll("đ", "d")
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/[.?!]+(?=\s|$)/g, " ,")
    .replace(/\s+/g, " ")
    .trim();
}

export function amount(raw: string, scale?: string) {
  let digits = raw;
  if (/^[1-9]\d{0,2}([.,]\d{3})+$/.test(raw) && new Set(raw.match(/[.,]/g)).size === 1)
    digits = raw.replace(/[.,]/g, "");
  else if (/^[1-9]\d{0,2}(,\d{3})+\.\d+$/.test(raw)) digits = raw.replaceAll(",", "");
  else if (/^[1-9]\d{0,2}(\.\d{3})+,\d+$/.test(raw))
    digits = raw.replaceAll(".", "").replace(",", ".");
  else digits = raw.replace(",", ".");
  return (
    Number(digits) *
    (!scale
      ? 1
      : /^(k|nghin|ngan)$/.test(scale)
        ? 1000
        : /^(ty|ti|billion|bn)$/.test(scale)
          ? 1e9
          : 1e6)
  );
}

const collateral = /\b(the chap|collateral|against)\b/,
  loan = /\b(vay|borrow)/;

const down = "roi|giam|sap|rot|tut|drops?|falls?|fell|crash(?:es)?|down|dumps?|loses?",
  up = "tang|len|rises?|up|pumps?|rall(?:y|ies)|gains?";

const move = new RegExp("\\b(" + down + "|" + up + "|thanh ly|liquidat\\w*)\\b");

/** Whether a sentence on the home screen is a question about an XLM-backed loan. */
export function asksAboutLoan(text: string) {
  const s = plain(text);
  return (
    new RegExp(N + "\\s*xlm\\b").test(s) && (collateral.test(s) || (loan.test(s) && move.test(s)))
  );
}

/** Read what the sentence states and keep everything it does not mention. */
export function hear(text: string, current: Loan): Heard {
  const s = plain(text),
    next = { ...current },
    used = new Set<number>();
  let known = false;
  function find(pattern: string, flags = "g") {
    for (const match of s.matchAll(new RegExp(pattern, flags))) {
      const at = match.index + match[0].search(/\d/);
      if (used.has(at)) continue;
      used.add(at);
      known = true;
      return match;
    }
  }
  if (
    new RegExp(
      "\\b(the chap|collateral)\\b[^,;]{0,12}?" +
        N +
        "\\s*usdc|\\b(vay|borrow)\\s+(?:" +
        N +
        "\\s*)?xlm\\b",
    ).test(s)
  )
    return { trouble: "side" };
  if (new RegExp(N + "\\s*(btc|eth|sol|aqua|eurc|usdt|bnb|blnd)\\b").test(s))
    return { trouble: "asset" };

  const own = find("(?<!\\b(?:mua|mua them|buy|buy more) )\\b" + N + "\\s*xlm\\b");
  if (own) next.xlm = amount(own[1], own[2]);
  const quiet = "(?:(?!\\b(?:gia|price|xlm|" + down + "|" + up + ")\\b)[^,;\\d]){0,30}?";
  const borrowed = find(
    "\\b(?:vay|borrow(?:ing)?|ltv)\\b(?:" +
      quiet +
      "|[^,;\\d]{0,12}\\b(?:len|xuong|con|to)\\s+)" +
      N +
      "\\s*(%|usdc|usd|\\$|do)?",
  );
  if (borrowed) {
    const value = amount(borrowed[1], borrowed[2]);
    if ((borrowed[3] && borrowed[3] !== "%") || (!borrowed[3] && value > 100)) next.debt = value;
    else {
      next.ltv = value;
      delete next.debt;
    }
  }
  const rounds =
    find(N + "\\s*(?:vong|loops?|rounds?)\\b") ?? find("\\b(?:lap|loop)\\b[^,;\\d]{0,8}" + N);
  if (rounds) next.loops = amount(rounds[1], rounds[2]);
  const time = find("\\b" + N + "\\s*(ngay|days?|tuan|weeks?|thang|months?)\\b");
  if (time)
    next.days =
      amount(time[1]) *
      (/^(tuan|week)/.test(time[3]) ? 7 : /^(thang|month)/.test(time[3]) ? 30 : 1);

  const limit = find(
    "\\b(?:lo|mat toi da|mat qua|lose|loss)\\b[^,;\\d]{0,24}" + N + "\\s*(%|usdc|usd|\\$|do)?",
  );
  if (limit) {
    const value = amount(limit[1], limit[2]);
    if (limit[3] === "%") {
      next.lossPct = value;
      delete next.loss;
    } else next.loss = value;
  }
  const level = find(
    "\\b(?:gia|price|xlm)\\b[^,;\\d%]{0,18}\\b(?:ve|con|xuong|len|toi|to|at|hits?)\\b\\s*\\$?(0[.,]\\d+)(?!\\d*\\s*%)",
  );
  const gap = "(?:(?!\\b(?:vay|borrow|ltv)\\b)[^,;\\d]){0,16}";
  const fall = !level && find("\\b(?:" + down + ")\\b" + gap + N + "\\s*%"),
    rise = !level && !fall && find("\\b(?:" + up + ")\\b" + gap + N + "\\s*%");
  if (level) next.target = amount(level[1]);
  else if (fall || rise) {
    next.shock = fall ? -amount(fall[1]) : amount((rise as RegExpMatchArray)[1]);
    delete next.target;
  } else if (/\b(giam|roi|mat|drops?|falls?)( di)? (mot )?nua\b|\bhalves\b|\bin half\b/.test(s)) {
    next.shock = -50;
    delete next.target;
    known = true;
  } else if (/\bgap doi\b|\bdoubles?\b/.test(s)) {
    next.shock = 100;
    delete next.target;
    known = true;
  }

  if (
    rounds ||
    /\bmua( them)? xlm\b|\bmua them\b|\bbuy(ing)? (more )?xlm\b|\bbuy more\b|\bdon bay\b|\bleverage\b/.test(
      s,
    )
  ) {
    next.use = "buy";
    known = true;
  } else if (/\bgiu( lai)? usdc\b|\b(keep|hold)( the)? usdc\b/.test(s)) {
    next.use = "keep";
    known = true;
  }
  if (!known) return { trouble: "unclear" };
  return valid(next) ? { loan: next } : { trouble: "range" };
}
