import "tsx/esm";
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { Address, Keypair, Networks, Operation } from "@stellar/stellar-sdk/base";

const { ensureTestnet, FRIEND_BOT, testnet } = await import("../src/lib/stellar/network.ts");
const { disposableSigner } = await import("../src/lib/stellar/sign.ts");
const { decimal, units, SCALE } = await import("../src/lib/payments/amount.ts");
const { builder, pair, readJson, snapshot } = await import("../src/lib/settlement/ledger.ts");

const { check, JOURNAL, pending, review, submit } =
  await import("../src/lib/settlement/submission.ts");

const { SettlementError, requireState } = await import("../src/lib/settlement/errors.ts");

const { BLEND, blendPrices, readContract, simulated, submitCall } =
  await import("../src/lib/settlement/blend.ts");

const { poolFor } = await import("../src/lib/settlement/pool.ts");
const { capacity, markets } = await import("../src/lib/settlement/preview.ts");
const { decodePositions, health } = await import("../src/lib/settlement/exits.ts");
const { borrowing } = await import("./loan.ts");
const { around, mainnetPrice } = await import("./price.ts");

// --blend makes a market in the USDC that Blend lends, so deposits, loans and swaps can share one token.
const blend = process.argv.includes("--blend"),
  BLEND_USDC = "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56";

const dir = ".artifacts/testnet-" + (blend ? "blend" : "seed"),
  file = dir + "/keys.json";

const signal = AbortSignal.timeout(240000);
const write = (name, data) => writeFileSync(name, data, { flag: "wx", mode: 0o600, flush: true });

async function enabled() {
  requireState(
    process.argv.includes("--confirm-testnet") && process.env.DANEON_TESTNET_WRITES !== "off",
    "unavailable",
  );
}

async function fund(address) {
  const marker = dir + "/" + address + ".fund";
  if (!existsSync(marker)) {
    write(marker, address);
    await readJson(FRIEND_BOT + "/?addr=" + address, signal);
  }
  await testnet.getAccount(address);
}

async function step(name, key, make) {
  const path = dir + "/" + name + ".json";
  if (existsSync(path + ".done")) return;
  // Keep even the final hash on disk. A restart only looks up an existing submission.
  const store = {
    getItem: (name) => (name === JOURNAL && existsSync(path) ? readFileSync(path, "utf8") : null),
    setItem: (_, data) => write(path, data),
    // Reached only once the network has settled or expired it, so a later run may build the step again.
    removeItem: () => renameSync(path, path + "." + Date.now()),
  };
  const old = pending(store);
  const receipt = old
    ? await check(store, old.hash, signal)
    : await submit(
        store,
        review(await make()),
        disposableSigner(key),
        signal,
        (stage, hash) => {
          if (stage === "submitting") console.log(name, hash);
        },
        enabled,
      );
  requireState(receipt, "network");
  write(path + ".done", JSON.stringify(receipt));
  console.log(name, "confirmed in ledger", receipt.ledger);
}

