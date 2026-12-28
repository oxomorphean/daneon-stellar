import { formatted, SCALE } from "@/lib/payments/amount";

const number = (digits: number) =>
  new Intl.NumberFormat("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });

const cents = number(2),
  whole = number(0),
  tenth = new Intl.NumberFormat("en-US", { maximumFractionDigits: 1 }),
  ratio = number(2);

const minus = "\u2212";

export function usd(value: number, signed = false) {
  const size = Math.abs(value),
    text = (size >= 10_000 ? whole : cents).format(size),
    zero = !/[1-9]/.test(text);
  return (zero ? "" : value < 0 ? minus : signed ? "+" : "") + text;
}

export function percent(value: number) {
  const text = tenth.format(Math.abs(value));
  return (text === "0" ? "" : value < 0 ? minus : "+") + text + "%";
}

export const price = (value: number) => (value >= 1 ? number(3).format(value) : value.toFixed(4));

export const factor = (value: number) =>
  value >= 10 ? "10+" : ratio.format(Math.floor(value * 100 + 1e-9) / 100);

/** An on-chain amount to the cent. Smaller ones keep their digits instead of reading as zero. */
export function coins(value: bigint, signed = false) {
  const size = value < 0n ? -value : value,
    cent = SCALE / 100n;
  const text = formatted(
    size < cent || size % cent === 0n ? size : ((size + cent / 2n) / cent) * cent,
  );
  const padded = size >= cent ? text.replace(/\.\d$/, "$&0") : text;
  return (size === 0n ? "" : value < 0n ? minus : signed ? "+" : "") + padded;
}
