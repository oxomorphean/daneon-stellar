// Asks Mainnet what selling each listed token would really bring, at three sizes. Read only, no key.
// Takes about three minutes, because Aquarius allows few questions at a time.
// Usage: node --import tsx scripts/exit-survey.ts   (writes src/lib/exit/survey.json, which the opening page shows, and docs/exit-survey.md)
import { writeFileSync } from "node:fs";
import { most, outs, type Out } from "../src/lib/exit/sell";
import { getExit } from "../src/lib/trade/server";
import { listed, TOKENS } from "../src/lib/trade/tokens";

type Loss = number | null;
/** `loss` is where the sale brings most. The other two are the places it was asked. */
type Row = { token: string; group: string; loss: Loss[]; exchange: Loss[]; aquarius: Loss[] };

const sizes = [1000, 10_000, 100_000],
  at = new Date().toISOString(),
  round = (cost: number | null | undefined): Loss =>
    typeof cost === "number" ? Number(cost.toFixed(3)) : null;

async function measure(token: (typeof listed)[number]): Promise<Row> {
  for (let turn = 0; ; turn++) {
    try {
      const found: Out[] = [];
      for (const size of sizes)
        found.push(...outs(await getExit(token, "USDC", [String(size)], true)));
      // A place that did not answer is asked again. It never counts as a place without buyers.
      if (found.some((o) => o.aqua === undefined)) throw new Error("Aquarius did not answer");
      const each = sizes.map((size) => found.find((o) => o.size === size));
      return {
        token,
        group: TOKENS[token].group,
        loss: each.map((o) => round(o && most(o).cost)),
        exchange: each.map((o) => round(o?.cost)),
        aquarius: each.map((o) => round(o?.aqua?.cost)),
      };
    } catch (e) {
      if (turn === 3) throw new Error("Could not read " + token, { cause: e });
      await new Promise((done) => setTimeout(done, 31_000));
    }
  }
}

const rows: Row[] = [];
for (const token of listed) rows.push(await measure(token));

const show = (loss: Loss) => (loss === null ? "no buyers" : loss.toFixed(loss < 1 ? 2 : 1) + "%"),
  hard = (i: number, of: "loss" | "exchange" = "loss") =>
    rows.filter((r) => r[of][i] === null || r[of][i]! > 1).length;

rows.sort((a, b) => (b.loss[1] ?? 101) - (a.loss[1] ?? 101));
writeFileSync("src/lib/exit/survey.json", JSON.stringify({ at, sizes, rows }, null, 1) + "\n");

writeFileSync(
  "docs/exit-survey.md",
  `# What it costs to leave

Measured on Stellar Mainnet at ${at.slice(0, 16).replace("T", " ")} UTC, for the ${rows.length} tokens DaNeon lists. Each figure is a real quote for selling that much into USDC in one go, against the price of a very small sale. Two places were asked: Stellar’s own exchange with its pools, and Aquarius. The loss is the one where the sale brings most. Splitting a sale between them can bring more, and other venues were not asked. The figures change with the market.

More than 1% is lost on **${hard(0)} of ${rows.length}** tokens at 1,000 USDC, **${hard(1)} of ${rows.length}** at 10,000 USDC and **${hard(2)} of ${rows.length}** at 100,000 USDC. On Stellar’s own exchange alone it would be ${hard(0, "exchange")}, ${hard(1, "exchange")} and ${hard(2, "exchange")}.

| Token | 1,000 USDC | 10,000 USDC | 100,000 USDC | 10,000 on the exchange | 10,000 on Aquarius |
| --- | ---: | ---: | ---: | ---: | ---: |
${rows
  .map(
    (r) =>
      "| " +
      [
        r.token,
        ...r.loss.map(show),
        show(r.exchange[1]),
        r.aquarius[1] === null ? "no route" : show(r.aquarius[1]),
      ].join(" | ") +
      " |",
  )
  .join("\n")}

Run it again with \`node --import tsx scripts/exit-survey.ts\`. The raw figures are in [survey.json](../src/lib/exit/survey.json).
`,
);

console.log(
  at,
  rows.length,
  "tokens. Over 1% lost:",
  sizes.map((s, i) => s + ": " + hard(i)).join(", "),
);
