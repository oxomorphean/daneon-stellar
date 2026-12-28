// Asks Mainnet what selling each listed token would really bring, at three sizes. Read only, no key.
// Usage: node --import tsx scripts/exit-survey.ts   (writes src/lib/exit/survey.json, which the opening page shows, and docs/exit-survey.md)
import { writeFileSync } from "node:fs";
import { outs } from "../src/lib/exit/sell";
import { getExit } from "../src/lib/trade/server";
import { listed, TOKENS } from "../src/lib/trade/tokens";

const sizes = [1000, 10_000, 100_000],
  at = new Date().toISOString(),
  rows: { token: string; group: string; loss: (number | null)[] }[] = [];

for (const token of listed) {
  for (let turn = 0; ; turn++) {
    try {
      const found = outs(await getExit(token, "USDC", sizes.map(String)));
      rows.push({
        token,
        group: TOKENS[token].group,
        loss: sizes
          .map((size) => found.find((o) => o.size === size)?.cost ?? null)
          .map((c) => (c === null ? null : Number(c.toFixed(3)))),
      });
      break;
    } catch (e) {
      if (turn === 3) throw new Error("Could not read " + token, { cause: e });
      await new Promise((done) => setTimeout(done, 3000 * (turn + 1)));
    }
  }
}

const show = (loss: number | null) =>
    loss === null ? "no buyers" : loss.toFixed(loss < 1 ? 2 : 1) + "%",
  hard = (i: number) => rows.filter((r) => r.loss[i] === null || r.loss[i]! > 1).length;

rows.sort((a, b) => (b.loss[1] ?? 101) - (a.loss[1] ?? 101));
writeFileSync("src/lib/exit/survey.json", JSON.stringify({ at, sizes, rows }, null, 1) + "\n");

writeFileSync(
  "docs/exit-survey.md",
  `# What it costs to leave

Measured on Stellar Mainnet at ${at.slice(0, 16).replace("T", " ")} UTC, for the ${rows.length} tokens DaNeon lists. Each figure is a real quote for selling that much into USDC in one go, against the price of a very small sale. It covers Stellar’s own exchange and pools only, and it changes with the market.

More than 1% is lost on **${hard(0)} of ${rows.length}** tokens at 1,000 USDC, **${hard(1)} of ${rows.length}** at 10,000 USDC and **${hard(2)} of ${rows.length}** at 100,000 USDC.

| Token | 1,000 USDC | 10,000 USDC | 100,000 USDC |
| --- | ---: | ---: | ---: |
${rows.map((r) => "| " + [r.token, ...r.loss.map(show)].join(" | ") + " |").join("\n")}

Run it again with \`node --import tsx scripts/exit-survey.ts\`. The raw figures are in [survey.json](../src/lib/exit/survey.json).
`,
);

console.log(
  at,
  rows.length,
  "tokens. Over 1% lost:",
  sizes.map((s, i) => s + ": " + hard(i)).join(", "),
);