/** USDC here can only be borrowed or claimed by hand on testnet.blend.capital, so the maker borrows a little against XLM. */
async function blendMarket(keys) {
  const maker = Keypair.fromSecret(keys.maker),
    trader = maker.publicKey(),
    { XLM, USDC } = pair(BLEND_USDC);
  const collateral = units("4000"),
    loan = units(process.env.DANEON_SEED_LOAN ?? "300"),
    view = () => snapshot(trader, BLEND_USDC);
  requireState(USDC.contractId(Networks.TESTNET) === BLEND.USDC, "unavailable");
  console.log("Testnet maker", trader);
  await fund(trader);
  await step("trust", maker, async () =>
    builder(await view())
      .addOperation(Operation.changeTrust({ asset: USDC }))
      .build(),
  );
  await step("borrow", maker, async () => {
    const now = await snapshot(trader, BLEND_USDC, [], true);
    console.log("Blend values XLM at", (await blendPrices(now)).XLM, "USDC");
    return simulated(
      now,
      submitCall(now, [
        { kind: "lend", asset: "XLM", input: collateral, collateral: true },
        { kind: "borrow", asset: "USDC", input: loan },
      ]),
    );
  });
  // At the real market, so figures on the canvas and on Testnet stay close.
  const mid = units(process.env.DANEON_SEED_PRICE ?? (await mainnetPrice(signal))),
    price = Number(decimal(mid));
  console.log("XLM at", price, process.env.DANEON_SEED_PRICE ? "USDC, as told" : "USDC on Mainnet");
  requireState(mid >= units("0.05") && mid <= units("2"), "changed");
  // An old pool with a few coins in it holds a stray price. A swap of the right size brings it to the market.
  await step("align", maker, async () => {
    const { records } = (
      await readJson(
        "https://horizon-testnet.stellar.org/liquidity_pools?reserves=native,USDC:" + BLEND_USDC,
        signal,
      )
    )._embedded;
    const [x, u] = records.length ? records[0].reserves.map((r) => Number(r.amount)) : [0, 0];
    const now = await view(),
      draft = builder(now),
      need = x ? (Math.sqrt(x * u * price) - u) / 0.997 : 0;
    console.log("pool", x, u);
    if (need > 0.000001)
      draft.addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset: USDC,
          sendAmount: need.toFixed(7),
          destination: trader,
          destAsset: XLM,
          destMin: "0.0000001",
          path: [],
        }),
      );
    else draft.addOperation(Operation.payment({ destination: trader, asset: XLM, amount: "1" }));
    return draft.build();
  });
  await step("pool", maker, async () => {
    const now = await view(),
      draft = builder(now);
    (await poolFor(now)).atPrice(draft, ((loan / 2n) * SCALE) / mid, loan / 2n);
    return draft.build();
  });
  await step("liquidity", maker, async () => {
    const now = await view();
    return sides(builder(now), XLM, USDC, now.funds.USDC, await standing(mid)).build();
  });
  if (process.argv.includes("--refill")) await refill(maker, view, mid);
  await quotes(XLM, USDC, "50");
  console.log("DANEON_TESTNET_USDC_ISSUER=" + BLEND_USDC);
}

/**
 * Trades drain this small market. Tops up USDC from what Blend can still lend, against more XLM if needed, or pays the loan down when there is plenty,
 * then puts the pool and both sides of the book back at the price. Offers hold one price until used up, so most of it goes there.
 */
