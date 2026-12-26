/** Classic Stellar assets are signed int64s scaled by 10^7. Never use a float for a payment. */
export const SCALE = 10_000_000n;
export const MAX_AMOUNT = (1n << 63n) - 1n;

export function units(input: string, allowZero = false): bigint {
  if (typeof input !== "string" || !/^(?:0|[1-9]\d{0,11})(?:\.\d{1,7})?$/.test(input)) {
    throw new Error("Use an exact decimal with up to seven places, without commas.");
  }
  const [whole, fraction = ""] = input.split(".");
  const value = BigInt(whole) * SCALE + BigInt(fraction.padEnd(7, "0"));
  if (value > MAX_AMOUNT || (!allowZero && value === 0n)) {
    throw new Error("Amount is outside the supported payment range.");
  }
  return value;
}

export function decimal(n: bigint): string {
  if (n < 0n) return "-" + decimal(-n);
  const fraction = (n % SCALE).toString().padStart(7, "0").replace(/0+$/, "");
  return (n / SCALE).toString() + (fraction ? "." + fraction : "");
}

export function formatted(n: bigint): string {
  const [whole, fraction] = decimal(n).split(".");
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + (fraction ? "." + fraction : "");
}
