// Runs the exit of any listed token for real on Testnet: live Mainnet quotes, a copy of that market, one signature.
// Usage: node --import tsx scripts/exit-proof.ts --confirm-testnet [TOKEN] [AMOUNT] [LOSS %]
import { exitOf, floorOf } from "../src/lib/exit/mirror";
import { between, biggest, MOST, outs, parts, split, waiting } from "../src/lib/exit/sell";
import { openReplay } from "../src/lib/settlement/replay";
import { findToken } from "../src/lib/trade/tokens";
import { getExit, getRest } from "../src/lib/trade/server";

const [code = "USDY", size = "10000", loss = "1"] = process.argv
    .slice(2)
    .filter((a) => !a.startsWith("--")),
  asset = findToken(code),
  amount = Number(size),
  limit = Number(loss);

if (
  !process.argv.includes("--confirm-testnet") ||
  !asset ||
  asset === "USDC" ||
  !(amount > 0 && amount <= MOST) ||
  !(limit >= 0.05 && limit <= 50)
) {
  console.error(
    "Usage: node --import tsx scripts/exit-proof.ts --confirm-testnet [TOKEN] [AMOUNT] [LOSS %]",
  );
  process.exit(1);
}

// The browser asks its own server which networks may be written to. Here the flag above is the answer.
const web = globalThis.fetch;

globalThis.fetch = (input, init) =>
  input === "/api/testnet" ? Promise.resolve(Response.json({ enabled: true })) : web(input, init);

const link = (hash: string) => "https://stellar.expert/explorer/testnet/tx/" + hash,
  signal = AbortSignal.timeout(150_000);

const whole = await getExit(asset, "token", parts(amount)),
  first = outs(whole),
  rate = whole.rate!;

let all = first;

for (let i = 0; i < 3; i++) {
  const gap = between(all, limit, 10 / rate);
  if (gap.length)
    all = [...all, ...outs(await getExit(asset, "token", gap))].sort((a, b) => a.size - b.size);
}

const full = first.at(-1)!,
  best = biggest(all, limit);

const rest = split(full, best),
  wait =
    rest &&
    waiting(Number(rest.left), rate, await getRest(asset, rest.left as never, rest.past as never));

const exit = exitOf({
  asset,
  full,
  all,
  first: best,
  rate,
  limit,
  wait: wait && { amount: rest!.left, price: wait.price },
});

console.log(
  "Mainnet: all at once",
  full.got,
  "USDC, -" + full.cost?.toFixed(2) + "%. Plan:",
  exit.sell,
  exit.wait,
);

const replay = await openReplay(exit, signal);

if (rest) {
  const tried = await replay.sellAll(floorOf(full.sold, rate, limit), signal);
  console.log(
    "Testnet: selling everything",
    tried.refused ? "refused by the ledger" : "went through",
    link(tried.hash),
  );
}

const receipt = await replay.sign(signal);

console.log(
  "Testnet: received",
  receipt.received,
  "USDC, waiting order",
  receipt.offer ?? "none",
  link(receipt.hash),
);