async function refill(maker, view, mid) {
  const trader = maker.publicKey(),
    { XLM, USDC } = pair(BLEND_USDC),
    horizon = "https://horizon-testnet.stellar.org";
  let n = 1;
  while (existsSync(dir + "/refill-" + n + ".json.done")) n++;
  const now = await view(),
    pool = await poolFor(now),
    held = pool.shares ? pool.portion(pool.shares).USDC : 0n;
  const {
    _embedded: { records: offers },
  } = await readJson(horizon + "/accounts/" + trader + "/offers?limit=200", signal);
  const own = offers.filter((o) =>
    [o.selling, o.buying].some((a) => a.asset_issuer === BLEND_USDC),
  );
  const total =
    now.funds.USDC +
    held +
    own
      .filter((o) => o.selling.asset_code === "USDC")
      .reduce((sum, o) => sum + units(o.amount), 0n);
  const market = await markets(BLEND_USDC, signal),
    { USDC: lent } = market,
    left = capacity(lent.supplied, lent.debt, lent.config.max_util);
  console.log("maker holds", decimal(total), "USDC, Blend can lend", decimal(left));
  // Up to 400 USDC in all. Leaves a fifth for strategies that borrow USDC, and keeps the maker's own loan at a health of 1.5.
  // Without room for that it pledges more XLM first, and keeps 1,000 for the pool and fees.
  const loans = decodePositions(
      await readContract(now, BLEND.pool, "get_positions", Address.fromString(trader).toScVal()),
      market,
    ),
    number = (n) => Number(decimal(n > 0n ? n : 0n));
  const want = [units("400") - total, (left * 4n) / 5n].reduce((a, b) => (a < b ? a : b)),
    made = borrowing(
      loans,
      market,
      want > units("5") ? number(want) : 0,
      number(now.funds.XLM - units("1000")),
    );
  const loan = units(made.loan.toFixed(7), true),
    pledge = units((Math.ceil(made.pledge * 100) / 100).toFixed(2), true),
    extra = now.funds.USDC - units("400");
  console.log(
    "maker owes",
    loans.find((r) => r.kind === "debt" && r.coin === "USDC")?.amount ?? "0",
    "USDC, health",
    health(loans, market)?.toFixed(2) ?? "none",
    "and has",
    decimal(now.funds.XLM),
    "XLM free",
  );
  if (loan > units("5") || extra > units("5"))
    await step("refill-" + n + "-loan", maker, async () => {
      const fresh = await snapshot(trader, BLEND_USDC, [], true);
      console.log(
        loan > units("5")
          ? "pledges " + decimal(pledge) + " XLM and borrows " + decimal(loan) + " USDC"
          : "repays " + decimal(extra) + " USDC",
      );
      return simulated(
        fresh,
        submitCall(
          fresh,
          loan > units("5")
            ? [
                ...(pledge > 0n
                  ? [{ kind: "lend", asset: "XLM", input: pledge, collateral: true }]
                  : []),
                { kind: "borrow", asset: "USDC", input: loan },
              ]
            : [{ kind: "repay", asset: "USDC", input: extra }],
        ),
      );
    });
  await step("refill-" + n + "-pool", maker, async () => {
    const draft = builder(await view()),
      { records } = (
        await readJson(horizon + "/liquidity_pools?reserves=native,USDC:" + BLEND_USDC, signal)
      )._embedded;
    for (const o of own)
      draft.addOperation(
        o.selling.asset_code === "USDC"
          ? Operation.manageSellOffer({
              selling: USDC,
              buying: XLM,
              amount: "0",
              price: o.price,
              offerId: o.id,
            })
          : Operation.manageSellOffer({
              selling: XLM,
              buying: USDC,
              amount: "0",
              price: o.price,
              offerId: o.id,
            }),
      );
    const mine = pool.shares ? pool.portion(pool.shares) : { XLM: 0n, USDC: 0n };
    if (pool.shares)
      draft.addOperation(
        Operation.liquidityPoolWithdraw({
          liquidityPoolId: pool.id,
          amount: decimal(pool.shares),
          minAmountA: decimal((mine.XLM * 9n) / 10n),
          minAmountB: decimal((mine.USDC * 9n) / 10n),
        }),
      );
    // What other people left in the pool still holds the old price.
    const [x, u] = records[0].reserves
        .map((r) => units(r.amount))
        .map((r, i) => Number(decimal(r - (i ? mine.USDC : mine.XLM)))),
      price = Number(decimal(mid));
    const buy = (Math.sqrt(x * u * price) - u) / 0.997,
      sell = (Math.sqrt((x * u) / price) - x) / 0.997;
    console.log("pool left by others", x, "XLM", u, "USDC, price", (u / x).toFixed(4));
    if (buy > 0.001)
      draft.addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset: USDC,
          sendAmount: buy.toFixed(7),
          destination: trader,
          destAsset: XLM,
          destMin: ((buy / price) * 0.98).toFixed(7),
          path: [],
        }),
      );
    else if (sell > 0.001)
      draft.addOperation(
        Operation.pathPaymentStrictSend({
          sendAsset: XLM,
          sendAmount: sell.toFixed(7),
          destination: trader,
          destAsset: USDC,
          destMin: (sell * price * 0.98).toFixed(7),
          path: [],
        }),
      );
    return draft.build();
  });
  await step("refill-" + n, maker, async () => {
    const fresh = await view(),
      draft = builder(fresh),
      share = fresh.funds.USDC / 6n;
    (await poolFor(fresh)).atPrice(draft, (share * SCALE) / mid, share);
    return sides(draft, XLM, USDC, fresh.funds.USDC, await standing(mid)).build();
  });
}

/** The prices to bid and ask, next to what other people offer now. Our own offers are gone by then. */
async function standing(mid) {
  const { bids, asks } = await readJson(
    "https://horizon-testnet.stellar.org/order_book?selling_asset_type=native&buying_asset_type=credit_alphanum4&buying_asset_code=USDC&buying_asset_issuer=" +
      BLEND_USDC,
    signal,
  );
  const at = around(mid, { bid: bids[0]?.price, ask: asks[0]?.price });
  console.log("bids", decimal(at.bid), "and asks", decimal(at.ask));
  return at;
}

/** All the USDC on the bid and some XLM on the ask. */
function sides(draft, XLM, USDC, bids, { bid, ask }) {
  return draft
    .addOperation(
      Operation.manageSellOffer({
        selling: USDC,
        buying: XLM,
        amount: decimal(bids),
        price: { n: Number(SCALE), d: Number(bid) },
      }),
    )
    .addOperation(
      Operation.manageSellOffer({
        selling: XLM,
        buying: USDC,
        amount: decimal(units("2500")),
        price: { n: Number(ask), d: Number(SCALE) },
      }),
    );
}

async function quotes(XLM, USDC, size) {
  const { quote } = await import("../src/lib/settlement/payments.ts");
  for (const [from, to] of [
    [USDC, XLM],
    [XLM, USDC],
  ])
    console.log(
      size,
      from.code,
      "->",
      decimal((await quote(from, to, units(size), signal)).output),
      to.code,
    );
}

async function seed() {
  await enabled();
  await ensureTestnet();
  for (const folder of [".artifacts", dir]) {
    if (!existsSync(folder)) mkdirSync(folder, { mode: 0o700 });
    requireState(lstatSync(folder).isDirectory(), "unavailable");
  }
  if (!existsSync(file)) {
    const price = process.env.DANEON_SEED_PRICE ?? (await mainnetPrice(signal));
    requireState(units(price) >= units("0.05") && units(price) <= units("2"), "changed");
    write(
      file,
      JSON.stringify({
        issuer: Keypair.random().secret(),
        maker: Keypair.random().secret(),
        price,
      }),
    );
  }
  const stat = lstatSync(file);
  requireState(stat.isFile() && !(stat.mode & 0o077), "unavailable");
  const keys = JSON.parse(readFileSync(file, "utf8"));
  if (blend) return blendMarket(keys);
  const issuer = Keypair.fromSecret(keys.issuer),
    maker = Keypair.fromSecret(keys.maker);
  const bank = issuer.publicKey(),
    trader = maker.publicKey(),
    { XLM, USDC } = pair(bank);
  const mid = units(keys.price),
    ask = (mid * 1001n) / 1000n,
    bid = (mid * 999n) / 1000n;
  console.log("Testnet maker", trader);
  await fund(bank);
  await fund(trader);
  await step("trust", maker, async () =>
    builder(await snapshot(trader, bank))
      .addOperation(Operation.changeTrust({ asset: USDC }))
      .build(),
  );
  await step("issue", issuer, async () => {
    const account = await testnet.getAccount(bank);
    const view = await snapshot(trader, bank);
    requireState(view.funds.authorized, "trustline");
    return builder({ ...view, source: bank, sequence: BigInt(account.sequenceNumber()) })
      .addOperation(
        Operation.payment({ asset: USDC, destination: trader, amount: decimal(units("20000")) }),
      )
      .build();
  });
  await step("liquidity", maker, async () =>
    builder(await snapshot(trader, bank))
      .addOperation(
        Operation.manageSellOffer({
          selling: XLM,
          buying: USDC,
          amount: decimal(units("8000")),
          price: decimal(ask),
        }),
      )
      .addOperation(
        Operation.manageSellOffer({
          selling: USDC,
          buying: XLM,
          amount: decimal((units("8000") * bid) / SCALE),
          price: { n: Number(SCALE), d: Number(bid) },
        }),
      )
      .build(),
  );
  await quotes(XLM, USDC, "100");
  console.log("DANEON_TESTNET_USDC_ISSUER=" + bank);
}

seed().catch((error) => {
  console.error(
    "Testnet seed stopped",
    error instanceof SettlementError ? error.code : "network or local state",
  );
  process.exitCode = 1;
});
